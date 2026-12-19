import { textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { tdxGet, taipeiHhmm } from "./tdx";
import { normalizeStationName } from "./train";
import {
  tdxIntercityRepo,
  type IntercityRepository,
  type IntercityRoute,
  type IntercitySchedule,
  type ServiceDay,
} from "./intercity-repo";

// ════════════════════════════════════════════════════════════════════════
// 查客運 — 公路/國道客運路線查詢,資料來源:交通部 TDX v2 Bus InterCity。
// 認證共用 tdx.ts,與台鐵/高鐵/公車共用同一組 TDX 金鑰。
//
// 靜態資料(路線/班表/行經站牌)一律經 intercity-repo.ts 存取
// (repo 目前是 TDX + 程序內快取,之後會換成讀自己的 DB),
// 本檔案不直接打 TDX 靜態端點;只有 ETA 即時資料自己帶 30 秒短快取。
//
// 查詢方式(訊息一定要有「客運」關鍵字):
//   路線:「客運 1815」「客運 9005」→ 業者、起訖、今日接下來班次、
//         主要站點、起站即時到站(ETA 有資料才附)
//   起訖:「客運 台北到桃園」→ 以 Route 的起訖站名過濾找路線,
//         回前 3 條 + 業者 + 接下來班次(或首末班/班距)
// TDX 免費額度很緊:靜態資料靠 repo 長快取,單次查詢不逐站 fan-out。
// TDX 回錯誤/空資料一律回友善訊息(附範例問法),不丟例外、不空白。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Bus";
const ETA_CACHE_MS = 30 * 1000;
const MAX_UPCOMING = 5;
const MAX_OD_ROUTES = 3;
const MAX_MAIN_STOPS = 6;

const EXAMPLE_HINT = "這樣問我就會查:\n・客運 1815\n・客運 9005\n・客運 台北到桃園";

/** 訊息裡有沒有客運關鍵字(有 → 就算解析不到也要回覆說明)。 */
export function hasIntercityKeyword(raw: string): boolean {
  return /客運/.test(raw);
}

export type IntercityIntent =
  | { kind: "route"; routeName: string }
  | { kind: "od"; fromName: string; toName: string };

/**
 * 從訊息文字解析客運意圖。一定要有「客運」關鍵字才算數
 * (沒有的話「台北到桃園」可能是台鐵/高鐵句型,交給其他 service)。
 * 認得的句型:「客運 1815」(路線)、「客運 台北到桃園」「客運 台北 桃園」(起訖)。
 * 只打「客運」或「查客運」(選單按鈕文字)→ 回 null,router 回範例說明。
 */
export function parseIntercityIntent(raw: string): IntercityIntent | null {
  if (!hasIntercityKeyword(raw)) return null;
  const cleaned = raw
    .trim()
    .replace(/時刻表/g, "")
    .replace(/公路客運|國道客運|客運/g, "")
    .replace(/^查詢|^查/, "")
    .trim();
  if (!cleaned) return null;

  const arrow = cleaned.match(/^(.{1,10}?)\s*(?:到|去|往|→|->|➜)\s*(.{1,10})$/);
  if (arrow) {
    const fromName = arrow[1].trim();
    const toName = arrow[2].trim();
    if (fromName && toName) return { kind: "od", fromName, toName };
    return null;
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 2) return { kind: "od", fromName: parts[0], toName: parts[1] };
  if (parts.length === 1) return { kind: "route", routeName: parts[0] };
  return null;
}

// ── 小工具 ─────────────────────────────────────────────────────────
function normPlace(s: string | undefined): string {
  return (s ?? "").replace(/臺/g, "台").trim();
}

/** 地名比對:正規化後互相包含就算對上(「台北」對「台北轉運站」也算)。 */
function placeMatch(place: string | undefined, keyword: string): boolean {
  const p = normPlace(place);
  if (!p || !keyword) return false;
  return p.includes(keyword) || keyword.includes(p);
}

function operatorNames(route: IntercityRoute): string {
  const names = [
    ...new Set((route.Operators ?? []).map((o) => o.OperatorName?.Zh_tw).filter(Boolean) as string[]),
  ];
  return names.join("、");
}

const WEEKDAY_KEY: Record<string, keyof ServiceDay> = {
  Sun: "Sunday",
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
};

/** 班表/班距的 ServiceDay 今天有沒有營運;沒給 ServiceDay 視為有。 */
function servesToday(sd: ServiceDay | undefined, now: Date): boolean {
  if (!sd) return true;
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", weekday: "short" }).format(now);
  const key = WEEKDAY_KEY[wd];
  if (!key) return true;
  const v = sd[key];
  return v === undefined ? true : v === 1;
}

interface DirectionTimes {
  /** 今日全部發車時間(起站,HH:mm 排序去重) */
  all: string[];
  /** 還沒發車的(<= MAX_UPCOMING) */
  upcoming: string[];
  /** 無固定班表時的班距敘述(例:約 20–30 分一班(06:00–22:00)) */
  frequency: string | null;
}

function directionTimes(
  schedules: IntercitySchedule[],
  direction: number,
  now: Date,
): DirectionTimes {
  const nowHhmm = taipeiHhmm(now);
  const times = new Set<string>();
  let frequency: string | null = null;
  for (const s of schedules) {
    if ((s.Direction ?? 0) !== direction) continue;
    for (const tt of s.Timetables ?? []) {
      if (!servesToday(tt.ServiceDay, now)) continue;
      const stops = [...(tt.StopTimes ?? [])].sort(
        (a, b) => (a.StopSequence ?? 0) - (b.StopSequence ?? 0),
      );
      const first = stops[0];
      const t = (first?.DepartureTime ?? first?.ArrivalTime ?? "").slice(0, 5);
      if (/^\d{2}:\d{2}$/.test(t)) times.add(t);
    }
    if (!frequency) {
      for (const f of s.Frequencys ?? []) {
        if (!servesToday(f.ServiceDay, now)) continue;
        if (f.StartTime && f.EndTime && typeof f.MinHeadwayMins === "number" && typeof f.MaxHeadwayMins === "number") {
          frequency =
            f.MinHeadwayMins === f.MaxHeadwayMins
              ? `約 ${f.MinHeadwayMins} 分一班(${f.StartTime}–${f.EndTime})`
              : `約 ${f.MinHeadwayMins}–${f.MaxHeadwayMins} 分一班(${f.StartTime}–${f.EndTime})`;
          break;
        }
      }
    }
  }
  const all = [...times].sort();
  return { all, upcoming: all.filter((t) => t >= nowHhmm).slice(0, MAX_UPCOMING), frequency };
}

/** 把某方向的班次狀況組成一句話(接下來班次 / 已開完+首末班 / 班距 / 無資料)。 */
function timesSummary(dt: DirectionTimes): string | null {
  if (dt.upcoming.length > 0) return dt.upcoming.join("、");
  if (dt.all.length > 0) return `今日班次已開完(首班 ${dt.all[0]}、末班 ${dt.all[dt.all.length - 1]})`;
  if (dt.frequency) return dt.frequency;
  return null;
}

// ── ETA 即時到站(變動快,只在 service 這層帶 30 秒短快取) ─────────
interface N1EtaItem {
  Direction?: number;
  StopName?: { Zh_tw?: string };
  /** 預估到站秒數(StopStatus 非 0 時通常為 null) */
  EstimateTime?: number | null;
  /** 0:正常 1:尚未發車 2:交管不停靠 3:末班車已過 4:今日未營運 */
  StopStatus?: number;
}

async function fetchEta(routeName: string): Promise<N1EtaItem[] | null> {
  return tdxGet<N1EtaItem[]>(
    `${API_BASE}/EstimatedTimeOfArrival/InterCity/${encodeURIComponent(routeName)}?$format=JSON`,
  );
}

async function getEta(routeName: string): Promise<N1EtaItem[] | null> {
  try {
    return await cached(`intercity:eta:${routeName}`, ETA_CACHE_MS, async () => {
      const r = await fetchEta(routeName);
      if (r === null) throw new Error("TDX intercity ETA unavailable");
      return r;
    });
  } catch {
    return null;
  }
}

/** 取某方向起站的最近即時到站敘述;沒有可用資料回 null(整段省略)。 */
function originEtaText(items: N1EtaItem[] | null, direction: number, originName: string | undefined): string | null {
  if (!items || !originName) return null;
  let best: number | null = null;
  for (const item of items) {
    if ((item.Direction ?? 0) !== direction) continue;
    if ((item.StopStatus ?? 0) !== 0) continue;
    if (typeof item.EstimateTime !== "number") continue;
    if (!placeMatch(item.StopName?.Zh_tw, normPlace(originName))) continue;
    if (best === null || item.EstimateTime < best) best = item.EstimateTime;
  }
  if (best === null) return null;
  if (best <= 60) return "即將到站";
  return `約 ${Math.round(best / 60)} 分到站`;
}

// ── 路線查詢 ───────────────────────────────────────────────────────
async function routeReply(routeName: string, repo: IntercityRepository): Promise<LineMessage[]> {
  const [routes, schedules, stopOfRoutes, eta] = await Promise.all([
    repo.routeByName(routeName),
    repo.schedulesByName(routeName),
    repo.stopOfRouteByName(routeName),
    getEta(routeName),
  ]);
  if (routes === null) {
    return [textMessage(`客運查詢暫時失敗,請稍後再試 🙏\n${EXAMPLE_HINT}`)];
  }
  if (routes.length === 0) {
    return [
      textMessage(`查不到客運路線「${routeName}」🤔 路線編號可能打錯,或這條不在公路/國道客運資料裡。\n${EXAMPLE_HINT}`),
    ];
  }

  const route = routes[0];
  const name = route.RouteName?.Zh_tw ?? routeName;
  const ops = operatorNames(route);
  const dep = route.DepartureStopNameZh ?? "";
  const dst = route.DestinationStopNameZh ?? "";
  const now = new Date();

  const lines: string[] = [`🚍 ${name}${ops ? `(${ops})` : ""}`];
  if (dep || dst) lines.push(`${dep} → ${dst}`);

  if (schedules === null) {
    lines.push("(班表資料暫時無法取得)");
  } else {
    const out = timesSummary(directionTimes(schedules, 0, now));
    if (out) lines.push(`今日接下來發車:${out}`);
    const backDt = directionTimes(schedules, 1, now);
    const back = timesSummary(backDt);
    // 返程只有在真的有返程班表/班距時才顯示,避免每條路線都多一行噪音。
    if (back && (backDt.all.length > 0 || backDt.frequency)) {
      lines.push(`返程接下來:${back}`);
    }
    if (!out && !back) lines.push("(今日暫無班表資料)");
  }

  // 主要站點:去程行經站牌前幾站(StopOfRoute 資料在 repo)。
  const dir0 = (stopOfRoutes ?? []).find((s) => (s.Direction ?? 0) === 0) ?? (stopOfRoutes ?? [])[0];
  const mainStops = [...(dir0?.Stops ?? [])]
    .sort((a, b) => (a.StopSequence ?? 0) - (b.StopSequence ?? 0))
    .map((s) => s.StopName?.Zh_tw)
    .filter(Boolean) as string[];
  if (mainStops.length > 0) {
    const shown = mainStops.slice(0, MAX_MAIN_STOPS).join("、");
    lines.push(`經:${shown}${mainStops.length > MAX_MAIN_STOPS ? "…" : ""}`);
  }

  // 起站即時到站(ETA 有資料才附,查不到就整段省略)。
  const etaParts: string[] = [];
  const etaDep = originEtaText(eta, 0, dep);
  if (etaDep && dep) etaParts.push(`${dep} ${etaDep}`);
  const etaDst = originEtaText(eta, 1, dst);
  if (etaDst && dst) etaParts.push(`${dst} ${etaDst}`);
  if (etaParts.length > 0) lines.push(`即時:${etaParts.join(";")}`);

  lines.push("(資料來源:交通部 TDX)");
  return [textMessage(lines.join("\n"))];
}

// ── 起訖查詢 ───────────────────────────────────────────────────────
interface OdMatch {
  route: IntercityRoute;
  /** true = 路線本身是反方向(返程才是使用者要的方向) */
  swapped: boolean;
}

function matchRoutes(routes: IntercityRoute[], fromName: string, toName: string): OdMatch[] {
  const from = normalizeStationName(fromName);
  const to = normalizeStationName(toName);
  const forward: OdMatch[] = [];
  const swapped: OdMatch[] = [];
  for (const route of routes) {
    const dep = route.DepartureStopNameZh;
    const dst = route.DestinationStopNameZh;
    if (placeMatch(dep, from) && placeMatch(dst, to)) forward.push({ route, swapped: false });
    else if (placeMatch(dep, to) && placeMatch(dst, from)) swapped.push({ route, swapped: true });
  }
  return [...forward, ...swapped];
}

async function odReply(intent: { fromName: string; toName: string }, repo: IntercityRepository): Promise<LineMessage[]> {
  const all = await repo.allRoutes();
  if (all === null) {
    return [textMessage(`客運查詢暫時失敗,請稍後再試 🙏\n${EXAMPLE_HINT}`)];
  }
  const matches = matchRoutes(all, intent.fromName, intent.toName);
  if (matches.length === 0) {
    return [
      textMessage(
        `查不到「${intent.fromName} → ${intent.toName}」的客運路線 🤔 換個地名試試(用城市或轉運站名,例如「台北」「桃園」),或直接打路線編號查。\n${EXAMPLE_HINT}`,
      ),
    ];
  }

  const now = new Date();
  const top = matches.slice(0, MAX_OD_ROUTES);
  // 前 3 條的班表平行抓(repo 有快取,重複查詢幾乎不打 TDX)。
  const schedulesList = await Promise.all(
    top.map((m) => {
      const rn = m.route.RouteName?.Zh_tw;
      return rn ? repo.schedulesByName(rn) : Promise.resolve(null);
    }),
  );

  const lines: string[] = [
    `🚍 客運 ${intent.fromName} → ${intent.toName}(共 ${matches.length} 條路線${matches.length > MAX_OD_ROUTES ? ",先列前 3 條" : ""})`,
  ];
  top.forEach((m, i) => {
    const r = m.route;
    const name = r.RouteName?.Zh_tw ?? "";
    const ops = operatorNames(r);
    lines.push(`・${name}${ops ? `(${ops})` : ""} ${r.DepartureStopNameZh ?? ""} → ${r.DestinationStopNameZh ?? ""}`);
    const schedules = schedulesList[i];
    if (schedules) {
      const summary = timesSummary(directionTimes(schedules, m.swapped ? 1 : 0, now));
      if (summary) lines.push(`　接下來:${summary}`);
    }
  });
  lines.push("(資料來源:交通部 TDX)");
  return [textMessage(lines.join("\n"))];
}

/**
 * 組出客運查詢回覆。intent 只在帶「客運」關鍵字時成立,
 * 所以這裡一律回友善訊息(不回 null、不靜默)。
 */
export async function intercityReply(
  intent: IntercityIntent,
  repo: IntercityRepository = tdxIntercityRepo,
): Promise<LineMessage[]> {
  return intent.kind === "route" ? routeReply(intent.routeName, repo) : odReply(intent, repo);
}
