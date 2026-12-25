import { cached } from "../cache";
import { fetchWithTimeout } from "./flex";
import { tdxGet, taipeiYmd } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 鐵道「當日全班次」時刻表 Repository — 台鐵 / 高鐵共用
// ────────────────────────────────────────────────────────────────────────
// 2026-12-25 故障教訓:train.ts / thsr.ts 原本每次查詢直打 TDX 的
// DailyTimetable/OD/{起}/to/{訖}/{日期} 端點,正式環境該端點回空資料
// (HTTP 200、零班次),程式把「上游空資料」當成「今天沒車」,對
// 台北→花蓮等明明有車的路線誤回「今天剩下的車都開完了」。同時間
// 網站(donttalk.pages.dev)用 DailyTimetable/Today 全日時刻表 + DB
// 快照運作正常、台鐵 ODS 官方檔案也有完整班次——壞的只有 OD 這條路。
//
// 改法(照網站已驗證的來源鏈,bot 端改成程序內快取版):
//   台鐵:TDX DailyTimetable/Today → 台鐵 ODS 官方每日檔案(免金鑰)
//         → TDX GeneralTimetable(照星期幾濾 ServiceDays)
//   高鐵:TDX DailyTimetable/Today → TDX GeneralTimetable
// 抓好「整天全部班次」後在本地依起訖站過濾(findOdTrains),不再依賴
// OD 端點。任一來源回空/過少一律視為該來源失敗、往下一層備援走,
// 並 console.warn 記一筆(三來源全滅才回 null 給呼叫端顯示
// 「查詢暫時失敗」;「有資料但全發車了」才准說「都開完了」)。
//
// 快取:整天班次用 cached() 包起來(TTL 30 分),key 帶台北日期,
// 跨日自動換新;測試用 resetRailTimetableCacheForTests() 換代失效。
// ════════════════════════════════════════════════════════════════════════

const TRA_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/TRA";
const THSR_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/THSR";
const ODS_LIST_URL =
  "https://ods.railway.gov.tw/tra-ods-web/ods/download/dataResource/railway_schedule/JSON/list";
const TIMETABLE_CACHE_MS = 30 * 60 * 1000;
/** ODS 是整包檔案,筆數過少多半是抓到錯誤頁/殘缺檔,門檻比照網站端。 */
const ODS_MIN_TRAINS = 100;

function logRailWarn(fields: Record<string, unknown>, msg: string): void {
  console.warn(JSON.stringify({ level: "warn", ...fields, msg }));
}

export interface DayTrainStop {
  id: string;
  /** HH:MM */
  arr: string;
  /** HH:MM */
  dep: string;
}

export interface DayTrain {
  no: string;
  type: string;
  stops: DayTrainStop[];
}

function hhmm(t: unknown): string {
  return typeof t === "string" ? t.slice(0, 5) : "";
}

// ── TDX 形狀(DailyTimetable / GeneralTimetable 共用解析) ──────────
interface TdxStopTime {
  StationID?: string;
  ArrivalTime?: string;
  DepartureTime?: string;
}
interface TdxDayRow {
  DailyTrainInfo?: { TrainNo?: string; TrainTypeName?: { Zh_tw?: string } };
  GeneralTrainInfo?: {
    TrainNo?: string;
    TrainTypeName?: { Zh_tw?: string };
    ServiceDays?: Record<string, number>;
  };
  ServiceDays?: Record<string, number>;
  StopTimes?: TdxStopTime[];
}

function parseTdxRows(rows: TdxDayRow[] | null): DayTrain[] {
  const trains: DayTrain[] = [];
  for (const row of rows ?? []) {
    const info = row.DailyTrainInfo ?? row.GeneralTrainInfo;
    const no = info?.TrainNo ?? "";
    if (!no) continue;
    const stops: DayTrainStop[] = [];
    for (const st of row.StopTimes ?? []) {
      if (!st.StationID) continue;
      stops.push({ id: st.StationID, arr: hhmm(st.ArrivalTime), dep: hhmm(st.DepartureTime) });
    }
    if (stops.length < 2) continue;
    trains.push({ no, type: info?.TrainTypeName?.Zh_tw ?? "列車", stops });
  }
  return trains;
}

/** GeneralTimetable 是固定週班表:只留今天(台北星期幾)有開的班次。 */
function filterByServiceDay(rows: TdxDayRow[], now: Date): TdxDayRow[] {
  const todayKey = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    weekday: "long",
  }).format(now);
  return rows.filter((row) => {
    const sd = row.ServiceDays ?? row.GeneralTrainInfo?.ServiceDays;
    if (!sd) return true;
    if (typeof sd[todayKey] === "number") return sd[todayKey] === 1;
    return true;
  });
}

async function loadTdxToday(apiBase: string, kind: string): Promise<DayTrain[] | null> {
  const rows = await tdxGet<TdxDayRow[]>(`${apiBase}/DailyTimetable/Today?$format=JSON`);
  const trains = parseTdxRows(rows);
  if (trains.length === 0) {
    logRailWarn({ kind, src: "tdx-today", count: 0 }, "rail timetable source empty");
    return null;
  }
  return trains;
}

async function loadTdxGeneral(apiBase: string, kind: string, now: Date): Promise<DayTrain[] | null> {
  const rows = await tdxGet<TdxDayRow[]>(`${apiBase}/GeneralTimetable?$format=JSON`);
  if (!rows) return null;
  const trains = parseTdxRows(filterByServiceDay(rows, now));
  if (trains.length === 0) {
    logRailWarn({ kind, src: "tdx-general", count: 0 }, "rail timetable source empty");
    return null;
  }
  return trains;
}

// ── 台鐵 ODS 官方每日時刻表(免金鑰,解析比照網站端) ───────────────
function odsTypeName(code: string): string {
  switch (code) {
    case "1101": return "太魯閣";
    case "1107": return "普悠瑪";
    case "110G": case "110H": case "110K": return "新自強";
    case "1131": case "1135": return "區間";
    case "1132": return "區間快";
    case "1130": return "電車";
    case "1140": return "普快";
    case "1141": return "柴快";
  }
  if (/^110[A-Z0-9]$/.test(code)) return "自強";
  if (/^111\d$/.test(code)) return "莒光";
  if (/^112\d$/.test(code)) return "復興";
  if (/^115\d$/.test(code)) return "普通車";
  if (/^11[35]\d$/.test(code)) return "區間";
  return "列車";
}

interface OdsTrainInfo {
  Train?: string;
  CarClass?: string;
  TimeInfos?: { Station?: string; Order?: string | number; ARRTime?: string; DEPTime?: string }[];
}

async function loadTraOds(now: Date): Promise<DayTrain[] | null> {
  try {
    const yyyymmdd = taipeiYmd(now).replace(/-/g, "");
    // ODS 站台回應慢(實測列表 ~10 秒、檔案 ~15 秒),逾時給寬一點。
    const listRes = await fetchWithTimeout(ODS_LIST_URL, {}, 20_000);
    if (!listRes || !listRes.ok) {
      logRailWarn({ kind: "TRA", src: "ods-list", status: listRes?.status ?? null }, "rail timetable source failed");
      return null;
    }
    const listHtml = await listRes.text();
    let fileUrl: string | null = null;
    for (const m of listHtml.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>\s*(\d{8})\.json\s*<\/a>/gi)) {
      if (m[2] === yyyymmdd) {
        fileUrl = new URL(m[1], ODS_LIST_URL).href;
        break;
      }
    }
    if (!fileUrl) {
      logRailWarn({ kind: "TRA", src: "ods-list", yyyymmdd }, "rail timetable source failed: no file for date");
      return null;
    }
    const fileRes = await fetchWithTimeout(fileUrl, {}, 60_000);
    if (!fileRes || !fileRes.ok) {
      logRailWarn({ kind: "TRA", src: "ods-file", status: fileRes?.status ?? null }, "rail timetable source failed");
      return null;
    }
    const raw = (await fileRes.json()) as { TrainInfos?: OdsTrainInfo[] };
    const trains: DayTrain[] = [];
    for (const row of raw.TrainInfos ?? []) {
      const carClass = String(row.CarClass ?? "");
      if (/^12\d\d$/.test(carClass) || carClass === "4200" || carClass === "5230") continue; // 不載客
      const sorted = [...(row.TimeInfos ?? [])].sort((a, b) => Number(a.Order) - Number(b.Order));
      const stops: DayTrainStop[] = sorted.map((st) => {
        let id = String(st.Station ?? "");
        if (id === "1001") id = "1000"; // 臺北-環島併入臺北(比照網站端)
        return { id, arr: hhmm(st.ARRTime), dep: hhmm(st.DEPTime) };
      }).filter((s) => s.id);
      if (!row.Train || stops.length < 2) continue;
      trains.push({ no: String(row.Train), type: odsTypeName(carClass), stops });
    }
    if (trains.length < ODS_MIN_TRAINS) {
      logRailWarn({ kind: "TRA", src: "ods-file", count: trains.length }, "rail timetable source too small");
      return null;
    }
    return trains;
  } catch (err) {
    logRailWarn({ kind: "TRA", src: "ods", err: err instanceof Error ? err.message : String(err) }, "rail timetable source error");
    return null;
  }
}

// ── 對外介面:今天整天班次(三來源全滅回 null) ─────────────────────
let cacheGen = 0;

/** 測試用:讓時刻表快取整代失效,每個案例從乾淨狀態開始。 */
export function resetRailTimetableCacheForTests(): void {
  cacheGen += 1;
}

async function loadTraDayTrains(now: Date): Promise<DayTrain[] | null> {
  return (
    (await loadTdxToday(TRA_API_BASE, "TRA")) ??
    (await loadTraOds(now)) ??
    (await loadTdxGeneral(TRA_API_BASE, "TRA", now))
  );
}

async function loadThsrDayTrains(now: Date): Promise<DayTrain[] | null> {
  return (
    (await loadTdxToday(THSR_API_BASE, "THSR")) ??
    (await loadTdxGeneral(THSR_API_BASE, "THSR", now))
  );
}

/** 查詢失敗(null)要丟例外讓 cached() 不要把失敗寫進快取,下次查詢重試。 */
async function loadOrThrow(loader: () => Promise<DayTrain[] | null>): Promise<DayTrain[]> {
  const trains = await loader();
  if (!trains) throw new Error("rail timetable unavailable");
  return trains;
}

/** 台鐵今天全部班次;三來源全滅回 null(呼叫端顯示查詢暫時失敗)。 */
export async function getTraDayTrains(now: Date = new Date()): Promise<DayTrain[] | null> {
  const ymd = taipeiYmd(now);
  try {
    return await cached(`railtt:tra:${ymd}:${cacheGen}`, TIMETABLE_CACHE_MS, () =>
      loadOrThrow(() => loadTraDayTrains(now)),
    );
  } catch {
    return null;
  }
}

/** 高鐵今天全部班次;兩來源全滅回 null。 */
export async function getThsrDayTrains(now: Date = new Date()): Promise<DayTrain[] | null> {
  const ymd = taipeiYmd(now);
  try {
    return await cached(`railtt:thsr:${ymd}:${cacheGen}`, TIMETABLE_CACHE_MS, () =>
      loadOrThrow(() => loadThsrDayTrains(now)),
    );
  } catch {
    return null;
  }
}

// ── 起訖過濾(純函式) ──────────────────────────────────────────────
export interface OdTrainResult {
  no: string;
  type: string;
  /** 起站發車 HH:MM */
  dep: string;
  /** 訖站抵達 HH:MM */
  arr: string;
}

/** 從整天班次裡挑「有停起站、之後有停訖站」的直達班次,依發車排序。 */
export function findOdTrains(trains: DayTrain[], fromId: string, toId: string): OdTrainResult[] {
  const out: OdTrainResult[] = [];
  for (const t of trains) {
    const fi = t.stops.findIndex((s) => s.id === fromId);
    if (fi < 0) continue;
    const ti = t.stops.findIndex((s, i) => i > fi && s.id === toId);
    if (ti < 0) continue;
    const dep = t.stops[fi].dep || t.stops[fi].arr;
    const arr = t.stops[ti].arr || t.stops[ti].dep;
    if (!dep) continue;
    out.push({ no: t.no, type: t.type, dep, arr });
  }
  return out.sort((a, b) => a.dep.localeCompare(b.dep));
}
