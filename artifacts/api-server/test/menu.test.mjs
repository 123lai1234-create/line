// 主選單兩層設計(router.ts)的 stub 測試:
//   node --test test/menu.test.mjs
// 主選單 10 項(交通各項收成「🚆 交通查詢」)+ 交通子選單 11 項;
// 交通家族的範例提示回覆改附交通子選單,其他功能維持主選單;
// 惜食位置流程的 quick reply 組裝(位置 action + 主選單前 7 項)不壞。
// 比照 intercity.test.mjs:esbuild 打包 router.ts,fetch 全 stub,不打真 API。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";
delete process.env.DATABASE_URL; // 位置保存走 in-memory 備援,避免 DB import 干擾

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `menu-test-${process.pid}.mjs`);
await build({
  stdin: { contents: 'export * from "./src/lib/services/router.ts";', resolveDir: artifactDir, loader: "ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const router = await import(pathToFileURL(bundlePath).href);

// fetch 全 stub:惜食時段來源抓不到 → 退回常態時段;其餘一律 404。
globalThis.fetch = async () =>
  new Response("", { status: 404, headers: { "Content-Type": "text/plain" } });

const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };

const MAIN_LABELS = [
  "🚆 交通查詢",
  "🛒 惜食特價",
  "🤿 潛水海況",
  "📈 股票走勢",
  "🎧 音樂欣賞",
  "🎭 人偶",
  "🧬 蛋白質設計",
  "🗂 專案介紹",
  "ℹ️ 關於我",
  "🎪 觀光活動",
  "🧰 生活工具",
];
const LIFE_LABELS = ["💱 匯率", "🪙 加密貨幣", "🧾 發票開獎", "🎰 台彩開獎", "🌦️ 天氣", "😱 地震", "🌫️ 空氣品質", "🗑️ 垃圾車", "↩️ 回主選單"];
const TRANSPORT_LABELS = ["🚆 查火車", "🚇 查捷運", "🚲 YouBike", "🅿️ 停車場", "🛣️ 國道路況", "✈️ 國內航班", "🚄 查高鐵", "🚌 公車到站", "🚍 查客運", "🧭 問路", "↩️ 回主選單"];

function qrLabels(msg) {
  return (msg.quickReply?.items ?? []).map((i) => i.action.label);
}
function qrTexts(msg) {
  return (msg.quickReply?.items ?? []).map((i) => i.action.text);
}
function lastOf(msgs) {
  return msgs[msgs.length - 1];
}

// ── 選單常數 ───────────────────────────────────────────────────────
test("menu: 主選單 = 11 項且含交通查詢;交通子選單 = 11 項;生活子選單 = 8 項", () => {
  assert.equal(router.MAIN_MENU_ITEMS.length, 11);
  assert.deepEqual(
    router.MAIN_MENU_ITEMS.map((i) => i.label),
    MAIN_LABELS,
  );
  assert.deepEqual(
    router.LIFE_MENU_ITEMS.map((i) => i.label),
    LIFE_LABELS,
  );
  assert.equal(router.TRANSPORT_MENU_ITEMS.length, 11);
  assert.deepEqual(
    router.TRANSPORT_MENU_ITEMS.map((i) => i.label),
    TRANSPORT_LABELS,
  );
  // 回主選單 chip 送出的文字要是既有主選單觸發字
  assert.equal(router.TRANSPORT_MENU_ITEMS[10].text, "主選單");
});

test("menu: mainMenu 卡片附的 quick reply 是新 11 項主選單", () => {
  const msgs = router.mainMenu(CTX.botName, CTX.websiteUrl);
  assert.deepEqual(qrLabels(msgs[0]), MAIN_LABELS);
  assert.ok(!qrLabels(msgs[0]).includes("🚆 查火車"), "主選單不應再直接列交通五項");
});

// ── 交通意圖 → 子選單 ──────────────────────────────────────────────
test("menu: 「交通查詢」與「交通」回交通子選單", async () => {
  for (const t of ["交通查詢", "交通"]) {
    const msgs = await router.routeMessage(t, CTX);
    assert.equal(msgs.length, 1);
    assert.match(msgs[0].text, /想查哪種交通/);
    assert.deepEqual(qrLabels(msgs[0]), TRANSPORT_LABELS);
    assert.deepEqual(qrTexts(msgs[0]), ["查火車", "查捷運", "YouBike", "停車場", "國道路況", "國內航班", "查高鐵", "公車到站", "查客運", "問路", "主選單"]);
  }
});

// ── 交通範例提示回覆附子選單 ───────────────────────────────────────
test("menu: 十個交通項目的範例提示回覆都附交通子選單", async () => {
  const cases = [
    ["查火車", /想查哪一段火車/],
    ["查捷運", /想查哪段捷運/],
    ["查高鐵", /想查哪一段高鐵/],
    ["公車到站", /想查哪個站牌的公車/],
    ["查客運", /想查哪條客運/],
    ["問路", /問路這樣用/],
    ["國道路況", /想查哪條國道/],
    ["國內航班", /想查哪班飛機/],
    ["YouBike", /還不知道你在哪裡/], // 無位置時回引導,一樣附子選單
    ["停車場", /還不知道你在哪裡/], // 同上
  ];
  for (const [input, pattern] of cases) {
    const msgs = await router.routeMessage(input, CTX);
    assert.match(msgs[0].text, pattern, `「${input}」應回範例提示`);
    assert.deepEqual(qrLabels(lastOf(msgs)), TRANSPORT_LABELS, `「${input}」提示應附交通子選單`);
  }
});

test("menu: 交通查詢結果回覆也附交通子選單(問路無位置引導)", async () => {
  const msgs = await router.routeMessage("去花蓮怎麼搭", CTX, "u-menu-test-never-saved");
  assert.match(msgs[0].text, /不知道你在哪裡/);
  assert.deepEqual(qrLabels(lastOf(msgs)), TRANSPORT_LABELS);
});

// ── 回主選單 ───────────────────────────────────────────────────────
test("menu: 「主選單」回主選單卡且附新 11 項", async () => {
  const msgs = await router.routeMessage("主選單", CTX);
  assert.equal(msgs[0].type, "flex");
  assert.deepEqual(qrLabels(msgs[0]), MAIN_LABELS);
});

// ── 非交通功能維持主選單 ───────────────────────────────────────────
test("menu: 非交通回覆(關於我)維持附主選單 11 項", async () => {
  const msgs = await router.routeMessage("關於我", CTX);
  assert.deepEqual(qrLabels(lastOf(msgs)), MAIN_LABELS);
});

// ── 觀光活動(主選單新成員,非交通) ────────────────────────────────
test("menu: 「觀光活動」走觀光查詢且附主選單(不是交通子選單)", async () => {
  // menu.test 的 fetch stub 一律 404 → TDX 拿不到 token,觀光回
  // 「查詢暫時失敗」;重點是驗路由有接上、且附的是主選單 11 項。
  const msgs = await router.routeMessage("觀光活動", CTX);
  assert.match(msgs[0].text, /觀光活動查詢暫時失敗/);
  assert.deepEqual(qrLabels(lastOf(msgs)), MAIN_LABELS);
});

// ── 生活工具(主選單新成員) ────────────────────────────────────────
test("menu: 「生活工具」開生活子選單;「匯率」走匯率查詢且附生活子選單", async () => {
  const menu = await router.routeMessage("生活工具", CTX);
  assert.deepEqual(qrLabels(lastOf(menu)), LIFE_LABELS);
  // fetch stub 一律 404 → 匯率回「暫時抓不到」;重點是路由有接上、附生活子選單
  const msgs = await router.routeMessage("匯率", CTX);
  assert.match(msgs[0].text, /匯率資料暫時抓不到|今日匯率/);
  assert.deepEqual(qrLabels(lastOf(msgs)), LIFE_LABELS);
});

// ── 惜食位置流程 quick reply 組裝 ──────────────────────────────────
test("menu: 惜食卡 quick reply = 位置 action + 主選單前 7 項,不超量", async () => {
  const msgs = await router.routeMessage("惜食特價", CTX);
  const items = lastOf(msgs).quickReply?.items ?? [];
  assert.equal(items.length, 8, "位置 action 1 顆 + 主選單 7 項");
  assert.equal(items[0].action.type, "location");
  assert.equal(items[0].action.label, "📍 查附近全家庫存");
  assert.deepEqual(
    items.slice(1).map((i) => i.action.label),
    MAIN_LABELS.slice(0, 7),
  );
});
