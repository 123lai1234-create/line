// 我的電腦軟體清單(services/my-software.ts)的測試:
//   node --test test/my-software.test.mjs
// 比照 calendar.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import。
// 驗:intent 解析(版主實測句、機器範圍、特定軟體)、非意圖不誤攔、
// 回覆內容含關鍵軟體與兩機規格。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `my-software-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/my-software.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const { parseMySoftwareIntent, mySoftwareReply } = await import(pathToFileURL(bundlePath).href);

test("版主實測句「那個你知道我桌機的軟體嗎」要攔到桌機清單", () => {
  const intent = parseMySoftwareIntent("那個你知道我桌機的軟體嗎");
  assert.ok(intent);
  assert.equal(intent.scope, "desktop");
  assert.equal(intent.software, undefined);
  const reply = mySoftwareReply(intent);
  assert.match(reply, /桌機/);
  assert.match(reply, /Maya 2027/);
  assert.match(reply, /ComfyUI/);
});

test("筆電清單句", () => {
  const intent = parseMySoftwareIntent("我筆電有什麼軟體");
  assert.ok(intent);
  assert.equal(intent.scope, "laptop");
  const reply = mySoftwareReply(intent);
  assert.match(reply, /筆電/);
  assert.match(reply, /Unity/);
});

test("沒指名機器 → 兩台都回", () => {
  const intent = parseMySoftwareIntent("你知道我電腦的軟體嗎");
  assert.ok(intent);
  assert.equal(intent.scope, "both");
  const reply = mySoftwareReply(intent);
  assert.match(reply, /桌機/);
  assert.match(reply, /筆電/);
});

test("特定軟體:有沒有裝 Maya → 兩台都有", () => {
  const intent = parseMySoftwareIntent("有沒有裝 Maya");
  assert.ok(intent);
  assert.equal(intent.software?.name, "Maya");
  const reply = mySoftwareReply(intent);
  assert.match(reply, /桌機有裝/);
  assert.match(reply, /筆電有裝/);
});

test("特定軟體:ZBrush 只有桌機", () => {
  const intent = parseMySoftwareIntent("我桌機有沒有 ZBrush");
  assert.ok(intent);
  assert.equal(intent.software?.name, "ZBrush");
  const reply = mySoftwareReply(intent);
  assert.match(reply, /有裝/);
});

test("特定軟體:Topaz Video AI 只有筆電", () => {
  const intent = parseMySoftwareIntent("有沒有裝 Topaz Video AI");
  assert.ok(intent);
  assert.equal(intent.software?.name, "Topaz Video AI");
  const reply = mySoftwareReply(intent);
  assert.match(reply, /桌機沒裝/);
  assert.match(reply, /筆電有裝/);
});

test("不誤攔:一般句子回 null", () => {
  assert.equal(parseMySoftwareIntent("台北天氣"), null);
  assert.equal(parseMySoftwareIntent("幫我畫一隻在營火邊的柯基"), null);
  assert.equal(parseMySoftwareIntent("桌機：打開記事本"), null); // 交辦句型(冒號)不含軟體詞,不攔
  assert.equal(parseMySoftwareIntent("威力彩"), null);
  assert.equal(parseMySoftwareIntent(""), null);
});
