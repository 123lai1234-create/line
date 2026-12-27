import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { textMessage, type LineMessage } from "./flex";
import { findMarketSymbol, MARKET_DEFS } from "./markets";
import { getMt5Quotes, type Mt5Key, type Mt5Quote } from "./mt5-quotes";

// ════════════════════════════════════════════════════════════════════════
// MT5 作品第 3 件 — LINE 價格提醒(僅版主本人)
// ────────────────────────────────────────────────────────────────────────
// 版主在 LINE 設定「黃金破 3700 提醒我」這類到價提醒,後端檢查器
// 每 60 秒讀 getMt5Quotes() 的最新價比對,到價就 push 一次給版主
// 並把該提醒停用(只推一次、不洗版)。價格資料就是第 1 件的
// Yahoo poller 寫進 mt5_quotes 的那份,本功能不自己抓價。
//
// 權限:僅版主可用,owner 判斷沿用 calendar.ts 的 isCalendarOwner
// (userId === env OWNER_LINE_USER_ID,沒設定一律 false),router
// 在進本功能前先擋;非版主觸發回禮貌說明(比照 agent-bridge 口吻)。
// 非版主就算設不了,提醒列的 user_id 仍照存,檢查器對所有作用中
// 提醒一視同仁(實務上只有版主建得出來)。
//
// 儲存:新表 mt5_price_alerts,機制比照 mt5-quotes.ts / agent-
// bridge.ts —— @workspace/db 在 DATABASE_URL 未設定時載入期會
// throw,所以動態 import 推遲爆炸點;懶建表(CREATE TABLE IF NOT
// EXISTS)不走 drizzle migration;DB 不可用退回 in-memory
// (重啟遺失,可接受)。時間一律 epoch ms(bigint),與 mt5_quotes
// 一致。
//
// 觸發語意:above = mid >= 門檻;below = mid <= 門檻。檢查器先把
// 提醒標記停用(寫 triggered_at)再 push —— push 失敗只 log 一行,
// 已標記的不會下輪重推(寧可漏推一次,不要洗版)。報價 stale
// (後端休眠剛醒、>90 秒沒新資料)時整輪不比對,避免拿舊價誤觸。
//
// log 規矩:services 層不 import pino,用 console.warn 打一行 JSON。
// ════════════════════════════════════════════════════════════════════════

export type AlertDirection = "above" | "below";

export interface PriceAlert {
  id: string;
  userId: string;
  key: Mt5Key;
  direction: AlertDirection;
  threshold: number;
  active: boolean;
  createdAt: number;
  triggeredAt: number | null;
}

function alertsLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "mt5-alerts", ...fields }));
}

// ── 意圖解析(純函式) ────────────────────────────────────────────

export const ALERT_INTENT_MAX_LENGTH = 40;

export type AlertIntent =
  | { kind: "set"; key: Mt5Key; threshold: number; direction?: AlertDirection }
  | { kind: "list" }
  | { kind: "cancelIndex"; index: number }
  | { kind: "cancelSymbol"; key: Mt5Key };

const SET_KEYWORD_RE = /提醒|通知|告知|叫我/;
// 方向詞:先判 below(「跌破」含「破」,順序反了會誤判成 above)。
const BELOW_RE = /跌|以下|低於|下探/;
const ABOVE_RE = /漲|破|以上|高於|超過|升|衝/;

function normalize(raw: string): string {
  return (raw ?? "")
    .replace(/臺/g, "台")
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, ".")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 從訊息抽門檻數字:先把命中的標的別名從字串挖掉再找第一個數字,
 * 不然「標普500」的 500、「NAS100」的 100 會被誤當門檻。
 * 別名在原文的大小寫可能與定版不同(EURUSD vs eurusd),用
 * case-insensitive 移除。
 */
function extractThreshold(text: string, alias: string): number | null {
  const rest = text.replace(new RegExp(escapeRegExp(alias), "i"), " ");
  const m = /(\d[\d,]*(?:\.\d+)?)/.exec(rest);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const CANCEL_INDEX_RES = [
  /(?:取消|刪除|刪掉)提醒\s*(?:第\s*)?(\d+)\s*條?/,
  /(?:取消|刪除|刪掉)第\s*(\d+)\s*條提醒/,
  /提醒\s*(?:取消|刪除)\s*(?:第\s*)?(\d+)\s*條?/,
];

/**
 * 解析價格提醒意圖。認得的句型:
 *   設定:「黃金破 3700 提醒我」「BTC 跌破 45000 提醒」
 *        「EURUSD 到 1.08 通知」(無方向詞 → handler 依現價推斷)
 *        —— 必須同時有標的(沿用 markets 別名表)、門檻數字、
 *        提醒/通知等字眼,缺一不成立,避免搶走一般行情查詢。
 *   清單:「提醒清單」「我的提醒」「價格提醒」
 *   取消:「取消提醒 2」「取消第 2 條提醒」→ 編號(清單順序,1 起)
 *        「取消黃金提醒」→ 該標的全部
 * 不是提醒指令回 null。
 */
export function parseAlertIntent(raw: string): AlertIntent | null {
  const t = normalize(raw);
  if (!t || t.length > ALERT_INTENT_MAX_LENGTH) return null;

  for (const re of CANCEL_INDEX_RES) {
    const m = re.exec(t);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1) return { kind: "cancelIndex", index: n };
    }
  }

  const hit = findMarketSymbol(t);

  if (hit && /取消|刪除|刪掉/.test(t) && /提醒/.test(t)) {
    return { kind: "cancelSymbol", key: hit.def.key };
  }

  if (/提醒清單|我的提醒/.test(t) || t === "價格提醒") {
    return { kind: "list" };
  }

  if (hit && SET_KEYWORD_RE.test(t)) {
    const threshold = extractThreshold(t, hit.alias);
    if (threshold !== null) {
      let direction: AlertDirection | undefined;
      if (BELOW_RE.test(t)) direction = "below";
      else if (ABOVE_RE.test(t)) direction = "above";
      return {
        kind: "set",
        key: hit.def.key,
        threshold,
        ...(direction ? { direction } : {}),
      };
    }
  }
  return null;
}

/**
 * 訊息裡有沒有價格提醒的關鍵字(有 → 就算句型不完整也要回說明,
 * 不要落到行情查詢或本地腦)。條件:提醒管理詞(提醒清單/取消
 * 提醒/我的提醒),或標的 + 提醒/通知字眼同時出現。
 */
export function hasAlertKeyword(raw: string): boolean {
  const t = normalize(raw);
  if (!t || t.length > ALERT_INTENT_MAX_LENGTH) return false;
  if (parseAlertIntent(t)) return true;
  if (/提醒清單|取消提醒|刪除提醒|我的提醒|價格提醒/.test(t)) return true;
  const hit = findMarketSymbol(t);
  return Boolean(hit && SET_KEYWORD_RE.test(t));
}

export const MT5_ALERTS_GUIDE_TEXT =
  "價格提醒這樣用:\n" +
  "・黃金破 3700 提醒我\n" +
  "・BTC 跌破 45000 提醒\n" +
  "・EURUSD 到 1.08 通知(沒寫方向,我會依現價判斷等漲到還是等跌到)\n" +
  "・提醒清單(看作用中的提醒)\n" +
  "・取消提醒 1 / 取消黃金提醒\n" +
  "(到價只推播一次,推完自動停用)";

/** 無方向詞時依現價推斷:現價在門檻下 → 等它漲上去(above);反之等跌下來(below)。 */
export function inferDirection(currentMid: number, threshold: number): AlertDirection {
  return currentMid < threshold ? "above" : "below";
}

// ── 觸發判定(純函式) ────────────────────────────────────────────

export function isAlertTriggered(alert: Pick<PriceAlert, "direction" | "threshold">, mid: number): boolean {
  return alert.direction === "above" ? mid >= alert.threshold : mid <= alert.threshold;
}

export function findTriggeredAlerts(
  alerts: PriceAlert[],
  midByKey: ReadonlyMap<string, number>,
): PriceAlert[] {
  return alerts.filter((a) => {
    const mid = midByKey.get(a.key);
    return mid !== undefined && Number.isFinite(mid) && isAlertTriggered(a, mid);
  });
}

// ── 格式化(比照 markets.ts 的價格精度慣例) ─────────────────────

function nameOf(key: string): string {
  return MARKET_DEFS.find((d) => d.key === key)?.name ?? key;
}

function fmtPrice(key: string, v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  if (key === "EURUSD" || key === "GBPUSD") return v.toFixed(5);
  if (key === "USDJPY") return v.toFixed(3);
  if (key === "BTCUSD") return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function directionLabel(direction: AlertDirection): string {
  return direction === "above" ? "漲破" : "跌破";
}

/** 到價推播本文(純函式,測試可直接驗)。 */
export function formatAlertTriggerText(alert: PriceAlert, mid: number, quoteTime: number): string {
  return [
    "🔔 價格提醒到價了",
    `${nameOf(alert.key)}(${alert.key})已${directionLabel(alert.direction)} ${fmtPrice(alert.key, alert.threshold)}`,
    `現價 ${fmtPrice(alert.key, mid)} · 報價時間 ${fmtTime(quoteTime)}`,
    "(這條提醒只推一次,已自動停用)",
  ].join("\n");
}

// ── 儲存層(DB 優先,不可用退回 in-memory;比照 mt5-quotes.ts) ──

type DbModule = typeof import("@workspace/db");
type Db = DbModule["db"];

let dbModulePromise: Promise<DbModule | null> | null = null;
function loadDbModule(): Promise<DbModule | null> {
  if (!dbModulePromise) {
    dbModulePromise = import("@workspace/db").catch(() => null);
  }
  return dbModulePromise;
}

let ensurePromise: Promise<void> | null = null;
async function ensureTable(db: Db): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS mt5_price_alerts (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          symbol text NOT NULL,
          direction text NOT NULL,
          threshold double precision NOT NULL,
          active boolean NOT NULL DEFAULT true,
          created_at bigint NOT NULL,
          triggered_at bigint
        )`,
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS mt5_price_alerts_user_active_idx
            ON mt5_price_alerts (user_id, active, created_at)`,
      );
    })().catch((err: unknown) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

/**
 * 跑一段 DB 操作:DB 不可用 → 回 undefined(呼叫端退回 in-memory);
 * undefined 是哨兵值,與「查到了、結果是空/false」嚴格區分。
 */
async function withDb<T>(op: string, fn: (db: Db) => Promise<T>): Promise<T | undefined> {
  const mod = await loadDbModule();
  if (!mod) return undefined;
  try {
    await ensureTable(mod.db);
    return await fn(mod.db);
  } catch (err) {
    alertsLog({ event: "db_fallback", op, err: String(err) });
    return undefined;
  }
}

interface AlertRow {
  id: string;
  user_id: string;
  symbol: string;
  direction: string;
  threshold: number;
  active: boolean;
  created_at: number | string;
  triggered_at: number | string | null;
}

function rowToAlert(r: AlertRow): PriceAlert {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    key: String(r.symbol) as Mt5Key,
    direction: r.direction === "below" ? "below" : "above",
    threshold: Number(r.threshold),
    active: Boolean(r.active),
    createdAt: Number(r.created_at),
    triggeredAt: r.triggered_at === null || r.triggered_at === undefined ? null : Number(r.triggered_at),
  };
}

const memoryAlerts = new Map<string, PriceAlert>();

function sortAlerts(alerts: PriceAlert[]): PriceAlert[] {
  return alerts.slice().sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

export async function createPriceAlert(
  userId: string,
  key: Mt5Key,
  direction: AlertDirection,
  threshold: number,
): Promise<PriceAlert> {
  const alert: PriceAlert = {
    id: randomUUID(),
    userId,
    key,
    direction,
    threshold,
    active: true,
    createdAt: Date.now(),
    triggeredAt: null,
  };
  const fromDb = await withDb("create", async (db) => {
    await db.execute(
      sql`INSERT INTO mt5_price_alerts (id, user_id, symbol, direction, threshold, active, created_at, triggered_at)
          VALUES (${alert.id}, ${alert.userId}, ${alert.key}, ${alert.direction}, ${alert.threshold}, true, ${alert.createdAt}, NULL)`,
    );
    return true;
  });
  if (fromDb === undefined) memoryAlerts.set(alert.id, alert);
  return alert;
}

/** 作用中提醒;不帶 userId = 全部使用者(檢查器用)。順序 = 建立先後(清單編號依此)。 */
export async function listActiveAlerts(userId?: string): Promise<PriceAlert[]> {
  const fromDb = await withDb("list_active", async (db) => {
    const res = userId
      ? await db.execute(
          sql`SELECT id, user_id, symbol, direction, threshold, active, created_at, triggered_at
              FROM mt5_price_alerts WHERE active = true AND user_id = ${userId}
              ORDER BY created_at ASC, id ASC`,
        )
      : await db.execute(
          sql`SELECT id, user_id, symbol, direction, threshold, active, created_at, triggered_at
              FROM mt5_price_alerts WHERE active = true
              ORDER BY created_at ASC, id ASC`,
        );
    const rows = (res as unknown as { rows?: AlertRow[] }).rows ?? [];
    return rows.map(rowToAlert);
  });
  if (fromDb !== undefined) return fromDb;
  return sortAlerts(
    [...memoryAlerts.values()].filter((a) => a.active && (userId === undefined || a.userId === userId)),
  );
}

/**
 * 把一條提醒停用。triggeredAt 有值 = 到價觸發;null = 使用者取消。
 * 只有「仍是 active」才更新得到,回 true 表示這次真的由我停用
 * (檢查器靠這個防多 instance 重複推播)。
 */
export async function deactivateAlert(id: string, triggeredAt: number | null): Promise<boolean> {
  const fromDb = await withDb("deactivate", async (db) => {
    const res = await db.execute(
      sql`UPDATE mt5_price_alerts SET active = false, triggered_at = ${triggeredAt}
          WHERE id = ${id} AND active = true RETURNING id`,
    );
    const rows = (res as unknown as { rows?: unknown[] }).rows ?? [];
    return rows.length > 0;
  });
  if (fromDb !== undefined) return fromDb;
  const a = memoryAlerts.get(id);
  if (!a || !a.active) return false;
  a.active = false;
  a.triggeredAt = triggeredAt;
  return true;
}

/** 取消清單編號(index 為 1 起、依建立順序);編號不存在回 null。 */
export async function cancelAlertAtIndex(userId: string, index: number): Promise<PriceAlert | null> {
  const active = await listActiveAlerts(userId);
  const target = active[index - 1];
  if (!target) return null;
  const ok = await deactivateAlert(target.id, null);
  return ok ? target : null;
}

/** 取消某標的的全部作用中提醒,回取消條數。 */
export async function cancelAlertsForSymbol(userId: string, key: Mt5Key): Promise<number> {
  const active = await listActiveAlerts(userId);
  let count = 0;
  for (const a of active) {
    if (a.key !== key) continue;
    if (await deactivateAlert(a.id, null)) count++;
  }
  return count;
}

// ── LINE 回覆(router 呼叫;進來前 router 已驗版主) ─────────────

export async function mt5AlertsReply(intent: AlertIntent, userId: string): Promise<LineMessage[]> {
  if (intent.kind === "set") {
    const result = await getMt5Quotes();
    const quote = result.quotes.find((q) => q.key === intent.key);
    let direction = intent.direction;
    if (!direction) {
      if (!quote) {
        return [
          textMessage(
            `${nameOf(intent.key)}的報價還在準備中,沒辦法判斷要等漲到還是等跌到 🙏 等一下再設定一次,或直接講「${nameOf(intent.key)}漲破/跌破 X 提醒我」。`,
          ),
        ];
      }
      direction = inferDirection(quote.mid, intent.threshold);
    }
    const alert = await createPriceAlert(userId, intent.key, direction, intent.threshold);
    const lines = [
      "✅ 價格提醒已設定",
      `${nameOf(alert.key)}(${alert.key})${directionLabel(alert.direction)} ${fmtPrice(alert.key, alert.threshold)} 時通知你`,
    ];
    if (quote) lines.push(`目前現價 ${fmtPrice(alert.key, quote.mid)}`);
    lines.push("傳「提醒清單」看全部,「取消提醒 1」刪除");
    return [textMessage(lines.join("\n"))];
  }

  if (intent.kind === "list") {
    const active = await listActiveAlerts(userId);
    if (active.length === 0) {
      return [textMessage("目前沒有作用中的價格提醒。\n" + MT5_ALERTS_GUIDE_TEXT)];
    }
    const result = await getMt5Quotes();
    const midByKey = new Map(result.quotes.map((q) => [q.key, q.mid] as const));
    const lines = [`🔔 你的價格提醒(作用中 ${active.length} 條)`];
    active.forEach((a, i) => {
      const mid = midByKey.get(a.key);
      const now = mid !== undefined ? `(現價 ${fmtPrice(a.key, mid)})` : "";
      lines.push(
        `${i + 1}. ${nameOf(a.key)} ${directionLabel(a.direction)} ${fmtPrice(a.key, a.threshold)}${now}`,
      );
    });
    lines.push("刪除:傳「取消提醒 1」,或「取消黃金提醒」刪整個標的");
    return [textMessage(lines.join("\n"))];
  }

  if (intent.kind === "cancelIndex") {
    const cancelled = await cancelAlertAtIndex(userId, intent.index);
    if (!cancelled) {
      return [textMessage(`沒有第 ${intent.index} 條作用中的提醒,先傳「提醒清單」看編號。`)];
    }
    return [
      textMessage(
        `已取消第 ${intent.index} 條提醒:${nameOf(cancelled.key)} ${directionLabel(cancelled.direction)} ${fmtPrice(cancelled.key, cancelled.threshold)} ✅`,
      ),
    ];
  }

  // cancelSymbol
  const count = await cancelAlertsForSymbol(userId, intent.key);
  if (count === 0) {
    return [textMessage(`${nameOf(intent.key)}目前沒有作用中的提醒。`)];
  }
  return [textMessage(`已取消${nameOf(intent.key)}的 ${count} 條提醒 ✅`)];
}

// ── 到價檢查器 ──────────────────────────────────────────────────

export type AlertPushFn = (userId: string, text: string) => Promise<boolean>;

async function defaultPush(userId: string, text: string): Promise<boolean> {
  // service 層推播比照 cwa.ts watcher:動態 import lib/line,不在載入期相依。
  const { pushMessages } = await import("../line");
  return pushMessages(userId, [{ type: "text", text }]);
}

export interface Mt5AlertCheckResult {
  checked: number;
  triggered: number;
  skippedStale: boolean;
}

/**
 * 跑一輪到價檢查:讀作用中提醒 + 最新報價比對。觸發的先標記
 * 停用再 push(只推一次);push 失敗只 log。報價 stale 時整輪
 * 跳過。push 可注入(測試用)。
 */
export async function checkMt5AlertsOnce(push: AlertPushFn = defaultPush): Promise<Mt5AlertCheckResult> {
  const alerts = await listActiveAlerts();
  if (alerts.length === 0) return { checked: 0, triggered: 0, skippedStale: false };
  const result = await getMt5Quotes();
  if (result.stale || result.quotes.length === 0) {
    return { checked: alerts.length, triggered: 0, skippedStale: true };
  }
  const midByKey = new Map<string, number>(result.quotes.map((q: Mt5Quote) => [q.key, q.mid]));
  const hits = findTriggeredAlerts(alerts, midByKey);
  let triggered = 0;
  for (const alert of hits) {
    const now = Date.now();
    const claimed = await deactivateAlert(alert.id, now);
    if (!claimed) continue; // 已被取消或別的 instance 處理過
    triggered++;
    const quote = result.quotes.find((q) => q.key === alert.key);
    const text = formatAlertTriggerText(alert, quote?.mid ?? alert.threshold, quote?.quoteTime ?? now);
    try {
      const ok = await push(alert.userId, text);
      if (!ok) alertsLog({ event: "push_failed", alertId: alert.id, userId: alert.userId });
    } catch (err) {
      alertsLog({ event: "push_error", alertId: alert.id, err: String(err) });
    }
  }
  return { checked: alerts.length, triggered, skippedStale: false };
}

let checking = false;
let checkerStarted = false;

/** 伺服器啟動時掛載:index.ts 呼叫一次。每 60 秒一輪、防重入。 */
export function startMt5AlertChecker(): void {
  if (checkerStarted) return;
  if (process.env.MT5_ALERTS_ENABLED === "false") {
    alertsLog({ msg: "checker disabled by MT5_ALERTS_ENABLED=false" });
    return;
  }
  checkerStarted = true;
  const tick = (): void => {
    if (checking) return;
    checking = true;
    checkMt5AlertsOnce()
      .catch((err: unknown) => {
        alertsLog({ msg: "check failed", err: String(err) });
      })
      .finally(() => {
        checking = false;
      });
  };
  setInterval(tick, 60_000).unref();
  tick();
}

/** 測試專用:清掉 in-memory 備援狀態(正式流程不要呼叫)。 */
export function resetMt5AlertsState(): void {
  memoryAlerts.clear();
}
