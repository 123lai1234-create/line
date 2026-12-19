// YouBike 查詢(bike.ts + bike-repo.ts)的 stub 測試:
//   node --test test/bike.test.mjs
// 比照 metro.test.mjs / nav.test.mjs:esbuild 把 service 包成暫存 .mjs
// 再 import,全域 fetch 被 stub 換掉,餵 TDX v2 Bike 形狀的 fixture,
// 不打真 API。DATABASE_URL 故意清掉,讓位置保存走 in-memory 備援。
// fixture 全部與「現在時刻」無關,避免跨午夜 flake。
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
const bundlePath = path.join(os.tmpdir(), `bike-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/bike.ts";',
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

// ── TDX fixture ────────────────────────────────────────────────────
// 站名帶「YouBike2.0_」前綴(TDX 實資料形狀),顯示時要剝掉。
const bst = (StationUID, zh, lat, lon, cap = 40) => ({
  StationUID,
  StationID: StationUID,
  StationName: { Zh_tw: zh },
  StationPosition: { PositionLat: lat, PositionLon: lon },
  BikesCapacity: cap,
  ServiceType: 2,
});
const TAIPEI_STATIONS = [
  bst("TPE001", "YouBike2.0_捷運西門站", 25.042, 121.508),
  bst("TPE002", "YouBike2.0_臺北車站", 25.0478, 121.517, 60),
  bst("TPE003", "YouBike2.0_西門町", 25.0445, 121.5065, 30),
];
const NEWTAIPEI_STATIONS = [
  bst("NTP001", "YouBike2.0_板橋車站", 25.014, 121.464, 50),
  bst("NTP002", "YouBike2.0_捷運府中站", 25.008, 121.459, 36),
];

const av = (StationUID, ServiceStatus, rent, ret, detail = null) => ({
  StationUID,
  ServiceStatus,
  AvailableRentBikes: rent,
  AvailableReturnBikes: ret,
  AvailableRentBikesDetail: detail,
});
const TAIPEI_AVAIL = [
  av("TPE001", 1, 8, 12, { GeneralBikes: 6, ElectricBikes: 2 }),
  av("TPE002", 1, 0, 30, { GeneralBikes: 0, ElectricBikes: 0 }),
  av("TPE003", 2, null, null), // 暫停營運,車數 null
];
const NEWTAIPEI_AVAIL = [av("NTP001", 1, 15, 5), av("NTP002", 1, 3, 20)];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  if (/Bike\/Station\/City\/Taipei/.test(u)) return json(TAIPEI_STATIONS);
  if (/Bike\/Station\/City\/NewTaipei/.test(u)) return json(NEWTAIPEI_STATIONS);
  if (/Bike\/Station\/City\//.test(u)) return json([]);
  if (/Bike\/Availability\/City\/Taipei/.test(u)) return json(TAIPEI_AVAIL);
  if (/Bike\/Availability\/City\/NewTaipei/.test(u)) return json(NEWTAIPEI_AVAIL);
  if (/Bike\/Availability\/City\//.test(u)) return json([]);
  return json({}, 404);
};

// ── 意圖解析 ───────────────────────────────────────────────────────
test("bike: 意圖解析(需 YouBike 關鍵字)", () => {
  assert.deepEqual(svc.parseBikeIntent("YouBike"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("附近YouBike"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("youbike"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("YouBike 附近"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("YouBike 西門站"), { kind: "name", keyword: "西門站" });
  assert.deepEqual(svc.parseBikeIntent("YouBike 捷運西門站"), { kind: "name", keyword: "捷運西門站" });
  assert.equal(svc.parseBikeIntent("公車 台北車站"), null); // 公車句型不搶
  assert.equal(svc.parseBikeIntent("捷運 台北車站到西門"), null); // 捷運句型不搶
  assert.equal(svc.parseBikeIntent("台北到花蓮"), null);
  assert.equal(svc.hasBikeKeyword("我想騎YouBike"), true);
  assert.equal(svc.hasBikeKeyword("台北到花蓮"), false);
});

// 2026-12-19 觸發詞擴充:ubike/微笑單車/借車講法(使用者實測踩到:
// 只認 YouBike 寫法,講 ubike、微笑單車會掉進本地腦)。
test("bike: 意圖解析(ubike/微笑單車/借車講法)", () => {
  assert.deepEqual(svc.parseBikeIntent("ubike"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("UBike"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("u-bike"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("微笑單車"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("附近有微笑單車嗎"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("借腳踏車"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("租腳踏車"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("我想借腳踏車"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("腳踏車哪裡借"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("哪裡可以借腳踏車"), { kind: "nearby" });
  assert.deepEqual(svc.parseBikeIntent("ubike 西門站"), { kind: "name", keyword: "西門站" });
  assert.deepEqual(svc.parseBikeIntent("微笑單車 板橋車站"), { kind: "name", keyword: "板橋車站" });
  assert.deepEqual(svc.parseBikeIntent("西門站哪裡借腳踏車"), { kind: "name", keyword: "西門站" });
  assert.equal(svc.hasBikeKeyword("微笑單車"), true);
  assert.equal(svc.hasBikeKeyword("借單車"), true);
});

// 邊界:只有「腳踏車」沒有借/租或品牌訊號 → 不攔,留給閒聊/本地腦。
test("bike: 邊界(純腳踏車閒聊不攔)", () => {
  assert.equal(svc.parseBikeIntent("我想騎腳踏車去淡水"), null);
  assert.equal(svc.hasBikeKeyword("我想騎腳踏車去淡水"), false);
  assert.equal(svc.parseBikeIntent("腳踏車"), null);
  assert.equal(svc.parseBikeIntent("我想騎腳踏車"), null);
  assert.equal(svc.parseBikeIntent("租車去機場"), null); // 租車不是租腳踏車
  assert.equal(svc.parseBikeIntent("借券賣出"), null); // 股票借券,不是借車
});

// ── 站名查詢 ───────────────────────────────────────────────────────
test("bike 站名: 前綴剝除、可借/可還、電輔車拆分", async () => {
  const msgs = await svc.bikeReply({ kind: "name", keyword: "西門站" });
  const text = msgs[0].text;
  assert.match(text, /🚲 YouBike「西門站」/);
  assert.match(text, /・捷運西門站\(台北市\):可借 8 台、可還 12 格\(含電輔車 2 台\)/);
  assert.ok(!text.includes("YouBike2.0_"), "站名不應露出系統前綴");
  assert.ok(!text.includes("西門町"), "「西門站」不應誤中「西門町」");
});

test("bike 站名: 暫停營運的站顯示暫停、不顯示車數", async () => {
  const msgs = await svc.bikeReply({ kind: "name", keyword: "西門町" });
  const text = msgs[0].text;
  assert.match(text, /・西門町\(台北市\):暫停營運/);
  assert.ok(!text.includes("可借"), "暫停營運不應顯示可借數");
});

test("bike 站名: 跨城市搜尋(板橋在新北市)", async () => {
  const msgs = await svc.bikeReply({ kind: "name", keyword: "板橋" });
  const text = msgs[0].text;
  assert.match(text, /・板橋車站\(新北市\):可借 15 台、可還 5 格/);
});

test("bike 站名: 查不到 → 友善訊息", async () => {
  const msgs = await svc.bikeReply({ kind: "name", keyword: "火星" });
  assert.match(msgs[0].text, /找不到名字裡有「火星」的 YouBike 站/);
});

test("bike 站名: 微笑單車講法端到端(解析→回覆)", async () => {
  const intent = svc.parseBikeIntent("微笑單車 板橋車站");
  const msgs = await svc.bikeReply(intent);
  assert.match(msgs[0].text, /・板橋車站\(新北市\):可借 15 台、可還 5 格/);
});

// ── 附近查詢 ───────────────────────────────────────────────────────
test("bike 附近: 沒存過位置 → 引導先傳位置", async () => {
  const msgs = await svc.bikeReply({ kind: "nearby" }, "u-bike-never-saved");
  assert.match(msgs[0].text, /還不知道你在哪裡/);
  assert.match(msgs[0].text, /傳送目前位置/);
});

test("bike 附近: 依距離排序、跨台北/新北合併、暫停站照實標", async () => {
  await svc.saveUserLocation("u-bike-near", { lat: 25.043, lng: 121.509 });
  const msgs = await svc.bikeReply({ kind: "nearby" }, "u-bike-near");
  const text = msgs[0].text;
  assert.match(text, /🚲 你附近的 YouBike/);
  assert.match(text, /・捷運西門站\(約 \d+ 公尺\):可借 8 台、可還 12 格/);
  const i1 = text.indexOf("捷運西門站");
  const i2 = text.indexOf("西門町");
  const i3 = text.indexOf("台北車站");
  const i4 = text.indexOf("板橋車站");
  const i5 = text.indexOf("捷運府中站");
  assert.ok(i1 >= 0 && i2 > i1 && i3 > i2 && i4 > i3 && i5 > i4, `距離順序錯誤:\n${text}`);
  assert.match(text, /・西門町\(約 \d+ 公尺\):暫停營運/);
  assert.match(text, /・板橋車站\(約 [\d.]+ 公里\):可借 15 台、可還 5 格/);
});
