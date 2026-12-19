// 中央氣象署(cwa.ts)的 stub 測試:
//   node --test test/cwa.test.mjs
// fixture 照氣象署開放資料的公開規格形狀(F-C0032-001 預報、
// W-C0033-001 警特報、E-A0015-001 地震報告),不打真 API;
// 金鑰到手後的第一次實機查詢才是真驗收。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.CWA_API_KEY = "test-cwa-key";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `cwa-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/cwa.ts";',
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
        ReportContent: "12/20 05:30花蓮縣近海發生規模 5.2 有感地震,最大震度花蓮縣 4 級。",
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
            { CountyName: "宜蘭縣", AreaIntensity: "3" },
          ],
        },
      },
    ],
  },
};

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("F-C0032-001")) return new Response(JSON.stringify(FORECAST), { status: 200 });
  if (u.includes("W-C0033-001")) return new Response(JSON.stringify(WARNINGS), { status: 200 });
  if (u.includes("E-A0015-001")) return new Response(JSON.stringify(QUAKE), { status: 200 });
  return new Response("", { status: 404 });
};

const svc = await import(pathToFileURL(bundlePath).href);

test("意圖:天氣/地震/海況放行", () => {
  assert.deepEqual(svc.parseCwaIntent("台北天氣"), { kind: "forecast", county: "臺北市" });
  assert.deepEqual(svc.parseCwaIntent("高雄明天會下雨嗎"), { kind: "forecast", county: "高雄市" });
  assert.deepEqual(svc.parseCwaIntent("天氣"), { kind: "forecast", county: "臺北市" });
  assert.deepEqual(svc.parseCwaIntent("地震"), { kind: "quake" });
  assert.equal(svc.parseCwaIntent("龍洞海況"), null);
  assert.equal(svc.parseCwaIntent("台北到花蓮"), null);
  assert.equal(svc.isCwaEnabled(), true);
});

test("回覆:預報含天氣/溫度/降雨與警特報", async () => {
  const msgs = await svc.cwaReply({ kind: "forecast", county: "臺北市" });
  assert.match(msgs[0].text, /臺北市天氣預報/);
  assert.match(msgs[0].text, /多雲時晴 18~24°C 降雨 20%/);
  assert.match(msgs[0].text, /大雨特報/);
});

test("回覆:地震報告含規模與最大震度排序", async () => {
  const msgs = await svc.cwaReply({ kind: "quake" });
  assert.match(msgs[0].text, /第 114321 號/);
  assert.match(msgs[0].text, /M 5\.2/);
  assert.match(msgs[0].text, /花蓮縣 4/);
  // 臺北市(2級)不應排在宜蘭(3級)前面
  assert.ok(msgs[0].text.indexOf("宜蘭縣 3") < msgs[0].text.indexOf("臺北市 2"));
});
