// 匯率查詢(fx.ts)的 stub 測試:
//   node --test test/fx.test.mjs
// 比照 freeway.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵 exchangerate-api(open.er-api.com)
// 形狀的 fixture,不打真 API。fixture 數字固定,與時刻無關。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `fx-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/fx.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

// 1 TWD = 0.03125 USD / 4.8 JPY / 0.029 EUR / 0.24 CNY / 0.245 HKD / 45 KRW
const FIXTURE = {
  result: "success",
  base_code: "TWD",
  time_last_update_utc: "Fri, 19 Dec 2026 00:02:31 +0000",
  rates: { TWD: 1, USD: 0.03125, JPY: 4.8, EUR: 0.029, CNY: 0.24, HKD: 0.245, KRW: 45 },
};
globalThis.fetch = async () =>
  new Response(JSON.stringify(FIXTURE), { status: 200, headers: { "content-type": "application/json" } });

const svc = await import(pathToFileURL(bundlePath).href);

test("意圖:匯率 → 總覽", () => {
  assert.deepEqual(svc.parseFxIntent("匯率"), { kind: "overview" });
  assert.deepEqual(svc.parseFxIntent("匯率查詢"), { kind: "overview" });
});

test("意圖:單幣查詢", () => {
  assert.equal(svc.parseFxIntent("日幣多少")?.kind, "single");
  assert.equal(svc.parseFxIntent("日幣多少")?.cur?.code, "JPY");
  assert.equal(svc.parseFxIntent("美金匯率")?.cur?.code, "USD");
  assert.equal(svc.parseFxIntent("韓元多少錢")?.cur?.code, "KRW");
});

test("意圖:外幣換台幣", () => {
  const i = svc.parseFxIntent("100美金多少台幣");
  assert.equal(i?.kind, "convert");
  assert.equal(i?.amount, 100);
  assert.equal(i?.from?.code, "USD");
  assert.equal(i?.to?.code, "TWD");
});

test("意圖:台幣換外幣", () => {
  const i = svc.parseFxIntent("5000台幣換日幣");
  assert.equal(i?.kind, "convert");
  assert.equal(i?.amount, 5000);
  assert.equal(i?.from?.code, "TWD");
  assert.equal(i?.to?.code, "JPY");
});

test("意圖:不搶其他句型", () => {
  assert.equal(svc.parseFxIntent("台北到花蓮"), null);
  assert.equal(svc.parseFxIntent("美金是美國的貨幣"), null);
  assert.equal(svc.hasFxKeyword("我想去美國玩"), false);
});

test("意圖:英文單字裡的幣別代碼不算(2026-12-27 真實誤判回歸)", () => {
  // 使用者貼插件清單給 LINE 助手,舊版把「Audio」誤認成澳幣 AUD、
  // 再抓清單第一個數字 2026,回了「2,026 AUD ≈ 台幣」的換算。
  const pasted =
    "Insanity Samples Odeon Chamber Strings Plugin Alliance／Lindell 群（含 Kirchhoff-EQ v1.6.2） Solid State Logic Native（Bus Compressor 2、Channel Strip 2、Fusion） Sonnox Oxford 全套 Softube 全家桶 DMG Audio All Plugins Zynaptiq Plugin Bundle 2025-01（PITCHMAP、UNVEIL） Relab LX480 Complete v3.1.0.1 u-he Zebra 2 v2.9.3 Native Instruments Choir Omnia v1.2.0 ProjectSAM True Strike 1 v2.1 Steinberg Dorico Pro 5.1.20 幫我找那個以上清單的那個black in 然後幫我就是先存在百度網盤內然後再幫我安裝";
  assert.equal(svc.hasFxKeyword(pasted), false);
  assert.equal(svc.parseFxIntent(pasted), null);
  assert.equal(svc.containsAlias("DMG Audio All Plugins", "AUD"), false);
  assert.equal(svc.containsAlias("Triumph Audio Ghost Cello", "AUD"), false);
});

test("意圖:獨立出現的英文幣別代碼照常認得", () => {
  assert.equal(svc.containsAlias("100 AUD 換台幣", "AUD"), true);
  const i = svc.parseFxIntent("100 AUD 換台幣");
  assert.equal(i?.kind, "convert");
  assert.equal(i?.amount, 100);
  assert.equal(i?.from?.code, "AUD");
  assert.equal(svc.parseFxIntent("美金100")?.kind, "convert");
});

test("回覆:總覽含主要幣別與台幣價", async () => {
  const msgs = await svc.fxReply({ kind: "overview" });
  const text = msgs[0].text;
  assert.match(text, /美金/);
  assert.match(text, /32/); // 1 USD = 1/0.03125 = 32 TWD
  assert.match(text, /日幣/);
});

test("回覆:換算正確", async () => {
  const msgs = await svc.fxReply({ kind: "convert", amount: 100, from: { code: "USD", name: "美金", flag: "🇺🇸", aliases: [] }, to: { code: "TWD", name: "台幣", flag: "🇹🇼", aliases: [] } });
  assert.match(msgs[0].text, /3,200/); // 100 * 32
  const msgs2 = await svc.fxReply({ kind: "convert", amount: 5000, from: { code: "TWD", name: "台幣", flag: "🇹🇼", aliases: [] }, to: { code: "JPY", name: "日幣", flag: "🇯🇵", aliases: [] } });
  assert.match(msgs2[0].text, /24,000/); // 5000 * 4.8
});
