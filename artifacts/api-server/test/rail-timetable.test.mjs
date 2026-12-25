// 台鐵/高鐵時刻表來源鏈(rail-timetable.ts)迴歸測試:
//   node --test test/rail-timetable.test.mjs
// 2026-12-25 故障:TDX DailyTimetable/OD 端點回空資料,bot 把「上游
// 空資料」誤報成「今天剩下的車都開完了」。改版後走整天班次來源鏈
// (台鐵:TDX Today → ODS → GeneralTimetable;高鐵:TDX Today →
// GeneralTimetable),本地過濾起訖。本檔逐一驗:
//   1. 台鐵主來源正常 → 回接下來的班次(已發車濾除)
//   2. 台鐵 TDX 回空 → ODS 備援接手,照樣回得出班次
//   3. 台鐵三來源全滅 → 「查詢暫時失敗」,絕不是「都開完了」
//   4. 有時刻表但該路段無直達 → 「沒有直達」訊息(與都開完了分開)
//   5. 有直達但全發車了 → 才准回「都開完了」
//   6. 高鐵主來源正常 → 回班次
//   7. 高鐵 Today 回空 → GeneralTimetable 備援接手
//   8. 高鐵兩來源全滅 → 「查詢暫時失敗」,不是「都開完了」
//   9. findOdTrains 純函式:方向/停靠判斷
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `rail-timetable-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/train.ts";',
      'export * from "./src/lib/services/thsr.ts";',
      'export * from "./src/lib/services/rail-timetable.ts";',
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

// ── 台北時間工具 ───────────────────────────────────────────────────
function taipeiNowMinutes() {
  const s = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
}
function hhmm(totalMin) {
  const t = ((totalMin % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
const nowMin = taipeiNowMinutes();
const taipeiYyyymmdd = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date()).replace(/-/g, "");

// ── Fixture ────────────────────────────────────────────────────────
const TRA_STATIONS = [
  { StationID: "1000", StationName: { Zh_tw: "臺北" } },
  { StationID: "1020", StationName: { Zh_tw: "板橋" } },
  { StationID: "1080", StationName: { Zh_tw: "桃園" } },
  { StationID: "7000", StationName: { Zh_tw: "花蓮" } },
];
const THSR_STATIONS = [
  { StationID: "0990", StationName: { Zh_tw: "臺北" } },
  { StationID: "1040", StationName: { Zh_tw: "台中" } },
];

function tdxTrain(no, type, stops) {
  return {
    DailyTrainInfo: { TrainNo: no, TrainTypeName: { Zh_tw: type } },
    StopTimes: stops.map(([id, t]) => ({
      StationID: id,
      ArrivalTime: `${t}:00`,
      DepartureTime: `${t}:00`,
    })),
  };
}

// 台北→花蓮:1 班已發車 + 2 班未發車;另 1 班反方向、1 班台北→桃園
const TRA_TODAY_OK = [
  tdxTrain("401", "普悠瑪", [["1000", hhmm(nowMin - 30)], ["7000", hhmm(nowMin + 120)]]),
  tdxTrain("403", "普悠瑪", [["1000", hhmm(nowMin + 30)], ["7000", hhmm(nowMin + 180)]]),
  tdxTrain("405", "普悠瑪", [["1000", hhmm(nowMin + 90)], ["7000", hhmm(nowMin + 240)]]),
  tdxTrain("402", "普悠瑪", [["7000", hhmm(nowMin + 45)], ["1000", hhmm(nowMin + 195)]]),
  tdxTrain("1108", "區間", [["1000", hhmm(nowMin + 15)], ["1020", hhmm(nowMin + 25)], ["1080", hhmm(nowMin + 50)]]),
];

// 台北→花蓮全部已發車
const TRA_TODAY_ALL_GONE = [
  tdxTrain("401", "普悠瑪", [["1000", hhmm(nowMin - 180)], ["7000", hhmm(nowMin - 30)]]),
  tdxTrain("403", "普悠瑪", [["1000", hhmm(nowMin - 120)], ["7000", hhmm(nowMin + 30)]]),
];

// 有台北的車、也有花蓮的車,但沒有同一班台北→花蓮
const TRA_TODAY_NO_DIRECT = [
  tdxTrain("1108", "區間", [["1000", hhmm(nowMin + 15)], ["1020", hhmm(nowMin + 25)]]),
  tdxTrain("402", "普悠瑪", [["7000", hhmm(nowMin + 45)], ["1000", hhmm(nowMin + 195)]]),
];

// ODS 形狀:100 班 filler(台北→板橋)+ 3 班台北→花蓮(1 已發車)
function odsFile() {
  const filler = Array.from({ length: 100 }, (_, i) => ({
    Train: `3${100 + i}`,
    CarClass: "1131",
    TimeInfos: [
      { Station: "1000", Order: "1", ARRTime: `${hhmm(nowMin + 10)}:00`, DEPTime: `${hhmm(nowMin + 10)}:00` },
      { Station: "1020", Order: "2", ARRTime: `${hhmm(nowMin + 20)}:00`, DEPTime: `${hhmm(nowMin + 20)}:00` },
    ],
  }));
  const toHualien = [-30, 40, 100].map((off, i) => ({
    Train: `40${i + 1}`,
    CarClass: "1107",
    TimeInfos: [
      { Station: "1000", Order: "1", ARRTime: `${hhmm(nowMin + off)}:00`, DEPTime: `${hhmm(nowMin + off)}:00` },
      { Station: "7000", Order: "2", ARRTime: `${hhmm(nowMin + off + 150)}:00`, DEPTime: `${hhmm(nowMin + off + 150)}:00` },
    ],
  }));
  return { TrainInfos: [...filler, ...toHualien] };
}
const ODS_LIST_HTML =
  `<html><body><a href="/tra-ods-web/ods/download/dataResource/x/${taipeiYyyymmdd}.json">${taipeiYyyymmdd}.json</a></body></html>`;

const THSR_TODAY_OK = [25, 55].map((off, i) =>
  tdxTrain(`08${20 + i}`, "", [["0990", hhmm(nowMin + off)], ["1040", hhmm(nowMin + off + 35)]]),
);

const THSR_GENERAL = [20, 50].map((off, i) => ({
  GeneralTrainInfo: { TrainNo: `08${30 + i}` },
  ServiceDays: { Sunday: 1, Monday: 1, Tuesday: 1, Wednesday: 1, Thursday: 1, Friday: 1, Saturday: 1 },
  StopTimes: [
    { StationID: "0990", ArrivalTime: `${hhmm(nowMin + off)}:00`, DepartureTime: `${hhmm(nowMin + off)}:00` },
    { StationID: "1040", ArrivalTime: `${hhmm(nowMin + off + 35)}:00`, DepartureTime: `${hhmm(nowMin + off + 35)}:00` },
  ],
}));

// ── 可切換的 fetch stub ────────────────────────────────────────────
const mode = {
  traToday: "ok", // ok | empty | gone | nodirect
  ods: "dead", // ok | dead
  thsrToday: "ok", // ok | empty
  thsrGeneral: "ok", // ok | dead
};
const TRA_TODAY_BY_MODE = {
  ok: TRA_TODAY_OK,
  empty: [],
  gone: TRA_TODAY_ALL_GONE,
  nodirect: TRA_TODAY_NO_DIRECT,
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  if (/Rail\/TRA\/Station/.test(u)) return json(TRA_STATIONS);
  if (/Rail\/THSR\/Station/.test(u)) return json(THSR_STATIONS);
  if (/Rail\/TRA\/TrainLiveBoard/.test(u)) return json([]);
  if (/Rail\/TRA\/DailyTimetable\/Today/.test(u)) return json(TRA_TODAY_BY_MODE[mode.traToday]);
  if (/Rail\/TRA\/GeneralTimetable/.test(u)) return json({}, 404);
  if (u.includes("ods.railway.gov.tw") && u.endsWith("/list")) {
    if (mode.ods === "dead") return json({}, 404);
    return new Response(ODS_LIST_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
  }
  if (u.includes("ods.railway.gov.tw") && u.endsWith(".json")) {
    if (mode.ods === "dead") return json({}, 404);
    return json(odsFile());
  }
  if (/Rail\/THSR\/DailyTimetable\/Today/.test(u)) return json(mode.thsrToday === "ok" ? THSR_TODAY_OK : []);
  if (/Rail\/THSR\/GeneralTimetable/.test(u)) {
    return mode.thsrGeneral === "ok" ? json(THSR_GENERAL) : json({}, 404);
  }
  if (/Rail\/THSR\/ODFare/.test(u)) return json([]);
  return json({}, 404);
};

function setMode(patch) {
  Object.assign(mode, patch);
  svc.resetRailTimetableCacheForTests();
}

// ── 1. 台鐵主來源正常 ──────────────────────────────────────────────
test("train: TDX Today 正常 → 回接下來的班次,已發車濾除", async () => {
  setMode({ traToday: "ok", ods: "dead" });
  const msgs = await svc.trainReply({ fromName: "台北", toName: "花蓮", explicit: true });
  const text = msgs[0].text;
  assert.match(text, /🚆 台北 → 花蓮/);
  assert.ok(text.includes(hhmm(nowMin + 30)), "應含 now+30 那班");
  assert.ok(text.includes(hhmm(nowMin + 90)), "應含 now+90 那班");
  assert.ok(!text.includes(hhmm(nowMin - 30)), "已發車不應出現");
  // 短程:台北→桃園也查得到(同日故障回報的案例之一)
  const msgs2 = await svc.trainReply({ fromName: "台北", toName: "桃園", explicit: true });
  assert.ok(msgs2[0].text.includes(hhmm(nowMin + 15)), "台北→桃園應含區間車那班");
});

// ── 2. TDX 回空 → ODS 備援 ────────────────────────────────────────
test("train: TDX Today 回空 → ODS 備援接手回班次", async () => {
  setMode({ traToday: "empty", ods: "ok" });
  const msgs = await svc.trainReply({ fromName: "台北", toName: "花蓮", explicit: true });
  const text = msgs[0].text;
  assert.match(text, /🚆 台北 → 花蓮/);
  assert.ok(text.includes(hhmm(nowMin + 40)), "ODS 的 now+40 那班應出現");
  assert.ok(text.includes("普悠瑪"), "ODS 車種應由 CarClass 對出普悠瑪");
  assert.ok(!text.includes("都開完了"));
});

// ── 3. 三來源全滅 → 暫時失敗,不是都開完了 ────────────────────────
test("train: 三來源全滅 → 查詢暫時失敗,不得誤報都開完了", async () => {
  setMode({ traToday: "empty", ods: "dead" });
  const msgs = await svc.trainReply({ fromName: "台北", toName: "花蓮", explicit: true });
  const text = msgs[0].text;
  assert.match(text, /查詢暫時失敗/);
  assert.ok(!text.includes("都開完了"), "上游空資料絕不能講成沒車");
});

// ── 4. 無直達 → 沒有直達 ───────────────────────────────────────────
test("train: 有時刻表但無該路段直達 → 沒有直達訊息", async () => {
  setMode({ traToday: "nodirect", ods: "dead" });
  const msgs = await svc.trainReply({ fromName: "台北", toName: "花蓮", explicit: true });
  const text = msgs[0].text;
  assert.match(text, /沒有直達的班次/);
  assert.ok(!text.includes("都開完了"));
});

// ── 5. 全發車 → 都開完了(正確用法) ───────────────────────────────
test("train: 有直達但全發車了 → 都開完了", async () => {
  setMode({ traToday: "gone", ods: "dead" });
  const msgs = await svc.trainReply({ fromName: "台北", toName: "花蓮", explicit: true });
  assert.match(msgs[0].text, /今天剩下的車都開完了/);
});

// ── 6. 高鐵主來源正常 ──────────────────────────────────────────────
test("thsr: DailyTimetable/Today 正常 → 回接下來的班次", async () => {
  setMode({ thsrToday: "ok", thsrGeneral: "dead" });
  const msgs = await svc.thsrReply({ fromName: "台北", toName: "台中" });
  const text = msgs[0].text;
  assert.match(text, /🚄 台北 → 台中/);
  assert.ok(text.includes(hhmm(nowMin + 25)), "應含 now+25 那班");
  assert.ok(!text.includes("都開完了"));
});

// ── 7. 高鐵 Today 回空 → GeneralTimetable 備援 ────────────────────
test("thsr: DailyTimetable/Today 回空 → GeneralTimetable 備援回班次", async () => {
  setMode({ thsrToday: "empty", thsrGeneral: "ok" });
  const msgs = await svc.thsrReply({ fromName: "台北", toName: "台中" });
  const text = msgs[0].text;
  assert.match(text, /🚄 台北 → 台中/);
  assert.ok(text.includes(hhmm(nowMin + 20)), "備援的 now+20 那班應出現");
  assert.ok(!text.includes("都開完了"));
});

// ── 8. 高鐵兩來源全滅 → 暫時失敗 ──────────────────────────────────
test("thsr: 兩來源全滅 → 查詢暫時失敗,不得誤報都開完了", async () => {
  setMode({ thsrToday: "empty", thsrGeneral: "dead" });
  const msgs = await svc.thsrReply({ fromName: "台北", toName: "台中" });
  const text = msgs[0].text;
  assert.match(text, /查詢暫時失敗/);
  assert.ok(!text.includes("都開完了"));
});

// ── 9. findOdTrains 純函式 ─────────────────────────────────────────
test("findOdTrains: 方向相反/未停訖站不算直達", () => {
  const trains = [
    { no: "1", type: "自強", stops: [{ id: "A", arr: "", dep: "08:00" }, { id: "B", arr: "09:00", dep: "" }] },
    { no: "2", type: "自強", stops: [{ id: "B", arr: "", dep: "08:10" }, { id: "A", arr: "09:10", dep: "" }] },
    { no: "3", type: "區間", stops: [{ id: "A", arr: "", dep: "08:20" }, { id: "C", arr: "08:40", dep: "" }] },
  ];
  const od = svc.findOdTrains(trains, "A", "B");
  assert.equal(od.length, 1);
  assert.equal(od[0].no, "1");
  assert.equal(od[0].dep, "08:00");
  assert.equal(od[0].arr, "09:00");
});
