// 揪團 v58 修正（2027-01-01）的測試：
//   node --test test/party62.test.mjs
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
const bundleDir = path.join(artifactDir, `.party62-test-dist-${process.pid}`);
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

test("v62：/s 詳情頁全幅封面", async () => {
  let scripts = [];
  for (let i = 0; i < 14; i++) {
    const list = await realFetch(`${base}/api/party-admin/scripts?kind=escape&played=all`, { headers: { cookie } });
    assert.equal(list.status, 200);
    const data = await list.json();
    scripts = data.scripts ?? [];
    if (scripts.length > 0) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  const target = scripts.find((s) => s.coverUrl);
  assert.ok(target, "應有帶封面的密室主題");
  const res = await realFetch(`${base}/s/${target.id}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes(".sp2cov{margin:2px -20px 0}"), "封面應為全幅（負邊距貼齊兩側）");
  assert.ok(html.includes("aspect-ratio:4/3"), "封面比例應為 4:3");
  assert.ok(!html.includes("aspect-ratio:16/10"), "舊 16/10 圓角盒應移除");
  assert.ok(html.includes('class="sp2cov"'), "頁面應有封面區");
});