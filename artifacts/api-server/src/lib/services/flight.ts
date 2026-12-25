import { textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled, taipeiYmd, taipeiHhmm, ymdLabel, tdxGet } from "./tdx";
import { parseTdxTimeMs } from "./tourism-repo";
import { getTaoyuanFlights, type TaoyuanFlight } from "./airport-fids";

export { resetTaoyuanFidsCacheForTests } from "./airport-fids";
import {
  AIR_API_BASE,
  BUILTIN_AIRLINE_NAMES,
  DOMESTIC_AIRPORTS,
  OUT_OF_SCOPE_AIRPORTS,
  findAirportInText,
  getAirlineNames,
  getGeneralSchedule,
  isDomesticAirport,
  resolveAirport,
  type AirportDef,
  type GeneralScheduleRow,
} from "./flight-repo";

// ════════════════════════════════════════════════════════════════════════
// 查國內線航班 — 今天該航線的即時航班(FIDS 看板:航空公司、班號、
// 表定/預估時間、延誤/取消狀態)或單一機場的出發看板,資料來源:
// 交通部 TDX v2 Air。認證共用 tdx.ts,與其他交通功能共用同一組金鑰。
// 靜態資料(機場對照/航空公司名/定期時刻表)一律走 flight-repo.ts。
// 只做國內線:起訖兩端都要在國內機場表內,國際線不在範圍。
//
// 端點與欄位查證(2026-12-19,規格轉錄,非真金鑰實打;詳見
// flight-repo.ts 檔頭):
//   - 出發看板:/v2/Air/FIDS/Airport/Departure/{IATA}
//     欄位:FlightDate("yyyy-MM-dd") / FlightNumber(**純數字**,
//     航空公司另見 AirlineID) / DepartureAirportID /
//     ArrivalAirportID / ScheduleDepartureTime /
//     EstimatedDepartureTime / ActualDepartureTime(皆為台灣當地
//     時間 "yyyy-MM-ddTHH:mm"、**不帶時區**,解析時要補 +08:00) /
//     DepartureRemark(各機場自由文字:準時/報到/登機/出發/已飛/
//     延誤/取消) / IsCargo(貨機要濾掉)。
//     注意:出發看板**沒有抵達時間**——起訖查詢的抵達時間用定期
//     時刻表同班號 join 補上(補不到就不顯示,不擋即時資訊)。
//     松山會把 ActualDepartureTime 預填表定時間,判斷飛走了沒
//     一律看時間與 Remark,不看 Actual。
//   - 抵達看板:/v2/Air/FIDS/Airport/Arrival/{IATA}(欄位對稱,
//     Schedule/EstimatedArrivalTime / ArrivalRemark)。
//   - 看板是即時資料,不進 repo,本檔自帶 60 秒短快取(比照
//     freeway 的 Live)。定期時刻表是看板查不到時的備援:依
//     適用期間 + 星期飛航過濾,回覆會標明「定期時刻表」。
//   - 2026-12-25 補桃園國際線:international 意圖先查桃機公司
//     官方即時航班(airport-fids.ts 的 ADIP 開放資料),有資料
//     就給真的出發看板;官方來源失敗才退回原本的「國際線查
//     不到」提示,行為在來源故障時與改版前完全相同。
//
// 路由邊界:本區塊在 router 裡排在問路(nav)之前、台鐵之前——
// 意圖一定要有「航班/飛機/班機/飛」才成立,純「台北到花蓮」
// (台鐵句型)parse 回 null、hasFlightKeyword 回 false,不會被搶。
// ════════════════════════════════════════════════════════════════════════

const FIDS_CACHE_MS = 60 * 1000;
const MAX_OD_ROWS = 5;
const MAX_BOARD_ROWS = 6;
/** 已起飛但時間剛過的寬限:5 分鐘內仍列出(狀態會顯示已飛/出發)。 */
const GRACE_MS = 5 * 60 * 1000;

export function isFlightEnabled(): boolean {
  return isTdxEnabled();
}

/** 訊息裡有沒有航班關鍵字(有 → 就算解析不到機場也要回覆說明)。 */
export function hasFlightKeyword(raw: string): boolean {
  return /航班|飛機|班機|飛/.test(raw);
}

// ── 意圖解析 ───────────────────────────────────────────────────────
export type FlightIntent =
  | { kind: "od"; from: AirportDef; to: AirportDef }
  | { kind: "board"; airport: AirportDef }
  | { kind: "inbound"; airport: AirportDef }
  | { kind: "international"; airport: AirportDef };

/**
 * 從訊息文字解析航班意圖。認得的句型:
 *   「航班 松山到金門」「松山飛馬公」「飛機 松山 金門」→ 起訖
 *   「航班 松山」→ 該機場出發看板
 *   「飛澎湖」「飛往金門」「去金門的航班」→ 飛往該機場的航班(抵達看板)
 *   「航班 桃園」→ international(桃園只有國際線,友善提示)
 * 沒有航班關鍵字(航班/飛機/班機/飛)→ 回 null,純「A 到 B」留給台鐵。
 */
export function parseFlightIntent(raw: string): FlightIntent | null {
  const text = (raw ?? "").replace(/臺/g, "台").trim();
  if (!hasFlightKeyword(text)) return null;

  const cleaned = text
    .replace(/國內線|航班|飛機|班機|時刻表|查詢|查一下|幫我查|幫我|請問/g, " ")
    .replace(/[?？!！~～。]/g, " ")
    .trim();

  // 範圍外機場(桃園):句中沒有國內機場時才成立,有國內機場優先走國內邏輯
  const intl = findAirportInText(text, OUT_OF_SCOPE_AIRPORTS);
  const anyDomestic = findAirportInText(text);

  // 1) 「A 到 B」/「A → B」
  const od = cleaned.match(/^(.{1,10}?)\s*(?:到|→|->|➜)\s*(.{1,10})$/);
  if (od) {
    const from = resolveAirport(od[1]) ?? findAirportInText(od[1])?.airport ?? null;
    const to = resolveAirport(od[2]) ?? findAirportInText(od[2])?.airport ?? null;
    if (from && to) return { kind: "od", from, to };
  }

  // 2) 「A飛B」(松山飛馬公)/「飛B」(飛澎湖)
  if (cleaned.includes("飛")) {
    const [left, right] = cleaned.split("飛", 2).map((s) => s.trim());
    const toA = right ? (resolveAirport(right.replace(/^往/, "")) ?? findAirportInText(right)?.airport ?? null) : null;
    const fromA = left ? (resolveAirport(left) ?? findAirportInText(left)?.airport ?? null) : null;
    if (fromA && toA) return { kind: "od", from: fromA, to: toA };
    if (!fromA && toA) return { kind: "inbound", airport: toA };
    if (fromA && !right) return { kind: "board", airport: fromA };
  }

  // 3) 「去 X 的」(去金門的航班已被剝掉關鍵字,剩「去 金門 的」)→ 飛往
  const goDest = cleaned.match(/^去\s*(.+?)\s*的?$/);
  if (goDest) {
    const dest = resolveAirport(goDest[1]) ?? findAirportInText(goDest[1])?.airport ?? null;
    if (dest) return { kind: "inbound", airport: dest };
  }

  // 4) 空格分隔的兩個機場(「松山 金門」)→ 起訖
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 2) {
    const from = resolveAirport(parts[0]);
    const to = resolveAirport(parts[1]);
    if (from && to) return { kind: "od", from, to };
  }

  // 5) 單一機場 → 出發看板
  const single = resolveAirport(cleaned) ?? findAirportInText(cleaned)?.airport ?? null;
  if (single) return { kind: "board", airport: single };

  // 6) 只有範圍外機場 → international
  if (intl && !anyDomestic) return { kind: "international", airport: intl.airport };
  return null;
}

// ── FIDS 看板(60 秒短快取,本檔自管) ────────────────────────────────
interface RawFidsDeparture {
  FlightDate?: string;
  FlightNumber?: string;
  AirlineID?: string;
  DepartureAirportID?: string;
  ArrivalAirportID?: string;
  ScheduleDepartureTime?: string;
  EstimatedDepartureTime?: string;
  DepartureRemark?: string;
  IsCargo?: boolean;
}

interface RawFidsArrival {
  FlightDate?: string;
  FlightNumber?: string;
  AirlineID?: string;
  DepartureAirportID?: string;
  ArrivalAirportID?: string;
  ScheduleArrivalTime?: string;
  EstimatedArrivalTime?: string;
  ArrivalRemark?: string;
  IsCargo?: boolean;
}

export interface FidsDeparture {
  airlineId: string;
  flightNo: string;
  fromCode: string;
  toCode: string;
  schedDepMs: number;
  estDepMs: number | null;
  remark: string;
  cancelled: boolean;
}

export interface FidsArrival {
  airlineId: string;
  flightNo: string;
  fromCode: string;
  toCode: string;
  schedArrMs: number;
  estArrMs: number | null;
  remark: string;
  cancelled: boolean;
}

function remarkText(v: string | undefined): string {
  return (v ?? "").replace(/臺/g, "台").trim();
}

async function loadDepartures(airportCode: string, today: string): Promise<FidsDeparture[]> {
  const data = await tdxGet<RawFidsDeparture[]>(
    `${AIR_API_BASE}/FIDS/Airport/Departure/${airportCode}?$format=JSON&$top=1000`,
  );
  if (!data) throw new Error(`TDX FIDS departure unavailable: ${airportCode}`);
  const out: FidsDeparture[] = [];
  for (const r of data) {
    if (r.IsCargo) continue;
    if (r.FlightDate && r.FlightDate !== today) continue;
    const schedDepMs = parseTdxTimeMs(r.ScheduleDepartureTime);
    if (schedDepMs === null) continue;
    const remark = remarkText(r.DepartureRemark);
    out.push({
      airlineId: (r.AirlineID ?? "").trim(),
      flightNo: (r.FlightNumber ?? "").trim(),
      fromCode: (r.DepartureAirportID ?? airportCode).trim(),
      toCode: (r.ArrivalAirportID ?? "").trim(),
      schedDepMs,
      estDepMs: parseTdxTimeMs(r.EstimatedDepartureTime),
      remark,
      cancelled: /取消/.test(remark),
    });
  }
  return out;
}

async function getDepartures(airportCode: string, today: string): Promise<FidsDeparture[] | null> {
  try {
    return await cached(`flight:fids-dep:${airportCode}:${today}`, FIDS_CACHE_MS, () =>
      loadDepartures(airportCode, today),
    );
  } catch {
    return null;
  }
}

async function loadArrivals(airportCode: string, today: string): Promise<FidsArrival[]> {
  const data = await tdxGet<RawFidsArrival[]>(
    `${AIR_API_BASE}/FIDS/Airport/Arrival/${airportCode}?$format=JSON&$top=1000`,
  );
  if (!data) throw new Error(`TDX FIDS arrival unavailable: ${airportCode}`);
  const out: FidsArrival[] = [];
  for (const r of data) {
    if (r.IsCargo) continue;
    if (r.FlightDate && r.FlightDate !== today) continue;
    const schedArrMs = parseTdxTimeMs(r.ScheduleArrivalTime);
    if (schedArrMs === null) continue;
    const remark = remarkText(r.ArrivalRemark);
    out.push({
      airlineId: (r.AirlineID ?? "").trim(),
      flightNo: (r.FlightNumber ?? "").trim(),
      fromCode: (r.DepartureAirportID ?? "").trim(),
      toCode: (r.ArrivalAirportID ?? airportCode).trim(),
      schedArrMs,
      estArrMs: parseTdxTimeMs(r.EstimatedArrivalTime),
      remark,
      cancelled: /取消/.test(remark),
    });
  }
  return out;
}

async function getArrivals(airportCode: string, today: string): Promise<FidsArrival[] | null> {
  try {
    return await cached(`flight:fids-arr:${airportCode}:${today}`, FIDS_CACHE_MS, () =>
      loadArrivals(airportCode, today),
    );
  } catch {
    return null;
  }
}

// ── 狀態文字 ───────────────────────────────────────────────────────
/**
 * 出發狀態:優先看 Remark(各機場自由文字);沒 Remark 時用預估時間
 * 推(預估晚於表定 = 延誤)。都沒有 → 回 null(不顯示狀態,
 * 「有即時資料才顯示」)。
 */
function departureStatus(f: FidsDeparture): string | null {
  if (f.cancelled) return "取消";
  if (/延誤/.test(f.remark)) {
    return f.estDepMs !== null && f.estDepMs > f.schedDepMs
      ? `延誤,預估 ${taipeiHhmm(new Date(f.estDepMs))} 出發`
      : "延誤";
  }
  if (f.remark) return f.remark;
  if (f.estDepMs !== null && f.estDepMs > f.schedDepMs) {
    return `延誤,預估 ${taipeiHhmm(new Date(f.estDepMs))} 出發`;
  }
  return null;
}

function arrivalStatus(f: FidsArrival): string | null {
  if (f.cancelled) return "取消";
  if (/延誤/.test(f.remark)) {
    return f.estArrMs !== null && f.estArrMs > f.schedArrMs
      ? `延誤,預估 ${taipeiHhmm(new Date(f.estArrMs))} 抵達`
      : "延誤";
  }
  if (f.remark) return f.remark;
  if (f.estArrMs !== null && f.estArrMs > f.schedArrMs) {
    return `延誤,預估 ${taipeiHhmm(new Date(f.estArrMs))} 抵達`;
  }
  return null;
}

/** 接下來還沒飛走的判斷基準:取消看表定時間,其他看預估(沒預估看表定)。 */
function depRefMs(f: FidsDeparture): number {
  return f.cancelled ? f.schedDepMs : (f.estDepMs ?? f.schedDepMs);
}

function arrRefMs(f: FidsArrival): number {
  return f.cancelled ? f.schedArrMs : (f.estArrMs ?? f.schedArrMs);
}

// ── 航空公司顯示名 ──────────────────────────────────────────────────
async function airlineName(id: string): Promise<string> {
  if (!id) return "";
  const names = await getAirlineNames();
  return names?.get(id) ?? BUILTIN_AIRLINE_NAMES[id] ?? id;
}

async function flightLabel(f: { airlineId: string; flightNo: string }): Promise<string> {
  const name = await airlineName(f.airlineId);
  return f.flightNo ? `${name} ${f.flightNo}` : name;
}

// ── 回覆文案 ───────────────────────────────────────────────────────
const EXAMPLE_HINT =
  "這樣問我就會查:\n・航班 松山到金門\n・航班 松山\n・飛澎湖\n(查國內線今天接下來的航班與即時狀態)";

const AIRPORT_LIST_TEXT =
  "國內線機場有:松山、高雄、台中、台南、嘉義、花蓮、台東、馬公(澎湖)、金門、南竿、北竿、綠島、蘭嶼、望安、七美、恆春。";

const FAIL_TEXT = "航班查詢暫時失敗,請稍後再試 🙏";

/** router 呼叫入口:依意圖種類分流。now 可注入(測試用),預設現在。 */
export async function flightReply(intent: FlightIntent, now: Date = new Date()): Promise<LineMessage[]> {
  switch (intent.kind) {
    case "od":
      return odReply(intent.from, intent.to, now);
    case "board":
      return boardReply(intent.airport, now);
    case "inbound":
      return inboundReply(intent.airport, now);
    case "international":
      return taoyuanReply(intent.airport, now);
  }
}

// ── 桃園國際線(官方即時看板;來源失敗退回原提示) ─────────────────
async function taoyuanReply(airport: AirportDef, now: Date): Promise<LineMessage[]> {
  const fallback = [
    textMessage(
      `${airport.label}機場出發的都是國際線,國內航班這裡查不到 🙏 ${AIRPORT_LIST_TEXT}`,
    ),
  ];
  if (airport.code !== "TPE") return fallback;
  const today = taipeiYmd(now);
  const flights = await getTaoyuanFlights(today);
  if (flights === null) return fallback;
  const nowMs = now.getTime();
  const refMs = (f: TaoyuanFlight) => (f.cancelled ? f.schedMs : (f.estMs ?? f.schedMs));
  const deps = flights.filter((f) => f.kind === "D");
  const upcoming = deps
    .filter((f) => refMs(f) >= nowMs - GRACE_MS)
    .sort((a, b) => refMs(a) - refMs(b))
    .slice(0, MAX_BOARD_ROWS);
  if (upcoming.length === 0) {
    return [
      textMessage(
        deps.length > 0
          ? `✈️ ${airport.label}機場:今天接下來的出發航班都飛完了,明天再來看看。`
          : `✈️ ${airport.label}機場:今天沒有查到出發航班資料 🤔\n${EXAMPLE_HINT}`,
      ),
    ];
  }
  const lines: string[] = [`✈️ ${airport.label}機場(${ymdLabel(today)} 接下來的出發航班)`];
  for (const f of upcoming) {
    const label = f.flightNo ? `${f.airlineName} ${f.flightNo}` : f.airlineName;
    const dest = f.otherName || f.otherCode;
    let status: string | null = null;
    if (f.cancelled) status = "取消";
    else if (/延誤/.test(f.remark)) {
      status =
        f.estMs !== null && f.estMs > f.schedMs
          ? `延誤,預估 ${taipeiHhmm(new Date(f.estMs))} 出發`
          : "延誤";
    } else if (f.remark && f.remark !== "準時") status = f.remark;
    lines.push(
      `・${taipeiHhmm(new Date(f.schedMs))} ${label} → ${dest}${status ? `(${status})` : ""}`,
    );
  }
  lines.push("(資料來源:桃園國際機場)");
  return [textMessage(lines.join("\n"))];
}

// ── 起訖 ───────────────────────────────────────────────────────────
async function odReply(from: AirportDef, to: AirportDef, now: Date): Promise<LineMessage[]> {
  if (from.code === to.code) {
    return [textMessage(`出發和抵達都是「${from.label}」耶,換個目的地試試 ✈️`)];
  }
  const today = taipeiYmd(now);
  const nowMs = now.getTime();
  const deps = await getDepartures(from.code, today);

  if (deps !== null) {
    const routeAll = deps.filter((f) => f.toCode === to.code);
    const upcoming = routeAll
      .filter((f) => depRefMs(f) >= nowMs - GRACE_MS)
      .sort((a, b) => depRefMs(a) - depRefMs(b))
      .slice(0, MAX_OD_ROWS);
    if (upcoming.length > 0) {
      // 抵達時間:出發看板沒有,用定期時刻表同班號 join 補(補不到就只顯示出發)
      const schedule = await getGeneralSchedule();
      const arrTimeOf = new Map<string, GeneralScheduleRow>();
      for (const row of schedule ?? []) {
        if (row.fromCode === from.code && row.toCode === to.code) {
          arrTimeOf.set(`${row.airlineId}|${row.flightNoDigits}`, row);
        }
      }
      const lines: string[] = [`✈️ ${from.label} → ${to.label}(${ymdLabel(today)} 接下來的航班)`];
      for (const f of upcoming) {
        const schedRow = arrTimeOf.get(`${f.airlineId}|${String(Number.parseInt(f.flightNo, 10))}`);
        const depText = taipeiHhmm(new Date(f.schedDepMs));
        const timeText = schedRow?.arrTime ? `${depText} → ${schedRow.arrTime}` : `${depText} 出發`;
        const status = departureStatus(f);
        lines.push(`・${await flightLabel(f)} ${timeText}${status ? `(${status})` : ""}`);
      }
      lines.push("(資料來源:交通部 TDX)");
      return [textMessage(lines.join("\n"))];
    }
    if (routeAll.length > 0) {
      return [
        textMessage(
          `✈️ ${from.label} → ${to.label}:今天剩下的航班都飛完了,明天再查查看,或試試其他航線。`,
        ),
      ];
    }
  }

  // 看板查不到這條航線(或看板抓取失敗)→ 退回定期時刻表並標明
  const rows = await routeScheduleRows(from.code, to.code, now);
  if (rows !== null && rows.length > 0) return scheduleReply(from, to, rows);
  if (deps === null && rows === null) return [textMessage(FAIL_TEXT)];
  return [
    textMessage(
      `✈️ ${from.label} → ${to.label}:今天沒有查到航班 🤔 這條航線可能今天沒有飛,或航空公司還沒公布。\n${EXAMPLE_HINT}`,
    ),
  ];
}

/** 定期時刻表:過濾航線 + 今天在適用期間內 + 今天星期有飛;同班去重。 */
async function routeScheduleRows(
  fromCode: string,
  toCode: string,
  now: Date,
): Promise<GeneralScheduleRow[] | null> {
  const schedule = await getGeneralSchedule();
  if (schedule === null) return null;
  const today = taipeiYmd(now);
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    weekday: "short",
  }).format(now);
  const dowIndex = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday);
  const seen = new Set<string>();
  const rows: GeneralScheduleRow[] = [];
  for (const row of schedule) {
    if (row.fromCode !== fromCode || row.toCode !== toCode) continue;
    if (row.startDate && row.startDate > today) continue;
    if (row.endDate && row.endDate < today) continue;
    if (dowIndex >= 0 && !row.weekdays[dowIndex]) continue;
    const key = `${row.airlineId}|${row.flightNoDigits}|${row.depTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  rows.sort((a, b) => a.depTime.localeCompare(b.depTime));
  return rows;
}

async function scheduleReply(
  from: AirportDef,
  to: AirportDef,
  rows: GeneralScheduleRow[],
): Promise<LineMessage[]> {
  const lines: string[] = [
    `✈️ ${from.label} → ${to.label}(定期時刻表)`,
    "即時看板目前沒有這條航線的資料,先給你定期時刻表參考:",
  ];
  for (const row of rows.slice(0, MAX_OD_ROWS)) {
    const name = await airlineName(row.airlineId);
    const label = row.flightNoDigits ? `${name} ${row.flightNoDigits}` : name;
    const arrText = row.arrTime ? `${row.depTime} → ${row.arrTime}${row.arrNextDay ? "(隔天)" : ""}` : `${row.depTime} 出發`;
    lines.push(`・${label} ${arrText}`);
  }
  if (rows.length > MAX_OD_ROWS) lines.push(`…還有 ${rows.length - MAX_OD_ROWS} 班,只列前 ${MAX_OD_ROWS} 班`);
  lines.push("(定期時刻表僅供參考,實際飛航以航空公司公告為準)");
  return [textMessage(lines.join("\n"))];
}

// ── 機場出發看板 ────────────────────────────────────────────────────
async function boardReply(airport: AirportDef, now: Date): Promise<LineMessage[]> {
  const today = taipeiYmd(now);
  const nowMs = now.getTime();
  const deps = await getDepartures(airport.code, today);
  if (deps === null) return [textMessage(FAIL_TEXT)];
  const upcoming = deps
    .filter((f) => isDomesticAirport(f.toCode) && depRefMs(f) >= nowMs - GRACE_MS)
    .sort((a, b) => depRefMs(a) - depRefMs(b))
    .slice(0, MAX_BOARD_ROWS);
  if (upcoming.length === 0) {
    return [
      textMessage(
        deps.length > 0
          ? `✈️ ${airport.label}機場:今天接下來的國內線航班都飛完了,明天再來看看。`
          : `✈️ ${airport.label}機場:今天沒有查到國內線航班資料 🤔\n${EXAMPLE_HINT}`,
      ),
    ];
  }
  const lines: string[] = [`✈️ ${airport.label}機場(${ymdLabel(today)} 接下來的出發航班)`];
  for (const f of upcoming) {
    const toLabel = DOMESTIC_AIRPORTS.find((a) => a.code === f.toCode)?.label ?? f.toCode;
    const status = departureStatus(f);
    lines.push(
      `・${taipeiHhmm(new Date(f.schedDepMs))} ${await flightLabel(f)} → ${toLabel}${status ? `(${status})` : ""}`,
    );
  }
  lines.push("(資料來源:交通部 TDX)");
  return [textMessage(lines.join("\n"))];
}

// ── 飛往某機場(抵達看板) ────────────────────────────────────────────
async function inboundReply(airport: AirportDef, now: Date): Promise<LineMessage[]> {
  const today = taipeiYmd(now);
  const nowMs = now.getTime();
  const arrs = await getArrivals(airport.code, today);
  if (arrs === null) return [textMessage(FAIL_TEXT)];
  const upcoming = arrs
    .filter((f) => isDomesticAirport(f.fromCode) && arrRefMs(f) >= nowMs - GRACE_MS)
    .sort((a, b) => arrRefMs(a) - arrRefMs(b))
    .slice(0, MAX_BOARD_ROWS);
  if (upcoming.length === 0) {
    return [
      textMessage(
        `✈️ 飛往${airport.label}:今天接下來的航班都到了/飛完了,明天再查查看,或換個出發地問我「航班 松山到${airport.label}」。`,
      ),
    ];
  }
  const lines: string[] = [`✈️ 飛往${airport.label}(${ymdLabel(today)} 接下來的抵達航班)`];
  for (const f of upcoming) {
    const fromLabel = DOMESTIC_AIRPORTS.find((a) => a.code === f.fromCode)?.label ?? f.fromCode;
    const status = arrivalStatus(f);
    lines.push(
      `・${taipeiHhmm(new Date(f.schedArrMs))} ${await flightLabel(f)}(${fromLabel}出發)${status ? `(${status})` : ""}`,
    );
  }
  lines.push("(資料來源:交通部 TDX)");
  return [textMessage(lines.join("\n"))];
}
