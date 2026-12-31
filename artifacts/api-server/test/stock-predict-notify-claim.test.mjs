// 台股對帳推播去重 claim-first(2026-12-31 v2)的測試:
//   node --test test/stock-predict-notify-claim.test.mjs
// 背景:舊版 check→send→mark 三段都走 withDb,DB 失敗就退回
// in-memory(重啟即失),正式環境多次重啟+Neon 不穩造成同日三連發。
// v2 改 claim-first fail-closed:先以日期唯一鍵 INSERT 搶去重紀錄,
// 搶到才准發;衝突/DB 寫入失敗一律不發。本檔用假 DB module 注入
// (__setStockPredictDbModuleForTest,比照 party17)驗四個情境:
//   1. 同日 reconcile/notify 跑兩次(含模擬重啟清 memory 補跑)→ 只推 1 次
//   2. 去重 INSERT 衝突(已通知過) → 推 0 次
//   3. 去重 INSERT 失敗(DB 寫入失敗) → 推 0 次且有 claim_failed log;
//      DB 恢復後再呼叫 → 正常首發 1 次(失敗當下沒發、claim 沒落地)
//   4. 發送失敗(push 回 false) → claim 已落地,恢復後再呼叫也不重發
// 全程 stub fetch,不打真網路;DATABASE_URL 刻意不設,DB 靠 hook 注入。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.stock-predict-claim-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { runPredictions, runReconcile, notifyReconcileResultIfNeeded, resetStockPredictState, __setStockPredictDbModuleForTest } from "./src/lib/services/stock-predict.ts";\n' +
      'export { TW_STOCK_CATALOG } from "./src/lib/services/stock.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["pino", "pino-http", "thread-stream"],
});
const svc = await import(pathToFileURL(bundlePath).href);
after(async () => {
  await fs.rm(bundlePath, { force: true });
});

// predLog 走 console.info(JSON)——收起來驗 claim 失敗有記 log。
const infoLines = [];
const origInfo = console.info;
console.info = (...args) => {
  infoLines.push(args.join(" "));
};
after(() => {
  console.info = origInfo;
});

// ── 日 K 假資料(沿用 stock-predict.test.mjs 的情境) ─────────────────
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
function risingBars(endDate, n) {
  const dates = businessDaysBack(endDate, n);
  return dates.map((date, i) => {
    const close = 100 * Math.pow(1.015, i);
    return { date, close, high: close * 1.005, low: close * 0.995, volume: 2000 };
  });
}
function risingDayScenario() {
  const history = risingBars("2026-12-30", 26);
  const dayBar = { date: "2026-12-31", close: history[history.length - 1].close * 1.02, high: 0, low: 0, volume: 2000 };
  dayBar.high = dayBar.close * 1.005;
  dayBar.low = dayBar.close * 0.995;
  return [...history, dayBar];
}

// fetch stub:Yahoo 回假日 K;LINE push 記 attempt,成敗由 lineBehavior 控制
const lineBehavior = { ok: true };
let pushAttempts = [];
function stubFetch(allBars) {
  const payload = payloadOf(allBars);
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("api.line.me")) {
      pushAttempts.push(JSON.parse(opts.body));
      if (!lineBehavior.ok) return { ok: false, status: 500, text: async () => "fake line error" };
      return { ok: true, text: async () => "" };
    }
    return { ok: true, json: async () => payload };
  };
}

// ── 假 DB ────────────────────────────────────────────────────────────
// drizzle sql 物件攤平:字串片段進 text、參數值依序進 params。
function flattenSqlParts(node, acc = { text: [], params: [] }) {
  if (node === null || node === undefined) {
    acc.params.push(null);
    return acc;
  }
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    acc.params.push(node);
    return acc;
  }
  if (Array.isArray(node)) {
    for (const c of node) flattenSqlParts(c, acc);
    return acc;
  }
  if (typeof node === "object") {
    if (Array.isArray(node.queryChunks)) {
      for (const c of node.queryChunks) flattenSqlParts(c, acc);
      return acc;
    }
    if (Array.isArray(node.value) && node.value.every((v) => typeof v === "string")) {
      acc.text.push(node.value.join(""));
      return acc;
    }
    acc.params.push(node);
    return acc;
  }
  return acc;
}

function makeFakeDb() {
  const fake = {
    predictions: new Map(), // `${kind}|${date}|${code}` -> snake_case row
    notifyLog: new Set(), // trade_date
    failNotifyInsert: false,
    notifyInsertAttempts: 0,
    async execute(query) {
      const { text: textParts, params } = flattenSqlParts(query);
      const text = textParts.join(" ").replace(/\s+/g, " ").trim();
      if (/^(CREATE|ALTER)\b/i.test(text)) return { rows: [] };
      if (/^INSERT INTO stock_predict_notify_log\b/i.test(text)) {
        fake.notifyInsertAttempts++;
        if (fake.failNotifyInsert) throw new Error("fake notify insert failure");
        const date = params[0];
        if (fake.notifyLog.has(date)) return { rows: [] }; // ON CONFLICT DO NOTHING
        fake.notifyLog.add(date);
        return { rows: [{ trade_date: date }] };
      }
      if (/^INSERT INTO stock_predictions\b/i.test(text)) {
        const [trade_date, code, name, symbol, direction, reason, signals, base_close, created_at, kind] = params;
        const key = `${kind}|${trade_date}|${code}`;
        if (fake.predictions.has(key)) return { rows: [] };
        fake.predictions.set(key, {
          trade_date, code, name, symbol, direction, reason, signals, base_close, created_at, kind,
          status: "pending", actual_close: null, actual_pct: null, actual_direction: null, hit: null, reconciled_at: null,
        });
        return { rows: [{ code }] };
      }
      if (/^UPDATE stock_predictions\b/i.test(text)) {
        const [status, actual_close, actual_pct, actual_direction, hit, reconciled_at, kind, trade_date, code] = params;
        const row = fake.predictions.get(`${kind}|${trade_date}|${code}`);
        if (row && row.status === "pending") {
          Object.assign(row, { status, actual_close, actual_pct, actual_direction, hit, reconciled_at });
        }
        return { rows: [] };
      }
      if (/^SELECT \* FROM stock_predictions\b/i.test(text)) {
        let rows = [...fake.predictions.values()];
        if (/status = 'reconciled'/.test(text)) {
          rows = rows.filter((r) => r.kind === params[0] && r.status === "reconciled");
        } else {
          rows = rows.filter((r) => r.kind === params[0] && r.trade_date === params[1]);
        }
        return { rows: rows.map((r) => ({ ...r })) };
      }
      throw new Error(`fake db: unhandled SQL: ${text.slice(0, 160)}`);
    },
  };
  return { mod: { db: fake }, fake };
}

// ── 情境 setup:注入假 DB + 備妥 2026-12-31 已全數結算的 live 預測 ──
const DATE = "2026-12-31";
async function setupSettledDay() {
  const { mod, fake } = makeFakeDb();
  svc.__setStockPredictDbModuleForTest(mod);
  svc.resetStockPredictState();
  pushAttempts = [];
  lineBehavior.ok = true;
  stubFetch(risingDayScenario());
  const n = svc.TW_STOCK_CATALOG.length;
  const p = await svc.runPredictions(DATE, "live");
  assert.equal(p.inserted, n);
  const rec = await svc.runReconcile(DATE, "live");
  assert.equal(rec.reconciled, n);
  return fake;
}

function withOwnerEnv(fn) {
  return async () => {
    const prevOwner = process.env.OWNER_LINE_USER_ID;
    const prevToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
    process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
    process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
    try {
      await fn();
    } finally {
      if (prevOwner === undefined) delete process.env.OWNER_LINE_USER_ID;
      else process.env.OWNER_LINE_USER_ID = prevOwner;
      if (prevToken === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
      else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevToken;
      svc.__setStockPredictDbModuleForTest(null);
      svc.resetStockPredictState();
    }
  };
}

test("1. 同日跑兩次＋模擬重啟補跑:只推一則", withOwnerEnv(async () => {
  const fake = await setupSettledDay();

  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), true);
  assert.equal(pushAttempts.length, 1);
  assert.equal(pushAttempts[0].to, "U_OWNER_TEST");
  assert.ok(fake.notifyLog.has(DATE));

  // 同 process 再呼叫(排程補跑)→ claim 衝突,不重推
  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), false);
  assert.equal(pushAttempts.length, 1);

  // 模擬重啟:memory 全清,只剩 DB → 仍靠 DB claim 擋下,不重推
  svc.resetStockPredictState();
  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), false);
  assert.equal(pushAttempts.length, 1);
  assert.equal(fake.notifyLog.size, 1);
}));

test("2. 去重 INSERT 衝突(已通知過):推 0 次", withOwnerEnv(async () => {
  const fake = await setupSettledDay();
  fake.notifyLog.add(DATE); // 模擬先前已通知、紀錄在 DB

  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), false);
  assert.equal(pushAttempts.length, 0);
  assert.ok(fake.notifyInsertAttempts >= 1); // 有真的去搶 claim,不是靠 memory 判斷
}));

test("3. 去重 INSERT 失敗(DB 寫入失敗):推 0 次＋記 log;DB 恢復後首發 1 次", withOwnerEnv(async () => {
  const fake = await setupSettledDay();
  fake.failNotifyInsert = true;
  infoLines.length = 0;

  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), false);
  assert.equal(pushAttempts.length, 0);
  assert.equal(fake.notifyLog.size, 0); // claim 沒落地
  assert.ok(
    infoLines.some((l) => l.includes("reconcile_notify_claim_failed") && l.includes(DATE)),
    "claim 失敗要有 log(含日期):" + infoLines.join("\n"),
  );

  // DB 恢復 → claim 成功 → 正常首發(不是重發,因為之前根本沒發出去)
  fake.failNotifyInsert = false;
  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), true);
  assert.equal(pushAttempts.length, 1);
}));

test("4. 發送失敗:claim 已落地,事後恢復也不重發", withOwnerEnv(async () => {
  const fake = await setupSettledDay();
  lineBehavior.ok = false; // LINE API 回 500 → pushMessages 回 false

  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), false);
  assert.equal(pushAttempts.length, 1); // 有試著發一次
  assert.ok(fake.notifyLog.has(DATE)); // claim 已落地

  lineBehavior.ok = true; // 通道恢復
  assert.equal(await svc.notifyReconcileResultIfNeeded(DATE), false);
  assert.equal(pushAttempts.length, 1); // 不得重發
}));
