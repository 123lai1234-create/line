import { fetchWithTimeout } from "./flex";
import { MT5_KEYS, saveMt5Quotes, type Mt5Key, type Mt5QuoteInput } from "./mt5-quotes";

// ════════════════════════════════════════════════════════════════════════
// MT5 行情第二資料源 — Yahoo Finance 免費公開報價(後端自抓)
// ────────────────────────────────────────────────────────────────────────
// 原設計靠筆電 XM 終端 + Python 橋接 POST /api/mt5-seed 餵價,但使用者
// 沒有交易帳戶(2026-12-28 本人明說,亦不辦信用卡),XM 登入實測
// Invalid account,橋接路線走不通。使用者裁決改源:後端自己每 60 秒
// 向 Yahoo Finance v8 chart API 抓 8 標的的公開報價,走與 seed 完全
// 相同的 saveMt5Quotes 寫入路徑(upsert mt5_quotes + 5 分鐘 bucket
// snapshot),/api/mt5-quotes 與網站 /markets 頁不用改。
//
// Yahoo 沒有券商 bid/ask,bid=ask=regularMarketPrice(公開市場價,
// 與券商 tick 價會有小差異,做行情展示/提醒/回測基準夠用);
// 時間取 meta.regularMarketTime(市場最後成交時刻,週末/休市會停在
// 收盤時間,屬真實報價時間;updatedAt 由 saveMt5Quotes 記伺服器
// 收到的時間,stale 判定不受休市影響)。
//
// seed 端點與筆電橋接保留不動:日後若有帳戶,橋接的即時 bid/ask
// 會直接覆蓋同一張表(同一 key 後寫者贏),兩源不衝突。
//
// 失敗策略:單一標的失敗只跳過該標的,不影響其他標的;每輪最多
// console.warn 一行彙總(services 層不 import pino 的 repo 規矩)。
// 停用開關:env MT5_YAHOO_ENABLED=false。
// ════════════════════════════════════════════════════════════════════════

export const YAHOO_SYMBOL_BY_KEY: Record<Mt5Key, string> = {
  GOLD: "GC=F",
  EURUSD: "EURUSD=X",
  USDJPY: "JPY=X",
  GBPUSD: "GBPUSD=X",
  SP500: "^GSPC",
  NAS100: "^NDX",
  OIL: "CL=F",
  BTCUSD: "BTC-USD",
};

const YAHOO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 10_000;
export const MT5_YAHOO_POLL_MS = 60_000;

function asPositiveNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/** Yahoo 時間是 epoch 秒;轉成 ms 並做合理性檢查(> 2001-09 的 ms 值)。 */
function asEpochMs(v: unknown): number | null {
  const n = asPositiveNumber(v);
  if (n === null) return null;
  const ms = n < 1e11 ? n * 1000 : n;
  return ms > 1_000_000_000_000 ? ms : null;
}

/**
 * 解析 Yahoo v8 chart 回應 → Mt5QuoteInput(純函式,不打網路)。
 * 價格優先 meta.regularMarketPrice;缺失時退回 1m 序列最後一筆
 * 非 null close(時間取對應 timestamp)。解析不出來回 null。
 */
export function parseYahooChart(key: string, payload: unknown): Mt5QuoteInput | null {
  if (typeof payload !== "object" || payload === null) return null;
  const chart = (payload as Record<string, unknown>).chart as Record<string, unknown> | undefined;
  if (!chart || chart.error) return null;
  const result = Array.isArray(chart.result) ? chart.result[0] : undefined;
  if (typeof result !== "object" || result === null) return null;
  const r = result as Record<string, unknown>;
  const meta = (typeof r.meta === "object" && r.meta !== null ? r.meta : {}) as Record<string, unknown>;

  let price = asPositiveNumber(meta.regularMarketPrice);
  let timeMs = asEpochMs(meta.regularMarketTime);

  if (price === null || timeMs === null) {
    const timestamps = Array.isArray(r.timestamp) ? r.timestamp : [];
    const indicators = r.indicators as Record<string, unknown> | undefined;
    const quoteArr = indicators && Array.isArray(indicators.quote) ? indicators.quote : [];
    const firstQuote = (typeof quoteArr[0] === "object" && quoteArr[0] !== null ? quoteArr[0] : {}) as Record<
      string,
      unknown
    >;
    const closes = Array.isArray(firstQuote.close) ? firstQuote.close : [];
    for (let i = closes.length - 1; i >= 0; i--) {
      const c = asPositiveNumber(closes[i]);
      if (c === null) continue;
      if (price === null) price = c;
      if (timeMs === null) timeMs = asEpochMs(timestamps[i]);
      break;
    }
  }

  if (price === null || timeMs === null) return null;
  const yahooSymbol = YAHOO_SYMBOL_BY_KEY[key as Mt5Key] ?? key;
  return { key, symbol: yahooSymbol, bid: price, ask: price, time: timeMs };
}

async function fetchYahooQuote(key: Mt5Key): Promise<Mt5QuoteInput | null> {
  const sym = YAHOO_SYMBOL_BY_KEY[key];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1m`;
  const res = await fetchWithTimeout(
    url,
    { headers: { "user-agent": YAHOO_UA, accept: "application/json" } },
    FETCH_TIMEOUT_MS,
  );
  if (!res.ok) return null;
  const json: unknown = await res.json();
  return parseYahooChart(key, json);
}

export interface Mt5YahooPollResult {
  saved: number;
  failed: string[];
}

/** 抓一輪 8 標的並寫入(與 seed 相同的 saveMt5Quotes 路徑)。 */
export async function pollMt5YahooOnce(): Promise<Mt5YahooPollResult> {
  const settled = await Promise.allSettled(MT5_KEYS.map((k) => fetchYahooQuote(k)));
  const items: Mt5QuoteInput[] = [];
  const failed: string[] = [];
  settled.forEach((s, i) => {
    const key = MT5_KEYS[i] as Mt5Key;
    if (s.status === "fulfilled" && s.value) items.push(s.value);
    else failed.push(key);
  });
  if (items.length > 0) await saveMt5Quotes(items);
  if (failed.length > 0) {
    console.warn(
      JSON.stringify({ scope: "mt5-yahoo", msg: "poll partial failure", failed, saved: items.length }),
    );
  }
  return { saved: items.length, failed };
}

let polling = false;
let pollerStarted = false;
const TICK_TIMEOUT_MS = 120_000; // 看門狗:單輪上限 120 秒(正常一輪僅數秒)

/** 伺服器啟動時掛載:index.ts 呼叫一次。每 60 秒一輪、防重入。 */
export function startMt5YahooPoller(): void {
  if (pollerStarted) return;
  if (process.env.MT5_YAHOO_ENABLED === "false") {
    console.warn(JSON.stringify({ scope: "mt5-yahoo", msg: "poller disabled by MT5_YAHOO_ENABLED=false" }));
    return;
  }
  pollerStarted = true;
  const tick = (): void => {
    if (polling) return; // 上一輪還沒跑完就跳過這一輪
    polling = true;
    // 看門狗:單輪若卡住(例如 DB 連線 hang 住、promise 永不 settle),
    // 原設計 polling 永遠回不了 false,之後每輪都默默跳過、報價整段
    // 凍結且無任何錯誤紀錄(2026-12-28 實證凍結逾 14 小時)。超過
    // TICK_TIMEOUT_MS 強制讓本輪以失敗收場、重置旗標,下一輪照常跑;
    // 被超時的 underlying poll 若稍後完成仍會照常 save(新價覆蓋,無害)。
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watchdog = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`poll tick exceeded ${TICK_TIMEOUT_MS}ms, watchdog reset`)),
        TICK_TIMEOUT_MS,
      );
      timer.unref();
    });
    Promise.race([pollMt5YahooOnce(), watchdog])
      .catch((err: unknown) => {
        console.warn(JSON.stringify({ scope: "mt5-yahoo", msg: "poll failed", err: String(err) }));
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
        polling = false;
      });
  };
  setInterval(tick, MT5_YAHOO_POLL_MS).unref();
  tick();
}
