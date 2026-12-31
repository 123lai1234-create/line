// 揪團 v44 修正（2026-12-31）的測試：
//   node --test test/party27.test.mjs
// 覆蓋兩件站主錄影/截圖回報的問題：
//   1. 「修好的版本他看不到」——管理頁在他手機 webview 裡是舊版
//      快取（還帶 v38 已移除的玩過徽章、玩過沒被篩掉）。Express
//      預設不給 Cache-Control，webview 啟發式快取。修法：party
//      router 所有回應一律 Cache-Control: no-store。
//   2. 「沒劇本圖片」——server 端把關：/api/party-admin/scripts
//      回傳的每筆劇本都應帶 coverUrl 欄位，且種子目錄裡實際有
//      非空封面（圖片本體在 Supabase／原站，實測可達）；選本器
//      拿得到網址就會渲染，剩下的只有舊快取問題（由 1. 解）。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路
// （種子目錄照常植入）。LINE API 用 fetch stub 攔截。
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
const bundleDir = path.join(artifactDir, `.party27-test-dist-${process.pid}`);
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
// 注意：本檔不做 __resetPartyMemory——reset 後種子旗標不重置、目錄
// 會刻意為空（party.ts 註解的測試預期），本檔要驗的正是種子目錄。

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

test("v44：party 頁面回應一律 Cache-Control: no-store（webview 不再吃舊快取）", async () => {
  for (const p of ["/party-admin", "/party"]) {
    const res = await realFetch(`${base}${p}`);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/, `${p} 應帶 no-store`);
    await res.text();
  }
});

test("v44：目錄 API 每筆劇本都帶 coverUrl、且種子目錄實際有封面", async () => {
  const res = await realFetch(`${base}/api/party-admin/scripts?kind=larp`, {
    headers: { cookie },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.scripts) && body.scripts.length > 50, `劇本殺目錄應有種子資料，實際 ${body.scripts?.length}`);
  for (const s of body.scripts) {
    assert.ok("coverUrl" in s, `劇本 ${s.name} 應帶 coverUrl 欄位`);
  }
  const withCover = body.scripts.filter((s) => s.coverUrl && s.coverUrl.startsWith("http"));
  assert.ok(withCover.length > 50, `應有大量劇本帶封面網址，實際 ${withCover.length}`);
});
