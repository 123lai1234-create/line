import { textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled, tdxGet, taipeiYmd, taipeiHhmm, ymdLabel } from "./tdx";
import { getTraStations, normalizeStationName } from "./stations-repo";

export { normalizeStationName };

// ════════════════════════════════════════════════════════════════════════
// 查火車時刻表 — 台鐵(TRA)站間時刻表 + 即時誤點,資料來源:交通部 TDX
// ────────────────────────────────────────────────────────────────────────
// 認證/日期等共用邏輯在 tdx.ts(台鐵/高鐵/公車共用同一組金鑰)。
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

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/TRA";
const MAX_RESULTS = 5;
const DELAY_CACHE_MS = 60 * 1000;

export function isTrainEnabled(): boolean {
  return isTdxEnabled();
}

function traGet<T>(path: string): Promise<T | null> {
  return tdxGet<T>(`${API_BASE}${path}`);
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

// ── 台鐵車站清單(站名 → StationID) ────────────────────────────────
// 車站清單的存取已集中到 stations-repo.ts(先同步、查詢讀快取/DB 的
// repository 介面),這裡只透過 repo 拿,不再自己打 TDX /Station。
export interface TraStation {
  id: string;
  /** 正規化後的站名(臺→台、去掉尾巴的「站/車站」) */
  name: string;
}

async function getStations(): Promise<TraStation[] | null> {
  return getTraStations();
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
  const data = await traGet<LiveTrain[]>("/TrainLiveBoard?$format=JSON");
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

/** 網站橋接用:誤點表給 donttalk.pages.dev 的鐵道地圖(它那組 TDX app 對
    TrainLiveBoard 被限流死)。快取獨立一份 40 秒。
    2026-12-24 診斷後加兩層韌性(舊版上游一抖網站就整段 502):
    ① stale 備援:抓失敗時若曾成功過,回最後一次成功值並保留它原本的
       at 時間戳,網站端可自行判斷資料新舊;從未成功過才 throw(502)。
    ② 負快取退避:失敗後 45 秒內不再打 TDX,直接回 stale 或重丟同一個
       錯誤,避免上游限流(429)時每個請求都再撞一次、把限流撞得更死。 */
export interface TraLiveboard {
  at: string;
  delays: Record<string, { delay: number; stationName: string }>;
}

const LIVEBOARD_NEGATIVE_MS = 45 * 1000;
let liveboardLastGood: TraLiveboard | null = null;
let liveboardFailUntil = 0;
let liveboardLastError: unknown = null;

export async function getTraLiveboard(): Promise<TraLiveboard> {
  const now = Date.now();
  if (now < liveboardFailUntil) {
    if (liveboardLastGood) return liveboardLastGood;
    throw liveboardLastError ?? new Error("TDX live board unavailable");
  }
  try {
    const map = await cached("tra:liveboard-bridge", 40 * 1000, loadDelayMap);
    const delays: Record<string, { delay: number; stationName: string }> = {};
    for (const [no, delay] of map) delays[no] = { delay, stationName: "" };
    liveboardLastGood = { at: new Date().toISOString(), delays };
    liveboardFailUntil = 0;
    liveboardLastError = null;
    return liveboardLastGood;
  } catch (err) {
    liveboardFailUntil = Date.now() + LIVEBOARD_NEGATIVE_MS;
    liveboardLastError = err;
    if (liveboardLastGood) return liveboardLastGood;
    throw err;
  }
}

/** 測試用:清掉 liveboard 的 stale/退避狀態,讓每支測試從乾淨狀態開始。 */
export function resetTraLiveboardState(): void {
  liveboardLastGood = null;
  liveboardFailUntil = 0;
  liveboardLastError = null;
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
  const trains = await traGet<OdTrain[]>(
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
