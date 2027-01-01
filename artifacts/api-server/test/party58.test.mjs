// 揪團 v58 修正（2027-01-01）的測試：
//   node --test test/party58.test.mjs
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
const bundleDir = path.join(artifactDir, `.party58-test-dist-${process.pid}`);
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

test("管理頁 v58：LIFF 懶啟動——進頁不 init、點分享鈕才 init", async () => {
  const res = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();

  assert.ok(html.includes("var adminLiffReady = null;"), "adminLiffReady 應初始為 null（不進頁 init）");
  assert.ok(!html.includes("var adminLiffReady = new Promise"), "不得再一進頁就建立 LIFF init promise");
  assert.ok(html.includes("function ensureAdminLiff()"), "應有懶啟動 ensureAdminLiff");
  assert.ok(html.includes("ensureAdminLiff().then(function (ok)"), "分享鈕應改呼叫 ensureAdminLiff()");
  assert.ok(html.includes("shareTargetPicker"), "分享仍走 shareTargetPicker");

  const initCalls = html.match(/liff\.init\(/g) || [];
  assert.equal(initCalls.length, 1, `管理頁 liff.init 應只出現一次（在 ensureAdminLiff 內），實際 ${initCalls.length} 次`);

  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const main = blocks.sort((a, b) => b.length - a.length)[0];
  assert.ok(main && main.length > 1000, "應找到管理頁主 script");
  assert.doesNotThrow(() => new Function(main), "主 script 應可 parse");
});
