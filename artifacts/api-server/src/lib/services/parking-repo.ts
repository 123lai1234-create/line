import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 停車場靜態資料 Repository — 各縣市路外停車場清單的「唯一」存取點
// ────────────────────────────────────────────────────────────────────────
// 策略比照 stations-repo.ts / bike-repo.ts:TDX 免費額度很緊,
// 靜態資料一律集中經這個 repo 存取(程序內快取包 TDX 同步 loader),
// service(parking.ts)不直接打 TDX 停車場基本資料端點。之後改成
// 「先同步進 DB、查詢讀 DB」時只改本檔案,呼叫端不用動。
//
// 端點與欄位以交通部「停車資料標準」V1.1 與 TDX Parking API 規格
// 查證(2026-12-19;本機無 TDX 憑證可實打,無金鑰時端點回 401):
//   - 基本資料:/v2/Parking/OffStreet/CarPark/City/{City}
//     欄位:CarParkID / CarParkName{Zh_tw} / Description /
//     CarParkPosition{PositionLat, PositionLon} / Address /
//     FareDescription(收費文字描述,常很長,顯示前要摘要) /
//     LiveOccupancyAvailable(0/1,是否提供即時車位)。
//     注意:CarPark 本身沒有 TotalSpaces——總車位在即時端點的
//     TotalSpaces,不要來這裡找。
//   - 即時餘位:/v2/Parking/OffStreet/ParkingAvailability/City/{City}
//     (不是 CarParkAvailability,那支不存在)。即時資料不放 repo,
//     由 parking.ts 自帶 45 秒短快取;兩邊用 CarParkID 對 join
//     (CarParkID 只在同縣市內唯一,join 時不可跨城市)。
//   - OData 的 $top 預設只有 30 筆,大城市停車場有數百筆,
//     loader 一律用 $top/$skip 分頁抓到短頁為止。
//
// 快取:停車場清單是靜態資料,24 小時(與 bike-repo 同級)。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Parking/OffStreet";
const STATIC_CACHE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

export interface ParkingCity {
  /** TDX City 代碼 */
  code: string;
  /** 顯示用縣市名 */
  label: string;
  /** 縣市中心座標(判斷「座標最近的城市」用,概略值即可) */
  lat: number;
  lng: number;
}

/** TDX Parking 有路外停車場資料的 19 個縣市(離島三縣市無介接)。 */
export const PARKING_CITIES: ParkingCity[] = [
  { code: "Keelung", label: "基隆市", lat: 25.131, lng: 121.744 },
  { code: "Taipei", label: "台北市", lat: 25.033, lng: 121.565 },
  { code: "NewTaipei", label: "新北市", lat: 25.012, lng: 121.465 },
  { code: "Taoyuan", label: "桃園市", lat: 24.993, lng: 121.301 },
  { code: "Hsinchu", label: "新竹市", lat: 24.804, lng: 120.971 },
  { code: "HsinchuCounty", label: "新竹縣", lat: 24.827, lng: 121.013 },
  { code: "MiaoliCounty", label: "苗栗縣", lat: 24.565, lng: 120.822 },
  { code: "Taichung", label: "台中市", lat: 24.163, lng: 120.647 },
  { code: "ChanghuaCounty", label: "彰化縣", lat: 24.052, lng: 120.544 },
  { code: "NantouCounty", label: "南投縣", lat: 23.961, lng: 120.971 },
  { code: "YunlinCounty", label: "雲林縣", lat: 23.699, lng: 120.527 },
  { code: "Chiayi", label: "嘉義市", lat: 23.48, lng: 120.449 },
  { code: "ChiayiCounty", label: "嘉義縣", lat: 23.459, lng: 120.293 },
  { code: "Tainan", label: "台南市", lat: 22.992, lng: 120.185 },
  { code: "Kaohsiung", label: "高雄市", lat: 22.62, lng: 120.312 },
  { code: "PingtungCounty", label: "屏東縣", lat: 22.683, lng: 120.488 },
  { code: "YilanCounty", label: "宜蘭縣", lat: 24.702, lng: 121.738 },
  { code: "HualienCounty", label: "花蓮縣", lat: 23.974, lng: 121.606 },
  { code: "TaitungCounty", label: "台東縣", lat: 22.758, lng: 121.145 },
];

export function parkingCityByCode(code: string): ParkingCity | null {
  return PARKING_CITIES.find((c) => c.code === code) ?? null;
}

export interface CarParkEntry {
  city: ParkingCity;
  /** 與 ParkingAvailability join 的鍵(只在同縣市內唯一) */
  carParkId: string;
  /** 顯示用場名(臺→台) */
  displayName: string;
  address: string;
  lat: number | null;
  lng: number | null;
  /** 收費文字描述(原文,可能很長;顯示前用 parking.ts 的摘要函式) */
  fareDescription: string;
  /** 是否提供即時車位(0/1);TDX 未給時為 null */
  liveOccupancy: number | null;
}

// ── CarPark 基本資料 ────────────────────────────────────────────────
interface RawCarPark {
  CarParkID?: string;
  CarParkName?: { Zh_tw?: string };
  CarParkPosition?: { PositionLat?: number; PositionLon?: number };
  Address?: string;
  FareDescription?: string;
  LiveOccupancyAvailable?: number;
}

/**
 * TDX OData 分頁抓全量:$top 預設只有 30 筆,不分頁會只拿到第一頁。
 * 任一頁失敗就整批丟錯(上層 cached 不寫快取,下次重試)。
 */
export async function fetchParkingAllPages<T>(baseUrl: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const data = await tdxGet<T[]>(
      `${baseUrl}${sep}$top=${PAGE_SIZE}&$skip=${page * PAGE_SIZE}`,
    );
    if (!data) throw new Error(`TDX parking page unavailable: ${baseUrl}`);
    out.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return out;
}

async function loadCarParks(city: ParkingCity): Promise<CarParkEntry[]> {
  const data = await fetchParkingAllPages<RawCarPark>(
    `${API_BASE}/CarPark/City/${city.code}?$format=JSON`,
  );
  const out: CarParkEntry[] = [];
  for (const p of data) {
    const zh = p.CarParkName?.Zh_tw;
    if (!p.CarParkID || !zh) continue;
    const lat = p.CarParkPosition?.PositionLat;
    const lng = p.CarParkPosition?.PositionLon;
    out.push({
      city,
      carParkId: p.CarParkID,
      displayName: zh.replace(/臺/g, "台").trim(),
      address: (p.Address ?? "").replace(/臺/g, "台").trim(),
      lat: typeof lat === "number" ? lat : null,
      lng: typeof lng === "number" ? lng : null,
      fareDescription: (p.FareDescription ?? "").trim(),
      liveOccupancy: typeof p.LiveOccupancyAvailable === "number" ? p.LiveOccupancyAvailable : null,
    });
  }
  return out;
}

/** 單一城市的停車場清單;同步失敗且無快取回 null(空陣列是合法結果,不算失敗)。 */
export async function getCarParks(code: string): Promise<CarParkEntry[] | null> {
  const city = parkingCityByCode(code);
  if (!city) return null;
  try {
    return await cached(`parking-repo:carparks:${code}`, STATIC_CACHE_MS, () => loadCarParks(city));
  } catch {
    return null;
  }
}

/**
 * 用關鍵字跨全部城市搜尋停車場:場名或地址包含關鍵字即命中。
 * 排序:場名以關鍵字開頭 > 場名包含 > 只有地址包含,同級名字短的在前。
 * 全部城市都同步失敗 → 回 null(分辨「查不到」與「資料拿不到」);
 * 有載入成功但沒對到 → 回空陣列(上層會改走 geocode 找附近)。
 */
export async function searchCarParks(keyword: string): Promise<CarParkEntry[] | null> {
  const kw = keyword.replace(/臺/g, "台").trim();
  if (!kw) return [];
  const perCity = await Promise.all(PARKING_CITIES.map((c) => getCarParks(c.code)));
  if (perCity.every((r) => r === null)) return null;
  const hits = perCity
    .flatMap((r) => r ?? [])
    .filter((p) => p.displayName.includes(kw) || p.address.includes(kw));
  const rank = (p: CarParkEntry): number => {
    if (p.displayName.startsWith(kw)) return 0;
    if (p.displayName.includes(kw)) return 1;
    return 2;
  };
  hits.sort((a, b) => rank(a) - rank(b) || a.displayName.length - b.displayName.length);
  return hits;
}
