// 揪團系統 v27（分享改 Flex 票根卡）的測試：
//   node --test test/party13.test.mjs
// 覆蓋：
//  - 票根卡 builder 三態（open 加入/full 額滿/cancelled 取消）＋closed 截止：
//    存根直字、狀態底色、缺額大字、欄位組字、Flex JSON 結構合法。
//  - 資料組裝 ticketFlexDataFromEvent：劇本殺（人本＋類型標籤）與
//    密室（人、無劇本不硬湊）兩分類、免費/地點/待定文字。
//  - /g 頁：Flex 訊息嵌進 __TICKET__、shLine 走 TK.flex（LIFF 分享），
//    劇本殺與密室頁都組得出卡。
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
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party13-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n' +
      'export * as ticketFlex from "./src/lib/services/party-ticket-flex.ts";\n',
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
const { partyService, ticketFlex } = mod;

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

// ── Flex JSON 結構健檢：遞迴走訪，元件型別/必填欄位/無 undefined ──
function walkFlex(node, at = "$") {
  if (Array.isArray(node)) {
    node.forEach((n, i) => walkFlex(n, `${at}[${i}]`));
    return;
  }
  assert.equal(typeof node, "object", `${at} 應為物件`);
  assert.notEqual(node, null, `${at} 不應為 null`);
  for (const [k, v] of Object.entries(node)) {
    assert.notEqual(v, undefined, `${at}.${k} 不應為 undefined`);
    if (v && typeof v === "object") walkFlex(v, `${at}.${k}`);
  }
  if (node.type === "text") {
    assert.ok(typeof node.text === "string" && node.text.length > 0, `${at} text 不應為空`);
  }
  if (node.type === "box") {
    assert.ok(Array.isArray(node.contents) && node.contents.length > 0, `${at} box contents 不應為空`);
  }
  if (node.type === "image") {
    assert.match(node.url, /^https:\/\//, `${at} image url 應為 https`);
  }
  if (node.type === "bubble") {
    assert.ok(node.body, `${at} bubble 應有 body`);
  }
}

function baseData(over = {}) {
  return {
    title: "無盡夏的謊言",
    spec: "6 人本・推理・還原・日式",
    when: "1/23 週六 19:00",
    place: "台北-優雅謀殺",
    feeText: "900 元",
    needLine: "男女不限",
    subsidy: "",
    spotsLeft: 3,
    state: "open",
    coverUrl: "https://example.com/cover.jpg",
    url: "https://donttalk.pages.dev/g/abc12345",
    ...over,
  };
}

// ── builder 三態 ──────────────────────────────────────────────
test("builder open:淡藍底、存根加入、缺額大字、欄位齊全、JSON 合法", () => {
  const msg = ticketFlex.buildTicketFlexMessage(baseData());
  assert.equal(msg.type, "flex");
  assert.match(msg.altText, /《無盡夏的謊言》缺 3 人/);
  const bubble = msg.contents;
  assert.equal(bubble.type, "bubble");
  assert.equal(bubble.body.backgroundColor, "#F0F9FF");
  assert.equal(bubble.body.action.uri, "https://donttalk.pages.dev/g/abc12345");
  const j = JSON.stringify(bubble);
  assert.match(j, /"text":"加"/);
  assert.match(j, /"text":"入"/);
  assert.match(j, /"text":"›"/);
  assert.match(j, /"text":"3","size":"xxl"/);
  assert.match(j, /男女不限/);
  assert.match(j, /900 元/);
  assert.match(j, /1\/23 週六 19:00/);
  assert.match(j, /台北-優雅謀殺/);
  assert.match(j, /6 人本・推理・還原・日式/);
  walkFlex(msg);
  assert.deepEqual(JSON.parse(JSON.stringify(msg)), msg);
});

test("builder full:存根額滿、無加入字樣", () => {
  const msg = ticketFlex.buildTicketFlexMessage(baseData({ state: "full", spotsLeft: 0 }));
  const j = JSON.stringify(msg.contents);
  assert.match(j, /"text":"額"/);
  assert.match(j, /"text":"滿"/);
  assert.ok(!j.includes('"text":"加"'), "滿團不應出現存根「加」");
  assert.match(msg.altText, /已額滿/);
  walkFlex(msg);
});

test("builder cancelled:灰底、存根取消、不顯示缺額", () => {
  const msg = ticketFlex.buildTicketFlexMessage(baseData({ state: "cancelled" }));
  const bubble = msg.contents;
  assert.equal(bubble.body.backgroundColor, "#F1F5F9");
  const j = JSON.stringify(bubble);
  assert.match(j, /"text":"取"/);
  assert.match(j, /"text":"消"/);
  assert.ok(!j.includes('"size":"xxl"'), "取消團不應出現缺額大字");
  assert.match(msg.altText, /已取消/);
  walkFlex(msg);
});

test("builder closed:存根截止", () => {
  const msg = ticketFlex.buildTicketFlexMessage(baseData({ state: "closed", spotsLeft: 2 }));
  const j = JSON.stringify(msg.contents);
  assert.match(j, /"text":"截"/);
  assert.match(j, /"text":"止"/);
  assert.match(msg.altText, /已截止/);
  walkFlex(msg);
});

test("builder 無封面:文字磚替代、不出 image 元件", () => {
  const msg = ticketFlex.buildTicketFlexMessage(baseData({ coverUrl: "" }));
  const j = JSON.stringify(msg.contents);
  assert.ok(!j.includes('"type":"image"'), "無封面不應有 image 元件");
  assert.match(j, /"text":"無"/); // 標題首字磚
  walkFlex(msg);
});

// ── 資料組裝 ──────────────────────────────────────────────────
function fakeEv(over = {}) {
  return {
    id: "ev1",
    code: "abc12345",
    type: "larp",
    title: "無盡夏的謊言",
    startsAt: FUTURE,
    city: "台北",
    venue: "優雅謀殺",
    fee: 900,
    seatsTotal: 6,
    seatsTaken: 3,
    needMale: 0,
    needFemale: 0,
    needAny: 3,
    needNote: "",
    canCrossdress: false,
    beginnerOk: true,
    subsidy: "",
    coverUrl: "",
    dateText: "",
    timeText: "",
    hostName: "不說",
    status: "open",
    joins: [],
    spotsLeft: 3,
    headcount: 3,
    pendingCount: 0,
    waitlistCount: 0,
    ...over,
  };
}

test("組裝 劇本殺:人本＋類型標籤、價格、地點連字號", () => {
  const script = { players: 6, genres: "推理・還原・日式", durationText: "", coverUrl: "https://example.com/s.jpg" };
  const d = ticketFlex.ticketFlexDataFromEvent(fakeEv(), {
    url: "https://donttalk.pages.dev/g/abc12345",
    script,
  });
  assert.equal(d.spec, "6 人本・推理・還原・日式");
  assert.equal(d.feeText, "900 元");
  assert.equal(d.place, "台北-優雅謀殺");
  assert.equal(d.coverUrl, "https://example.com/s.jpg");
  assert.equal(d.state, "open");
  assert.equal(d.spotsLeft, 3);
  assert.match(d.when, /週. \d{2}:\d{2}$/);
});

test("組裝 密室:人數不帶「本」、無劇本不硬湊規格", () => {
  const d = ticketFlex.ticketFlexDataFromEvent(
    fakeEv({ type: "escape", title: "密室大逃脫", seatsTotal: 5, fee: 0, needAny: 0, needNote: "" }),
    { url: "https://donttalk.pages.dev/g/esc12345" },
  );
  assert.equal(d.spec, "5 人");
  assert.equal(d.feeText, "免費");
  assert.equal(d.needLine, "");
});

test("組裝 狀態推導:cancelled/closed/full/open", () => {
  const url = "https://donttalk.pages.dev/g/x";
  assert.equal(ticketFlex.ticketFlexState({ status: "cancelled", spotsLeft: 3 }), "cancelled");
  assert.equal(ticketFlex.ticketFlexState({ status: "closed", spotsLeft: 3 }), "closed");
  assert.equal(ticketFlex.ticketFlexState({ status: "open", spotsLeft: 0 }), "full");
  assert.equal(ticketFlex.ticketFlexState({ status: "open", spotsLeft: 1 }), "open");
  const d = ticketFlex.ticketFlexDataFromEvent(fakeEv({ status: "cancelled" }), { url });
  assert.equal(d.state, "cancelled");
});

// ── /g 頁整合 ─────────────────────────────────────────────────
test("/g 頁:Flex 票根卡嵌進 __TICKET__、shLine 走 TK.flex", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('"type":"flex"'), "頁面應嵌 Flex 訊息 JSON");
  assert.ok(html.includes('"altText"'), "Flex 應含 altText");
  assert.ok(html.includes("#F0F9FF"), "開放態票根卡淡藍底應出現");
  assert.ok(html.includes("TK.flex"), "shLine 應改送 TK.flex");
  assert.match(html, /shareTargetPicker/);
  // 欄位:規格（8 人本）、需求組字、缺額
  assert.ok(html.includes("8 人本"), "規格應含 8 人本");
  assert.ok(html.includes("缺 2 女・1 男・不限 2 位"), "需求組字應進卡");
  assert.ok(html.includes("《龍宴》缺 5 人"), "altText 應含缺額");
});

test("/g 頁 密室:組得出卡、規格是「人」不是「人本」", async () => {
  const ev = await makeEvent({ type: "escape", title: "密室測試場", seatsTotal: 5, seatsTaken: 1, needAny: 4, needFemale: 0, needMale: 0 });
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('"type":"flex"'));
  assert.ok(html.includes('"5 人"'), "密室規格應為 5 人");
  assert.ok(!html.includes("5 人本"), "密室不應出現人本");
});

// ── v35：非 LIFF 環境「LINE 群組」改開 LINE 官方分享網址 ──────
// 站主在一般瀏覽器按「LINE 群組」只複製到連結、沒有分享動作，
// 以為按了沒反應。改：非 LIFF 走 line.me/R/msg/text/（有裝 LINE
// 跳選擇分享對象畫面），開不起來才退回複製；LIFF 內流程不動。
test("/g 頁 v35:shLine 非 LIFF 改開 line.me 分享網址、LIFF 流程不變", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("openLineShare"), "非 LIFF 分支應走 openLineShare");
  assert.ok(html.includes("https://line.me/R/msg/text/?"), "應含 LINE 官方分享網址");
  assert.ok(html.includes("encodeURIComponent(shareText"), "分享網址應帶分享文字＋單團網址");
  assert.ok(html.includes("開啟 LINE 分享"), "應有 toast 講清正在開啟 LINE 分享");
  // LIFF 內原流程保持：isInClient 才走 shareTargetPicker 送 Flex
  assert.match(html, /liff\.isInClient\(\)/);
  assert.match(html, /shareTargetPicker/);
  assert.ok(html.includes("TK.flex"), "LIFF 仍送 TK.flex");
  // 分享網址開不起來時的複製退路還在
  assert.ok(html.includes("已複製連結（在 LINE App 內開啟可直接分享票券）"), "複製退路應保留");
});

// ── v36：非 LIFF 先導向 LIFF 深連結，進 LINE 後自動開分享 sheet ──
// v35 的 line.me 純文字分享送不出 Flex 卡（站主實測只有文字＋連結
// 預覽）。改：非 LIFF 按「LINE 群組」先跳 liff.line.me/<id>/g/<code>
// ?share=1（LIFF endpoint 是站根、靠 liff.state 帶路徑，與 ?focus=
// 同路穿得過 shim）；/g 頁讀到 share 意圖先 replaceState 清參數，
// LIFF init 完成且在 LINE 內時自動打開分享 sheet（不自動呼叫
// shareTargetPicker），站主再點一次即走 v27 Flex 路徑。
test("/g 頁 v36:shLine 非 LIFF 先導向 LIFF 深連結、share 意圖自動開 sheet", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  // 非 LIFF 新主路徑：LIFF 深連結（liffId/code 讀 cfg、不寫死）＋意圖參數
  assert.ok(html.includes("openLiffShare"), "非 LIFF 分支應走 openLiffShare");
  assert.ok(html.includes('"https://liff.line.me/" + cfg.liffId + "/g/" + cfg.code + "?share=1"'), "深連結應由 cfg.liffId＋cfg.code 組成並帶 ?share=1");
  assert.ok(html.includes("在 LINE 裡開啟票券分享"), "應有 toast 講清正在導向 LINE 票券分享");
  // 分支順序：LIFF 內 shareTargetPicker → 有 liffId 走 openLiffShare → 否則 v35
  assert.ok(html.includes("else if (cfg.liffId) openLiffShare();"), "非 LIFF 且有 liffId 應走 LIFF 深連結");
  assert.ok(html.includes("else openLineShare();"), "無 liffId 才退回 v35 純文字分享");
  // share 意圖處理：讀參數、記旗標、replaceState 清掉
  assert.ok(html.includes("shareIntent"), "應有 shareIntent 旗標");
  assert.ok(html.includes('sp.get("share") === "1"'), "應偵測 ?share=1 意圖");
  assert.ok(html.includes("history.replaceState"), "偵測後應清掉網址上的 share 參數");
  // LIFF init 完成自動開 sheet（但不自動呼叫 shareTargetPicker）
  assert.ok(html.includes("if (shareIntent && window.liff && liff.isInClient()) openShare();"), "init 完成且在 LINE 內應自動打開分享 sheet");
  // 舊 LIFF 分支與退路仍在
  assert.match(html, /liff\.isInClient\(\)/);
  assert.match(html, /shareTargetPicker/);
  assert.ok(html.includes("TK.flex"), "LIFF 仍送 TK.flex");
  assert.ok(html.includes("openLineShare"), "v35 純文字分享退路應保留");
  assert.ok(html.includes("已複製連結（在 LINE App 內開啟可直接分享票券）"), "複製退路應保留");
});
