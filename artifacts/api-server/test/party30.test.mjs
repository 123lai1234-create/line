// 揪團 v49（2026-12-31）的測試：
//   node --test test/party30.test.mjs
// 覆蓋：管理頁選本格的右上角 ✕（點了是「從目錄刪除」）移除。
// 站主錄影實證：開團選本時誤觸格角 ✕，跳出「要把《LIFE AGAIN
// 歸書》從目錄刪除嗎？」——選本和刪目錄不該共用同一個格子。
// v49 改：格子只負責選本；刪除移到開團預覽區的「從目錄刪除這本」
// （選了目錄劇本才顯示），DELETE 端點本身不變。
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
const bundleDir = path.join(artifactDir, `.party30-test-dist-${process.pid}`);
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
  assert.ok(cookie);
  const page = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(page.status, 200);
  adminHtml = await page.text();
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundleDir, { recursive: true, force: true });
});

test("v49：選本格不再產生 ✕ 刪除鈕", () => {
  assert.ok(!adminHtml.includes('del.className = "tile-del"'), "renderGrid 不應再建立 tile-del 刪除鈕");
  assert.ok(!adminHtml.includes("點目錄格右上角的 ✕"), "舊說明文字應移除");
});

test("v49：刪除改到預覽區「從目錄刪除這本」", () => {
  assert.ok(adminHtml.includes('id="pvDelScript"'), "預覽區應有刪除鈕");
  assert.ok(adminHtml.includes("從目錄刪除這本"), "鈕面文字正確");
  assert.ok(adminHtml.includes("先點選該劇本，再按開團預覽區的"), "新說明文字就位");
});

test("v49：DELETE 端點仍可用（新增→刪除→清單消失）", async () => {
  const created = await realFetch(`${base}/api/party-admin/scripts`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "V49測試刪除本", players: 6, genres: "測試", kind: "larp", city: "", studio: "", coverUrl: "" }),
  });
  assert.equal(created.status, 201);
  const cb = await created.json();
  const id = cb.script?.id;
  assert.ok(id, "新增應回 script.id");
  const del = await realFetch(`${base}/api/party-admin/scripts/${id}`, { method: "DELETE", headers: { cookie } });
  assert.equal(del.status, 200);
  const list = await realFetch(`${base}/api/party-admin/scripts?kind=larp&played=all`, { headers: { cookie } });
  const lb = await list.json();
  assert.ok(!(lb.scripts ?? []).some((s) => s.id === id), "刪除後清單不應再有該本");
});
