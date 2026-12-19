import { textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled, tdxGet } from "./tdx";
import {
  METRO_SYSTEMS,
  findMetroStations,
  getMetroStationOfLine,
  getMetroTravelSegments,
  getMetroFirstLast,
  type MetroFirstLastEntry,
  type MetroLineStations,
  type MetroSystem,
} from "./metro-repo";

// ════════════════════════════════════════════════════════════════════════
// 查捷運/輕軌 — 六系統(北捷/高捷/桃捷/中捷/淡海輕軌/高雄輕軌)
// 站間票價+車程、車站接下來的班次,資料來源:交通部 TDX v2 Rail/Metro。
// 認證共用 tdx.ts,與台鐵/高鐵共用同一組 TDX_CLIENT_ID / TDX_CLIENT_SECRET。
// 靜態資料(站/站序/區間時間/首末班)一律走 metro-repo.ts,不自己打 TDX。
//
// 端點形狀以 TDX 軌道 v2 規格 + 實測資料為準(2026-12-19 查證):
//   - 票價是 ODFare/{系統}(沒有 S2SFare 這支),每筆自帶 TravelTime
//     (分鐘)與 Fares[];全票 = TicketType 1 + FareClass 1。
//     ODFare 全量很大(北捷約 1.5 萬組),一律用 $filter 帶起訖站碼查。
//   - S2STravelTime 是逐站區間的秒數,不是站間 OD 表;只在 ODFare
//     查不到車程時,沿 StationOfLine 站序把區間加總當備援。
//   - LiveBoard 的 EstimateTime 單位是「分鐘」(公車是秒,別搞混);
//     只有 TRTC/KRTC/TYMC/KLRT 有這支,TMRT/NTDLRT 打了回 400,
//     而且北捷看板只列「即將進站」的車,查無筆數是常態 → 一律退到
//     FirstLastTimetable 首末班車當備援,不讓使用者撲空。
//   - LiveBoard 是即時資料:比照公車 ETA 的模式在本檔自帶 30 秒
//     短快取(不進 repo),剛好壓住連發查詢又不讓班次資訊太舊。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/Metro";
const LIVE_CACHE_MS = 30 * 1000;
const FARE_CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_BOARD_ROWS = 6;

export function isMetroEnabled(): boolean {
  return isTdxEnabled();
}

function metroGet<T>(path: string): Promise<T | null> {
  return tdxGet<T>(`${API_BASE}${path}`);
}

/** 訊息裡有沒有捷運關鍵字(有 → 就算解析不到站名也要回覆說明)。 */
export function hasMetroKeyword(raw: string): boolean {
  return /捷運|輕軌/.test(raw) || /\bmrt\b/i.test(raw);
}

export type MetroIntent =
  | { kind: "od"; fromName: string; toName: string }
  | { kind: "station"; stationName: string };

/**
 * 從訊息文字解析捷運意圖。一定要以「捷運/輕軌/MRT」開頭才算數
 * (可帶前綴「查」):這樣「公車 捷運劍潭站」這種公車站牌名不會被搶走,
 * 純「A 到 B」句型也留給台鐵。認得的句型:
 *   「捷運 台北車站到西門」→ 起訖;「捷運 台北車站 西門」→ 起訖
 *   「捷運 台北車站」「捷運班次 西門」「輕軌 淡水漁人碼頭」→ 車站班次
 * 只打「捷運」或「查捷運」(選單按鈕文字)→ 回 null,router 回範例說明。
 */
export function parseMetroIntent(raw: string): MetroIntent | null {
  const text = raw.trim();
  const head = text.match(/^(?:查)?\s*(?:捷運|輕軌|mrt)\s*/i);
  if (!head) return null;
  const rest = text
    .slice(head[0].length)
    .replace(/^(班次|時刻表|到站)\s*/, "")
    .replace(/(班次|時刻表)$/, "")
    .trim();
  if (!rest) return null;

  const arrow = rest.match(/^(.{1,10}?)\s*(?:到|去|往|→|->|➜)\s*(.{1,10})$/);
  if (arrow) {
    const fromName = arrow[1].trim();
    const toName = arrow[2].trim();
    if (fromName && toName) return { kind: "od", fromName, toName };
    return null;
  }
  const parts = rest.split(/\s+/).filter(Boolean);
  if (parts.length === 2) return { kind: "od", fromName: parts[0], toName: parts[1] };
  return { kind: "station", stationName: rest };
}

// ── ODFare:票價 + 車程(起訖站碼 $filter,結果快取 24 小時) ───────
interface MetroOdFare {
  Fares?: { TicketType?: number; FareClass?: number; Price?: number }[];
  /** 車程分鐘數(ODFare 自帶) */
  TravelTime?: number | null;
}

async function loadOdFare(system: MetroSystem, fromId: string, toId: string): Promise<MetroOdFare | null> {
  const filter = encodeURIComponent(
    `OriginStationID eq '${fromId}' and DestinationStationID eq '${toId}'`,
  );
  const data = await metroGet<MetroOdFare[]>(
    `/ODFare/${system.code}?$format=JSON&$filter=${filter}`,
  );
  if (!data) throw new Error("TDX metro ODFare unavailable");
  return data[0] ?? null;
}

/** 票價是靜態資料,查不到(空結果)也快取;API 失敗回 null 且不寫快取。 */
async function getOdFare(
  system: MetroSystem,
  fromId: string,
  toId: string,
): Promise<MetroOdFare | null> {
  try {
    return await cached(
      `metro:odfare:${system.code}:${fromId}:${toId}`,
      FARE_CACHE_MS,
      () => loadOdFare(system, fromId, toId),
    );
  } catch {
    return null;
  }
}

function adultFare(fare: MetroOdFare | null): number | null {
  const fares = fare?.Fares ?? [];
  const hit =
    fares.find((f) => f.TicketType === 1 && f.FareClass === 1) ??
    fares.find((f) => f.FareClass === 1);
  return typeof hit?.Price === "number" ? hit.Price : null;
}

// ── LiveBoard:即時看板(30 秒短快取,本檔自管,理由見檔頭) ────────
interface MetroLiveBoardEntry {
  LineID?: string;
  StationID?: string;
  TripHeadSign?: string;
  DestinationStationName?: { Zh_tw?: string };
  /** 預估到站「分鐘」(不是秒) */
  EstimateTime?: number | null;
}

async function loadLiveBoard(system: MetroSystem): Promise<MetroLiveBoardEntry[]> {
  const data = await metroGet<MetroLiveBoardEntry[]>(`/LiveBoard/${system.code}?$format=JSON`);
  if (!data) throw new Error("TDX metro LiveBoard unavailable");
  return data;
}

async function getLiveBoard(system: MetroSystem): Promise<MetroLiveBoardEntry[] | null> {
  try {
    return await cached(`metro:liveboard:${system.code}`, LIVE_CACHE_MS, () =>
      loadLiveBoard(system),
    );
  } catch {
    return null;
  }
}

// ── 站序工具:共線判斷 / 行駛方向終點 / 區間加總車程 ──────────────
interface SharedLine {
  line: MetroLineStations;
  fromSeq: number;
  toSeq: number;
  fromId: string;
  toId: string;
}

/** 在站序資料裡找一條同時包含起訖兩站(任一站碼組合)的線。 */
function findSharedLine(
  lines: MetroLineStations[] | null,
  fromIds: string[],
  toIds: string[],
): SharedLine | null {
  if (!lines) return null;
  for (const line of lines) {
    const from = line.stations.find((s) => fromIds.includes(s.stationId));
    const to = line.stations.find((s) => toIds.includes(s.stationId));
    if (from && to && from.stationId !== to.stationId) {
      return { line, fromSeq: from.sequence, toSeq: to.sequence, fromId: from.stationId, toId: to.stationId };
    }
  }
  return null;
}

/** 行駛方向的終點站名(往○○方向的 ○○)。 */
function directionTerminus(shared: SharedLine): string {
  const stations = shared.line.stations;
  return shared.toSeq > shared.fromSeq
    ? stations[stations.length - 1].name
    : stations[0].name;
}

/** ODFare 沒給車程時的備援:沿共線站序把 S2S 區間秒數加總,換算分鐘。 */
async function travelMinutesBySegments(
  system: MetroSystem,
  shared: SharedLine,
): Promise<number | null> {
  const segments = await getMetroTravelSegments(system.code);
  if (!segments) return null;
  const byPair = new Map<string, { run: number; stop: number }>();
  for (const s of segments) {
    if (s.lineId === shared.line.lineId) byPair.set(`${s.fromId}>${s.toId}`, { run: s.runTimeSec, stop: s.stopTimeSec });
  }
  const path = shared.line.stations
    .filter((s) =>
      shared.fromSeq <= shared.toSeq
        ? s.sequence >= shared.fromSeq && s.sequence <= shared.toSeq
        : s.sequence <= shared.fromSeq && s.sequence >= shared.toSeq,
    )
    .sort((a, b) => (shared.fromSeq <= shared.toSeq ? a.sequence - b.sequence : b.sequence - a.sequence));
  if (path.length < 2) return null;
  let totalSec = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const direct = byPair.get(`${path[i].stationId}>${path[i + 1].stationId}`);
    const reverse = byPair.get(`${path[i + 1].stationId}>${path[i].stationId}`);
    const seg = direct ?? reverse;
    if (!seg) return null;
    totalSec += seg.run;
    if (i > 0) totalSec += direct?.stop ?? 0; // 中間站的停靠秒數(起站不計)
  }
  return Math.max(1, Math.round(totalSec / 60));
}

// ── 回覆文案 ───────────────────────────────────────────────────────
const EXAMPLE_HINT =
  "這樣問我就會查:\n・捷運 台北車站到西門\n・捷運 台北車站\n・捷運班次 西門\n(查北捷/高捷/桃捷/中捷/淡海輕軌/高雄輕軌的票價、車程與接下來的班次)";

const FAIL_TEXT = "捷運查詢暫時失敗,請稍後再試 🙏";

/** router 呼叫入口:依意圖種類分流。 */
export async function metroReply(intent: MetroIntent): Promise<LineMessage[]> {
  return intent.kind === "od" ? odReply(intent.fromName, intent.toName) : stationReply(intent.stationName);
}

// ── 起訖查詢 ───────────────────────────────────────────────────────
async function odReply(fromName: string, toName: string): Promise<LineMessage[]> {
  const [fromMatches, toMatches] = await Promise.all([
    findMetroStations(fromName),
    findMetroStations(toName),
  ]);
  if (fromMatches === null || toMatches === null) return [textMessage(FAIL_TEXT)];
  if (fromMatches.length === 0 || toMatches.length === 0) {
    const bad = fromMatches.length === 0 ? fromName : toName;
    return [textMessage(`找不到捷運車站「${bad}」🤔 是不是打錯字?\n${EXAMPLE_HINT}`)];
  }

  // 先找兩站共有的系統(例:「紅樹林」北捷/淡海輕軌都有,但配上
  // 「淡水漁人碼頭」就知道該用淡海輕軌);沒有共同系統才各取優先序第一。
  const sharedSystem = METRO_SYSTEMS.find(
    (sys) =>
      fromMatches.some((m) => m.system.code === sys.code) &&
      toMatches.some((m) => m.system.code === sys.code),
  );
  const from = sharedSystem
    ? fromMatches.find((m) => m.system.code === sharedSystem.code)!
    : fromMatches[0];
  const to = sharedSystem
    ? toMatches.find((m) => m.system.code === sharedSystem.code)!
    : toMatches[0];

  if (from.system.code !== to.system.code) {
    return [
      textMessage(
        `「${fromName}」是${from.system.label}、「${toName}」是${to.system.label},兩個不同系統沒辦法一次查 😅 分開查我再幫你接:\n・捷運 ${fromName}\n・捷運 ${toName}`,
      ),
    ];
  }
  const system = from.system;
  const fromIds = from.entries.map((e) => e.stationId);
  const toIds = to.entries.map((e) => e.stationId);
  if (from.entries[0].name === to.entries[0].name) {
    return [textMessage(`出發站和抵達站都是「${from.entries[0].displayName}」耶,換個目的地試試 🚇`)];
  }

  const lines = await getMetroStationOfLine(system.code);
  const shared = findSharedLine(lines, fromIds, toIds);

  // 票價/車程:轉乘站有多組站碼組合,依序試到有資料為止(同線組合優先)。
  const pairOrder: [string, string][] = [];
  if (shared) pairOrder.push([shared.fromId, shared.toId]);
  for (const f of fromIds) for (const t of toIds) {
    if (!pairOrder.some(([a, b]) => a === f && b === t)) pairOrder.push([f, t]);
  }
  let fare: MetroOdFare | null = null;
  for (const [f, t] of pairOrder.slice(0, 4)) {
    fare = await getOdFare(system, f, t);
    if (fare) break;
  }
  const price = adultFare(fare);
  let minutes = typeof fare?.TravelTime === "number" && fare.TravelTime > 0 ? fare.TravelTime : null;
  if (minutes === null && shared) minutes = await travelMinutesBySegments(system, shared);

  // 下一班車(加分資訊):看板有支援才查,查不到不擋主回覆。
  let nextTrainText: string | null = null;
  if (system.liveBoard) {
    const board = await getLiveBoard(system);
    const atOrigin = (board ?? []).filter(
      (b) => b.StationID && fromIds.includes(b.StationID) && (!shared || b.LineID === shared.line.lineId),
    );
    const times = atOrigin
      .map((b) => b.EstimateTime)
      .filter((t): t is number => typeof t === "number")
      .sort((a, b) => a - b);
    if (times.length > 0) nextTrainText = times[0] <= 0 ? "下一班即將進站" : `下一班約 ${times[0]} 分`;
  }

  const parts: string[] = [];
  if (price !== null) parts.push(`全票 ${price} 元`);
  if (minutes !== null) parts.push(`車程約 ${minutes} 分`);
  if (shared) parts.push(`往${directionTerminus(shared)}方向`);
  else parts.push("兩站不同線,需要轉乘");
  if (nextTrainText) parts.push(nextTrainText);
  if (price === null && minutes === null && !nextTrainText) {
    return [
      textMessage(
        `查不到「${from.entries[0].displayName} → ${to.entries[0].displayName}」的票價資料 🤔 可能這兩站要轉乘,先分段查試試。\n${EXAMPLE_HINT}`,
      ),
    ];
  }
  return [
    textMessage(
      `🚇 ${system.label}・${from.entries[0].displayName} → ${to.entries[0].displayName}\n・${parts.join("・")}\n(資料來源:交通部 TDX)`,
    ),
  ];
}

// ── 車站班次查詢 ───────────────────────────────────────────────────
function boardRowText(entry: MetroLiveBoardEntry): { text: string; sortKey: number } {
  const head =
    entry.TripHeadSign?.replace(/臺/g, "台") ||
    `往${(entry.DestinationStationName?.Zh_tw ?? "").replace(/臺/g, "台")}`;
  const t = entry.EstimateTime;
  if (typeof t !== "number") return { text: `・${head}:無即時資料`, sortKey: Number.MAX_SAFE_INTEGER };
  if (t <= 0) return { text: `・${head}:即將進站`, sortKey: 0 };
  return { text: `・${head}:約 ${t} 分`, sortKey: t };
}

const WEEKDAY_KEYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function serviceDayMatchesToday(entry: MetroFirstLastEntry, now: Date): boolean {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", weekday: "short" }).format(now);
  const idx = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday);
  if (idx < 0) return false;
  return entry.serviceDay[WEEKDAY_KEYS[idx]] === true;
}

function firstLastRows(entries: MetroFirstLastEntry[], stationIds: string[], now: Date): string[] {
  const atStation = entries.filter((e) => stationIds.includes(e.stationId));
  const today = atStation.filter((e) => serviceDayMatchesToday(e, now));
  const rows = (today.length > 0 ? today : atStation)
    .map((e) => `・${e.headSign || `往${e.destinationName}`}:首班 ${e.firstTrainTime}、末班 ${e.lastTrainTime}`)
    .filter((text, i, arr) => arr.indexOf(text) === i)
    .slice(0, MAX_BOARD_ROWS);
  return rows;
}

async function stationReply(stationName: string): Promise<LineMessage[]> {
  const matches = await findMetroStations(stationName);
  if (matches === null) return [textMessage(FAIL_TEXT)];
  if (matches.length === 0) {
    return [textMessage(`找不到捷運車站「${stationName}」🤔 是不是打錯字?\n${EXAMPLE_HINT}`)];
  }
  const match = matches[0];
  const system = match.system;
  const stationIds = match.entries.map((e) => e.stationId);
  const displayName = match.entries[0].displayName;
  const header = `🚇 捷運・${displayName}(${system.fullName})`;

  // 先看即時看板;北捷看板只列即將進站的車、TMRT/NTDLRT 根本沒這支,
  // 查無筆數是常態 → 退首末班車,不讓使用者撲空。
  if (system.liveBoard) {
    const board = await getLiveBoard(system);
    const rows = (board ?? [])
      .filter((b) => b.StationID && stationIds.includes(b.StationID))
      .map(boardRowText)
      .sort((a, b) => a.sortKey - b.sortKey)
      .filter((r, i, arr) => arr.findIndex((x) => x.text === r.text) === i)
      .slice(0, MAX_BOARD_ROWS);
    if (rows.length > 0) {
      return [textMessage(`${header} 接下來的班次\n${rows.map((r) => r.text).join("\n")}\n(即時資訊僅供參考;資料來源:交通部 TDX)`)];
    }
  }

  const firstLast = await getMetroFirstLast(system.code);
  const rows = firstLast ? firstLastRows(firstLast, stationIds, new Date()) : [];
  if (rows.length > 0) {
    return [
      textMessage(
        `${header}\n(這站目前沒有即時班次資料,先給你首末班車)\n${rows.join("\n")}\n(資料來源:交通部 TDX)`,
      ),
    ];
  }
  return [textMessage(`查不到「${displayName}」的班次資料 🤔 可能系統資料還沒更新,晚點再試試。\n${EXAMPLE_HINT}`)];
}
