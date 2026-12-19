// 觀光活動查詢(tourism.ts + tourism-repo.ts)的 stub 測試:
//   node --test test/tourism.test.mjs
// 比照 freeway.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 TDX v2 Tourism Activity 形狀的 fixture,
// 不打真 API。日期邏輯用「注入固定基準日」(2026-12-19 10:00 台北)
// 驗證,tourismReply 第二參數傳固定 Date,fixture 全是絕對日期字串,
// 不依賴執行當下的實際日期,避免跨午夜 flake。
// 欄位形狀照 TDX 觀光資訊規格查證(2026-12-19):ActivityID /
// ActivityName / Description / Location / Address / Organizer /
// StartTime / EndTime / Cycle / City。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `tourism-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/tourism.ts";',
      'export * from "./src/lib/services/tourism-repo.ts";',
    ].join("\n"),
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const svc = await import(pathToFileURL(bundlePath).href);

// 固定基準:2026-12-19(六)10:00 台北時間。今天起 14 天 = 12/19–1/2。
const NOW = new Date("2026-12-19T10:00:00+08:00");

// ── TDX fixture ────────────────────────────────────────────────────
const act = (ActivityID, ActivityName, StartTime, EndTime, extra = {}) => ({
  ActivityID,
  ActivityName,
  StartTime,
  EndTime,
  Description: "",
  Location: "",
  Address: "",
  Organizer: "主辦單位",
  City: "",
  ...extra,
});

const LONG_DESC =
  "本展覽匯集院藏精選書畫器物共計三百餘件展品並配合多媒體互動裝置展出期間另有專家導覽與假日講座活動歡迎蒞臨參觀";

const ALL = [
  // 進行中(先結束的排前面):故宮特展 12/31 結束
  act("A1", "故宮年度特展", "2026-12-01T09:00:00+08:00", "2026-12-31T18:00:00+08:00", {
    City: "臺北市",
    Location: "國立故宮博物院",
    Description: LONG_DESC,
  }),
  // 進行中:耶誕城 1/1 才結束,排在故宮之後
  act("A2", "新北歡樂耶誕城", "2026-11-14T17:00:00+08:00", "2027-01-01T22:00:00+08:00", {
    City: "新北市",
    Location: "新北市市民廣場",
  }),
  // 即將開始,依開始日排序:12/20 → 12/21 → 12/25 → 1/2
  act("A9", "台南假日市集", "2026-12-20T09:00:00+08:00", "2026-12-20T17:00:00+08:00", {
    City: "臺南市",
    Location: "台南市中西區國華街",
  }),
  act("A7", "宜蘭一日市集", "2026-12-21T10:00:00+08:00", undefined, {
    City: "宜蘭縣",
    Address: "宜蘭縣宜蘭市中山路一段 1 號",
  }),
  act("A3", "台中跨年市集", "2026-12-25T10:00:00+08:00", "2026-12-27T22:00:00+08:00", {
    City: "臺中市",
    Location: "台中市民廣場",
  }),
  // 邊界:1/2 開始(< 今天+15 天 00:00)→ 要列入
  act("A4", "高雄新年音樂會", "2027-01-02T09:00:00+08:00", "2027-01-02T21:00:00+08:00", {
    City: "高雄市",
    Location: "衛武營國家藝術文化中心",
  }),
  // 邊界:1/3 00:00 開始(= 窗口外)→ 不列
  act("A5", "不該出現的活動", "2027-01-03T00:00:00+08:00", "2027-01-03T12:00:00+08:00", {
    City: "臺北市",
  }),
  // 已結束(昨天結束)→ 不列
  act("A6", "已經結束的活動", "2026-12-10T09:00:00+08:00", "2026-12-18T23:59:00+08:00", {
    City: "臺北市",
  }),
  // 沒有 StartTime → repo 直接丟棄,不列
  act("A8", "沒有開始時間的活動", undefined, "2026-12-25T00:00:00+08:00", { City: "臺北市" }),
];

const TAIPEI = [
  ALL[0],
  act("T2", "台北跨年暖身活動", "2026-12-26T18:00:00+08:00", "2026-12-26T21:00:00+08:00", {
    City: "臺北市",
    Location: "臺北市政府前廣場",
  }),
];
const TAICHUNG = [ALL[4]];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  const skip = Number(u.match(/\$skip=(\d+)/)?.[1] ?? 0);
  if (skip > 0) return json([]); // 分頁:fixture 只放第一頁
  if (u.includes("/Tourism/Activity/Taipei")) return json(TAIPEI);
  if (u.includes("/Tourism/Activity/Taichung")) return json(TAICHUNG);
  if (/\/Tourism\/Activity\/[A-Za-z]+/.test(u)) return json([]); // 其他縣市:無資料
  if (u.includes("/Tourism/Activity?")) return json(ALL);
  return json({}, 404);
};

const city = (code) => svc.tourismCityByCode(code);

// ── 意圖解析 ───────────────────────────────────────────────────────
test("tourism: 意圖解析(recent / city / 不接的句型)", () => {
  assert.deepEqual(svc.parseTourismIntent("最近有什麼活動"), { kind: "recent" });
  assert.deepEqual(svc.parseTourismIntent("這週末活動"), { kind: "recent" });
  assert.deepEqual(svc.parseTourismIntent("週末有什麼活動"), { kind: "recent" });
  assert.deepEqual(svc.parseTourismIntent("觀光活動"), { kind: "recent" });
  assert.deepEqual(svc.parseTourismIntent("台北有什麼活動"), { kind: "city", city: city("Taipei") });
  assert.deepEqual(svc.parseTourismIntent("臺北活動"), { kind: "city", city: city("Taipei") }); // 臺/台混寫
  assert.deepEqual(svc.parseTourismIntent("台中活動"), { kind: "city", city: city("Taichung") });
  assert.deepEqual(svc.parseTourismIntent("高雄展覽"), { kind: "city", city: city("Kaohsiung") });
  assert.deepEqual(svc.parseTourismIntent("台南節慶"), { kind: "city", city: city("Tainan") });
  // 不該接的句型
  assert.equal(svc.parseTourismIntent("今天天氣如何"), null);
  assert.equal(svc.parseTourismIntent("台北到花蓮"), null);
  assert.equal(svc.parseTourismIntent("音樂欣賞"), null);
  assert.equal(svc.parseTourismIntent("我想去台南玩"), null); // 有地名沒活動關鍵字
});

test("tourism: 縣市辨識(同名前綴市縣、裸稱呼預設市)", () => {
  assert.equal(svc.findTourismCity("新竹縣有什麼活動")?.code, "HsinchuCounty");
  assert.equal(svc.findTourismCity("新竹市活動")?.code, "Hsinchu");
  assert.equal(svc.findTourismCity("新竹活動")?.code, "Hsinchu"); // 裸稱呼 → 市
  assert.equal(svc.findTourismCity("嘉義縣活動")?.code, "ChiayiCounty");
  assert.equal(svc.findTourismCity("嘉義活動")?.code, "Chiayi"); // 裸稱呼 → 市
  assert.equal(svc.findTourismCity("連江縣活動")?.code, "LienchiangCounty");
  assert.equal(svc.findTourismCity("金門活動")?.code, "KinmenCounty");
  assert.equal(svc.findTourismCity("火星活動"), null);
});

test("tourism: hasTourismKeyword", () => {
  assert.equal(svc.hasTourismKeyword("最近有什麼活動"), true);
  assert.equal(svc.hasTourismKeyword("台北展覽"), true);
  assert.equal(svc.hasTourismKeyword("股票走勢"), false);
});

// ── 時間解析 ───────────────────────────────────────────────────────
test("tourism: parseTdxTimeMs(無時區尾綴當台北時間、壞字串回 null)", () => {
  assert.equal(svc.parseTdxTimeMs("2026-12-19T10:00:00+08:00"), Date.parse("2026-12-19T10:00:00+08:00"));
  assert.equal(svc.parseTdxTimeMs("2026-12-19T10:00:00"), Date.parse("2026-12-19T10:00:00+08:00"));
  assert.equal(svc.parseTdxTimeMs("not-a-date"), null);
  assert.equal(svc.parseTdxTimeMs(undefined), null);
});

// ── 全台查詢 ───────────────────────────────────────────────────────
test("tourism 全台: 窗口過濾、進行中優先排序、日期/地點/摘要格式", async () => {
  const msgs = await svc.tourismReply({ kind: "recent" }, NOW);
  const text = msgs[0].text;
  assert.match(text, /^🎪 最近 14 天的活動\(12\/19–1\/2\)/);
  // 排序:進行中(故宮→耶誕城)→ 即將開始(12/20→12/21→12/25→1/2)
  const order = ["故宮年度特展", "新北歡樂耶誕城", "台南假日市集", "宜蘭一日市集", "台中跨年市集", "高雄新年音樂會"];
  let prev = -1;
  for (const name of order) {
    const idx = text.indexOf(name);
    assert.ok(idx > prev, `「${name}」順序不對`);
    prev = idx;
  }
  // 窗口外/已結束/缺開始時間的都不出現
  assert.ok(!text.includes("不該出現的活動"));
  assert.ok(!text.includes("已經結束的活動"));
  assert.ok(!text.includes("沒有開始時間的活動"));
  // 進行中標記 + 日期區間 + 縣市・場地
  assert.match(text, /・故宮年度特展\n　12\/1–12\/31\(進行中\)｜台北市・國立故宮博物院｜/);
  // 同日活動只顯示單一日期;Location 已含縣市字根不重複加
  assert.match(text, /・台南假日市集\n　12\/20｜台南市中西區國華街/);
  // 沒 Location 時用 Address;沒 EndTime 時以 StartTime 當單日。
  // Address 本身以縣市開頭(含字根),不再另外加縣市前綴。
  assert.match(text, /・宜蘭一日市集\n　12\/21｜宜蘭縣宜蘭市中山路一段 1 號/);
  // 邊界日 1/2 的活動有列入
  assert.match(text, /・高雄新年音樂會\n　1\/2｜高雄市・衛武營國家藝術文化中心/);
  assert.match(text, /\(資料來源:交通部 TDX\)$/);
});

test("tourism 全台: 活動說明截斷成一行摘要(30 字 + …)", async () => {
  const msgs = await svc.tourismReply({ kind: "recent" }, NOW);
  const text = msgs[0].text;
  assert.ok(text.includes(`${LONG_DESC.slice(0, 30)}…`), "長說明應截斷為前 30 字加省略號");
  assert.ok(!text.includes(LONG_DESC), "不應出現完整長說明");
});

// ── 縣市查詢 ───────────────────────────────────────────────────────
test("tourism 縣市: 台北走縣市端點、標題帶縣市名", async () => {
  const msgs = await svc.tourismReply(svc.parseTourismIntent("台北有什麼活動"), NOW);
  const text = msgs[0].text;
  assert.match(text, /^🎪 台北市最近 14 天的活動\(12\/19–1\/2\)/);
  assert.match(text, /・故宮年度特展/);
  assert.match(text, /・台北跨年暖身活動\n　12\/26｜台北市政府前廣場/);
  assert.ok(!text.includes("台中跨年市集"), "縣市查詢不應混入其他縣市");
});

test("tourism 縣市: 台中(字根比對)查得到活動", async () => {
  const msgs = await svc.tourismReply(svc.parseTourismIntent("台中活動"), NOW);
  assert.match(msgs[0].text, /^🎪 台中市最近 14 天的活動/);
  assert.match(msgs[0].text, /・台中跨年市集\n　12\/25–12\/27｜台中市民廣場/);
});

test("tourism 縣市: 金門無資料 → 友善訊息", async () => {
  const msgs = await svc.tourismReply(svc.parseTourismIntent("金門有什麼活動"), NOW);
  assert.match(msgs[0].text, /金門縣最近 14 天\(12\/19–1\/2\)查不到活動耶/);
});
