// 生活看板彙整(life.ts)的 stub 測試:
//   node --test test/life.test.mjs
// fixture 照各上游的公開規格形狀(氣象署預報/警特報/地震、環境部
// AQI、exchangerate-api 匯率、財政部發票 RSS),不打真 API。
// 重點:彙整不重寫抓取,任何一塊上游失敗只讓該區塊變 null。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.CWA_API_KEY = "test-cwa-key";
process.env.MOENV_API_KEY = "test-moenv-key";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `life-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/life.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

const el = (elementName, values) => ({
  elementName,
  time: values.map((v, i) => ({
    startTime: `2026-12-20 ${i === 0 ? "06:00:00" : "18:00:00"}`,
    endTime: `2026-12-20 ${i === 0 ? "18:00:00" : "23:59:59"}`,
    parameter: { parameterName: v },
  })),
});
const FORECAST = {
  records: {
    location: [
      {
        locationName: "臺北市",
        weatherElement: [
          el("Wx", ["多雲時晴", "多雲"]),
          el("PoP", ["20", "30"]),
          el("MinT", ["18", "17"]),
          el("MaxT", ["24", "22"]),
          el("CI", ["舒適", "舒適"]),
        ],
      },
    ],
  },
};
const WARNINGS = {
  records: {
    location: [
      {
        locationName: "臺北市",
        hazardConditions: {
          hazards: { hazard: [{ info: { phenomena: "大雨", significance: "特報" } }] },
        },
      },
    ],
  },
};
const QUAKE = {
  records: {
    Earthquake: [
      {
        EarthquakeNo: 114321,
        ReportContent: "12/20 05:30花蓮縣近海發生規模 5.2 有感地震。",
        EarthquakeInfo: {
          OriginTime: "2026-12-20 05:30:12",
          FocalDepth: 18.5,
          Epicenter: { Location: "花蓮縣政府東方 12.3 公里" },
          Magnitude: { MagnitudeValue: 5.2 },
        },
        Intensity: {
          ShakingArea: [
            { CountyName: "花蓮縣", AreaIntensity: "4" },
            { CountyName: "臺北市", AreaIntensity: "2" },
          ],
        },
      },
    ],
  },
};
const AQI = {
  records: [
    { sitename: "士林", county: "臺北市", aqi: "42", status: "良好", "pm2.5": "10", publishtime: "2026/12/20 10:00" },
    { sitename: "中山", county: "臺北市", aqi: "68", status: "普通", "pm2.5": "20", publishtime: "2026/12/20 10:00" },
    { sitename: "板橋", county: "新北市", aqi: "55", status: "普通", "pm2.5": "15", publishtime: "2026/12/20 10:00" },
  ],
};
// rates[code] = 1 TWD 可換多少該幣別
const FX = {
  result: "success",
  time_last_update_utc: "Sat, 20 Dec 2026 00:00:01 +0000",
  rates: { TWD: 1, USD: 0.032258, JPY: 4.7619, EUR: 0.0274, CNY: 0.2299 },
};
const INVOICE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<item><title><![CDATA[115年 09~10月]]></title><description><![CDATA[<p>特別獎：12345678</p><p>特獎：87654321</p><p>頭獎：11112222、33334444、55556666</p>]]></description></item>
</channel></rss>`;

let cwaShouldFail = false;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("F-C0032-001")) {
    // 失敗情境只打高雄市(快取 key 含縣市,跟已快取的臺北市互不影響)
    if (cwaShouldFail && u.includes(encodeURIComponent("高雄市"))) return new Response("", { status: 500 });
    return new Response(JSON.stringify(FORECAST), { status: 200 });
  }
  if (u.includes("W-C0033-001")) {
    if (cwaShouldFail && u.includes(encodeURIComponent("高雄市"))) return new Response("", { status: 500 });
    return new Response(JSON.stringify(WARNINGS), { status: 200 });
  }
  if (u.includes("E-A0015-001")) return new Response(JSON.stringify(QUAKE), { status: 200 });
  if (u.includes("aqx_p_432")) return new Response(JSON.stringify(AQI), { status: 200 });
  if (u.includes("open.er-api.com")) return new Response(JSON.stringify(FX), { status: 200 });
  if (u.includes("invoice.etax.nat.gov.tw")) return new Response(INVOICE_XML, { status: 200 });
  return new Response("", { status: 404 });
};

const svc = await import(pathToFileURL(bundlePath).href);

test("彙整:五個區塊都組得出來", async () => {
  const d = await svc.getLifeData("臺北市");
  assert.equal(d.county, "臺北市");
  // 天氣:第一時段 + 下一時段
  assert.equal(d.weather.county, "臺北市");
  assert.equal(d.weather.slots.length, 2);
  assert.equal(d.weather.slots[0].wx, "多雲時晴");
  assert.equal(d.weather.slots[0].minT, 18);
  assert.equal(d.weather.slots[0].maxT, 24);
  assert.equal(d.weather.slots[0].pop, 20);
  assert.equal(d.weather.slots[1].wx, "多雲");
  // 地震
  assert.equal(d.quake.no, 114321);
  assert.equal(d.quake.magnitude, 5.2);
  assert.equal(d.quake.location, "花蓮縣政府東方 12.3 公里");
  assert.equal(d.quake.topIntensity[0].county, "花蓮縣");
  // 警特報
  assert.deepEqual(d.alerts, [{ phenomena: "大雨", significance: "特報" }]);
  // AQI:只取臺北市、最差站在 worst(中山 68 > 士林 42)
  assert.equal(d.aqi.worst.site, "中山");
  assert.equal(d.aqi.worst.aqi, 68);
  assert.equal(d.aqi.worst.pm25, 20);
  assert.equal(d.aqi.stations.length, 2);
  assert.match(d.aqi.advice, /普通|口罩|運動/);
  // 匯率:USD/JPY/EUR/CNY,換算回台幣要合理
  assert.deepEqual(d.fx.rates.map((r) => r.code), ["USD", "JPY", "EUR", "CNY"]);
  const usd = d.fx.rates.find((r) => r.code === "USD");
  assert.ok(Math.abs(usd.twd - 31) < 0.01, `USD twd=${usd.twd}`);
  assert.equal(usd.unit, 1);
  const jpy = d.fx.rates.find((r) => r.code === "JPY");
  assert.equal(jpy.unit, 100);
  assert.ok(Math.abs(jpy.twd - 21) < 0.01, `JPY twd=${jpy.twd}`);
  // 發票:最新一期
  assert.equal(d.invoice.title, "115年 09~10月");
  assert.equal(d.invoice.special, "12345678");
  assert.equal(d.invoice.grand, "87654321");
  assert.deepEqual(d.invoice.first, ["11112222", "33334444", "55556666"]);
  assert.ok(d.generatedAt);
});

test("彙整:單一上游失敗只讓該區塊變 null", async () => {
  cwaShouldFail = true;
  try {
    const d = await svc.getLifeData("高雄市");
    assert.equal(d.weather, null);
    assert.equal(d.alerts, null);
    // 其他區塊照常(匯率/發票/地震與縣市無關,發票照樣有)
    assert.ok(d.fx);
    assert.ok(d.invoice);
    assert.ok(d.quake);
  } finally {
    cwaShouldFail = false;
  }
});
