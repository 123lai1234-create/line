// 人偶卡(services/characters.ts)的 stub 測試:
//   node --test test/characters.test.mjs
// 2026-12-24 修復:圖片原指主站 vercel.app,LINE 伺服器抓不到(主站登入
// 閘門 302 / vercel 404)長期破圖;改由機器人自托管 /characters/<id>.png。
// 只驗純函式行為:卡片圖片網址一律 PUBLIC_URL/characters、六張圖檔齊全。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.PUBLIC_URL = "https://bot.example.com";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `characters-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/characters.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const { charImageUrl, charactersCarousel, characterDetail, charactersWelcome } = await import(
  pathToFileURL(bundlePath).href
);

const IDS = ["corgi", "robot", "philosopher", "cat", "crystal", "pig"];
const SITE = "https://donttalk.vercel.app"; // 呼叫端傳入的主站網址,圖片不該再用它

test("charImageUrl:一律 PUBLIC_URL/characters,不指回主站", () => {
  for (const id of IDS) {
    assert.equal(charImageUrl(SITE, id), `https://bot.example.com/characters/${id}.png`);
  }
});

test("六張人偶圖都已進 data/characters 自托管", () => {
  for (const id of IDS) {
    const p = path.join(artifactDir, "data", "characters", `${id}.png`);
    assert.ok(fs.existsSync(p), `missing data/characters/${id}.png`);
    const buf = fs.readFileSync(p);
    // PNG magic bytes
    assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47");
  }
});

test("輪播六隻的 hero 圖全是自托管網址", () => {
  const [msg] = charactersCarousel(SITE);
  assert.equal(msg.type, "flex");
  const bubbles = msg.contents.contents;
  assert.equal(bubbles.length, 6);
  for (const [i, b] of bubbles.entries()) {
    assert.equal(b.hero.url, `https://bot.example.com/characters/${IDS[i]}.png`);
  }
});

test("單隻介紹與開場大圖的 hero 也是自托管網址", () => {
  const [detail] = characterDetail("witch", SITE); // 不存在的 id → 回輪播,不應丟例外
  assert.equal(detail.type, "flex");
  const [pig] = characterDetail("pig", SITE);
  assert.equal(pig.contents.hero.url, "https://bot.example.com/characters/pig.png");
  const [welcome] = charactersWelcome(SITE);
  assert.equal(welcome.contents.hero.url, "https://bot.example.com/characters/corgi.png");
});
