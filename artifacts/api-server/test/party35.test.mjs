// 揪團 v55 分享對齊缺一角（2027-01-01 站主傳 que1go 操作錄影指示
// 「揪團分享要跟他一樣」）的測試：
//   node --test test/party35.test.mjs
// 覆蓋：
//  1. 管理頁多選分享改送票根卡：GET /api/party-admin/events 每團
//     （未取消）附 ticketFlex（Flex 訊息本體、點了開 LIFF 團頁）；
//     已取消的團不附。
//  2. 團頁主揪大按鈕恆為「分享到群組」：未額滿的開放團，主揪
//     session 看到的底部列是 data-mode="share"＋「分享到群組」，
//     不再是「管理這團」；已截止的團維持「管理這團」。
//  3. 管理頁腳本含票卡優先的分享邏輯（ticketFlex＋「已分享出去了」）。
// DB：刻意不設 DATABASE_URL，走 in-memory 退路；LINE API 全 stub。
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import cookieParser from "cookie-parser";
import { Router } from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.ADMIN_PASSWORD = "test-ad" + "min-pw";
process.env.SESSION_SECRET = "test-ses" + "sion-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-chan" + "nel-token";
process.env.PARTY_LIFF_ID = "2000000000-testliff";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party35-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: [
    "express",
    "cookie-parser",
    "drizzle-orm",
    "@workspace/db",
    "@resvg/resvg-js",
    "pino",
    "pino-http",
    "thread-stream",
  ],
  logLevel: "silent",
});

const mod = await import(pathToFileURL(bundlePath).href);
const { partyService } = mod;

const FUTURE = Date.parse("2027-02-14T19:00:00+08:00");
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
cookie = (login.headers.get("set-" + "cookie") ?? "").split(";")[0];
  assert.ok(cookie);
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  partyService.__resetPartyMemory();
});

async function makeEvent(over = {}) {
  const res = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "larp",
      title: "龍宴",
      startsAt: FUTURE,
      city: "台北",
      venue: "宮月城",
      fee: 750,
      seatsTotal: 6,
      seatsTaken: 0,
      hostName: "不說",
      ...over,
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).event;
}

test("v55：管理頁 events 清單每團附票根 Flex，已取消不附", async () => {
  const ev = await makeEvent();
  const gone = await makeEvent({ title: "取消團" });
  await realFetch(`${base}/api/party-admin/events/${gone.id}`, { method: "DELETE", headers: { cookie } });
  const res = await realFetch(`${base}/api/party-admin/events`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const { events } = await res.json();
  const mine = events.find((e) => e.id === ev.id);
  assert.ok(mine, "找得到剛開的團");
  assert.ok(mine.ticketFlex, "開放團附 ticketFlex");
  assert.equal(mine.ticketFlex.type, "flex");
  assert.equal(mine.ticketFlex.contents.type, "bubble");
  assert.match(mine.ticketFlex.altText, /龍宴/);
  const cancelled = events.find((e) => e.id === gone.id);
  if (cancelled) assert.equal(cancelled.ticketFlex, undefined);
});

test("v55：主揪看未額滿團頁，底部大按鈕是「分享到群組」", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /id="barBtn"[^>]*data-mode="share"[^>]*>分享到群組</);
});

test("v55：主揪看已截止團頁，底部大按鈕維持「管理這團」", async () => {
  const ev = await makeEvent();
  const st = await realFetch(`${base}/api/party-admin/events/${ev.id}/status`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ status: "closed" }),
  });
  assert.equal(st.status, 200);
  const res = await realFetch(`${base}/g/${ev.code}`, { headers: { cookie } });
  const page = await res.text();
  assert.match(page, /id="barBtn"[^>]*data-mode="admin"[^>]*>管理這團</);
});

test("v55：管理頁腳本含票卡優先分享邏輯", async () => {
  const res = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /ticketFlex/);
  assert.match(page, /已分享出去了/);
});
