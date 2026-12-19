// 捷運/輕軌(metro.ts + metro-repo.ts)的 stub 測試:
//   node --test test/metro.test.mjs
// 比照 tdx-services.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 TDX v2 Rail/Metro 形狀的 fixture,不打真 API。
// 注意:fixture 全部與「現在時刻」無關(LiveBoard/首末班不做時間過濾),
// 避免重蹈 thsr 跨午夜 fixture 的 flake。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `metro-test-${process.pid}.mjs`);
await build({
  stdin: { contents: 'export * from "./src/lib/services/metro.ts";', resolveDir: artifactDir, loader: "ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const svc = await import(pathToFileURL(bundlePath).href);

// ── TDX fixture ────────────────────────────────────────────────────
const ALL_DAYS = {
  Monday: true, Tuesday: true, Wednesday: true, Thursday: true,
  Friday: true, Saturday: true, Sunday: true, NationalHolidays: true,
};
const st = (StationID, zh) => ({ StationID, StationName: { Zh_tw: zh } });

const TRTC_STATIONS = [
  st("BL01", "頂埔"), st("BL11", "西門"), st("BL12", "臺北車站"), st("BL23", "南港展覽館"),
  st("R27", "紅樹林"), st("R11", "中山"), st("R10", "臺北車站"), st("R02", "象山"),
];
const NTDLRT_STATIONS = [st("V01", "紅樹林"), st("V26", "淡水漁人碼頭")];
const KRTC_STATIONS = [st("R10", "美麗島"), st("R11", "中央公園")];

const sol = (LineID, rows) => ({
  LineID,
  Stations: rows.map(([StationID, zh], i) => ({
    Sequence: i + 1,
    StationID,
    StationName: { Zh_tw: zh },
  })),
});
const TRTC_SOL = [
  sol("BL", [["BL01", "頂埔"], ["BL11", "西門"], ["BL12", "臺北車站"], ["BL23", "南港展覽館"]]),
  sol("R", [["R27", "紅樹林"], ["R11", "中山"], ["R10", "臺北車站"], ["R02", "象山"]]),
];
const NTDLRT_SOL = [sol("V", [["V01", "紅樹林"], ["V26", "淡水漁人碼頭"]])];

const seg = (FromStationID, ToStationID, RunTime, StopTime = 30) =>
  ({ FromStationID, ToStationID, RunTime, StopTime });
const TRTC_S2S = [
  { LineID: "BL", RouteID: "BL-1", TravelTimes: [seg("BL11", "BL12", 150, 25), seg("BL12", "BL11", 150, 25)] },
  { LineID: "R", RouteID: "R-1", TravelTimes: [seg("R11", "R10", 120), seg("R10", "R11", 120)] },
];

const TRTC_BOARD = [
  { LineID: "BL", StationID: "BL11", TripHeadSign: "往南港展覽館", DestinationStationName: { Zh_tw: "南港展覽館" }, EstimateTime: 2 },
  { LineID: "BL", StationID: "BL12", TripHeadSign: "往南港展覽館", DestinationStationName: { Zh_tw: "南港展覽館" }, EstimateTime: 0 },
  { LineID: "BL", StationID: "BL12", TripHeadSign: "往頂埔", DestinationStationName: { Zh_tw: "頂埔" }, EstimateTime: 3 },
  { LineID: "R", StationID: "R10", TripHeadSign: "往象山", DestinationStationName: { Zh_tw: "象山" }, EstimateTime: 1 },
  { LineID: "R", StationID: "R10", TripHeadSign: "往淡水", DestinationStationName: { Zh_tw: "淡水" }, EstimateTime: 5 },
];

const fl = (LineID, StationID, TripHeadSign, FirstTrainTime, LastTrainTime) => ({
  LineID, StationID, TripHeadSign,
  DestinationStationName: { Zh_tw: TripHeadSign.replace(/^往/, "") },
  FirstTrainTime, LastTrainTime, ServiceDay: ALL_DAYS,
});
const TRTC_FL = [
  fl("R", "R11", "往象山", "06:02", "00:41"),
  fl("R", "R11", "往淡水", "06:04", "00:19"),
  fl("R", "R27", "往象山", "06:00", "00:10"),
];
const NTDLRT_FL = [fl("V", "V26", "往紅樹林", "06:00", "23:30")];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  if (/Rail\/Metro\/StationOfLine\/TRTC/.test(u)) return json(TRTC_SOL);
  if (/Rail\/Metro\/StationOfLine\/NTDLRT/.test(u)) return json(NTDLRT_SOL);
  if (/Rail\/Metro\/StationOfLine\//.test(u)) return json([]);
  if (/Rail\/Metro\/Station\/TRTC/.test(u)) return json(TRTC_STATIONS);
  if (/Rail\/Metro\/Station\/NTDLRT/.test(u)) return json(NTDLRT_STATIONS);
  if (/Rail\/Metro\/Station\/KRTC/.test(u)) return json(KRTC_STATIONS);
  if (/Rail\/Metro\/Station\//.test(u)) return json([]);
  if (/Rail\/Metro\/S2STravelTime\/TRTC/.test(u)) return json(TRTC_S2S);
  if (/Rail\/Metro\/S2STravelTime\//.test(u)) return json([]);
  if (/Rail\/Metro\/ODFare\//.test(u)) {
    const from = u.match(/OriginStationID eq '([^']+)'/)?.[1];
    const to = u.match(/DestinationStationID eq '([^']+)'/)?.[1];
    if (u.includes("/ODFare/TRTC") && from === "BL11" && to === "BL12") {
      return json([{
        OriginStationID: "BL11", DestinationStationID: "BL12", TravelTime: 4,
        Fares: [
          { TicketType: 3, FareClass: 1, Price: 16 },
          { TicketType: 1, FareClass: 1, Price: 20 },
        ],
      }]);
    }
    if (u.includes("/ODFare/NTDLRT") && from === "V01" && to === "V26") {
      return json([{
        OriginStationID: "V01", DestinationStationID: "V26", TravelTime: 25,
        Fares: [{ TicketType: 1, FareClass: 1, Price: 20 }],
      }]);
    }
    return json([]);
  }
  if (/Rail\/Metro\/LiveBoard\/TRTC/.test(u)) return json(TRTC_BOARD);
  if (/Rail\/Metro\/LiveBoard\//.test(u)) return json([]);
  if (/Rail\/Metro\/FirstLastTimetable\/TRTC/.test(u)) return json(TRTC_FL);
  if (/Rail\/Metro\/FirstLastTimetable\/NTDLRT/.test(u)) return json(NTDLRT_FL);
  if (/Rail\/Metro\/FirstLastTimetable\//.test(u)) return json([]);
  return json({}, 404);
};

// ── 意圖解析 ───────────────────────────────────────────────────────
test("metro: 意圖解析(需捷運/輕軌開頭)", () => {
  assert.deepEqual(svc.parseMetroIntent("捷運 台北車站到西門"), { kind: "od", fromName: "台北車站", toName: "西門" });
  assert.deepEqual(svc.parseMetroIntent("捷運 台北車站 西門"), { kind: "od", fromName: "台北車站", toName: "西門" });
  assert.deepEqual(svc.parseMetroIntent("捷運 台北車站"), { kind: "station", stationName: "台北車站" });
  assert.deepEqual(svc.parseMetroIntent("捷運班次 西門"), { kind: "station", stationName: "西門" });
  assert.deepEqual(svc.parseMetroIntent("輕軌 淡水漁人碼頭"), { kind: "station", stationName: "淡水漁人碼頭" });
  assert.equal(svc.parseMetroIntent("查捷運"), null); // 選單按鈕文字 → router 回範例
  assert.equal(svc.parseMetroIntent("捷運"), null);
  assert.equal(svc.parseMetroIntent("公車 捷運劍潭站"), null); // 公車站牌名不搶
  assert.equal(svc.parseMetroIntent("台北到花蓮"), null); // 台鐵句型不搶
  assert.equal(svc.hasMetroKeyword("公車 捷運劍潭站"), true); // 有關鍵字,但 router 順序讓公車先判
});

// ── 起訖查詢 ───────────────────────────────────────────────────────
test("metro OD: ODFare 全票+車程、共線方向、下一班", async () => {
  const msgs = await svc.metroReply({ kind: "od", fromName: "西門", toName: "台北車站" });
  const text = msgs[0].text;
  assert.match(text, /🚇 北捷・西門 → 台北車站/);
  assert.match(text, /全票 20 元/); // TicketType 3 的 16 元不能被選中
  assert.match(text, /車程約 4 分/);
  assert.match(text, /往南港展覽館方向/);
  assert.match(text, /下一班約 2 分/);
});

test("metro OD: ODFare 查無 → S2S 區間加總備援車程", async () => {
  const msgs = await svc.metroReply({ kind: "od", fromName: "中山", toName: "台北車站" });
  const text = msgs[0].text;
  assert.match(text, /車程約 2 分/); // R11→R10 RunTime 120 秒
  assert.match(text, /往象山方向/);
  assert.ok(!text.includes("全票"), "沒票價資料就不顯示票價");
});

test("metro OD: 兩端有共同系統時用共同系統(紅樹林→淡水漁人碼頭走淡海輕軌)", async () => {
  const msgs = await svc.metroReply({ kind: "od", fromName: "紅樹林", toName: "淡水漁人碼頭" });
  const text = msgs[0].text;
  assert.match(text, /🚇 淡海輕軌・紅樹林 → 淡水漁人碼頭/);
  assert.match(text, /全票 20 元/);
  assert.match(text, /車程約 25 分/);
});

test("metro OD: 跨系統無共同系統 → 友善分段訊息", async () => {
  const msgs = await svc.metroReply({ kind: "od", fromName: "西門", toName: "淡水漁人碼頭" });
  assert.match(msgs[0].text, /「西門」是北捷、「淡水漁人碼頭」是淡海輕軌/);
  assert.match(msgs[0].text, /不同系統/);
});

test("metro OD: 站名對不到 → 友善訊息", async () => {
  const msgs = await svc.metroReply({ kind: "od", fromName: "火星站", toName: "西門" });
  assert.match(msgs[0].text, /找不到捷運車站「火星站」/);
});

// ── 車站班次查詢 ───────────────────────────────────────────────────
test("metro 班次: LiveBoard 依預估分鐘排序,0 分顯示即將進站", async () => {
  const msgs = await svc.metroReply({ kind: "station", stationName: "台北車站" });
  const text = msgs[0].text;
  assert.match(text, /🚇 捷運・台北車站\(臺北捷運\) 接下來的班次/);
  const i0 = text.indexOf("往南港展覽館:即將進站");
  const i1 = text.indexOf("往象山:約 1 分");
  const i3 = text.indexOf("往頂埔:約 3 分");
  const i5 = text.indexOf("往淡水:約 5 分");
  assert.ok(i0 >= 0 && i1 > i0 && i3 > i1 && i5 > i3, `順序錯誤:\n${text}`);
});

test("metro 班次: 看板無該站資料 → 退首末班車", async () => {
  const msgs = await svc.metroReply({ kind: "station", stationName: "中山" });
  const text = msgs[0].text;
  assert.match(text, /沒有即時班次資料,先給你首末班車/);
  assert.match(text, /往象山:首班 06:02、末班 00:41/);
  assert.match(text, /往淡水:首班 06:04、末班 00:19/);
});

test("metro 班次: 同名站跨系統優先北捷(紅樹林)", async () => {
  const msgs = await svc.metroReply({ kind: "station", stationName: "紅樹林" });
  const text = msgs[0].text;
  assert.match(text, /\(臺北捷運\)/); // 不是淡海輕軌
  assert.match(text, /首班 06:00、末班 00:10/);
});

test("metro 班次: 無 LiveBoard 的系統(淡海輕軌)直接給首末班車", async () => {
  const msgs = await svc.metroReply({ kind: "station", stationName: "淡水漁人碼頭" });
  const text = msgs[0].text;
  assert.match(text, /\(淡海輕軌\)/);
  assert.match(text, /往紅樹林:首班 06:00、末班 23:30/);
});

test("metro 班次: 站名對不到 → 友善訊息", async () => {
  const msgs = await svc.metroReply({ kind: "station", stationName: "火星站" });
  assert.match(msgs[0].text, /找不到捷運車站「火星站」/);
});
