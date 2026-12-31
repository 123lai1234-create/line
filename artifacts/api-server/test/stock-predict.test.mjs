// 台股盯盤預測覆盤(services/stock-predict.ts)的測試:
//   node --test test/stock-predict.test.mjs
// 重點:日 K 解析、訊號方向(漲/跌/盤整)、±0.5% 盤整門檻、預測寫入
// 鎖定(重跑不覆寫)、對帳命中計算、假日無 K 整批 void、backtest
// 不進正式統計。全程 stub fetch,不打真網路;無 DATABASE_URL →
// service 自動退回 in-memory。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.stock-predict-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { parseYahooDailyBars, computeSignal, directionFromPct, runPredictions, runReconcile, listPredictions, getLiveStats, resetStockPredictState, buildReconcileNotifyText, notifyReconcileResultIfNeeded, FLAT_THRESHOLD_PCT } from "./src/lib/services/stock-predict.ts";\n' +
      'export { TW_STOCK_CATALOG } from "./src/lib/services/stock.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  // stock-predict 的對帳推播動態 import lib/line → logger(pino);
  // pino 設 external 從 node_modules 載真品(比照 party-bot/agent-bridge
  // 測試),bundle 放在 artifact 目錄內才解析得到。
  external: ["pino", "pino-http", "thread-stream"],
});
const svc = await import(pathToFileURL(bundlePath).href);
after(async () => {
  await fs.rm(bundlePath, { force: true });
});

// ── fixture 工具 ────────────────────────────────────────────────────────
// 台北日期 YYYY-MM-DD → Yahoo 日 K timestamp(台北 00:00 的 epoch 秒)
function tsOf(dateStr) {
  return Math.floor(Date.parse(`${dateStr}T00:00:00+08:00`) / 1000);
}

function payloadOf(bars) {
  return {
    chart: {
      result: [
        {
          timestamp: bars.map((b) => tsOf(b.date)),
          indicators: {
            quote: [
              {
                close: bars.map((b) => b.close),
                high: bars.map((b) => b.high ?? b.close),
                low: bars.map((b) => b.low ?? b.close),
                volume: bars.map((b) => b.volume ?? 1000),
              },
            ],
          },
        },
      ],
      error: null,
    },
  };
}

// 從 endDate 往回數 n 個工作日的日期陣列(升冪)
function businessDaysBack(endDate, n) {
  const out = [];
  let d = new Date(`${endDate}T00:00:00Z`);
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd >= 1 && wd <= 5) out.unshift(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() - 86_400_000);
  }
  return out;
}

// 上升趨勢序列:收盤每天 +1.5%、量能穩定 → 訊號應為 up
function risingBars(endDate, n, lastClosePct = null) {
  const dates = businessDaysBack(endDate, n);
  return dates.map((date, i) => {
    let close = 100 * Math.pow(1.015, i);
    if (lastClosePct !== null && i === dates.length - 1) {
      close = 100 * Math.pow(1.015, i - 1) * (1 + lastClosePct / 100);
    }
    return { date, close, high: close * 1.005, low: close * 0.995, volume: 2000 };
  });
}

test("parseYahooDailyBars:解析、排序、日期換算", () => {
  const bars = svc.parseYahooDailyBars(
    payloadOf([
      { date: "2026-12-30", close: 102, volume: 500 },
      { date: "2026-12-29", close: 100, volume: 400 },
    ]),
  );
  assert.equal(bars.length, 2);
  assert.equal(bars[0].date, "2026-12-29");
  assert.equal(bars[1].close, 102);
  assert.deepEqual(svc.parseYahooDailyBars({ chart: { error: { description: "x" } } }), []);
  assert.deepEqual(svc.parseYahooDailyBars(null), []);
});

test("computeSignal:強漲→up、強跌→down、橫盤→flat、資料不足→null", () => {
  const up = svc.computeSignal(risingBars("2026-12-29", 25));
  assert.equal(up.direction, "up");
  assert.ok(up.reason.includes("預估今天偏漲"));

  const downBars = businessDaysBack("2026-12-29", 25).map((date, i) => {
    const close = 200 * Math.pow(0.985, i);
    return { date, close, high: close * 1.005, low: close * 0.995, volume: 2000 };
  });
  const down = svc.computeSignal(downBars);
  assert.equal(down.direction, "down");

  const flatBars = businessDaysBack("2026-12-29", 25).map((date) => ({
    date,
    close: 100,
    high: 100.3,
    low: 99.7,
    volume: 1000,
  }));
  const flat = svc.computeSignal(flatBars);
  assert.equal(flat.direction, "flat");

  assert.equal(svc.computeSignal(flatBars.slice(0, 5)), null);
});

test("directionFromPct:±0.5% 門檻內算盤整", () => {
  assert.equal(svc.FLAT_THRESHOLD_PCT, 0.5);
  assert.equal(svc.directionFromPct(0.5), "flat");
  assert.equal(svc.directionFromPct(0.51), "up");
  assert.equal(svc.directionFromPct(-0.5), "flat");
  assert.equal(svc.directionFromPct(-0.51), "down");
  assert.equal(svc.directionFromPct(0), "flat");
});

// 全流程:stub fetch 回同一組序列(所有代號共用),序列含目標日當天 K
function stubFetch(allBars) {
  globalThis.fetch = async () => ({ ok: true, json: async () => payloadOf(allBars) });
}

test("全流程:預測鎖定不覆寫 → 對帳命中 → backtest 不進正式統計", async () => {
  svc.resetStockPredictState();
  const history = risingBars("2026-12-29", 25); // 到 12/29 的上升序列
  const dayBar = { date: "2026-12-30", close: history[history.length - 1].close * 1.02, high: 0, low: 0, volume: 2200 };
  dayBar.high = dayBar.close * 1.005;
  dayBar.low = dayBar.close * 0.995;
  stubFetch([...history, dayBar]);

  const n = svc.TW_STOCK_CATALOG.length;
  const p1 = await svc.runPredictions("2026-12-30", "backtest");
  assert.equal(p1.inserted, n);
  const rows = await svc.listPredictions("backtest", "2026-12-30");
  assert.equal(rows.length, n);
  assert.ok(rows.every((r) => r.direction === "up"));
  assert.ok(rows.every((r) => r.status === "pending"));

  // 重跑:一列都不該新增或覆寫(鎖定)
  const p2 = await svc.runPredictions("2026-12-30", "backtest");
  assert.equal(p2.inserted, 0);

  // 對帳:12/30 實際 +2% → actual=up,預測 up → 全命中
  const rec = await svc.runReconcile("2026-12-30", "backtest");
  assert.equal(rec.reconciled, n);
  assert.equal(rec.hits, n);
  const done = await svc.listPredictions("backtest", "2026-12-30");
  assert.ok(done.every((r) => r.status === "reconciled" && r.hit === true && Math.abs(r.actualPct - 2) < 0.01));

  // backtest 不進正式統計
  const stats = await svc.getLiveStats();
  assert.equal(stats.overall.total, 0);
  assert.equal(stats.lastDate, null);
});

test("全流程:live 對帳進統計;無當日 K 的日子整批 void", async () => {
  svc.resetStockPredictState();
  const history = risingBars("2026-12-30", 26); // 到 12/30
  stubFetch(history);
  const n = svc.TW_STOCK_CATALOG.length;

  // 12/31 的 live 預測(最後一根 K=12/30,落差 1 天,新鮮度 OK)
  const p = await svc.runPredictions("2026-12-31", "live");
  assert.equal(p.inserted, n);

  // 對帳時 fetch 仍只有到 12/30 的 K(模擬 12/31 休市)→ 整批 void、不進統計
  const rec = await svc.runReconcile("2026-12-31", "live");
  assert.equal(rec.voided, n);
  assert.equal(rec.reconciled, 0);
  const stats = await svc.getLiveStats();
  assert.equal(stats.overall.total, 0);

  // 換上有 12/31 K 的資料(+2%)重跑一次 live 對帳流程:
  // 先補 12/30 的 live 預測並對帳,統計應出現 12/30、命中率 100%
  svc.resetStockPredictState();
  const dayBar = { date: "2026-12-31", close: history[history.length - 1].close * 1.02, high: 0, low: 0, volume: 2000 };
  dayBar.high = dayBar.close * 1.005;
  dayBar.low = dayBar.close * 0.995;
  stubFetch([...history, dayBar]);
  const p2 = await svc.runPredictions("2026-12-31", "live");
  assert.equal(p2.inserted, n);
  const rec2 = await svc.runReconcile("2026-12-31", "live");
  assert.equal(rec2.reconciled, n);
  assert.equal(rec2.hits, n);
  const stats2 = await svc.getLiveStats();
  assert.equal(stats2.overall.total, n);
  assert.equal(stats2.overall.hits, n);
  assert.equal(stats2.overall.hitRate, 1);
  assert.equal(stats2.lastDate, "2026-12-31");
  assert.equal(stats2.last20.days, 1);
});

test("buildReconcileNotifyText:文案含今日命中、三方向拆解、累積與覆盤連結", () => {
  const mk = (direction, hit) => ({
    tradeDate: "2026-12-31",
    code: "0000",
    name: "測試",
    symbol: "0000.TW",
    direction,
    reason: "",
    signals: {},
    baseClose: 100,
    createdAt: 0,
    kind: "live",
    status: "reconciled",
    actualClose: 101,
    actualPct: 1,
    actualDirection: direction,
    hit,
    reconciledAt: 1,
  });
  const rows = [mk("up", true), mk("up", false), mk("down", true), mk("flat", false), mk("flat", true), mk("flat", true)];
  const text = svc.buildReconcileNotifyText("2026-12-31", rows, { days: 3, total: 20, hits: 9, hitRate: 0.45 });
  assert.ok(text.includes("今日命中 4/6（66.7%）"), text);
  assert.ok(text.includes("看漲 1/2・看跌 1/1・盤整 2/3"), text);
  assert.ok(text.includes("累積命中率 45.0%（9/20・共 3 天）"), text);
  assert.ok(text.includes("https://donttalk.pages.dev/stock-app/predict.html"), text);
});

// 推播流程專用 fetch stub:Yahoo 走日 K 假資料,LINE push 記下來回成功
function stubFetchWithPushCapture(allBars, pushes) {
  const payload = payloadOf(allBars);
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("api.line.me")) {
      pushes.push(JSON.parse(opts.body));
      return { ok: true, text: async () => "" };
    }
    return { ok: true, json: async () => payload };
  };
}

function risingDayScenario() {
  const history = risingBars("2026-12-30", 26); // 到 12/30 的上升序列
  const dayBar = { date: "2026-12-31", close: history[history.length - 1].close * 1.02, high: 0, low: 0, volume: 2000 };
  dayBar.high = dayBar.close * 1.005;
  dayBar.low = dayBar.close * 0.995;
  return [...history, dayBar];
}

test("對帳推播:沒設 OWNER_LINE_USER_ID 時結算了也不推", async () => {
  svc.resetStockPredictState();
  const prevOwner = process.env.OWNER_LINE_USER_ID;
  delete process.env.OWNER_LINE_USER_ID;
  const pushes = [];
  stubFetchWithPushCapture(risingDayScenario(), pushes);
  try {
    await svc.runPredictions("2026-12-31", "live");
    await svc.runReconcile("2026-12-31", "live");
    assert.equal(await svc.notifyReconcileResultIfNeeded("2026-12-31"), false);
    assert.equal(pushes.length, 0);
  } finally {
    if (prevOwner !== undefined) process.env.OWNER_LINE_USER_ID = prevOwner;
  }
});

test("對帳推播:結算後推站主一則、重複呼叫不重推、未結算/無預測不推", async () => {
  svc.resetStockPredictState();
  const prevOwner = process.env.OWNER_LINE_USER_ID;
  const prevToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
  process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
  const pushes = [];
  stubFetchWithPushCapture(risingDayScenario(), pushes);
  try {
    const n = svc.TW_STOCK_CATALOG.length;
    await svc.runPredictions("2026-12-31", "live");
    // 尚未對帳(全 pending)→ 不推
    assert.equal(await svc.notifyReconcileResultIfNeeded("2026-12-31"), false);
    assert.equal(pushes.length, 0);

    await svc.runReconcile("2026-12-31", "live");
    // 結算完成 → 推一則給站主本人
    assert.equal(await svc.notifyReconcileResultIfNeeded("2026-12-31"), true);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].to, "U_OWNER_TEST");
    assert.equal(pushes[0].messages.length, 1);
    assert.equal(pushes[0].messages[0].type, "text");
    const text = pushes[0].messages[0].text;
    assert.ok(text.includes(`今日命中 ${n}/${n}（100.0%）`), text);
    assert.ok(text.includes(`看漲 ${n}/${n}`), text);
    assert.ok(text.includes("累積命中率 100.0%"), text);
    assert.ok(text.includes("https://donttalk.pages.dev/stock-app/predict.html"), text);

    // 重複呼叫(重啟/補跑情境)→ 已推紀錄擋下,不重推
    assert.equal(await svc.notifyReconcileResultIfNeeded("2026-12-31"), false);
    assert.equal(pushes.length, 1);

    // 當日無預測 → 不推
    assert.equal(await svc.notifyReconcileResultIfNeeded("2026-12-25"), false);
    assert.equal(pushes.length, 1);
  } finally {
    if (prevOwner === undefined) delete process.env.OWNER_LINE_USER_ID;
    else process.env.OWNER_LINE_USER_ID = prevOwner;
    if (prevToken === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
    else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevToken;
  }
});

test("live 預測新鮮度:最後一根 K 太舊就跳過不寫", async () => {
  svc.resetStockPredictState();
  stubFetch(risingBars("2026-12-24", 25)); // 只到 12/24
  const p = await svc.runPredictions("2026-12-31", "live"); // 落差 7 天 > 4
  assert.equal(p.inserted, 0);
  assert.ok(p.skippedStale > 0);
});
