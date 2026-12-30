// 揪團系統 v20（/g 頁照 que1go 範本全頁對齊）的測試：
//   node --test test/party7.test.mjs
// 覆蓋：
//  - 候補（waitlist）：滿團 join → waitlist 不佔位；未滿 join 仍走
//    pending；候補重複 join 被擋；名額騰出後候補者重新 join 轉
//    pending。
//  - 候補通知：主揪移除已收的人（/g review 與 party-admin DELETE
//    兩條路）→ LINE push 第一位候補者；移除 pending 不通知。
//  - 問主揪：POST /g/:code/ask 存題 + push 主揪（帶團名/提問者/
//    內容）；驗證擋爛資料；roster 帶 questions；主揪問自己不 push。
//  - /s 詳情頁（第二階段）：標題組法、空狀態「現在沒有人開這本」；
//    規格列 v21 改範本實測格式（人本 男女比 約時長、類型走連結列）、
//    版面改三分頁；密室詳情頁只列密室團（同名劇本團不混入）。
//    v21 互動（標記/評論/回報）的完整覆蓋在 party8.test.mjs。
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
process.env.LINE_CHANNEL_ACCESS_TOKEN = ["test", "token"].join("-");
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const OWNER = "U_OWNER_TEST";
const AMIN = "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1";
const BOB = "Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2";
const CAROL = "Uccccccccccccccccccccccccccccccc3";
const DAVE = "Uddddddddddddddddddddddddddddddd4";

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
const bundleDir = path.join(artifactDir, `.party7-test-dist-${process.pid}`);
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

async function adminJson(pathname, init = {}) {
  const res = await realFetch(`${base}${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function makeEvent(over = {}) {
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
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
  return res.body.event;
}

async function apply(code, uid, name, extra = {}) {
  const res = await realFetch(`${base}/g/${code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // v22：聯絡方式改必填，helper 預設帶一個（個別案例可覆寫）
    body: JSON.stringify({ lineUserId: uid, displayName: name, contact: "line:test", ...extra }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function fillEvent(ev, uid, name) {
  const a = await apply(ev.code, uid, name, { contact: "line:x" });
  assert.equal(a.status, 200);
  const acc = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(acc.status, 200);
  return a.body.join;
}

test("候補：滿團 join → waitlist 不佔位；未滿仍 pending；候補轉正路徑", async () => {
  const ev = await makeEvent({ seatsTotal: 2, seatsTaken: 1 });
  await fillEvent(ev, AMIN, "阿明"); // 額滿（1 卡位 + 1 收）
  let cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.spotsLeft, 0);

  // 滿團後新 join → 候補，不佔位
  const w = await apply(ev.code, BOB, "小寶", { contact: "line:bob", note: "想候補", waitlist: true });
  assert.equal(w.status, 200);
  assert.equal(w.body.status, "waitlist");
  assert.equal(w.body.join.status, "waitlist");
  cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.headcount, 2);
  assert.equal(cur.spotsLeft, 0);
  assert.equal(cur.waitlistCount, 1);

  // 候補者重複 join → already
  const dup = await apply(ev.code, BOB, "小寶");
  assert.equal(dup.body.already, true);
  assert.equal(dup.body.status, "waitlist");

  // status 端點：myStatus = waitlist、joined false
  const st = await (await realFetch(`${base}/g/${ev.code}/status?uid=${BOB}`)).json();
  assert.equal(st.myStatus, "waitlist");
  assert.equal(st.joined, false);

  // 未滿的團：join 仍是一般申請 pending（不進候補）
  const ev2 = await makeEvent({ seatsTotal: 4 });
  const p = await apply(ev2.code, CAROL, "小卡");
  assert.equal(p.body.status, "pending");
  assert.equal(p.body.join.status, "pending");

  // 名額騰出（主揪移除已收的人）→ 候補者重新 join 轉 pending
  const joins = (await partyService.getEventByCode(ev.code)).joins;
  const accepted = joins.find((j) => j.lineUserId === AMIN);
  await adminJson(`/api/party-admin/events/${ev.id}/joins/${accepted.id}`, { method: "DELETE" });
  const re = await apply(ev.code, BOB, "小寶", { contact: "line:bob" });
  assert.equal(re.body.status, "pending");
  assert.equal(re.body.join.status, "pending");
  cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.waitlistCount, 0);
  assert.equal(cur.pendingCount, 1);
});

test("候補通知：移除已收的人 → push 第一位候補者（/g review 與 admin DELETE 兩路）", async () => {
  // 路徑一：/g review remove
  const ev = await makeEvent({ seatsTotal: 2, seatsTaken: 1 });
  const accJoin = await fillEvent(ev, AMIN, "阿明");
  await apply(ev.code, BOB, "小寶", { contact: "line:bob", waitlist: true });
  await apply(ev.code, CAROL, "小卡", { contact: "line:carol", waitlist: true });
  pushCalls.length = 0;
  const rv = await realFetch(`${base}/g/${ev.code}/joins/${accJoin.id}/review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: OWNER, action: "remove" }),
  });
  assert.equal(rv.status, 200);
  const toBob = pushCalls.filter((c) => c.to === BOB);
  assert.equal(toBob.length, 1); // 只通知第一位候補
  assert.match(toBob[0].messages[0].text, /有名額空出來了/);
  assert.match(toBob[0].messages[0].text, /龍宴/);
  assert.equal(pushCalls.filter((c) => c.to === CAROL).length, 0);

  // 路徑二：party-admin DELETE joins
  const ev2 = await makeEvent({ seatsTotal: 2, seatsTaken: 1 });
  const acc2 = await fillEvent(ev2, AMIN, "阿明");
  await apply(ev2.code, DAVE, "小戴", { contact: "line:dave", waitlist: true });
  pushCalls.length = 0;
  const del = await adminJson(`/api/party-admin/events/${ev2.id}/joins/${acc2.id}`, { method: "DELETE" });
  assert.equal(del.status, 200);
  const toDave = pushCalls.filter((c) => c.to === DAVE);
  assert.equal(toDave.length, 1);
  assert.match(toDave[0].messages[0].text, /有名額空出來了/);

  // 移除候補列本身（非已收）→ 不通知下一位候補
  const ev3 = await makeEvent({ seatsTotal: 2, seatsTaken: 1 });
  await fillEvent(ev3, AMIN, "阿明");
  const w1 = await apply(ev3.code, BOB, "小寶", { contact: "line:bob", waitlist: true });
  assert.equal(w1.body.join.status, "waitlist");
  await apply(ev3.code, CAROL, "小卡", { contact: "line:carol", waitlist: true });
  pushCalls.length = 0;
  const delWl = await adminJson(`/api/party-admin/events/${ev3.id}/joins/${w1.body.join.id}`, { method: "DELETE" });
  assert.equal(delWl.status, 200);
  assert.equal(pushCalls.filter((c) => c.to === CAROL).length, 0);
});

test("問主揪：存題 + push 主揪；驗證；roster 帶 questions；主揪問自己不 push", async () => {
  const ev = await makeEvent();
  const ask = (body) =>
    realFetch(`${base}/g/${ev.code}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const ok = await ask({ lineUserId: AMIN, displayName: "阿明", text: "請問可以帶朋友旁觀嗎？" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.question.text, "請問可以帶朋友旁觀嗎？");
  const toOwner = pushCalls.filter((c) => c.to === OWNER);
  assert.equal(toOwner.length, 1);
  assert.match(toOwner[0].messages[0].text, /《龍宴》有人問主揪/);
  assert.match(toOwner[0].messages[0].text, /阿明/);
  assert.match(toOwner[0].messages[0].text, /可以帶朋友旁觀嗎/);

  // 驗證：缺問題 / 問題太長 / 缺 lineUserId → 400
  assert.equal((await ask({ lineUserId: AMIN, displayName: "阿明" })).status, 400);
  assert.equal((await ask({ lineUserId: AMIN, displayName: "阿明", text: "長".repeat(501) })).status, 400);
  assert.equal((await ask({ displayName: "阿明", text: "嗨" })).status, 400);

  // roster（主揪）帶 questions；非主揪 403
  const roster = await (await realFetch(`${base}/g/${ev.code}/roster?uid=${OWNER}`)).json();
  assert.equal(roster.questions.length, 1);
  assert.equal(roster.questions[0].displayName, "阿明");
  assert.equal(roster.questions[0].text, "請問可以帶朋友旁觀嗎？");
  assert.equal((await realFetch(`${base}/g/${ev.code}/roster?uid=${BOB}`)).status, 403);

  // 主揪問自己 → 存題但不 push
  pushCalls.length = 0;
  const self = await ask({ lineUserId: OWNER, displayName: "不說", text: "自問自答測試" });
  assert.equal(self.status, 200);
  assert.equal(pushCalls.filter((c) => c.to === OWNER).length, 0);

  // 不存在的團 → 404
  const notFound = await realFetch(`${base}/g/zzzzzzzz/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: AMIN, displayName: "阿明", text: "嗨" }),
  });
  assert.equal(notFound.status, 404);
});

test("/s 詳情頁 v20→v21：標題組法、規格格式、空狀態文案", async () => {
  const sc = await partyService.createScript({
    name: "龍宴", players: 8, genres: "陣營・機制・古風", kind: "larp", city: "台北",
    studio: "宮月城", source: "", coverUrl: "", coverFile: "",
    durationText: "約 5 小時", male: 5, female: 3, intro: "宮廷權謀，一夜定江山。",
  });
  const res = await realFetch(`${base}/s/${sc.id}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  // 標題照範本：《龍宴》8 人劇本殺｜簡介、時長、哪裡玩（尾綴換本站品牌）
  assert.match(html, /<title>《龍宴》8 人劇本殺｜簡介、時長、哪裡玩｜不說揪團<\/title>/);
  // v21 規格列照範本實測格式「N 人本 X 男 Y 女 約 N 小時」（空白分隔；
  // 類型改走標題下方的類型連結列，不再進規格列——v20 的・分隔序斷言
  // 因此改版，判讀依據＝2026-12-31 瀏覽器實測範本 /s 規格列原文）。
  const specSeg = html.slice(html.indexOf('<p class="spec">'), html.indexOf("</p>", html.indexOf('<p class="spec">')));
  const iPlayers = specSeg.indexOf("8 人本");
  const iGender = specSeg.indexOf("5 男 3 女");
  const iDur = specSeg.indexOf("約 5 小時");
  assert.ok(iPlayers >= 0 && iGender > iPlayers && iDur > iGender, specSeg);
  assert.equal(specSeg.includes("陣營"), false, specSeg);
  // 類型連結列在（連 /scripts/<類型>，網址有 encodeURIComponent）
  assert.match(html, /<a href="\/scripts\/[^"]+">陣營<\/a>/);
  // v21 三分頁標籤（揪團／評論／哪裡玩）
  assert.match(html, /data-tab="ev"/);
  assert.match(html, /data-tab="cm"/);
  assert.match(html, /data-tab="pl"/);
  // 沒有團 → 範本空狀態文案（在揪團分頁裡）
  assert.match(html, /現在沒有人開這本/);
  // 開了團 → 出現在缺人團區、連到 /g
  const ev = await makeEvent({ title: "龍宴" });
  const html2 = await (await realFetch(`${base}/s/${sc.id}`)).text();
  assert.match(html2, new RegExp(`/g/${ev.code}`));
  assert.doesNotMatch(html2, /現在沒有人開這本/);
});

test("密室詳情頁：只列密室自己的團，同名劇本團不混入", async () => {
  const sc = await partyService.createScript({
    name: "同名測試", players: 4, genres: "恐怖", kind: "escape", city: "台北",
    studio: "測試密室館", source: "", coverUrl: "", coverFile: "",
    durationText: "約 60 分鐘", male: 0, female: 0, intro: "密室主題介紹文字。",
  });
  const escEv = await makeEvent({ type: "escape", title: "同名測試", venue: "測試密室館" });
  const larpEv = await makeEvent({ type: "larp", title: "同名測試" });
  const html = await (await realFetch(`${base}/s/${sc.id}`)).text();
  assert.match(html, /<title>《同名測試》4 人密室逃脫｜簡介、時長、哪裡玩｜不說揪團<\/title>/);
  assert.match(html, /主題介紹/);
  assert.match(html, /密室主題介紹文字/);
  assert.match(html, new RegExp(`/g/${escEv.code}`));
  assert.doesNotMatch(html, new RegExp(`/g/${larpEv.code}`));
});
