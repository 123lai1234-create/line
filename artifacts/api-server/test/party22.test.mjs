// 揪團 v39 修正（2026-12-31）的測試：
//   node --test test/party22.test.mjs
// 覆蓋：v37 只修了 /g 團頁的登入跳首頁 bug（裸 liff.login() 不帶
// redirectUri → 登入完成預設回 Endpoint URL 站根首頁、路徑被丟掉），
// 同型裸呼叫還留在 /s 劇本頁（needLogin，想玩/玩過/評論共用）、
// /me 頁（登入牆按鈕）、/party/host 開團 gate 頁（登入按鈕）。
// v39 三處一律改 liff.login({ redirectUri: location.href }) 回本頁，
// 並確認登入回來後各頁 init 的後續流程還在（/s 抓 profile 設 uid
// 並 loadState、/me 拿 idToken 打 /me/data、/party/host 比對身分
// 後進 /party/host/enter），不是只回本頁卻斷了流程。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
// LINE API 全用 fetch stub 攔截，不打真 LINE。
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
process.env.ADMIN_PASSWORD = "test-admin-pw";
process.env.SESSION_SECRET = "test-session-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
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
const bundleDir = path.join(artifactDir, `.party22-test-dist-${process.pid}`);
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

let server;
let base;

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
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  partyService.__resetPartyMemory();
});

async function seedScript(name, kind) {
  return partyService.createScript({
    name,
    players: 6,
    genres: "推理",
    kind,
    city: "台北",
    studio: "",
    source: "",
    coverUrl: "",
    coverFile: "",
    durationText: "",
    male: 3,
    female: 3,
    intro: "",
  });
}

function assertLoginReturnsToSamePage(page, label) {
  // 登入呼叫一律帶 redirectUri 指回本頁
  assert.match(
    page,
    /liff\.login\(\{ redirectUri: location\.href \}\)/,
    `${label} 應有帶 redirectUri 回本頁的 liff.login`,
  );
  // 頁面不准再出現裸呼叫 liff.login();（會被丟回站根首頁；
  // 註解裡提到 liff.login() 字樣不算，只抓真的呼叫）
  assert.ok(!/liff\.login\(\);/.test(page), `${label} 不應再有裸呼叫 liff.login();`);
}

test("/s 頁 v39：needLogin 帶 redirectUri 回本頁，init 後續流程（profile→uid→loadState）還在", async () => {
  const sc = await seedScript("登入回頁測試本", "larp");
  const page = await (await realFetch(`${base}/s/${sc.id}`)).text();
  assertLoginReturnsToSamePage(page, "/s 頁");
  // 登入回來後 init 會接著抓 profile 設定 uid 並載入標記狀態
  assert.match(page, /liff\.getProfile\(\)\.then\(function\(p\)\{\s*uid=p\.userId/);
  assert.match(page, /loadState\(\)/);
});

test("/me 頁 v39：登入牆按鈕帶 redirectUri 回本頁，init 後續流程（idToken→/me/data）還在", async () => {
  const page = await (await realFetch(`${base}/me`)).text();
  assertLoginReturnsToSamePage(page, "/me 頁");
  // 登入回來後 init 會接著拿 idToken 載入 /me/data 並 render
  assert.match(page, /fetch\("\/me\/data"/);
});

test("/party/host 頁 v39：登入按鈕帶 redirectUri 回本頁，init 後續流程（身分比對→enter）還在", async () => {
  const page = await (await realFetch(`${base}/party/host`)).text();
  assertLoginReturnsToSamePage(page, "/party/host 頁");
  // 登入回來後 init 會接著比對站主身分、通過後進 enter 發 session
  assert.match(page, /\/party\/host\/status\?uid=/);
  assert.match(page, /\/party\/host\/enter\?uid=/);
});
