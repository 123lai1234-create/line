import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// YouBike 站點靜態資料 Repository — 各縣市租借站清單的「唯一」存取點
// ────────────────────────────────────────────────────────────────────────
// 策略比照 stations-repo.ts / metro-repo.ts:TDX 免費額度很緊,
// 靜態資料一律集中經這個 repo 存取(程序內快取包 TDX 同步 loader),
// service(bike.ts)不直接打 TDX 站點端點。之後改成「先同步進 DB、
// 查詢讀 DB」時只改本檔案,呼叫端不用動。
//
// 端點形狀以 TDX 公共自行車 v2 規格為準(2026-12-19 對照官方
// OpenAPI 規格查證;本機無 TDX 憑證可實打,無金鑰時端點回 401):
//   - 路徑是 /v2/Bike/Station/City/{City}(中間有 City 段,比照
//     公車 EstimatedTimeOfArrival/City 的形狀),不是 /Station/{City}。
//   - Station 欄位:StationUID / StationID / StationName{Zh_tw} /
//     StationPosition{PositionLat, PositionLon} / BikesCapacity /
//     ServiceType(1=YouBike 1.0、2=YouBike 2.0、3=Moovo)。
//   - 站名帶系統前綴(例「YouBike2.0_捷運西門站」),顯示前要剝掉。
//   - Bike 的城市清單共 15 個(見 BIKE_CITIES);金門 KinmenCounty
//     只有自行車道資料、沒有租借站,不在清單內。
//   - Availability 是即時資料,不放 repo(比照公車 ETA / 捷運
//     LiveBoard 例外),由 bike.ts 自帶 30 秒短快取;兩邊用
//     StationUID 對 join(Availability 本身沒有站名)。
//
// 快取:站點清單是靜態資料,24 小時(與 stations-repo 同級)。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Bike";
const STATIC_CACHE_MS = 24 * 60 * 60 * 1000;

export interface BikeCity {
  /** TDX City 代碼 */
  code: string;
  /** 顯示用縣市名 */
  label: string;
  /** 縣市中心座標(判斷「座標最近的城市」用,概略值即可) */
  lat: number;
  lng: number;
}

/** TDX Bike 實際有租借站資料的 15 個縣市。 */
export const BIKE_CITIES: BikeCity[] = [
  { code: "Taipei", label: "台北市", lat: 25.033, lng: 121.565 },
  { code: "NewTaipei", label: "新北市", lat: 25.012, lng: 121.465 },
  { code: "Taoyuan", label: "桃園市", lat: 24.993, lng: 121.301 },
  { code: "Hsinchu", label: "新竹市", lat: 24.804, lng: 120.971 },
  { code: "HsinchuCounty", label: "新竹縣", lat: 24.827, lng: 121.013 },
  { code: "MiaoliCounty", label: "苗栗縣", lat: 24.565, lng: 120.822 },
  { code: "Taichung", label: "台中市", lat: 24.163, lng: 120.647 },
  { code: "ChanghuaCounty", label: "彰化縣", lat: 24.052, lng: 120.544 },
  { code: "YunlinCounty", label: "雲林縣", lat: 23.699, lng: 120.527 },
  { code: "Chiayi", label: "嘉義市", lat: 23.48, lng: 120.449 },
  { code: "ChiayiCounty", label: "嘉義縣", lat: 23.459, lng: 120.293 },
  { code: "Tainan", label: "台南市", lat: 22.992, lng: 120.185 },
  { code: "Kaohsiung", label: "高雄市", lat: 22.62, lng: 120.312 },
  { code: "PingtungCounty", label: "屏東縣", lat: 22.683, lng: 120.488 },
  { code: "TaitungCounty", label: "台東縣", lat: 22.758, lng: 121.145 },
];

export function bikeCityByCode(code: string): BikeCity | null {
  return BIKE_CITIES.find((c) => c.code === code) ?? null;
}

export interface BikeStationEntry {
  city: BikeCity;
  /** 與 Availability join 的鍵 */
  stationUid: string;
  stationId: string;
  /** 顯示用站名(臺→台、已剝掉 YouBike2.0_ 之類的系統前綴) */
  displayName: string;
  lat: number | null;
  lng: number | null;
  /** 總車格數 */
  capacity: number | null;
  /** 1=YouBike 1.0、2=YouBike 2.0、3=Moovo */
  serviceType: number | null;
}

// ── Station ─────────────────────────────────────────────────────────
interface RawBikeStation {
  StationUID?: string;
  StationID?: string;
  StationName?: { Zh_tw?: string };
  StationPosition?: { PositionLat?: number; PositionLon?: number };
  BikesCapacity?: number | null;
  ServiceType?: number;
}

/** 站名正規化:臺→台、剝掉「YouBike2.0_」「YouBike1.0_」「Moovo_」前綴。 */
export function cleanBikeStationName(zh: string): string {
  return zh
    .replace(/臺/g, "台")
    .replace(/^YouBike\s?[12]\.0_/i, "")
    .replace(/^Moovo_/i, "")
    .trim();
}

async function loadStations(city: BikeCity): Promise<BikeStationEntry[]> {
  const data = await tdxGet<RawBikeStation[]>(
    `${API_BASE}/Station/City/${city.code}?$format=JSON`,
  );
  if (!data) throw new Error(`TDX bike ${city.code} station list unavailable`);
  const out: BikeStationEntry[] = [];
  for (const s of data) {
    const zh = s.StationName?.Zh_tw;
    if (!s.StationUID || !zh) continue;
    const lat = s.StationPosition?.PositionLat;
    const lng = s.StationPosition?.PositionLon;
    out.push({
      city,
      stationUid: s.StationUID,
      stationId: s.StationID ?? "",
      displayName: cleanBikeStationName(zh),
      lat: typeof lat === "number" ? lat : null,
      lng: typeof lng === "number" ? lng : null,
      capacity: typeof s.BikesCapacity === "number" ? s.BikesCapacity : null,
      serviceType: typeof s.ServiceType === "number" ? s.ServiceType : null,
    });
  }
  return out;
}

/** 單一城市的站點清單;同步失敗且無快取回 null(空陣列是合法結果,不算失敗)。 */
export async function getBikeStations(code: string): Promise<BikeStationEntry[] | null> {
  const city = bikeCityByCode(code);
  if (!city) return null;
  try {
    return await cached(`bike-repo:stations:${code}`, STATIC_CACHE_MS, () => loadStations(city));
  } catch {
    return null;
  }
}

/**
 * 用站名關鍵字跨全部城市搜尋站點(站名包含關鍵字即命中):
 * 以關鍵字開頭的站名排前面,其次名字較短的(通常比較像主要站)。
 * 全部城市都同步失敗 → 回 null(分辨「查不到站」與「資料拿不到」);
 * 有載入成功但沒對到 → 回空陣列。
 */
export async function searchBikeStations(keyword: string): Promise<BikeStationEntry[] | null> {
  const kw = keyword.replace(/臺/g, "台").trim();
  if (!kw) return [];
  const perCity = await Promise.all(BIKE_CITIES.map((c) => getBikeStations(c.code)));
  if (perCity.every((r) => r === null)) return null;
  const hits = perCity
    .flatMap((r) => r ?? [])
    .filter((s) => s.displayName.includes(kw));
  hits.sort(
    (a, b) =>
      Number(b.displayName.startsWith(kw)) - Number(a.displayName.startsWith(kw)) ||
      a.displayName.length - b.displayName.length,
  );
  return hits;
}
