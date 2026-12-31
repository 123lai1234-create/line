// 揪團系統 v26（照站主錄影補齊缺一角主揪流程 11 項）的測試：
//   node --test test/party12.test.mjs
// 逐項覆蓋（編號同任務清單）：
//  10 取消歸檔、7 日期/時間待定、6 給成員的話、3 主揪補貼、
//  4 指定角色（既有驗證）、5 私團名稱、1 複製開團、2 分享四路、
//  8 貼上揪團文、9 主揪多選分享/缺額步進、11 /g 留言回覆串。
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
process.env.SESSION_SECRET = "test-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const OWNER = "U_OWNER_TEST";
const AMIN = "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1";
const BOB = "Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2";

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
const bundleDir = path.join(artifactDir, `.party12-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n' +
      'export * as partyOg from "./src/lib/services/party-og.ts";\n' +
      'export * as partyUi from "./src/lib/services/party-ui.ts";\n' +
      'export * as partyPaste from "./src/lib/services/party-paste.ts";\n',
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
  pushCalls.length = 0;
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
      title: "龍宴",
      startsAt: FUTURE,
      city: "台北",
      venue: "宮月城",
      fee: 750,
      seatsTotal: 8,
      seatsTaken: 3,
      needFemale: 2,
      needMale: 1,
      needAny: 2,
      hostName: "不說",
      ...overrides,
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.event;
}

// ── 第 7 項：日期待定／時間待定 ──────────────────────────────
test("7 日期待定：免 startsAt 建立、錨點 +90 天、顯示走文字不露錨點", async () => {
  const before = Date.now();
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "無盡夏的謊言",
      startsAt: 0,
      dateText: "六月假日晚上",
      city: "台北",
      venue: "宮月城",
      fee: 600,
      seatsTotal: 6,
      needAny: 2,
      hostName: "不說",
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const ev = res.body.event;
  assert.equal(ev.dateText, "六月假日晚上");
  assert.ok(ev.startsAt >= before + 89 * 24 * 3600 * 1000, "錨點應為建立日 +90 天");
  // 公開列表列得到（錨點在未來）
  const pub = await partyService.listPublicEvents({});
  assert.ok(pub.some((e) => e.id === ev.id));
  // /g 頁顯示待定文字、不顯示錨點日期
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.match(html, /六月假日晚上/);
  assert.equal(partyService.formatEventWhen(ev), "六月假日晚上");
});

test("7 時間待定：有日期＋timeText，組字用文字；無待定文字缺 startsAt 仍 400", async () => {
  const ev = await makeEvent({ timeText: "晚上七點左右" });
  assert.equal(ev.timeText, "晚上七點左右");
  assert.match(partyService.formatEventWhen(ev), /晚上七點左右$/);
  assert.ok(!partyService.formatEventWhen(ev).includes(":00"));

  const bad = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "壞團", startsAt: 0, city: "台北", venue: "宮月城",
      fee: 0, seatsTotal: 6, needAny: 1, hostName: "不說",
    }),
  });
  assert.equal(bad.status, 400);

  const longText = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "長文字", startsAt: 0, dateText: "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十甲",
      city: "台北", venue: "宮月城", fee: 0, seatsTotal: 6, needAny: 1, hostName: "不說",
    }),
  });
  assert.equal(longText.status, 400);
});

// ── 第 6 項：給成員的話（私密） ──────────────────────────────
test("6 給成員的話：只有 accepted 拿得到，公開頁 HTML 不含、接受 push 不含", async () => {
  const SECRET = "集合在捷運站三號出口";
  const ev = await makeEvent({ memberNote: SECRET });

  // 公開頁 HTML（未登入視角）不得含
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.ok(!html.includes(SECRET), "公開頁 HTML 不得含給成員的話");

  // 無身分 / pending / 婉拒 → status 端點回空
  const anon = await (await realFetch(`${base}/g/${ev.code}/status`)).json();
  assert.equal(anon.memberNote, "");
  const j = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明", contact: "amin" });
  assert.equal(j.kind, "joined");
  const pend = await (await realFetch(`${base}/g/${ev.code}/status?uid=${AMIN}`)).json();
  assert.equal(pend.memberNote, "");

  // 接受 → 拿得到
  await partyService.acceptJoin(ev.id, j.join.id);
  const acc = await (await realFetch(`${base}/g/${ev.code}/status?uid=${AMIN}`)).json();
  assert.equal(acc.memberNote, SECRET);

  // 婉拒者拿不到
  const j2 = await partyService.joinEvent(ev.code, { lineUserId: BOB, displayName: "小鮑", contact: "bob" });
  await partyService.declineJoin(ev.id, j2.join.id);
  const dec = await (await realFetch(`${base}/g/${ev.code}/status?uid=${BOB}`)).json();
  assert.equal(dec.memberNote, "");
});

test("6 接受通知 push 不含給成員的話", async () => {
  const SECRET = "祕密集合暗號藍鯨";
  const ev = await makeEvent({ memberNote: SECRET });
  const j = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明", contact: "amin" });
  pushCalls.length = 0;
  const res = await adminJson(`/api/party-admin/events/${ev.id}/joins/${j.join.id}/accept`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  const toAmin = pushCalls.filter((c) => c.to === AMIN);
  assert.equal(toAmin.length, 1);
  assert.ok(!JSON.stringify(toAmin[0]).includes(SECRET), "接受 push 不得含給成員的話");
});

// ── 第 3 項：主揪補貼 ────────────────────────────────────────
test("3 主揪補貼：金額徽章組字、卡片與 /g 頁出黃標、表單改開關＋金額", async () => {
  assert.equal(partyService.subsidyBadgeText("500"), "↓補貼 500 元");
  assert.equal(partyService.subsidyBadgeText(""), "");
  assert.equal(partyService.subsidyBadgeText("每人補貼 500"), "主揪補貼：每人補貼 500");

  const ev = await makeEvent({ subsidy: "500" });
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.match(html, /↓補貼 500 元/);
  assert.match(html, /tk-sub/);

  // 卡片（server 版組字）出黃標；client 版 HOME_JS 含同組字邏輯
  const card = mod.partyUi.eventCardHtml({
    code: ev.code, title: ev.title, cover: "", main: "劇本", city: "台北",
    venue: "宮月城", priv: false, host: "不說", hostTag: "", ts: ev.startsAt,
    date: "1/16 週六", time: "10:00", m: 1, f: 2, a: 2, spots: 5, total: 8,
    fee: 750, subsidy: "500", type: "larp", full: false,
  });
  assert.match(card, /↓補貼 500 元/);
  assert.match(mod.partyUi.HOME_JS, /↓補貼/);

  const admin = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const adminHtml = await admin.text();
  assert.match(adminHtml, /fSubsidyOn/);
  assert.match(adminHtml, /fSubsidyAmt/);
  assert.match(adminHtml, /pvSubsidy/);
});

// ── 第 4 項：指定角色（既有功能驗證） ────────────────────────
test("4 指定角色：開團帶入 → /g「這一團」區顯示", async () => {
  const ev = await makeEvent({ roleNote: "想玩醫生角" });
  assert.equal(ev.roleNote, "想玩醫生角");
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.match(html, /指定角色/);
  assert.match(html, /想玩醫生角/);
});

// ── 第 5 項：私團名稱 ────────────────────────────────────────
test("5 私團名稱：私團場地的名字在 /g 與卡片顯示（不再只剩「私團」）", async () => {
  const v = await adminJson("/api/party-admin/venues", {
    method: "POST",
    body: JSON.stringify({ name: "阿明家私團", city: "台北", kind: "larp", district: "", address: "", orgType: "private" }),
  });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  const ev = await makeEvent({ venue: "阿明家私團" });
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.match(html, /私團・阿明家私團/);

  const card = mod.partyUi.eventCardHtml({
    code: ev.code, title: ev.title, cover: "", main: "劇本", city: "台北",
    venue: "阿明家私團", priv: true, host: "不說", hostTag: "", ts: ev.startsAt,
    date: "1/16 週六", time: "10:00", m: 1, f: 2, a: 2, spots: 5, total: 8,
    fee: 750, subsidy: "", type: "larp", full: false,
  });
  assert.match(card, /私團・阿明家私團/);
});

// ── 第 1 項：複製成新的一團 ──────────────────────────────────
test("1 複製開團：/g 主揪區有複製連結、管理頁有帶入邏輯與複製鈕", async () => {
  const ev = await makeEvent({ roleNote: "想玩醫生角", subsidy: "300", memberNote: "成員暗號" });
  // /g 頁主揪（admin session）視角有複製連結
  const g = await realFetch(`${base}/g/${ev.code}`, { headers: { cookie } });
  const gHtml = await g.text();
  assert.match(gHtml, /複製成新的一團/);
  assert.ok(gHtml.includes(`/party-admin?copy=${ev.id}`));
  // 訪客視角沒有
  const g2 = await realFetch(`${base}/g/${ev.code}`);
  const g2Html = await g2.text();
  assert.ok(!g2Html.includes("複製成新的一團"));

  const admin = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const adminHtml = await admin.text();
  assert.match(adminHtml, /prefillFromEvent/);
  assert.match(adminHtml, /act-copy/);
  assert.match(adminHtml, /複製開團/);
  // 帶入邏輯含「日期/時間重設」與 copy 參數處理
  assert.match(adminHtml, /日期\/時間請重新選/);
  assert.match(adminHtml, /URLSearchParams\(location\.search\)\.get\("copy"\)/);
});

// ── 第 2 項：分享四路＋票券圖 ─────────────────────────────────
test("2 票券圖端點：1080×405 PNG、未知 code 404", async () => {
  const ev = await makeEvent({ canCrossdress: true });
  const res = await realFetch(`${base}/ticket/${ev.code}.png`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /image\/png/);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47");
  assert.equal(buf.readUInt32BE(16), 1080);
  assert.equal(buf.readUInt32BE(20), 405);
  const nf = await realFetch(`${base}/ticket/zzzzzzzz.png`);
  assert.equal(nf.status, 404);
});

test("2 分享彈窗：四路齊備、複製文字照範本格式、票券網址進 TK", async () => {
  const ev = await makeEvent({ canCrossdress: true });
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  for (const id of ["shLine", "shOther", "shCopy", "shImg", "shVid"]) {
    assert.ok(html.includes(`id="${id}"`), `缺分享鈕 ${id}`);
  }
  assert.match(html, /shareTargetPicker/);
  assert.match(html, /originalContentUrl/);
  // 複製文字格式：《劇名》M/D 週X HH:MM・城市-店家／狀態（可反串）
  const m = html.match(/text:\s*"([^"]+)"/);
  assert.ok(m, "TK.text 存在");
  const d = new Date(ev.startsAt);
  const wd = "日一二三四五六"[d.getDay()];
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  assert.equal(m[1], `《龍宴》${d.getMonth() + 1}/${d.getDate()} 週${wd} ${hhmm}・台北-宮月城／招募中（可反串）`);
  assert.ok(html.includes(`/ticket/${ev.code}.png`));
});

// ── 第 8 項：貼上揪團文 ──────────────────────────────────────
test("8 解析器：兩團分拆、欄位抽取、解析不到留空不硬猜", () => {
  const now = Date.parse("2026-12-01T00:00:00+08:00");
  const text = [
    "《龍宴》1/16 週六 10:00 地點：台北-宮月城 8人本 缺2女1男 費用 750 元",
    "《霧島》2/20 19:30 台中 某桌遊店 缺3位 600元",
  ].join("\n");
  const drafts = mod.partyPaste.parsePartyPaste(text, now);
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].title, "龍宴");
  assert.equal(drafts[0].venue, "宮月城");
  assert.equal(drafts[0].city, "台北");
  assert.equal(drafts[0].needFemale, 2);
  assert.equal(drafts[0].needMale, 1);
  assert.equal(drafts[0].fee, 750);
  assert.equal(drafts[0].seatsTotal, 8);
  assert.equal(drafts[0].startsAt, Date.parse("2027-01-16T10:00:00+08:00"));
  assert.equal(drafts[1].title, "霧島");
  assert.equal(drafts[1].needAny, 3);
  assert.equal(drafts[1].fee, 600);
  assert.equal(drafts[1].startsAt, Date.parse("2027-02-20T19:30:00+08:00"));

  // 不硬猜：男女比不是缺額；沒日期 startsAt 留空
  const d2 = mod.partyPaste.parsePartyPaste("《某本》4男4女本 有興趣私訊", now);
  assert.equal(d2.length, 1);
  assert.equal(d2[0].needFemale, 0);
  assert.equal(d2[0].needMale, 0);
  assert.equal(d2[0].startsAt, null);
  assert.equal(d2[0].fee, null);
});

test("8 API：paste 解析、batch 逐團建立（部分失敗照實回報）", async () => {
  const p = await adminJson("/api/party-admin/events/paste", {
    method: "POST",
    body: JSON.stringify({ text: "《龍宴》1/16 10:00 地點：台北-宮月城 缺2女 費用 750 元" }),
  });
  assert.equal(p.status, 200);
  assert.equal(p.body.drafts.length, 1);
  assert.equal(p.body.drafts[0].title, "龍宴");

  const startsAt = Date.now() + 86400000 * 5;
  const b = await adminJson("/api/party-admin/events/batch", {
    method: "POST",
    body: JSON.stringify({
      events: [
        { type: "larp", title: "批次甲", startsAt, city: "台北", venue: "宮月城", seatsTotal: 6, needAny: 2, fee: 100, hostName: "不說" },
        { type: "larp", title: "", startsAt, city: "台北", venue: "宮月城", seatsTotal: 6, needAny: 2, fee: 100, hostName: "不說" },
      ],
    }),
  });
  assert.equal(b.status, 201);
  assert.equal(b.body.created, 1);
  assert.equal(b.body.results[0].ok, true);
  assert.equal(b.body.results[1].ok, false);
  assert.ok(b.body.results[1].error);

  const admin = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const adminHtml = await admin.text();
  assert.match(adminHtml, /pasteToggle/);
  assert.match(adminHtml, /pasteCreate/);
});

// ── 第 9 項：主揪頁多選分享＋清單調缺額 ──────────────────────
test("9 調缺額 API：重算 seatsTaken、超量 400、未知團 404", async () => {
  const ev = await makeEvent({}); // seatsTotal 8、needs 1/2/2 → seatsTaken 3
  const r = await adminJson(`/api/party-admin/events/${ev.id}/needs`, {
    method: "POST",
    body: JSON.stringify({ needFemale: 3, needMale: 0, needAny: 1 }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.event.needFemale, 3);
  assert.equal(r.body.event.needMale, 0);
  assert.equal(r.body.event.seatsTaken, 4); // 8 − (3+0+1)
  assert.match(r.body.event.needNote, /缺 3 女/);
  const pub = await partyService.listPublicEvents({});
  const mine = pub.find((e) => e.id === ev.id);
  assert.equal(mine.spotsLeft, 4);

  const over = await adminJson(`/api/party-admin/events/${ev.id}/needs`, {
    method: "POST",
    body: JSON.stringify({ needFemale: 9, needMale: 0, needAny: 0 }),
  });
  assert.equal(over.status, 400);
  const nf = await adminJson(`/api/party-admin/events/nope-id/needs`, {
    method: "POST",
    body: JSON.stringify({ needFemale: 1, needMale: 0, needAny: 0 }),
  });
  assert.equal(nf.status, 404);
});

test("9 管理頁：多選分享列、勾選框、缺額步進、每團選單齊備", async () => {
  const admin = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const html = await admin.text();
  for (const frag of ["shareBar", "shareMultiText", "shareMultiLine", "shareMultiUrls", "pick-box", "needs-adj", "data-adj", "ev-more", "pickedIds"]) {
    assert.ok(html.includes(frag), `管理頁缺 ${frag}`);
  }
  assert.match(html, /一次最多選 8 團/);
});

// ── 第 11 項：留言回覆串 ─────────────────────────────────────
test("11 留言串：發言→回覆一層、回覆的回覆被擋、管理刪除連同回覆", async () => {
  const ev = await makeEvent({});
  const post = (body) =>
    realFetch(`${base}/g/${ev.code}/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const top = await post({ lineUserId: "U-a", displayName: "阿明", text: "請問新手可以嗎？" });
  assert.equal(top.status, 201, JSON.stringify(top.body));
  const topId = top.body.comment.id;

  const rep = await post({ lineUserId: "owner", displayName: "不說（主揪）", text: "可以喔，歡迎！", parentId: topId });
  assert.equal(rep.status, 201);
  const repId = rep.body.comment.id;

  // 回覆只能串一層
  const deep = await post({ lineUserId: "U-b", displayName: "小華", text: "再回一層", parentId: repId });
  assert.equal(deep.status, 400);
  // 別團的 parentId 不行
  const ev2 = await makeEvent({});
  const cross = await realFetch(`${base}/g/${ev2.code}/comments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: "U-b", displayName: "小華", text: "串錯團", parentId: topId }),
  });
  assert.equal(cross.status, 400);
  // 缺 lineUserId → 400
  const noId = await post({ displayName: "匿名", text: "hi" });
  assert.equal(noId.status, 400);

  const list = await realFetch(`${base}/g/${ev.code}/comments`).then((r) => r.json());
  assert.equal(list.comments.length, 2);
  assert.equal(list.comments[1].parentId, topId);
  // 公開列表不外洩 lineUserId
  assert.ok(!("lineUserId" in list.comments[0]));

  // 管理端看得到、管理刪除父留言連同回覆
  const adm = await adminJson("/api/party-admin/event-comments");
  assert.equal(adm.status, 200);
  assert.ok(adm.body.comments.some((c) => c.id === topId && c.eventTitle === "龍宴"));
  const del = await adminJson(`/api/party-admin/event-comments/${topId}`, { method: "DELETE" });
  assert.equal(del.status, 200);
  const after = await realFetch(`${base}/g/${ev.code}/comments`).then((r) => r.json());
  assert.equal(after.comments.length, 0);
  const delAgain = await adminJson(`/api/party-admin/event-comments/${topId}`, { method: "DELETE" });
  assert.equal(delAgain.status, 404);

  // /g 頁有留言區
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.match(html, /id="cmtList"/);
  assert.match(html, /id="cmtBtn"/);
});

// ── 第 10 項：取消歸檔 ────────────────────────────────────────
test("10 取消歸檔：狀態 cancelled、不進公開列表、/g 顯示已取消、管理清單仍在", async () => {
  const ev = await makeEvent();
  const j = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明", contact: "amin_line" });
  assert.equal(j.kind, "joined");
  await partyService.acceptJoin(ev.id, j.join.id);

  const res = await adminJson(`/api/party-admin/events/${ev.id}/cancel`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.notify.notified, 1);

  const kept = await partyService.getEventByCode(ev.code);
  assert.equal(kept.status, "cancelled");
  assert.equal(kept.joins.length, 1); // 名單保留

  const pub = await partyService.listPublicEvents({});
  assert.ok(!pub.some((e) => e.id === ev.id)); // 公開列表不列

  const g = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(g.status, 200);
  const html = await g.text();
  assert.match(html, /這一團已取消/);
  assert.match(html, /本團已取消/);

  const list = await adminJson("/api/party-admin/events");
  const found = list.body.events.find((e) => e.id === ev.id);
  assert.ok(found);
  assert.equal(found.status, "cancelled");

  // 已取消的團不能再申請
  const j2 = await partyService.joinEvent(ev.code, { lineUserId: BOB, displayName: "小鮑", contact: "bob" });
  assert.equal(j2.kind, "closed");

  // 管理頁有「以前的團」歸檔區
  const admin = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const adminHtml = await admin.text();
  assert.match(adminHtml, /以前的團/);
  assert.match(adminHtml, /archiveList/);
});
