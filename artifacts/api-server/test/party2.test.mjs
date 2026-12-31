// 揪團系統 v2/v3 的測試：
//   node --test test/party2.test.mjs
// 覆蓋：
//  - 開團 API POST /api/party/events（v3 起站主專用）：未登入 401；
//    登入後開團新欄位（type/city/seatsTotal/seatsTaken/needNote/
//    contactNote）、預設值、v1 舊欄位名相容、驗證 400。
//  - v2 的公開節流已移除：站主同名連開多團不再 429。
//  - 缺額公式：spotsLeft = seatsTotal − seatsTaken − joins，滿團 409。
//  - 公開首頁 GET /party：只列 open 未過期、分類/城市篩選、OG 標籤、
//    「主揪開團」CTA 連 /party/host（v16.3 起先經 LINE 登入 gate）；/og/default.png 預設海報。
//  - GET /party/new（v3）：302 導向 /party-admin；登入後原生 form
//    （urlencoded）提交 → 302 導向 /g/:code。
//  - 管理刪除：DELETE /api/party-admin/events/:id（未登入 401、刪後 404）。
//  - /g 頁顯示分類/城市/聯絡備註（加入維持公開）。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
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
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party2-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as partyPublicRouter } from "./src/routes/party-public.ts";\n' +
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

// 未來時間（列表頁只列未過期的團，測試全程都用未來日期）
const FUTURE = Date.parse("2027-02-14T19:00:00+08:00");
const FUTURE2 = Date.parse("2027-02-20T14:00:00+08:00");
const PAST = Date.parse("2020-01-01T19:00:00+08:00");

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
  // 站主登入（v3 起開團要 admin session），cookie 全檔共用
  const login = await fetch(`${base}/api/auth/login`, {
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

async function createOwner(body) {
  const res = await fetch(`${base}/api/party/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

let larpCode = "";
let escapeCode = "";

test("開團改站主專用：未登入 POST /api/party/events → 401", async () => {
  const res = await fetch(`${base}/api/party/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "匿名團",
      startsAt: FUTURE,
      venue: "某地",
      seatsTotal: 6,
      hostName: "路人",
    }),
  });
  assert.equal(res.status, 401);
  // 驗證爛資料也先被認證擋下（requireAuth 在驗證之前）
  const bad = await fetch(`${base}/api/party/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "" }),
  });
  assert.equal(bad.status, 401);
});

test("站主開團：新欄位完整寫入 + 缺額含 seatsTaken", async () => {
  const { status, body } = await createOwner({
    type: "larp",
    title: "無盡夏的謊言",
    startsAt: FUTURE,
    city: "台北",
    venue: "優雅謀殺工作室",
    fee: 900,
    seatsTotal: 6,
    seatsTaken: 3,
    needNote: "缺 3 女",
    contactNote: "加我 LINE：busay",
    hostName: "主揪甲",
  });
  assert.equal(status, 201);
  const ev = body.event;
  larpCode = ev.code;
  assert.equal(ev.type, "larp");
  assert.equal(ev.city, "台北");
  assert.equal(ev.seatsTotal, 6);
  assert.equal(ev.capacity, 6); // v1 相容別名同步
  assert.equal(ev.seatsTaken, 3);
  assert.equal(ev.needNote, "缺 3 女");
  assert.equal(ev.note, "缺 3 女"); // v1 相容別名同步
  assert.equal(ev.contactNote, "加我 LINE：busay");
  assert.equal(ev.spotsLeft, 3); // 6 − 3 − 0
  assert.equal(ev.headcount, 3);
  assert.equal(ev.status, "open");
});

test("站主開團：預設值（type=larp、seatsTaken=0）與 v1 舊欄位名相容", async () => {
  const { status, body } = await createOwner({
    title: "舊欄位團",
    startsAt: FUTURE2,
    venue: "某桌遊店",
    capacity: 8,
    note: "男女不限",
    hostName: "主揪乙",
  });
  assert.equal(status, 201);
  assert.equal(body.event.type, "larp");
  assert.equal(body.event.seatsTotal, 8);
  assert.equal(body.event.seatsTaken, 0);
  assert.equal(body.event.needNote, "男女不限");
  assert.equal(body.event.city, "");
  assert.equal(body.event.spotsLeft, 8);
});

test("站主開團驗證：爛資料 400", async () => {
  const cases = [
    { title: "", startsAt: FUTURE, venue: "x", seatsTotal: 6, hostName: "驗證一" },
    { title: "x", startsAt: FUTURE, venue: "x", seatsTotal: 6, hostName: "驗證二", type: "party" },
    { title: "x", startsAt: FUTURE, venue: "x", seatsTotal: 6, seatsTaken: 7, hostName: "驗證三" },
    { title: "x", startsAt: FUTURE, venue: "x", seatsTotal: 0, hostName: "驗證四" },
    { title: "x", startsAt: FUTURE, venue: "x", seatsTotal: 6, hostName: "驗證五", needNote: "長".repeat(101) },
    { title: "x", startsAt: FUTURE, venue: "x", seatsTotal: 6, hostName: "驗證六", contactNote: "長".repeat(201) },
    { title: "x", startsAt: "abc", venue: "x", seatsTotal: 6, hostName: "驗證七" },
    // v29：過去日期（站主實測 2026/11/18 照樣建團的回歸防線）
    { title: "x", startsAt: PAST, venue: "x", seatsTotal: 6, hostName: "驗證八" },
  ];
  for (const c of cases) {
    const { status } = await createOwner(c);
    assert.equal(status, 400, JSON.stringify(c));
  }
});

test("v29 開團日期：過去日期 400 且錯誤講明；日期待定（無日期）照常 201", async () => {
  const past = await createOwner({ title: "過去團", startsAt: PAST, venue: "x", seatsTotal: 6, hostName: "驗證九" });
  assert.equal(past.status, 400);
  assert.match(past.body.error, /過去/);

  // v50 起改對齊缺一角：今天但時間已過 → 400「這個時間已經過了」；
  // 今天的未來時間照常可開。「今天」照 Asia/Taipei 算，不受測試機
  // 本地時區影響。
  const tp = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const tg = (t) => tp.find((p) => p.type === t).value;
  const todayPast = Date.parse(`${tg("year")}-${tg("month")}-${tg("day")}T00:05:00+08:00`);
  const pastToday = await createOwner({ title: "今天已過團", startsAt: todayPast, venue: "x", seatsTotal: 6, hostName: "驗證九" });
  assert.equal(pastToday.status, 400, JSON.stringify(pastToday.body));
  assert.match(pastToday.body.error, /已經過了/);
  const todayStart = Date.parse(`${tg("year")}-${tg("month")}-${tg("day")}T23:55:00+08:00`);
  const today = await createOwner({ title: "今天團", startsAt: todayStart, venue: "x", seatsTotal: 6, hostName: "驗證九" });
  assert.equal(today.status, 201, JSON.stringify(today.body));

  // 日期待定：沒有 startsAt、只有 dateText → 合法
  const tbd = await createOwner({ title: "待定團", dateText: "六月假日晚上", venue: "x", seatsTotal: 6, hostName: "驗證九" });
  assert.equal(tbd.status, 201, JSON.stringify(tbd.body));
  assert.equal(tbd.body.event.dateText, "六月假日晚上");
});

test("缺額公式（v14）：pending 不佔位、收了才佔位，accepted 滿了新申請 409", async () => {
  const listRes = await fetch(`${base}/api/party-admin/events`, { headers: { cookie } });
  const evId = (await listRes.json()).events.find((e) => e.code === larpCode).id;
  const apply = async (uid, name) => {
    const r = await fetch(`${base}/g/${larpCode}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // v22：聯絡方式改必填
      body: JSON.stringify({ lineUserId: uid, displayName: name, contact: "line:test" }),
    });
    return { status: r.status, body: await r.json() };
  };
  const accept = async (joinId) => {
    const r = await fetch(`${base}/api/party-admin/events/${evId}/joins/${joinId}/accept`, {
      method: "POST",
      headers: { cookie },
    });
    return { status: r.status, body: await r.json() };
  };
  // seatsTotal 6、seatsTaken 3 → 只剩 3 個名額
  const a = await apply("U1111111111111111111111111111111a", "玩家一");
  assert.equal(a.status, 200);
  assert.equal(a.body.spotsLeft, 3); // 申請 pending 不佔位
  const accA = await accept(a.body.join.id);
  assert.equal(accA.status, 200);
  assert.equal(accA.body.event.spotsLeft, 2);
  const b = await apply("U2222222222222222222222222222222b", "玩家二");
  assert.equal(b.body.spotsLeft, 2);
  assert.equal((await accept(b.body.join.id)).body.event.spotsLeft, 1);
  const c = await apply("U3333333333333333333333333333333c", "玩家三");
  assert.equal((await accept(c.body.join.id)).body.event.spotsLeft, 0);
  const d = await apply("U4444444444444444444444444444444d", "玩家四");
  assert.equal(d.status, 409);

  const st = await (await fetch(`${base}/g/${larpCode}/status`)).json();
  assert.equal(st.headcount, 6);
  assert.equal(st.seatsTotal, 6);
  assert.equal(st.seatsTaken, 3);
  assert.equal(st.spotsLeft, 0);
});

test("/g 頁顯示分類、城市、聯絡備註與新公式人數", async () => {
  const html = await (await fetch(`${base}/g/${larpCode}`)).text();
  assert.match(html, /劇本殺/);
  assert.match(html, /台北/);
  assert.match(html, /加我 LINE：busay/);
  assert.match(html, /缺 3 女/);
  // v20：人數改座位方格 aria-label 呈現；「主揪先卡位」是名單列，
  // 只出現在主揪 roster 裡——公開頁的可見內容（<script> 之前）沒有它
  // （字串只存在於主揪專用 JS 模板，未登入主揪不會執行）。
  assert.match(html, /共 6 個位置/);
  assert.doesNotMatch(html.slice(0, html.indexOf("<script")), /主揪先卡位/);
  const rosterRes = await fetch(`${base}/g/${larpCode}/roster`, { headers: { cookie } });
  assert.equal(rosterRes.status, 200);
  const rosterBody = await rosterRes.json();
  assert.equal(rosterBody.event.seatsTaken, 3);
});

test("公開首頁（v9 照 que1go 結構）：標語、缺人團清單、翻翻劇本、縣市/類型/店家區、排除過期、OG 標籤", async () => {
  // 再開一團密室（台中）與一團過期團、一團截止團
  const esc = await createOwner({
    type: "escape",
    title: "密室大逃脫",
    startsAt: FUTURE2,
    city: "台中",
    venue: "邏輯先生",
    seatsTotal: 5,
    hostName: "主揪丙",
  });
  assert.equal(esc.status, 201);
  escapeCode = esc.body.event.code;

  // v29：開團 API 已擋過去日期，「過期團」fixture 改走 service 層直接種
  // （本段要驗的是首頁排除過期團，不是 API 建團）。
  await mod.partyService.createEvent({
    type: "larp", title: "過期團", startsAt: PAST, city: "台北", venue: "舊場地",
    fee: 0, seatsTotal: 6, seatsTaken: 0, needNote: "", needMale: 0, needFemale: 0,
    needAny: 0, canCrossdress: false, beginnerOk: false, roleNote: "",
    contactNote: "", coverUrl: "", subsidy: "", groupUrl: "", memberNote: "",
    dateText: "", timeText: "", hostName: "主揪丁",
  });

  const home = await (await fetch(`${base}/party`)).text();
  assert.match(home, /property="og:title" content="不說揪團｜台灣劇本殺揪團、密室揪團"/);
  assert.match(home, /\/og\/default\.png/);
  assert.match(home, /href="\/party\/host">我要開團<\/a>/);
  assert.match(home, /這個劇本，還缺你一角/);
  assert.match(home, /團缺人/);
  assert.match(home, /無盡夏的謊言/);
  assert.match(home, /密室大逃脫/);
  assert.doesNotMatch(home, /過期團/);
  assert.match(home, /翻翻劇本/);
  assert.match(home, /各縣市揪團/);
  assert.match(home, /劇本類型/);
  assert.match(home, /各縣市店家/);

  // v9：分類/城市改走專屬頁（que1go /groups/:city），首頁不再吃 query 篩選
  const taichung = await (await fetch(`${base}/groups/${encodeURIComponent("台中")}`)).text();
  assert.match(taichung, /密室大逃脫/);
  assert.doesNotMatch(taichung, /無盡夏的謊言/);
  const taipei = await (await fetch(`${base}/groups/${encodeURIComponent("台北")}`)).text();
  assert.match(taipei, /無盡夏的謊言/);
  assert.doesNotMatch(taipei, /密室大逃脫/);

  const og = await fetch(`${base}/og/default.png`);
  assert.equal(og.status, 200);
  assert.match(og.headers.get("content-type") ?? "", /image\/png/);
});

test("/party/new 改導向管理頁；登入後原生 form 提交 → 302 導向該團頁面", async () => {
  const page = await fetch(`${base}/party/new`, { redirect: "manual" });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get("location"), "/party-admin");

  const form = new URLSearchParams({
    type: "escape",
    title: "表單密室",
    startsAt: "2027-03-05T19:30",
    city: "高雄",
    venue: "密室工作室",
    fee: "700",
    seatsTotal: "4",
    seatsTaken: "1",
    needNote: "缺 2 人",
    contactNote: "",
    hostName: "表單主揪",
  });
  // 未登入的 form 提交同樣被擋
  const anon = await fetch(`${base}/api/party/events`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    redirect: "manual",
  });
  assert.equal(anon.status, 401);

  const res = await fetch(`${base}/api/party/events`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body: form.toString(),
    redirect: "manual",
  });
  assert.equal(res.status, 302);
  const loc = res.headers.get("location") ?? "";
  assert.match(loc, /^\/g\/[a-hj-km-np-z2-9]{8}$/);
  const evPage = await (await fetch(`${base}${loc}`)).text();
  assert.match(evPage, /表單密室/);
  assert.match(evPage, /密室逃脫/);
  // datetime-local 視為 +08:00 → 19:30
  assert.match(evPage, /19:30/);
});

test("節流已移除：站主同名連開多團不再 429", async () => {
  const mk = (n) =>
    createOwner({
      title: `連開測試團${n}`,
      startsAt: FUTURE,
      venue: "某地",
      seatsTotal: 6,
      hostName: "連開主揪",
    });
  assert.equal((await mk(1)).status, 201);
  assert.equal((await mk(2)).status, 201);
  assert.equal((await mk(3)).status, 201);
  assert.equal((await mk(4)).status, 201);
});

test("管理：未登入刪除 401；登入後可刪除站主開的團，刪後 404", async () => {
  const target = await mod.partyService.getEventByCode(escapeCode);
  assert.ok(target);

  const noAuth = await fetch(`${base}/api/party-admin/events/${target.id}`, { method: "DELETE" });
  assert.equal(noAuth.status, 401);

  const del = await fetch(`${base}/api/party-admin/events/${target.id}`, {
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(del.status, 200);

  assert.equal((await fetch(`${base}/g/${escapeCode}`)).status, 404);
  const home = await (await fetch(`${base}/party`)).text();
  assert.doesNotMatch(home, /密室大逃脫/);

  const again = await fetch(`${base}/api/party-admin/events/${target.id}`, {
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(again.status, 404);
});
