import { fetchWithTimeout, textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";

// ════════════════════════════════════════════════════════════════════════
// 查火車時刻表 — 台鐵(TRA)站間時刻表 + 即時誤點,資料來源:交通部 TDX
// ────────────────────────────────────────────────────────────────────────
// 接法:TDX 會員 API 金鑰(Client Id / Client Secret),用 OIDC
//   client_credentials 換 access token 再呼叫 v2 基礎 API。
//   金鑰是「一般會員」等級的免費額度,只能讀公開運輸資料。
//
// 需要的環境變數(缺任一 → 功能自動停用,不影響 bot 其他功能):
//   TDX_CLIENT_ID / TDX_CLIENT_SECRET
//   取得方式:到 TDX 平台註冊一般會員(需 Email 驗證 + 台灣手機
//   簡訊驗證 + 管理員審核),通過後在會員中心「API 金鑰」建立。
//   設定步驟見 OPERATIONS.md「查火車時刻表功能」。
//
// 查詢範圍(v1):只查「今天」接下來的班次(台北時間),最多 5 班;
//   誤點來自 TrainLiveBoard 即時資料,查不到誤點就不顯示,不擋時刻表。
// ════════════════════════════════════════════════════════════════════════

const TZ = "Asia/Taipei";
const AUTH_URL =
  "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";
const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/TRA";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESULTS = 5;
const STATION_CACHE_MS = 24 * 60 * 60 * 1000;
const DELAY_CACHE_MS = 60 * 1000;

export function isTrainEnabled(): boolean {
  return Boolean(process.env.TDX_CLIENT_ID && process.env.TDX_CLIENT_SECRET);
}

/** 訊息裡有沒有明確的火車關鍵字(有 → 就算解析不到站名也要回覆說明)。 */
export function hasTrainKeyword(raw: string): boolean {
  return /火車|台鐵|臺鐵|列車|車次|時刻表/.test(raw);
}

export interface TrainIntent {
  fromName: string;
  toName: string;
  /** true = 訊息帶火車關鍵字;false = 只有「A 到 B」句型 */
  explicit: boolean;
}

/**
 * 從訊息文字解析起訖站。認得的句型:
 *   「台北到花蓮」「查火車 台北到花蓮」「台北 → 花蓮」
 *   「查火車 台北 花蓮」(空白分隔,需帶火車關鍵字)
 * 解析不到回 null。
 */
export function parseTrainIntent(raw: string): TrainIntent | null {
  const text = raw.trim();
  const explicit = hasTrainKeyword(text);
  const cleaned = text
    .replace(/時刻表/g, "")
    .replace(/查火車|火車|台鐵|臺鐵|列車|車次/g, "")
    .replace(/^查詢|^查/, "")
    .trim();
  if (!cleaned) return null;

  const arrow = cleaned.match(/^(.{1,8}?)\s*(?:到|去|往|→|->|➜)\s*(.{1,8})$/);
  if (arrow) {
    const fromName = arrow[1].trim();
    const toName = arrow[2].trim();
    if (fromName && toName) return { fromName, toName, explicit };
    return null;
  }
  if (explicit) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 2) return { fromName: parts[0], toName: parts[1], explicit };
  }
  return null;
}

// ── 台北時區的日期/時間工具 ────────────────────────────────────────
function taipeiYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function taipeiHhmm(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function ymdLabel(ymd: string): string {
  const [, m, d] = ymd.split("-");
  const weekday = new Intl.DateTimeFormat("zh-TW", {
    timeZone: TZ,
    weekday: "short",
  }).format(new Date(`${ymd}T12:00:00+08:00`));
  return `${Number(m)}/${Number(d)}(${weekday})`;
}

// ── TDX 認證(OIDC client_credentials,token 快取到到期前) ─────────
let tokenCache: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string | null> {
  const id = process.env.TDX_CLIENT_ID;
  const secret = process.env.TDX_CLIENT_SECRET;
  if (!id || !secret) return null;
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt > now + 60_000) return tokenCache.token;
  try {
    const res = await fetchWithTimeout(
      AUTH_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: id,
          client_secret: secret,
        }).toString(),
      },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) return null;
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    tokenCache = {
      token: data.access_token,
      expiresAt: now + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

async function tdxGet<T>(path: string): Promise<T | null> {
  const token = await getAccessToken();
  if (!token) return null;
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}${path}`,
      { headers: { Authorization: `Bearer ${token}` } },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

// ── 台鐵車站清單(站名 → StationID) ────────────────────────────────
export interface TraStation {
  id: string;
  /** 正規化後的站名(臺→台、去掉尾巴的「站/車站」) */
  name: string;
}

interface RawStation {
  StationID?: string;
  StationName?: { Zh_tw?: string };
}

/** 站名正規化:臺→台、去掉結尾的「車站」或「站」,讓「臺北車站」對得上「台北」。 */
export function normalizeStationName(name: string): string {
  let n = name.replace(/臺/g, "台").trim();
  if (n.endsWith("車站")) n = n.slice(0, -2);
  else if (n.length >= 3 && n.endsWith("站")) n = n.slice(0, -1);
  return n;
}

async function loadStations(): Promise<TraStation[]> {
  const data = await tdxGet<RawStation[]>("/Station?$format=JSON");
  if (!data) throw new Error("TDX station list unavailable");
  const stations: TraStation[] = [];
  for (const s of data) {
    const zh = s.StationName?.Zh_tw;
    if (s.StationID && zh) stations.push({ id: s.StationID, name: normalizeStationName(zh) });
  }
  if (stations.length === 0) throw new Error("TDX station list empty");
  return stations;
}

async function getStations(): Promise<TraStation[] | null> {
  try {
    return await cached("tra:stations", STATION_CACHE_MS, loadStations);
  } catch {
    return null;
  }
}

/** 用使用者打的站名找車站:先完全比對,再退而求其次用前綴/包含(取名字最短的)。 */
export function resolveStation(stations: TraStation[], query: string): TraStation | null {
  const q = normalizeStationName(query);
  if (!q) return null;
  const exact = stations.find((s) => s.name === q);
  if (exact) return exact;
  const cands = stations
    .filter((s) => s.name.startsWith(q) || s.name.includes(q))
    .sort((a, b) => a.name.length - b.name.length);
  return cands[0] ?? null;
}

// ── 站間每日時刻表 + 即時誤點 ──────────────────────────────────────
interface OdTrain {
  DailyTrainInfo?: {
    TrainNo?: string;
    TrainTypeName?: { Zh_tw?: string };
  };
  OriginStationTime?: { DepartureTime?: string };
  DestinationStationTime?: { ArrivalTime?: string };
}

interface LiveTrain {
  TrainNo?: string;
  DelayTime?: number;
}

async function loadDelayMap(): Promise<Map<string, number>> {
  const data = await tdxGet<LiveTrain[]>("/TrainLiveBoard?$format=JSON");
  if (!data) throw new Error("TDX live board unavailable");
  const map = new Map<string, number>();
  for (const t of data) {
    if (t.TrainNo && typeof t.DelayTime === "number") map.set(t.TrainNo, t.DelayTime);
  }
  return map;
}

/** 誤點是加分資訊:拿不到就回空表,不要讓時刻表跟著失敗。 */
async function getDelayMap(): Promise<Map<string, number>> {
  try {
    return await cached("tra:delay-map", DELAY_CACHE_MS, loadDelayMap);
  } catch {
    return new Map();
  }
}

const EXAMPLE_HINT =
  "這樣問我就會查:\n・台北到花蓮\n・查火車 台中 台北\n(v1 只查台鐵、今天接下來的班次)";

/**
 * 組出查時刻表的回覆。
 * 回 null 的唯一情況:只有「A 到 B」句型(沒帶火車關鍵字)且站名對不到
 * 台鐵車站 — 那可能根本不是在問火車,交回 router 繼續往下判斷。
 * 其餘情況(帶關鍵字、或站名有對到)一律回友善訊息,不靜默。
 */
export async function trainReply(intent: TrainIntent): Promise<LineMessage[] | null> {
  const stations = await getStations();
  if (!stations) {
    return [textMessage("火車時刻表查詢暫時失敗,請稍後再試 🙏")];
  }
  const from = resolveStation(stations, intent.fromName);
  const to = resolveStation(stations, intent.toName);
  if (!from || !to) {
    if (!intent.explicit) return null;
    const bad = !from ? intent.fromName : intent.toName;
    return [
      textMessage(`找不到台鐵車站「${bad}」🤔 是不是打錯字?\n${EXAMPLE_HINT}`),
    ];
  }
  if (from.id === to.id) {
    return [textMessage(`出發站和抵達站都是「${from.name}」耶,換個目的地試試 🚆`)];
  }

  const now = new Date();
  const today = taipeiYmd(now);
  const nowHhmm = taipeiHhmm(now);
  const trains = await tdxGet<OdTrain[]>(
    `/DailyTimetable/OD/${from.id}/to/${to.id}/${today}?$format=JSON`,
  );
  if (!trains) {
    return [textMessage("火車時刻表查詢暫時失敗,請稍後再試 🙏")];
  }

  // 只留還沒發車的,依發車時間排序(時刻表 API 本來就照時間排,保險再排一次)。
  // 跨午夜的車(00:xx)屬於隔日凌晨班次,字串比對會被誤殺,v1 先不處理。
  const upcoming = trains
    .map((t) => ({
      no: t.DailyTrainInfo?.TrainNo ?? "",
      type: t.DailyTrainInfo?.TrainTypeName?.Zh_tw ?? "列車",
      dep: (t.OriginStationTime?.DepartureTime ?? "").slice(0, 5),
      arr: (t.DestinationStationTime?.ArrivalTime ?? "").slice(0, 5),
    }))
    .filter((t) => t.no && t.dep && t.dep >= nowHhmm)
    .sort((a, b) => a.dep.localeCompare(b.dep))
    .slice(0, MAX_RESULTS);

  if (upcoming.length === 0) {
    return [
      textMessage(
        `🚆 ${from.name} → ${to.name}:今天剩下的車都開完了,明天再查查看,或試試其他起訖站。`,
      ),
    ];
  }

  const delays = await getDelayMap();
  const lines = upcoming.map((t) => {
    const delay = delays.get(t.no);
    const delayText = delay && delay > 0 ? ` (誤點約 ${delay} 分)` : "";
    return `・${t.no} ${t.type} ${t.dep} → ${t.arr}${delayText}`;
  });
  return [
    textMessage(
      `🚆 ${from.name} → ${to.name}(${ymdLabel(today)} 接下來的班次)\n${lines.join("\n")}\n(誤點為即時資訊僅供參考;資料來源:交通部 TDX)`,
    ),
  ];
}
