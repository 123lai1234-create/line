import { sql } from "drizzle-orm";
import { fetchWithTimeout } from "./flex";
import { TW_STOCK_CATALOG } from "./stock";

// ════════════════════════════════════════════════════════════════════════
// 台股盯盤預測 → 覆盤迴圈 v1(2026-12-31 站主核准開工)
// ────────────────────────────────────────────────────────────────────────
// 流程:交易日 08:30(台北)用日 K 技術訊號產生當日方向預測並寫 DB
// 鎖定;14:00 收盤後抓實際收盤漲跌對帳,逐檔標命中/未中,累積命中率。
// 純資訊用途:站主沒有交易帳戶,不接任何下單功能。
//
// 資料來源:Yahoo Finance v8 chart 日 K(沿用 mt5-yahoo.ts 的抓法)。
// 訊號全是價格/量能的機械計算,理由是模板照數字填,不編造新聞理由。
//
// 預測不可回改:寫入一律 INSERT ... ON CONFLICT DO NOTHING,全模組
// 沒有任何 UPDATE 會動到 direction/reason/signals/base_close 欄位;
// 對帳只寫 actual_* / hit / status / reconciled_at 這組結果欄位。
//
// 非交易日:預測端要求「最後一根日 K = 目標日的前一個工作日附近」
// (落差 ≤ 4 天)才寫;平日假日早上可能誤寫,14:00 對帳抓不到當日
// K 線就把該日整批標 void(作廢、不計命中率),不硬編假日表。
// 週六補班交易日 v1 不支援(排程只跑週一到週五),報告有註明。
//
// 對帳完成推播:當日 live 對帳全數結算後,push 一則結果給站主本人
// (OWNER_LINE_USER_ID,比照 party-bot / cwa 的 owner 推播慣例),一天
// 最多一則。去重採 claim-first fail-closed:先對 DB 的
// stock_predict_notify_log 以日期唯一鍵 INSERT 搶 claim,搶到才准
// 發送;衝突/DB 不可用一律不發(寧可漏發,不可重發)。claim 一落地
// 就不回滾——發送失敗也只記 log、當日不再重試。當日無預測或對帳
// 未完成不推(不 claim,免得把未結算的日期占掉造成漏發)。
// (2026-12-31 v2:舊版 check→send→mark 三段都 fail-open,DB 失敗
// 就退回重啟即失的 in-memory,多次重啟+Neon 不穩造成同日三連發,
// 故改 claim-first。)
//
// 儲存比照 mt5-alerts.ts:DB 優先(CREATE TABLE IF NOT EXISTS,不走
// migration),不可用退回 in-memory(測試環境無 DATABASE_URL 時)。
// 排程是 in-process 60 秒 tick(比照 mt5-alerts checker),Render
// 休眠醒來後靠 keep-warm + tick 補跑:08:30 過了才醒也會補產生
// 今日預測(產生時間照實記錄),不是只認整點那一分鐘。
// ════════════════════════════════════════════════════════════════════════

export type PredictDirection = "up" | "down" | "flat";
export type PredictKind = "live" | "backtest";

/** 對帳時實際漲跌幅在 ±此值(%)內算盤整。可調常數,env 可覆寫。 */
export const FLAT_THRESHOLD_PCT = (() => {
  const v = Number(process.env.STOCK_PREDICT_FLAT_PCT);
  return Number.isFinite(v) && v > 0 ? v : 0.5;
})();

export const PREDICT_AT = "08:30";
export const RECONCILE_AT = "14:00";
const YAHOO_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}";
const YAHOO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 12_000;
const FETCH_CONCURRENCY = 6;

function predLog(fields: Record<string, unknown>): void {
  // services 層不 import pino 的 repo 規矩;比照 mt5-yahoo.ts 用 console。
  console.info(JSON.stringify({ svc: "stock-predict", ...fields }));
}

// ── 台北時間工具 ────────────────────────────────────────────────────────

const taipeiFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

export interface TaipeiNow {
  date: string; // YYYY-MM-DD(台北)
  hhmm: string; // HH:MM(台北)
  weekday: number; // 0=Sun..6=Sat
}

const WEEKDAY_NUM: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function taipeiNow(now: Date = new Date()): TaipeiNow {
  const parts = taipeiFmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hhmm: `${get("hour")}:${get("minute")}`,
    weekday: WEEKDAY_NUM[get("weekday")] ?? 0,
  };
}

/** 兩個 YYYY-MM-DD 之間的日曆天數差(b - a)。 */
export function dayDiff(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

// ── Yahoo 日 K ──────────────────────────────────────────────────────────

export interface DailyBar {
  date: string; // YYYY-MM-DD(以 Asia/Taipei 換算,Yahoo gmtoffset 是交易所時區)
  close: number;
  high: number;
  low: number;
  volume: number;
}

function epochToTaipeiDate(epochSec: number): string {
  return taipeiNow(new Date(epochSec * 1000)).date;
}

function asNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** 解析 Yahoo v8 chart 日 K 回應 → 升冪日 K 陣列(純函式,不打網路)。 */
export function parseYahooDailyBars(payload: unknown): DailyBar[] {
  if (typeof payload !== "object" || payload === null) return [];
  const chart = (payload as Record<string, unknown>).chart as Record<string, unknown> | undefined;
  if (!chart || chart.error) return [];
  const result = Array.isArray(chart.result) ? chart.result[0] : undefined;
  if (typeof result !== "object" || result === null) return [];
  const r = result as Record<string, unknown>;
  const timestamps = Array.isArray(r.timestamp) ? r.timestamp : [];
  const indicators = r.indicators as Record<string, unknown> | undefined;
  const quoteArr = indicators && Array.isArray(indicators.quote) ? indicators.quote : [];
  const q = (typeof quoteArr[0] === "object" && quoteArr[0] !== null ? quoteArr[0] : {}) as Record<string, unknown>;
  const closes = Array.isArray(q.close) ? q.close : [];
  const highs = Array.isArray(q.high) ? q.high : [];
  const lows = Array.isArray(q.low) ? q.low : [];
  const volumes = Array.isArray(q.volume) ? q.volume : [];

  const byDate = new Map<string, DailyBar>();
  for (let i = 0; i < timestamps.length; i++) {
    const ts = asNum(timestamps[i]);
    const close = asNum(closes[i]);
    if (ts === null || close === null || close <= 0) continue;
    const date = epochToTaipeiDate(ts);
    byDate.set(date, {
      date,
      close,
      high: asNum(highs[i]) ?? close,
      low: asNum(lows[i]) ?? close,
      volume: asNum(volumes[i]) ?? 0,
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export async function fetchDailyBars(symbol: string): Promise<DailyBar[]> {
  const url = `${YAHOO_CHART_URL.replace("{symbol}", encodeURIComponent(symbol))}?range=3mo&interval=1d`;
  const res = await fetchWithTimeout(url, { headers: { "User-Agent": YAHOO_UA } }, FETCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`Yahoo chart HTTP ${res.status} for ${symbol}`);
  return parseYahooDailyBars(await res.json());
}

// ── 訊號與預測(純函式) ────────────────────────────────────────────────

export interface SignalFeatures {
  baseClose: number;
  baseDate: string;
  chg1Pct: number;
  trend5Pct: number;
  volRatio: number | null;
  distHighPct: number;
  distLowPct: number;
  score: number;
}

export interface SignalResult {
  direction: PredictDirection;
  reason: string;
  features: SignalFeatures;
}

function pct(now: number, base: number): number {
  return (now / base - 1) * 100;
}

function fmtPct(v: number): string {
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

/**
 * 用「目標日之前」的日 K 算方向。bars 須升冪、最後一根 = 最近收盤。
 * 至少要 7 根(昨收、5 日趨勢);20 日高低點用拿得到的根數(最多 20)。
 */
export function computeSignal(bars: DailyBar[]): SignalResult | null {
  if (bars.length < 7) return null;
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const fiveAgo = bars[bars.length - 6];
  const window20 = bars.slice(-20);

  const chg1Pct = pct(last.close, prev.close);
  const trend5Pct = pct(last.close, fiveAgo.close);
  const prevVols = bars.slice(-6, -1).map((b) => b.volume).filter((v) => v > 0);
  const volRatio =
    last.volume > 0 && prevVols.length >= 3
      ? last.volume / (prevVols.reduce((a, b) => a + b, 0) / prevVols.length)
      : null;
  const high20 = Math.max(...window20.map((b) => b.high));
  const low20 = Math.min(...window20.map((b) => b.low));
  const distHighPct = pct(last.close, high20);
  const distLowPct = pct(last.close, low20);

  let score = 0;
  if (chg1Pct >= 1.5) score += 2;
  else if (chg1Pct >= 0.5) score += 1;
  else if (chg1Pct <= -1.5) score -= 2;
  else if (chg1Pct <= -0.5) score -= 1;

  if (trend5Pct >= 3) score += 2;
  else if (trend5Pct >= 1) score += 1;
  else if (trend5Pct <= -3) score -= 2;
  else if (trend5Pct <= -1) score -= 1;

  // 量能只放大既有方向:放量跟著昨收方向加分,縮量不表態。
  if (volRatio !== null && volRatio >= 1.3) {
    if (chg1Pct > 0.2) score += 1;
    else if (chg1Pct < -0.2) score -= 1;
  }
  // 貼近 20 日高/低且趨勢同向 → 動能延續加分。
  if (distHighPct >= -0.5 && trend5Pct > 0) score += 1;
  if (distLowPct <= 0.5 && trend5Pct < 0) score -= 1;

  const direction: PredictDirection = score >= 2 ? "up" : score <= -2 ? "down" : "flat";

  const parts: string[] = [];
  if (chg1Pct >= 0.2) parts.push(`昨日收漲 ${fmtPct(chg1Pct)}`);
  else if (chg1Pct <= -0.2) parts.push(`昨日收跌 ${fmtPct(chg1Pct)}`);
  else parts.push(`昨日幾乎持平（${fmtPct(chg1Pct)}）`);
  if (trend5Pct >= 0.5) parts.push(`近 5 個交易日累漲 ${fmtPct(trend5Pct)}`);
  else if (trend5Pct <= -0.5) parts.push(`近 5 個交易日累跌 ${fmtPct(trend5Pct)}`);
  else parts.push(`近 5 個交易日大致持平（${fmtPct(trend5Pct)}）`);
  if (volRatio !== null && volRatio >= 1.3) parts.push(`成交量放大到 5 日均量的 ${volRatio.toFixed(1)} 倍`);
  else if (volRatio !== null && volRatio <= 0.7) parts.push(`成交量縮到 5 日均量的 ${volRatio.toFixed(1)} 倍`);
  if (distHighPct >= -0.5) parts.push("股價貼近近 20 日高點");
  else if (distLowPct <= 0.5) parts.push("股價貼近近 20 日低點");
  parts.push(
    direction === "up" ? "訊號偏多，預估今天偏漲" : direction === "down" ? "訊號偏空，預估今天偏跌" : "多空訊號互抵，預估今天盤整",
  );

  return {
    direction,
    reason: parts.join("；") + "。",
    features: { baseClose: last.close, baseDate: last.date, chg1Pct, trend5Pct, volRatio, distHighPct, distLowPct, score },
  };
}

/** 實際漲跌幅 → 方向(門檻內算盤整)。 */
export function directionFromPct(actualPct: number, threshold: number = FLAT_THRESHOLD_PCT): PredictDirection {
  if (actualPct > threshold) return "up";
  if (actualPct < -threshold) return "down";
  return "flat";
}

// ── 儲存層 ──────────────────────────────────────────────────────────────

export interface PredictionRow {
  tradeDate: string;
  code: string;
  name: string;
  symbol: string;
  direction: PredictDirection;
  reason: string;
  signals: SignalFeatures;
  baseClose: number;
  createdAt: number;
  kind: PredictKind;
  status: "pending" | "reconciled" | "void";
  actualClose: number | null;
  actualPct: number | null;
  actualDirection: PredictDirection | null;
  hit: boolean | null;
  reconciledAt: number | null;
}

type DbModule = typeof import("@workspace/db");
type Db = DbModule["db"];

let dbModulePromise: Promise<DbModule | null> | null = null;
function loadDbModule(): Promise<DbModule | null> {
  if (!dbModulePromise) {
    dbModulePromise = import("@workspace/db").catch(() => null);
  }
  return dbModulePromise;
}

/** 測試專用:注入假 DB module(比照 party 的 __setPartyDbModuleForTest;正式流程不要呼叫)。 */
export function __setStockPredictDbModuleForTest(mod: DbModule | null): void {
  dbModulePromise = Promise.resolve(mod);
  ensurePromise = null;
}

let ensurePromise: Promise<void> | null = null;
async function ensureTable(db: Db): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS stock_predictions (
          trade_date text NOT NULL,
          code text NOT NULL,
          name text NOT NULL,
          symbol text NOT NULL,
          direction text NOT NULL,
          reason text NOT NULL,
          signals jsonb NOT NULL,
          base_close double precision NOT NULL,
          created_at bigint NOT NULL,
          kind text NOT NULL DEFAULT 'live',
          status text NOT NULL DEFAULT 'pending',
          actual_close double precision,
          actual_pct double precision,
          actual_direction text,
          hit boolean,
          reconciled_at bigint,
          PRIMARY KEY (trade_date, code, kind)
        )`,
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS stock_predictions_kind_status_idx
            ON stock_predictions (kind, status, trade_date)`,
      );
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS stock_predict_notify_log (
          trade_date text PRIMARY KEY,
          notified_at bigint NOT NULL
        )`,
      );
    })().catch((err: unknown) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

async function withDb<T>(op: string, fn: (db: Db) => Promise<T>): Promise<T | undefined> {
  const mod = await loadDbModule();
  if (!mod) return undefined;
  try {
    await ensureTable(mod.db);
    return await fn(mod.db);
  } catch (err) {
    predLog({ event: "db_fallback", op, err: String(err) });
    return undefined;
  }
}

const memoryRows = new Map<string, PredictionRow>();
const memKey = (kind: PredictKind, date: string, code: string) => `${kind}|${date}|${code}`;

/** 對帳推播 claim 的 in-memory 備援(僅 DB module 完全不存在的純 memory 模式用)。 */
const memoryNotified = new Set<string>();

type NotifyClaim = "claimed" | "already" | "unavailable";

/**
 * 對帳推播去重 claim(fail-closed):先以日期唯一鍵 INSERT 去重紀錄,
 * 插入成功(=第一次)才回 "claimed" 准許發送;衝突回 "already";
 * DB 不可用/寫入失敗回 "unavailable" 並記 log——兩者都不准發送。
 * 絕不退回 in-memory 判斷有沒有推過:舊版就是 check/mark 在 DB 失敗
 * 時各自 fallback 到重啟即失的 memory,才會同日重複推播。
 * 只有 DB module 根本不存在(無 DB 的降級/測試模式)才用 in-memory
 * claim(同步 check-and-add,單 process 內原子)。
 */
async function claimReconcileNotify(date: string): Promise<NotifyClaim> {
  const mod = await loadDbModule();
  if (!mod) {
    if (memoryNotified.has(date)) return "already";
    memoryNotified.add(date);
    return "claimed";
  }
  try {
    await ensureTable(mod.db);
    const out = await mod.db.execute(
      sql`INSERT INTO stock_predict_notify_log (trade_date, notified_at)
          VALUES (${date}, ${Date.now()})
          ON CONFLICT (trade_date) DO NOTHING
          RETURNING trade_date`,
    );
    const rows = (out as unknown as { rows?: unknown[] }).rows ?? [];
    return rows.length > 0 ? "claimed" : "already";
  } catch (err) {
    predLog({ event: "reconcile_notify_claim_failed", date, err: String(err) });
    return "unavailable";
  }
}

function rowFromDb(r: Record<string, unknown>): PredictionRow {
  return {
    tradeDate: String(r.trade_date),
    code: String(r.code),
    name: String(r.name),
    symbol: String(r.symbol),
    direction: String(r.direction) as PredictDirection,
    reason: String(r.reason),
    signals: (typeof r.signals === "string" ? JSON.parse(r.signals) : r.signals) as SignalFeatures,
    baseClose: Number(r.base_close),
    createdAt: Number(r.created_at),
    kind: String(r.kind) as PredictKind,
    status: String(r.status) as PredictionRow["status"],
    actualClose: r.actual_close === null || r.actual_close === undefined ? null : Number(r.actual_close),
    actualPct: r.actual_pct === null || r.actual_pct === undefined ? null : Number(r.actual_pct),
    actualDirection: (r.actual_direction as PredictDirection | null) ?? null,
    hit: r.hit === null || r.hit === undefined ? null : Boolean(r.hit),
    reconciledAt: r.reconciled_at === null || r.reconciled_at === undefined ? null : Number(r.reconciled_at),
  };
}

/** 寫入預測:已存在同 (日期, 代號, kind) 就跳過,絕不覆寫 — 這是鎖定的程式層保證。回實際寫入數。 */
export async function insertPredictions(rows: PredictionRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const fromDb = await withDb("insert", async (db) => {
    let inserted = 0;
    for (const r of rows) {
      const out = await db.execute(
        sql`INSERT INTO stock_predictions
              (trade_date, code, name, symbol, direction, reason, signals, base_close, created_at, kind, status)
            VALUES (${r.tradeDate}, ${r.code}, ${r.name}, ${r.symbol}, ${r.direction}, ${r.reason},
                    ${JSON.stringify(r.signals)}::jsonb, ${r.baseClose}, ${r.createdAt}, ${r.kind}, 'pending')
            ON CONFLICT (trade_date, code, kind) DO NOTHING
            RETURNING code`,
      );
      const ret = (out as unknown as { rows?: unknown[] }).rows ?? [];
      inserted += ret.length;
    }
    return inserted;
  });
  if (fromDb !== undefined) return fromDb;
  let inserted = 0;
  for (const r of rows) {
    const k = memKey(r.kind, r.tradeDate, r.code);
    if (!memoryRows.has(k)) {
      memoryRows.set(k, r);
      inserted++;
    }
  }
  return inserted;
}

export async function listPredictions(kind: PredictKind, date: string): Promise<PredictionRow[]> {
  const fromDb = await withDb("list", async (db) => {
    const out = await db.execute(
      sql`SELECT * FROM stock_predictions WHERE kind = ${kind} AND trade_date = ${date} ORDER BY code ASC`,
    );
    const rows = (out as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [];
    return rows.map(rowFromDb);
  });
  if (fromDb !== undefined) return fromDb;
  return [...memoryRows.values()]
    .filter((r) => r.kind === kind && r.tradeDate === date)
    .sort((a, b) => (a.code < b.code ? -1 : 1));
}

async function listReconciled(kind: PredictKind): Promise<PredictionRow[]> {
  const fromDb = await withDb("listReconciled", async (db) => {
    const out = await db.execute(
      sql`SELECT * FROM stock_predictions WHERE kind = ${kind} AND status = 'reconciled' ORDER BY trade_date DESC, code ASC`,
    );
    const rows = (out as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [];
    return rows.map(rowFromDb);
  });
  if (fromDb !== undefined) return fromDb;
  return [...memoryRows.values()].filter((r) => r.kind === kind && r.status === "reconciled");
}

/** 對帳結果寫入:只准動結果欄位,且只對 status='pending' 的列生效。 */
async function applyReconcile(
  kind: PredictKind,
  date: string,
  code: string,
  patch: { status: "reconciled" | "void"; actualClose?: number; actualPct?: number; actualDirection?: PredictDirection; hit?: boolean },
): Promise<void> {
  const now = Date.now();
  const fromDb = await withDb("reconcile", async (db) => {
    await db.execute(
      sql`UPDATE stock_predictions
          SET status = ${patch.status},
              actual_close = ${patch.actualClose ?? null},
              actual_pct = ${patch.actualPct ?? null},
              actual_direction = ${patch.actualDirection ?? null},
              hit = ${patch.hit ?? null},
              reconciled_at = ${now}
          WHERE kind = ${kind} AND trade_date = ${date} AND code = ${code} AND status = 'pending'`,
    );
    return true;
  });
  if (fromDb !== undefined) return;
  const row = memoryRows.get(memKey(kind, date, code));
  if (row && row.status === "pending") {
    row.status = patch.status;
    row.actualClose = patch.actualClose ?? null;
    row.actualPct = patch.actualPct ?? null;
    row.actualDirection = patch.actualDirection ?? null;
    row.hit = patch.hit ?? null;
    row.reconciledAt = now;
  }
}

// ── 命中率統計(只算 live、已對帳;backtest 永遠不進統計) ──────────────

export interface HitStats {
  days: number;
  total: number;
  hits: number;
  hitRate: number | null; // 0..1,無資料回 null
}

function summarize(rows: PredictionRow[]): HitStats {
  const dates = new Set(rows.map((r) => r.tradeDate));
  const hits = rows.filter((r) => r.hit).length;
  return {
    days: dates.size,
    total: rows.length,
    hits,
    hitRate: rows.length > 0 ? hits / rows.length : null,
  };
}

export async function getLiveStats(): Promise<{ overall: HitStats; last20: HitStats; lastDate: string | null }> {
  const rows = await listReconciled("live");
  const datesDesc = [...new Set(rows.map((r) => r.tradeDate))].sort().reverse();
  const last20Dates = new Set(datesDesc.slice(0, 20));
  return {
    overall: summarize(rows),
    last20: summarize(rows.filter((r) => last20Dates.has(r.tradeDate))),
    lastDate: datesDesc[0] ?? null,
  };
}

// ── 對帳結果推播(只推站主本人,一天一則) ─────────────────────────────

export const PREDICT_REVIEW_URL = "https://donttalk.pages.dev/stock-app/predict.html";

const DIRECTION_LABEL: Record<PredictDirection, string> = { up: "看漲", down: "看跌", flat: "盤整" };

function pctText(rate: number | null): string {
  return rate === null ? "—" : `${(rate * 100).toFixed(1)}%`;
}

/** 對帳推播文案(純函式):今日命中/命中率、三方向拆解、累積命中率、覆盤頁連結。 */
export function buildReconcileNotifyText(date: string, todayRows: PredictionRow[], overall: HitStats): string {
  const settled = todayRows.filter((r) => r.status === "reconciled");
  const hits = settled.filter((r) => r.hit).length;
  const byDir = (["up", "down", "flat"] as PredictDirection[])
    .map((d) => {
      const rows = settled.filter((r) => r.direction === d);
      const h = rows.filter((r) => r.hit).length;
      return `${DIRECTION_LABEL[d]} ${h}/${rows.length}`;
    })
    .join("・");
  return [
    `📊 台股盯盤預測對帳（${date}）`,
    `今日命中 ${hits}/${settled.length}（${pctText(settled.length > 0 ? hits / settled.length : null)}）`,
    byDir,
    `累積命中率 ${pctText(overall.hitRate)}（${overall.hits}/${overall.total}・共 ${overall.days} 天）`,
    `覆盤明細：${PREDICT_REVIEW_URL}`,
  ].join("\n");
}

/**
 * 當日 live 對帳全數結算(無 pending、至少一檔 reconciled)且尚未推過時,
 * push 一則對帳結果給站主本人。回 true 表示這次有推。
 * 順序是 fail-closed 的 claim-first:先確認結算完成(未結算不 claim,
 * 免得占掉日期造成日後漏發),再 claimReconcileNotify 搶去重紀錄,
 * 搶到才組文案發送;已 claim 過(重啟/補跑)直接跳過、不重算不重發。
 * claim 一旦落地就不回滾:發送失敗只記 log,當日不再重試(寧漏勿重)。
 * 對帳未完成/當日無預測/全 void/已推過/沒設 OWNER_LINE_USER_ID → 不推。
 */
export async function notifyReconcileResultIfNeeded(date: string): Promise<boolean> {
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return false;
  const rows = await listPredictions("live", date);
  if (rows.some((r) => r.status === "pending")) return false;
  const settled = rows.filter((r) => r.status === "reconciled");
  if (settled.length === 0) return false;

  const claim = await claimReconcileNotify(date);
  if (claim === "already") {
    predLog({ event: "reconcile_notify_skipped", date, reason: "already_notified" });
    return false;
  }
  if (claim === "unavailable") return false; // claim 內已記 log;DB 不可用不發

  const stats = await getLiveStats();
  const text = buildReconcileNotifyText(date, rows, stats.overall);
  let ok = false;
  try {
    // lib/line 一律動態 import(比照 party-bot / cwa / mt5-alerts 的 service 層慣例)。
    const { pushMessages } = await import("../line");
    ok = await pushMessages(owner, [{ type: "text", text }]);
  } catch (err) {
    predLog({ event: "reconcile_notify_failed", date, err: String(err) });
    return false;
  }
  if (!ok) {
    predLog({ event: "reconcile_notify_failed", date, err: "pushMessages returned false" });
    return false;
  }
  predLog({
    event: "reconcile_notified",
    date,
    hits: settled.filter((r) => r.hit).length,
    total: settled.length,
  });
  return true;
}

// ── 批次工作 ────────────────────────────────────────────────────────────

async function mapPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export interface PredictRunSummary {
  targetDate: string;
  kind: PredictKind;
  inserted: number;
  skippedNoData: number;
  skippedStale: number;
  lastBarDate: string | null;
}

/**
 * 產生 targetDate 的預測:用 targetDate 之前的日 K。
 * live 才做新鮮度檢查:最後一根 K 必須在 targetDate 之前、且落差 ≤ 4 天
 * (涵蓋連假;抓不到夠新的資料就不預測,寧缺勿假)。
 */
export async function runPredictions(
  targetDate: string,
  kind: PredictKind,
  barsBySymbol?: Map<string, DailyBar[]>,
): Promise<PredictRunSummary> {
  const fetched = await mapPool(TW_STOCK_CATALOG, FETCH_CONCURRENCY, async (def) => {
    try {
      const bars = barsBySymbol?.get(def.sym) ?? (await fetchDailyBars(def.sym));
      return { def, bars };
    } catch {
      return { def, bars: [] as DailyBar[] };
    }
  });

  let skippedNoData = 0;
  let skippedStale = 0;
  let lastBarDate: string | null = null;
  const now = Date.now();
  const rows: PredictionRow[] = [];
  for (const { def, bars } of fetched) {
    const usable = bars.filter((b) => b.date < targetDate);
    const lastBar = usable[usable.length - 1];
    if (!lastBar) {
      skippedNoData++;
      continue;
    }
    if (!lastBarDate || lastBar.date > lastBarDate) lastBarDate = lastBar.date;
    if (kind === "live") {
      const gap = dayDiff(lastBar.date, targetDate);
      if (gap < 1 || gap > 4) {
        skippedStale++;
        continue;
      }
    }
    const sig = computeSignal(usable);
    if (!sig) {
      skippedNoData++;
      continue;
    }
    rows.push({
      tradeDate: targetDate,
      code: def.code,
      name: def.name,
      symbol: def.sym,
      direction: sig.direction,
      reason: sig.reason,
      signals: sig.features,
      baseClose: sig.features.baseClose,
      createdAt: now,
      kind,
      status: "pending",
      actualClose: null,
      actualPct: null,
      actualDirection: null,
      hit: null,
      reconciledAt: null,
    });
  }
  const inserted = await insertPredictions(rows);
  predLog({ event: "predict_run", kind, targetDate, inserted, skippedNoData, skippedStale, lastBarDate });
  return { targetDate, kind, inserted, skippedNoData, skippedStale, lastBarDate };
}

export interface ReconcileRunSummary {
  date: string;
  kind: PredictKind;
  reconciled: number;
  voided: number;
  stillPending: number;
  hits: number;
}

/** 對帳:抓 date 當日的日 K 算實際漲跌;當日根本沒 K(假日)→ 整批 void。 */
export async function runReconcile(date: string, kind: PredictKind): Promise<ReconcileRunSummary> {
  const pending = (await listPredictions(kind, date)).filter((r) => r.status === "pending");
  let reconciled = 0;
  let voided = 0;
  let hits = 0;
  const barsCache = new Map<string, DailyBar[]>();
  for (const row of pending) {
    let bars = barsCache.get(row.symbol);
    if (!bars) {
      try {
        bars = await fetchDailyBars(row.symbol);
      } catch {
        bars = [];
      }
      barsCache.set(row.symbol, bars);
    }
    const idx = bars.findIndex((b) => b.date === date);
    if (idx <= 0) {
      // idx=-1:當日沒開盤(假日/休市)→ 作廢;idx=0:沒有前一日可比 → 也作廢。
      await applyReconcile(kind, date, row.code, { status: "void" });
      voided++;
      continue;
    }
    const actualPct = pct(bars[idx].close, bars[idx - 1].close);
    const actualDirection = directionFromPct(actualPct);
    const hit = actualDirection === row.direction;
    await applyReconcile(kind, date, row.code, {
      status: "reconciled",
      actualClose: bars[idx].close,
      actualPct,
      actualDirection,
      hit,
    });
    reconciled++;
    if (hit) hits++;
  }
  const summary = { date, kind, reconciled, voided, stillPending: pending.length - reconciled - voided, hits };
  predLog({ event: "reconcile_run", ...summary });
  return summary;
}

/**
 * 回放驗證:拿最近一個已完成交易日當目標日,用它之前的日 K 產生預測
 * (kind='backtest'),再立刻對帳。只跑一次(已有 backtest 列就跳過),
 * backtest 列不進正式命中率統計。
 */
export async function runBacktestOnce(): Promise<{ targetDate: string; predicted: number; reconciled: number; hits: number } | null> {
  const existing = await listReconciled("backtest");
  const anyPending = await (async () => {
    // 用 ^TWII 的最後完成交易日決定目標日
    const bars = await fetchDailyBars("^TWII").catch(() => [] as DailyBar[]);
    const today = taipeiNow().date;
    const completed = bars.filter((b) => b.date < today);
    return completed[completed.length - 1]?.date ?? null;
  })();
  if (!anyPending) return null;
  const targetDate = anyPending;
  const already = (await listPredictions("backtest", targetDate)).length > 0 || existing.some((r) => r.tradeDate === targetDate);
  if (already) return { targetDate, predicted: 0, reconciled: 0, hits: 0 };
  const pred = await runPredictions(targetDate, "backtest");
  const rec = await runReconcile(targetDate, "backtest");
  predLog({ event: "backtest_done", targetDate, predicted: pred.inserted, reconciled: rec.reconciled, hits: rec.hits });
  return { targetDate, predicted: pred.inserted, reconciled: rec.reconciled, hits: rec.hits };
}

// ── 排程(in-process,比照 mt5-alerts checker) ──────────────────────────

let schedulerStarted = false;
let ticking = false;
let lastPredictAttempt = 0;
let lastReconcileAttempt = 0;
let lastNotifyAttempt = 0;
const PREDICT_RETRY_MS = 30 * 60_000;
const RECONCILE_RETRY_MS = 15 * 60_000;
const NOTIFY_RETRY_MS = 15 * 60_000;

async function schedulerTick(): Promise<void> {
  const now = taipeiNow();
  if (now.weekday < 1 || now.weekday > 5) return; // 週末不跑(補班週六 v1 不支援)
  const nowMs = Date.now();

  if (now.hhmm >= PREDICT_AT && nowMs - lastPredictAttempt >= PREDICT_RETRY_MS) {
    const existing = await listPredictions("live", now.date);
    if (existing.length === 0) {
      lastPredictAttempt = nowMs;
      await runPredictions(now.date, "live");
    }
  }
  if (now.hhmm >= RECONCILE_AT && nowMs - lastReconcileAttempt >= RECONCILE_RETRY_MS) {
    const rows = await listPredictions("live", now.date);
    if (rows.some((r) => r.status === "pending")) {
      lastReconcileAttempt = nowMs;
      await runReconcile(now.date, "live");
    }
  }
  // 對帳結算後推一則結果給站主(冪等判斷在 notifyReconcileResultIfNeeded 內)。
  if (now.hhmm >= RECONCILE_AT && nowMs - lastNotifyAttempt >= NOTIFY_RETRY_MS) {
    lastNotifyAttempt = nowMs;
    await notifyReconcileResultIfNeeded(now.date);
  }
}

export function startStockPredictScheduler(): void {
  if (schedulerStarted) return;
  if (process.env.STOCK_PREDICT_ENABLED === "false") {
    predLog({ msg: "scheduler disabled by STOCK_PREDICT_ENABLED=false" });
    return;
  }
  schedulerStarted = true;
  // 回放驗證:開機後補跑一次(已有 backtest 就自動跳過),不擋主流程。
  runBacktestOnce().catch((err: unknown) => predLog({ event: "backtest_failed", err: String(err) }));
  const tick = (): void => {
    if (ticking) return;
    ticking = true;
    schedulerTick()
      .catch((err: unknown) => predLog({ event: "tick_failed", err: String(err) }))
      .finally(() => {
        ticking = false;
      });
  };
  setInterval(tick, 60_000).unref();
  tick();
}

/** 測試專用:清掉 in-memory 備援狀態(正式流程不要呼叫)。 */
export function resetStockPredictState(): void {
  memoryRows.clear();
  memoryNotified.clear();
}
