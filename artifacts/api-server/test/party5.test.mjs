// 揪團系統 v6（LINE 通知對齊＋主揪自加入修正）的測試：
//   node --test test/party5.test.mjs
// 覆蓋：
//  - 加好友歡迎訊息的揪團段（partyWelcomeMessage）：看團/開團兩連結、
//    異動通知說明、開團限主揪註明。
//  - 主揪本人自加入（bug 修正）：bot postback 路徑回「這是你開的團，
//    不用報名」、不建 join row、不推通知；web /g join 路徑同樣擋下
//    （409）。一般人加入、重複加入的既有行為不變。
//  - 改時間（reschedule）：startsAt 更新；push 只推給有 lineUserId 的
//    報名者（空 userId 跳過並計 skipped），站主收到完成通知。
//  - 取消整團（cancel）：先通知後歸檔（v26 改版），/g 顯示已取消。
//  - 移除單筆報名（removeJoin）：人數即時重算、404/401。
// LINE API 用 fetch stub 攔截（profile/push），本機 HTTP 走真 fetch。
// DB：刻意不設 DATABASE_URL，走 in-memory 退路。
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
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;
delete process.env.PUBLIC_URL;

const OWNER = "U_OWNER_TEST";
const AMIN = "U_AMIN";
const BOB = "U_BOB";

// ── fetch stub：LINE API 攔截，本機（127.0.0.1）放行真 fetch ──────
const realFetch = globalThis.fetch;
const pushCalls = [];
const PROFILE_NAMES = { [AMIN]: "阿明", [BOB]: "小寶", [OWNER]: "不說" };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
  if (u.startsWith("https://api.line.me/v2/bot/profile/")) {
    const uid = decodeURIComponent(u.slice("https://api.line.me/v2/bot/profile/".length));
    const name = PROFILE_NAMES[uid];
    if (!name) return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
    return Response.json({ displayName: name, userId: uid });
  }
  if (u === "https://api.line.me/v2/bot/message/push") {
    pushCalls.push(JSON.parse(init?.body ?? "{}"));
    return Response.json({});
  }
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return new Response("", { status: 404, headers: { "Content-Type": "text/plain" } });
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party5-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as partyPublicRouter } from "./src/routes/party-public.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n' +
      'export { partyJoinReply, partyWelcomeMessage } from "./src/lib/services/party-bot.ts";\n',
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
const { partyService, partyJoinReply, partyWelcomeMessage } = mod;

const FUTURE = Date.parse("2027-02-14T19:00:00+08:00");
const LATER = Date.parse("2027-02-21T20:30:00+08:00");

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
  api.use(mod.partyPublicRouter);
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

async function adminJson(pathname, init = {}) {
  const res = await realFetch(`${base}${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function makeEvent(over = {}) {
  return partyService.createEvent({
    type: "larp",
    title: "龍宴",
    startsAt: FUTURE,
    city: "台北",
    venue: "謀殺衛斯理天祥館",
    fee: 800,
    seatsTotal: 6,
    seatsTaken: 0,
    needNote: "",
    needMale: 0,
    needFemale: 0,
    needAny: 0,
    canCrossdress: false,
    beginnerOk: false,
    roleNote: "",
    contactNote: "",
    coverUrl: "",
    hostName: "不說",
    ...over,
  });
}

function textOf(msgs) {
  return (msgs ?? []).map((m) => m.text ?? "").join("\n");
}

test("歡迎訊息揪團段：兩連結＋異動通知說明＋開團限主揪", () => {
  const msg = partyWelcomeMessage();
  assert.equal(msg.type, "text");
  assert.match(msg.text, /劇本殺/);
  assert.match(msg.text, /https:\/\/line-bot-api-sxhz\.onrender\.com\/party\n/);
  assert.match(msg.text, /https:\/\/line-bot-api-sxhz\.onrender\.com\/party-admin/);
  assert.match(msg.text, /限主揪本人/);
  assert.match(msg.text, /改時間或取消/);
  assert.match(msg.text, /通知你/);
});

test("主揪自加入（bot）：回專屬訊息、不建 row、不推通知", async () => {
  const ev = await makeEvent({ seatsTaken: 3 });
  const msgs = await partyJoinReply(ev.code, OWNER);
  const text = textOf(msgs);
  assert.match(text, /這是你開的團，不用報名/);
  assert.match(text, /目前 3\/6 人，還缺 3 人/);
  const after = await partyService.getEventByCode(ev.code);
  assert.equal(after.joins.length, 0);
  assert.equal(pushCalls.length, 0);
});

test("一般人申請（bot）照常＋重複申請照常被擋", async () => {
  const ev = await makeEvent();
  const msgs = await partyJoinReply(ev.code, AMIN);
  assert.match(textOf(msgs), /申請已送出/);
  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].to, OWNER);
  const again = await partyJoinReply(ev.code, AMIN);
  assert.match(textOf(again), /你已經申請了/);
  const after = await partyService.getEventByCode(ev.code);
  assert.equal(after.joins.length, 1);
  assert.equal(after.joins[0].status, "pending");
  assert.equal(pushCalls.length, 1);
});

test("主揪自加入（web /g join）：409 擋下；一般人照常", async () => {
  const ev = await makeEvent();
  const ownerTry = await realFetch(`${base}/g/${ev.code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: OWNER, displayName: "不說", contact: "line:owner" }),
  });
  assert.equal(ownerTry.status, 409);
  const ownerBody = await ownerTry.json();
  assert.match(ownerBody.error, /不用報名/);
  let after = await partyService.getEventByCode(ev.code);
  assert.equal(after.joins.length, 0);

  const ok = await realFetch(`${base}/g/${ev.code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: BOB, displayName: "小寶", contact: "line:bob" }),
  });
  assert.equal(ok.status, 200);
  after = await partyService.getEventByCode(ev.code);
  assert.equal(after.joins.length, 1);
});

test("改時間：更新＋只通知有 userId 的報名者＋站主完成通知", async () => {
  const created = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "龍宴", startsAt: FUTURE, city: "台北",
      venue: "謀殺衛斯理天祥館", fee: 800, seatsTotal: 6, needAny: 4, hostName: "不說",
    }),
  });
  assert.equal(created.status, 201);
  const ev = created.body.event;
  // v14：異動只通知已被收（accepted）的成員——先申請再由團主收下兩人
  const j1 = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明" });
  const j2 = await partyService.joinEvent(ev.code, { lineUserId: "", displayName: "網頁訪客" });
  await partyService.acceptJoin(ev.id, j1.join.id);
  await partyService.acceptJoin(ev.id, j2.join.id);
  pushCalls.length = 0;

  const bad = await adminJson(`/api/party-admin/events/${ev.id}/reschedule`, {
    method: "POST",
    body: JSON.stringify({ startsAt: "明晚" }),
  });
  assert.equal(bad.status, 400);

  // v29：改時間也不能改到過去日期
  const pastBad = await adminJson(`/api/party-admin/events/${ev.id}/reschedule`, {
    method: "POST",
    body: JSON.stringify({ startsAt: Date.parse("2020-01-01T19:00:00+08:00") }),
  });
  assert.equal(pastBad.status, 400);
  assert.match(pastBad.body.error, /過去/);

  const res = await adminJson(`/api/party-admin/events/${ev.id}/reschedule`, {
    method: "POST",
    body: JSON.stringify({ startsAt: LATER }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.event.startsAt, LATER);
  assert.equal(res.body.notify.notified, 1);
  assert.equal(res.body.notify.skipped, 1);
  const toAmin = pushCalls.filter((c) => c.to === AMIN);
  assert.equal(toAmin.length, 1);
  assert.match(toAmin[0].messages[0].text, /《龍宴》時間改為 /);
  assert.match(toAmin[0].messages[0].text, new RegExp(partyService.formatWhen(LATER).replace(/\//g, "\\/")));
  const toOwner = pushCalls.filter((c) => c.to === OWNER);
  assert.equal(toOwner.length, 1);
  assert.match(toOwner[0].messages[0].text, /已通知 1 位報名者/);
  assert.ok(pushCalls.every((c) => c.to !== ""));

  const missing = await adminJson("/api/party-admin/events/nope/reschedule", {
    method: "POST",
    body: JSON.stringify({ startsAt: LATER }),
  });
  assert.equal(missing.status, 404);
  const noAuth = await realFetch(`${base}/api/party-admin/events/${ev.id}/reschedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ startsAt: LATER }),
  });
  assert.equal(noAuth.status, 401);
});

test("取消整團：先通知後歸檔（v26 改版，舊版是刪除），/g 顯示已取消", async () => {
  const ev = await makeEvent();
  const j1 = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明" });
  await partyService.acceptJoin(ev.id, j1.join.id);
  pushCalls.length = 0;

  const res = await adminJson(`/api/party-admin/events/${ev.id}/cancel`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.notify.notified, 1);
  const toAmin = pushCalls.filter((c) => c.to === AMIN);
  assert.equal(toAmin.length, 1);
  assert.match(toAmin[0].messages[0].text, /《龍宴》已取消/);
  const toOwner = pushCalls.filter((c) => c.to === OWNER);
  assert.equal(toOwner.length, 1);
  assert.match(toOwner[0].messages[0].text, /已取消，已通知 1 位報名者/);

  // v26：取消改歸檔不刪除——/g 仍開得到、顯示「已取消」；名單保留。
  const g = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(g.status, 200);
  const gHtml = await g.text();
  assert.match(gHtml, /已取消/);
  const kept = await partyService.getEventByCode(ev.code);
  assert.equal(kept.status, "cancelled");
  assert.equal(kept.joins.length, 1);
  const again = await adminJson(`/api/party-admin/events/${ev.id}/cancel`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(again.status, 404);
});

test("移除單筆報名：人數重算、404、401", async () => {
  const ev = await makeEvent();
  const joined = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明" });
  assert.equal(joined.kind, "joined");
  const joinId = joined.join.id;
  // v14：申請 pending 不佔位；團主收下後 headcount 才 +1
  let cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.headcount, 0);
  await partyService.acceptJoin(ev.id, joinId);
  cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.headcount, 1);

  const noAuth = await realFetch(`${base}/api/party-admin/events/${ev.id}/joins/${joinId}`, { method: "DELETE" });
  assert.equal(noAuth.status, 401);

  const res = await adminJson(`/api/party-admin/events/${ev.id}/joins/${joinId}`, { method: "DELETE" });
  assert.equal(res.status, 200);
  assert.equal(res.body.event.joins.length, 0);
  assert.equal(res.body.event.headcount, 0);
  cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.joins.length, 0);

  const again = await adminJson(`/api/party-admin/events/${ev.id}/joins/${joinId}`, { method: "DELETE" });
  assert.equal(again.status, 404);
});

test("劇本專屬頁 /s：規格列＋簡介＋哪裡玩得到＋缺人團；不存在 404；列表有翻翻劇本", async () => {
  const sc = await partyService.createScript({
    name: "龍宴", players: 6, genres: "情感・古風", kind: "larp", city: "台北",
    studio: "謀殺衛斯理天祥館", source: "", coverUrl: "", coverFile: "",
    durationText: "約 5 小時", male: 3, female: 3, intro: "一場宮廷宴席上的愛恨情仇。",
  });
  await partyService.createVenue({ name: "謀殺衛斯理天祥館", city: "台北", kind: "larp", district: "中山區", address: "台北市中山區天祥路35號B1", source: "" });
  await makeEvent({ title: "龍宴" });
  const page = await realFetch(`${base}/s/${sc.id}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /《龍宴》/);
  assert.match(html, /6 人本/);
  assert.match(html, /約 5 小時/);
  assert.match(html, /3 男 3 女/);
  assert.match(html, /一場宮廷宴席上的愛恨情仇/);
  // v21 改版（範本實測）：「哪裡玩得到」段改為三分頁的「哪裡玩」分頁、
  // 「這本現在缺人的團」段改為「揪團」分頁，舊標題文字不再出現；
  // 店家地址與缺人團連結仍在頁面（分頁面板）內。
  assert.match(html, /哪裡玩/);
  assert.match(html, /台北市中山區天祥路35號B1/);
  assert.match(html, /data-tab="ev"/);
  assert.match(html, /\/g\//);
  assert.equal((await realFetch(`${base}/s/nope-id`)).status, 404);
  const list = await (await realFetch(`${base}/party`)).text();
  assert.match(list, /翻翻劇本/);
  assert.match(list, new RegExp(`/s/${sc.id}`));
});

test("照 que1go 結構：城市頁/類型頁/店家列表/店家頁", async () => {
  const sc = await partyService.createScript({
    name: "城市測試本", players: 6, genres: "情感・推理", kind: "larp", city: "台北",
    studio: "城市店", source: "", coverUrl: "", coverFile: "",
    durationText: "約 4 小時", male: 3, female: 3, intro: "測試簡介。",
  });
  const v = await partyService.createVenue({ name: "城市店", city: "台北", kind: "larp", district: "大安區", address: "台北市大安區測試路1號", source: "" });
  await makeEvent({ title: "城市測試本", venue: "城市店" });
  const groups = await (await realFetch(`${base}/groups/${encodeURIComponent("台北")}`)).text();
  assert.match(groups, /台北劇本・密室揪團/);
  assert.match(groups, /城市測試本/);
  assert.match(groups, /台北市大安區測試路1號/);
  const genre = await (await realFetch(`${base}/scripts/${encodeURIComponent("情感")}`)).text();
  assert.match(genre, /情感劇本殺/);
  assert.match(genre, /城市測試本/);
  assert.match(genre, /6 人/);
  const stores = await (await realFetch(`${base}/stores/${encodeURIComponent("台北")}`)).text();
  assert.match(stores, /城市店/);
  assert.match(stores, /台北市大安區測試路1號/);
  const store = await (await realFetch(`${base}/store/${v.id}`)).text();
  assert.match(store, /城市店/);
  assert.match(store, /1 款作品/);
  assert.match(store, new RegExp(`/s/${sc.id}`));
  assert.equal((await realFetch(`${base}/store/nope`)).status, 404);
});
