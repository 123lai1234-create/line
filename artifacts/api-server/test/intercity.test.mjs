// 客運(intercity.ts + intercity-repo.ts)的 stub 測試:
//   node --test test/intercity.test.mjs
// 比照 tdx-services.test.mjs:esbuild 打包後 import,全域 fetch 換 stub,
// 餵 TDX v2 Bus InterCity 形狀的 fixture,不打真 API、不用真金鑰。
// 另打包 router.ts 驗意圖排序:「客運 A到B」要走客運,不能被台鐵攔走。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function bundleTo(name, exportsList) {
  const bundlePath = path.join(os.tmpdir(), `${name}-${process.pid}.mjs`);
  await build({
    stdin: { contents: exportsList.join("\n"), resolveDir: artifactDir, loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: bundlePath,
    logLevel: "silent",
  });
  return import(pathToFileURL(bundlePath).href);
}

const svc = await bundleTo("intercity-test", [
  'export * from "./src/lib/services/intercity.ts";',
  'export * from "./src/lib/services/intercity-repo.ts";',
]);
const router = await bundleTo("intercity-router-test", [
  'export * from "./src/lib/services/router.ts";',
]);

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

const ALL_DAYS = { Sunday: 1, Monday: 1, Tuesday: 1, Wednesday: 1, Thursday: 1, Friday: 1, Saturday: 1 };
const NO_DAYS = { Sunday: 0, Monday: 0, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0 };

function route(name, op, dep, dst, type = 13) {
  return {
    RouteUID: `THB${name}`,
    RouteName: { Zh_tw: name },
    BusRouteType: type,
    Operators: [{ OperatorName: { Zh_tw: op } }],
    DepartureStopNameZh: dep,
    DestinationStopNameZh: dst,
  };
}

const ROUTES = [
  route("1815", "國光客運", "臺北轉運站", "金山"),
  route("9005", "中壢客運", "桃園", "臺北"),
  route("9025", "統聯客運", "臺北", "桃園"),
  route("1826", "國光客運", "臺北轉運站", "臺中"),
  route("1816", "國光客運", "臺北", "基隆"),
  route("7777", "測試客運", "臺北", "新竹", 12),
];

function trip(depMin, arrMin, serviceDay = ALL_DAYS, fromName = "起站", toName = "訖站") {
  return {
    TripID: `T${depMin}`,
    ServiceDay: serviceDay,
    StopTimes: [
      { StopSequence: 1, StopName: { Zh_tw: fromName }, DepartureTime: `${hhmm(depMin)}:00` },
      { StopSequence: 2, StopName: { Zh_tw: toName }, ArrivalTime: `${hhmm(arrMin)}:00` },
    ],
  };
}

const SCHEDULES = {
  "1815": [
    {
      RouteName: { Zh_tw: "1815" },
      Direction: 0,
      Timetables: [
        trip(nowMin - 30, nowMin + 60, ALL_DAYS, "臺北轉運站", "金山"),
        trip(nowMin + 25, nowMin + 115, ALL_DAYS, "臺北轉運站", "金山"),
        trip(nowMin + 55, nowMin + 145, ALL_DAYS, "臺北轉運站", "金山"),
        trip(nowMin + 130, nowMin + 220, ALL_DAYS, "臺北轉運站", "金山"),
        // 今天不營運的班次(ServiceDay 全 0),不該出現在結果裡
        trip(nowMin + 200, nowMin + 290, NO_DAYS, "臺北轉運站", "金山"),
      ],
      Frequencys: [],
    },
    {
      RouteName: { Zh_tw: "1815" },
      Direction: 1,
      Timetables: [trip(nowMin + 40, nowMin + 130, ALL_DAYS, "金山", "臺北轉運站")],
      Frequencys: [],
    },
  ],
  // 9005 沒有固定班表,只有班距;OD 查詢(台北→桃園)讀的是返程 Direction 1
  "9005": [
    { RouteName: { Zh_tw: "9005" }, Direction: 0, Timetables: [], Frequencys: [] },
    {
      RouteName: { Zh_tw: "9005" },
      Direction: 1,
      Timetables: [],
      Frequencys: [
        { StartTime: "06:00", EndTime: "22:00", MinHeadwayMins: 20, MaxHeadwayMins: 30, ServiceDay: ALL_DAYS },
      ],
    },
  ],
  "9025": [
    {
      RouteName: { Zh_tw: "9025" },
      Direction: 0,
      Timetables: [
        trip(nowMin + 15, nowMin + 75, ALL_DAYS, "臺北", "桃園"),
        trip(nowMin + 45, nowMin + 105, ALL_DAYS, "臺北", "桃園"),
      ],
      Frequencys: [],
    },
  ],
  "1826": [
    {
      RouteName: { Zh_tw: "1826" },
      Direction: 0,
      Timetables: [trip(nowMin + 35, nowMin + 155, ALL_DAYS, "臺北轉運站", "臺中")],
      Frequencys: [],
    },
  ],
  "7777": [
    {
      RouteName: { Zh_tw: "7777" },
      Direction: 0,
      Timetables: [trip(nowMin + 90, nowMin + 180, ALL_DAYS, "臺北", "新竹")],
      Frequencys: [],
    },
  ],
};

const STOP_OF_ROUTES = {
  "1815": [
    {
      Direction: 0,
      Stops: ["臺北轉運站", "板橋車站", "三重", "蘆洲", "五股", "萬里", "金山"].map((n, i) => ({
        StopSequence: i + 1,
        StopName: { Zh_tw: n },
      })),
    },
  ],
  "7777": [],
};

const ETAS = {
  "1815": [
    { Direction: 0, StopName: { Zh_tw: "臺北轉運站" }, EstimateTime: 1500, StopStatus: 0 },
    { Direction: 0, StopName: { Zh_tw: "臺北轉運站" }, EstimateTime: 300, StopStatus: 0 },
    { Direction: 0, StopName: { Zh_tw: "臺北轉運站" }, EstimateTime: 60, StopStatus: 1 }, // 尚未發車,不算
    { Direction: 1, StopName: { Zh_tw: "金山" }, EstimateTime: 3660, StopStatus: 0 },
  ],
  "7777": [],
};

// ── fetch stub(計數給快取測試用) ─────────────────────────────────
const fetchCounts = new Map();
function count(url) {
  fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
}
function countMatching(substr) {
  let n = 0;
  for (const [u, c] of fetchCounts) if (u.includes(substr)) n += c;
  return n;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  count(u);
  if (u.includes("/openid-connect/token")) {
    return json({ access_token: "test-token", expires_in: 3600 });
  }
  let m;
  if ((m = u.match(/Bus\/Route\/InterCity\/(\w+)\?/))) {
    const r = ROUTES.find((x) => x.RouteName.Zh_tw === m[1]);
    return r ? json([r]) : json({ message: "Resource Not Found" }, 404);
  }
  if (/Bus\/Route\/InterCity\?/.test(u)) return json(ROUTES);
  if ((m = u.match(/Bus\/Schedule\/InterCity\/(\w+)\?/))) {
    return SCHEDULES[m[1]] ? json(SCHEDULES[m[1]]) : json({ message: "err" }, 500);
  }
  if ((m = u.match(/Bus\/StopOfRoute\/InterCity\/(\w+)\?/))) {
    return STOP_OF_ROUTES[m[1]] ? json(STOP_OF_ROUTES[m[1]]) : json({ message: "err" }, 404);
  }
  if ((m = u.match(/Bus\/EstimatedTimeOfArrival\/InterCity\/(\w+)\?/))) {
    return ETAS[m[1]] ? json(ETAS[m[1]]) : json({ message: "err" }, 404);
  }
  return json({}, 404);
};

// ── 意圖解析 ───────────────────────────────────────────────────────
test("intercity: 意圖解析(需客運關鍵字)", () => {
  assert.deepEqual(svc.parseIntercityIntent("客運 1815"), { kind: "route", routeName: "1815" });
  assert.deepEqual(svc.parseIntercityIntent("客運 9005"), { kind: "route", routeName: "9005" });
  assert.deepEqual(svc.parseIntercityIntent("客運 台北到桃園"), { kind: "od", fromName: "台北", toName: "桃園" });
  assert.deepEqual(svc.parseIntercityIntent("客運 台北到台中"), { kind: "od", fromName: "台北", toName: "台中" });
  assert.deepEqual(svc.parseIntercityIntent("客運 台北 桃園"), { kind: "od", fromName: "台北", toName: "桃園" });
  assert.deepEqual(svc.parseIntercityIntent("國道客運 1815"), { kind: "route", routeName: "1815" });
  assert.equal(svc.parseIntercityIntent("查客運"), null); // 選單按鈕文字 → router 回範例
  assert.equal(svc.parseIntercityIntent("客運"), null);
  assert.equal(svc.parseIntercityIntent("台北到桃園"), null); // 沒關鍵字 → 不攔截(台鐵/高鐵句型)
  assert.equal(svc.parseIntercityIntent("公車 台北車站"), null);
  assert.equal(svc.parseIntercityIntent("高鐵 台北到台中"), null);
  assert.equal(svc.parseIntercityIntent("潛水海況"), null);
});

// ── 路線查詢 ───────────────────────────────────────────────────────
test("intercity: 路線查詢(業者/起訖/接下來班次/主要站點/即時)", async () => {
  const msgs = await svc.intercityReply({ kind: "route", routeName: "1815" });
  const text = msgs[0].text;
  assert.match(text, /🚍 1815\(國光客運\)/);
  assert.match(text, /臺北轉運站 → 金山/);
  assert.ok(text.includes(hhmm(nowMin + 25)), "應有 +25 分班次");
  assert.ok(text.includes(hhmm(nowMin + 55)), "應有 +55 分班次");
  assert.ok(text.includes(hhmm(nowMin + 130)), "應有 +130 分班次");
  assert.ok(!text.includes(hhmm(nowMin - 30)), "已發車班次不應出現");
  assert.ok(!text.includes(hhmm(nowMin + 200)), "今日不營運班次(ServiceDay 全 0)不應出現");
  assert.match(text, /返程接下來:/);
  assert.ok(text.includes(hhmm(nowMin + 40)), "返程應有 +40 分班次");
  assert.match(text, /經:臺北轉運站、板橋車站、三重/);
  assert.match(text, /…/, "主要站點超過 6 站要截斷加 …");
  assert.match(text, /即時:臺北轉運站 約 5 分到站;金山 約 61 分到站/);
});

test("intercity: 路線部分資料失敗(班表/站牌/ETA 404)仍回路線基本資料", async () => {
  const msgs = await svc.intercityReply({ kind: "route", routeName: "1816" });
  const text = msgs[0].text;
  assert.match(text, /🚍 1816\(國光客運\)/);
  assert.match(text, /臺北 → 基隆/);
  assert.match(text, /班表資料暫時無法取得/);
  assert.ok(!text.includes("即時:"), "ETA 失敗不應出現即時段落");
});

test("intercity: 查不到路線 → 友善訊息附範例", async () => {
  const msgs = await svc.intercityReply({ kind: "route", routeName: "9999" });
  assert.match(msgs[0].text, /查不到客運路線「9999」/);
  assert.match(msgs[0].text, /客運 1815/);
});

test("intercity repo: API 錯誤回 null 不丟例外(班表端點 500)", async () => {
  assert.equal(await svc.tdxIntercityRepo.schedulesByName("9999"), null);
});

// ── 起訖查詢 ───────────────────────────────────────────────────────
test("intercity: 起訖查詢(順向優先、返程方向班距)", async () => {
  const msgs = await svc.intercityReply({ kind: "od", fromName: "台北", toName: "桃園" });
  const text = msgs[0].text;
  assert.match(text, /🚍 客運 台北 → 桃園\(共 2 條路線\)/);
  const i9025 = text.indexOf("9025");
  const i9005 = text.indexOf("9005");
  assert.ok(i9025 >= 0 && i9005 > i9025, `順向 9025 應排在返程命中的 9005 前面:\n${text}`);
  assert.ok(text.includes(hhmm(nowMin + 15)), "9025 應有接下來班次");
  assert.match(text, /約 20–30 分一班/, "9005 返程方向應顯示班距");
});

test("intercity: 起訖查無 → 友善訊息附範例", async () => {
  const msgs = await svc.intercityReply({ kind: "od", fromName: "火星", toName: "月球" });
  assert.match(msgs[0].text, /查不到「火星 → 月球」的客運路線/);
  assert.match(msgs[0].text, /客運 台北到桃園/);
});

// ── 快取行為 ───────────────────────────────────────────────────────
test("intercity repo: 靜態資料有快取(同路線查兩次,Schedule 只打一次 API)", async () => {
  await svc.intercityReply({ kind: "route", routeName: "7777" });
  await svc.intercityReply({ kind: "route", routeName: "7777" });
  assert.equal(countMatching("Schedule/InterCity/7777"), 1);
  assert.equal(countMatching("Bus/Route/InterCity/7777"), 1);
  assert.equal(countMatching("StopOfRoute/InterCity/7777"), 1);
});

// ── router 意圖排序 ────────────────────────────────────────────────
const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };

test("router: 「客運 台北到台中」走客運,不被台鐵攔走", async () => {
  const msgs = await router.routeMessage("客運 台北到台中", CTX);
  const text = msgs.map((x) => x.text ?? "").join("\n");
  assert.match(text, /🚍 客運 台北 → 台中/);
  assert.match(text, /1826/);
});

test("router: 「客運 1815」走客運路線查詢;「查客運」回範例", async () => {
  const msgs = await router.routeMessage("客運 1815", CTX);
  assert.match(msgs[0].text, /🚍 1815/);
  const guide = await router.routeMessage("查客運", CTX);
  assert.match(guide[0].text, /想查哪條客運/);
  assert.match(guide[0].text, /客運 台北到桃園/);
});
