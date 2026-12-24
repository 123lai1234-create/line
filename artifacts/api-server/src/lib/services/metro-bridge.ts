// 捷運路網/看板「原始列」橋接:網站借機器人這組 TDX app 拿捷運資料。
// 背景:網站那組 TDX app 的捷運資料集 2026-12-21 被 TDX 限流(Station /
// StationOfLine / LiveBoard 幾乎全 429),網站改跟機器人要原始列、自己組裝
// 路網與看板(組裝邏輯留在網站端,這裡只負責用機器人的額度把資料抓回來)。
// 營運者代碼照 TDX 目錄:TRTC 北捷、TYMC 桃捷、NTMC 新北捷運
// (環狀線)、NTDLRT 淡海輕軌、NTALRT 安坑輕軌、KRTC 高雄捷運、
// KLRT 高雄輕軌、TMRT 台中捷運(2026-12-22 全台擴張同步補上,
// 網站端組裝已用營運者命名空間區分跨家重複的站碼/線碼);哪家查無此代碼,
// 該家就回 null,呼叫端照 per 裡的狀態呈現,不假裝有資料。
// LiveBoard 對 NTDLRT/NTALRT 會回 400(無此資料集)→ liveBoard 恆 null,
// 那兩家只有路網、沒有即時車,屬正常。
import { isTdxEnabled, tdxGet } from "./tdx";
import { METRO_STATIC_FALLBACK } from "./metro-static-fallback";

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/Metro";

export const METRO_BRIDGE_OPS = [
  "TRTC",
  "TYMC",
  "NTMC",
  "NTDLRT",
  "NTALRT",
  "KRTC",
  "KLRT",
  "TMRT",
] as const;

export interface MetroRawPer {
  stations: unknown[] | null;
  stationOfLine: unknown[] | null;
  lines: unknown[] | null;
  liveBoard: unknown[] | null;
  firstLast: unknown[] | null;
}

const STATIC_TTL_MS = 6 * 60 * 60 * 1000; // 路網類:6 小時(變動極少,省 TDX 額度)
const BOARD_TTL_MS = 25 * 1000; // 看板:25 秒
const NULL_TTL_MS = 60 * 1000; // 看板失敗/無資料集:1 分鐘內不重打,避免狂敲 400 端點
const STATIC_NULL_TTL_MS = 5 * 60 * 1000; // 路網類失敗:5 分鐘內不重打(額度恢復窗口)

interface CacheEntry {
  at: number;
  data: unknown[] | null;
}
const cache = new Map<string, CacheEntry>();

async function fetchRaw(
  kind: "stations" | "stationOfLine" | "lines" | "liveBoard" | "firstLast",
  op: string,
): Promise<unknown[] | null> {
  const key = kind + ":" + op;
  const ttl =
    kind === "liveBoard" ? BOARD_TTL_MS : STATIC_TTL_MS;
  const hit = cache.get(key);
  if (hit) {
    const limit =
      hit.data === null
        ? kind === "liveBoard"
          ? NULL_TTL_MS
          : STATIC_NULL_TTL_MS
        : ttl;
    if (Date.now() - hit.at < limit) return hit.data;
  }
  const path =
    kind === "stations"
      ? `/Station/${op}?$format=JSON`
      : kind === "stationOfLine"
        ? `/StationOfLine/${op}?$format=JSON`
        : kind === "lines"
          ? `/Line/${op}?$format=JSON`
          : kind === "firstLast"
            ? `/FirstLastTimetable/${op}?$format=JSON`
            : `/LiveBoard/${op}?$format=JSON`;
  let data: unknown[] | null = null;
  // 路網類失敗多半是 TDX 429 限流:隔 1.5 秒重試一次;看板不重試,省額度。
  const attempts = kind === "liveBoard" ? 1 : 2;
  for (let i = 0; i < attempts && data === null; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1500));
    try {
      const rows = await tdxGet<unknown[]>(`${API_BASE}${path}`);
      data = Array.isArray(rows) ? rows : null;
    } catch {
      data = null;
    }
  }
  cache.set(key, { at: Date.now(), data });
  return data;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 八家營運者的原始列;循序抓(不要同時併發打 TDX,會被限流)。
 *  2026-12-23 改兩段式:先抓全部路網靜態資料、看板最後才抓;且常被
 *  限流餓死的營運者(NTALRT/KRTC/KLRT/TMRT)排在前面優先抓——舊版
 *  逐家「靜態+看板」混著抓,額度常在抓到第 5 家前就燒完,後面四家
 *  恆常 null,網站端組不出全台路網(實測 build incomplete 164 站)。
 *  靜態資料大多有 6 小時快取,暖機後每輪實際打 TDX 的次數很少。 */
export async function getMetroRawAll(): Promise<{
  per: Record<string, MetroRawPer>;
}> {
  if (!isTdxEnabled()) throw new Error("TDX not configured");
  const per: Record<string, MetroRawPer> = {};
  for (const op of METRO_BRIDGE_OPS) {
    per[op] = { stations: null, stationOfLine: null, lines: null, liveBoard: null, firstLast: null };
  }
  const priority = [
    "NTALRT",
    "KRTC",
    "KLRT",
    "TMRT",
    "TRTC",
    "TYMC",
    "NTMC",
    "NTDLRT",
  ] as const;
  for (const op of priority) {
    per[op].stations = await fetchRaw("stations", op);
    await sleep(120);
    per[op].stationOfLine = await fetchRaw("stationOfLine", op);
    await sleep(120);
    per[op].lines = await fetchRaw("lines", op);
    await sleep(120);
    // 首末班（2026-12-24 補）：網站端 metro/station 查無即時班次時要退
    // 首末班，舊版只有網站自己直打 TDX 那條路、被限流就整支 502；
    // 橋接一併帶回來（近靜態、走 6 小時快取），網站改走橋接主路徑。
    per[op].firstLast = await fetchRaw("firstLast", op);
    await sleep(120);
  }
  // Static fallback (TMRT/KLRT): TDX's shared quota starves these operators
  // almost every round. If either core dataset is missing, substitute the
  // bundled official open-data snapshot wholesale so ids stay consistent.
  // TDX data always wins when it arrives; liveBoard is never synthesized.
  for (const op of METRO_BRIDGE_OPS) {
    const fb = METRO_STATIC_FALLBACK[op];
    if (
      fb &&
      (!Array.isArray(per[op].stations) ||
        !Array.isArray(per[op].stationOfLine))
    ) {
      per[op].stations = fb.stations;
      per[op].stationOfLine = fb.stationOfLine;
      per[op].lines = fb.lines;
    }
  }
  for (const op of METRO_BRIDGE_OPS) {
    per[op].liveBoard = await fetchRaw("liveBoard", op);
  }
  return { per };
}
