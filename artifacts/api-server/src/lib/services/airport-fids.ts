import { fetchWithTimeout } from "./flex";
import { cached } from "../cache";
import { parseTdxTimeMs } from "./tourism-repo";

// ════════════════════════════════════════════════════════════════════════
// 桃園機場官方即時航班(機場公司 ADIP 開放資料) — flight.ts 的
// international(桃園)意圖專用來源。TDX FIDS 只涵蓋國內線,桃園
// 國際線原本只能回「查不到」;改用桃機公司自己的即時航班開放
// 資料補上真的看板,抓不到時 flight.ts 退回原提示文字,行為不變。
//
// 資料源(2026-12-25 經桌機實打驗證):
//   https://odp.taoyuan-airport.com/dataset/2023081816?format=json
//   (data.gov.tw 資料集 26194「桃園國際機場即時航班資訊」,桃園
//   國際機場公司維護、每 5 分鐘更新;實打 604KB、1,299 筆、日期
//   為當天)。欄位為中文鍵:航廈/種類(A 抵達、D 出發)/航空公司
//   代碼/航空公司中文/班次/表訂日期/表訂時間/預計日期/預計時間/
//   往來地點(IATA)/往來地點中文/航班狀態/航班動態中文。
//   **抓取必須帶 User-Agent**:無 UA 時端點回空回應(實測)。
//   時間不帶時區,一律台灣時間,解析比照 TDX 補 +08:00。
//
// 新鮮度守門:檔案應只含當天航班;「表訂日期 = 今天」的筆數
// 少於 100 就視為來源異常(抓到舊檔/錯誤頁),整包不用。
// 松山等其他機場沒有這種機器可讀的官方即時檔(各航空站 FIDS
// 只有 HTML 頁、民航局開放資料只有靜態時刻表),不硬接。
// ════════════════════════════════════════════════════════════════════════

const ADIP_URL = "https://odp.taoyuan-airport.com/dataset/2023081816?format=json";
const FIDS_CACHE_MS = 60 * 1000;
/** 桃機一天約 1,300 筆;今天的筆數低於門檻視為來源異常。 */
const MIN_TODAY_ROWS = 100;

function logFidsWarn(fields: Record<string, unknown>, msg: string): void {
  console.warn(JSON.stringify({ level: "warn", ...fields, msg }));
}

export interface TaoyuanFlight {
  kind: "D" | "A";
  airlineId: string;
  airlineName: string;
  flightNo: string;
  /** 往來地點 IATA 代碼 */
  otherCode: string;
  /** 往來地點中文名 */
  otherName: string;
  schedMs: number;
  estMs: number | null;
  /** 航班動態中文(優先)或航班狀態;可能為空字串 */
  remark: string;
  cancelled: boolean;
  terminal: string;
}

type RawRow = Record<string, unknown>;

function str(row: RawRow, key: string): string {
  const v = row[key];
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

function extractRows(json: unknown): RawRow[] | null {
  if (Array.isArray(json)) return json as RawRow[];
  const obj = json as { result?: { records?: unknown }; data?: unknown } | null;
  if (Array.isArray(obj?.result?.records)) return obj.result.records as RawRow[];
  if (Array.isArray(obj?.data)) return obj.data as RawRow[];
  return null;
}

function parseRow(row: RawRow): TaoyuanFlight | null {
  const kindRaw = str(row, "種類");
  if (kindRaw !== "D" && kindRaw !== "A") return null;
  const schedDate = str(row, "表訂日期");
  const schedTime = str(row, "表訂時間");
  const schedMs = schedDate && schedTime ? parseTdxTimeMs(`${schedDate}T${schedTime}`) : null;
  if (schedMs === null) return null;
  const estDate = str(row, "預計日期");
  const estTime = str(row, "預計時間");
  const estMs = estDate && estTime ? parseTdxTimeMs(`${estDate}T${estTime}`) : null;
  const remark = str(row, "航班動態中文") || str(row, "航班狀態");
  return {
    kind: kindRaw,
    airlineId: str(row, "航空公司代碼"),
    airlineName: str(row, "航空公司中文"),
    flightNo: str(row, "班次"),
    otherCode: str(row, "往來地點"),
    otherName: str(row, "往來地點中文"),
    schedMs,
    estMs,
    remark,
    cancelled: /取消/.test(remark),
    terminal: str(row, "航廈"),
  };
}

async function loadTaoyuanFlights(today: string): Promise<TaoyuanFlight[]> {
  const res = await fetchWithTimeout(
    ADIP_URL,
    {
      headers: {
        // 無 UA 時端點回空回應(2026-12-25 實測),必須帶
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        Accept: "application/json",
      },
    },
    20_000,
  );
  if (!res || !res.ok) {
    throw new Error(`taoyuan ADIP unavailable: ${res?.status ?? "no response"}`);
  }
  const rows = extractRows(await res.json());
  if (!rows) throw new Error("taoyuan ADIP unexpected shape");
  const todayCount = rows.filter((r) => str(r, "表訂日期") === today).length;
  if (todayCount < MIN_TODAY_ROWS) {
    throw new Error(`taoyuan ADIP stale or partial: ${todayCount} rows for ${today}`);
  }
  const out: TaoyuanFlight[] = [];
  for (const r of rows) {
    const f = parseRow(r);
    if (f) out.push(f);
  }
  if (out.length === 0) throw new Error("taoyuan ADIP parsed empty");
  return out;
}

let fidsCacheGen = 0;

/** 測試用:讓桃機看板快取整代失效。 */
export function resetTaoyuanFidsCacheForTests(): void {
  fidsCacheGen += 1;
}

/** 桃機今天全部即時航班(出發+抵達);來源失敗/過期回 null。 */
export async function getTaoyuanFlights(today: string): Promise<TaoyuanFlight[] | null> {
  try {
    return await cached(`flight:tpe-adip:${today}:${fidsCacheGen}`, FIDS_CACHE_MS, () =>
      loadTaoyuanFlights(today),
    );
  } catch (err) {
    logFidsWarn({ err: String(err) }, "taoyuan ADIP fallback unavailable");
    return null;
  }
}
