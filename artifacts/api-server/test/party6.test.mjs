// 揪團系統 v14 申請審核制（對照缺一角單團頁）的測試：
//   node --test test/party6.test.mjs
// 覆蓋：
//  - 申請 → pending 不佔位；團主「收」→ accepted 佔位；「婉拒」→
//    declined 不佔位且列保留（非刪列）；婉拒後可重新申請。
//  - 重複申請被擋（pending/accepted 都擋）；額滿擋新申請；額滿擋「收」。
//  - 審核 API 沿用 admin session（未登入 401）；重複審核 409。
//  - 通知：申請 → push 團主（帶聯絡/備註）；收 → push 申請者「已被
//    接受」；婉拒 → push 申請者「沒能收你」（LINE API 用 fetch stub）。
//  - 隱私：公開 /g 頁不含聯絡方式；/g roster 只有團主（LIFF uid 或
//    admin session）拿得到，其他人 403；/g 頁面有座位格與分享鈕。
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

// ── fetch stub：只攔 LINE push，其餘走真 fetch（打本機測試 server）──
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
const bundleDir = path.join(artifactDir, `.party6-test-dist-${process.pid}`);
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

test("審核流程：申請 pending 不佔位 → 收 → 佔位；重複審核 409", async () => {
  const ev = await makeEvent({ seatsTotal: 4, seatsTaken: 1 });
  const a = await apply(ev.code, AMIN, "阿明", { contact: "line:aming", note: "我只有一個人", segment: "any" });
  assert.equal(a.status, 200);
  assert.equal(a.body.join.status, "pending");
  assert.equal(a.body.join.segment, "any");
  let cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.headcount, 1); // 只有 seatsTaken
  assert.equal(cur.spotsLeft, 3);
  assert.equal(cur.pendingCount, 1);

  const acc = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(acc.status, 200);
  assert.equal(acc.body.join.status, "accepted");
  cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.headcount, 2);
  assert.equal(cur.spotsLeft, 2);
  assert.equal(cur.pendingCount, 0);

  // 已處理過再按一次 → 409
  const again = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(again.status, 409);
  const decAccepted = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/decline`, { method: "POST" });
  assert.equal(decAccepted.status, 409);
});

test("婉拒：declined 不佔位、列保留；被婉拒者可重新申請", async () => {
  const ev = await makeEvent({ seatsTotal: 3 });
  const a = await apply(ev.code, AMIN, "阿明");
  const dec = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/decline`, { method: "POST" });
  assert.equal(dec.status, 200);
  assert.equal(dec.body.join.status, "declined");
  let cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.joins.length, 1); // 列還在，不是刪掉
  assert.equal(cur.joins[0].status, "declined");
  assert.equal(cur.headcount, 0);
  assert.equal(cur.spotsLeft, 3);

  // 重新申請 → 同一列回到 pending，聯絡/備註更新
  const re = await apply(ev.code, AMIN, "阿明", { note: "這次帶朋友" });
  assert.equal(re.status, 200);
  assert.equal(re.body.already, false);
  assert.equal(re.body.join.id, a.body.join.id);
  assert.equal(re.body.join.status, "pending");
  assert.equal(re.body.join.note, "這次帶朋友");
  cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.joins.length, 1);
});

test("額滿擋「收」：accepted 達上限後 pending 的申請收不進來", async () => {
  const ev = await makeEvent({ seatsTotal: 2 });
  const a = await apply(ev.code, AMIN, "阿明");
  const b = await apply(ev.code, BOB, "小寶");
  const c = await apply(ev.code, CAROL, "阿花");
  assert.equal((await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" })).status, 200);
  assert.equal((await adminJson(`/api/party-admin/events/${ev.id}/joins/${b.body.join.id}/accept`, { method: "POST" })).status, 200);
  const third = await adminJson(`/api/party-admin/events/${ev.id}/joins/${c.body.join.id}/accept`, { method: "POST" });
  assert.equal(third.status, 409);
  assert.match(third.body.error, /額滿/);
  const cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.headcount, 2);
  assert.equal(cur.joins.find((j) => j.lineUserId === CAROL).status, "pending");
});

test("審核 API 未登入 → 401；不存在的 join → 404", async () => {
  const ev = await makeEvent();
  const a = await apply(ev.code, AMIN, "阿明");
  const noAuth = await realFetch(`${base}/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(noAuth.status, 401);
  const missing = await adminJson(`/api/party-admin/events/${ev.id}/joins/nope/accept`, { method: "POST" });
  assert.equal(missing.status, 404);
});

test("通知：申請 push 團主（帶聯絡/備註）；收 → 推申請者；婉拒 → 推申請者", async () => {
  const ev = await makeEvent();
  const a = await apply(ev.code, AMIN, "阿明", { contact: "line:aming", note: "我只有一個人" });
  assert.equal(a.status, 200);
  // 申請通知給團主（v15：第一則 Flex 卡、第二則純文字版承載完整資訊）
  const toOwner = pushCalls.filter((c) => c.to === OWNER);
  assert.equal(toOwner.length, 1);
  assert.equal(toOwner[0].messages[0].type, "flex");
  assert.match(toOwner[0].messages[0].altText, /收到新申請：阿明/);
  assert.match(JSON.stringify(toOwner[0].messages[0].contents), new RegExp(`/g/${ev.code}`));
  assert.match(toOwner[0].messages[1].text, /收到新申請：阿明/);
  assert.match(toOwner[0].messages[1].text, /聯絡：line:aming/);
  assert.match(toOwner[0].messages[1].text, /備註：我只有一個人/);

  pushCalls.length = 0;
  const acc = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(acc.status, 200);
  const toAmin = pushCalls.filter((c) => c.to === AMIN);
  assert.equal(toAmin.length, 1);
  assert.match(toAmin[0].messages[0].text, /你申請的《龍宴》已被接受/);
  assert.match(toAmin[0].messages[0].text, /記得準時到/);

  const b = await apply(ev.code, BOB, "小寶");
  pushCalls.length = 0;
  const dec = await adminJson(`/api/party-admin/events/${ev.id}/joins/${b.body.join.id}/decline`, { method: "POST" });
  assert.equal(dec.status, 200);
  const toBob = pushCalls.filter((c) => c.to === BOB);
  assert.equal(toBob.length, 1);
  assert.match(toBob[0].messages[0].text, /這次沒能收你/);
  assert.match(toBob[0].messages[0].text, /歡迎下次再來/);
});

test("隱私：公開 /g 頁不含聯絡方式；roster 只有團主拿得到", async () => {
  const ev = await makeEvent();
  const a = await apply(ev.code, AMIN, "阿明", { contact: "line:aming-secret", note: "note-secret-456" });
  await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });

  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  // v20：照範本，訪客頁沒有團員名單——已加入者暱稱也不公開（v16 時
  // 只藏聯絡/備註、暱稱公開；v20 起名單整段只有主揪看得到）。
  assert.doesNotMatch(page, /阿明/);
  assert.doesNotMatch(page, /aming-secret/); // 聯絡方式絕不出現
  assert.doesNotMatch(page, /note-secret-456/); // 備註也不公開

  const stranger = await realFetch(`${base}/g/${ev.code}/roster?uid=${BOB}`);
  assert.equal(stranger.status, 403);
  const noUid = await realFetch(`${base}/g/${ev.code}/roster`);
  assert.equal(noUid.status, 403);
  const ownerView = await realFetch(`${base}/g/${ev.code}/roster?uid=${OWNER}`);
  assert.equal(ownerView.status, 200);
  const ownerBody = await ownerView.json();
  assert.equal(ownerBody.event.joins[0].contact, "line:aming-secret");
  const byCookie = await realFetch(`${base}/g/${ev.code}/roster`, { headers: { cookie } });
  assert.equal(byCookie.status, 200);
});

test("/g 頁 v20 版面（照範本 que1go）：日期大字、缺 X 人、座位方格、價格、分享 sheet、問主揪", async () => {
  const ev = await makeEvent({ seatsTotal: 6, seatsTaken: 2, fee: 750 });
  const a = await apply(ev.code, AMIN, "阿明");
  await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  // v20：日期「M/D」大字與「週X HH:MM」分開元素（範本版式）
  assert.match(page, /2\/14/);
  assert.match(page, /週日 19:00/);
  assert.match(page, /缺 3 人/); // 6 − 2 − 1
  // v20 座位方格：.seatsq 內共 6 格，已佔/空位同外觀（無 .need 區分）
  const seatsSeg = page.slice(page.indexOf('class="seatsq"'), page.indexOf("</div>", page.indexOf('class="seatsq"')));
  assert.equal((seatsSeg.match(/<i/g) ?? []).length, 6);
  assert.doesNotMatch(seatsSeg, /class="need"/);
  assert.match(page, /750 元/);
  // v20 分享 sheet：票券卡＋五動作（LINE群組/其他地方/複製文字/存圖片/存影片）
  assert.match(page, /分享這一團/);
  assert.match(page, /id="shareModal"/);
  assert.match(page, /LINE群組/);
  assert.match(page, /複製文字/);
  assert.match(page, /存圖片/);
  assert.match(page, /存影片/);
  assert.match(page, /這一團/);
  // v20：主揪名單區（報名的人）只在主揪 session 時由 JS 填入；訪客頁
  // 只有容器、沒有任何團員姓名。順序照範本：這一團 → 問主揪。
  assert.match(page, /報名的人/);
  assert.match(page, /問主揪/);
  assert.ok(page.indexOf("這一團") < page.indexOf("問主揪"));
  assert.match(page, /我要加入/);
  // pending 的人不進公開頁也不影響座位方格
  await apply(ev.code, BOB, "小寶");
  const page2 = await (await realFetch(`${base}/g/${ev.code}`)).text();
  assert.doesNotMatch(page2, /小寶/);
  const seatsSeg2 = page2.slice(page2.indexOf('class="seatsq"'), page2.indexOf("</div>", page2.indexOf('class="seatsq"')));
  assert.equal((seatsSeg2.match(/<i/g) ?? []).length, 6);
});

test("LIFF 團主審核端點：身分不符 403；團主可收/婉拒/移除", async () => {
  const ev = await makeEvent({ seatsTotal: 3 });
  const a = await apply(ev.code, AMIN, "阿明");
  const review = (joinId, uid, action) =>
    realFetch(`${base}/g/${ev.code}/joins/${joinId}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lineUserId: uid, action }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const stranger = await review(a.body.join.id, BOB, "accept");
  assert.equal(stranger.status, 403);
  const ok = await review(a.body.join.id, OWNER, "accept");
  assert.equal(ok.status, 200);
  assert.equal(ok.body.join.status, "accepted");

  const b = await apply(ev.code, BOB, "小寶");
  const dec = await review(b.body.join.id, OWNER, "decline");
  assert.equal(dec.status, 200);
  assert.equal(dec.body.join.status, "declined");

  const rm = await review(b.body.join.id, OWNER, "remove");
  assert.equal(rm.status, 200);
  const cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.joins.length, 1);
});

test("v16.3 開團 gate：status 比對 owner、enter 發 session、非站主 403、有 session 直達", async () => {
  const st1 = await (await realFetch(`${base}/party/host/status?uid=${OWNER}`)).json();
  assert.equal(st1.isOwner, true);
  const st2 = await (await realFetch(`${base}/party/host/status?uid=U_STRANGER`)).json();
  assert.equal(st2.isOwner, false);

  const enter = await realFetch(`${base}/party/host/enter?uid=${OWNER}`, { redirect: "manual" });
  assert.equal(enter.status, 302);
  assert.equal(enter.headers.get("location"), "/party-admin");
  assert.match(enter.headers.get("set-cookie") ?? "", /admin_session=/);

  const denied = await realFetch(`${base}/party/host/enter?uid=U_STRANGER`, { redirect: "manual" });
  assert.equal(denied.status, 403);
  const deniedHtml = await denied.text();
  assert.match(deniedHtml, /目前只有站主能開團/);

  const gate = await realFetch(`${base}/party/host`);
  assert.equal(gate.status, 200);
  const gateHtml = await gate.text();
  assert.match(gateHtml, /開團前要先用 LINE 登入/);

  const authed = await realFetch(`${base}/party/host`, { redirect: "manual", headers: { cookie } });
  assert.equal(authed.status, 302);
  assert.equal(authed.headers.get("location"), "/party-admin");
});
