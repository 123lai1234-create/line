// 國內線航班查詢(flight.ts + flight-repo.ts)的 stub 測試:
//   node --test test/flight.test.mjs
// 比照 freeway.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 TDX v2 Air 形狀的 fixture,不打真 API。
// 時間邏輯用注入的固定基準時間(2026-12-19 週六 15:00 台北時間),
// 不依賴執行當下時刻,避免跨午夜 flake。
// 欄位形狀照 TDX 公共運輸-航空 v2 規格轉錄:FIDS 班號是純數字、
// 時間不帶時區、Remark 是中文自由文字;定期時刻表班號含代碼
// (B78725)、星期飛航是 Monday…Sunday 布林。機場代碼以規格為準:
// CYI=嘉義、CMJ=七美(簡報寫的 CMJ=嘉義/QHU 是錯的,規格沒有 QHU)。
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
const bundlePath = path.join(os.tmpdir(), `flight-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/flight.ts";',
      'export * from "./src/lib/services/flight-repo.ts";',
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

// 固定基準時間:2026-12-19(週六)15:00 台北時間
const NOW = new Date("2026-12-19T15:00:00+08:00");

// ── TDX fixture ────────────────────────────────────────────────────
const dep = (FlightNumber, AirlineID, to, sched, est, remark, extra = {}) => ({
  FlightDate: "2026-12-19",
  FlightNumber,
  AirlineID,
  DepartureAirportID: "TSA",
  ArrivalAirportID: to,
  ScheduleDepartureTime: `2026-12-19T${sched}`,
  ...(est ? { EstimatedDepartureTime: `2026-12-19T${est}` } : {}),
  DepartureRemark: remark,
  IsCargo: false,
  ...extra,
});
const TSA_DEPS = [
  dep("8721", "B7", "KNH", "07:10", null, "已飛"), // 已起飛,不列
  dep("8725", "B7", "KNH", "16:10", "16:10", "準時"),
  dep("8727", "B7", "KNH", "17:30", "18:05", "延誤"),
  dep("1271", "AE", "MZG", "16:40", null, "準時"),
  dep("1273", "AE", "MZG", "18:20", null, "取消"),
  dep("8801", "B7", "HUN", "08:15", null, "已飛"), // 花蓮線今天全飛完
  dep("1203", "CI", "NRT", "17:00", null, "準時"), // 國際線,看板要濾掉
  dep("8729", "B7", "KNH", "19:00", null, "準時", { IsCargo: true }), // 貨機,濾掉
];

const arr = (FlightNumber, AirlineID, from, sched, est, remark) => ({
  FlightDate: "2026-12-19",
  FlightNumber,
  AirlineID,
  DepartureAirportID: from,
  ArrivalAirportID: "MZG",
  ScheduleArrivalTime: `2026-12-19T${sched}`,
  ...(est ? { EstimatedArrivalTime: `2026-12-19T${est}` } : {}),
  ArrivalRemark: remark,
  IsCargo: false,
});
const MZG_ARRS = [
  arr("1270", "AE", "TSA", "15:40", null, "準時"),
  arr("8612", "B7", "KHH", "16:20", "16:50", "延誤"),
  arr("2188", "BR", "TPE", "17:10", null, "準時"), // 桃園出發不在國內表,濾掉
];

const ALL_DAYS = { Monday: true, Tuesday: true, Wednesday: true, Thursday: true, Friday: true, Saturday: true, Sunday: true };
const sched = (FlightNumber, AirlineID, from, to, depT, arrT, extra = {}) => ({
  AirlineID,
  FlightNumber,
  DepartureAirportID: from,
  ArrivalAirportID: to,
  DepartureTime: depT,
  ArrivalTime: arrT,
  ScheduleStartDate: "2026-01-01",
  ScheduleEndDate: "2026-12-31",
  ...ALL_DAYS,
  ...extra,
});
const SCHEDULE = [
  sched("B78725", "B7", "TSA", "KNH", "16:10", "17:20"), // 給 FIDS join 抵達時間
  sched("B78727", "B7", "TSA", "KNH", "17:30", "18:40"),
  sched("B78991", "B7", "TSA", "TTT", "09:30", "10:40"), // 備援航線(看板沒有)
  sched("B78993", "B7", "TSA", "TTT", "11:00", "12:10", { ...Object.fromEntries(Object.keys(ALL_DAYS).map((d) => [d, false])), Sunday: true }), // 只飛週日,週六要濾掉
  sched("B78995", "B7", "TSA", "TTT", "13:00", "14:10", { ScheduleStartDate: "2025-01-01", ScheduleEndDate: "2025-12-31" }), // 期間已過,濾掉
];

const AIRLINES = [
  { AirlineID: "B7", AirlineName: { Zh_tw: "立榮航空", En: "UNI AIR" } },
  { AirlineID: "AE", AirlineName: { Zh_tw: "華信航空", En: "Mandarin Airlines" } },
  { AirlineID: "DA", AirlineName: { Zh_tw: "德安航空", En: "Daily Air" } },
  { AirlineID: "CI", AirlineName: { Zh_tw: "中華航空", En: "China Airlines" } },
];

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
  if (u.includes("/Air/FIDS/Airport/Departure/TSA")) return json(TSA_DEPS);
  if (u.includes("/Air/FIDS/Airport/Departure/")) return json([]);
  if (u.includes("/Air/FIDS/Airport/Arrival/MZG")) return json(MZG_ARRS);
  if (u.includes("/Air/FIDS/Airport/Arrival/")) return json([]);
  if (u.includes("/Air/GeneralSchedule/Domestic")) return json(SCHEDULE);
  if (u.includes("/Air/Airline")) return json(AIRLINES);
  return json({}, 404);
};

const ap = (code) => svc.airportByCode(code);

// ── 機場對照(規格查證重點) ─────────────────────────────────────────
test("flight-repo: 機場代碼照規格(CYI=嘉義、CMJ=七美、沒有 QHU)", () => {
  assert.equal(svc.airportByCode("CYI")?.label, "嘉義");
  assert.equal(svc.airportByCode("CMJ")?.label, "七美");
  assert.equal(svc.airportByCode("QHU"), null);
  assert.equal(svc.resolveAirport("台北")?.code, "TSA");
  assert.equal(svc.resolveAirport("澎湖")?.code, "MZG");
  assert.equal(svc.resolveAirport("嘉義")?.code, "CYI");
  assert.equal(svc.resolveAirport("桃園"), null); // 不在國內表
  assert.equal(svc.isDomesticAirport("TSA"), true);
  assert.equal(svc.isDomesticAirport("TPE"), false);
  assert.equal(svc.isDomesticAirport("NRT"), false);
});

// ── 意圖解析 ───────────────────────────────────────────────────────
test("flight: 意圖解析(起訖/看板/飛往/國際線)", () => {
  assert.deepEqual(svc.parseFlightIntent("航班 松山到金門"), { kind: "od", from: ap("TSA"), to: ap("KNH") });
  assert.deepEqual(svc.parseFlightIntent("松山飛馬公"), { kind: "od", from: ap("TSA"), to: ap("MZG") });
  assert.deepEqual(svc.parseFlightIntent("飛機 松山 金門"), { kind: "od", from: ap("TSA"), to: ap("KNH") });
  assert.deepEqual(svc.parseFlightIntent("航班 台北到台東"), { kind: "od", from: ap("TSA"), to: ap("TTT") });
  assert.deepEqual(svc.parseFlightIntent("飛澎湖"), { kind: "inbound", airport: ap("MZG") });
  assert.deepEqual(svc.parseFlightIntent("飛往金門"), { kind: "inbound", airport: ap("KNH") });
  assert.deepEqual(svc.parseFlightIntent("去金門的航班"), { kind: "inbound", airport: ap("KNH") });
  assert.deepEqual(svc.parseFlightIntent("航班 松山"), { kind: "board", airport: ap("TSA") });
  assert.deepEqual(svc.parseFlightIntent("航班 桃園"), {
    kind: "international",
    airport: svc.OUT_OF_SCOPE_AIRPORTS[0],
  });
});

test("flight: 邊界 — 純「A 到 B」是台鐵的、沒有飛字不接", () => {
  assert.equal(svc.parseFlightIntent("台北到花蓮"), null);
  assert.equal(svc.parseFlightIntent("去花蓮怎麼搭"), null);
  assert.equal(svc.parseFlightIntent("高鐵 台北到台中"), null);
  assert.equal(svc.parseFlightIntent("國內航班"), null); // 選單按鈕 → router 回範例
  assert.equal(svc.parseFlightIntent("航班"), null);
  assert.equal(svc.hasFlightKeyword("台北到花蓮"), false);
  assert.equal(svc.hasFlightKeyword("飛澎湖"), true);
  assert.equal(svc.hasFlightKeyword("航班 松山"), true);
  assert.equal(svc.hasFlightKeyword("今天天氣如何"), false);
});

// ── 起訖(FIDS 即時) ────────────────────────────────────────────────
test("flight 起訖: 松山→金門 列接下來的航班、抵達時間 join 時刻表、狀態齊全", async () => {
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 松山到金門"), NOW);
  const text = msgs[0].text;
  assert.match(text, /✈️ 松山 → 金門\(/);
  assert.match(text, /接下來的航班\)/);
  assert.match(text, /・立榮航空 8725 16:10 → 17:20\(準時\)/);
  assert.match(text, /・立榮航空 8727 17:30 → 18:40\(延誤,預估 18:05 出發\)/);
  assert.ok(text.indexOf("8725") < text.indexOf("8727"), "依出發時間排序");
  assert.ok(!text.includes("8721"), "已起飛的不列");
  assert.ok(!text.includes("8729"), "貨機不列");
});

test("flight 起訖: 松山→花蓮 今天全飛完 → 明說,不退時刻表", async () => {
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 松山到花蓮"), NOW);
  assert.match(msgs[0].text, /今天剩下的航班都飛完了/);
});

// ── 起訖(定期時刻表備援) ────────────────────────────────────────────
test("flight 起訖: 看板沒有的航線 → 退定期時刻表並標明、星期/期間過濾", async () => {
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 松山到台東"), NOW);
  const text = msgs[0].text;
  assert.match(text, /✈️ 松山 → 台東\(定期時刻表\)/);
  assert.match(text, /・立榮航空 8991 09:30 → 10:40/);
  assert.ok(!text.includes("8993"), "只飛週日的班次週六不列");
  assert.ok(!text.includes("8995"), "適用期間已過的不列");
  assert.match(text, /定期時刻表僅供參考/);
});

// ── 機場出發看板 ───────────────────────────────────────────────────
test("flight 看板: 松山接下來的出發航班(濾國際線/貨機/已起飛)", async () => {
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 松山"), NOW);
  const text = msgs[0].text;
  assert.match(text, /✈️ 松山機場\(/);
  assert.match(text, /・16:10 立榮航空 8725 → 金門\(準時\)/);
  assert.match(text, /・16:40 華信航空 1271 → 馬公\(準時\)/);
  assert.match(text, /・17:30 立榮航空 8727 → 金門\(延誤,預估 18:05 出發\)/);
  assert.match(text, /・18:20 華信航空 1273 → 馬公\(取消\)/);
  assert.ok(!text.includes("中華航空"), "國際線不列");
  assert.ok(!text.includes("8721"), "已起飛不列");
  assert.ok(!text.includes("8729"), "貨機不列");
  assert.ok(!text.includes("花蓮"), "已飛完的花蓮線不列");
});

// ── 飛往(抵達看板) ─────────────────────────────────────────────────
test("flight 飛往: 飛澎湖 → 馬公抵達看板、濾桃園出發", async () => {
  const msgs = await svc.flightReply(svc.parseFlightIntent("飛澎湖"), NOW);
  const text = msgs[0].text;
  assert.match(text, /✈️ 飛往馬公\(/);
  assert.match(text, /・15:40 華信航空 1270\(松山出發\)\(準時\)/);
  assert.match(text, /・16:20 立榮航空 8612\(高雄出發\)\(延誤,預估 16:50 抵達\)/);
  assert.ok(!text.includes("2188"), "桃園出發不在國內表,不列");
});

// ── 範圍外 / 同機場 ─────────────────────────────────────────────────
test("flight: 桃園 → 國際線友善提示;同起訖 → 友善訊息", async () => {
  const intl = await svc.flightReply(svc.parseFlightIntent("航班 桃園"), NOW);
  assert.match(intl[0].text, /都是國際線,國內航班這裡查不到/);
  const same = await svc.flightReply(svc.parseFlightIntent("航班 松山到松山"), NOW);
  assert.match(same[0].text, /出發和抵達都是「松山」/);
});

// ── 桃園官方備援(2026-12-25 新增) ─────────────────────────────────
// international(桃園)意圖先查桃機公司 ADIP 官方即時航班,有資料
// 給真的出發看板;來源失敗/過期 → 退回原本的國際線提示文字。
// 基準時間沿用 NOW(2026-12-19 15:00 台北)。
const adipRow = (kind, code, name, no, dest, destName, sched, est, dyn) => ({
  "航廈": "T2",
  "種類": kind,
  "航空公司代碼": code,
  "航空公司中文": name,
  "班次": no,
  "機門": "D5",
  "表訂日期": "2026-12-19",
  "表訂時間": sched,
  "預計日期": est ? "2026-12-19" : "",
  "預計時間": est ?? "",
  "往來地點": dest,
  "往來地點中文": destName,
  "航班狀態": dyn,
  "航班動態中文": dyn,
});
function adipFile() {
  const rows = [
    adipRow("D", "BR", "長榮航空", "196", "NRT", "東京成田", "16:20", "16:20", "準時"),
    adipRow("D", "JX", "星宇航空", "802", "KIX", "大阪關西", "17:05", "17:40", "延誤"),
    adipRow("D", "CI", "中華航空", "120", "OKA", "沖繩那霸", "14:00", "14:00", "出發"), // 已過,不列
    adipRow("D", "BR", "長榮航空", "32", "JFK", "紐約甘迺迪", "23:35", "23:35", "準時"),
  ];
  // 新鮮度門檻:今天的筆數 ≥100;補抵達 filler(看板只用 D,不受影響)
  for (let i = 0; i < 120; i++) {
    rows.push(adipRow("A", "BR", "長榮航空", `${900 + i}`, "SIN", "新加坡", "10:00", "10:00", "抵達"));
  }
  return rows;
}
const flMode = { adip: "down" }; // adip: ok|down|stale(今天筆數不足)
globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  if (u.includes("odp.taoyuan-airport.com")) {
    if (flMode.adip === "down") return json({}, 503);
    if (flMode.adip === "stale") {
      // 只有昨天日期的資料 → 新鮮度守門擋下
      return json(adipFile().map((r) => ({ ...r, "表訂日期": "2026-12-18" })));
    }
    return json(adipFile());
  }
  const skip = Number(u.match(/\$skip=(\d+)/)?.[1] ?? 0);
  if (skip > 0) return json([]);
  if (u.includes("/Air/FIDS/Airport/Departure/TSA")) return json(TSA_DEPS);
  if (u.includes("/Air/FIDS/Airport/Departure/")) return json([]);
  if (u.includes("/Air/FIDS/Airport/Arrival/MZG")) return json(MZG_ARRS);
  if (u.includes("/Air/FIDS/Airport/Arrival/")) return json([]);
  if (u.includes("/Air/GeneralSchedule/Domestic")) return json(SCHEDULE);
  if (u.includes("/Air/Airline")) return json(AIRLINES);
  return json({}, 404);
};
function setFlMode(patch) {
  Object.assign(flMode, patch);
  svc.resetTaoyuanFidsCacheForTests();
}

test("flight 備援: 桃機官方有資料 → 桃園出國際線看板,來源標桃園國際機場", async () => {
  setFlMode({ adip: "ok" });
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 桃園"), NOW);
  const text = msgs[0].text;
  assert.match(text, /桃園機場\(12\/19\(週六\) 接下來的出發航班\)/);
  assert.match(text, /・16:20 長榮航空 196 → 東京成田/);
  assert.match(text, /・17:05 星宇航空 802 → 大阪關西\(延誤,預估 17:40 出發\)/);
  assert.ok(!text.includes("沖繩那霸"), "已起飛的航班不列");
  assert.match(text, /資料來源:桃園國際機場/);
  assert.ok(!text.includes("國內航班這裡查不到"));
});

test("flight 備援: 桃機官方掛掉 → 退回原本的國際線提示", async () => {
  setFlMode({ adip: "down" });
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 桃園"), NOW);
  assert.match(msgs[0].text, /都是國際線,國內航班這裡查不到/);
});

test("flight 備援: 桃機官方資料過期(非今天) → 退回原本的國際線提示", async () => {
  setFlMode({ adip: "stale" });
  const msgs = await svc.flightReply(svc.parseFlightIntent("航班 桃園"), NOW);
  assert.match(msgs[0].text, /都是國際線,國內航班這裡查不到/);
  assert.ok(!msgs[0].text.includes("東京成田"), "過期資料不得顯示");
});
