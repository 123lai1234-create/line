// 揪團系統 v4（點選式開團）的測試：
//   node --test test/party3.test.mjs
// 覆蓋：
//  - 劇本目錄種子：第一次讀目錄自動植入 10 筆種子（內容正確）。
//  - 目錄 CRUD API（/api/party-admin/scripts）：未登入 401、新增 201、
//    驗證 400、刪除 200 → 消失、刪不存在 404。
//  - formatNeed 純函式組字：女+男、可反串、只有男、只有不限、
//    舊資料退回 needNote。
//  - 步進器開團：need 三組存入、seatsTaken 反推（seatsTotal − 缺額）、
//    spotsLeft = 缺額總數、needNote 自動存組字；缺額 > 總名額 400。
//  - 顯示面：/g 頁與 /party 列表的組字、徽章（可反串/新手可）、
//    指定角色、主揪的話。
//  - 管理頁 HTML：點選式 UI 關鍵元素（搜尋框、目錄格、預覽卡、
//    步進器、底部還差列、完成鈕、種子場地下拉）。
//  - 舊相容：不帶 need 欄位開團，行為與 v1–v3 相同。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
// 注意：本檔不呼叫 __resetPartyMemory（會清掉種子且旗標不重置），
// 種子測試必須排在最前面。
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
const bundleDir = path.join(artifactDir, `.party3-test-dist-${process.pid}`);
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
  api.use(mod.partyPublicRouter);
  app.use("/api", api);
  app.use(mod.partyRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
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

async function adminJson(pathname, init = {}) {
  const res = await fetch(`${base}${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

test("劇本目錄種子：未登入 401；登入後自動植入 10 筆種子", async () => {
  const noAuth = await fetch(`${base}/api/party-admin/scripts`);
  assert.equal(noAuth.status, 401);

  // v34：讀取改背景觸發 sync、種子改在背景植入，第一拍可能還空；
  // 輪詢等種子落地（斷言內容不變）。
  let body = { scripts: [] };
  for (let i = 0; i < 50; i++) {
    const r = await adminJson("/api/party-admin/scripts");
    assert.equal(r.status, 200);
    body = r.body;
    if (body.scripts.length >= 10) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  // v5 起目錄另含抓取種子（Larpedia/劇點/逃脫吧，見 REPORT-8），總數
  // 不再恰好 10；手寫 10 筆仍須排在最前面、順序不變（下方 names 斷言）。
  assert.ok(body.scripts.length >= 10);
  const byName = new Map(body.scripts.map((s) => [s.name, s]));
  const argos = byName.get("阿爾戈斯遺忘循環");
  assert.ok(argos);
  assert.equal(argos.players, 3);
  assert.match(argos.genres, /推理/);
  assert.equal(byName.get("LIFE AGAIN 歸書")?.players, 6);
  assert.match(byName.get("LIFE AGAIN 歸書")?.genres ?? "", /情感/);
  assert.equal(byName.get("一方煙火")?.players, 6);
  assert.match(byName.get("一方煙火")?.genres ?? "", /歡樂/);
  assert.equal(byName.get("厲害了我的國")?.players, 8);
  for (const n of ["無盡夏的謊言", "法徒", "北國之春", "布杜拉島", "皮下之芳", "高天原"]) {
    assert.ok(byName.has(n), `種子缺 ${n}`);
  }
  // 種子順序照清單（createdAt 遞增）
  const names = body.scripts.map((s) => s.name);
  assert.equal(names[0], "阿爾戈斯遺忘循環");
  assert.equal(names[9], "高天原");
});

test("目錄 CRUD：新增 201、驗證 400、刪除後消失、刪不存在 404", async () => {
  // v5：總數含抓取種子，改以相對數量斷言（新增 +1、刪除回到原數）。
  const baseList = await adminJson("/api/party-admin/scripts");
  const baseCount = baseList.body.scripts.length;
  const bad1 = await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({ name: "", players: 6, genres: "推理" }),
  });
  assert.equal(bad1.status, 400);
  const bad2 = await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({ name: "爛資料本", players: 100 }),
  });
  assert.equal(bad2.status, 400);

  const created = await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({ name: "測試新劇本", players: 5, genres: "恐怖・驚悚" }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.script.name, "測試新劇本");
  assert.equal(created.body.script.players, 5);
  const id = created.body.script.id;

  const list1 = await adminJson("/api/party-admin/scripts");
  assert.equal(list1.body.scripts.length, baseCount + 1);
  assert.ok(list1.body.scripts.some((s) => s.id === id));

  const noAuthDel = await fetch(`${base}/api/party-admin/scripts/${id}`, { method: "DELETE" });
  assert.equal(noAuthDel.status, 401);

  const del = await adminJson(`/api/party-admin/scripts/${id}`, { method: "DELETE" });
  assert.equal(del.status, 200);
  const list2 = await adminJson("/api/party-admin/scripts");
  assert.equal(list2.body.scripts.length, baseCount);
  assert.ok(!list2.body.scripts.some((s) => s.id === id));

  const delAgain = await adminJson(`/api/party-admin/scripts/${id}`, { method: "DELETE" });
  assert.equal(delAgain.status, 404);
});

test("formatNeed 純函式：步進器組字與舊資料相容", () => {
  const f = partyService.formatNeed;
  assert.equal(f({ needFemale: 2, needMale: 1, needAny: 0 }), "缺 2 女・1 男");
  assert.equal(f({ needFemale: 2, needMale: 1, needAny: 0, canCrossdress: true }), "缺 2 女・1 男・可反串");
  assert.equal(f({ needFemale: 0, needMale: 3, needAny: 0 }), "缺 3 男");
  assert.equal(f({ needFemale: 3, needMale: 0, needAny: 0 }), "缺 3 女");
  assert.equal(f({ needFemale: 0, needMale: 0, needAny: 2 }), "不限 2 位");
  assert.equal(f({ needFemale: 1, needMale: 0, needAny: 2 }), "缺 1 女・不限 2 位");
  // 舊資料：三組皆 0 → 退回 needNote 自由文字
  assert.equal(f({ needFemale: 0, needMale: 0, needAny: 0, needNote: "缺 3 女" }), "缺 3 女");
  assert.equal(f({ needNote: "男女不限" }), "男女不限");
  assert.equal(f({ note: "舊欄位" }), "舊欄位");
  assert.equal(f({}), "");
  // 徽章
  assert.deepEqual(partyService.needBadges({ canCrossdress: true, beginnerOk: true }), ["可反串", "新手可"]);
  assert.deepEqual(partyService.needBadges({}), []);
});

let stepperCode = "";

test("步進器開團：need 三組存入、seatsTaken 反推、needNote 自動組字", async () => {
  const { status, body } = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "阿爾戈斯遺忘循環",
      startsAt: FUTURE,
      city: "台北",
      venue: "謀殺衛斯理天祥館",
      fee: 700,
      seatsTotal: 6,
      // 故意不給 seatsTaken，靠 need 反推
      needFemale: 2,
      needMale: 1,
      needAny: 0,
      canCrossdress: true,
      beginnerOk: true,
      roleNote: "想玩醫生角",
      contactNote: "加我 LINE：busay",
      hostName: "不說",
    }),
  });
  assert.equal(status, 201);
  const ev = body.event ?? body;
  // /api/party-admin/events 回 { event }（不含 joins 視圖），直接查 service 補驗
  const full = await partyService.getEventByCode(ev.code);
  stepperCode = ev.code;
  assert.equal(full.needFemale, 2);
  assert.equal(full.needMale, 1);
  assert.equal(full.needAny, 0);
  assert.equal(full.canCrossdress, true);
  assert.equal(full.beginnerOk, true);
  assert.equal(full.roleNote, "想玩醫生角");
  assert.equal(full.seatsTaken, 3); // 6 − (2+1+0) 反推
  assert.equal(full.spotsLeft, 3); // 開團當下缺額 = 步進器總數
  assert.equal(full.headcount, 3);
  assert.equal(full.needNote, "缺 2 女・1 男・可反串"); // 自動組字存入
});

test("步進器開團：缺額總數大於總名額 → 400；need 欄位爛資料 → 400", async () => {
  const over = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      title: "缺太多團",
      startsAt: FUTURE,
      venue: "某地",
      seatsTotal: 4,
      needFemale: 3,
      needMale: 2,
      hostName: "不說",
    }),
  });
  assert.equal(over.status, 400);
  const bad = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      title: "爛 need 團",
      startsAt: FUTURE,
      venue: "某地",
      seatsTotal: 6,
      needFemale: -1,
      hostName: "不說",
    }),
  });
  assert.equal(bad.status, 400);
});

test("顯示面：/g 頁與 /party 列表用新組字、徽章、指定角色", async () => {
  const g = await (await fetch(`${base}/g/${stepperCode}`)).text();
  // v16：缺額組字照範本（男→女→不限、空白分隔）
  assert.match(g, /缺 1 男 2 女/);
  // v20：徽章 chip 改「這一團」定義清單（範本版式：反串/新手為 dt/dd）
  assert.match(g, /<dt>反串<\/dt><dd>可以<\/dd>/);
  assert.match(g, /<dt>新手<\/dt><dd>可以，第一次玩也歡迎<\/dd>/);
  assert.match(g, /指定角色/);
  assert.match(g, /想玩醫生角/);
  assert.match(g, /主揪的話/);
  assert.match(g, /加我 LINE：busay/);
  assert.match(g, /還缺 3 個/); // 座位點陣 aria-label：總缺額維持 spotsLeft

  const home = await (await fetch(`${base}/party`)).text();
  assert.match(home, /阿爾戈斯遺忘循環/);
  assert.match(home, /缺 1 男 2 女/);
  assert.match(home, /團缺人/);
});

test("管理頁 HTML：點選式開團 UI 關鍵元素齊全", async () => {
  const res = await fetch(`${base}/party-admin`);
  assert.equal(res.status, 200);
  const html = await res.text();
  // 預覽卡
  assert.match(html, /id="pvTile"/);
  assert.match(html, /id="pvTitle"/);
  assert.match(html, /id="pvNeed"/);
  // 劇本搜尋 + 目錄格
  assert.match(html, /id="sSearch"/);
  assert.match(html, /id="scriptGrid"/);
  assert.match(html, /id="customTitleBox"/);
  assert.match(html, /自訂劇本名／標題/);
  // 目錄管理（新增劇本）
  assert.match(html, /id="nsName"/);
  assert.match(html, /id="nsAdd"/);
  // 日期/時間分開點選
  assert.match(html, /id="fDate" type="date"/);
  assert.match(html, /id="fTime" type="time"/);
  // 地點下拉含種子場地 + 自訂
  assert.match(html, /id="fVenueBtn"/);
  assert.match(html, /id="venueList"/);
  // v17：分類/類型改下拉選單（站主指示，推翻 v10 點選清單）
  assert.match(html, /<select id="fType"/);
  assert.match(html, /id="genreSel"/);
  assert.match(html, /自訂（私團）/);
  assert.doesNotMatch(html, /<select id="fVenueSel"/);
  // 步進器三組
  assert.match(html, /data-need="needFemale"/);
  assert.match(html, /data-need="needMale"/);
  assert.match(html, /data-need="needAny"/);
  // 勾選框
  assert.match(html, /id="fCross"[^>]*>可以反串/);
  assert.match(html, /id="fBeginner"[^>]*>新手可/);
  // 指定角色 + 說明收合
  assert.match(html, /id="fRole"/);
  assert.match(html, /說明・給成員的話/);
  // 底部還差列 + 完成鈕
  assert.match(html, /id="dockMissing">還差：劇本、日期、時間、地點、缺幾位</);
  assert.match(html, /id="createBtn" disabled>完成</);
});

test("舊相容：不帶 need 欄位開團，seatsTaken/needNote 照舊", async () => {
  const { status, body } = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      title: "舊式開團",
      startsAt: FUTURE,
      venue: "舊場地",
      seatsTotal: 6,
      seatsTaken: 2,
      needNote: "缺 4 人男女不限",
      hostName: "不說",
    }),
  });
  assert.equal(status, 201);
  const full = await partyService.getEventByCode(body.event.code);
  assert.equal(full.seatsTaken, 2);
  assert.equal(full.spotsLeft, 4);
  assert.equal(full.needMale, 0);
  assert.equal(full.needFemale, 0);
  assert.equal(full.needAny, 0);
  assert.equal(full.canCrossdress, false);
  assert.equal(full.beginnerOk, false);
  assert.equal(full.roleNote, "");
  assert.equal(full.needNote, "缺 4 人男女不限");
  const g = await (await fetch(`${base}/g/${body.event.code}`)).text();
  assert.match(g, /缺 4 人男女不限/);
});
