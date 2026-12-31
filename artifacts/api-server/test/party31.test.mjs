// 揪團 v50（2026-12-31）的測試：
//   node --test test/party31.test.mjs
// 覆蓋兩件站主當晚實證的問題：
//  1. 缺一角開團選到「今天已過的時間」會即擋「這個時間已經過了」；
//     本站 v29 只擋過去的日期，同日已過時間放行 → validateCreateEvent
//     補擋（有確定時間才擋；時間待定的錨點不擋）。
//  2. 慢網路下重複送出開出兩團一模一樣的《第九夜》→ 管理頁完成鈕
//     送出中鎖住防連點。服務層合併試過但會誤併合法的同場加開
//     （party12 留言串回歸），已撤除、並留測試釘住這個決定。
// DB：刻意不設 DATABASE_URL，走 in-memory 退路。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import cookieParser from "cookie-parser";
import { Router } from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.ADMIN_PASSWORD = "test-admin-pw";
process.env.SESSION_SECRET = "test-session-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
process.env.PARTY_LIFF_ID = "2000000000-testliff";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party31-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "cookie-parser", "drizzle-orm", "@workspace/db", "@resvg/resvg-js", "pino", "pino-http", "thread-stream"],
  logLevel: "silent",
});
const mod = await import(pathToFileURL(bundlePath).href);

let server;
let base;
let cookie = "";

before(async () => {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  const api = Router();
  api.use(mod.authRouter);
  api.use(mod.partyAdminRouter);
  app.use("/api", api);
  app.use(mod.partyRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await realFetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-admin-pw" }),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie") ?? "";
  assert.ok(cookie);
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundleDir, { recursive: true, force: true });
});

function payload(over = {}) {
  return {
    type: "larp",
    title: "V50測試團",
    startsAt: Date.now() + 7 * 24 * 3600 * 1000,
    dateText: "",
    timeText: "",
    city: "台北",
    venue: "測試店",
    fee: 0,
    seatsTotal: 6,
    seatsTaken: 3,
    needMale: 0,
    needFemale: 0,
    needAny: 3,
    hostName: "站主",
    ...over,
  };
}

async function create(over) {
  const r = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(payload(over)),
  });
  return { status: r.status, body: await r.json() };
}

test("v50：今天但時間已過 → 400 擋下", async () => {
  const { status, body } = await create({ title: "V50過去時間團", startsAt: Date.now() - 30 * 60 * 1000 });
  assert.equal(status, 400);
  assert.match(body.error ?? "", /過/);
});

test("v50：時間待定（timeText）用同日錨點不擋", async () => {
  const { status } = await create({ title: "V50時間待定團", startsAt: Date.now() - 30 * 60 * 1000, timeText: "晚上八點" });
  assert.equal(status, 201);
});

test("v50：未來時間正常建立", async () => {
  const { status, body } = await create({ title: "V50未來團" });
  assert.equal(status, 201);
  assert.ok(body.event?.code);
});

test("v50：服務層不合併——連開兩團一模一樣的團是兩團（防 party12 回歸）", async () => {
  // 曾試在 createEvent 做 10 秒防重合併，party12 留言串測試證明會把
  // 合法的同場加開併成一團。防重複送出只靠客戶端鎖按鈕，服務層照建。
  const over = { title: "V50同場加開團", startsAt: Date.now() + 8 * 24 * 3600 * 1000, venue: "加開店" };
  const a = await create(over);
  assert.equal(a.status, 201);
  const b = await create(over);
  assert.equal(b.status, 201);
  assert.notEqual(a.body.event.code, b.body.event.code, "兩次建立應是兩團");
  const list = await realFetch(`${base}/api/party-admin/events`, { headers: { cookie } });
  const lb = await list.json();
  const mine = (lb.events ?? []).filter((e) => e.title === "V50同場加開團");
  assert.equal(mine.length, 2, "清單裡應有兩團");
});

test("v50：不同標題同時間同地點 → 照常建第二團（防重不誤殺）", async () => {
  const startsAt = Date.now() + 9 * 24 * 3600 * 1000;
  const a = await create({ title: "V50甲團", startsAt, venue: "同場店" });
  const b = await create({ title: "V50乙團", startsAt, venue: "同場店" });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.notEqual(a.body.event.code, b.body.event.code);
});

test("v50：管理頁完成鈕有送出中鎖定", async () => {
  const page = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const html = await page.text();
  assert.ok(html.includes("建立中…"), "送出時按鈕應顯示建立中");
  assert.ok(html.includes('if ($("createBtn").disabled) return;'), "handler 開頭應有防重入");
});
