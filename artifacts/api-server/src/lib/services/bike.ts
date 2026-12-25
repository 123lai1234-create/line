import { fetchWithTimeout, textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled, tdxGet } from "./tdx";
import {
  BIKE_CITIES,
  getBikeStations,
  searchBikeStations,
  type BikeCity,
  type BikeStationEntry,
} from "./bike-repo";
import { distanceKm } from "./nav";
import { getUserLocation } from "./user-locations";

// ════════════════════════════════════════════════════════════════════════
// 查 YouBike 即時車位 — 用存過的位置找最近的站,或用站名關鍵字搜尋,
// 回每站可借幾台、可還幾格,資料來源:交通部 TDX v2 Bike。
// 認證共用 tdx.ts,與台鐵/高鐵/公車共用同一組
// TDX_CLIENT_ID / TDX_CLIENT_SECRET。
//
// 端點形狀以 TDX 公共自行車 v2 規格為準(2026-12-19 對照官方
// OpenAPI 規格查證):
//   - /v2/Bike/Availability/City/{City}:只有 StationUID 與車數,
//     沒有站名 → 一律用 StationUID 跟 bike-repo 的站點清單 join。
//   - 欄位:AvailableRentBikes 可借、AvailableReturnBikes 可還、
//     AvailableRentBikesDetail{GeneralBikes, ElectricBikes} 一般車/
//     電輔車拆分、ServiceStatus(0=停止營運、1=正常營運、
//     2=暫停營運;暫停的站車數可能是 null)。
//   - Availability 是即時資料:比照公車 ETA / 捷運 LiveBoard 的
//     模式在本檔自帶 30 秒短快取(不進 repo)。
//   - 2026-12-25 補官方備援(比照 rail-timetable 來源鏈):TDX
//     Availability 失敗或回空時,改用微笑單車官方即時資料
//     (apis.youbike.com.tw/json/station-yb2.json,免金鑰、全台
//     YouBike 2.0 共約一萬站,每分鐘更新)接手:官方 station_no
//     就是 TDX 的 StationID,經 bike-repo 站點清單轉成 StationUID
//     再 join。官方檔只含 2.0——1.0 與 Moovo(彰化/雲林)站點在
//     備援模式下會顯示「無即時資料」,不假裝有數。官方檔本身要
//     過新鮮度檢查(最新 updated_at 距今 3 小時內),過期整包視為
//     失敗,絕不把舊資料當即時。兩來源全滅才回「查詢暫時失敗」。
//
// 城市判定:使用者位置 → 取中心座標最近的 2 個城市都查再合併排序,
// 台北/新北這類跨界地帶才不會只查一邊撲空。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Bike";
const AVAIL_CACHE_MS = 30 * 1000;
const MAX_NEARBY = 5;
const MAX_NAME_ROWS = 6;
/** 附近查詢要合併幾個最近城市的站點(跨縣市邊界防撲空) */
const NEARBY_CITY_COUNT = 2;

export function isBikeEnabled(): boolean {
  return isTdxEnabled();
}

/**
 * YouBike 品牌詞:講出品牌就算有意圖(大小寫不敏感)。
 * 「微笑單車」是 YouBike 在台灣的正式別名,「ubike / u-bike」是
 * 最常見的口語縮寫——2026-12-19 使用者實測:用 ubike/微笑單車問
 * 沒被攔截、掉進本地腦,腦還回「我沒辦法查 YouBike」,其實功能
 * 早就有,純粹是觸發詞太窄,所以把台灣常見講法一次補齊。
 */
const BIKE_BRAND_RE = /you\s?bike|u[\s-]?bike|微笑單車|優拜|公共自行車|公共腳踏車/i;

/**
 * 借車講法:「借/租」跟「腳踏車/自行車/單車」同時出現才算意圖
 * (借腳踏車、租單車、腳踏車哪裡借、哪裡可以借腳踏車…)。
 * 只有「腳踏車」三個字沒有借/租訊號不攔——「我想騎腳踏車去淡水」
 * 是閒聊,不是要查站點(測試有釘住)。
 */
const BIKE_BORROW_RE =
  /(?:借|租)(?:腳踏車|自行車|單車)|(?:腳踏車|自行車|單車)(?:哪裡|哪邊|在哪裡|在哪|去哪)?(?:借|租)/;

/** 訊息裡有沒有 YouBike 意圖訊號(有 → 就算解析不到也要回覆說明)。 */
export function hasBikeKeyword(raw: string): boolean {
  return BIKE_BRAND_RE.test(raw) || BIKE_BORROW_RE.test(raw);
}

export type BikeIntent = { kind: "nearby" } | { kind: "name"; keyword: string };

/**
 * 從訊息文字解析 YouBike 意圖。要有品牌詞或借車講法才算數
 * (見 hasBikeKeyword 的兩個正則)。
 * 認得的句型:
 *   「YouBike」「附近YouBike」「youbike」「ubike」「微笑單車」
 *   「借腳踏車」「腳踏車哪裡借」→ 用存過的位置找最近的站
 *   「YouBike 西門站」「ubike 西門站」「微笑單車 板橋車站」
 *   「西門站哪裡借腳踏車」→ 站名關鍵字搜尋
 * 只打品牌詞(選單按鈕文字)→ nearby 意圖,沒存過位置時由
 * bikeReply 回引導訊息(比照 nav 的作法)。
 */
export function parseBikeIntent(raw: string): BikeIntent | null {
  const text = raw.trim();
  if (!hasBikeKeyword(text)) return null;
  // 先把觸發詞與借車講法的零件全剝掉,剩下的就是站名關鍵字
  // (或空字串 = nearby)。「哪裡/可以/嗎」這類填充詞也一併清掉,
  // 例:「西門站哪裡借腳踏車」→「西門站」、「哪裡可以借腳踏車」→「」。
  const rest = text
    .replace(/you\s?bike/gi, " ")
    .replace(/u[\s-]?bike/gi, " ")
    .replace(/微笑單車|優拜|公共自行車|公共腳踏車/g, " ")
    .replace(/腳踏車|自行車|單車/g, " ")
    .replace(/借|租/g, " ")
    // 先把空白全去掉再清填充詞:品牌詞被換成空白會把「有 嗎」拆開,
    // 不去掉的話「有嗎」就對不起來(實測踩到)。站名關鍵字本身不含
    // 空白,全去掉不影響搜尋。
    .replace(/\s+/g, "")
    .replace(/哪裡|哪邊|在哪裡|在哪|有沒有|有嗎|可以|請問|幫我|我想|想要|我要|想|一下|嗎|呢/g, "")
    .replace(/^查詢|^查/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!rest || /^(附近(的)?|我附近|附近有嗎|有嗎)$/.test(rest)) return { kind: "nearby" };
  const keyword = rest.replace(/^附近(的)?\s*/, "").replace(/\s*附近$/, "").trim();
  if (!keyword) return { kind: "nearby" };
  return { kind: "name", keyword };
}

// ── Availability:即時車位(30 秒短快取,本檔自管,理由見檔頭) ──────
interface RawAvailability {
  StationUID?: string;
  /** 0=停止營運、1=正常營運、2=暫停營運 */
  ServiceStatus?: number;
  AvailableRentBikes?: number | null;
  AvailableReturnBikes?: number | null;
  AvailableRentBikesDetail?: {
    GeneralBikes?: number | null;
    ElectricBikes?: number | null;
  } | null;
}

export interface BikeAvailability {
  serviceStatus: number | null;
  /** 可借車數(暫停營運的站可能為 null) */
  rent: number | null;
  /** 可還空位數 */
  ret: number | null;
  /** 其中電輔車台數 */
  electric: number | null;
}

async function loadAvailability(city: BikeCity): Promise<Map<string, BikeAvailability>> {
  const data = await tdxGet<RawAvailability[]>(
    `${API_BASE}/Availability/City/${city.code}?$format=JSON`,
  );
  if (!data) throw new Error(`TDX bike ${city.code} availability unavailable`);
  const map = new Map<string, BikeAvailability>();
  for (const a of data) {
    if (!a.StationUID) continue;
    map.set(a.StationUID, {
      serviceStatus: typeof a.ServiceStatus === "number" ? a.ServiceStatus : null,
      rent: typeof a.AvailableRentBikes === "number" ? a.AvailableRentBikes : null,
      ret: typeof a.AvailableReturnBikes === "number" ? a.AvailableReturnBikes : null,
      electric:
        typeof a.AvailableRentBikesDetail?.ElectricBikes === "number"
          ? a.AvailableRentBikesDetail.ElectricBikes
          : null,
    });
  }
  // 回空陣列 = 上游沒給資料(2026-12-25 台鐵 OD 端點同型故障),
  // 當失敗處理,讓來源鏈往官方備援走,不把「沒資料」當「沒車」。
  if (map.size === 0) throw new Error(`TDX bike ${city.code} availability empty`);
  return map;
}

// ── 官方備援:微笑單車官方即時資料(免金鑰) ──────────────────────
const YOUBIKE_OFFICIAL_URL = "https://apis.youbike.com.tw/json/station-yb2.json";
const OFFICIAL_CACHE_MS = 60 * 1000;
/** 全台 2.0 約一萬站;低於門檻多半是抓到錯誤頁/殘缺檔,視為失敗。 */
const OFFICIAL_MIN_STATIONS = 1000;
/** 官方檔每分鐘更新;最新一筆 updated_at 超過 3 小時沒動 = 來源凍結。 */
const OFFICIAL_FRESH_MS = 3 * 60 * 60 * 1000;

function logBikeWarn(fields: Record<string, unknown>, msg: string): void {
  console.warn(JSON.stringify({ level: "warn", ...fields, msg }));
}

interface RawOfficialStation {
  station_no?: string;
  /** 1=營運中;其他值(實測有 2)保守視為暫停營運 */
  status?: number;
  available_spaces?: number | null;
  empty_spaces?: number | null;
  available_spaces_detail?: { eyb?: number | null } | null;
  updated_at?: string;
}

/** 官方全台站點即時資料(station_no → 車位);形狀/新鮮度不過關丟錯。 */
async function loadOfficialStations(): Promise<Map<string, BikeAvailability>> {
  const res = await fetchWithTimeout(YOUBIKE_OFFICIAL_URL, {}, 30_000);
  if (!res || !res.ok) {
    throw new Error(`youbike official unavailable: ${res?.status ?? "no response"}`);
  }
  const rows = (await res.json()) as RawOfficialStation[];
  if (!Array.isArray(rows) || rows.length < OFFICIAL_MIN_STATIONS) {
    throw new Error(`youbike official too small: ${Array.isArray(rows) ? rows.length : "not array"}`);
  }
  let latest = 0;
  for (const r of rows) {
    const t = Date.parse(String(r.updated_at ?? "").replace(" ", "T") + "+08:00");
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  if (!latest || Date.now() - latest > OFFICIAL_FRESH_MS) {
    throw new Error("youbike official data stale");
  }
  const map = new Map<string, BikeAvailability>();
  for (const r of rows) {
    if (!r.station_no) continue;
    map.set(r.station_no, {
      serviceStatus: r.status === 1 ? 1 : 2,
      rent: typeof r.available_spaces === "number" ? r.available_spaces : null,
      ret: typeof r.empty_spaces === "number" ? r.empty_spaces : null,
      electric:
        typeof r.available_spaces_detail?.eyb === "number" ? r.available_spaces_detail.eyb : null,
    });
  }
  if (map.size < OFFICIAL_MIN_STATIONS) throw new Error("youbike official parsed too small");
  return map;
}

async function getOfficialStations(): Promise<Map<string, BikeAvailability> | null> {
  try {
    return await cached(`bike:official:${bikeCacheGen}`, OFFICIAL_CACHE_MS, loadOfficialStations);
  } catch {
    return null;
  }
}

/** 官方資料轉成某城市的 UID 索引 map;該城市站點全不在官方檔內回 null。 */
async function loadOfficialAvailability(
  city: BikeCity,
): Promise<Map<string, BikeAvailability> | null> {
  const [official, stations] = await Promise.all([
    getOfficialStations(),
    getBikeStations(city.code),
  ]);
  if (!official || !stations) return null;
  const map = new Map<string, BikeAvailability>();
  for (const s of stations) {
    const o = official.get(s.stationId);
    if (o) map.set(s.stationUid, o);
  }
  if (map.size === 0) {
    logBikeWarn({ city: city.code }, "youbike official has no stations for city");
    return null;
  }
  return map;
}

export interface BikeAvailResult {
  map: Map<string, BikeAvailability>;
  /** true = 這次是官方備援接手(回覆頁尾的資料來源要照實標) */
  official: boolean;
}

let bikeCacheGen = 0;

/** 測試用:讓車位快取整代失效,每個案例從乾淨狀態開始。 */
export function resetBikeCacheForTests(): void {
  bikeCacheGen += 1;
}

/**
 * 某城市的即時車位(以 StationUID 索引):TDX 主來源 → 微笑單車
 * 官方備援;兩邊都失敗回 null(呼叫端顯示「查詢暫時失敗」),不寫
 * 失敗快取。
 */
async function getAvailability(city: BikeCity): Promise<BikeAvailResult | null> {
  try {
    const map = await cached(`bike:avail:${city.code}:${bikeCacheGen}`, AVAIL_CACHE_MS, () =>
      loadAvailability(city),
    );
    return { map, official: false };
  } catch {
    // 主來源失敗/回空 → 往官方備援走
  }
  try {
    const map = await cached(
      `bike:avail-official:${city.code}:${bikeCacheGen}`,
      AVAIL_CACHE_MS,
      async () => {
        const m = await loadOfficialAvailability(city);
        if (!m) throw new Error(`youbike official ${city.code} unavailable`);
        return m;
      },
    );
    logBikeWarn({ city: city.code }, "bike availability served by youbike official fallback");
    return { map, official: true };
  } catch {
    return null;
  }
}

// ── 回覆文案 ───────────────────────────────────────────────────────
const EXAMPLE_HINT =
  "這樣問我就會查:\n・YouBike(找你附近的站,要先傳過一次位置給我)\n・YouBike 西門站\n・微笑單車 板橋車站\n(查全台 YouBike 的即時可借/可還車數)";

const FAIL_TEXT = "YouBike 查詢暫時失敗,請稍後再試 🙏";

const NO_LOCATION_TEXT =
  "我還不知道你在哪裡,沒辦法幫你找附近的 YouBike 🙏\n" +
  "先傳一次你的位置給我:按輸入框旁的「＋」→ 選「位置」→ 傳送目前位置。\n" +
  "傳好之後再打「YouBike」就好。(我只會用你傳的這一次位置,不會即時追蹤你)\n" +
  "想用站名查也可以,直接打「YouBike 西門站」。";

function distanceText(km: number): string {
  return km < 1 ? `約 ${Math.max(50, Math.round(km * 1000))} 公尺` : `約 ${km.toFixed(1)} 公里`;
}

/** 一站一列:站名(+距離)+ 即時狀態;暫停營運的站不顯示車數。 */
function stationLine(
  station: BikeStationEntry,
  av: BikeAvailability | undefined,
  opts: { km?: number; withCity?: boolean } = {},
): string {
  const head =
    `・${station.displayName}` +
    (opts.withCity ? `(${station.city.label})` : "") +
    (opts.km !== undefined ? `(${distanceText(opts.km)})` : "");
  if (!av) return `${head}:無即時資料`;
  if (av.serviceStatus !== null && av.serviceStatus !== 1) return `${head}:暫停營運`;
  const rent = av.rent === null ? "—" : `${av.rent} 台`;
  const ret = av.ret === null ? "—" : `${av.ret} 格`;
  const elec = av.electric !== null && av.electric > 0 ? `(含電輔車 ${av.electric} 台)` : "";
  return `${head}:可借 ${rent}、可還 ${ret}${elec}`;
}

/** 離某座標中心最近的幾個有站城市(附近查詢合併用)。 */
function nearestCities(point: { lat: number; lng: number }, count: number): BikeCity[] {
  return [...BIKE_CITIES]
    .map((city) => ({ city, km: distanceKm(point, city) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, count)
    .map((x) => x.city);
}

/** router 呼叫入口:依意圖種類分流。 */
export async function bikeReply(intent: BikeIntent, userId?: string): Promise<LineMessage[]> {
  return intent.kind === "nearby" ? nearbyReply(userId) : nameReply(intent.keyword);
}

// ── 附近查詢(用存過的位置) ──────────────────────────────────────
async function nearbyReply(userId?: string): Promise<LineMessage[]> {
  const loc = userId ? await getUserLocation(userId) : null;
  if (!loc) return [textMessage(NO_LOCATION_TEXT)];
  const point = { lat: loc.lat, lng: loc.lng };
  const cities = nearestCities(point, NEARBY_CITY_COUNT);
  const stationLists = await Promise.all(cities.map((c) => getBikeStations(c.code)));
  if (stationLists.every((l) => l === null)) return [textMessage(FAIL_TEXT)];

  const candidates = stationLists
    .flatMap((l) => l ?? [])
    .flatMap((s) =>
      s.lat === null || s.lng === null
        ? []
        : [{ station: s, km: distanceKm(point, { lat: s.lat, lng: s.lng }) }],
    )
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_NEARBY);
  if (candidates.length === 0) {
    return [textMessage(`你附近好像沒有 YouBike 站點 🤔 換個位置,或用站名查:\n${EXAMPLE_HINT}`)];
  }

  const availByCity = new Map<string, BikeAvailResult | null>();
  await Promise.all(
    cities.map(async (c) => availByCity.set(c.code, await getAvailability(c))),
  );
  // 兩來源全滅 → 明說查詢失敗,不逐站掛「無即時資料」假裝查過
  if ([...availByCity.values()].every((r) => r === null)) return [textMessage(FAIL_TEXT)];
  const rows = candidates.map(({ station, km }) =>
    stationLine(station, availByCity.get(station.city.code)?.map.get(station.stationUid), { km }),
  );
  const src = [...availByCity.values()].some((r) => r?.official) ? "微笑單車官方" : "交通部 TDX";
  return [
    textMessage(`🚲 你附近的 YouBike\n${rows.join("\n")}\n(即時資訊僅供參考;資料來源:${src})`),
  ];
}

// ── 站名關鍵字查詢 ─────────────────────────────────────────────────
async function nameReply(keyword: string): Promise<LineMessage[]> {
  const matches = await searchBikeStations(keyword);
  if (matches === null) return [textMessage(FAIL_TEXT)];
  if (matches.length === 0) {
    return [
      textMessage(`找不到名字裡有「${keyword}」的 YouBike 站 🤔 站名打完整一點試試。\n${EXAMPLE_HINT}`),
    ];
  }
  const shown = matches.slice(0, MAX_NAME_ROWS);
  const cities = [...new Map(shown.map((s) => [s.city.code, s.city])).values()];
  const availByCity = new Map<string, BikeAvailResult | null>();
  await Promise.all(
    cities.map(async (c) => availByCity.set(c.code, await getAvailability(c))),
  );
  if ([...availByCity.values()].every((r) => r === null)) return [textMessage(FAIL_TEXT)];
  const rows = shown.map((s) =>
    stationLine(s, availByCity.get(s.city.code)?.map.get(s.stationUid), { withCity: true }),
  );
  const more =
    matches.length > shown.length ? `(共 ${matches.length} 站,只列前 ${shown.length} 站)\n` : "";
  const src = [...availByCity.values()].some((r) => r?.official) ? "微笑單車官方" : "交通部 TDX";
  return [
    textMessage(
      `🚲 YouBike「${keyword}」\n${more}${rows.join("\n")}\n(即時資訊僅供參考;資料來源:${src})`,
    ),
  ];
}
