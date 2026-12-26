// MT5 國際行情中繼(routes/mt5.ts + services/mt5-quotes.ts)的測試:
//   node --test test/mt5.test.mjs
// 重點:寫入驗 x-seed-key(缺/錯 → 401)、env 未設 → 503、基本驗證
// (未知代號、ask<bid、時間不合理 → 400)、寫入後 GET 讀得到、
// 5 分鐘 bucket 的 snapshot 只存一筆、當日變化以當日第一筆 snapshot
// 為基準。測試環境沒有 DATABASE_URL,service 自動退回 in-memory。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.MT5_SEED_SECRET = "test-mt5-key";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.mt5-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export { default } from "./src/routes/mt5.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "cors", "drizzle-orm", "@workspace/db"],
  logLevel: "silent",
});
const { default: mt5Router } = await import(pathToFileURL(bundlePath).href);

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api", mt5Router);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await fs.rm(bundlePath, { force: true });
});

const BUCKET_MS = 5 * 60_000;
// T1 對齊 bucket 起點後 1 秒,確保 T1+60s 仍在同一個 bucket。
const T1 = Math.floor((Date.now() - 12 * 60_000) / BUCKET_MS) * BUCKET_MS + 1000;
const T2 = T1 + BUCKET_MS; // 恰好下一個 bucket
const GOLD1 = { key: "GOLD", symbol: "GOLD", bid: 2000, ask: 2000.4, time: T1 };
const GOLD2 = { key: "GOLD", symbol: "GOLD", bid: 2010, ask: 2010.4, time: T2 };

async function post(pathname, body, key) {
  const headers = { "content-type": "application/json" };
  if (key !== undefined) headers["x-seed-key"] = key;
  return fetch(`${base}${pathname}`, { method: "POST", headers, body: JSON.stringify(body) });
}

test("GET 初始:空清單 + updatedAt null + stale true", async () => {
  const res = await fetch(`${base}/api/mt5-quotes`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.quotes, []);
  assert.equal(data.updatedAt, null);
  assert.equal(data.stale, true);
});

test("POST:沒帶密鑰 → 401;密鑰錯 → 401", async () => {
  assert.equal((await post("/api/mt5-seed", { quotes: [GOLD1] })).status, 401);
  assert.equal((await post("/api/mt5-seed", { quotes: [GOLD1] }, "wrong-key")).status, 401);
});

test("POST:env 未設密鑰 → 503", async () => {
  delete process.env.MT5_SEED_SECRET;
  try {
    assert.equal((await post("/api/mt5-seed", { quotes: [GOLD1] }, "test-mt5-key")).status, 503);
  } finally {
    process.env.MT5_SEED_SECRET = "test-mt5-key";
  }
});

test("POST:驗證失敗 → 400(非陣列、未知代號、ask<bid、時間過舊)", async () => {
  assert.equal((await post("/api/mt5-seed", { quotes: "x" }, "test-mt5-key")).status, 400);
  assert.equal(
    (await post("/api/mt5-seed", { quotes: [{ ...GOLD1, key: "XXX" }] }, "test-mt5-key")).status,
    400,
  );
  assert.equal(
    (await post("/api/mt5-seed", { quotes: [{ ...GOLD1, ask: 1999 }] }, "test-mt5-key")).status,
    400,
  );
  assert.equal(
    (await post("/api/mt5-seed", { quotes: [{ ...GOLD1, time: 123 }] }, "test-mt5-key")).status,
    400,
  );
});

test("POST 正確密鑰寫入 → GET 讀得到,mid/當日基準正確", async () => {
  const res = await post("/api/mt5-seed", { quotes: [GOLD1] }, "test-mt5-key");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, count: 1 });
  const data = await (await fetch(`${base}/api/mt5-quotes`)).json();
  assert.equal(data.quotes.length, 1);
  const q = data.quotes[0];
  assert.equal(q.key, "GOLD");
  assert.equal(q.symbol, "GOLD");
  assert.ok(Math.abs(q.mid - 2000.2) < 1e-9);
  assert.ok(Math.abs(q.dayOpenMid - 2000.2) < 1e-9);
  assert.ok(Math.abs(q.change - 0) < 1e-9);
  assert.equal(q.spark.length, 1);
  assert.equal(data.stale, false);
  assert.equal(typeof data.updatedAt, "number");
});

test("同 bucket 重送不新增 snapshot;跨 bucket 新增且變化對第一筆算", async () => {
  // 同 bucket(T1+60s):價格變了但 snapshot 不應新增
  const sameBucket = { ...GOLD1, bid: 2005, ask: 2005.4, time: T1 + 60_000 };
  assert.equal((await post("/api/mt5-seed", { quotes: [sameBucket] }, "test-mt5-key")).status, 200);
  let data = await (await fetch(`${base}/api/mt5-quotes`)).json();
  assert.equal(data.quotes[0].spark.length, 1);

  // 跨 bucket(T2):新增一筆 snapshot,change 仍以當日第一筆(2000.2)為基準
  assert.equal((await post("/api/mt5-seed", { quotes: [GOLD2] }, "test-mt5-key")).status, 200);
  data = await (await fetch(`${base}/api/mt5-quotes`)).json();
  const q = data.quotes[0];
  assert.equal(q.spark.length, 2);
  assert.ok(Math.abs(q.mid - 2010.2) < 1e-9);
  assert.ok(Math.abs(q.dayOpenMid - 2000.2) < 1e-9);
  assert.ok(Math.abs(q.change - 10) < 1e-9);
  assert.ok(Math.abs(q.changePct - (10 / 2000.2) * 100) < 1e-9);
});

test("多標的:排序照白名單順序(GOLD 在 EURUSD 前)", async () => {
  const eur = { key: "EURUSD", symbol: "EURUSD", bid: 1.08, ask: 1.0802, time: T2 };
  assert.equal((await post("/api/mt5-seed", { quotes: [eur] }, "test-mt5-key")).status, 200);
  const data = await (await fetch(`${base}/api/mt5-quotes`)).json();
  assert.deepEqual(
    data.quotes.map((q) => q.key),
    ["GOLD", "EURUSD"],
  );
});
