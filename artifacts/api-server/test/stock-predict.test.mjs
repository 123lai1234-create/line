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
      'export { parseYahooDailyBars, computeSignal, directionFromPct, runPredictions, runReconcile, listPredictions, getLiveStats, resetStockPredictState, FLAT_THRESHOLD_PCT } from "./src/lib/services/stock-predict.ts";\n' +
      'export { TW_STOCK_CATALOG } from "./src/lib/services/stock.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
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

test("live 預測新鮮度:最後一根 K 太舊就跳過不寫", async () => {
  svc.resetStockPredictState();
  stubFetch(risingBars("2026-12-24", 25)); // 只到 12/24
  const p = await svc.runPredictions("2026-12-31", "live"); // 落差 7 天 > 4
  assert.equal(p.inserted, 0);
  assert.ok(p.skippedStale > 0);
});
