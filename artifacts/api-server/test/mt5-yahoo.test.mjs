// MT5 Yahoo 資料源(services/mt5-yahoo.ts)的測試:
//   node --test test/mt5-yahoo.test.mjs
// 重點:代號對照表涵蓋 8 正規代號、parseYahooChart 純函式解析
// (meta 價優先、缺價退回最後一筆 close、錯誤 payload → null)、
// pollMt5YahooOnce 以 stub fetch 跑完整一輪寫進 mt5-quotes 的
// in-memory 儲存(不打真網路)。測試環境沒有 DATABASE_URL,
// service 自動退回 in-memory。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.mt5-yahoo-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { parseYahooChart, pollMt5YahooOnce, YAHOO_SYMBOL_BY_KEY } from "./src/lib/services/mt5-yahoo.ts";\n' +
      'export { getMt5Quotes, MT5_KEYS } from "./src/lib/services/mt5-quotes.ts";',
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
const { parseYahooChart, pollMt5YahooOnce, YAHOO_SYMBOL_BY_KEY, getMt5Quotes, MT5_KEYS } =
  await import(pathToFileURL(bundlePath).href);

after(async () => {
  await fs.rm(bundlePath, { force: true });
});

const T_SEC = 1766728800; // fixture 固定時刻(epoch 秒)

function chartFixture({ price, timeSec = T_SEC, closes, timestamps } = {}) {
  const meta = { currency: "USD", symbol: "GC=F" };
  if (price !== undefined) meta.regularMarketPrice = price;
  if (timeSec !== undefined) meta.regularMarketTime = timeSec;
  return {
    chart: {
      result: [
        {
          meta,
          timestamp: timestamps ?? [timeSec - 120, timeSec - 60, timeSec],
          indicators: { quote: [{ close: closes ?? [2649.1, null, 2650.25] }] },
        },
      ],
      error: null,
    },
  };
}

test("代號對照表涵蓋全部 8 個正規代號且代號正確", () => {
  assert.deepEqual(Object.keys(YAHOO_SYMBOL_BY_KEY).sort(), [...MT5_KEYS].sort());
  assert.equal(YAHOO_SYMBOL_BY_KEY.GOLD, "GC=F");
  assert.equal(YAHOO_SYMBOL_BY_KEY.EURUSD, "EURUSD=X");
  assert.equal(YAHOO_SYMBOL_BY_KEY.USDJPY, "JPY=X");
  assert.equal(YAHOO_SYMBOL_BY_KEY.GBPUSD, "GBPUSD=X");
  assert.equal(YAHOO_SYMBOL_BY_KEY.SP500, "^GSPC");
  assert.equal(YAHOO_SYMBOL_BY_KEY.NAS100, "^NDX");
  assert.equal(YAHOO_SYMBOL_BY_KEY.OIL, "CL=F");
  assert.equal(YAHOO_SYMBOL_BY_KEY.BTCUSD, "BTC-USD");
});

test("parse:meta 有價有時 → bid=ask=價、time 轉 ms、symbol 用 Yahoo 代號", () => {
  const q = parseYahooChart("GOLD", chartFixture({ price: 2650.25 }));
  assert.deepEqual(q, { key: "GOLD", symbol: "GC=F", bid: 2650.25, ask: 2650.25, time: T_SEC * 1000 });
});

test("parse:meta 缺價 → 退回最後一筆非 null close 與其 timestamp", () => {
  const q = parseYahooChart(
    "OIL",
    chartFixture({ price: undefined, timeSec: undefined, closes: [70.5, null, 71.25], timestamps: [T_SEC - 120, T_SEC - 60, T_SEC] }),
  );
  assert.equal(q.key, "OIL");
  assert.equal(q.symbol, "CL=F");
  assert.equal(q.bid, 71.25);
  assert.equal(q.time, T_SEC * 1000);
});

test("parse:meta 缺時但有價 → 時間退回最後一筆 close 的 timestamp", () => {
  const q = parseYahooChart("EURUSD", chartFixture({ price: 1.085, timeSec: undefined }));
  assert.equal(q.bid, 1.085);
  assert.equal(q.time, T_SEC * 1000);
});

test("parse:錯誤/空/壞 payload → null", () => {
  assert.equal(parseYahooChart("GOLD", null), null);
  assert.equal(parseYahooChart("GOLD", "x"), null);
  assert.equal(parseYahooChart("GOLD", {}), null);
  assert.equal(parseYahooChart("GOLD", { chart: { result: null, error: { code: "Not Found" } } }), null);
  assert.equal(parseYahooChart("GOLD", { chart: { result: [], error: null } }), null);
  // 無 meta 價且 close 全 null → null
  assert.equal(
    parseYahooChart("GOLD", chartFixture({ price: undefined, timeSec: undefined, closes: [null, null], timestamps: [] })),
    null,
  );
  // meta 價不合法(0)→ 退回最後一筆 close;close 也沒有 → null
  const fallback = parseYahooChart("GOLD", chartFixture({ price: 0 }));
  assert.equal(fallback.bid, 2650.25);
  assert.equal(
    parseYahooChart("GOLD", chartFixture({ price: 0, closes: [null, null], timestamps: [] })),
    null,
  );
});

// ── poll:stub fetch,不打真網路 ──────────────────────────────────────
const realFetch = globalThis.fetch;
function stubFetch(handler) {
  globalThis.fetch = async (url) => handler(String(url));
}
function okJson(payload) {
  return { ok: true, status: 200, json: async () => payload };
}

test("poll:8 標的全成功 → saved 8、GET 讀得到 8 筆", async () => {
  stubFetch((url) => {
    assert.ok(url.startsWith("https://query1.finance.yahoo.com/v8/finance/chart/"));
    return okJson(chartFixture({ price: 123.45 }));
  });
  try {
    const r = await pollMt5YahooOnce();
    assert.equal(r.saved, 8);
    assert.deepEqual(r.failed, []);
    const data = await getMt5Quotes();
    assert.equal(data.quotes.length, 8);
    assert.deepEqual(
      data.quotes.map((q) => q.key),
      [...MT5_KEYS],
    );
    assert.ok(data.quotes.every((q) => Math.abs(q.mid - 123.45) < 1e-9));
    assert.equal(data.stale, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("poll:單一標的 HTTP 500 → 只跳過該標的,其餘照存", async () => {
  stubFetch((url) => {
    if (url.includes(encodeURIComponent("CL=F"))) return { ok: false, status: 500, json: async () => ({}) };
    return okJson(chartFixture({ price: 200 }));
  });
  try {
    const r = await pollMt5YahooOnce();
    assert.equal(r.saved, 7);
    assert.deepEqual(r.failed, ["OIL"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("poll:fetch 丟例外 → 該標的列入 failed、不整輪崩潰", async () => {
  stubFetch((url) => {
    if (url.includes(encodeURIComponent("BTC-USD"))) throw new Error("network down");
    return okJson(chartFixture({ price: 300 }));
  });
  try {
    const r = await pollMt5YahooOnce();
    assert.equal(r.saved, 7);
    assert.deepEqual(r.failed, ["BTCUSD"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
