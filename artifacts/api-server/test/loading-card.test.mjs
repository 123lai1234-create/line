// 隨機角色 loading 卡(services/loading-card.ts)的 stub 測試:
//   node --test test/loading-card.test.mjs
// 比照 fx.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import,不打真 API。
// 只驗純函式行為:名單完整性、Flex 形狀、rng 邊界與圖片網址格式,
// 以及「只送 Flex 一則、不補圖片訊息」的回歸守衛(APNG 圖片訊息破圖)。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `loading-card-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/loading-card.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const { CHARACTERS_51, randomLoadingCard, pngBufferIsApng, loadingStyleManifest } = await import(pathToFileURL(bundlePath).href);

const SITE = "https://example.com";
// 依序回傳的 rng stub:randomLoadingCard 會呼叫兩次(抽角色、抽變體)。
const seq = (vals) => () => (vals.length ? vals.shift() : 0);
const ALL_STYLES = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"];

test("名單:每筆都有 id 與中文名、id 不重複", () => {
  assert.ok(CHARACTERS_51.length >= 51);
  const ids = new Set();
  for (const c of CHARACTERS_51) {
    assert.equal(typeof c.id, "string");
    assert.ok(c.id.length > 0);
    assert.equal(typeof c.name, "string");
    assert.ok(c.name.length > 0);
    assert.ok(!ids.has(c.id), `duplicate id: ${c.id}`);
    ids.add(c.id);
  }
});

test("rng=0 抽到第一隻,Flex 形狀與文案正確、只送一則", () => {
  const msgs = randomLoadingCard(SITE, () => 0, { styles: {} });
  assert.equal(msgs.length, 1);
  const msg = msgs[0];
  const first = CHARACTERS_51[0];
  assert.equal(msg.type, "flex");
  assert.equal(msg.altText, `${first.name} 正在努力處理中…`);
  const bubble = msg.contents;
  assert.equal(bubble.type, "bubble");
  assert.equal(bubble.hero.type, "image");
  assert.equal(bubble.hero.url, `${SITE}/loading51-anim/${first.id}.png`);
  assert.equal(bubble.hero.animated, true);
  assert.equal(bubble.hero.size, "full");
  assert.equal(bubble.hero.aspectRatio, "1:1");
  assert.equal(bubble.hero.aspectMode, "cover");
  const [title, sub] = bubble.body.contents;
  assert.equal(title.text, `${first.name} 正在努力處理中…`);
  assert.equal(title.weight, "bold");
  assert.equal(sub.text, "馬上就好，請稍等一下");
  assert.equal(sub.color, "#64748B");
});

test("不補送圖片訊息:APNG 圖片訊息在 LINE 會變破圖(2026-12-29 實機回報)", () => {
  for (const rng of [() => 0, () => 0.5, () => 0.999]) {
    const msgs = randomLoadingCard(SITE, rng);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].type, "flex");
  }
});

test("pngBufferIsApng:有 acTL chunk 才算動畫", () => {
  const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const apng = Buffer.concat([pngHead, Buffer.from("....acTL....IDAT")]);
  const staticPng = Buffer.concat([pngHead, Buffer.from("....IHDR....IDAT")]);
  assert.equal(pngBufferIsApng(apng), true);
  assert.equal(pngBufferIsApng(staticPng), false);
});

test("rng 接近 1 抽到最後一隻;rng=1 不爆界", () => {
  const last = CHARACTERS_51[CHARACTERS_51.length - 1];
  const a = randomLoadingCard(SITE, () => 0.9999999, { styles: {} });
  assert.equal(a[0].contents.hero.url, `${SITE}/loading51-anim/${last.id}.png`);
  assert.equal(a[0].altText, `${last.name} 正在努力處理中…`);
  const b = randomLoadingCard(SITE, () => 1, { styles: {} });
  assert.equal(b[0].contents.hero.url, `${SITE}/loading51-anim/${last.id}.png`);
});

test("名單每一隻都抽得到", () => {
  const n = CHARACTERS_51.length;
  const seen = new Set();
  for (let i = 0; i < n; i++) {
    const msgs = randomLoadingCard(SITE, () => (i + 0.5) / n, { styles: {} });
    const url = msgs[0].contents.hero.url;
    const id = url.split("/").pop().replace(".png", "");
    seen.add(id);
  }
  assert.equal(seen.size, n);
  for (const c of CHARACTERS_51) assert.ok(seen.has(c.id), `never picked: ${c.id}`);
});

test("風格變體:抽到風格時 hero 換成風格圖(3:4、不設 animated、文案不變)", () => {
  const first = CHARACTERS_51[0];
  // 變體順序 [像素, 01, 02, 03, ...]:第 3 號變體 = 風格 03。
  const msgs = randomLoadingCard(SITE, seq([0, (3 + 0.5) / 11]), {
    styles: { [first.id]: ALL_STYLES },
  });
  assert.equal(msgs.length, 1);
  const hero = msgs[0].contents.hero;
  assert.equal(hero.url, `${SITE}/loading51-styles/${first.id}-s03.jpg`);
  assert.equal(hero.aspectRatio, "3:4");
  assert.equal(hero.aspectMode, "cover");
  assert.equal(hero.size, "full");
  assert.equal(hero.animated, undefined);
  const [title, sub] = msgs[0].contents.body.contents;
  assert.equal(title.text, `${first.name} 正在努力處理中…`);
  assert.equal(sub.text, "馬上就好，請稍等一下");
});

test("風格變體:變體 0 永遠是像素 APNG(1:1 + animated)", () => {
  const first = CHARACTERS_51[0];
  const msgs = randomLoadingCard(SITE, seq([0, 0]), {
    styles: { [first.id]: ALL_STYLES },
  });
  const hero = msgs[0].contents.hero;
  assert.equal(hero.url, `${SITE}/loading51-anim/${first.id}.png`);
  assert.equal(hero.aspectRatio, "1:1");
  assert.equal(hero.animated, true);
});

test("風格變體:該角色沒風格圖時退回像素版;只有部分風格就只抽那些", () => {
  const last = CHARACTERS_51[CHARACTERS_51.length - 1];
  // manifest 只有第一隻有風格,抽到最後一隻 + 變體 rng 拉滿 → 仍是像素。
  const a = randomLoadingCard(SITE, seq([0.9999999, 0.9999999]), {
    styles: { [CHARACTERS_51[0].id]: ALL_STYLES },
  });
  assert.equal(a[0].contents.hero.url, `${SITE}/loading51-anim/${last.id}.png`);
  // 只有風格 02:變體 [像素, 02],rng2=0.9 → 抽到 02。
  const first = CHARACTERS_51[0];
  const b = randomLoadingCard(SITE, seq([0, 0.9]), {
    styles: { [first.id]: ["02"] },
  });
  assert.equal(b[0].contents.hero.url, `${SITE}/loading51-styles/${first.id}-s02.jpg`);
});

test("manifest 實檔:52 隻 × 10 風格全齊(tools/make-loading-styles.py 產出)", () => {
  const manifest = loadingStyleManifest();
  assert.equal(Object.keys(manifest).length, CHARACTERS_51.length);
  for (const c of CHARACTERS_51) {
    assert.deepEqual(manifest[c.id], ALL_STYLES, `styles missing for ${c.id}`);
  }
});

test("websiteUrl 帶尾斜線不會產生雙斜線;空字串退回預設網域", () => {
  const a = randomLoadingCard("https://example.com/", () => 0);
  assert.ok(!a[0].contents.hero.url.includes("//images"), a[0].contents.hero.url);
  const b = randomLoadingCard("", () => 0);
  assert.ok(b[0].contents.hero.url.startsWith("https://line-bot-api-sxhz.onrender.com/loading51-anim/"));
});
