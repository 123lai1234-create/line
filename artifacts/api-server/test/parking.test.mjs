// 停車場查詢(parking.ts + parking-repo.ts)的 stub 測試:
//   node --test test/parking.test.mjs
// 比照 bike.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 TDX v2 Parking 形狀的 fixture,不打真 API。
// DATABASE_URL 故意清掉,讓位置保存走 in-memory 備援。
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
const bundlePath = path.join(os.tmpdir(), `parking-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/parking.ts";',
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
// 欄位形狀照交通部停車資料標準:CarPark 有 FareDescription、
// CarParkPosition;總車位不在 CarPark,在即時端點的 TotalSpaces。
const park = (CarParkID, zh, address, lat, lon, fare, live = 1) => ({
  CarParkID,
  CarParkName: { Zh_tw: zh },
  Address: address,
  CarParkPosition: { PositionLat: lat, PositionLon: lon },
  FareDescription: fare,
  LiveOccupancyAvailable: live,
});
const TAIPEI_PARKS = [
  park("T001", "府前廣場地下停車場", "台北市信義區松壽路1號", 25.0375, 121.5623, "計時：30元/時(平日)，40元/時(假日)。每日最高收費240元，全程以半小時計費。"),
  park("T002", "峨嵋立體停車場", "台北市萬華區峨嵋街86號", 25.0428, 121.5065, "計時：50元/時。每日最高收費300元。"),
  park("T003", "大安森林公園地下停車場", "台北市大安區新生南路二段1號", 25.033, 121.535, "", 0),
];
const NEWTAIPEI_PARKS = [
  park("N001", "板橋車站地下停車場", "新北市板橋區縣民大道二段7號", 25.014, 121.4637, "計時：30元/時。"),
];

const avail = (CarParkID, TotalSpaces, AvailableSpaces, ServiceStatus = 1) => ({
  CarParkID,
  TotalSpaces,
  AvailableSpaces,
  ServiceStatus,
});
const TAIPEI_AVAIL = [
  avail("T001", 400, 128),
  avail("T002", 300, -1), // -1 = 無即時資料,要顯示「車位資料未提供」
  // T003 故意不在即時清單裡 → 一樣是未提供
];
const NEWTAIPEI_AVAIL = [avail("N001", 200, 0)]; // 剩 0 格(已滿)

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
  if (/Parking\/OffStreet\/CarPark\/City\/Taipei/.test(u)) return json(TAIPEI_PARKS);
  if (/Parking\/OffStreet\/CarPark\/City\/NewTaipei/.test(u)) return json(NEWTAIPEI_PARKS);
  if (/Parking\/OffStreet\/CarPark\/City\//.test(u)) return json([]);
  if (/Parking\/OffStreet\/ParkingAvailability\/City\/Taipei/.test(u)) return json(TAIPEI_AVAIL);
  if (/Parking\/OffStreet\/ParkingAvailability\/City\/NewTaipei/.test(u)) return json(NEWTAIPEI_AVAIL);
  if (/Parking\/OffStreet\/ParkingAvailability\/City\//.test(u)) return json([]);
  if (u.includes("nominatim.openstreetmap.org")) {
    // geocode 備援:只有「市政府」查得到座標(落在府前廣場),其餘查無
    if (u.includes("市政府")) {
      return json([{ lat: "25.0375", lon: "121.5623", display_name: "台北市政府" }]);
    }
    return json([]);
  }
  return json({}, 404);
};

// ── 意圖解析 ───────────────────────────────────────────────────────
test("parking: 意圖解析(需「停車」關鍵字)", () => {
  assert.deepEqual(svc.parseParkingIntent("停車"), { kind: "nearby" });
  assert.deepEqual(svc.parseParkingIntent("附近停車"), { kind: "nearby" });
  assert.deepEqual(svc.parseParkingIntent("停車場"), { kind: "nearby" }); // 選單按鈕文字
  assert.deepEqual(svc.parseParkingIntent("附近停車場"), { kind: "nearby" });
  assert.deepEqual(svc.parseParkingIntent("西門町停車"), { kind: "area", keyword: "西門町" });
  assert.deepEqual(svc.parseParkingIntent("台北車站停車"), { kind: "area", keyword: "台北車站" });
  assert.deepEqual(svc.parseParkingIntent("停車 西門町"), { kind: "area", keyword: "西門町" });
  assert.deepEqual(svc.parseParkingIntent("西門町停車場"), { kind: "area", keyword: "西門町" });
  assert.deepEqual(svc.parseParkingIntent("幫我找西門町停車場"), { kind: "area", keyword: "西門町" });
  assert.equal(svc.parseParkingIntent("台北到花蓮"), null);
  assert.equal(svc.parseParkingIntent("捷運 台北車站到西門"), null); // 捷運句型不搶
  assert.equal(svc.parseParkingIntent("YouBike 西門站"), null); // YouBike 句型不搶
  assert.equal(svc.parseParkingIntent("公車 台北車站"), null); // 公車句型不搶
  assert.equal(svc.hasParkingKeyword("西門町停車"), true);
  assert.equal(svc.hasParkingKeyword("台北到花蓮"), false);
});

// ── 收費摘要 ───────────────────────────────────────────────────────
test("parking: 收費摘要取第一段、過長截斷、空值回空字串", () => {
  assert.equal(
    svc.summarizeFare("計時：30元/時(平日)，40元/時(假日)。每日最高收費240元。"),
    "計時：30元/時(平日)，40元/時(假日)",
  );
  assert.equal(svc.summarizeFare("計時：30元/時。"), "計時：30元/時");
  assert.equal(svc.summarizeFare(""), "");
  assert.equal(svc.summarizeFare(null), "");
  const long = svc.summarizeFare("計時：" + "1".repeat(60));
  assert.ok(long.endsWith("…") && long.length === 43, `應截斷到 42 字加省略號:${long}`);
});

// ── 地名查詢:地址關鍵字 ────────────────────────────────────────────
test("parking 地名: 地址關鍵字命中、剩餘/總車位、收費摘要", async () => {
  const msgs = await svc.parkingReply({ kind: "area", keyword: "松壽路" });
  const text = msgs[0].text;
  assert.match(text, /🅿️ 「松壽路」的停車場/);
  assert.match(text, /・府前廣場地下停車場:剩餘 128 格\(共 400 格\)/);
  assert.match(text, /　收費:計時：30元\/時\(平日\)，40元\/時\(假日\)/);
});

// ── 地名查詢:-1 與缺資料都顯示未提供 ─────────────────────────────
test("parking 地名: AvailableSpaces=-1 → 車位資料未提供,不露負數", async () => {
  const msgs = await svc.parkingReply({ kind: "area", keyword: "峨嵋" });
  const text = msgs[0].text;
  assert.match(text, /・峨嵋立體停車場:車位資料未提供/);
  assert.ok(!text.includes("-1"), "不應把 -1 顯示給使用者");
});

test("parking 地名: 不在即時清單的場 → 未提供;無收費資料不加收費列", async () => {
  const msgs = await svc.parkingReply({ kind: "area", keyword: "大安森林" });
  const text = msgs[0].text;
  assert.match(text, /・大安森林公園地下停車場:車位資料未提供/);
  assert.ok(!text.includes("收費"), "FareDescription 為空時不應出現收費列");
});

// ── 地名查詢:geocode 備援 ────────────────────────────────────────
test("parking 地名: 場名地址都沒對到 → geocode 找附近,最近的排第一", async () => {
  const msgs = await svc.parkingReply({ kind: "area", keyword: "市政府" });
  const text = msgs[0].text;
  assert.match(text, /🅿️ 「市政府」附近的停車場/);
  assert.match(text, /・府前廣場地下停車場\(約 50 公尺\):剩餘 128 格/);
});

test("parking 地名: 場名地址沒對到、地名也查不到 → 友善訊息", async () => {
  const msgs = await svc.parkingReply({ kind: "area", keyword: "火星" });
  assert.match(msgs[0].text, /找不到「火星」這個地方/);
});

// ── 附近查詢 ───────────────────────────────────────────────────────
test("parking 附近: 沒存過位置 → 引導先傳位置", async () => {
  const msgs = await svc.parkingReply({ kind: "nearby" }, "u-parking-never-saved");
  assert.match(msgs[0].text, /還不知道你在哪裡/);
  assert.match(msgs[0].text, /傳送目前位置/);
});

test("parking 附近: 依距離排序、跨台北/新北合併、0 格照實顯示", async () => {
  await svc.saveUserLocation("u-parking-near", { lat: 25.043, lng: 121.507 });
  const msgs = await svc.parkingReply({ kind: "nearby" }, "u-parking-near");
  const text = msgs[0].text;
  assert.match(text, /🅿️ 你附近的停車場/);
  const i1 = text.indexOf("峨嵋立體停車場");
  const i2 = text.indexOf("大安森林公園地下停車場");
  const i3 = text.indexOf("板橋車站地下停車場");
  const i4 = text.indexOf("府前廣場地下停車場");
  assert.ok(i1 >= 0 && i2 > i1 && i3 > i2 && i4 > i3, `距離順序錯誤:\n${text}`);
  assert.match(text, /・峨嵋立體停車場\(約 \d+ 公尺\):車位資料未提供/);
  assert.match(text, /・板橋車站地下停車場\(約 [\d.]+ 公里\):剩餘 0 格\(共 200 格\)/);
});

// ── 官方備援來源鏈(2026-12-25 新增,僅台北) ───────────────────────
// TDX 餘位失敗/回空 → 臺北市停管處 TCMSV 官方檔接手;TCMSV 的
// UPDATETIME 必須在 30 分鐘內(2026-12-25 實查真檔凍結在
// 2026-10-19,守門會擋下)。join 鍵:id 數字部分(TPE0001 ↔ T001)。
function tcmsvTs(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei", weekday: "short", month: "short", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, year: "numeric",
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.month} ${p.day} ${p.hour}:${p.minute}:${p.second} CST ${p.year}`;
}
function tcmsvAvailFile(updateTime) {
  const parkRows = [
    { id: "TPE0001", availablecar: 42 },
    { id: "TPE0002", availablecar: -9 }, // -9 = 未提供
    { id: "TPE0003", availablecar: 7 },
  ];
  for (let i = 0; i < 110; i++) parkRows.push({ id: `TPE9${100 + i}`, availablecar: 3 });
  return { data: { UPDATETIME: updateTime, park: parkRows } };
}
const TCMSV_DESC_FILE = {
  data: {
    UPDATETIME: "Fri Dec 25 09:00:00 CST 2026",
    park: [
      { id: "TPE0001", name: "府前廣場地下停車場", totalcar: 500 },
      { id: "TPE0002", name: "峨嵋立體停車場", totalcar: 300 },
      { id: "TPE0003", name: "大安森林公園地下停車場", totalcar: 800 },
    ],
  },
};
const pkMode = { tdxAvail: "ok", tcmsv: "ok" }; // tdxAvail: ok|empty|down; tcmsv: ok|down|stale
globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  if (u.includes("TCMSV_allavailable")) {
    if (pkMode.tcmsv === "down") return json({}, 503);
    const at = pkMode.tcmsv === "stale" ? "Mon Oct 19 10:26:00 CST 2026" : tcmsvTs(new Date());
    return json(tcmsvAvailFile(at));
  }
  if (u.includes("TCMSV_alldesc")) return json(TCMSV_DESC_FILE);
  const skip = Number(u.match(/\$skip=(\d+)/)?.[1] ?? 0);
  if (skip > 0) return json([]);
  if (/Parking\/OffStreet\/CarPark\/City\/Taipei/.test(u)) return json(TAIPEI_PARKS);
  if (/Parking\/OffStreet\/CarPark\/City\/NewTaipei/.test(u)) return json(NEWTAIPEI_PARKS);
  if (/Parking\/OffStreet\/CarPark\/City\//.test(u)) return json([]);
  if (/Parking\/OffStreet\/ParkingAvailability\/City\/Taipei/.test(u)) {
    if (pkMode.tdxAvail === "down") return json({}, 404);
    if (pkMode.tdxAvail === "empty") return json([]);
    return json(TAIPEI_AVAIL);
  }
  if (/Parking\/OffStreet\/ParkingAvailability\/City\/NewTaipei/.test(u)) return json(NEWTAIPEI_AVAIL);
  if (/Parking\/OffStreet\/ParkingAvailability\/City\//.test(u)) return json([]);
  if (u.includes("nominatim.openstreetmap.org")) {
    // 與上方原始 stub 相同:只有「市政府」查得到座標,其餘查無
    if (u.includes("市政府")) {
      return json([{ lat: "25.0375", lon: "121.5623", display_name: "台北市政府" }]);
    }
    return json([]);
  }
  return json({}, 404);
};
function setPkMode(patch) {
  Object.assign(pkMode, patch);
  svc.resetParkingCacheForTests();
}

test("parking 備援: TDX 回空 → TCMSV 接手,數字與總格數照官方、來源標停管處", async () => {
  setPkMode({ tdxAvail: "empty", tcmsv: "ok" });
  const msgs = await svc.parkingReply({ kind: "area", keyword: "府前廣場" });
  const text = msgs[0].text;
  assert.match(text, /府前廣場地下停車場:剩餘 42 格\(共 500 格\)/);
  assert.match(text, /資料來源:臺北市停管處/);
  assert.ok(!text.includes("查詢暫時失敗"));
});

test("parking 備援: TCMSV availablecar=-9 顯示車位資料未提供,不當 0 格", async () => {
  setPkMode({ tdxAvail: "down", tcmsv: "ok" });
  const msgs = await svc.parkingReply({ kind: "area", keyword: "峨嵋" });
  const text = msgs[0].text;
  assert.match(text, /峨嵋立體停車場:車位資料未提供/);
  assert.ok(!text.includes("剩餘 -9"));
});

test("parking 備援: TCMSV 凍結(實查停在 2026-10-19)→ 視為失敗回暫時失敗", async () => {
  setPkMode({ tdxAvail: "empty", tcmsv: "stale" });
  const msgs = await svc.parkingReply({ kind: "area", keyword: "府前廣場" });
  const text = msgs[0].text;
  assert.match(text, /查詢暫時失敗/);
  assert.ok(!text.includes("剩餘"), "凍結的舊餘位不得顯示");
});

test("parking 備援: 兩來源全滅 → 查詢暫時失敗", async () => {
  setPkMode({ tdxAvail: "down", tcmsv: "down" });
  const msgs = await svc.parkingReply({ kind: "area", keyword: "府前廣場" });
  assert.match(msgs[0].text, /查詢暫時失敗/);
});

test("parking 備援: TDX 正常時來源標 TDX", async () => {
  setPkMode({ tdxAvail: "ok", tcmsv: "down" });
  const msgs = await svc.parkingReply({ kind: "area", keyword: "府前廣場" });
  const text = msgs[0].text;
  assert.match(text, /剩餘 128 格\(共 400 格\)/);
  assert.match(text, /資料來源:交通部 TDX/);
});

test("parseTcmsvTime: CST 以台灣時間(UTC+8)解析", () => {
  assert.equal(
    svc.parseTcmsvTime("Mon Oct 19 10:26:00 CST 2026"),
    Date.UTC(2026, 9, 19, 2, 26, 0),
  );
  assert.equal(svc.parseTcmsvTime("garbage"), null);
});
