// 揪團 v57 修正（2027-01-01）的測試：
//   node --test test/party57.test.mjs
// 覆蓋：/g 單團頁帶意圖深連結（?share／?focus）的自動 LIFF init
// 加一次性防護。根因：站主 2027-01-01 19:17 錄影實證 v56 後仍跳
// ——帶 ?focus 的審核深連結一進頁自動 init，LIFF 登入流程把整頁
// 丟去 access.line.me、再經站根 shim 帶回同一條 ?focus 連結，
// 第二次進頁又自動 init，網址列每秒來回跳、无限重載。修法：
// 同一分頁 60 秒內只自動試一次（sessionStorage 旗標＋
// localStorage 時間戳雙保險）；跳過時改由點按鈕 init；登入成功
// 後清除標記，之後的深連結仍可自動 init。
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
const bundleDir = path.join(artifactDir, `.party57-test-dist-${process.pid}`);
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

test("/g 頁 v57：意圖自動 init 有一次性防護、登入成功清除標記", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();

  // v56 的自動啟動條件保留
  assert.ok(html.includes("if (shareIntent || focusIntent)"), "自動啟動仍只限帶意圖深連結");
  assert.ok(html.includes("initLiff(false);"), "第一次仍自動 init");

  // v57 一次性防護：旗標 key 依團代碼、session＋local 雙保險、60 秒窗口
  assert.ok(html.includes('var autoKey = "partyLiffAuto:" + cfg.code;'), "應有一次性旗標 key");
  assert.ok(html.includes("sessionStorage.getItem(autoKey)"), "應先查 sessionStorage 旗標");
  assert.ok(html.includes("localStorage.getItem(autoKey)"), "應有 localStorage 時間戳備援");
  assert.ok(html.includes("60000"), "備援窗口應為 60 秒");
  assert.ok(html.includes("var autoTried = false;"), "應有 autoTried 判斷");

  // 登入成功後清除標記（session＋local 都清）
  assert.ok(html.includes('sessionStorage.removeItem("partyLiffAuto:" + cfg.code)'), "登入成功應清 session 旗標");
  assert.ok(html.includes('localStorage.removeItem("partyLiffAuto:" + cfg.code)'), "登入成功應清 local 時間戳");

  // liff.init 仍只在 initLiff 內出現一次
  const initCalls = html.match(/liff\.init\(\{ liffId: cfg\.liffId \}\)/g) || [];
  assert.equal(initCalls.length, 1, `liff.init 應只出現一次，實際 ${initCalls.length} 次`);

  // 主 script 必須可 parse
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const main = blocks.sort((a, b) => b.length - a.length)[0];
  assert.ok(main && main.length > 1000, "應找到 /g 主 script");
  assert.doesNotThrow(() => new Function(main), "主 script 應可 parse");
});
