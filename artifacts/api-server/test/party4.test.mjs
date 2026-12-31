// 揪團系統 v5（地區動態＋抓取種子＋封面）的測試：
//   node --test test/party4.test.mjs
// 覆蓋：
//  - 抓取種子已植入：手寫兩本的 city/studio 對應、三來源 source 標記、
//    密室（escape）目錄有資料、目錄 cities 動態產生、場地種子有 escape。
//  - 目錄 API 篩選＋彙總：kind/city 篩選（含 city="" 不限地區的劇本在
//    指定城市也列出）、summary 的 studioCount/scriptCount 數字正確。
//  - 場地 API：依 kind/city 篩選、CRUD、未登入 401。
//  - cover_url：劇本新增可存 coverUrl（javascript: 擋下）、開團帶入
//    coverUrl 後 /g 頁與 /party 列表出現封面 img（含 onerror 退路），
//    沒封面的團不出現封面 img。
//  - 管理頁 HTML：v5 關鍵元素（地區下拉、彙總行、目錄/場地管理欄位、
//    預覽封面 img）。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
// 注意：種子斷言排最前面；之後呼叫 __resetPartyMemory 清掉種子做
// 確定性 CRUD 斷言（種子旗標不重置，reset 後目錄為空、不再補種子）。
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
const bundleDir = path.join(artifactDir, `.party4-test-dist-${process.pid}`);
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

test("抓取種子：手寫對應、來源標記、密室目錄與城市清單", async () => {
  // v34：讀取改背景觸發 sync、種子改在背景植入；輪詢等落地。
  let all = { status: 200, body: { scripts: [] } };
  for (let i = 0; i < 50; i++) {
    all = await adminJson("/api/party-admin/scripts");
    assert.equal(all.status, 200);
    if (all.body.scripts.length > 500) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  assert.ok(all.body.scripts.length > 500, `目錄總數應含抓取種子，實際 ${all.body.scripts.length}`);
  const byName = new Map(all.body.scripts.map((s) => [s.name, s]));
  // 手寫種子兩本的已知對應（抓取資料未收錄這兩本，不被覆蓋）
  const guo = byName.get("厲害了我的國");
  assert.equal(guo?.city, "台北");
  assert.equal(guo?.studio, "謀殺衛斯理天祥館");
  const xia = byName.get("無盡夏的謊言");
  assert.equal(xia?.city, "台北");
  assert.equal(xia?.studio, "優雅謀殺工作室");
  // 三來源都有資料且標 source
  const sources = new Set(all.body.scripts.map((s) => s.source).filter(Boolean));
  assert.ok(sources.has("Larpedia"), "缺 Larpedia 來源");
  assert.ok(sources.has("劇點"), "缺 劇點 來源");
  assert.ok(sources.has("逃脫吧"), "缺 逃脫吧 來源");
  // Larpedia 劇本帶封面網址
  const larp = all.body.scripts.find((s) => s.source === "Larpedia");
  assert.match(larp.coverUrl, /^https:\/\//);
  // 密室目錄：台北有主題、彙總數字 > 0
  // v38：玩過的由 server 端排除——scriptCount 只算未玩過，
  // 總數 = scriptCount + playedHidden（被隱藏的玩過本數）。
  const esc = await adminJson("/api/party-admin/scripts?kind=escape&city=台北");
  assert.ok(
    esc.body.summary.scriptCount + (esc.body.summary.playedHidden ?? 0) > 50,
    `台北密室主題總數 ${esc.body.summary.scriptCount}+${esc.body.summary.playedHidden}`,
  );
  assert.ok((esc.body.summary.playedHidden ?? 0) > 0, "台北密室應有玩過的主題被隱藏");
  assert.ok(esc.body.summary.studioCount > 5);
  assert.ok(esc.body.scripts.every((s) => s.kind === "escape"));
  assert.ok(esc.body.scripts.every((s) => s.city === "台北" || s.city === ""));
  // cities 動態產生（larp 至少含台北/台中/高雄）
  const larpCat = await adminJson("/api/party-admin/scripts?kind=larp");
  for (const c of ["台北", "台中", "高雄"]) assert.ok(larpCat.body.cities.includes(c), `cities 缺 ${c}`);
  // 場地種子：逃脫吧工作室（escape、高雄）存在
  const venues = await adminJson("/api/party-admin/venues?kind=escape&city=高雄");
  assert.ok(venues.body.venues.length > 3);
  assert.ok(venues.body.venues.every((v) => v.city === "高雄"));
  assert.ok(venues.body.venues.some((v) => v.source === "逃脫吧"));
  // 未登入打場地 API → 401
  const noAuth = await fetch(`${base}/api/party-admin/venues`);
  assert.equal(noAuth.status, 401);
});

test("目錄篩選＋彙總＋cover 存取（reset 後自建資料）", async () => {
  partyService.__resetPartyMemory();

  const a = await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({
      name: "測試劇本甲", players: 6, genres: "推理", kind: "larp",
      city: "台北", studio: "測試店", coverUrl: "https://example.com/a.png",
    }),
  });
  assert.equal(a.status, 201);
  assert.equal(a.body.script.coverUrl, "https://example.com/a.png");
  assert.equal(a.body.script.coverFile, "");
  assert.equal(a.body.script.source, "");

  const badCover = await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({ name: "壞封面本", coverUrl: "javascript:alert(1)" }),
  });
  assert.equal(badCover.status, 400);

  await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({ name: "測試劇本乙", players: 4, genres: "", kind: "larp", city: "", studio: "" }),
  });
  await adminJson("/api/party-admin/scripts", {
    method: "POST",
    body: JSON.stringify({ name: "測試密室丙", players: 5, genres: "", kind: "escape", city: "台北", studio: "測試工作室" }),
  });

  // larp + 台北：甲（台北）＋乙（不限地區）→ 2 本、1 家店
  const cat = await adminJson("/api/party-admin/scripts?kind=larp&city=台北");
  assert.equal(cat.body.summary.scriptCount, 2);
  assert.equal(cat.body.summary.studioCount, 1);
  assert.deepEqual(cat.body.scripts.map((s) => s.name).sort(), ["測試劇本乙", "測試劇本甲"]);
  assert.deepEqual(cat.body.cities, ["台北"]);
  // escape + 台北：只有丙
  const esc = await adminJson("/api/party-admin/scripts?kind=escape&city=台北");
  assert.equal(esc.body.summary.scriptCount, 1);
  assert.equal(esc.body.scripts[0].name, "測試密室丙");
  // larp 不帶城市：甲乙 2 本
  const allLarp = await adminJson("/api/party-admin/scripts?kind=larp");
  assert.equal(allLarp.body.summary.scriptCount, 2);
});

test("場地篩選與 CRUD（reset 後自建資料）", async () => {
  const mk = async (body) =>
    adminJson("/api/party-admin/venues", { method: "POST", body: JSON.stringify(body) });
  const v1 = await mk({ name: "測試店", city: "台北", kind: "larp" });
  assert.equal(v1.status, 201);
  await mk({ name: "測試工作室", city: "台北", kind: "escape" });
  await mk({ name: "高雄兩用館", city: "高雄", kind: "both" });
  const bad = await mk({ name: "缺城市場地" });
  assert.equal(bad.status, 400);

  const larpTp = await adminJson("/api/party-admin/venues?kind=larp&city=台北");
  assert.deepEqual(larpTp.body.venues.map((v) => v.name), ["測試店"]);
  const escTp = await adminJson("/api/party-admin/venues?kind=escape&city=台北");
  assert.deepEqual(escTp.body.venues.map((v) => v.name), ["測試工作室"]);
  const kh = await adminJson("/api/party-admin/venues?city=高雄");
  assert.deepEqual(kh.body.venues.map((v) => v.name), ["高雄兩用館"]);
  // both 場地在 escape 篩選也算（同城市時）
  const escKh = await adminJson("/api/party-admin/venues?kind=escape&city=高雄");
  assert.deepEqual(escKh.body.venues.map((v) => v.name), ["高雄兩用館"]);

  const del = await adminJson(`/api/party-admin/venues/${v1.body.venue.id}`, { method: "DELETE" });
  assert.equal(del.status, 200);
  const delAgain = await adminJson(`/api/party-admin/venues/${v1.body.venue.id}`, { method: "DELETE" });
  assert.equal(delAgain.status, 404);
});

test("開團帶 coverUrl：/g 顯示封面、/party 卡片牆列出該團（含封面圖）；無封面不顯示", async () => {
  const withCover = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "測試劇本甲", startsAt: FUTURE, city: "台北",
      venue: "測試店", fee: 600, seatsTotal: 6, needAny: 2,
      hostName: "不說", coverUrl: "https://example.com/a.png",
    }),
  });
  assert.equal(withCover.status, 201);
  const ev1 = withCover.body.event;
  assert.equal(ev1.coverUrl, "https://example.com/a.png");

  const g = await (await fetch(`${base}/g/${ev1.code}`)).text();
  assert.match(g, /<img src="https:\/\/example\.com\/a\.png"/);
  assert.match(g, /onerror="this\.remove\(\)"/);

  const home = await (await fetch(`${base}/party`)).text();
  assert.match(home, new RegExp(`href="/g/${ev1.code}"`));
  assert.match(home, /測試劇本甲/);
  // v16：首頁改封面卡片牆，卡片含封面圖（v9 文字清單無圖）
  assert.match(home, /<img src="https:\/\/example\.com\/a\.png"/);

  const noCover = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "無封面團", startsAt: FUTURE, city: "台北",
      venue: "測試店", fee: 0, seatsTotal: 6, needAny: 1, hostName: "不說",
    }),
  });
  assert.equal(noCover.status, 201);
  const g2 = await (await fetch(`${base}/g/${noCover.body.event.code}`)).text();
  assert.doesNotMatch(g2, /class="cover"/);

  const badEvent = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "壞封面團", startsAt: FUTURE, venue: "某地",
      seatsTotal: 6, hostName: "不說", coverUrl: "data:text/html;base64,x",
    }),
  });
  assert.equal(badEvent.status, 400);
});

test("管理頁 HTML：v5 地區動態與封面元素齊全", async () => {
  const res = await fetch(`${base}/party-admin`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /id="citySel"/);
  assert.match(html, /id="catalogSummary"/);
  assert.match(html, /id="pvCover"/);
  assert.match(html, /id="nsKind"/);
  assert.match(html, /id="nsCity"/);
  assert.match(html, /id="nsStudio"/);
  assert.match(html, /id="nsCover"/);
  assert.match(html, /id="nvName"/);
  assert.match(html, /id="nvAdd"/);
  assert.match(html, /id="nvList"/);
  // v10：場地改點選清單（照參考站不用下拉）、dock 初始字串仍在
  assert.match(html, /id="fVenueBtn"/);
  assert.match(html, /id="venueList"/);
  assert.match(html, /id="dockMissing">還差：劇本、日期、時間、地點、缺幾位</);
});
