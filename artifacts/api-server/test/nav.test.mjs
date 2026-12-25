// 導航問路(nav.ts)的 stub 測試:
//   node --test test/nav.test.mjs
// 比照 tdx-services.test.mjs:esbuild 把 nav.ts 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 TDX v2 與 Nominatim 形狀的 fixture,
// 不打真 API、不需要真金鑰。DATABASE_URL 故意清掉,讓位置保存走
// in-memory 備援路徑(@workspace/db 在沒 DATABASE_URL 時會 throw,
// user-locations.ts 的動態 import + try/catch 應該要接住)。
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
const bundlePath = path.join(os.tmpdir(), `nav-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/nav.ts";',
      'export * from "./src/lib/services/user-locations.ts";',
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

// ── Fixture ────────────────────────────────────────────────────────
// 使用者位置:台北車站旁
const USER_POS = { lat: 25.0485, lng: 121.518 };

const TRA_STATIONS = [
  { StationID: "1000", StationName: { Zh_tw: "臺北" }, StationPosition: { PositionLat: 25.0478, PositionLon: 121.517 } },
  { StationID: "1020", StationName: { Zh_tw: "板橋" }, StationPosition: { PositionLat: 25.0143, PositionLon: 121.4637 } },
  { StationID: "9770", StationName: { Zh_tw: "花蓮" }, StationPosition: { PositionLat: 23.9933, PositionLon: 121.6011 } },
];
const THSR_STATIONS = [
  { StationID: "1000", StationName: { Zh_tw: "臺北" }, StationPosition: { PositionLat: 25.0478, PositionLon: 121.517 } },
  { StationID: "1070", StationName: { Zh_tw: "左營" }, StationPosition: { PositionLat: 22.6872, PositionLon: 120.3089 } },
];
// 台北→花蓮:1 班已發車 + 2 班未發車
// 整天時刻表形狀(DailyTimetable/Today):停靠站列,台北發車 → 花蓮抵達
const TRA_TRAINS = [-30, 30, 90].map((off, i) => ({
  DailyTrainInfo: { TrainNo: `20${i}`, TrainTypeName: { Zh_tw: "自強號" } },
  StopTimes: [
    { StationID: "1000", ArrivalTime: `${hhmm(nowMin + off)}:00`, DepartureTime: `${hhmm(nowMin + off)}:00` },
    { StationID: "9770", ArrivalTime: `${hhmm(nowMin + off + 150)}:00`, DepartureTime: `${hhmm(nowMin + off + 150)}:00` },
  ],
}));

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
  if (u.includes("nominatim.openstreetmap.org")) {
    const q = new URL(String(url)).searchParams.get("q") ?? "";
    if (q.includes("花蓮")) {
      return json([{ lat: "23.9900", lon: "121.6050", display_name: "花蓮縣花蓮市" }]);
    }
    return json([]);
  }
  if (/Rail\/TRA\/Station/.test(u)) return json(TRA_STATIONS);
  if (/Rail\/THSR\/Station/.test(u)) return json(THSR_STATIONS);
  if (/Rail\/TRA\/DailyTimetable\/Today/.test(u)) return json(TRA_TRAINS);
  if (/Rail\/TRA\/TrainLiveBoard/.test(u)) return json([]);
  return json({}, 404);
};

// ── 意圖解析 ───────────────────────────────────────────────────────
test("nav: 意圖解析", () => {
  assert.deepEqual(svc.parseNavIntent("去花蓮怎麼搭"), { destination: "花蓮" });
  assert.deepEqual(svc.parseNavIntent("去花蓮"), { destination: "花蓮" });
  assert.deepEqual(svc.parseNavIntent("我要去花蓮"), { destination: "花蓮" });
  assert.deepEqual(svc.parseNavIntent("怎麼去故宮"), { destination: "故宮" });
  assert.deepEqual(svc.parseNavIntent("故宮怎麼去"), { destination: "故宮" });
  assert.deepEqual(svc.parseNavIntent("帶我去機場"), { destination: "機場" });
  assert.equal(svc.parseNavIntent("問路"), null); // 選單按鈕 → router 回說明
  assert.equal(svc.hasNavKeyword("問路"), true);
  assert.equal(svc.parseNavIntent("高鐵 台北到左營"), null); // 不搶高鐵句型
  assert.equal(svc.parseNavIntent("台北到花蓮"), null); // 不搶台鐵 OD 句型
  assert.equal(svc.parseNavIntent("公車 台北車站"), null); // 不搶公車句型
  assert.equal(svc.parseNavIntent("潛水海況"), null);
});

// ── 距離工具 ───────────────────────────────────────────────────────
test("nav: 距離與最近站", () => {
  const km = svc.distanceKm({ lat: 25.0478, lng: 121.517 }, { lat: 25.0143, lng: 121.4637 });
  assert.ok(km > 5 && km < 7, `台北→板橋直線距離應約 6km,實際 ${km}`);
});

// ── 沒位置 → 引導 ──────────────────────────────────────────────────
test("nav: 沒保存過位置 → 引導先傳位置", async () => {
  const msgs = await svc.navReply({ destination: "花蓮" }, "u-never-saved");
  assert.match(msgs[0].text, /不知道你在哪裡/);
  assert.match(msgs[0].text, /「＋」/);
  assert.match(msgs[0].text, /不會即時追蹤/);
});

// ── 位置事件:保存 + 附近站回覆 ────────────────────────────────────
test("nav: 位置保存與附近站回覆", async () => {
  const msgs = await svc.navLocationReply("u1", USER_POS.lat, USER_POS.lng, "台北市中正區");
  const text = msgs[0].text;
  assert.match(text, /收到你的位置了/);
  assert.match(text, /最近的台鐵:台北站/);
  assert.match(text, /最近的高鐵:台北站/);
  assert.match(text, /去花蓮怎麼搭/);
  const saved = await svc.getUserLocation("u1");
  assert.equal(saved?.lat, USER_POS.lat);
  assert.equal(saved?.lng, USER_POS.lng);
});

// ── 完整問路:台鐵配對 + 班次 ──────────────────────────────────────
test("nav: 去花蓮 → 台北站搭台鐵 + 下車步行提示", async () => {
  const msgs = await svc.navReply({ destination: "花蓮" }, "u1");
  const text = msgs[0].text;
  assert.match(text, /🧭 去花蓮這樣搭/);
  assert.match(text, /先到 台北站/);
  assert.ok(text.includes(hhmm(nowMin + 30)), "應含接下來第一班發車時間");
  assert.ok(!text.includes(hhmm(nowMin - 30)), "已發車班次不應出現");
  assert.match(text, /🏁 下車後:花蓮站離目的地/);
  assert.match(text, /步行約/);
});

// ── 終點查不到 → 友善訊息 ──────────────────────────────────────────
test("nav: 終點 geocode 查不到 → 友善訊息", async () => {
  const msgs = await svc.navReply({ destination: "火星" }, "u1");
  assert.match(msgs[0].text, /找不到「火星」/);
});
