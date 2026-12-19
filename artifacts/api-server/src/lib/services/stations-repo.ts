import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 車站清單 Repository — 台鐵 / 高鐵靜態車站資料的「唯一」存取點
// ────────────────────────────────────────────────────────────────────────
// 策略(使用者 2026-12-19 指示):TDX 資料改採「先同步進自己的 DB、
// 查詢讀 DB」,避免每次查詢都打 TDX 被免費額度限流。主對話之後會把
// 本模組的 loader 換成「讀 DB」(DB 機制:@workspace/db,Postgres +
// Drizzle,連線靠 DATABASE_URL,見 lib/db 與 user-registry.ts)。
//
// 目前實作:程序內快取(in-memory,TTL 24 小時)包 TDX 同步 loader。
// 對外只暴露 getTraStations() / getThsrStations() 兩個介面,
// train.ts / thsr.ts / nav.ts 一律透過這裡拿車站清單,不再各自打 TDX。
// 之後換 DB 時只改本檔案,呼叫端不用動。
//
// 注意:快取是 process 內的,重啟會重新向 TDX 同步一次。
// ════════════════════════════════════════════════════════════════════════

const TRA_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/TRA";
const THSR_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/THSR";
const STATION_CACHE_MS = 24 * 60 * 60 * 1000;

export interface RailStation {
  id: string;
  /** 正規化後的站名(臺→台、去掉尾巴的「站/車站」) */
  name: string;
  /** 車站座標(TDX StationPosition);缺值為 null */
  lat: number | null;
  lng: number | null;
}

/** 站名正規化:臺→台、去掉結尾的「車站」或「站」,讓「臺北車站」對得上「台北」。 */
export function normalizeStationName(name: string): string {
  let n = name.replace(/臺/g, "台").trim();
  if (n.endsWith("車站")) n = n.slice(0, -2);
  else if (n.length >= 3 && n.endsWith("站")) n = n.slice(0, -1);
  return n;
}

interface RawStation {
  StationID?: string;
  StationName?: { Zh_tw?: string };
  StationPosition?: { PositionLat?: number; PositionLon?: number };
}

async function loadStations(apiBase: string, kind: string): Promise<RailStation[]> {
  const data = await tdxGet<RawStation[]>(`${apiBase}/Station?$format=JSON`);
  if (!data) throw new Error(`TDX ${kind} station list unavailable`);
  const stations: RailStation[] = [];
  for (const s of data) {
    const zh = s.StationName?.Zh_tw;
    if (!s.StationID || !zh) continue;
    const lat = s.StationPosition?.PositionLat;
    const lng = s.StationPosition?.PositionLon;
    stations.push({
      id: s.StationID,
      name: normalizeStationName(zh),
      lat: typeof lat === "number" ? lat : null,
      lng: typeof lng === "number" ? lng : null,
    });
  }
  if (stations.length === 0) throw new Error(`TDX ${kind} station list empty`);
  return stations;
}

/** 台鐵車站清單;拿不到(同步失敗且無快取)回 null,不丟例外。 */
export async function getTraStations(): Promise<RailStation[] | null> {
  try {
    return await cached("repo:tra:stations", STATION_CACHE_MS, () =>
      loadStations(TRA_API_BASE, "TRA"),
    );
  } catch {
    return null;
  }
}

/** 高鐵車站清單;拿不到(同步失敗且無快取)回 null,不丟例外。 */
export async function getThsrStations(): Promise<RailStation[] | null> {
  try {
    return await cached("repo:thsr:stations", STATION_CACHE_MS, () =>
      loadStations(THSR_API_BASE, "THSR"),
    );
  } catch {
    return null;
  }
}
