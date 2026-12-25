// 高鐵(thsr.ts)與公車(bus.ts)的 stub 測試:
//   node --test test/tdx-services.test.mjs
// 兩個 service 透過共用 tdx.ts 打 TDX v2 API,import 路徑是 extensionless
// (給 esbuild 用),Node 原生跑不起來,所以先用 esbuild 把它們包成一支
// 暫存 .mjs 再 import;全域 fetch 被 stub 換掉,餵 TDX v2 形狀的 fixture,
// 不打真 API、不需要真金鑰(假金鑰只為了讓 isTdxEnabled 與 token 流程走完)。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `tdx-services-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/thsr.ts";',
      'export * from "./src/lib/services/bus.ts";',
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

// ── 台北時間工具(組 fixture 班次時間用) ──────────────────────────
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

// ── TDX fixture ────────────────────────────────────────────────────
const THSR_STATIONS = [
  ["0990", "南港"],
  ["1000", "臺北"],
  ["1010", "板橋"],
  ["1020", "桃園"],
  ["1030", "新竹"],
  ["1035", "苗栗"],
  ["1040", "台中"],
  ["1043", "彰化"],
  ["1047", "雲林"],
  ["1050", "嘉義"],
  ["1060", "台南"],
  ["1070", "左營"],
].map(([StationID, zh]) => ({ StationID, StationName: { Zh_tw: zh } }));

// 1 班已發車(-60 分)+ 6 班未發車,thsrReply 只應回未發車的前 5 班
// 整天時刻表形狀(DailyTimetable/Today):停靠站列,臺北發車 → 台中抵達
const THSR_TRAINS = [-60, 20, 50, 80, 110, 140, 200].map((off, i) => ({
  DailyTrainInfo: { TrainNo: `08${String(10 + i)}` },
  StopTimes: [
    { StationID: "1000", ArrivalTime: `${hhmm(nowMin + off)}:00`, DepartureTime: `${hhmm(nowMin + off)}:00` },
    { StationID: "1040", ArrivalTime: `${hhmm(nowMin + off + 35)}:00`, DepartureTime: `${hhmm(nowMin + off + 35)}:00` },
  ],
}));

const BUS_TAIPEI_STATION = [
  { RouteName: { Zh_tw: "260" }, Direction: 0, StopName: { Zh_tw: "臺北車站" }, EstimateTime: 125, StopStatus: 0 },
  // 同路線同方向的第二筆(較晚),dedupe 應保留 125 秒那筆
  { RouteName: { Zh_tw: "260" }, Direction: 0, StopName: { Zh_tw: "臺北車站" }, EstimateTime: 1500, StopStatus: 0 },
  { RouteName: { Zh_tw: "307" }, Direction: 0, StopName: { Zh_tw: "臺北車站" }, EstimateTime: 30, StopStatus: 0 },
  { RouteName: { Zh_tw: "9" }, Direction: 1, StopName: { Zh_tw: "臺北車站" }, EstimateTime: 905, StopStatus: 0 },
  { RouteName: { Zh_tw: "232" }, Direction: 0, StopName: { Zh_tw: "臺北車站" }, EstimateTime: null, StopStatus: 1 },
];

const BUS_BANQIAO_NEWTAIPEI = [
  { RouteName: { Zh_tw: "99" }, Direction: 0, StopName: { Zh_tw: "板橋車站" }, EstimateTime: 300, StopStatus: 0 },
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) {
    return json({ access_token: "test-token", expires_in: 3600 });
  }
  if (/Rail\/THSR\/Station/.test(u)) return json(THSR_STATIONS);
  if (/Rail\/THSR\/DailyTimetable\/Today/.test(u)) return json(THSR_TRAINS);
  if (/Rail\/THSR\/ODFare\/1000\/to\/1040/.test(u)) {
    return json([
      {
        Fares: [
          { TicketType: 1, FareClass: 1, CabinClass: 2, Price: 1250 },
          { TicketType: 1, FareClass: 2, CabinClass: 1, Price: 350 },
          { TicketType: 1, FareClass: 1, CabinClass: 1, Price: 700 },
        ],
      },
    ]);
  }
  const busMatch = u.match(/Bus\/EstimatedTimeOfArrival\/City\/(\w+)\?/);
  if (busMatch) {
    const city = busMatch[1];
    const stop = u.match(/StopName\/Zh_tw eq '([^']+)'/)?.[1] ?? "";
    if (stop === "臺北車站" || stop === "台北車站") {
      return json(city === "Taipei" ? BUS_TAIPEI_STATION : []);
    }
    if (stop === "板橋車站") {
      return json(city === "NewTaipei" ? BUS_BANQIAO_NEWTAIPEI : []);
    }
    return json([]);
  }
  return json({}, 404);
};

// ── 意圖解析 ───────────────────────────────────────────────────────
test("thsr: 意圖解析(需高鐵關鍵字)", () => {
  assert.deepEqual(svc.parseThsrIntent("高鐵 台北到台中"), { fromName: "台北", toName: "台中" });
  assert.deepEqual(svc.parseThsrIntent("高鐵 台中 台北"), { fromName: "台中", toName: "台北" });
  assert.deepEqual(svc.parseThsrIntent("臺北到左營 高鐵"), { fromName: "臺北", toName: "左營" });
  assert.equal(svc.parseThsrIntent("台北到台中"), null); // 沒關鍵字 → 是台鐵句型
  assert.equal(svc.parseThsrIntent("查高鐵"), null);
  assert.equal(svc.parseThsrIntent("潛水海況"), null);
});

test("bus: 意圖解析(需公車關鍵字,新北線索優先 NewTaipei)", () => {
  assert.deepEqual(svc.parseBusIntent("公車 台北車站"), { stopName: "台北車站", preferNewTaipei: false });
  assert.deepEqual(svc.parseBusIntent("公車 新北 板橋車站"), { stopName: "板橋車站", preferNewTaipei: true });
  assert.deepEqual(svc.parseBusIntent("查公車 捷運劍潭站"), { stopName: "捷運劍潭站", preferNewTaipei: false });
  assert.equal(svc.parseBusIntent("公車到站"), null); // 選單按鈕文字 → router 回範例
  assert.equal(svc.parseBusIntent("公車"), null);
  assert.equal(svc.parseBusIntent("台北車站"), null); // 沒關鍵字不攔截
});

// ── 高鐵回覆 ───────────────────────────────────────────────────────
test("thsr: 回接下來 5 班 + 標準車廂全票,已發車濾除", async () => {
  const msgs = await svc.thsrReply({ fromName: "台北", toName: "台中" });
  const text = msgs[0].text;
  assert.match(text, /🚄 台北 → 台中/);
  assert.match(text, /標準車廂全票 700 元/);
  assert.equal((text.match(/・/g) ?? []).length, 5);
  assert.ok(text.includes(hhmm(nowMin + 20)), "第一班應是 now+20 分那班");
  assert.ok(!text.includes(hhmm(nowMin - 60)), "已發車班次不應出現");
});

test("thsr: 站名對不到 → 友善訊息列出 12 站", async () => {
  const msgs = await svc.thsrReply({ fromName: "火星", toName: "台中" });
  assert.match(msgs[0].text, /找不到高鐵車站「火星」/);
  assert.match(msgs[0].text, /左營/);
});

// ── 公車回覆 ───────────────────────────────────────────────────────
test("bus: 台北車站 ETA 排序/狀態/dedupe", async () => {
  const msgs = await svc.busReply({ stopName: "台北車站", preferNewTaipei: false });
  const text = msgs[0].text;
  assert.match(text, /🚌 臺北車站\(台北市\)/); // 使用者打「台」,TDX 回「臺」也對得上
  const i307 = text.indexOf("307：即將到站");
  const i260 = text.indexOf("260：2 分");
  const i9 = text.indexOf("9：15 分");
  const i232 = text.indexOf("232：尚未發車");
  assert.ok(i307 >= 0 && i260 > i307 && i9 > i260 && i232 > i9, `順序錯誤:\n${text}`);
  assert.ok(!text.includes("25 分"), "260 的第二筆(1500 秒)應被 dedupe 掉");
});

test("bus: Taipei 查無 → 退 NewTaipei", async () => {
  const msgs = await svc.busReply({ stopName: "板橋車站", preferNewTaipei: false });
  assert.match(msgs[0].text, /\(新北市\)/);
  assert.match(msgs[0].text, /99：5 分/);
});

test("bus: 兩市都查無 → 友善訊息,不丟錯誤", async () => {
  const msgs = await svc.busReply({ stopName: "火星站", preferNewTaipei: false });
  assert.match(msgs[0].text, /查不到站牌「火星站」/);
});
