import { sql } from "drizzle-orm";

// ════════════════════════════════════════════════════════════════════════
// MT5 國際行情中繼 — 報價存本服務 → 網站 /markets
// ────────────────────────────────────────────────────────────────────────
// 資料源有兩個,共用本檔的 saveMt5Quotes 寫入路徑(同一 key 後寫者贏):
//   ①(現行主力)Yahoo Finance 免費公開報價:後端 poller 每 60 秒自抓
//     (services/mt5-yahoo.ts)。2026-12-28 使用者明說沒有交易帳戶、
//     XM 登入實測 Invalid account,橋接路線不通後裁決改用此源。
//   ②(保留)筆電 XM 終端 → Python 橋接 → POST /api/mt5-seed:比照
//     garbage-seed 的「種子中繼」模式,寫入驗密鑰(路由層 routes/mt5.ts
//     處理);日後若有帳戶,橋接即時 bid/ask 會直接覆蓋 Yahoo 價。
// 網站讀 GET /api/mt5-quotes。DB 先行:最新價存 mt5_quotes(一標的一列,
// 覆蓋寫入),每 5 分鐘順手存一筆 mt5_quote_snapshots 供網站畫迷你
// 走勢與算當日變化基準。
//
// 標的用「正規代號」當主鍵(GOLD/EURUSD/USDJPY/GBPUSD/SP500/NAS100/
// OIL/BTCUSD),券商實際 symbol 名(XM 的 US500Cash 之類)另存
// broker_symbol 欄供對照;正規代號由橋接端配對後送入,後端只收白名單。
//
// DB 機制比照 garbage-seed.ts / agent-bridge.ts:@workspace/db 在
// DATABASE_URL 未設定時會於載入期 throw,所以用動態 import 推遲爆炸
// 點;DB 不可用時退回 in-memory(重啟遺失,橋接 15 秒就會重送,可接受)。
// 懶建表(CREATE TABLE IF NOT EXISTS),不走 drizzle schema/migration。
// 時間一律 epoch ms(bigint),避免 broker 伺服器時區混淆;「當日」以
// 台北時間(UTC+8,無夏令時間)切日,dayOpen 取當日第一筆 snapshot。
// ════════════════════════════════════════════════════════════════════════

export const MT5_KEYS = ["GOLD", "EURUSD", "USDJPY", "GBPUSD", "SP500", "NAS100", "OIL", "BTCUSD"] as const;
export type Mt5Key = (typeof MT5_KEYS)[number];

export interface Mt5QuoteInput {
  key: string;
  symbol: string; // 券商實際 symbol 名
  bid: number;
  ask: number;
  time: number; // epoch ms(tick 時間,橋接已換算)
}

export interface Mt5Quote {
  key: string;
  symbol: string;
  bid: number;
  ask: number;
  mid: number;
  quoteTime: number;
  updatedAt: number;
  dayOpenMid: number | null;
  change: number | null;
  changePct: number | null;
  spark: Array<{ t: number; mid: number }>;
}

const SNAPSHOT_BUCKET_MS = 5 * 60_000; // snapshot 每 5 分鐘一筆
const SPARK_WINDOW_MS = 24 * 60 * 60_000; // 走勢線最多回看 24 小時
const STALE_MS = 90_000; // 最後一筆 seed 超過 90 秒 → 視為終端未連線

interface StoredQuote {
  key: string;
  symbol: string;
  bid: number;
  ask: number;
  quoteTime: number;
  updatedAt: number;
}
interface StoredSnapshot {
  key: string;
  bucket: number;
  mid: number;
  ts: number;
}

const memory = {
  quotes: new Map<string, StoredQuote>(),
  snapshots: [] as StoredSnapshot[],
};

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
async function ensureTables(db: Db): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS mt5_quotes (
          symbol text PRIMARY KEY,
          broker_symbol text NOT NULL,
          bid double precision NOT NULL,
          ask double precision NOT NULL,
          quote_time bigint NOT NULL,
          updated_at bigint NOT NULL
        )`,
      );
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS mt5_quote_snapshots (
          symbol text NOT NULL,
          bucket bigint NOT NULL,
          mid double precision NOT NULL,
          ts bigint NOT NULL,
          PRIMARY KEY (symbol, bucket)
        )`,
      );
    })().catch((err: unknown) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

function midOf(bid: number, ask: number): number {
  return (bid + ask) / 2;
}

/** 台北(UTC+8)當日 00:00 的 epoch ms。台灣無夏令時間,固定 +8 安全。 */
export function taipeiDayStartMs(now: number): number {
  const OFFSET = 8 * 60 * 60_000;
  return Math.floor((now + OFFSET) / 86_400_000) * 86_400_000 - OFFSET;
}

async function saveToDb(items: Mt5QuoteInput[], now: number): Promise<boolean> {
  const mod = await loadDbModule();
  if (!mod) return false;
  try {
    await ensureTables(mod.db);
    for (const it of items) {
      await mod.db.execute(
        sql`INSERT INTO mt5_quotes (symbol, broker_symbol, bid, ask, quote_time, updated_at)
            VALUES (${it.key}, ${it.symbol}, ${it.bid}, ${it.ask}, ${it.time}, ${now})
            ON CONFLICT (symbol) DO UPDATE SET
              broker_symbol = EXCLUDED.broker_symbol,
              bid = EXCLUDED.bid,
              ask = EXCLUDED.ask,
              quote_time = EXCLUDED.quote_time,
              updated_at = EXCLUDED.updated_at`,
      );
      const bucket = Math.floor(it.time / SNAPSHOT_BUCKET_MS);
      await mod.db.execute(
        sql`INSERT INTO mt5_quote_snapshots (symbol, bucket, mid, ts)
            VALUES (${it.key}, ${bucket}, ${midOf(it.bid, it.ask)}, ${it.time})
            ON CONFLICT (symbol, bucket) DO NOTHING`,
      );
    }
    return true;
  } catch (err) {
    console.warn(JSON.stringify({ scope: "mt5-quotes", msg: "save failed, memory only", err: String(err) }));
    return false;
  }
}

function saveToMemory(items: Mt5QuoteInput[], now: number): void {
  for (const it of items) {
    memory.quotes.set(it.key, {
      key: it.key,
      symbol: it.symbol,
      bid: it.bid,
      ask: it.ask,
      quoteTime: it.time,
      updatedAt: now,
    });
    const bucket = Math.floor(it.time / SNAPSHOT_BUCKET_MS);
    if (!memory.snapshots.some((s) => s.key === it.key && s.bucket === bucket)) {
      memory.snapshots.push({ key: it.key, bucket, mid: midOf(it.bid, it.ask), ts: it.time });
    }
  }
  // in-memory 只留走勢窗內的 snapshot,避免長跑膨脹。
  const cutoff = now - SPARK_WINDOW_MS;
  memory.snapshots = memory.snapshots.filter((s) => s.ts >= cutoff);
}

export async function saveMt5Quotes(items: Mt5QuoteInput[]): Promise<void> {
  const now = Date.now();
  saveToMemory(items, now);
  await saveToDb(items, now);
}

interface SnapshotRow {
  symbol: string;
  mid: number;
  ts: number;
}

async function readDbState(): Promise<{ quotes: StoredQuote[]; snapshots: SnapshotRow[] } | null> {
  const mod = await loadDbModule();
  if (!mod) return null;
  try {
    await ensureTables(mod.db);
    const q = await mod.db.execute(
      sql`SELECT symbol, broker_symbol, bid, ask, quote_time, updated_at FROM mt5_quotes`,
    );
    const s = await mod.db.execute(
      sql`SELECT symbol, mid, ts FROM mt5_quote_snapshots
          WHERE ts >= ${Date.now() - SPARK_WINDOW_MS}
          ORDER BY ts ASC`,
    );
    const qRows = (q as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [];
    const sRows = (s as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [];
    return {
      quotes: qRows.map((r) => ({
        key: String(r.symbol),
        symbol: String(r.broker_symbol),
        bid: Number(r.bid),
        ask: Number(r.ask),
        quoteTime: Number(r.quote_time),
        updatedAt: Number(r.updated_at),
      })),
      snapshots: sRows.map((r) => ({ symbol: String(r.symbol), mid: Number(r.mid), ts: Number(r.ts) })),
    };
  } catch (err) {
    console.warn(JSON.stringify({ scope: "mt5-quotes", msg: "read failed, memory fallback", err: String(err) }));
    return null;
  }
}

export interface Mt5QuotesResult {
  quotes: Mt5Quote[];
  updatedAt: number | null;
  stale: boolean;
}

export async function getMt5Quotes(): Promise<Mt5QuotesResult> {
  const dbState = await readDbState();
  const quotes: StoredQuote[] = dbState ? dbState.quotes : [...memory.quotes.values()];
  const snapshots: SnapshotRow[] = dbState
    ? dbState.snapshots
    : memory.snapshots.map((s) => ({ symbol: s.key, mid: s.mid, ts: s.ts }));

  const now = Date.now();
  const dayStart = taipeiDayStartMs(now);
  const byKey = new Map<string, SnapshotRow[]>();
  for (const s of snapshots) {
    const arr = byKey.get(s.symbol) ?? [];
    arr.push(s);
    byKey.set(s.symbol, arr);
  }

  const out: Mt5Quote[] = quotes
    .map((q) => {
      const snaps = (byKey.get(q.key) ?? []).slice().sort((a, b) => a.ts - b.ts);
      const todayFirst = snaps.find((s) => s.ts >= dayStart);
      const mid = midOf(q.bid, q.ask);
      const dayOpenMid = todayFirst ? todayFirst.mid : null;
      return {
        key: q.key,
        symbol: q.symbol,
        bid: q.bid,
        ask: q.ask,
        mid,
        quoteTime: q.quoteTime,
        updatedAt: q.updatedAt,
        dayOpenMid,
        change: dayOpenMid !== null ? mid - dayOpenMid : null,
        changePct: dayOpenMid !== null && dayOpenMid !== 0 ? ((mid - dayOpenMid) / dayOpenMid) * 100 : null,
        spark: snaps.map((s) => ({ t: s.ts, mid: s.mid })),
      };
    })
    .sort((a, b) => MT5_KEYS.indexOf(a.key as Mt5Key) - MT5_KEYS.indexOf(b.key as Mt5Key));

  const updatedAt = out.length ? Math.max(...out.map((q) => q.updatedAt)) : null;
  return { quotes: out, updatedAt, stale: updatedAt === null || now - updatedAt > STALE_MS };
}
