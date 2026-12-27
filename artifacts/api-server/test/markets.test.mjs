// 國際行情查詢(services/markets.ts)的測試:
//   node --test test/markets.test.mjs
// 重點:意圖閘門不與匯率/股票/加密貨幣互搶(完整代號 EURUSD 認得、
// 裸「比特幣」放行給 crypto、帶股票字眼放行給 stock、長文不觸發),
// 回覆組裝 buildMarketsMessages 餵 fixture 驗卡面(總覽 8 標的、
// 單卡價格/漲跌/報價時間、change 為 null 時的誠實標註、stale 時
// 照實標出停住的時間、無資料時的準備中訊息),最後用 saveMt5Quotes
// 走一次真的 in-memory 讀寫路徑。不打真網路;測試環境沒有
// DATABASE_URL,mt5-quotes 自動退回 in-memory。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.markets-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { parseMarketsIntent, hasMarketsKeyword, buildMarketsMessages, marketsReply, MARKET_DEFS } from "./src/lib/services/markets.ts";\n' +
      'export { saveMt5Quotes } from "./src/lib/services/mt5-quotes.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["drizzle-orm", "@workspace/db"],
  logLevel: "silent",
});
const { parseMarketsIntent, hasMarketsKeyword, buildMarketsMessages, marketsReply, saveMt5Quotes } =
  await import(pathToFileURL(bundlePath).href);

after(async () => {
  await fs.rm(bundlePath, { force: true });
});

// ── 意圖:總覽 ────────────────────────────────────────────────────

test("意圖:裸詞行情/報價 → 總覽", () => {
  assert.deepEqual(parseMarketsIntent("行情"), { kind: "overview" });
  assert.deepEqual(parseMarketsIntent("報價"), { kind: "overview" });
  assert.deepEqual(parseMarketsIntent("國際行情"), { kind: "overview" });
  assert.deepEqual(parseMarketsIntent("美股行情"), { kind: "overview" });
});

// ── 意圖:單一標的 ────────────────────────────────────────────────

test("意圖:黃金問法 → GOLD", () => {
  assert.deepEqual(parseMarketsIntent("金價"), { kind: "single", key: "GOLD" });
  assert.deepEqual(parseMarketsIntent("黃金價格"), { kind: "single", key: "GOLD" });
  assert.deepEqual(parseMarketsIntent("黃金多少"), { kind: "single", key: "GOLD" });
  assert.deepEqual(parseMarketsIntent("黃金行情"), { kind: "single", key: "GOLD" });
});

test("意圖:原油問法 → OIL", () => {
  assert.deepEqual(parseMarketsIntent("油價"), { kind: "single", key: "OIL" });
  assert.deepEqual(parseMarketsIntent("原油價格"), { kind: "single", key: "OIL" });
  assert.deepEqual(parseMarketsIntent("原油行情"), { kind: "single", key: "OIL" });
});

test("意圖:美股指數 → SP500 / NAS100", () => {
  assert.deepEqual(parseMarketsIntent("標普多少"), { kind: "single", key: "SP500" });
  assert.deepEqual(parseMarketsIntent("標普500價格"), { kind: "single", key: "SP500" });
  assert.deepEqual(parseMarketsIntent("那斯達克價格"), { kind: "single", key: "NAS100" });
  assert.deepEqual(parseMarketsIntent("納斯達克行情"), { kind: "single", key: "NAS100" });
});

test("意圖:貨幣對完整代號 → 對應標的(單獨出現也成立)", () => {
  assert.deepEqual(parseMarketsIntent("EURUSD 價格"), { kind: "single", key: "EURUSD" });
  assert.deepEqual(parseMarketsIntent("EURUSD"), { kind: "single", key: "EURUSD" });
  assert.deepEqual(parseMarketsIntent("USDJPY"), { kind: "single", key: "USDJPY" });
  assert.deepEqual(parseMarketsIntent("USDJPY多少"), { kind: "single", key: "USDJPY" });
  assert.deepEqual(parseMarketsIntent("GBPUSD 價格"), { kind: "single", key: "GBPUSD" });
});

test("意圖:比特幣帶價格問法 → BTCUSD;裸詞放行給 crypto", () => {
  assert.deepEqual(parseMarketsIntent("比特幣價格"), { kind: "single", key: "BTCUSD" });
  assert.deepEqual(parseMarketsIntent("比特幣多少"), { kind: "single", key: "BTCUSD" });
  assert.deepEqual(parseMarketsIntent("BTCUSD"), { kind: "single", key: "BTCUSD" });
  assert.equal(parseMarketsIntent("比特幣"), null);
  assert.equal(parseMarketsIntent("BTC"), null);
});

// ── 意圖:不互搶 ──────────────────────────────────────────────────

test("意圖:匯率/股票/閒聊句型不觸發", () => {
  assert.equal(parseMarketsIntent("美金多少台幣"), null); // fx 的台幣換算
  assert.equal(parseMarketsIntent("100美金"), null); // fx
  assert.equal(parseMarketsIntent("匯率"), null); // fx 總覽
  assert.equal(parseMarketsIntent("台積電股價"), null); // stock
  assert.equal(parseMarketsIntent("股票報價"), null); // stock 選單
  assert.equal(parseMarketsIntent("黃金走勢"), null); // stock(走勢字眼)
  assert.equal(parseMarketsIntent("我昨天買了黃金項鍊"), null); // 只聊到標的、沒問價
  assert.equal(parseMarketsIntent("今天天氣如何"), null);
  assert.equal(parseMarketsIntent("Audio 2026 插件清單"), null); // 子字串不誤抓
});

test("意圖:長文不觸發(比照 stock 的 30 字閘門)", () => {
  const long = "這是一段很長的文字裡面提到黃金價格但是不應該被當成查詢因為已經超過三十個字元了喔";
  assert.ok(long.length > 30);
  assert.equal(parseMarketsIntent(long), null);
  assert.equal(hasMarketsKeyword(long), false);
});

test("hasMarketsKeyword:句型不完整時給說明、該讓路的不擋", () => {
  assert.equal(hasMarketsKeyword("原油最新消息"), true); // 有標的沒問價 → 回說明
  assert.equal(hasMarketsKeyword("黃金"), true);
  assert.equal(hasMarketsKeyword("行情"), true);
  assert.equal(hasMarketsKeyword("比特幣"), false); // 裸比特幣歸 crypto
  assert.equal(hasMarketsKeyword("股票報價"), false); // 歸 stock
  assert.equal(hasMarketsKeyword("今天天氣如何"), false);
});

// ── 回覆組裝 ──────────────────────────────────────────────────────

const T0 = 1766728800000; // fixture 固定時刻(epoch ms)

function quoteFixture(key, mid, change, changePct) {
  return {
    key,
    symbol: key,
    bid: mid,
    ask: mid,
    mid,
    quoteTime: T0,
    updatedAt: T0,
    dayOpenMid: change === null ? null : mid - change,
    change,
    changePct,
    spark: [],
  };
}

const FIXTURE_RESULT = {
  quotes: [
    quoteFixture("GOLD", 2650.25, 12.5, 0.47),
    quoteFixture("EURUSD", 1.08523, -0.00123, -0.11),
    quoteFixture("USDJPY", 157.123, 0.456, 0.29),
    quoteFixture("GBPUSD", 1.27123, null, null),
    quoteFixture("SP500", 5987.37, 25.4, 0.43),
    quoteFixture("NAS100", 21456.78, -88.2, -0.41),
    quoteFixture("OIL", 70.45, 1.02, 1.47),
    quoteFixture("BTCUSD", 97412, 1234, 1.28),
  ],
  updatedAt: T0,
  stale: false,
};

test("組裝:總覽卡含 8 標的、格式化價格與來源註記", () => {
  const msgs = buildMarketsMessages({ kind: "overview" }, FIXTURE_RESULT);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].type, "flex");
  assert.match(msgs[0].altText, /國際行情/);
  const s = JSON.stringify(msgs[0]);
  for (const name of ["黃金", "歐元/美元", "美元/日圓", "英鎊/美元", "標普500", "那斯達克", "原油", "比特幣"]) {
    assert.ok(s.includes(name), `總覽缺 ${name}`);
  }
  assert.ok(s.includes("2,650.25")); // GOLD 兩位小數 + 千分位
  assert.ok(s.includes("1.08523")); // EURUSD 五位小數
  assert.ok(s.includes("157.123")); // USDJPY 三位小數
  assert.ok(s.includes("97,412")); // BTCUSD 整數 + 千分位
  assert.ok(s.includes("+0.47%"));
  assert.ok(s.includes("Yahoo Finance"));
  assert.ok(!s.includes("⚠️")); // 未 stale 不嚇人
});

test("組裝:stale 時照實標出停住的時間", () => {
  const msgs = buildMarketsMessages({ kind: "overview" }, { ...FIXTURE_RESULT, stale: true });
  const s = JSON.stringify(msgs[0]);
  assert.ok(s.includes("⚠️ 資料更新停在"));
});

test("組裝:單卡(黃金)含大價格、漲跌與報價時間", () => {
  const msgs = buildMarketsMessages({ kind: "single", key: "GOLD" }, FIXTURE_RESULT);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].type, "flex");
  const s = JSON.stringify(msgs[0]);
  assert.ok(s.includes("黃金(GOLD)"));
  assert.ok(s.includes("2,650.25"));
  assert.ok(s.includes("▲"));
  assert.ok(s.includes("+0.47%"));
  assert.ok(s.includes("報價時間"));
});

test("組裝:change 為 null 時單卡誠實標註無基準", () => {
  const msgs = buildMarketsMessages({ kind: "single", key: "GBPUSD" }, FIXTURE_RESULT);
  const s = JSON.stringify(msgs[0]);
  assert.ok(s.includes("1.27123"));
  assert.ok(s.includes("今日尚無基準資料"));
});

test("組裝:無資料 → 準備中訊息;缺標的 → 查不到訊息", () => {
  const empty = buildMarketsMessages({ kind: "overview" }, { quotes: [], updatedAt: null, stale: true });
  assert.equal(empty[0].type, "text");
  assert.match(empty[0].text, /還在準備中/);
  const missing = buildMarketsMessages(
    { kind: "single", key: "OIL" },
    { quotes: [quoteFixture("GOLD", 2650.25, 1, 0.04)], updatedAt: T0, stale: false },
  );
  assert.equal(missing[0].type, "text");
  assert.match(missing[0].text, /暫時查不到原油的報價/);
});

// ── 端到端:走真的 mt5-quotes in-memory 讀寫 ─────────────────────

test("端到端:saveMt5Quotes 寫入後 marketsReply 讀得到", async () => {
  const now = Date.now();
  await saveMt5Quotes([
    { key: "GOLD", symbol: "GC=F", bid: 2650.25, ask: 2650.25, time: now },
    { key: "BTCUSD", symbol: "BTC-USD", bid: 97412, ask: 97412, time: now },
  ]);
  const msgs = await marketsReply({ kind: "single", key: "GOLD" });
  assert.equal(msgs[0].type, "flex");
  const s = JSON.stringify(msgs[0]);
  assert.ok(s.includes("黃金(GOLD)"));
  assert.ok(s.includes("2,650.25"));
});
