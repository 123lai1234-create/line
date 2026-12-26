// 股票意圖(stock.ts parseStockIntent / hasStockMenuIntent)的回歸測試:
//   node --test test/stock.test.mjs
// 比照 fx.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import。
// 意圖函式是純函式,不打 API、不需要 fetch stub。
//
// 回歸背景(2026-12-27 使用者實測):貼了一大段 nanobot 設定包文字,
// 裡面的 `num_ctx 16384` 被舊 resolveStock 當成股票代號,
// LINE 回了「找不到這檔的走勢資料 請確認代號」。原文存 stock-paste.fixture.txt。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `stock-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/stock.ts";',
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
const paste = fs.readFileSync(
  path.join(artifactDir, "test", "stock-paste.fixture.txt"),
  "utf8",
);

test("回歸:使用者貼的 nanobot 設定包長文 → 不觸發股票意圖", () => {
  assert.equal(svc.parseStockIntent(paste), undefined);
  assert.equal(svc.hasStockMenuIntent(paste), false);
});

test("回歸:長文就算含股票字眼 → 不觸發", () => {
  const long = `${paste}\n另外我也想聊聊股價走勢和大盤報價`;
  assert.equal(svc.parseStockIntent(long), undefined);
  assert.equal(svc.hasStockMenuIntent(long), false);
});

test("回歸:短的技術文字含裸數字 → 不觸發(num_ctx 16384)", () => {
  assert.equal(svc.parseStockIntent("num_ctx 16384"), undefined);
  assert.equal(svc.parseStockIntent("478311827395832"), undefined);
  assert.equal(svc.parseStockIntent("訂單編號 20261227 已出貨"), undefined);
});

test("正常查法:純代號 2330 → 台積電走勢", () => {
  const s = svc.parseStockIntent("2330");
  assert.equal(s?.code, "2330");
  assert.equal(s?.sym, "2330.TW");
});

test("正常查法:台積電 股價 → 2330", () => {
  assert.equal(svc.parseStockIntent("台積電 股價")?.code, "2330");
  assert.equal(svc.parseStockIntent("台積電")?.code, "2330");
});

test("正常查法:0050走勢 → 0050", () => {
  assert.equal(svc.parseStockIntent("0050走勢")?.code, "0050");
  assert.equal(svc.parseStockIntent("0050")?.code, "0050");
});

test("正常查法:未知代號 + 關鍵字,整段主要就是代號 → 照常認", () => {
  assert.equal(svc.parseStockIntent("9999 股價")?.code, "9999");
  assert.equal(svc.parseStockIntent("1234.TW")?.code, "1234");
});

test("正常查法:大盤 → 開股票選單(不指定標的)", () => {
  assert.equal(svc.parseStockIntent("大盤"), undefined);
  assert.equal(svc.hasStockMenuIntent("大盤"), true);
  assert.equal(svc.hasStockMenuIntent("股票"), true);
  assert.equal(svc.hasStockMenuIntent("今天加權指數如何"), true);
});
