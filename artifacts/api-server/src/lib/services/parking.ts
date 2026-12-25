import { fetchWithTimeout, textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled } from "./tdx";
import {
  PARKING_CITIES,
  fetchParkingAllPages,
  getCarParks,
  searchCarParks,
  type CarParkEntry,
  type ParkingCity,
} from "./parking-repo";
import { distanceKm, geocodePlace } from "./nav";
import { getUserLocation } from "./user-locations";

// ════════════════════════════════════════════════════════════════════════
// 查停車場即時車位 — 用存過的位置找最近的路外停車場,或用地名/站名
// 關鍵字查該區停車場,回剩餘車位、收費摘要與距離,資料來源:
// 交通部 TDX v2 Parking。認證共用 tdx.ts,與台鐵/高鐵/公車共用
// 同一組 TDX_CLIENT_ID / TDX_CLIENT_SECRET。
//
// 端點形狀以交通部「停車資料標準」V1.1 與 TDX Parking 規格查證
// (2026-12-19;本機無 TDX 憑證可實打,無金鑰時端點回 401):
//   - 即時餘位是 /v2/Parking/OffStreet/ParkingAvailability/City/{City}
//     (不是 CarParkAvailability,那支不存在),欄位:CarParkID、
//     TotalSpaces、AvailableSpaces(總剩餘)、Availabilities[]
//     (依 SpaceType 細分)、ServiceStatus(0=休息中、1=營業中、
//     2=暫停營業)、DataCollectTime。
//   - AvailableSpaces 為 -1 或缺值 = 該場沒有即時資料,一律顯示
//     「車位資料未提供」,絕不把負數顯示給使用者。
//   - 靜態清單走 parking-repo(24 小時快取);Availability 是即時
//     資料不進 repo,本檔自帶 45 秒短快取(比照公車 ETA 模式)。
//   - CarParkID 只在同縣市內唯一,join 一律限定在同城市的 map 內。
//
// 地名查詢順序:先以關鍵字比對場名/地址(免外部呼叫、最準);
// 都沒對到才用 nav 的 geocode(Nominatim)把地名轉座標,找該點
// 附近最近的停車場(例:「西門町停車」——場名地址都不含西門町,
// 靠這條才找得到峨嵋立體停車場)。
//
// 2026-12-25 補官方備援(比照 rail-timetable 來源鏈,僅台北):
// TDX 餘位失敗或回空且城市是台北時,改用臺北市停管處 TCMSV
// 官方即時檔(免金鑰):TCMSV_allavailable.json(餘位,id 形如
// TPE0001、availablecar=-9 = 未提供)+ TCMSV_alldesc.json
// (場名/總格數 totalcar),兩檔形狀都是 {data:{UPDATETIME,park[]}}。
// join 以 id 數字部分對 TDX CarParkID 數字部分,對不到再用 desc
// 場名正規化比對。**新鮮度守門很嚴**:UPDATETIME 須在 30 分鐘內
// 才採用——2026-12-25 實查此檔 UPDATETIME 停在 2026-10-19(來源
// 本身停更),守門會把它擋下、行為與現況相同,絕不顯示兩個月前
// 的舊餘位;停管處恢復更新時備援自動生效。其他縣市沒有這種
// 全市單一官方即時檔,TDX 失敗就照實回暫時失敗。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Parking/OffStreet";
const AVAIL_CACHE_MS = 45 * 1000;
const MAX_NEARBY = 5;
const MAX_AREA_ROWS = 5;
/** 附近查詢要合併幾個最近城市的停車場(跨縣市邊界防撲空) */
const NEARBY_CITY_COUNT = 2;

export function isParkingEnabled(): boolean {
  return isTdxEnabled();
}

/** 訊息裡有沒有停車關鍵字(有 → 就算解析不到也要回覆說明)。 */
export function hasParkingKeyword(raw: string): boolean {
  return /停車/.test(raw);
}

export type ParkingIntent = { kind: "nearby" } | { kind: "area"; keyword: string };

/**
 * 從訊息文字解析停車意圖。一定要有「停車」才算數。認得的句型:
 *   「停車」「附近停車」「停車場」(選單按鈕文字)→ 用存過的位置找最近
 *   「西門町停車」「台北車站停車場」「停車 西門町」→ 地名關鍵字查詢
 * 解析方式:剝掉「停車場/停車位/停車」與語助詞後,剩下的就是地名;
 * 沒剩下 → nearby。「去○○停車」這類帶「去」的句子在 router 更前面
 * 已被問路(nav)攔走,不進這裡。
 */
export function parseParkingIntent(raw: string): ParkingIntent | null {
  const text = raw.trim();
  if (!hasParkingKeyword(text)) return null;
  const rest = text
    .replace(/^(請問|幫我|我想|我要)/, "")
    .replace(/^(查詢|查|找)/, "")
    .replace(/停車場|停車位|停車/g, " ")
    .replace(/附近|周邊|有沒有|有嗎|可以|哪裡|哪邊|的|嗎/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!rest) return { kind: "nearby" };
  return { kind: "area", keyword: rest };
}

// ── 收費摘要 ───────────────────────────────────────────────────────
/** FareDescription 常是一大段多時段費率,只取第一段、截斷顯示。 */
export function summarizeFare(desc: string | null | undefined): string {
  if (!desc) return "";
  const clean = desc.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const first = clean.split(/[。；;]/)[0]?.trim() || clean;
  return first.length > 42 ? `${first.slice(0, 42)}…` : first;
}

// ── ParkingAvailability:即時餘位(45 秒短快取,本檔自管) ──────────
interface RawAvailabilityItem {
  SpaceType?: number;
  NumberOfSpace?: number | null;
  AvailableSpaces?: number | null;
  /** XML 標準範例裡細分項寫單數 AvailableSpace,兩種都接 */
  AvailableSpace?: number | null;
}

interface RawParkingAvailability {
  CarParkID?: string;
  TotalSpaces?: number | null;
  AvailableSpaces?: number | null;
  Availabilities?: RawAvailabilityItem[] | null;
  /** 0=休息中、1=營業中、2=暫停營業 */
  ServiceStatus?: number | null;
}

export interface ParkingAvailability {
  /** 剩餘車位;null = 未提供(原值 -1、缺值,或只有細分也湊不出) */
  available: number | null;
  /** 總車位;null = 未提供 */
  total: number | null;
  serviceStatus: number | null;
}

function nonNegative(v: number | null | undefined): number | null {
  return typeof v === "number" && v >= 0 ? v : null;
}

async function loadAvailability(city: ParkingCity): Promise<Map<string, ParkingAvailability>> {
  const data = await fetchParkingAllPages<RawParkingAvailability>(
    `${API_BASE}/ParkingAvailability/City/${city.code}?$format=JSON`,
  );
  const map = new Map<string, ParkingAvailability>();
  for (const a of data) {
    if (!a.CarParkID) continue;
    let available = nonNegative(a.AvailableSpaces);
    let total = nonNegative(a.TotalSpaces);
    if (available === null || total === null) {
      // 總欄位缺值時退回細分的小客車位(SpaceType=1)湊
      const car = a.Availabilities?.find((x) => x.SpaceType === 1);
      if (car) {
        if (available === null) available = nonNegative(car.AvailableSpaces ?? car.AvailableSpace);
        if (total === null) total = nonNegative(car.NumberOfSpace);
      }
    }
    map.set(a.CarParkID, {
      available,
      total,
      serviceStatus: typeof a.ServiceStatus === "number" ? a.ServiceStatus : null,
    });
  }
  // 回空 = 上游沒給資料,當失敗處理讓來源鏈往下走,不當「全市沒車位」
  if (map.size === 0) throw new Error(`TDX parking ${city.code} availability empty`);
  return map;
}

// ── 官方備援:臺北市停管處 TCMSV(免金鑰,僅台北) ────────────────
const TCMSV_AVAIL_URL = "https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_allavailable.json";
const TCMSV_DESC_URL = "https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_alldesc.json";
/** TCMSV 正常時每 5-10 分鐘更新一版;UPDATETIME 超過 30 分鐘視為凍結。 */
const TCMSV_FRESH_MS = 30 * 60 * 1000;
/** 台北全市約 1,200 場;低於門檻多半是抓到錯誤頁,視為失敗。 */
const TCMSV_MIN_ROWS = 100;

function logParkingWarn(fields: Record<string, unknown>, msg: string): void {
  console.warn(JSON.stringify({ level: "warn", ...fields, msg }));
}

const TCMSV_MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/** 解析 TCMSV 的 UPDATETIME(形如 "Mon Oct 19 10:26:00 CST 2026";CST 指台灣時間 UTC+8)。 */
export function parseTcmsvTime(s: string): number | null {
  const m = s.match(/(\w{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+CST\s+(\d{4})/);
  if (!m) return null;
  const mon = TCMSV_MONTHS[m[1]];
  if (mon === undefined) return null;
  return Date.UTC(Number(m[6]), mon, Number(m[2]), Number(m[3]) - 8, Number(m[4]), Number(m[5]));
}

/** id 尾段數字(TCMSV "TPE0001" 與 TDX CarParkID 的共同 join 鍵)。 */
function numericParkId(id: string): number | null {
  const m = id.match(/(\d+)\s*$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function normalizeParkName(name: string): string {
  return name.replace(/[\s　]/g, "").replace(/停車場/g, "").replace(/[()（）]/g, "");
}

interface RawTcmsvAvail {
  id?: string;
  /** -9 = 未提供 */
  availablecar?: number | null;
}
interface RawTcmsvDesc {
  id?: string;
  name?: string;
  totalcar?: number | null;
}
interface RawTcmsvFile<T> {
  data?: { UPDATETIME?: string; park?: T[] };
}

async function loadTaipeiOfficialAvailability(): Promise<Map<string, ParkingAvailability>> {
  const availRes = await fetchWithTimeout(TCMSV_AVAIL_URL, {}, 20_000);
  if (!availRes || !availRes.ok) {
    throw new Error(`TCMSV unavailable: ${availRes?.status ?? "no response"}`);
  }
  const availFile = (await availRes.json()) as RawTcmsvFile<RawTcmsvAvail>;
  const upd = parseTcmsvTime(String(availFile?.data?.UPDATETIME ?? ""));
  if (!upd || Date.now() - upd > TCMSV_FRESH_MS) throw new Error("TCMSV data stale");
  const availRows = availFile?.data?.park;
  if (!Array.isArray(availRows) || availRows.length < TCMSV_MIN_ROWS) {
    throw new Error("TCMSV too small");
  }
  // 總格數/場名盡力而為:desc 抓不到不擋即時餘位本身
  const totals = new Map<number, number>();
  const descNames = new Map<number, string>();
  try {
    const descRes = await fetchWithTimeout(TCMSV_DESC_URL, {}, 20_000);
    if (descRes?.ok) {
      const descFile = (await descRes.json()) as RawTcmsvFile<RawTcmsvDesc>;
      for (const d of descFile?.data?.park ?? []) {
        const n = d.id ? numericParkId(d.id) : null;
        if (n === null) continue;
        if (typeof d.totalcar === "number" && d.totalcar >= 0) totals.set(n, d.totalcar);
        if (d.name) descNames.set(n, d.name);
      }
    }
  } catch {
    // 總格數缺了不影響餘位
  }
  const list = await getCarParks("Taipei");
  if (!list) throw new Error("Taipei parking list unavailable for TCMSV join");
  const byNum = new Map<number, CarParkEntry>();
  const byName = new Map<string, CarParkEntry>();
  for (const p of list) {
    const n = numericParkId(p.carParkId);
    if (n !== null && !byNum.has(n)) byNum.set(n, p);
    const nm = normalizeParkName(p.displayName);
    if (nm && !byName.has(nm)) byName.set(nm, p);
  }
  const map = new Map<string, ParkingAvailability>();
  for (const row of availRows) {
    if (!row.id) continue;
    const n = numericParkId(row.id);
    let park = n !== null ? byNum.get(n) : undefined;
    if (!park && n !== null) {
      const nm = descNames.get(n);
      if (nm) park = byName.get(normalizeParkName(nm));
    }
    if (!park) continue;
    map.set(park.carParkId, {
      available: nonNegative(row.availablecar),
      total: n !== null ? (totals.get(n) ?? null) : null,
      serviceStatus: null,
    });
  }
  if (map.size === 0) throw new Error("TCMSV join matched nothing");
  return map;
}

export interface ParkingAvailResult {
  map: Map<string, ParkingAvailability>;
  /** true = 這次是官方備援接手(頁尾資料來源照實標) */
  official: boolean;
}

let parkingCacheGen = 0;

/** 測試用:讓餘位快取整代失效。 */
export function resetParkingCacheForTests(): void {
  parkingCacheGen += 1;
}

/**
 * 某城市的即時餘位(以 CarParkID 索引):TDX 主來源 →(僅台北)
 * TCMSV 官方備援;全滅回 null(呼叫端顯示「查詢暫時失敗」)。
 */
async function getAvailability(city: ParkingCity): Promise<ParkingAvailResult | null> {
  try {
    const map = await cached(`parking:avail:${city.code}:${parkingCacheGen}`, AVAIL_CACHE_MS, () =>
      loadAvailability(city),
    );
    return { map, official: false };
  } catch {
    // 主來源失敗/回空 → 往官方備援走
  }
  if (city.code !== "Taipei") return null;
  try {
    const map = await cached(`parking:avail-tcmsv:${parkingCacheGen}`, AVAIL_CACHE_MS, () =>
      loadTaipeiOfficialAvailability(),
    );
    logParkingWarn({ city: city.code }, "parking availability served by TCMSV official fallback");
    return { map, official: true };
  } catch {
    return null;
  }
}

// ── 回覆文案 ───────────────────────────────────────────────────────
const EXAMPLE_HINT =
  "這樣問我就會查:\n・停車(找你附近的停車場,要先傳過一次位置給我)\n・西門町停車\n・台北車站停車場\n(查全台路外停車場的即時剩餘車位與收費)";

const FAIL_TEXT = "停車場查詢暫時失敗,請稍後再試 🙏";

const NO_LOCATION_TEXT =
  "我還不知道你在哪裡,沒辦法幫你找附近的停車場 🙏\n" +
  "先傳一次你的位置給我:按輸入框旁的「＋」→ 選「位置」→ 傳送目前位置。\n" +
  "傳好之後再打「停車」就好。(我只會用你傳的這一次位置,不會即時追蹤你)\n" +
  "想用地名查也可以,直接打「西門町停車」。";

function distanceText(km: number): string {
  return km < 1 ? `約 ${Math.max(50, Math.round(km * 1000))} 公尺` : `約 ${km.toFixed(1)} 公里`;
}

/** 一場兩列以內:場名(+距離)+ 剩餘車位;有收費摘要才加第二列。 */
function parkLines(
  park: CarParkEntry,
  av: ParkingAvailability | undefined,
  opts: { km?: number } = {},
): string {
  const head =
    `・${park.displayName}` + (opts.km !== undefined ? `(${distanceText(opts.km)})` : "");
  let main: string;
  if (av && av.serviceStatus !== null && av.serviceStatus !== 1) {
    main = `${head}:${av.serviceStatus === 2 ? "暫停營業" : "休息中"}`;
  } else if (!av || av.available === null) {
    main = `${head}:車位資料未提供`;
  } else {
    main = `${head}:剩餘 ${av.available} 格` + (av.total !== null ? `(共 ${av.total} 格)` : "");
  }
  const fare = summarizeFare(park.fareDescription);
  return fare ? `${main}\n　收費:${fare}` : main;
}

export interface RenderedParks {
  rows: string[];
  /** 任一城市由官方備援接手(頁尾資料來源照實標) */
  anyOfficial: boolean;
  /** 涉及城市的餘位來源全滅(呼叫端回「查詢暫時失敗」,不逐場掛未提供) */
  allFailed: boolean;
}

/** 把一批停車場渲染成列:先批次抓涉及城市的即時餘位再逐場組字。 */
async function renderParks(
  parks: { park: CarParkEntry; km?: number }[],
): Promise<RenderedParks> {
  const cities = [...new Map(parks.map(({ park }) => [park.city.code, park.city])).values()];
  const availByCity = new Map<string, ParkingAvailResult | null>();
  await Promise.all(cities.map(async (c) => availByCity.set(c.code, await getAvailability(c))));
  const rows = parks.map(({ park, km }) =>
    parkLines(park, availByCity.get(park.city.code)?.map.get(park.carParkId), { km }),
  );
  return {
    rows,
    anyOfficial: [...availByCity.values()].some((r) => r?.official),
    allFailed: [...availByCity.values()].every((r) => r === null),
  };
}

/** 離某座標中心最近的幾個有停車場資料的城市(附近查詢合併用)。 */
function nearestCities(point: { lat: number; lng: number }, count: number): ParkingCity[] {
  return [...PARKING_CITIES]
    .map((city) => ({ city, km: distanceKm(point, city) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, count)
    .map((x) => x.city);
}

/** 從座標出發找最近的停車場(附近查詢與 geocode 備援共用)。 */
async function nearestParksReply(
  point: { lat: number; lng: number },
  header: string,
  emptyText: string,
): Promise<LineMessage[]> {
  const cities = nearestCities(point, NEARBY_CITY_COUNT);
  const lists = await Promise.all(cities.map((c) => getCarParks(c.code)));
  if (lists.every((l) => l === null)) return [textMessage(FAIL_TEXT)];
  const candidates = lists
    .flatMap((l) => l ?? [])
    .flatMap((p) =>
      p.lat === null || p.lng === null
        ? []
        : [{ park: p, km: distanceKm(point, { lat: p.lat, lng: p.lng }) }],
    )
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_NEARBY);
  if (candidates.length === 0) return [textMessage(emptyText)];
  const rendered = await renderParks(candidates);
  if (rendered.allFailed) return [textMessage(FAIL_TEXT)];
  return [
    textMessage(
      `${header}\n${rendered.rows.join("\n")}\n(即時資訊僅供參考;資料來源:${rendered.anyOfficial ? "臺北市停管處" : "交通部 TDX"})`,
    ),
  ];
}

/** router 呼叫入口:依意圖種類分流。 */
export async function parkingReply(
  intent: ParkingIntent,
  userId?: string,
): Promise<LineMessage[]> {
  return intent.kind === "nearby" ? nearbyReply(userId) : areaReply(intent.keyword);
}

// ── 附近查詢(用存過的位置) ──────────────────────────────────────
async function nearbyReply(userId?: string): Promise<LineMessage[]> {
  const loc = userId ? await getUserLocation(userId) : null;
  if (!loc) return [textMessage(NO_LOCATION_TEXT)];
  return nearestParksReply(
    { lat: loc.lat, lng: loc.lng },
    "🅿️ 你附近的停車場",
    `你附近好像沒有停車場資料 🤔 換個位置,或用地名查:\n${EXAMPLE_HINT}`,
  );
}

// ── 地名/站名關鍵字查詢 ────────────────────────────────────────────
async function areaReply(keyword: string): Promise<LineMessage[]> {
  const matches = await searchCarParks(keyword);
  if (matches === null) return [textMessage(FAIL_TEXT)];
  if (matches.length > 0) {
    const shown = matches.slice(0, MAX_AREA_ROWS);
    const rendered = await renderParks(shown.map((park) => ({ park })));
    if (rendered.allFailed) return [textMessage(FAIL_TEXT)];
    const more =
      matches.length > shown.length ? `(共 ${matches.length} 場,只列前 ${shown.length} 場)\n` : "";
    return [
      textMessage(
        `🅿️ 「${keyword}」的停車場\n${more}${rendered.rows.join("\n")}\n(即時資訊僅供參考;資料來源:${rendered.anyOfficial ? "臺北市停管處" : "交通部 TDX"})`,
      ),
    ];
  }
  // 場名/地址都沒對到 → geocode 地名找附近(例:「西門町」)
  const geo = await geocodePlace(keyword);
  if (!geo) {
    return [
      textMessage(`找不到「${keyword}」這個地方 🤔 換個地名試試,或先傳位置給我再打「停車」。\n${EXAMPLE_HINT}`),
    ];
  }
  return nearestParksReply(
    geo,
    `🅿️ 「${keyword}」附近的停車場`,
    `「${keyword}」附近暫時查不到停車場資料 🤔\n${EXAMPLE_HINT}`,
  );
}
