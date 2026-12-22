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
}

const STATIC_TTL_MS = 60 * 60 * 1000; // 路網類:1 小時
const BOARD_TTL_MS = 25 * 1000; // 看板:25 秒
const NULL_TTL_MS = 60 * 1000; // 失敗/無資料集:1 分鐘內不重打,避免狂敲 400 端點

interface CacheEntry {
  at: number;
  data: unknown[] | null;
}
const cache = new Map<string, CacheEntry>();

async function fetchRaw(
  kind: "stations" | "stationOfLine" | "lines" | "liveBoard",
  op: string,
): Promise<unknown[] | null> {
  const key = kind + ":" + op;
  const ttl =
    kind === "liveBoard" ? BOARD_TTL_MS : STATIC_TTL_MS;
  const hit = cache.get(key);
  if (hit) {
    const limit = hit.data === null ? NULL_TTL_MS : ttl;
    if (Date.now() - hit.at < limit) return hit.data;
  }
  const path =
    kind === "stations"
      ? `/Station/${op}?$format=JSON`
      : kind === "stationOfLine"
        ? `/StationOfLine/${op}?$format=JSON`
        : kind === "lines"
          ? `/Line/${op}?$format=JSON`
          : `/LiveBoard/${op}?$format=JSON`;
  let data: unknown[] | null = null;
  try {
    const rows = await tdxGet<unknown[]>(`${API_BASE}${path}`);
    data = Array.isArray(rows) ? rows : null;
  } catch {
    data = null;
  }
  cache.set(key, { at: Date.now(), data });
  return data;
}

/** 八家營運者的原始列;循序抓(不要同時併發打 TDX,會被限流)。 */
export async function getMetroRawAll(): Promise<{
  per: Record<string, MetroRawPer>;
}> {
  if (!isTdxEnabled()) throw new Error("TDX not configured");
  const per: Record<string, MetroRawPer> = {};
  for (const op of METRO_BRIDGE_OPS) {
    const stations = await fetchRaw("stations", op);
    const stationOfLine = await fetchRaw("stationOfLine", op);
    const lines = await fetchRaw("lines", op);
    const liveBoard = await fetchRaw("liveBoard", op);
    per[op] = { stations, stationOfLine, lines, liveBoard };
  }
  return { per };
}
