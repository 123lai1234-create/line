import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 客運(公路/國道客運)靜態資料 Repository — Route / Schedule / StopOfRoute
// ────────────────────────────────────────────────────────────────────────
// 策略:TDX 免費額度 rate limit 很緊,查詢時逐次打 TDX 容易被限流,
// 所以靜態資料(路線、班表、行經站牌)一律集中經這個 repo 存取,
// service(intercity.ts)只依賴 IntercityRepository 介面,不直接碰
// tdxGet 拿靜態資料。之後改成「先同步進自己的 DB、查詢讀 DB」時,
// 只要換掉 tdxIntercityRepo 這個實作,service 不用動。
//
// 目前實作:TDX v2 Bus InterCity 端點 + 程序內快取
//   (官方路徑大小寫是 InterCity,出處:TDX 官方 Swagger
//    「公共運輸-公車」OAS https://tdx.transportdata.tw/api-service/swagger)
//   - routeByName / schedulesByName / stopOfRouteByName:走 {RouteName} 端點
//   - allRoutes:全量 Route 清單(起訖查詢在本地過濾,避免逐路線 fan-out)
//   - 失敗(API 錯誤/限流)一律回 null 且不寫快取,讓下次查詢重試;
//     查無資料回空陣列。ETA 即時資料不在這裡(變動快,service 自帶短快取)。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Bus";
const ROUTE_CACHE_MS = 30 * 60 * 1000;
const ALL_ROUTES_CACHE_MS = 6 * 60 * 60 * 1000;
const SCHEDULE_CACHE_MS = 30 * 60 * 1000;
const STOP_OF_ROUTE_CACHE_MS = 6 * 60 * 60 * 1000;

export interface NameType {
  Zh_tw?: string;
  En?: string;
}

/** TDX BusRoute(只列用到的欄位,其餘忽略)。 */
export interface IntercityRoute {
  RouteUID?: string;
  RouteName?: NameType;
  /** 11:市區 12:公路客運 13:國道客運 14:接駁車 */
  BusRouteType?: number;
  Operators?: { OperatorName?: NameType }[];
  DepartureStopNameZh?: string;
  DestinationStopNameZh?: string;
}

export interface ServiceDay {
  Sunday?: number;
  Monday?: number;
  Tuesday?: number;
  Wednesday?: number;
  Thursday?: number;
  Friday?: number;
  Saturday?: number;
  NationalHolidays?: number;
}

export interface ScheduleStopTime {
  StopSequence?: number;
  StopName?: NameType;
  ArrivalTime?: string;
  DepartureTime?: string;
}

export interface ScheduleTimetable {
  TripID?: string;
  ServiceDay?: ServiceDay;
  StopTimes?: ScheduleStopTime[];
}

export interface ScheduleFrequency {
  StartTime?: string;
  EndTime?: string;
  MinHeadwayMins?: number;
  MaxHeadwayMins?: number;
  ServiceDay?: ServiceDay;
}

/** TDX BusSchedule(依 SubRoute + Direction 分筆)。 */
export interface IntercitySchedule {
  RouteName?: NameType;
  SubRouteName?: NameType;
  Direction?: number;
  OperatorID?: string;
  OperatorCode?: string;
  Timetables?: ScheduleTimetable[];
  Frequencys?: ScheduleFrequency[];
}

export interface StopOfRouteStop {
  StopSequence?: number;
  StopName?: NameType;
}

/** TDX BusStopOfRoute(依 SubRoute + Direction 分筆)。 */
export interface IntercityStopOfRoute {
  Direction?: number;
  SubRouteName?: NameType;
  Stops?: StopOfRouteStop[];
}

export interface IntercityRepository {
  /** 依路線名查路線基本資料(業者/起訖);失敗回 null、查無回 []。 */
  routeByName(routeName: string): Promise<IntercityRoute[] | null>;
  /** 全部客運路線清單(起訖查詢本地過濾用);失敗回 null。 */
  allRoutes(): Promise<IntercityRoute[] | null>;
  /** 依路線名查班表;失敗回 null、查無回 []。 */
  schedulesByName(routeName: string): Promise<IntercitySchedule[] | null>;
  /** 依路線名查行經站牌;失敗回 null、查無回 []。 */
  stopOfRouteByName(routeName: string): Promise<IntercityStopOfRoute[] | null>;
}

// ── TDX 實作(之後換 DB 只換這一層) ────────────────────────────────

/** cached() 包裝:loader 回 null 視為失敗,不寫快取並轉回 null。 */
async function cachedOrNull<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T | null>,
): Promise<T | null> {
  try {
    return await cached(key, ttlMs, async () => {
      const r = await loader();
      if (r === null) throw new Error("TDX intercity data unavailable");
      return r;
    });
  } catch {
    return null;
  }
}

async function fetchAllRoutes(): Promise<IntercityRoute[] | null> {
  // 起訖查詢只需要這幾個欄位,$select 把全量 payload 壓小;
  // $select 若被 TDX 拒絕(null),退回不帶 $select 再試一次。
  const select = encodeURIComponent(
    "RouteUID,RouteName,BusRouteType,Operators,DepartureStopNameZh,DestinationStopNameZh",
  );
  const slim = await tdxGet<IntercityRoute[]>(`${API_BASE}/Route/InterCity?$format=JSON&$select=${select}`);
  if (slim) return slim;
  return tdxGet<IntercityRoute[]>(`${API_BASE}/Route/InterCity?$format=JSON`);
}

function sameRouteName(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const norm = (s: string) => s.replace(/臺/g, "台").trim();
  return norm(a) === norm(b);
}

async function fetchRouteByName(routeName: string): Promise<IntercityRoute[] | null> {
  const data = await tdxGet<IntercityRoute[]>(
    `${API_BASE}/Route/InterCity/${encodeURIComponent(routeName)}?$format=JSON`,
  );
  if (data && data.length > 0) return data;
  // {RouteName} 端點對部分路線會回 404(實測 1815 曾回 Resource Not Found),
  // 改從全量清單找同名路線;全量也失敗才回 null 分辨「查無」與「失敗」。
  const all = await fetchAllRoutesCached();
  if (all === null) return data; // data 是 [] 就回 [],是 null 就回 null
  return all.filter((r) => sameRouteName(r.RouteName?.Zh_tw, routeName));
}

function fetchAllRoutesCached(): Promise<IntercityRoute[] | null> {
  return cachedOrNull("intercity:routes:all", ALL_ROUTES_CACHE_MS, fetchAllRoutes);
}

export const tdxIntercityRepo: IntercityRepository = {
  routeByName(routeName) {
    return cachedOrNull(`intercity:route:${routeName}`, ROUTE_CACHE_MS, () =>
      fetchRouteByName(routeName),
    );
  },
  allRoutes() {
    return fetchAllRoutesCached();
  },
  schedulesByName(routeName) {
    return cachedOrNull(`intercity:schedule:${routeName}`, SCHEDULE_CACHE_MS, () =>
      tdxGet<IntercitySchedule[]>(
        `${API_BASE}/Schedule/InterCity/${encodeURIComponent(routeName)}?$format=JSON`,
      ),
    );
  },
  stopOfRouteByName(routeName) {
    return cachedOrNull(`intercity:stopofroute:${routeName}`, STOP_OF_ROUTE_CACHE_MS, () =>
      tdxGet<IntercityStopOfRoute[]>(
        `${API_BASE}/StopOfRoute/InterCity/${encodeURIComponent(routeName)}?$format=JSON`,
      ),
    );
  },
};
