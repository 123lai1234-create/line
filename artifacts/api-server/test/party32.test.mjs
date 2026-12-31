// 揪團 v51（2026-12-31）的測試：
//   node --test test/party32.test.mjs
// 覆蓋：管理頁刪團改兩段式確認（armConfirm），不用原生 confirm()。
// 原生 confirm 在自動化操作下會被自動取消，2026-12-31 刪重複的
// 《第九夜》時實證卡住；改成第一次點變「確定刪除？（無法復原）」、
// 3 秒內再點才真的 DELETE。端點行為不變（party12 已覆蓋 DELETE）。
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
const bundleDir = path.join(artifactDir, `.party32-test-dist-${process.pid}`);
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
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundleDir, { recursive: true, force: true });
});

test("v51：管理頁含兩段式確認 helper", () => {
  assert.ok(adminHtml.includes("function armConfirm("), "應有 armConfirm");
  assert.ok(adminHtml.includes("確定刪除？（無法復原）"), "刪團 armed 文案就位");
  assert.ok(adminHtml.includes("確定徹底刪除？（無法復原）"), "歸檔徹底刪除 armed 文案就位");
});

test("v51：刪團 handler 不再用原生 confirm", () => {
  assert.ok(!adminHtml.includes("確定要刪除《"), "舊 confirm 文案應消失");
  assert.ok(!adminHtml.includes("確定要徹底刪除《"), "舊 confirm 文案應消失");
});
