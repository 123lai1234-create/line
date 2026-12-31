// 揪團 v43（2026-12-31）的測試：
//   node --test test/party26.test.mjs
// 覆蓋：站主指定「跟機器人說我要揪團就進入揪團 LIFF 畫面」。
//   - hasPartyHostKeyword：「我要揪團／我想揪團／開團」命中；
//     光「揪團」不命中（那是找團列表）。
//   - routeMessage：站主本人說「我要揪團」→ 回開團 Flex 卡，
//     按鈕 uri 是 LIFF 開團頁（liff.line.me/<id>/party/host）；
//     非站主 → 文字說明開團限主揪本人、不給開團連結。
//   - 站主只說「揪團」→ 照舊走找團列表，不會被開團分支搶走。
// DB：刻意不設 DATABASE_URL，走 in-memory 退路；LINE API 用
// fetch stub 攔截，不打真 LINE。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
process.env.PARTY_LIFF_ID = "2000000000-testliff";
delete process.env.DATABASE_URL;
delete process.env.BRAIN_URL;
delete process.env.BRAIN_SECRET;

const OWNER = "U_OWNER_TEST";
const OTHER = "U_SOMEONE_ELSE";
const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.party26-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { routeMessage } from "./src/lib/services/router.ts";\n' +
      'export { hasPartyHostKeyword, partyHostReply, partyHostUrl } from "./src/lib/services/party-bot.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "drizzle-orm", "@workspace/db", "@resvg/resvg-js", "pino", "pino-http", "thread-stream"],
  logLevel: "silent",
});
const mod = await import(pathToFileURL(bundlePath).href);
const { routeMessage, hasPartyHostKeyword, partyHostReply, partyHostUrl } = mod;

after(async () => {
  globalThis.fetch = realFetch;
  await fs.rm(bundlePath, { force: true });
});

test("hasPartyHostKeyword：開團意圖命中、找團不命中", () => {
  assert.equal(hasPartyHostKeyword("我要揪團"), true);
  assert.equal(hasPartyHostKeyword("我想揪團"), true);
  assert.equal(hasPartyHostKeyword("開團"), true);
  assert.equal(hasPartyHostKeyword("我要開團"), true);
  assert.equal(hasPartyHostKeyword("揪團"), false);
  assert.equal(hasPartyHostKeyword("我要加入揪團"), false);
});

test("partyHostUrl：有 LIFF 走深連結", () => {
  assert.equal(partyHostUrl(), "https://liff.line.me/2000000000-testliff/party/host");
});

test("站主說「我要揪團」→ 開團卡，按鈕直達 LIFF 開團頁", async () => {
  const msgs = await routeMessage("我要揪團", CTX, OWNER);
  const all = JSON.stringify(msgs);
  assert.ok(all.includes("https://liff.line.me/2000000000-testliff/party/host"), "回覆應含 LIFF 開團頁連結");
  assert.ok(all.includes("開始開團"), "回覆應有開團按鈕");
});

test("非站主說「我要揪團」→ 說明限主揪本人，不給開團連結", async () => {
  const msgs = await routeMessage("我要揪團", CTX, OTHER);
  const all = JSON.stringify(msgs);
  assert.ok(all.includes("主揪本人"), "應說明開團限主揪本人");
  assert.ok(!all.includes("/party/host"), "不應給開團頁連結");
});

test("站主只說「揪團」→ 照舊找團列表，不被開團分支搶走", async () => {
  const msgs = await routeMessage("揪團", CTX, OWNER);
  const all = JSON.stringify(msgs);
  assert.ok(!all.includes("/party/host"), "找團不應出現開團連結");
  assert.ok(all.includes("目前沒有缺人的團"), "無團時應回找團列表的友善文字");
});

test("partyHostReply(true) 是 Flex 卡、(false) 是文字", () => {
  const [flex] = partyHostReply(true);
  assert.equal(flex.type, "flex");
  const [txt] = partyHostReply(false);
  assert.equal(txt.type, "text");
});
