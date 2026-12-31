// 揪團系統 v25（劇點 spot-point 玩本紀錄串聯）的測試：
//   node --test test/party11.test.mjs
// 覆蓋：
//  - 資料完整性：劇點 160 筆全存、對到目錄 135 個條目掛標、未對應 63 筆。
//  - 對名查詢：spotPlayedInfoFor 命中（含日期/來源），且與 v19 逃脫吧
//    played 分開存（逃脫吧標記不被劇點覆蓋、反之亦然）。
//  - v38：/scripts 與類型頁預設就排除玩過的（server 端、不再有玩過
//    篩選下拉）；玩過的只在 /played 玩過清單看得到（含劇點標）。
//  - /party-admin 出「劇點玩過・未對應（63 筆）」區塊與開團磚劇點標程式。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party11-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n' +
      'export * as spotData from "./src/lib/services/party-spot-data.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: [
    "express",
    "cookie-parser",
    "drizzle-orm",
    "@workspace/db",
    "@resvg/resvg-js",
    "pino",
    "pino-http",
    "thread-stream",
  ],
  logLevel: "silent",
});

const mod = await import(pathToFileURL(bundlePath).href);
const { partyService, spotData } = mod;

let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(mod.partyRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

async function getHtml(p) {
  const r = await fetch(`${base}${p}`);
  assert.equal(r.status, 200, `${p} → ${r.status}`);
  return r.text();
}

test("資料完整性：160 筆全存、135 條目標記、63 筆未對應", () => {
  assert.equal(spotData.PARTY_SPOT_RECORDS.length, 160);
  assert.equal(spotData.PARTY_SPOT_MARKS.length, 135);
  assert.equal(spotData.PARTY_SPOT_UNMATCHED.length, 63);
  assert.equal(spotData.PARTY_SPOT_META.source, "spot-point");
  // 有日期 91 筆、無日期 69 筆
  assert.equal(spotData.PARTY_SPOT_RECORDS.filter((r) => r.date).length, 91);
  assert.equal(spotData.PARTY_SPOT_RECORDS.filter((r) => !r.date).length, 69);
});

test("對名查詢：命中劇點標記（來源/日期正確），與逃脫吧標記分開", async () => {
  const info = partyService.spotPlayedInfoFor("松鼠一敗塗地", "劇光燈 Spotlight");
  assert.ok(info);
  assert.equal(info.source, "spot-point");
  assert.equal(info.playedDate, "2025-06-18");
  // 同一本不是逃脫吧標記（kind=larp，逃脫吧 played 查無）
  assert.equal(partyService.playedInfoFor("松鼠一敗塗地", "劇光燈 Spotlight"), undefined);
  // 逃脫吧標記仍在、且沒有劇點標記（兩邊互不覆蓋）
  // v34：listScripts 改背景觸發 sync（種子背景植入），輪詢等落地。
  let scripts = [];
  for (let i = 0; i < 50; i++) {
    scripts = await partyService.listScripts();
    if (scripts.filter((s) => s.spotPlayed).length === 135) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const escPlayed = scripts.filter((s) => s.played);
  assert.ok(escPlayed.length > 0);
  assert.ok(escPlayed.every((s) => !s.spotPlayed || s.kind === "larp"));
  const spotMarked = scripts.filter((s) => s.spotPlayed);
  assert.equal(spotMarked.length, 135);
  assert.ok(spotMarked.every((s) => s.kind === "larp"));
});

test("/scripts：玩過的本預設不出現（server 端排除），/played 才看得到", async () => {
  const hit = await getHtml(`/scripts?q=${encodeURIComponent("松鼠一敗塗地")}`);
  // 注意：搜尋框會回填查詢字，故查卡片標題 <b>…</b> 是否消失
  assert.ok(!hit.includes("<b>松鼠一敗塗地</b>"), "玩過的本不應出現在目錄搜尋結果");
  assert.ok(hit.includes("找不到符合的作品"));
  assert.ok(!hit.includes('name="played"'), "目錄頁不應再有玩過篩選下拉");
  // 目錄清單（劇本殺）不含已玩過的本、且有玩過清單入口
  const list = await getHtml(`/scripts?k=larp`);
  assert.ok(!list.includes("松鼠一敗塗地"));
  assert.ok(list.includes('href="/played"'), "目錄頁應有玩過清單入口");
  // 玩過清單：玩過的本在這裡，帶劇點標
  const played = await getHtml(`/played`);
  assert.ok(played.includes("<b>松鼠一敗塗地</b>"), "/played 應列出玩過的本");
  assert.ok(played.includes("✓ 玩過（劇點）"));
});

test("類型頁同樣排除玩過的；管理頁出未對應區塊、無玩過切換", async () => {
  const genre = await getHtml(`/scripts/${encodeURIComponent("推理")}`);
  assert.ok(!genre.includes('name="played"'), "類型頁不應再有玩過篩選下拉");
  assert.ok(!genre.includes("<b>松鼠一敗塗地</b>"), "類型頁不應出現玩過的本");
  const admin = await getHtml(`/party-admin`);
  assert.ok(admin.includes("劇點玩過・未對應（63 筆）"));
  assert.ok(!admin.includes('id="playedOnly"'), "管理頁不應再有「只看玩過」切換");
});
