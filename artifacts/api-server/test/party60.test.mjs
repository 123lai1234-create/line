// 揪團 v58 修正（2027-01-01）的測試：
//   node --test test/party60.test.mjs
// 覆蓋：管理頁 LIFF 改懶啟動。根因：站主 2027-01-01 20:01 錄影
// 實證——v52 管理頁一進頁就 liff.init，在 LINE 內開管理頁時
// 網址列仍在 access.line.me 與本站之間閃（與 /g v56 同病）。
// 修法：adminLiffReady 保持 null，點了 LINE 分享鈕才透過
// ensureAdminLiff() 第一次 init（只 init 不 login）。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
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
const bundleDir = path.join(artifactDir, `.party60-test-dist-${process.pid}`);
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
  await fs.rm(bundleDir, { recursive: true, force: true });
});

test("v60：密室主題評分＋工作室資料接上 /s 頁", async () => {
  // 種子同步是 async 的，輪詢到目錄非空。
  let scripts = [];
  for (let i = 0; i < 14; i++) {
    const list = await realFetch(`${base}/api/party-admin/scripts?kind=escape&played=all`, { headers: { cookie } });
    assert.equal(list.status, 200);
    const data = await list.json();
    scripts = data.scripts ?? [];
    if (scripts.length > 0) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  assert.ok(scripts.length > 0, "目錄暖機後應有密室主題");

  const target = scripts.find((s) => s.name === "重返地平線" && s.studio === "玩有引力創意工作室");
  assert.ok(target, "目錄應有《重返地平線》（玩有引力創意工作室）");
  assert.ok(target.rating, "應掛上逃脫吧評分");
  assert.equal(target.rating.score, 4.7);
  assert.equal(target.rating.reviews, 1490);

  const rated = scripts.filter((s) => s.rating);
  assert.ok(rated.length >= 100, `應有大量主題掛上評分，實際 ${rated.length}`);

  const res = await realFetch(`${base}/s/${target.id}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("⭐ 4.7"), "/s 頁應顯示 ⭐ 評分");
  assert.ok(html.includes("1,490 則評價"), "/s 頁應顯示評價數");
  assert.ok(html.includes("工作室｜玩有引力創意工作室"), "/s 頁應有工作室區塊");
  assert.ok(html.includes("永興街370號"), "工作室區塊應含場館地址");
});