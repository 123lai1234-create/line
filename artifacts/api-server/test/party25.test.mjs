// 揪團 v42 修正（2026-12-31）的測試：
//   node --test test/party25.test.mjs
// 覆蓋：/g 單團頁 LIFF init 改「需要時才啟動」。
// 根因：站主錄影實證——在 LINE App 外的瀏覽器（一般瀏覽器／App
// 內建瀏覽器）開啟 /g，頁面一載入就跑 liff.init()，SDK 把整頁丟去
// access.line.me 登入，登入態在該環境又留不住，一開頁就被反覆丟
// 去登入頁（站主：「Liff應用」還沒解決）。修法：init 包進
// initLiff(wantLogin) 只准跑一次；人在 LINE App 內（UA 帶 Line/）
// 或帶 ?share／?focus 意圖才進頁自動啟動，其餘環境延後到使用者
// 點申請／候補／送出問題／留言才啟動並直接帶去登入（wantLogin）。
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
delete process.env.RENDER_EXTERNAL_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party25-test-dist-${process.pid}`);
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

beforeEach(() => {
  partyService.__resetPartyMemory();
});

async function adminJson(urlPath, init = {}) {
  const res = await realFetch(`${base}${urlPath}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const FUTURE = Date.now() + 7 * 24 * 3600 * 1000;

async function makeEvent() {
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "第九夜",
      startsAt: FUTURE,
      city: "桃園",
      venue: "A5 Studio",
      fee: 650,
      seatsTotal: 6,
      seatsTaken: 3,
      needAny: 3,
      needFemale: 0,
      needMale: 0,
      hostName: "不說",
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.event;
}

test("/g 頁 v42：liff.init 只在 initLiff 內出現一次，自動啟動有條件、延後啟動有入口", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();

  // init 被包進 initLiff，且整頁只呼叫一次 liff.init
  assert.ok(html.includes("function initLiff(wantLogin)"), "應有 initLiff 包裝");
  assert.ok(html.includes("var liffStarted = false;"), "應有只跑一次的旗標");
  const initCalls = html.match(/liff\.init\(\{ liffId: cfg\.liffId \}\)/g) || [];
  assert.equal(initCalls.length, 1, `liff.init 應只出現一次，實際 ${initCalls.length} 次`);

  // v56：自動啟動條件只剩帶意圖的深連結——LINE 內 UA 自動 init
  // 會觸發 access.line.me 無限跳轉（站主 2027-01-01 錄影實證），
  // 已移除；其餘一律等使用者點需要身分的動作才延後啟動。
  assert.ok(!html.includes("inLineApp"), "不得再以 UA 判斷自動 init（v56 移除）");
  assert.ok(html.includes("if (shareIntent || focusIntent)"), "自動啟動只限帶意圖深連結");
  assert.ok(html.includes("initLiff(false);"), "自動啟動應呼叫 initLiff(false)");

  // 延後啟動：點申請才 init 並直接帶去登入
  assert.ok(html.includes("if (liffWantLogin) { liffLogin(); return; }"), "wantLogin 時 init 完成應直接帶去登入");
  assert.ok(html.includes("if (!liffStarted) { initLiff(true); return; }"), "問主揪／留言送出應能觸發延後 init");

  // 主 script 必須可 parse（包裝不得弄壞語法）
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const main = blocks.sort((a, b) => b.length - a.length)[0];
  assert.ok(main && main.length > 1000, "應找到 /g 主 script");
  assert.doesNotThrow(() => new Function(main), "主 script 應可 parse");
});
