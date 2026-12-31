// 揪團 v37 修正（2026-12-31 站主實測）的測試：
//   node --test test/party20.test.mjs
// 覆蓋兩件站主實測 bug：
//  1. 玩家在一般瀏覽器開 /g 團頁、未登入按「我要加入」→ liff.login()
//     沒帶 redirectUri，LIFF 文件明載預設回到 Endpoint URL（站根
//     首頁），玩家被丟到 donttalk 首頁、回不來、申請送不出去。
//     修法：/g 頁所有登入入口（申請鈕、底部列、問主揪、留言）改走
//     liffLogin() helper，一律 liff.login({ redirectUri: location.href })
//     指回本頁；頁面裡不准再有裸 liff.login()。
//  2. 玩家在團頁留言板留言，主揪完全收不到通知（v26 留言只有存檔
//     ＋公開顯示）。修法：POST /g/:code/comments 成功後 push 一則
//     Flex 卡給站主（notifyOwnerOfComment，比照申請通知樣式，附
//     「去看留言」深連結）；站主本人留言（LIFF 身分或管理頁身分
//     "owner"）不通知自己。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
// LINE API 全用 fetch stub 攔截並記錄 push，不打真 LINE。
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
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token-not-real";
process.env.PARTY_LIFF_ID = "2000000000-testliff";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;

const OWNER = "U_OWNER_TEST";
const realFetch = globalThis.fetch;
const pushCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u === "https://api.line.me/v2/bot/message/push") {
    pushCalls.push(JSON.parse(init?.body ?? "{}"));
    return Response.json({});
  }
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party20-test-dist-${process.pid}`);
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
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.ok(cookie);
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  partyService.__resetPartyMemory();
  pushCalls.length = 0;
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

async function postComment(code, body) {
  return realFetch(`${base}/g/${code}/comments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("/g 頁 v37：登入一律帶 redirectUri 回本頁，無裸 liff.login()", async () => {
  const ev = await makeEvent();
  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  // helper 本體：帶 redirectUri 指回目前頁面
  assert.match(page, /function liffLogin\(\) \{\s*try \{ liff\.login\(\{ redirectUri: location\.href \}\); \} catch \(e\) \{\}\s*\}/);
  // 四個入口都走 helper：申請鈕、底部列、問主揪、留言
  const calls = page.match(/liffLogin\(\);/g) ?? [];
  assert.ok(calls.length >= 4, `登入入口應至少 4 處走 liffLogin()，實際 ${calls.length} 處`);
  // 頁面不准再出現裸呼叫 liff.login();（會被丟回站根首頁；
  // 註解裡提到 liff.login() 字樣不算，只抓真的呼叫）
  assert.ok(!/liff\.login\(\);/.test(page), "/g 頁不應再有裸呼叫 liff.login();");
  // 帶 redirectUri 的呼叫只應出現在 helper 本體一處
  const withUri = page.match(/liff\.login\(\{ redirectUri: location\.href \}\)/g) ?? [];
  assert.equal(withUri.length, 1);
});

test("留言通知：玩家留言 → 站主收到一則 Flex 卡（團名/留言者/內容/團頁鈕）", async () => {
  const ev = await makeEvent();
  const res = await postComment(ev.code, {
    lineUserId: "U_PLAYER1",
    displayName: "阿明",
    pictureUrl: "",
    text: "請問這團新手可以跟嗎？",
    parentId: "",
  });
  assert.equal(res.status, 201);
  assert.equal(pushCalls.length, 1, `應推播 1 則給站主，實際 ${pushCalls.length} 則`);
  const push = pushCalls[0];
  assert.equal(push.to, OWNER);
  const msg = push.messages?.[0];
  assert.equal(msg?.type, "flex");
  assert.match(msg.altText, /《龍宴》收到新留言：阿明：請問這團新手可以跟嗎？/);
  const card = JSON.stringify(msg.contents);
  assert.match(card, /阿明/);
  assert.match(card, /請問這團新手可以跟嗎？/);
  // footer 按鈕：LIFF 深連結回該團頁看留言
  assert.match(card, new RegExp(`liff\\.line\\.me/2000000000-testliff/g/${ev.code}`));
  assert.match(card, /去看留言/);
});

test("留言通知：回覆留言也通知（標示新回覆）", async () => {
  const ev = await makeEvent();
  const first = await postComment(ev.code, {
    lineUserId: "U_PLAYER1",
    displayName: "阿明",
    pictureUrl: "",
    text: "想問停車方便嗎",
    parentId: "",
  });
  assert.equal(first.status, 201);
  const parent = (await first.json()).comment;
  pushCalls.length = 0;
  const reply = await postComment(ev.code, {
    lineUserId: "U_PLAYER2",
    displayName: "小寶",
    pictureUrl: "",
    text: "旁邊有停車場喔",
    parentId: parent.id,
  });
  assert.equal(reply.status, 201);
  assert.equal(pushCalls.length, 1);
  assert.match(pushCalls[0].messages[0].altText, /收到新回覆：小寶：旁邊有停車場喔/);
});

test("留言通知：站主本人留言不通知自己（LIFF 身分與管理頁身分都不推）", async () => {
  const ev = await makeEvent();
  const byLiff = await postComment(ev.code, {
    lineUserId: OWNER,
    displayName: "不說",
    pictureUrl: "",
    text: "主揪補充說明",
    parentId: "",
  });
  assert.equal(byLiff.status, 201);
  const byAdmin = await postComment(ev.code, {
    lineUserId: "owner",
    displayName: "不說（主揪）",
    pictureUrl: "",
    text: "管理頁補充",
    parentId: "",
  });
  assert.equal(byAdmin.status, 201);
  assert.equal(pushCalls.length, 0, `站主自己留言不應推播，實際 ${pushCalls.length} 則`);
});

test("留言照常公開列出（通知不影響既有顯示）", async () => {
  const ev = await makeEvent();
  await postComment(ev.code, {
    lineUserId: "U_PLAYER1",
    displayName: "阿明",
    pictureUrl: "",
    text: "公開看得到的留言",
    parentId: "",
  });
  const list = await (await realFetch(`${base}/g/${ev.code}/comments`)).json();
  assert.equal(list.comments.length, 1);
  assert.equal(list.comments[0].text, "公開看得到的留言");
});
