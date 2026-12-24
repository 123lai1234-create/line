// 垃圾車種子資料中繼(routes/garbage-seed.ts + services/garbage-seed.ts)
// 的測試:  node --test test/garbage-seed.test.mjs
// 重點:寫入驗 x-seed-key(缺/錯 → 401)、基本驗證(非陣列/座標非數字
// → 400)、整批覆蓋寫入、公開讀取 GET /api/garbage-seed.json 的形狀。
// 測試環境沒有 DATABASE_URL,service 會自動退回 in-memory
// (比照 user-locations.ts 的動態 import + try/catch 模式),不打真 DB。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.GARBAGE_SEED_SECRET = "test-seed-key";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// express/drizzle-orm 設 external(bundle 在 artifact 目錄內,靠該目錄的
// node_modules 解析);若連 express 一起打包,其 CJS 依賴(debug→tty)
// 會在 ESM bundle 裡炸 Dynamic require。
const bundlePath = path.join(artifactDir, `.garbage-seed-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export { default } from "./src/routes/garbage-seed.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "drizzle-orm", "@workspace/db"],
  logLevel: "silent",
});
const { default: garbageSeedRouter } = await import(pathToFileURL(bundlePath).href);

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json({ limit: "16mb" }));
  app.use("/api", garbageSeedRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await fs.rm(bundlePath, { force: true });
});

const POINT = { c: "TN", d: "東區", v: "崇德里", n: "崇德路口", la: 22.99, lo: 120.23, r: "1", t: "18:30", t2: null, g: 1, rc: 1, fs: 0 };
const TRUCK = { line: "3", city: "臺南市", la: 22.98, lo: 120.22, time: "18:20" };

async function post(pathname, body, key) {
  const headers = { "content-type": "application/json" };
  if (key !== undefined) headers["x-seed-key"] = key;
  return fetch(`${base}${pathname}`, { method: "POST", headers, body: JSON.stringify(body) });
}

test("GET 初始:空陣列 + 時間戳 null", async () => {
  const res = await fetch(`${base}/api/garbage-seed.json`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.points, []);
  assert.deepEqual(data.trucks, []);
  assert.equal(data.pointsAt, null);
  assert.equal(data.liveAt, null);
});

test("POST points:沒帶密鑰 → 401;密鑰錯 → 401", async () => {
  assert.equal((await post("/api/garbage-seed/points", { points: [POINT] })).status, 401);
  assert.equal((await post("/api/garbage-seed/points", { points: [POINT] }, "wrong-key")).status, 401);
});

test("POST points:驗證失敗 → 400(非陣列、座標非數字、座標超界)", async () => {
  assert.equal((await post("/api/garbage-seed/points", { points: "x" }, "test-seed-key")).status, 400);
  assert.equal(
    (await post("/api/garbage-seed/points", { points: [{ ...POINT, la: "22.9" }] }, "test-seed-key")).status,
    400,
  );
  assert.equal(
    (await post("/api/garbage-seed/points", { points: [{ ...POINT, lo: 200 }] }, "test-seed-key")).status,
    400,
  );
});

test("POST points:正確密鑰寫入 → GET 讀得到 + pointsAt 有值", async () => {
  const res = await post("/api/garbage-seed/points", { points: [POINT] }, "test-seed-key");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, count: 1 });
  const data = await (await fetch(`${base}/api/garbage-seed.json`)).json();
  assert.equal(data.points.length, 1);
  assert.equal(data.points[0].n, "崇德路口");
  assert.equal(typeof data.pointsAt, "number");
});

test("POST points:整批覆蓋(第二次寫入取代第一次)", async () => {
  const p2 = { ...POINT, n: "另一個點", la: 23.0, lo: 120.3 };
  const res = await post("/api/garbage-seed/points", { points: [p2, POINT] }, "test-seed-key");
  assert.equal(res.status, 200);
  const data = await (await fetch(`${base}/api/garbage-seed.json`)).json();
  assert.equal(data.points.length, 2);
  assert.equal(data.points[0].n, "另一個點");
});

test("POST live:驗密鑰 + 寫入 + GET 讀得到", async () => {
  assert.equal((await post("/api/garbage-seed/live", { trucks: [TRUCK] })).status, 401);
  assert.equal(
    (await post("/api/garbage-seed/live", { trucks: [{ ...TRUCK, la: null }] }, "test-seed-key")).status,
    400,
  );
  const res = await post("/api/garbage-seed/live", { trucks: [TRUCK] }, "test-seed-key");
  assert.equal(res.status, 200);
  const data = await (await fetch(`${base}/api/garbage-seed.json`)).json();
  assert.equal(data.trucks.length, 1);
  assert.equal(data.trucks[0].city, "臺南市");
  assert.equal(typeof data.liveAt, "number");
});
