// 垃圾車查詢(garbage.ts)的 stub 測試:
//   node --test test/garbage.test.mjs
// 比照 nav.test.mjs:esbuild 把 garbage.ts 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉,餵網站 /api/garbage 的回應形狀,不打真 API。
// DATABASE_URL 故意清掉,位置保存走 in-memory 備援。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `garbage-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export * from "./src/lib/services/garbage.ts";',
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

// ── fetch stub:記錄最後一次 URL,回 fixture ─────────────────────
let lastUrl = "";
let fixture = { ok: true, results: [] };
globalThis.fetch = async (url) => {
  lastUrl = String(url);
  return { ok: true, json: async () => fixture };
};

const SAMPLE = [
  {
    name: "臺北市內湖區港墘路221巷2號", district: "內湖區", village: "港墘里",
    route: "內湖-1 第1車", time: "17:00", timeLeave: "17:20", city: "臺北市",
    dist: 134, gToday: true, rcToday: null, fsToday: null,
    next: { label: "今天", time: "17:00", inMin: 70 },
  },
  {
    name: "新北市永和區保生路55-6號", district: "永和區", village: "保平里",
    route: "三區晚3", time: "19:30", timeLeave: null, city: "新北市",
    dist: 820, gToday: true, rcToday: false, fsToday: true,
    next: { label: "今天", time: "19:30", inMin: 220 },
  },
];

test("關鍵字邊界:垃圾車/清運/整句垃圾才接,聊天不搶", () => {
  assert.equal(svc.hasGarbageKeyword("垃圾車"), true);
  assert.equal(svc.hasGarbageKeyword("垃圾車幾點來"), true);
  assert.equal(svc.hasGarbageKeyword("垃圾"), true);
  assert.equal(svc.hasGarbageKeyword("倒垃圾"), true);
  assert.equal(svc.hasGarbageKeyword("最近的清運點在哪"), true);
  assert.equal(svc.hasGarbageKeyword("這什麼垃圾話"), false);
  assert.equal(svc.hasGarbageKeyword("垃圾食物好好吃"), false);
  assert.equal(svc.hasGarbageKeyword("今天天氣好"), false);
});

test("格式化:台北不 claim 回收、新北帶回收/廚餘、距離與倒數", () => {
  const text = svc.formatGarbageResults(SAMPLE);
  assert.match(text, /港墘路221巷2號/);
  assert.match(text, /約 134 公尺/);
  assert.match(text, /今天 17:00（約 1 小時 10 分後）/);
  assert.ok(!text.includes("回收有收"), "台北筆不應出現回收 claim");
  assert.match(text, /回收今天沒有 · 廚餘有收/);
  assert.match(text, /約 820 公尺/);
});

test("格式化:空結果講明只支援雙北", () => {
  const text = svc.formatGarbageResults([]);
  assert.match(text, /3 公里內沒有/);
  assert.match(text, /臺北市＋新北市/);
});

test("沒存過位置 → 教傳位置,不打 API", async () => {
  lastUrl = "";
  const msgs = await svc.garbageReply("user-never-sent-location");
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].text, /先傳一次你的位置/);
  assert.equal(lastUrl, "");
});

test("有存位置 → 打網站 nearest 並格式化", async () => {
  await svc.saveUserLocation("user-garbage-1", { lat: 25.07287, lng: 121.57405, address: "內湖" });
  fixture = { ok: true, results: SAMPLE };
  const msgs = await svc.garbageReply("user-garbage-1");
  assert.equal(msgs.length, 1);
  assert.match(lastUrl, /\/api\/garbage\?mode=nearest/);
  assert.match(lastUrl, /lat=25\.07287/);
  assert.match(msgs[0].text, /你附近的垃圾清運點/);
  assert.match(msgs[0].text, /內湖-1 第1車/);
});

test("上游失敗 → 明說查不到,不掰資料", async () => {
  globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });
  const msgs = await svc.garbageReply("user-garbage-1");
  assert.match(msgs[0].text, /暫時查不到/);
});
