// 揪團 v31 修正（2026-12-31 站主實測）的測試：
//   node --test test/party15.test.mjs
// 覆蓋：/g 頁「問主揪」送出驗證 UX。
//  站主重現：先按了一次空送出跳「請先寫下想問的問題。」，接著打了
//  123，那行舊錯誤不會自己消失（沒有 input 清除），看起來像打了字
//  還被說沒寫；再按送出才換成 LINE 登入錯誤——登入要求要等打完字
//  才知道。根因與修法：
//   1. askText/cmtText 加 input 監聽：一打字就清掉「沒寫」的舊錯誤
//      （clearStaleEmptyHint；未登入時改回登入說明）。
//   2. 問主揪（v20）／留言（v26）身分走 LIFF profile 是既定設計
//      （主揪要知道是誰問的），不改成免登入；改成身分一確定未登入
//      就在欄位旁常駐登入說明（showLoginNotes），按送出直接
//      liff.login()（同申請鈕 v22 作法），不再打完字才連跳錯誤。
//   3. askText placeholder 先講清送出需 LINE 登入（比照 cmtText）。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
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
const bundleDir = path.join(artifactDir, `.party15-test-dist-${process.pid}`);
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

const FUTURE = Date.parse("2027-02-14T19:00:00+08:00");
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

async function makeEvent(over = {}) {
  const res = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "larp",
      title: "龍宴",
      startsAt: FUTURE,
      city: "台北",
      venue: "宮月城",
      fee: 750,
      seatsTotal: 6,
      seatsTaken: 0,
      hostName: "不說",
      ...over,
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).event;
}

test("/g 頁 v31：問主揪 placeholder 先講清需 LINE 登入", async () => {
  const ev = await makeEvent();
  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  assert.match(page, /id="askText"[^>]*placeholder="[^"]*需先用 LINE 登入/);
  // 留言欄原本就有講，兩邊一致
  assert.match(page, /id="cmtText"[^>]*placeholder="[^"]*登入/);
});

test("/g 頁 v31：未登入先常駐登入說明、送出直接帶去登入", async () => {
  const ev = await makeEvent();
  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  // 登入說明文案與常駐顯示函式都在頁面裡
  assert.match(page, /問主揪／留言要用 LINE 登入（主揪要知道是誰問的）/);
  assert.match(page, /function showLoginNotes\(noteText\)/);
  // LIFF 未登入分支：標記可登入＋先顯示說明（不是等送出才講）
  assert.match(page, /liffCanLogin = true;\s*showLoginNotes\(LOGIN_NOTE\)/);
  // LIFF 不可用（init 失敗／未設定）也要先講
  assert.match(page, /showLoginNotes\(LINE_ONLY_NOTE\)/);
  // 問主揪與留言的未登入送出路徑：LIFF 可用就直接帶去登入
  // （v37 起走 liffLogin() helper，帶 redirectUri 回本頁，見 party20）
  const loginCalls = page.match(/if \(liffCanLogin\) \{ liffLogin\(\); return; \}/g) ?? [];
  assert.ok(loginCalls.length >= 2, `問主揪與留言兩條路徑都要能直接帶去登入，實際 ${loginCalls.length} 處`);
});

test("/g 頁 v31：一打字就清掉「沒寫」的舊錯誤（問主揪＋留言都綁）", async () => {
  const ev = await makeEvent();
  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  assert.match(page, /function clearStaleEmptyHint\(ta, hint, emptyMsg\)/);
  assert.match(page, /clearStaleEmptyHint\(document\.getElementById\("askText"\), askHint, "請先寫下想問的問題。"\)/);
  assert.match(page, /clearStaleEmptyHint\(document\.getElementById\("cmtText"\), cmtHint, "請先寫下留言內容。"\)/);
  // 清掉後未登入要改回登入說明、已登入才清空
  assert.match(page, /hint\.textContent = \(!profile && loginNoteText\) \? loginNoteText : "";/);
});

test("問主揪端點回歸：有內容可存、空內容 400", async () => {
  const ev = await makeEvent();
  const ok = await realFetch(`${base}/g/${ev.code}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: "U_ASKER", displayName: "阿問", text: "123" }),
  });
  assert.equal(ok.status, 200);
  const empty = await realFetch(`${base}/g/${ev.code}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: "U_ASKER", displayName: "阿問", text: "  " }),
  });
  assert.equal(empty.status, 400);
});
