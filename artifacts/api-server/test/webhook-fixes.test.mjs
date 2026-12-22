// 2026-12-22 三修的 stub 測試:
//   node --test test/webhook-fixes.test.mjs
// 1. fallback 導引改條列分組版(router.ts FALLBACK_GUIDE_TEXT 共用常數)
// 2. chat loading「回覆中」動畫 helper(line.ts startChatLoading)
// 3. webhook 事件去重(line.ts createEventDeduper):LINE 重送同一個
//    webhookEventId 時第二次要被判定為重複,避免使用者收到兩則
//    一模一樣的回覆。
// 比照 brain.test.mjs:esbuild 打包 line.ts + router.ts,fetch 全 stub。
// NODE_ENV=production 是為了讓 logger.ts 不要掛 pino-pretty transport
// (打包後在測試環境解析不到),與本測試要驗的行為無關。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-access-token";
process.env.TDX_CLIENT_ID = "test-client-id";
process.env["TDX_CLIENT_" + "SECRET"] = "test-client-secret";
delete process.env.BRAIN_URL; // 腦停用:fallback 直接回導引文字
delete process.env.BRAIN_SECRET;
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// line.ts 會 import logger(pino):pino 不能被 esbuild 直接打包成 ESM
// (dynamic require),標 external 並把 bundle 放在 artifact 目錄下,
// runtime 才解析得到 node_modules 裡的 pino。測完刪掉 bundle。
const bundlePath = path.join(artifactDir, `test/.webhook-fixes-bundle-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/line.ts";\nexport * from "./src/lib/services/router.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["pino", "pino-pretty", "thread-stream"],
  logLevel: "silent",
});
const svc = await import(pathToFileURL(bundlePath).href);
process.on("exit", () => {
  try {
    fs.rmSync(bundlePath, { force: true });
  } catch {
    // 刪不掉就算了,只是暫存檔
  }
});

const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };

// fetch stub:記錄呼叫,預設回 404(各查詢來源抓不到時退回既有行為)。
let fetchCalls = [];
let fetchBehavior = async () => new Response("", { status: 404 });
globalThis.fetch = async (url, init) => {
  fetchCalls.push({ url: String(url), init });
  return fetchBehavior(url, init);
};

// ── 1. fallback 導引:條列分組、共用常數、不是舊的一牆文字 ────────
test("fallback: 比對不到 → 條列分組導引(與 FALLBACK_GUIDE_TEXT 一字不差)", async () => {
  fetchCalls = [];
  const msgs = await svc.routeMessage("講個笑話吧", CTX, "u-fallback-1");
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].type, "text");
  assert.equal(msgs[0].text, svc.FALLBACK_GUIDE_TEXT);
  // 仍附主選單 quick reply
  assert.ok(msgs[0].quickReply?.items?.length > 0);
});

test("fallback: 導引含三組標題與每項範例,且沒有舊版一牆寫法", () => {
  const t = svc.FALLBACK_GUIDE_TEXT;
  assert.ok(t.startsWith("我還不太懂這個問題🤔 你可以點下面的按鈕，或試著這樣打："));
  for (const group of ["🚆 交通", "🧰 生活", "🎵 其他"]) {
    assert.ok(t.includes(`\n${group}\n`), `缺分組標題 ${group}`);
  }
  for (const line of [
    "・火車：台北到花蓮",
    "・捷運：捷運 台北車站到西門",
    "・高鐵：高鐵 台北到左營",
    "・公車：公車 台北車站",
    "・客運：客運 1815",
    "・問路：去花蓮怎麼搭（要先傳一次位置給我）",
    "・YouBike：YouBike 西門站",
    "・停車場：西門町停車",
    "・國道路況：雪隧路況",
    "・國內航班：航班 松山到金門",
    "・垃圾車：垃圾車（要先傳過一次位置給我）",
    "・天氣：台北天氣",
    "・地震：地震",
    "・空氣品質：高雄空氣好嗎",
    "・匯率：日幣多少",
    "・加密貨幣：比特幣多少",
    "・發票：發票 12345678（幫你對獎）",
    "・台彩：威力彩",
    "・潛水海況：潛水海況",
    "・股票走勢：股票走勢",
    "・音樂欣賞：音樂欣賞",
    "・蛋白質設計：蛋白質設計",
    "・人偶：人偶",
    "・行事曆：今天行程（版主專屬）",
  ]) {
    assert.ok(t.includes(`\n${line}`), `缺條列行:${line}`);
  }
  // 舊版一牆文字的句型不應再出現
  assert.ok(!t.includes("查火車可以打"));
  assert.ok(!t.includes("，查"));
  // LINE 文字訊息上限 5000 字,導引要遠低於上限
  assert.ok(t.length < 2000, `導引太長:${t.length}`);
});

// ── 2. chat loading:打對端點與 body,失敗不丟例外 ───────────────
test("loading: startChatLoading 打 /chat/loading/start,帶 chatId 與 20 秒", async () => {
  fetchCalls = [];
  fetchBehavior = async () => new Response("", { status: 200 });
  await svc.startChatLoading("U1234567890abcdef");
  assert.equal(fetchCalls.length, 1);
  const { url, init } = fetchCalls[0];
  assert.equal(url, "https://api.line.me/v2/bot/chat/loading/start");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer test-access-token");
  assert.deepEqual(JSON.parse(init.body), { chatId: "U1234567890abcdef", loadingSeconds: 20 });
});

test("loading: 自訂秒數有帶上;API 失敗/網路錯誤都不丟例外", async () => {
  fetchBehavior = async () => new Response("bad", { status: 400 });
  await svc.startChatLoading("U1", 45);
  assert.deepEqual(JSON.parse(fetchCalls.at(-1).init.body), { chatId: "U1", loadingSeconds: 45 });
  fetchBehavior = async () => {
    throw new Error("network down");
  };
  await svc.startChatLoading("U1"); // 不應 throw
  fetchBehavior = async () => new Response("", { status: 404 });
});

// ── 3. 事件去重:同 id 第二次判重複,過 TTL 後放行 ────────────────
test("dedup: 同一個 webhookEventId 第二次判為重複,不同 id 不互相影響", () => {
  const d = svc.createEventDeduper(60_000);
  const now = 1_700_000_000_000;
  assert.equal(d.isDuplicate("evt-1", now), false);
  assert.equal(d.isDuplicate("evt-1", now + 1000), true);
  assert.equal(d.isDuplicate("evt-2", now + 1000), false);
  assert.equal(d.isDuplicate("evt-2", now + 2000), true);
});

test("dedup: 沒有 eventId 一律不判重複;超過 TTL 後同一 id 放行", () => {
  const d = svc.createEventDeduper(1000);
  const now = 1_700_000_000_000;
  assert.equal(d.isDuplicate(undefined, now), false);
  assert.equal(d.isDuplicate(undefined, now), false);
  assert.equal(d.isDuplicate("evt-x", now), false);
  assert.equal(d.isDuplicate("evt-x", now + 999), true);
  assert.equal(d.isDuplicate("evt-x", now + 1001), false);
});

test("dedup: 共用實例 webhookEventDeduper 存在且可用", () => {
  assert.equal(typeof svc.webhookEventDeduper?.isDuplicate, "function");
  const id = `evt-shared-${process.pid}`;
  assert.equal(svc.webhookEventDeduper.isDuplicate(id), false);
  assert.equal(svc.webhookEventDeduper.isDuplicate(id), true);
});
