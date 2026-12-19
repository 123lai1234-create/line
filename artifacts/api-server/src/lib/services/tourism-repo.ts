import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 觀光活動資料 Repository — TDX Tourism Activity 的「唯一」存取點
// (比照 stations-repo / parking-repo 的模式)。
// ────────────────────────────────────────────────────────────────────────
// 策略:TDX 免費額度很緊,活動資料一律集中經這個 repo 存取,
// service(tourism.ts)不直接打 TDX Tourism 端點。之後改成「先同步
// 進 DB、查詢讀 DB」時只改本檔案,呼叫端不用動。
//
// 快取 TTL 用 1 小時,不用其他 repo 的 24 小時:活動清單是「半動態」
// 資料——主辦單位會新增/下架活動,日期也會隨時間過期;24 小時太舊
// (今天新增的週末活動明天才看得到),但它也不是即時資料,不必
// 像公車 ETA 那樣用秒級短快取。1 小時兼顧額度與新鮮度。
//
// 端點與欄位查證(2026-12-19;本機無 TDX 憑證,無金鑰實打兩支端點
// 皆回 401 確認路徑存在,欄位以 TDX 觀光資訊 API 規格與實際串接
// 案例的型別轉錄交叉比對,比照 bike/parking 的規格查證、非真金鑰
// 實打):
//   - 全台:/v2/Tourism/Activity
//   - 縣市:/v2/Tourism/Activity/{City}(City 代碼如 Taipei)
//   - 欄位:ActivityID / ActivityName / Description(常很長,顯示
//     前要截斷) / Location(場地敘述) / Address / Organizer /
//     StartTime / EndTime(ISO 時間字串) / Cycle(週期性活動的
//     週期敘述,如「每週六日」) / City(縣市中文名,如「臺北市」) /
//     WebsiteUrl。
//   - OData $top 預設只有 30 筆,全台活動有數千筆,loader 一律
//     $top/$skip 分頁抓到短頁為止(比照 parking-repo)。
// ════════════════════════════════════════════════════════════════════════

export const TOURISM_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Tourism";
const ACTIVITY_CACHE_MS = 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

// ── 縣市清單(TDX Tourism 的 City 代碼,全 22 縣市) ────────────────
export interface TourismCity {
  /** TDX City 代碼(端點路徑用) */
  code: string;
  /** 顯示用縣市名(台,正規化後) */
  label: string;
}

export const TOURISM_CITIES: TourismCity[] = [
  { code: "Keelung", label: "基隆市" },
  { code: "Taipei", label: "台北市" },
  { code: "NewTaipei", label: "新北市" },
  { code: "Taoyuan", label: "桃園市" },
  { code: "Hsinchu", label: "新竹市" },
  { code: "HsinchuCounty", label: "新竹縣" },
  { code: "MiaoliCounty", label: "苗栗縣" },
  { code: "Taichung", label: "台中市" },
  { code: "ChanghuaCounty", label: "彰化縣" },
  { code: "NantouCounty", label: "南投縣" },
  { code: "YunlinCounty", label: "雲林縣" },
  { code: "Chiayi", label: "嘉義市" },
  { code: "ChiayiCounty", label: "嘉義縣" },
  { code: "Tainan", label: "台南市" },
  { code: "Kaohsiung", label: "高雄市" },
  { code: "PingtungCounty", label: "屏東縣" },
  { code: "YilanCounty", label: "宜蘭縣" },
  { code: "HualienCounty", label: "花蓮縣" },
  { code: "TaitungCounty", label: "台東縣" },
  { code: "PenghuCounty", label: "澎湖縣" },
  { code: "KinmenCounty", label: "金門縣" },
  { code: "LienchiangCounty", label: "連江縣" },
];

export function tourismCityByCode(code: string): TourismCity | null {
  return TOURISM_CITIES.find((c) => c.code === code) ?? null;
}

/** 縣市名比對正規化:臺→台。 */
export function normalizeCityText(s: string): string {
  return (s ?? "").replace(/臺/g, "台").trim();
}

/** 由中文縣市名(可含混寫的臺)找 TourismCity;找不到回 null。 */
export function tourismCityByLabel(label: string): TourismCity | null {
  const key = normalizeCityText(label);
  return TOURISM_CITIES.find((c) => c.label === key) ?? null;
}

// ── 活動資料 ────────────────────────────────────────────────────────
export interface ActivityEntry {
  activityId: string;
  /** 活動名稱(臺→台) */
  name: string;
  /** 所屬縣市(由記錄的 City 欄位解析;解析不到為 null) */
  city: TourismCity | null;
  /** 場地敘述(Location,原文可能很長;顯示前由 service 摘要) */
  location: string;
  address: string;
  /** 活動說明(原文,常很長;顯示前由 service 截斷成一行) */
  description: string;
  organizer: string;
  /** 開始時間(epoch ms);解析不到的記錄不會進清單 */
  startMs: number;
  /** 結束時間(epoch ms);缺值時 = startMs */
  endMs: number;
  /** 週期性活動的週期敘述(如「每週六、日」),非週期活動為空字串 */
  cycle: string;
}

interface RawActivity {
  ActivityID?: string;
  ActivityName?: string;
  Description?: string;
  Location?: string;
  Address?: string;
  Organizer?: string;
  StartTime?: string;
  EndTime?: string;
  Cycle?: string;
  City?: string;
}

/**
 * TDX 時間字串 → epoch ms。TDX 格式形如 "2026-12-19T00:00:00+08:00",
 * 偶爾沒有時區尾綴——那種一律當台北時間解讀(直接 Date.parse 會被
 * 伺服器本地時區影響,Render 是 UTC 會差 8 小時)。
 */
export function parseTdxTimeMs(s: string | undefined): number | null {
  if (!s) return null;
  let t = s.trim().replace(" ", "T");
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(t)) t = `${t}+08:00`;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * TDX OData 分頁抓全量(比照 parking-repo 的 fetchParkingAllPages):
 * 任一頁失敗就整批丟錯(上層 cached 不寫快取,下次重試)。
 */
export async function fetchTourismAllPages<T>(baseUrl: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const data = await tdxGet<unknown>(`${baseUrl}${sep}$top=${PAGE_SIZE}&$skip=${page * PAGE_SIZE}`);
    if (data === null || data === undefined) {
      throw new Error(`TDX tourism page unavailable: ${baseUrl}`);
    }
    const rows = (Array.isArray(data)
      ? data
      : (Object.values(data as Record<string, unknown>).find((v) => Array.isArray(v)) as unknown[] | undefined)) as T[] | undefined;
    if (!rows) throw new Error(`TDX tourism page shape unexpected: ${baseUrl}`);
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

function toEntry(r: RawActivity, fallbackCity: TourismCity | null): ActivityEntry | null {
  const name = normalizeCityText(r.ActivityName ?? "");
  const startMs = parseTdxTimeMs(r.StartTime);
  if (!name || startMs === null) return null;
  const endMs = parseTdxTimeMs(r.EndTime) ?? startMs;
  return {
    activityId: (r.ActivityID ?? "").trim(),
    name,
    city: (r.City ? tourismCityByLabel(r.City) : null) ?? fallbackCity,
    location: normalizeCityText(r.Location ?? ""),
    address: normalizeCityText(r.Address ?? ""),
    description: (r.Description ?? "").replace(/\s+/g, " ").trim(),
    organizer: normalizeCityText(r.Organizer ?? ""),
    startMs,
    endMs: Math.max(endMs, startMs),
    cycle: normalizeCityText(r.Cycle ?? ""),
  };
}

async function loadActivities(city: TourismCity | null): Promise<ActivityEntry[]> {
  const path = city ? `${TOURISM_API_BASE}/Activity/${city.code}` : `${TOURISM_API_BASE}/Activity`;
  const data = await fetchTourismAllPages<RawActivity>(`${path}?$format=JSON`);
  const out: ActivityEntry[] = [];
  for (const r of data) {
    const entry = toEntry(r, city);
    if (entry) out.push(entry);
  }
  return out;
}

/**
 * 活動清單:city 為 null = 全台。同步失敗且無快取回 null
 * (空陣列是合法結果,代表該範圍目前沒有活動資料)。
 * 快取 1 小時(理由見檔頭)。
 */
export async function getActivities(city: TourismCity | null): Promise<ActivityEntry[] | null> {
  try {
    return await cached(`tourism-repo:activities:${city?.code ?? "all"}`, ACTIVITY_CACHE_MS, () =>
      loadActivities(city),
    );
  } catch {
    return null;
  }
}
