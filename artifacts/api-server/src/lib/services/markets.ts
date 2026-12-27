import { textMessage, quickReply, subtleLink, type LineMessage, type QuickItem } from "./flex";
import { containsAlias } from "./fx";
import { getMt5Quotes, type Mt5Key, type Mt5Quote, type Mt5QuotesResult } from "./mt5-quotes";

// ════════════════════════════════════════════════════════════════════════
// 國際行情查詢 — 黃金/原油/主要匯率對/美股指數/BTC 的公開報價。
// 資料讀 mt5_quotes(services/mt5-quotes.ts):後端 Yahoo poller 每 60 秒
// 寫入(mt5-yahoo.ts),本功能不自己打 Yahoo、不碰 DB 細節,只呼叫
// getMt5Quotes()。這是公開市場資料、不含個資,所有 LINE 使用者可用
// (不做版主限定)。網站版在 /markets,LINE 版是同一份資料的卡片版。
//
// 路由邊界(與既有功能的分工):
// - 匯率(fx):EURUSD/USD/JPY 這類完整代號,fx 的幣別別名有卡單字
//   邊界(containsAlias),認不得、不會互搶;「美金多少台幣」這類
//   台幣換算仍歸 fx,本功能不認單一幣別名。
// - 股票(stock):訊息帶「股票/股價/大盤/加權/走勢/台股」字眼一律
//   放行,仍歸股票;裸詞「報價」在沒有這些字眼時歸本功能的總覽
//   (2026-12-28 第 2 件作品的設計決定,報告有註明)。
// - 加密貨幣(crypto):「比特幣」單獨出現、或「BTC」裸代號,仍歸
//   crypto 的 CoinGecko 台幣價;帶價格問法(比特幣價格/多少/行情)
//   才走這裡的 BTCUSD 美元價。
// - 長文不觸發:比照 stock 閘門,超過 30 字一律不認(避免貼文裡的
//   關鍵字誤觸)。
//
// 時間誠實原則:卡片顯示的是報價本身的時間(quoteTime,休市會停在
// 收盤時刻)與後端最後更新時間;getMt5Quotes 判 stale(後端休眠
// 剛醒、超過 90 秒沒新資料)時,卡上照實標出停在哪個時間,
// 不假裝即時。
// ════════════════════════════════════════════════════════════════════════

export const MARKETS_INTENT_MAX_LENGTH = 30;

const MARKETS_URL = "https://donttalk.pages.dev/markets";

interface MarketDef {
  key: Mt5Key;
  name: string;
  aliases: string[];
}

export const MARKET_DEFS: MarketDef[] = [
  { key: "GOLD", name: "黃金", aliases: ["黃金", "金價", "XAUUSD", "GOLD"] },
  { key: "EURUSD", name: "歐元/美元", aliases: ["EURUSD"] },
  { key: "USDJPY", name: "美元/日圓", aliases: ["USDJPY"] },
  { key: "GBPUSD", name: "英鎊/美元", aliases: ["GBPUSD"] },
  { key: "SP500", name: "標普500", aliases: ["標普500", "標普", "S&P500", "SP500", "SPX"] },
  { key: "NAS100", name: "那斯達克", aliases: ["那斯達克", "納斯達克", "NAS100", "NDX"] },
  { key: "OIL", name: "原油", aliases: ["西德州原油", "原油", "油價", "WTI"] },
  { key: "BTCUSD", name: "比特幣", aliases: ["比特幣", "BTCUSD", "BTC"] },
];

// 這些代號本身就是完整查詢(貨幣對/指數全名),單獨出現即成立,
// 不需要再帶價格問法 —— 比照 stock 對獨立代號的處理。
const STANDALONE_CODES = new Set(["EURUSD", "USDJPY", "GBPUSD", "XAUUSD", "BTCUSD", "NAS100", "SP500"]);

// 出現這些字眼 = 股票功能的地盤,本功能整則放行。
const STOCK_TERRITORY_RE = /股票|股價|大盤|加權|走勢|台股/;

// 價格問法:有這些字眼才把「標的名」當查詢(單獨聊到黃金/原油不搶)。
const PRICE_ASK_RE = /價|多少|行情|報價|現在|目前/;

const isLatinAlias = (a: string) => /^[A-Za-z0-9&=+]+$/.test(a) && /[A-Za-z]/.test(a);

function aliasMatches(text: string, alias: string): boolean {
  // 英文字母代號比照 fx 的 containsAlias 卡單字邊界,避免在
  // Audio、BTCUSD 之類的長字串裡誤抓子字串(USD 不會命中 USDJPY)。
  if (isLatinAlias(alias)) return containsAlias(text, alias);
  return text.includes(alias);
}

interface SymbolHit {
  def: MarketDef;
  alias: string;
}

/** 找訊息裡命中的標的:所有別名攤平、長別名優先(避免短詞搶先)。
 *  匯出供價格提醒(mt5-alerts.ts)共用同一份別名表,避免兩邊各維護。 */
export function findMarketSymbol(text: string): SymbolHit | undefined {
  const flat = MARKET_DEFS.flatMap((def) => def.aliases.map((alias) => ({ def, alias })));
  flat.sort((a, b) => b.alias.length - a.alias.length);
  return flat.find((x) => aliasMatches(text, x.alias));
}

export type MarketsIntent = { kind: "overview" } | { kind: "single"; key: Mt5Key };

/**
 * 解析國際行情意圖。認得的句型:
 *   「行情」「報價」「國際行情」→ 總覽(無標的、且不帶股票字眼)
 *   「金價」「黃金價格」「黃金多少」→ 黃金單卡
 *   「油價」「原油行情」→ 原油;「標普多少」「那斯達克價格」→ 指數
 *   「EURUSD 價格」「USDJPY」→ 貨幣對(完整代號單獨出現也成立)
 *   「比特幣價格」「比特幣多少」→ BTCUSD(裸「比特幣」歸 crypto)
 * 不是行情查詢回 null;有行情關鍵字但句型不完整時 router 會改回
 * MARKETS_GUIDE_TEXT 說明(見 hasMarketsKeyword)。
 */
export function parseMarketsIntent(raw: string): MarketsIntent | null {
  const t = (raw ?? "").replace(/臺/g, "台").trim();
  if (!t || t.length > MARKETS_INTENT_MAX_LENGTH) return null;

  const hit = findMarketSymbol(t);
  if (hit) {
    if (STANDALONE_CODES.has(hit.alias.toUpperCase())) return { kind: "single", key: hit.def.key };
    if (PRICE_ASK_RE.test(t)) return { kind: "single", key: hit.def.key };
    return null; // 只聊到標的名、沒有價格問法 → 不搶
  }

  // 無標的:裸詞「行情/報價」→ 總覽;帶股票字眼的放行給股票選單。
  if (/行情|報價/.test(t) && !STOCK_TERRITORY_RE.test(t) && t.length <= 12) {
    return { kind: "overview" };
  }
  return null;
}

/**
 * 訊息裡有沒有國際行情的關鍵字(有 → 就算句型不完整也要回說明)。
 * 與 parseMarketsIntent 的差別:標的名有出現就算(不限價格問法),
 * 但兩個例外要讓路 —— 帶股票字眼的整則不算(歸股票);只命中
 * BTCUSD 標的且沒有行情/報價字眼時不算(裸「比特幣」歸 crypto)。
 */
export function hasMarketsKeyword(raw: string): boolean {
  const t = (raw ?? "").replace(/臺/g, "台").trim();
  if (!t || t.length > MARKETS_INTENT_MAX_LENGTH) return false;
  if (parseMarketsIntent(t)) return true;
  if (STOCK_TERRITORY_RE.test(t)) return false;
  if (/行情|報價/.test(t)) return true;
  const hit = findMarketSymbol(t);
  if (!hit) return false;
  return hit.def.key !== "BTCUSD";
}

export const MARKETS_GUIDE_TEXT =
  "想看國際行情?這樣問我就會查:\n・行情(8 個標的總覽)\n・金價 / 黃金價格\n・油價 / 原油行情\n・標普多少 / 那斯達克價格\n・EURUSD 價格 / 比特幣價格\n(黃金、原油、主要匯率對、美股指數、比特幣的公開報價)";

// ── 格式化(比照 stock.ts 的視覺慣例:台股習慣紅漲綠跌) ──────────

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

type Dir = "up" | "down" | "flat";
function dirOf(change: number | null): Dir {
  if (change === null || change === 0) return "flat";
  return change > 0 ? "up" : "down";
}
function changeColor(change: number | null): string {
  const d = dirOf(change);
  return d === "up" ? "#DC2626" : d === "down" ? "#16A34A" : "#94A3B8";
}

interface ChangeParts {
  line1: string;
  line2: string;
  color: string;
}
function changeParts(key: string, q: Mt5Quote): ChangeParts {
  if (q.change === null || q.changePct === null) return { line1: "—", line2: "", color: "#94A3B8" };
  const d = dirOf(q.change);
  const arrow = d === "up" ? "▲" : d === "down" ? "▼" : "－";
  const sign = q.change > 0 ? "+" : "";
  return {
    line1: `${arrow} ${sign}${fmtPrice(key, q.change)}`,
    line2: `${sign}${q.changePct.toFixed(2)}%`,
    color: changeColor(q.change),
  };
}

function changeBlock(c: ChangeParts, big = false): LineMessage {
  return {
    type: "box",
    layout: "vertical",
    flex: 0,
    contents: [
      { type: "text", text: c.line1, size: big ? "sm" : "xs", weight: "bold", color: c.color, align: "end" },
      ...(c.line2
        ? [{ type: "text", text: c.line2, size: big ? "xs" : "xxs", color: c.color, align: "end" } as LineMessage]
        : []),
    ],
  };
}

// ── 卡片組裝(純函式:吃 Mt5QuotesResult,測試可直接餵 fixture) ────

function nameOf(key: string): string {
  return MARKET_DEFS.find((d) => d.key === key)?.name ?? key;
}

function symbolChips(): QuickItem[] {
  return [
    { label: "📊 行情總覽", text: "行情" },
    ...MARKET_DEFS.map((d) => ({ label: `${d.name}價格`, text: `${d.name}價格` })),
  ];
}

/** stale 或單筆報價時間的老實標註行(沒事時只顯示報價/更新時間)。 */
function timeNote(result: Mt5QuotesResult): string {
  const updated = fmtTime(result.updatedAt);
  return result.stale ? `⚠️ 資料更新停在 ${updated}(後端休眠剛醒,可能延遲)` : `更新 ${updated}`;
}

function quoteRow(q: Mt5Quote): LineMessage {
  const c = changeParts(q.key, q);
  return {
    type: "box",
    layout: "horizontal",
    alignItems: "center",
    paddingTop: "10px",
    paddingBottom: "10px",
    contents: [
      {
        type: "box",
        layout: "vertical",
        flex: 4,
        contents: [
          { type: "text", text: nameOf(q.key), size: "sm", weight: "bold", color: "#1E293B" },
          { type: "text", text: q.key, size: "xxs", color: "#94A3B8" },
        ],
      },
      {
        type: "text",
        text: fmtPrice(q.key, q.mid),
        size: "sm",
        weight: "bold",
        color: "#1E293B",
        align: "end",
        gravity: "center",
        flex: 3,
      },
      { type: "box", layout: "vertical", flex: 3, justifyContent: "center", contents: [changeBlock(c)] },
    ],
  };
}

function overviewBubble(result: Mt5QuotesResult): LineMessage {
  const rows: LineMessage[] = [];
  result.quotes.forEach((q, i) => {
    if (i > 0) rows.push({ type: "separator", color: "#F1F5F9" });
    rows.push(quoteRow(q));
  });
  return {
    type: "bubble",
    size: "mega",
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "20px",
      spacing: "none",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          alignItems: "center",
          contents: [
            { type: "text", text: "INTERNATIONAL MARKETS", size: "xs", weight: "bold", color: "#94A3B8", flex: 0 },
            { type: "filler" },
            { type: "text", text: "國際行情", size: "xxs", color: "#CBD5E1", align: "end" },
          ],
        },
        { type: "box", layout: "vertical", margin: "sm", spacing: "none", contents: rows },
        {
          type: "text",
          text: timeNote(result),
          size: "xxs",
          color: result.stale ? "#D97706" : "#CBD5E1",
          margin: "lg",
        },
        {
          type: "text",
          text: "資料來源:Yahoo Finance 公開報價(美元計價,漲跌為對台北當日開盤)",
          size: "xxs",
          color: "#CBD5E1",
          margin: "sm",
          wrap: true,
        },
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      paddingTop: "0px",
      contents: [subtleLink("在網站看行情圖表", MARKETS_URL)],
    },
  };
}

function singleBubble(q: Mt5Quote, result: Mt5QuotesResult): LineMessage {
  const c = changeParts(q.key, q);
  const contents: LineMessage[] = [
    {
      type: "box",
      layout: "horizontal",
      alignItems: "center",
      contents: [
        { type: "text", text: "MARKET QUOTE", size: "xs", weight: "bold", color: "#94A3B8", flex: 0 },
        { type: "filler" },
        { type: "text", text: "國際行情", size: "xxs", color: "#CBD5E1", align: "end" },
      ],
    },
    {
      type: "box",
      layout: "horizontal",
      alignItems: "flex-end",
      margin: "lg",
      contents: [
        {
          type: "box",
          layout: "vertical",
          flex: 0,
          contents: [
            { type: "text", text: `${nameOf(q.key)}(${q.key})`, size: "xs", color: "#64748B" },
            { type: "text", text: fmtPrice(q.key, q.mid), size: "xxl", weight: "bold", color: "#0F172A" },
          ],
        },
        { type: "filler" },
        changeBlock(c, true),
      ],
    },
    { type: "separator", margin: "lg", color: "#F1F5F9" },
    {
      type: "box",
      layout: "vertical",
      margin: "md",
      spacing: "xs",
      contents: [
        { type: "text", text: `報價時間 ${fmtTime(q.quoteTime)}(美元計價)`, size: "xs", color: "#64748B" },
        ...(q.change === null
          ? [{ type: "text", text: "當日漲跌:今日尚無基準資料", size: "xs", color: "#64748B" } as LineMessage]
          : []),
        {
          type: "text",
          text: timeNote(result),
          size: "xxs",
          color: result.stale ? "#D97706" : "#CBD5E1",
        },
        {
          type: "text",
          text: "資料來源:Yahoo Finance 公開報價,與券商即時價會有小差異",
          size: "xxs",
          color: "#CBD5E1",
          wrap: true,
        },
      ],
    },
  ];
  return {
    type: "bubble",
    size: "mega",
    body: { type: "box", layout: "vertical", paddingAll: "20px", spacing: "none", contents },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      paddingTop: "0px",
      contents: [subtleLink("在網站看行情圖表", MARKETS_URL)],
    },
  };
}

/** 用一份報價結果組回覆(純函式,測試餵 fixture 用)。 */
export function buildMarketsMessages(intent: MarketsIntent, result: Mt5QuotesResult): LineMessage[] {
  if (result.quotes.length === 0) {
    return [textMessage("國際行情資料還在準備中(後端剛醒來),等一下再問我一次 🙏")];
  }
  if (intent.kind === "overview") {
    return [
      {
        type: "flex",
        altText: "國際行情 · 8 標的總覽",
        contents: overviewBubble(result),
        quickReply: quickReply(symbolChips()),
      },
    ];
  }
  const q = result.quotes.find((x) => x.key === intent.key);
  if (!q) {
    return [textMessage(`暫時查不到${nameOf(intent.key)}的報價 🙏`)];
  }
  return [
    {
      type: "flex",
      altText: `${nameOf(q.key)} ${fmtPrice(q.key, q.mid)}`,
      contents: singleBubble(q, result),
      quickReply: quickReply(symbolChips()),
    },
  ];
}

export async function marketsReply(intent: MarketsIntent): Promise<LineMessage[]> {
  const result = await getMt5Quotes();
  return buildMarketsMessages(intent, result);
}
