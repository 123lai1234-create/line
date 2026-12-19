import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 國內線航班靜態資料 Repository — 機場對照表、航空公司名稱與定期
// 時刻表的「唯一」存取點(比照 stations-repo / freeway-repo 模式)。
// ────────────────────────────────────────────────────────────────────────
// 策略:TDX 免費額度很緊,靜態資料一律集中經這個 repo 存取(程序內
// 快取包 TDX 同步 loader),service(flight.ts)不直接打 TDX 靜態
// 端點。之後改成「先同步進 DB、查詢讀 DB」時只改本檔案。
// FIDS 即時看板是即時資料,不進 repo,由 flight.ts 自帶 60 秒短快取。
//
// 端點與欄位查證(2026-12-19):TDX 公共運輸-航空 v2 API 規格
// (PTX.Service.DTO.Air.Specification.V2)轉錄型別 + 實際串接案例
// 交叉比對(比照 bike/parking/freeway 的規格查證方式;本機無 TDX
// 憑證,無金鑰實打一律回 401——TDX 對不存在的路徑也回 401,
// 不能用來確認路徑存在,故本項以規格轉錄為準,非真金鑰實打):
//   - 機場清單:/v2/Air/Airport(全球 469 座;台灣 17 座,見下方
//     對照表)。機場表是解析使用者輸入的核心對照,直接內建(比照
//     freeway-repo 的 FREEWAYS 內建表),不逐次打 API。
//   - 航空公司:/v2/Air/Airline,欄位 AirlineID /
//     AirlineName{Zh_tw, En} / AirlineNameAlias。約 852 家,
//     OData 分頁抓全量,快取 24 小時;抓不到時 service 退回內建
//     國內三家對照(B7 立榮 / AE 華信 / DA 德安)。
//   - 定期時刻表:/v2/Air/GeneralSchedule/Domestic(約 1,200 筆)。
//     欄位:AirlineID / FlightNumber(**含航空公司代碼**,如
//     "AE1261",與 FIDS 的純數字班號不同,join 時要剝代碼) /
//     DepartureAirportID / ArrivalAirportID / DepartureTime /
//     ArrivalTime(皆為當地 "HH:mm",跨日附 "+1") /
//     ScheduleStartDate / ScheduleEndDate(適用期間) /
//     Monday…Sunday(星期飛航布林)。快取 24 小時。
//   - 台灣機場代碼以規格清單為準:CYI 才是嘉義、CMJ 是七美;
//     規格 17 座台灣機場中沒有 QHU。恆春 HCN 有列入規格,
//     目前雖無定期航班,仍收進對照表(查無航班會友善回覆)。
//     桃園 TPE 只有國際線,不在國內表,另外列 OUT_OF_SCOPE
//     讓 service 能回「那是國際線」的正確提示。
// ════════════════════════════════════════════════════════════════════════

export const AIR_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Air";
const STATIC_CACHE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

// ── 國內機場對照表(規格 17 座台灣機場,扣掉只有國際線的 TPE) ────
export interface AirportDef {
  /** IATA 代碼 */
  code: string;
  /** 顯示名(短名,如「松山」) */
  label: string;
  /** 使用者常講的別名(解析意圖用;label 本身也會比對) */
  aliases: string[];
}

export const DOMESTIC_AIRPORTS: AirportDef[] = [
  { code: "TSA", label: "松山", aliases: ["台北松山", "台北", "松山機場"] },
  { code: "KHH", label: "高雄", aliases: ["小港", "高雄小港", "高雄國際"] },
  { code: "RMQ", label: "台中", aliases: ["清泉崗", "台中清泉崗"] },
  { code: "TNN", label: "台南", aliases: [] },
  { code: "CYI", label: "嘉義", aliases: ["水上", "嘉義水上"] },
  { code: "HUN", label: "花蓮", aliases: [] },
  { code: "TTT", label: "台東", aliases: ["豐年", "台東豐年"] },
  { code: "MZG", label: "馬公", aliases: ["澎湖", "馬公澎湖"] },
  { code: "KNH", label: "金門", aliases: ["尚義", "金門尚義"] },
  { code: "LZN", label: "南竿", aliases: ["馬祖南竿"] },
  { code: "MFK", label: "北竿", aliases: ["馬祖北竿"] },
  { code: "GNI", label: "綠島", aliases: [] },
  { code: "KYD", label: "蘭嶼", aliases: [] },
  { code: "WOT", label: "望安", aliases: [] },
  { code: "CMJ", label: "七美", aliases: [] },
  { code: "HCN", label: "恆春", aliases: [] },
];

/** 國內線範圍外的已知機場:只有國際線,解析到要給正確提示。 */
export const OUT_OF_SCOPE_AIRPORTS: AirportDef[] = [
  { code: "TPE", label: "桃園", aliases: ["桃園機場", "台灣桃園"] },
];

export function airportByCode(code: string): AirportDef | null {
  return DOMESTIC_AIRPORTS.find((a) => a.code === code) ?? null;
}

export function isDomesticAirport(code: string): boolean {
  return DOMESTIC_AIRPORTS.some((a) => a.code === code);
}

/** 機場名比對正規化:臺→台、去「機場/航空站」尾綴。 */
export function normalizeAirportText(s: string): string {
  return (s ?? "")
    .replace(/臺/g, "台")
    .trim()
    .replace(/(國際機場|機場|航空站)$/, "")
    .trim();
}

/**
 * 在文字裡找機場:先比 IATA 代碼(大寫三碼),再比顯示名/別名
 * (長的優先,避免「台東」的「台」之類誤中;比對前先正規化)。
 * 回傳命中的 AirportDef 與命中字串;找不到回 null。
 */
export function findAirportInText(
  text: string,
  table: AirportDef[] = DOMESTIC_AIRPORTS,
): { airport: AirportDef; matched: string } | null {
  const t = normalizeAirportText(text);
  const codeMatch = t.toUpperCase().match(/\b([A-Z]{3})\b/);
  if (codeMatch) {
    const byCode = table.find((a) => a.code === codeMatch[1]);
    if (byCode) return { airport: byCode, matched: codeMatch[1] };
  }
  const candidates: { airport: AirportDef; name: string }[] = [];
  for (const a of table) {
    for (const name of [a.label, ...a.aliases]) {
      if (name) candidates.push({ airport: a, name });
    }
  }
  candidates.sort((x, y) => y.name.length - x.name.length);
  for (const c of candidates) {
    if (t.includes(c.name)) return { airport: c.airport, matched: c.name };
  }
  return null;
}

/** 整段文字就是一個機場名(或代碼)時才解析成功;否則回 null。 */
export function resolveAirport(text: string): AirportDef | null {
  const t = normalizeAirportText(text);
  if (!t) return null;
  if (/^[A-Za-z]{3}$/.test(t)) {
    return DOMESTIC_AIRPORTS.find((a) => a.code === t.toUpperCase()) ?? null;
  }
  for (const a of DOMESTIC_AIRPORTS) {
    if (t === a.label || a.aliases.includes(t)) return a;
  }
  return null;
}

// ── TDX OData 分頁抓全量(比照 freeway-repo 的 fetchFreewayAllPages) ──
/**
 * 任一頁失敗就整批丟錯(上層 cached 不寫快取,下次重試)。
 * TDX v2 正常回裸陣列;若遇到包一層的回應,取第一個陣列欄位容錯。
 */
export async function fetchAirAllPages<T>(baseUrl: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const data = await tdxGet<unknown>(`${baseUrl}${sep}$top=${PAGE_SIZE}&$skip=${page * PAGE_SIZE}`);
    if (data === null || data === undefined) {
      throw new Error(`TDX air page unavailable: ${baseUrl}`);
    }
    const rows = (Array.isArray(data)
      ? data
      : (Object.values(data as Record<string, unknown>).find((v) => Array.isArray(v)) as unknown[] | undefined)) as T[] | undefined;
    if (!rows) throw new Error(`TDX air page shape unexpected: ${baseUrl}`);
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

// ── 航空公司名稱 ────────────────────────────────────────────────────
interface RawAirline {
  AirlineID?: string;
  AirlineName?: { Zh_tw?: string; En?: string };
  AirlineNameAlias?: { Zh_tw?: string; En?: string };
}

/** 國內三家航空公司內建對照(/Airline 抓不到時的備援)。 */
export const BUILTIN_AIRLINE_NAMES: Record<string, string> = {
  B7: "立榮航空",
  AE: "華信航空",
  DA: "德安航空",
};

async function loadAirlineNames(): Promise<Map<string, string>> {
  const data = await fetchAirAllPages<RawAirline>(`${AIR_API_BASE}/Airline?$format=JSON`);
  const map = new Map<string, string>();
  for (const a of data) {
    const id = (a.AirlineID ?? "").trim();
    if (!id) continue;
    const name = (a.AirlineName?.Zh_tw ?? a.AirlineNameAlias?.Zh_tw ?? a.AirlineName?.En ?? "")
      .replace(/臺/g, "台")
      .trim();
    if (name) map.set(id, name);
  }
  return map;
}

/** 航空公司代碼 → 中文名;同步失敗且無快取回 null(service 退回內建對照)。 */
export async function getAirlineNames(): Promise<Map<string, string> | null> {
  try {
    return await cached("flight-repo:airlines", STATIC_CACHE_MS, loadAirlineNames);
  } catch {
    return null;
  }
}

// ── 定期時刻表(國內線) ──────────────────────────────────────────────
export interface GeneralScheduleRow {
  airlineId: string;
  /** 班號顯示字串(含代碼,原文如 "AE1261") */
  flightNumber: string;
  /** 班號數字部分(剝掉航空公司代碼、去前導零;與 FIDS 純數字班號 join 用) */
  flightNoDigits: string;
  fromCode: string;
  toCode: string;
  /** 當地時間 "HH:mm" */
  depTime: string;
  /** 當地時間 "HH:mm"(已剝 "+1") */
  arrTime: string;
  /** 抵達是否隔天(原文帶 "+1") */
  arrNextDay: boolean;
  /** 適用期間 "yyyy-MM-dd" */
  startDate: string;
  endDate: string;
  /** 星期飛航:[週一, 週二, …, 週日] */
  weekdays: boolean[];
}

interface RawGeneralSchedule {
  AirlineID?: string;
  FlightNumber?: string;
  DepartureAirportID?: string;
  ArrivalAirportID?: string;
  DepartureTime?: string;
  ArrivalTime?: string;
  ScheduleStartDate?: string;
  ScheduleEndDate?: string;
  Monday?: boolean;
  Tuesday?: boolean;
  Wednesday?: boolean;
  Thursday?: boolean;
  Friday?: boolean;
  Saturday?: boolean;
  Sunday?: boolean;
}

/** "08:50" / "10:10+1" → { time: "HH:mm", nextDay }。 */
function parseScheduleTime(raw: string | undefined): { time: string; nextDay: boolean } {
  const s = (raw ?? "").trim();
  const nextDay = s.includes("+1");
  const m = s.replace("+1", "").match(/(\d{1,2}):(\d{2})/);
  if (!m) return { time: "", nextDay };
  return { time: `${m[1].padStart(2, "0")}:${m[2]}`, nextDay };
}

/** 時刻表班號含代碼("AE1261")→ 數字部分("1261");剝不掉就取尾端數字。 */
function flightDigits(flightNumber: string, airlineId: string): string {
  let s = (flightNumber ?? "").trim().toUpperCase();
  if (airlineId && s.startsWith(airlineId.toUpperCase())) s = s.slice(airlineId.length);
  const m = s.match(/(\d+)$/);
  if (!m) return "";
  return String(Number.parseInt(m[1], 10));
}

async function loadGeneralSchedule(): Promise<GeneralScheduleRow[]> {
  const data = await fetchAirAllPages<RawGeneralSchedule>(
    `${AIR_API_BASE}/GeneralSchedule/Domestic?$format=JSON`,
  );
  const out: GeneralScheduleRow[] = [];
  for (const r of data) {
    const airlineId = (r.AirlineID ?? "").trim();
    const fromCode = (r.DepartureAirportID ?? "").trim();
    const toCode = (r.ArrivalAirportID ?? "").trim();
    const dep = parseScheduleTime(r.DepartureTime);
    const arr = parseScheduleTime(r.ArrivalTime);
    if (!airlineId || !fromCode || !toCode || !dep.time) continue;
    out.push({
      airlineId,
      flightNumber: (r.FlightNumber ?? "").trim(),
      flightNoDigits: flightDigits(r.FlightNumber ?? "", airlineId),
      fromCode,
      toCode,
      depTime: dep.time,
      arrTime: arr.time,
      arrNextDay: arr.nextDay,
      startDate: (r.ScheduleStartDate ?? "").trim(),
      endDate: (r.ScheduleEndDate ?? "").trim(),
      weekdays: [
        Boolean(r.Monday), Boolean(r.Tuesday), Boolean(r.Wednesday),
        Boolean(r.Thursday), Boolean(r.Friday), Boolean(r.Saturday), Boolean(r.Sunday),
      ],
    });
  }
  return out;
}

/** 國內線定期時刻表全量;同步失敗且無快取回 null(空陣列是合法結果)。 */
export async function getGeneralSchedule(): Promise<GeneralScheduleRow[] | null> {
  try {
    return await cached("flight-repo:general-schedule", STATIC_CACHE_MS, loadGeneralSchedule);
  } catch {
    return null;
  }
}
