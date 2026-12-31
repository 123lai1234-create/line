// 揪團 v40 修正（2026-12-31）的測試：
//   node --test test/party23.test.mjs
// 覆蓋：/g 單團頁在 LINE webview「一直自動上下滑」bug。
// 根因：v22 審核深連結帶 ?focus=<joinId>，applyFocus 在名單渲染後
// 直接讀 location 上的 focus 平滑捲到該筆——但參數從沒被清掉，
// 頁面一旦重載（LINE webview 旋轉螢幕／重進頁面都會整頁重載）
// 就再捲一次，重載回頂端→自動捲下去→又重載，來回交替（站主
// 2026-12-31 錄影實證，畫面含旋轉中的橫向頁面與 LIFF 入口網址
// 列來回跳）。修法比照 v36 ?share=1：進頁先把 focus 記下並用
// history.replaceState 從網址清掉（query 與 LIFF 子路徑 pathname
// 兩種形式都清），applyFocus 改吃消費好的 focusIntent、不再讀
// location——同一次開啟只捲一次，重載後不再自動捲；高亮＋捲動
// 功能本身保留。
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
const bundleDir = path.join(artifactDir, `.party23-test-dist-${process.pid}`);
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

async function makeEvent(overrides = {}) {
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
      ...overrides,
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.event;
}

test("/g 頁 v40：進頁先消費 ?focus 參數（記下＋replaceState 清掉），applyFocus 不再讀 location", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();

  // 消費區塊存在：focusIntent 在 IIFE 前段就解析並存起來
  assert.ok(html.includes('var focusIntent = "";'), "應有 focusIntent 消費區塊");
  assert.ok(html.includes('fp.get("focus")'), "應從 query 解析 focus");
  assert.ok(html.includes('fp.delete("focus")'), "應把 focus 從 query 清掉");
  assert.ok(
    html.includes('history.replaceState(null, "", fPath + (fqs ? "?" + fqs : "") + location.hash)'),
    "清參數應走 history.replaceState（不重載、網址變乾淨）",
  );
  // LIFF 子路徑形式（focus= 在 pathname）也要清回乾淨路徑
  assert.ok(html.includes('fPath.indexOf("focus=")'), "應處理 pathname 形式的 focus=");
  assert.ok(html.includes('fPath.slice(0, fAt)'), "pathname 形式應切掉 focus 段");

  // applyFocus 改吃 focusIntent，舊的「每次讀 location」解析必須消失
  assert.ok(html.includes("CSS.escape(focusIntent)"), "applyFocus 應以 focusIntent 找該筆");
  assert.ok(
    !html.includes('new URLSearchParams(location.search).get("focus")'),
    "applyFocus 不得再直接讀 location 的 focus（重載會重複觸發捲動）",
  );

  // 功能保留：找到該筆仍高亮＋平滑捲入畫面
  assert.ok(html.includes('row.classList.add("focus")'), "focus 高亮應保留");
  assert.ok(
    html.includes('row.scrollIntoView({ block: "center", behavior: "smooth" });'),
    "捲到該筆的行為應保留（同一次開啟只捲一次）",
  );

  // 消費順序：focusIntent 區塊要在 applyFocus 定義之前（進頁先清參數）
  const consumeAt = html.indexOf('var focusIntent = "";');
  const applyAt = html.indexOf("function applyFocus()");
  assert.ok(consumeAt > -1 && applyAt > -1 && consumeAt < applyAt, "消費區塊應在 applyFocus 之前");

  // v36 ?share=1 的消費邏輯不能被弄壞（同頁共存）
  assert.ok(html.includes('sp.get("share")'), "?share=1 消費邏輯應保留");
  assert.ok(html.includes("var shareIntent = false;"), "shareIntent 應保留");

  // 主 script 必須能被 JS 引擎 parse（party.ts 是 TS template literal，
  // 跳脫寫錯一格就會讓整段 script 變 SyntaxError、全頁功能停擺；
  // 字串斷言抓不到這種錯，這裡真的編譯一次）
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const main = scripts.find((s) => s.includes("liff.init"));
  assert.ok(main, "應找得到含 liff.init 的主 script");
  assert.doesNotThrow(() => new Function(main), "主 script 應可 parse");
});
