// 揪團 v66（2027-01-02）的測試：
//   node --test test/party66.test.mjs
// 覆蓋：
//  1. 通知頁五分頁（全部／待處理（徽章）／報名／新團／公告）＋
//     deriveNotifications 分類推導＋待處理「玩得怎麼樣？評分」卡
//     與 rateEvent 評分規則（評完待辦消失、非參加者不能評）。
//  2. /g「再開一次」：已取消/已結束才出現（admin session 版），
//     未來團不出現；host/enter 帶 copy 參數換 session 後導向複製開團。
//  3. 日期待定：只勾待定不填文字 → validateCreateEvent 補「日期待定」。
//  4. 主揪補貼（v16 既有）：開團帶 subsidy → /g 頁顯示補貼徽章（回歸）。
//  5. 其他局：type=other 可開團（不綁目錄）、/g 規格列不寫「人本」、
//     管理頁分類下拉有「其他局」、非法 type 被擋。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
// LIFF：刻意不設 PARTY_LIFF_ID，/notifications/data 與 /rate 走
// body.uid 退路（比照 /me/data 的測試路徑）。
import test, { before, after } from "node:test";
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
delete process.env.PARTY_LIFF_ID;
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
const bundleDir = path.join(artifactDir, `.party66-test-dist-${process.pid}`);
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
const svc = mod.partyService;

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

const DAY = 24 * 3600 * 1000;
function futureInput(over = {}) {
  return {
    type: "larp",
    title: "測試團",
    startsAt: Date.now() + 7 * DAY,
    city: "台北",
    venue: "測試店",
    fee: 500,
    seatsTotal: 6,
    seatsTaken: 3,
    needMale: 0,
    needFemale: 0,
    needAny: 3,
    canCrossdress: false,
    beginnerOk: false,
    booked: false,
    needNote: "",
    note: "",
    contactNote: "",
    memberNote: "",
    roleNote: "",
    coverUrl: "",
    subsidy: "",
    groupUrl: "",
    dateText: "",
    timeText: "",
    hostName: "不說",
    ...over,
  };
}

test("v66-3：日期待定只勾不填文字 → 補「日期待定」；有給日期仍必填 startsAt", () => {
  const tbd = svc.validateCreateEvent({
    title: "待定團", venue: "某店", hostName: "不說",
    seatsTotal: 6, dateTbd: true, dateText: "", startsAt: 0,
  });
  assert.equal(tbd.ok, true);
  assert.equal(tbd.value.dateText, "日期待定");
  const noDate = svc.validateCreateEvent({
    title: "沒日期團", venue: "某店", hostName: "不說",
    seatsTotal: 6, startsAt: 0,
  });
  assert.equal(noDate.ok, false);
});

test("v66-5：其他局 type=other 可驗證、非法 type 被擋", () => {
  const ok = svc.validateCreateEvent({
    type: "other", title: "週六桌遊局", venue: "阿明家", hostName: "不說",
    seatsTotal: 8, startsAt: Date.now() + 3 * DAY, fee: 100,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.type, "other");
  assert.equal(svc.PARTY_TYPE_LABELS.other, "其他局");
  const bad = svc.validateCreateEvent({
    type: "boardgame", title: "x", venue: "y", hostName: "不說",
    seatsTotal: 4, startsAt: Date.now() + 3 * DAY,
  });
  assert.equal(bad.ok, false);
});

test("v66-5+4：其他局開團→ /g 不寫人本；補貼團 /g 顯示補貼徽章", async () => {
  const created = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "other", title: "週六桌遊局", startsAt: Date.now() + 3 * DAY,
      city: "台北", venue: "阿明家", fee: 100, seatsTotal: 8, seatsTaken: 5,
      needAny: 3, hostName: "不說",
    }),
  });
  assert.equal(created.status, 201);
  const ev = (await created.json()).event;
  assert.equal(ev.type, "other");
  const g = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(g.status, 200);
  const html = await g.text();
  assert.ok(!html.includes("人本"), "其他局規格列不該出現「人本」");
  assert.ok(html.includes("8 人"), "其他局規格列應顯示人數");

  const created2 = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "larp", title: "補貼測試本", startsAt: Date.now() + 5 * DAY,
      city: "台北", venue: "測試店", fee: 800, subsidy: "500", seatsTotal: 6,
      seatsTaken: 3, needAny: 3, hostName: "不說",
    }),
  });
  assert.equal(created2.status, 201);
  const ev2 = (await created2.json()).event;
  const g2 = await realFetch(`${base}/g/${ev2.code}`);
  const html2 = await g2.text();
  assert.ok(html2.includes("補貼"), "/g 應顯示主揪補貼徽章");
  assert.ok(html2.includes("500"), "補貼金額應顯示");
});

test("v66-5：管理頁分類下拉有「其他局」", async () => {
  const r = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('<option value="other">其他局</option>'), "fType 應有其他局選項");
});

test("v66-2：再開一次只在已取消/已結束的團出現（admin 視角）", async () => {
  const created = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "escape", title: "再開測試密室", startsAt: Date.now() + 6 * DAY,
      city: "台北", venue: "測試密室", fee: 600, seatsTotal: 6, seatsTaken: 3,
      needAny: 3, hostName: "不說",
    }),
  });
  assert.equal(created.status, 201);
  const ev = (await created.json()).event;

  // 註：/g 頁內嵌的 LIFF 團主 JS 本來就含「再開一次」字串（執行時
  // 才注入按鈕），所以伺服器渲染面驗的是連結文字與 href 本身。
  // v26 既有行為：admin 對任何團都有「複製成新的一團」；v66 把
  // 已取消/已結束的換成「再開一次（複製成新團）」標籤（同一條連結）。
  const gOpen = await realFetch(`${base}/g/${ev.code}`, { headers: { cookie } });
  const htmlOpen = await gOpen.text();
  assert.ok(htmlOpen.includes("複製成新的一團"), "未來的團保留既有複製連結");
  assert.ok(!htmlOpen.includes(">再開一次（複製成新團）</a>"), "未來的團不該標成再開一次");

  await svc.cancelEvent(ev.id);
  const gCancelled = await realFetch(`${base}/g/${ev.code}`, { headers: { cookie } });
  const htmlCancelled = await gCancelled.text();
  assert.ok(htmlCancelled.includes(">再開一次（複製成新團）</a>"), "取消後應出現再開一次");
  assert.ok(htmlCancelled.includes(`/party-admin?copy=${ev.id}`), "再開一次應連到複製開團");

  // 已結束（過去時間、未取消）也要有
  const past = await svc.createEvent(futureInput({
    title: "已結束的團", startsAt: Date.now() - DAY,
  }));
  const gPast = await realFetch(`${base}/g/${past.code}`, { headers: { cookie } });
  const htmlPast = await gPast.text();
  assert.ok(htmlPast.includes(">再開一次（複製成新團）</a>"), "已結束的團應出現再開一次");
  assert.ok(htmlPast.includes(`/party-admin?copy=${past.id}`), "再開一次應連到複製開團");

  // 訪客（無 session）看不到再開一次
  const gGuest = await realFetch(`${base}/g/${ev.code}`);
  const htmlGuest = await gGuest.text();
  assert.ok(!htmlGuest.includes(`/party-admin?copy=${ev.id}`), "訪客不該看到再開一次");
});

test("v66-2：host/enter 帶 copy → 導向 /party-admin?copy=", async () => {
  const r = await realFetch(
    `${base}/party/host/enter?uid=U_OWNER_TEST&copy=abc12345`,
    { redirect: "manual" },
  );
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/party-admin?copy=abc12345");
  const r2 = await realFetch(`${base}/party/host/enter?uid=U_OWNER_TEST`, { redirect: "manual" });
  assert.equal(r2.headers.get("location"), "/party-admin");
  const r3 = await realFetch(`${base}/party/host/enter?uid=U_SOMEONE&copy=abc12345`, { redirect: "manual" });
  assert.equal(r3.status, 403);
});

test("v66-1：deriveNotifications 分類推導＋評分待辦", async () => {
  const now = Date.now();
  const ended = await svc.createEvent(futureInput({
    title: "玩完的本", startsAt: now - 2 * DAY, createdAt: undefined,
  }));
  const joined = await svc.joinEvent(ended.code, {
    lineUserId: "U_PLAYER1", displayName: "小明", contact: "line: ming",
  });
  assert.equal(joined.kind, "joined");
  const reviewed = await svc.acceptJoin(ended.id, joined.join.id);
  assert.equal(reviewed.kind, "ok");

  const events = await svc.listEvents();
  const mine = svc.deriveNotifications(events, [], "U_PLAYER1", false, Date.now());
  const rateTodo = mine.items.find((i) => i.category === "todo" && i.rateEventCode === ended.code);
  assert.ok(rateTodo, "已結束＋已參加＋未評分 → 應有評分待辦卡");
  assert.ok(rateTodo.title.includes("玩得怎麼樣"));
  assert.equal(mine.todoCount, 1);
  const appItem = mine.items.find((i) => i.category === "application" && i.title.includes("被接受"));
  assert.ok(appItem, "報名分頁應有被接受的動態");
  assert.ok(mine.items.some((i) => i.category === "announcement"), "公告分頁應有靜態公告");

  // 站主：待審核待辦
  const fresh = await svc.createEvent(futureInput({ title: "待審核的本", startsAt: now + 4 * DAY }));
  const j2 = await svc.joinEvent(fresh.code, {
    lineUserId: "U_PLAYER2", displayName: "小華", contact: "line: hua",
  });
  assert.equal(j2.kind, "joined");
  const events2 = await svc.listEvents();
  const ownerView = svc.deriveNotifications(events2, [], "U_OWNER_TEST", true, Date.now());
  const pendTodo = ownerView.items.find((i) => i.category === "todo" && i.title.includes("待審核"));
  assert.ok(pendTodo, "站主應有待審核待辦");
  assert.ok(ownerView.todoCount >= 1);
  // 站主的新團分頁不該列自己的團
  assert.ok(!ownerView.items.some((i) => i.category === "new"), "站主的新團分頁應為空（團都是他開的）");
});

test("v66-1：rateEvent 規則——非參加者不能評、星數範圍、評完待辦消失", async () => {
  const now = Date.now();
  const ended = await svc.createEvent(futureInput({
    title: "評分規則本", startsAt: now - DAY,
  }));
  const joined = await svc.joinEvent(ended.code, {
    lineUserId: "U_PLAYER9", displayName: "阿哲", contact: "line: zhe",
  });
  assert.equal(joined.kind, "joined");
  await svc.acceptJoin(ended.id, joined.join.id);

  const stranger = await svc.rateEvent(ended.id, { lineUserId: "U_NOBODY", displayName: "路人", stars: 5 });
  assert.equal(stranger.ok, false);
  const badStars = await svc.rateEvent(ended.id, { lineUserId: "U_PLAYER9", displayName: "阿哲", stars: 6 });
  assert.equal(badStars.ok, false);
  const good = await svc.rateEvent(ended.id, { lineUserId: "U_PLAYER9", displayName: "阿哲", stars: 4 });
  assert.equal(good.ok, true);
  assert.equal(good.rating.stars, 4);

  const ratings = await svc.listEventRatingsByUser("U_PLAYER9");
  assert.equal(ratings.length, 1);
  const events = await svc.listEvents();
  const after = svc.deriveNotifications(events, ratings, "U_PLAYER9", false, Date.now());
  assert.ok(
    !after.items.some((i) => i.rateEventCode === ended.code),
    "評完分後評分待辦應消失",
  );
  // 重評覆蓋（不新增一筆）
  const again = await svc.rateEvent(ended.id, { lineUserId: "U_PLAYER9", displayName: "阿哲", stars: 2 });
  assert.equal(again.ok, true);
  const ratings2 = await svc.listEventRatingsByUser("U_PLAYER9");
  assert.equal(ratings2.length, 1);
  assert.equal(ratings2[0].stars, 2);
});

test("v66-1：通知頁 HTTP——五分頁、data 端點、rate 端點", async () => {
  const page = await realFetch(`${base}/notifications`, { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  for (const label of ["全部", "待處理", "報名", "新團", "公告"]) {
    assert.ok(html.includes(label), `通知頁應有「${label}」分頁`);
  }
  assert.ok(html.includes("nTodoBadge"), "待處理分頁應有數字徽章元素");

  const data = await realFetch(`${base}/notifications/data`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({}),
  });
  assert.equal(data.status, 200);
  const dj = await data.json();
  assert.ok(Array.isArray(dj.items));
  assert.ok(dj.items.some((i) => i.category === "announcement"), "data 應含公告");
  assert.equal(typeof dj.todoCount, "number");

  // 評分端點：用 body.uid 退路（未設 LIFF 的測試環境）
  const now = Date.now();
  const ended = await svc.createEvent(futureInput({
    title: "HTTP評分本", startsAt: now - DAY,
  }));
  const joined = await svc.joinEvent(ended.code, {
    lineUserId: "U_HTTP1", displayName: "小安", contact: "line: an",
  });
  await svc.acceptJoin(ended.id, joined.join.id);
  const rate = await realFetch(`${base}/notifications/rate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uid: "U_HTTP1", code: ended.code, stars: 5 }),
  });
  assert.equal(rate.status, 200);
  const rj = await rate.json();
  assert.equal(rj.ok, true);
  assert.equal(rj.rating.stars, 5);
  assert.ok(
    !rj.notifications.items.some((i) => i.rateEventCode === ended.code),
    "評完後回傳的通知不該再有該團評分待辦",
  );
  // 沒參加的人評分 → 400
  const bad = await realFetch(`${base}/notifications/rate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uid: "U_NOBODY2", code: ended.code, stars: 3 }),
  });
  assert.equal(bad.status, 400);
});

test("v66-1：鈴鐺改連 /notifications", async () => {
  const r = await realFetch(`${base}/party`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('href="/notifications"'), "頂欄鈴鐺應連到通知頁");
});
