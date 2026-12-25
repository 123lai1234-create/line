// 高速公路路況查詢(freeway.ts + freeway-repo.ts)的 stub 測試:
//   node --test test/freeway.test.mjs
// 比照 parking.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 TDX v2 Road/Traffic 形狀的 fixture,
// 不打真 API。fixture 全部與「現在時刻」無關(資料時間是固定字串),
// 避免跨午夜 flake。
// 欄位形狀照「即時路況資料標準」v2:Section 有 SectionName
// (國道1號(基隆端到基隆))、RoadDirection、RoadSection{Start,End}、
// SectionMile{StartKM,EndKM};Live 有 TravelTime(秒)/TravelSpeed
// (km/h)/CongestionLevel(字串),-1 = 封閉。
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
const bundlePath = path.join(os.tmpdir(), `freeway-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/freeway.ts";',
      'export * from "./src/lib/services/freeway-repo.ts";',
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
// 南下(S)路段以里程順序命名(start 在小里程端);北上(N)以行車
// 順序命名(start 是行車起點、在大里程端)——兩種命名都要能推路徑。
const sec = (SectionID, road, label, dir, start, end, skm, ekm) => ({
  SectionID,
  SectionName: `${road}(${label})`,
  RoadName: road,
  RoadDirection: dir,
  RoadSection: { Start: start, End: end },
  SectionMile: { StartKM: String(skm), EndKM: String(ekm) },
  SectionLength: ekm - skm,
  SpeedLimit: 100,
});
const SECTIONS = [
  // 國道一號 南下
  sec("F1S1", "國道1號", "基隆端到八堵", "S", "基隆端", "八堵", 0, 2.7),
  sec("F1S2", "國道1號", "八堵到大華系統", "S", "八堵", "大華系統", 2.7, 5.1),
  sec("F1S3", "國道1號", "大華系統到汐止", "S", "大華系統", "汐止", 5.1, 10.6),
  sec("F1S4", "國道1號", "汐止到台北", "S", "汐止", "台北", 10.6, 23.1),
  sec("F1S5", "國道1號", "台北到桃園", "S", "台北", "桃園", 23.1, 41.9),
  sec("F1S6", "國道1號", "桃園到中壢", "S", "桃園", "中壢", 41.9, 55.0),
  // 國道一號 北上(行車順序命名)
  sec("F1N1", "國道1號", "八堵到基隆端", "N", "八堵", "基隆端", 0, 2.7),
  sec("F1N2", "國道1號", "大華系統到八堵", "N", "大華系統", "八堵", 2.7, 5.1),
  sec("F1N3", "國道1號", "汐止到大華系統", "N", "汐止", "大華系統", 5.1, 10.6),
  sec("F1N4", "國道1號", "台北到汐止", "N", "台北", "汐止", 10.6, 23.1),
  sec("F1N5", "國道1號", "桃園到台北", "N", "桃園", "台北", 23.1, 41.9),
  sec("F1N6", "國道1號", "中壢到桃園", "N", "中壢", "桃園", 41.9, 55.0),
  // 國道五號 南下/北上
  sec("F5S1", "國道5號", "南港系統到石碇", "S", "南港系統", "石碇", 0, 4.3),
  sec("F5S2", "國道5號", "石碇到坪林", "S", "石碇", "坪林", 4.3, 14.7),
  sec("F5S3", "國道5號", "坪林到頭城", "S", "坪林", "頭城", 14.7, 30.4),
  sec("F5S4", "國道5號", "頭城到宜蘭", "S", "頭城", "宜蘭", 30.4, 38.9),
  sec("F5N1", "國道5號", "石碇到南港系統", "N", "石碇", "南港系統", 0, 4.3),
  sec("F5N2", "國道5號", "坪林到石碇", "N", "坪林", "石碇", 4.3, 14.7),
  sec("F5N3", "國道5號", "頭城到坪林", "N", "頭城", "坪林", 14.7, 30.4),
  sec("F5N4", "國道5號", "宜蘭到頭城", "N", "宜蘭", "頭城", 30.4, 38.9),
  // 國道三號(只有一小段,全順暢)
  sec("F3S1", "國道3號", "土城到鶯歌系統", "S", "土城", "鶯歌系統", 24.0, 34.0),
];

const live = (SectionID, TravelSpeed, TravelTime, CongestionLevel) => ({
  SectionID,
  TravelSpeed,
  TravelTime,
  CongestionLevel,
  CongestionLevelID: "A",
  DataCollectTime: "2026-12-19T23:00:00+08:00",
});
const LIVE = [
  live("F1S1", 88, 110, "1"),
  live("F1S2", -1, -1, "-1"), // 封閉
  live("F1S3", 55, 590, "2"),
  live("F1S4", 22, 780, "4"), // 嚴重壅塞
  live("F1S5", 35, 1500, "3"), // 壅塞
  live("F1S6", 95, 830, "1"),
  live("F1N1", 90, 105, "1"),
  live("F1N2", 85, 170, "1"),
  live("F1N3", 80, 410, "1"),
  live("F1N4", 40, 900, "3"),
  live("F1N5", 90, 760, "1"),
  live("F1N6", 98, 480, "1"),
  live("F5S1", 70, 220, "1"),
  live("F5S2", 65, 570, "2"),
  live("F5S3", 30, 1890, "4"), // 雪隧前大塞
  live("F5S4", 80, 380, "1"),
  live("F5N1", 85, 180, "1"),
  live("F5N2", 82, 460, "1"),
  live("F5N3", 88, 1070, "1"),
  live("F5N4", 86, 360, "1"),
  live("F3S1", 92, 390, "1"),
];

const LEVELS = [
  {
    CongestionLevelID: "A",
    CongestionLevelName: "高速公路壅塞級別",
    Levels: [
      { Level: -1, LevelName: "封閉" },
      { Level: 0, LevelName: "未知" },
      { Level: 1, LevelName: "順暢" },
      { Level: 2, LevelName: "車多" },
      { Level: 3, LevelName: "壅塞" },
      { Level: 4, LevelName: "嚴重壅塞" },
      { Level: 5, LevelName: "極度壅塞" },
    ],
  },
];

const NEWS = [
  { Title: "國道1號北上汐止路段夜間施工公告", Language: "Zh_tw" },
  { Title: "國道5號雪山隧道假日高乘載管制", Language: "Zh_tw" },
  { Title: "Freeway maintenance notice", Language: "En_us" },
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
  if (u.includes("/Road/Traffic/Section/Freeway")) return json(SECTIONS);
  if (u.includes("/Road/Traffic/Live/Freeway")) return json(LIVE);
  if (u.includes("/Road/Traffic/CongestionLevel/Freeway")) return json(LEVELS);
  if (u.includes("/Road/Traffic/Live/News/Freeway")) return json(NEWS);
  return json({}, 404);
};

const def = (key) => svc.freewayByKey(key);

// ── 意圖解析 ───────────────────────────────────────────────────────
test("freeway: 意圖解析(總覽/起訖/地區/unknown)", () => {
  assert.deepEqual(svc.parseFreewayIntent("國道一號塞嗎"), { kind: "overview", def: def("1") });
  assert.deepEqual(svc.parseFreewayIntent("國1路況"), { kind: "overview", def: def("1") });
  assert.deepEqual(svc.parseFreewayIntent("國道１號路況"), { kind: "overview", def: def("1") }); // 全形數字
  assert.deepEqual(svc.parseFreewayIntent("中山高"), { kind: "overview", def: def("1") });
  assert.deepEqual(svc.parseFreewayIntent("中山高速公路路況"), { kind: "overview", def: def("1") });
  assert.deepEqual(svc.parseFreewayIntent("福高路況"), { kind: "overview", def: def("3") });
  assert.deepEqual(svc.parseFreewayIntent("二高塞嗎"), { kind: "overview", def: def("3") });
  assert.deepEqual(svc.parseFreewayIntent("雪隧塞嗎"), { kind: "overview", def: def("5") });
  assert.deepEqual(svc.parseFreewayIntent("北宜高"), { kind: "overview", def: def("5") });
  assert.deepEqual(svc.parseFreewayIntent("國三甲路況"), { kind: "overview", def: def("3甲") });
  assert.deepEqual(svc.parseFreewayIntent("國道十號路況"), { kind: "overview", def: def("10") });
  assert.deepEqual(svc.parseFreewayIntent("國道一號 台北到桃園"), {
    kind: "od", def: def("1"), fromName: "台北", toName: "桃園",
  });
  assert.deepEqual(svc.parseFreewayIntent("國道 台北到桃園"), {
    kind: "od", def: null, fromName: "台北", toName: "桃園",
  });
  assert.deepEqual(svc.parseFreewayIntent("台北到桃園路況"), {
    kind: "od", def: null, fromName: "台北", toName: "桃園",
  });
  assert.deepEqual(svc.parseFreewayIntent("去花蓮路況"), { kind: "area", place: "花蓮" });
  assert.deepEqual(svc.parseFreewayIntent("國道七號路況"), { kind: "unknown", key: "7" });
  // 不該接的句型
  assert.equal(svc.parseFreewayIntent("去花蓮怎麼搭"), null); // 問路的
  assert.equal(svc.parseFreewayIntent("國道一號怎麼走"), null); // 帶「怎麼」不接
  assert.equal(svc.parseFreewayIntent("台北到花蓮"), null); // 純 OD 是台鐵的
  assert.equal(svc.parseFreewayIntent("高鐵 台北到台中"), null);
  assert.equal(svc.parseFreewayIntent("客運 台北到桃園"), null);
  assert.equal(svc.parseFreewayIntent("國道路況"), null); // 選單按鈕 → router 回範例
  assert.equal(svc.parseFreewayIntent("國道"), null);
});

test("freeway: hasFreewayKeyword 邊界(去X路況算、去X怎麼搭不算)", () => {
  assert.equal(svc.hasFreewayKeyword("國道一號塞嗎"), true);
  assert.equal(svc.hasFreewayKeyword("去花蓮路況"), true);
  assert.equal(svc.hasFreewayKeyword("國道路況"), true);
  assert.equal(svc.hasFreewayKeyword("去花蓮怎麼搭"), false);
  assert.equal(svc.hasFreewayKeyword("台北到花蓮"), false);
  assert.equal(svc.hasFreewayKeyword("高鐵 台北到台中"), false);
  assert.equal(svc.hasFreewayKeyword("今天天氣如何"), false);
});

// ── 總覽 ───────────────────────────────────────────────────────────
test("freeway 總覽: 國一列出封閉+壅塞路段、順暢段不列、附該國道消息", async () => {
  const msgs = await svc.freewayReply({ kind: "overview", def: def("1") });
  const text = msgs[0].text;
  assert.match(text, /🛣️ 國道一號\(中山高速公路\)目前路況\(資料時間 23:00\)/);
  assert.match(text, /有 4 個路段壅塞\/封閉/);
  assert.match(text, /・南下 八堵到大華系統:封閉/);
  assert.match(text, /・南下 汐止到台北:時速 22 公里\(嚴重壅塞\)/);
  assert.match(text, /・南下 台北到桃園:時速 35 公里\(壅塞\)/);
  assert.match(text, /・北上 台北到汐止:時速 40 公里\(壅塞\)/);
  assert.ok(!text.includes("中壢"), "順暢路段不應出現在壅塞清單");
  assert.match(text, /・📰 國道1號北上汐止路段夜間施工公告/);
  assert.ok(!text.includes("國道5號"), "別條國道的消息不應混入");
});

test("freeway 總覽: 全線順暢 → 明說順暢 + 最慢路段", async () => {
  const msgs = await svc.freewayReply({ kind: "overview", def: def("3") });
  const text = msgs[0].text;
  assert.match(text, /🛣️ 國道三號/);
  assert.match(text, /目前大致順暢 ✅/);
  assert.match(text, /・南下 土城到鶯歌系統:時速 92 公里\(順暢\)/);
});

test("freeway 總覽: 國五(雪隧)壅塞路段與消息", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("雪隧塞嗎"));
  const text = msgs[0].text;
  assert.match(text, /🛣️ 國道五號/);
  assert.match(text, /・南下 坪林到頭城:時速 30 公里\(嚴重壅塞\)/);
  assert.match(text, /・📰 國道5號雪山隧道假日高乘載管制/);
});

// ── 起訖 ───────────────────────────────────────────────────────────
test("freeway 起訖: 國一南下 台北→桃園,旅行時間加總+壅塞路段", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("國道一號 台北到桃園"));
  const text = msgs[0].text;
  assert.match(text, /🛣️ 國道一號 台北 → 桃園\(南下\)/);
  assert.match(text, /・預估車程約 25 分/); // 1500 秒
  assert.match(text, /・南下 台北到桃園:時速 35 公里\(壅塞\)/);
});

test("freeway 起訖: 跨多路段 汐止→桃園,時間加總兩段", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("國道一號 汐止到桃園"));
  const text = msgs[0].text;
  assert.match(text, /・預估車程約 38 分/); // 780 + 1500 = 2280 秒
  assert.match(text, /・南下 汐止到台北:時速 22 公里\(嚴重壅塞\)/);
});

test("freeway 起訖: 反向 桃園→台北 走北上、不是南下那段", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("國道一號 桃園到台北"));
  const text = msgs[0].text;
  assert.match(text, /🛣️ 國道一號 桃園 → 台北\(北上\)/);
  assert.match(text, /・預估車程約 13 分/); // 北上 760 秒
  assert.match(text, /最慢在 桃園到台北/);
  assert.ok(!text.includes("南下"), "反向不應混到南下資料");
});

test("freeway 起訖: 沒給編號(國道/路況句型)也能推斷國一", async () => {
  for (const q of ["國道 台北到桃園", "台北到桃園路況"]) {
    const msgs = await svc.freewayReply(svc.parseFreewayIntent(q));
    assert.match(msgs[0].text, /🛣️ 國道一號 台北 → 桃園\(南下\)/, `「${q}」應推斷國一南下`);
    assert.match(msgs[0].text, /・預估車程約 25 分/);
  }
});

test("freeway 起訖: 行經封閉路段 → 警告改道、不給車程", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("國道一號 基隆到汐止"));
  const text = msgs[0].text;
  assert.match(text, /⚠️ 行經路段有封閉/);
  assert.match(text, /・南下 八堵到大華系統:封閉/);
  assert.ok(!text.includes("預估車程"), "有封閉時不應給預估車程");
});

test("freeway 起訖: 交流道找不到 → 友善訊息", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("國道一號 台北到火星"));
  assert.match(msgs[0].text, /找不到「台北 → 火星」這段路/);
});

// ── 地區 / unknown ─────────────────────────────────────────────────
test("freeway 地區: 花蓮沒有國道 → 明說查不到", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("去花蓮路況"));
  assert.match(msgs[0].text, /查不到行經「花蓮」的國道路段/);
});

test("freeway 地區: 頭城 → 列出國五雙向行經路段", async () => {
  const msgs = await svc.freewayReply({ kind: "area", place: "頭城" });
  const text = msgs[0].text;
  assert.match(text, /🛣️ 行經「頭城」的國道路段/);
  assert.match(text, /・國道五號 南下 坪林到頭城:時速 30 公里\(嚴重壅塞\)/);
  assert.match(text, /・國道五號 北上 宜蘭到頭城:時速 86 公里\(順暢\)/);
});

test("freeway unknown: 國道七號友善回覆", async () => {
  const msgs = await svc.freewayReply(svc.parseFreewayIntent("國道七號路況"));
  assert.match(msgs[0].text, /「國道7號」我這邊還沒有路況資料/);
});

// ── 官方備援來源鏈(2026-12-25 新增) ───────────────────────────────
// TDX Live 失敗/回空 → 高公局 LiveTraffic.xml 接手(欄位同標準);
// 官方檔 UpdateTime 過期視為失敗;兩來源全滅 → 查詢暫時失敗。
function taipeiIso(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+08:00`;
}
function nfbXml(updateIso) {
  const row = (id, speed, time, level) =>
    `\t\t<LiveTraffic>\n\t\t\t<SectionID>${id}</SectionID>\n\t\t\t<TravelTime>${time}</TravelTime>\n\t\t\t<TravelSpeed>${speed}</TravelSpeed>\n\t\t\t<CongestionLevelID>A</CongestionLevelID>\n\t\t\t<CongestionLevel>${level}</CongestionLevel>\n\t\t\t<DataCollectTime>${updateIso}</DataCollectTime>\n\t\t</LiveTraffic>`;
  return `<?xml version='1.0' encoding='utf-8'?>\n<LiveTrafficList xmlns="http://traffic.transportdata.tw/standard/traffic/schema/">\n\t<UpdateTime>${updateIso}</UpdateTime>\n\t<UpdateInterval>60</UpdateInterval>\n\t<LiveTraffics>\n${[
    row("F1S1", 88, 110, 1),
    row("F1S2", -1, -1, -1), // 封閉
    row("F1S3", 55, 590, 2),
    row("F1S4", 22, 780, 4), // 嚴重壅塞
    row("F1S5", 35, 1500, 3), // 壅塞
    row("F1S6", 95, 830, 1),
    row("F5S3", 30, 1890, 4),
  ].join("\n")}\n\t</LiveTraffics>\n</LiveTrafficList>`;
}
const fwMode = { tdxLive: "ok", nfb: "ok" }; // tdxLive: ok|empty|down; nfb: ok|down|stale
globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("/openid-connect/token")) return json({ access_token: "test-token", expires_in: 3600 });
  if (u.includes("tisvcloud.freeway.gov.tw")) {
    if (fwMode.nfb === "down") return new Response("nope", { status: 503 });
    const at = fwMode.nfb === "stale"
      ? taipeiIso(new Date(Date.now() - 2 * 3600 * 1000))
      : taipeiIso(new Date());
    return new Response(nfbXml(at), { status: 200, headers: { "Content-Type": "application/xml" } });
  }
  const skip = Number(u.match(/\$skip=(\d+)/)?.[1] ?? 0);
  if (skip > 0) return json([]);
  if (u.includes("/Road/Traffic/Section/Freeway")) return json(SECTIONS);
  if (u.includes("/Road/Traffic/Live/Freeway")) {
    if (fwMode.tdxLive === "down") return json({}, 404);
    if (fwMode.tdxLive === "empty") return json([]);
    return json(LIVE);
  }
  if (u.includes("/Road/Traffic/CongestionLevel/Freeway")) return json(LEVELS);
  if (u.includes("/Road/Traffic/Live/News/Freeway")) return json(NEWS);
  return json({}, 404);
};
function setFwMode(patch) {
  Object.assign(fwMode, patch);
  svc.resetFreewayCacheForTests();
}

test("freeway 備援: TDX Live 回空 → 高公局官方檔接手,來源標高速公路局", async () => {
  setFwMode({ tdxLive: "empty", nfb: "ok" });
  const msgs = await svc.freewayReply({ kind: "overview", def: def("1") });
  const text = msgs[0].text;
  assert.match(text, /汐止到台北:時速 22 公里\(嚴重壅塞\)/);
  assert.match(text, /八堵到大華系統:封閉/);
  assert.match(text, /資料來源:高速公路局/);
  assert.ok(!text.includes("查詢暫時失敗"));
});

test("freeway 備援: TDX 掛掉 → 官方檔接手起訖車程", async () => {
  setFwMode({ tdxLive: "down", nfb: "ok" });
  const msgs = await svc.freewayReply({ kind: "od", def: def("1"), fromName: "台北", toName: "桃園" });
  const text = msgs[0].text;
  assert.match(text, /預估車程約 25 分/);
  assert.match(text, /時速 35 公里/);
  assert.match(text, /資料來源:高速公路局/);
});

test("freeway 備援: 兩來源全滅 → 查詢暫時失敗", async () => {
  setFwMode({ tdxLive: "down", nfb: "down" });
  const msgs = await svc.freewayReply({ kind: "overview", def: def("1") });
  const text = msgs[0].text;
  assert.match(text, /查詢暫時失敗/);
  assert.ok(!text.includes("時速"), "全滅時不得出現任何速度數字");
});

test("freeway 備援: 官方檔過期 → 視為失敗,不把舊資料當即時", async () => {
  setFwMode({ tdxLive: "empty", nfb: "stale" });
  const msgs = await svc.freewayReply({ kind: "overview", def: def("1") });
  assert.match(msgs[0].text, /查詢暫時失敗/);
});

test("freeway 備援: TDX 正常時來源標 TDX", async () => {
  setFwMode({ tdxLive: "ok", nfb: "down" });
  const msgs = await svc.freewayReply({ kind: "overview", def: def("1") });
  assert.match(msgs[0].text, /資料來源:交通部 TDX/);
});

test("parseLiveTrafficXml: 過期回 null、封閉與級別解析正確", () => {
  const fresh = svc.parseLiveTrafficXml(nfbXml(taipeiIso(new Date())));
  assert.ok(fresh);
  assert.equal(fresh.get("F1S2").closed, true);
  assert.equal(fresh.get("F1S4").level, 4);
  assert.equal(fresh.get("F1S4").travelSpeed, 22);
  const stale = svc.parseLiveTrafficXml(nfbXml(taipeiIso(new Date(Date.now() - 3600 * 1000))));
  assert.equal(stale, null);
});
