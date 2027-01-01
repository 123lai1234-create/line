// 揪團 v64（2027-01-01）的測試：
//   node --test test/party64.test.mjs
// 覆蓋：照 que1go——(1) /party 篩選無團時有「許個願」（wishBtn
// 接 /party/wishes）；(2) 許願 API：POST 存、管理端 GET 看得到、
// 空主題 400；(3) /party 列表下方「想找人一起玩的主題」區
// （高評分、目前沒開團的密室主題）。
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
const bundleDir = path.join(artifactDir, `.party64-test-dist-${process.pid}`);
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

test("v64：許個願＋想找人一起玩的主題", async () => {
  const bad = await realFetch(`${base}/party/wishes`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ themeName: "  " }),
  });
  assert.equal(bad.status, 400, "空主題應 400");

  const ok = await realFetch(`${base}/party/wishes`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ themeName: "不存在的主題", displayName: "測試員" }),
  });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).ok, true);

  const list = await realFetch(`${base}/api/party-admin/wishes`, { headers: { cookie } });
  assert.equal(list.status, 200);
  const wishes = (await list.json()).wishes ?? [];
  assert.ok(wishes.some((w) => w.themeName === "不存在的主題"), "管理端應看得到許願");

  const page = await realFetch(`${base}/party`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes("想找人一起玩的主題"), "/party 應有想找人一起玩的主題區");
  assert.ok(html.includes("wishBtn"), "/party 頁應含許願按鈕接線");
  assert.ok(html.includes("許個願"), "/party 頁應含許個願文案");
});