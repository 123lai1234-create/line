// 空氣品質(aqi.ts)的 stub 測試:
//   node --test test/aqi.test.mjs
// fixture 照環境部 aqx_p_432 的公開欄位形狀,不打真 API。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.MOENV_API_KEY = "test-moenv-key";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `aqi-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/aqi.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

const FIXTURE = {
  records: [
    { sitename: "士林", county: "臺北市", aqi: "62", status: "普通", "pm2.5": "18", publishtime: "2026/12/20 00:00" },
    { sitename: "松山", county: "臺北市", aqi: "118", status: "對敏感族群不健康", "pm2.5": "41", publishtime: "2026/12/20 00:00" },
    { sitename: "左營", county: "高雄市", aqi: "45", status: "良好", "pm2.5": "11", publishtime: "2026/12/20 00:00" },
  ],
};
globalThis.fetch = async () =>
  new Response(JSON.stringify(FIXTURE), { status: 200, headers: { "content-type": "application/json" } });

const svc = await import(pathToFileURL(bundlePath).href);

test("意圖:空氣品質與縣市", () => {
  assert.deepEqual(svc.parseAqiIntent("空氣品質"), { kind: "county", county: "臺北市" });
  assert.deepEqual(svc.parseAqiIntent("高雄空氣好嗎"), { kind: "county", county: "高雄市" });
  assert.deepEqual(svc.parseAqiIntent("今天 PM2.5 多少"), { kind: "county", county: "臺北市" });
  assert.equal(svc.parseAqiIntent("台北到花蓮"), null);
  assert.equal(svc.isAqiEnabled(), true);
});

test("回覆:測站依 AQI 由差到好、含口罩建議", async () => {
  const msgs = await svc.aqiReply({ kind: "county", county: "臺北市" });
  assert.match(msgs[0].text, /松山:AQI 118/);
  assert.match(msgs[0].text, /PM2.5 41/);
  assert.ok(msgs[0].text.indexOf("松山") < msgs[0].text.indexOf("士林"), "最差的站排前面");
  assert.match(msgs[0].text, /戴口罩/);
  assert.ok(!msgs[0].text.includes("左營"), "只列該縣市測站");
});
