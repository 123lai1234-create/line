// 揪團 v52（2027-01-01）的測試：
//   node --test test/party33.test.mjs
// 覆蓋：
//  1. 密室類型標籤（v52 定名沉浸式劇場；v54 改照逃脫吧分類：實境解謎
//     獨立成類、密室逃脫與實境解謎分開，標籤集合見該測試）。
//  2. 分享修復：/g 頁用 isApiAvailable 判斷 picker、管理頁接 LIFF
//     （SDK + adminLiffReady），管理頁 LINE 群組鈕走 shareTargetPicker。
//  3. 管理頁文字精簡：🧪 測試說明段移除、評論/留言說明縮短。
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
const bundleDir = path.join(artifactDir, `.party33-test-dist-${process.pid}`);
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
let adminHtml = "";
let gHtml = "";
let escapeTypes = new Set();
let typeByName = new Map();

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

  const page = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(page.status, 200);
  adminHtml = await page.text();

  // 種子同步是 async 的（ensureSyncedForRead 先回空、背景補齊），
  // 輪詢到目錄非空再蒐集（party30 的流程剛好都踩在暖機後）。
  let data = { scripts: [] };
  for (let i = 0; i < 12; i++) {
    const list = await realFetch(`${base}/api/party-admin/scripts?kind=escape&played=all`, { headers: { cookie } });
    assert.equal(list.status, 200);
    data = await list.json();
    if ((data.scripts ?? []).length > 0) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  assert.ok((data.scripts ?? []).length > 0, "目錄暖機後應有劇本");
  for (const s of data.scripts ?? []) {
    if (s.escapeType) {
      escapeTypes.add(s.escapeType);
      typeByName.set(s.name, s.escapeType);
    }
  }

  const created = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "escape",
      title: "第九夜",
      startsAt: Date.now() + 7 * 24 * 3600 * 1000,
      city: "桃園",
      venue: "A5 Studio",
      fee: 650,
      seatsTotal: 6,
      seatsTaken: 3,
      needAny: 3,
      hostName: "不說",
    }),
  });
  assert.equal(created.status, 201);
  const ev = (await created.json()).event;
  const g = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(g.status, 200);
  gHtml = await g.text();
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundleDir, { recursive: true, force: true });
});

test("v52/v54：密室類型照逃脫吧分類——密室逃脫與實境解謎分開", () => {
  const allowed = new Set(["密室逃脫", "實境解謎", "沉浸式劇場", "角色扮演", "活動"]);
  assert.ok(escapeTypes.size > 0, "目錄應有 escapeType");
  for (const t of escapeTypes) assert.ok(allowed.has(t), `不應出現的類型標籤：${t}`);
  // v54：實境解謎獨立成類（不再併入實境遊戲）、沉浸劇場維持站主定名。
  assert.ok(escapeTypes.has("實境解謎"));
  assert.ok(!escapeTypes.has("實境遊戲") && !escapeTypes.has("沉浸劇場"));
  assert.equal(typeByName.get("484懸案"), "密室逃脫");
  assert.equal(typeByName.get("獄門神社"), "沉浸式劇場");
});

test("v52：/g 頁 picker 用 isApiAvailable 判斷、失敗退 LINE 官方分享", () => {
  assert.ok(gHtml.includes('isApiAvailable("shareTargetPicker")'), "/g 應用 isApiAvailable");
  assert.ok(gHtml.includes("openLineShare();"), "picker 失敗應退 line.me 分享");
});

test("v52：管理頁接 LIFF 分享、管理頁文字精簡", () => {
  assert.ok(adminHtml.includes("static.line-scdn.net/liff/edge/2/sdk.js"), "管理頁應載 LIFF SDK");
  assert.ok(adminHtml.includes("adminLiffReady"), "管理頁應有 adminLiffReady");
  assert.ok(adminHtml.includes("shareTargetPicker"), "管理頁分享應走 shareTargetPicker");
  assert.ok(!adminHtml.includes("想測試申請流程"), "🧪 說明段應移除");
  assert.ok(!adminHtml.includes("劇本／密室頁的公開評論（最近 100 筆，新到舊）"), "評論說明應縮短");
  assert.ok(!adminHtml.includes("選「不限」也算選好"), "地區提示應縮短");
});
