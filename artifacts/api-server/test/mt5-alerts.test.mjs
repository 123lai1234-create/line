// 價格提醒(services/mt5-alerts.ts,MT5 第 3 件)的測試:
//   node --test test/mt5-alerts.test.mjs
// 重點:意圖解析(設定句式、方向詞、無方向待推斷、別名內數字不被
// 誤當門檻如標普500/NAS100、清單/編號取消/整組取消、無提醒字眼
// 不成立避免搶行情查詢)、方向推斷(依現價)、觸發判定純函式
// (above/below 邊界值)、以及走真的 in-memory 儲存 + 檢查器一輪
// (到價只 push 一次並停用、未到價不推、取消生效)。不打真網路、
// 不真的 push(注入假 sender);測試環境沒有 DATABASE_URL,
// mt5-alerts / mt5-quotes 自動退回 in-memory。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

delete process.env.DATABASE_URL;
delete process.env.OWNER_LINE_USER_ID;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.mt5-alerts-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { parseAlertIntent, hasAlertKeyword, inferDirection, isAlertTriggered, findTriggeredAlerts, formatAlertTriggerText, createPriceAlert, listActiveAlerts, cancelAlertAtIndex, cancelAlertsForSymbol, checkMt5AlertsOnce, mt5AlertsReply, resetMt5AlertsState } from "./src/lib/services/mt5-alerts.ts";\n' +
      'export { saveMt5Quotes } from "./src/lib/services/mt5-quotes.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["drizzle-orm", "@workspace/db"],
  logLevel: "silent",
});
const {
  parseAlertIntent,
  hasAlertKeyword,
  inferDirection,
  isAlertTriggered,
  findTriggeredAlerts,
  formatAlertTriggerText,
  createPriceAlert,
  listActiveAlerts,
  cancelAlertAtIndex,
  cancelAlertsForSymbol,
  checkMt5AlertsOnce,
  mt5AlertsReply,
  resetMt5AlertsState,
  saveMt5Quotes,
} = await import(pathToFileURL(bundlePath).href);

after(async () => {
  await fs.rm(bundlePath, { force: true });
});

const OWNER = "Uowner0000000000000000000000000001";

// ── 意圖解析:設定句式 ──────────────────────────────────────────

test("設定:黃金破 3700 提醒我 → GOLD above 3700", () => {
  assert.deepEqual(parseAlertIntent("黃金破 3700 提醒我"), {
    kind: "set",
    key: "GOLD",
    threshold: 3700,
    direction: "above",
  });
});

test("設定:漲破/突破 → above;跌破/跌到 → below(跌破含破字不誤判)", () => {
  assert.equal(parseAlertIntent("黃金漲破 3700 提醒")?.direction, "above");
  assert.equal(parseAlertIntent("黃金突破 3700 提醒我")?.direction, "above");
  assert.equal(parseAlertIntent("BTC 跌破 45000 提醒")?.direction, "below");
  assert.deepEqual(parseAlertIntent("BTC 跌破 45000 提醒"), {
    kind: "set",
    key: "BTCUSD",
    threshold: 45000,
    direction: "below",
  });
  assert.equal(parseAlertIntent("原油跌到 70 通知我")?.direction, "below");
});

test("設定:只說「到 X」無方向詞 → direction 不帶,交給現價推斷", () => {
  const it = parseAlertIntent("EURUSD 到 1.08 通知");
  assert.deepEqual(it, { kind: "set", key: "EURUSD", threshold: 1.08 });
  assert.equal(it.direction, undefined);
});

test("設定:別名裡的數字不被誤當門檻(標普500、NAS100)", () => {
  assert.deepEqual(parseAlertIntent("標普500破 6000 提醒我"), {
    kind: "set",
    key: "SP500",
    threshold: 6000,
    direction: "above",
  });
  assert.deepEqual(parseAlertIntent("那斯達克跌破 25000 通知我"), {
    kind: "set",
    key: "NAS100",
    threshold: 25000,
    direction: "below",
  });
});

test("設定:千分位逗號與全形數字可解析", () => {
  assert.equal(parseAlertIntent("黃金破 3,700 提醒我")?.threshold, 3700);
  assert.equal(parseAlertIntent("黃金破 ３７００ 提醒我")?.threshold, 3700);
});

test("不成立:沒有提醒/通知字眼、或沒有數字 → 不搶一般查詢", () => {
  assert.equal(parseAlertIntent("黃金 3700"), null);
  assert.equal(parseAlertIntent("金價"), null);
  assert.equal(parseAlertIntent("黃金價格"), null);
  assert.equal(parseAlertIntent("黃金提醒我"), null); // 有提醒字眼但沒門檻
  assert.equal(parseAlertIntent("提醒我喝水"), null);
  assert.equal(parseAlertIntent("黃金破 3700 提醒我，這是另外一句很長的補充說明讓整句超過四十個字元上限就不算"), null);
});

// ── 意圖解析:清單與取消 ────────────────────────────────────────

test("清單:提醒清單/我的提醒/價格提醒", () => {
  assert.deepEqual(parseAlertIntent("提醒清單"), { kind: "list" });
  assert.deepEqual(parseAlertIntent("我的提醒"), { kind: "list" });
  assert.deepEqual(parseAlertIntent("價格提醒"), { kind: "list" });
});

test("取消:編號(取消提醒 2 / 取消第 2 條提醒)", () => {
  assert.deepEqual(parseAlertIntent("取消提醒 2"), { kind: "cancelIndex", index: 2 });
  assert.deepEqual(parseAlertIntent("取消第2條提醒"), { kind: "cancelIndex", index: 2 });
  assert.deepEqual(parseAlertIntent("取消提醒2"), { kind: "cancelIndex", index: 2 });
});

test("取消:整組(取消黃金提醒 → GOLD 全部)", () => {
  assert.deepEqual(parseAlertIntent("取消黃金提醒"), { kind: "cancelSymbol", key: "GOLD" });
  assert.deepEqual(parseAlertIntent("刪除比特幣提醒"), { kind: "cancelSymbol", key: "BTCUSD" });
});

test("hasAlertKeyword:句型不完整也攔,一般訊息不攔", () => {
  assert.equal(hasAlertKeyword("黃金提醒"), true); // 有標的+提醒字眼,沒數字
  assert.equal(hasAlertKeyword("取消提醒"), true);
  assert.equal(hasAlertKeyword("提醒清單"), true);
  assert.equal(hasAlertKeyword("提醒我喝水"), false);
  assert.equal(hasAlertKeyword("今天天氣如何"), false);
});

// ── 方向推斷與觸發判定(純函式) ────────────────────────────────

test("inferDirection:現價在門檻下 → above;在門檻上/相等 → below", () => {
  assert.equal(inferDirection(3651.5, 3700), "above");
  assert.equal(inferDirection(3800, 3700), "below");
  assert.equal(inferDirection(3700, 3700), "below");
});

test("isAlertTriggered:above 是 >=、below 是 <=(邊界值算到價)", () => {
  const above = { direction: "above", threshold: 3700 };
  const below = { direction: "below", threshold: 45000 };
  assert.equal(isAlertTriggered(above, 3700), true);
  assert.equal(isAlertTriggered(above, 3699.99), false);
  assert.equal(isAlertTriggered(below, 45000), true);
  assert.equal(isAlertTriggered(below, 45000.01), false);
});

test("findTriggeredAlerts:只回有報價且到價的", () => {
  const alerts = [
    { id: "a", key: "GOLD", direction: "above", threshold: 3700 },
    { id: "b", key: "GOLD", direction: "above", threshold: 4000 },
    { id: "c", key: "OIL", direction: "below", threshold: 70 },
  ];
  const hits = findTriggeredAlerts(alerts, new Map([["GOLD", 3750]]));
  assert.deepEqual(hits.map((h) => h.id), ["a"]); // b 未到價、c 沒有 OIL 報價
});

test("formatAlertTriggerText:含標的、方向、門檻、現價", () => {
  const text = formatAlertTriggerText(
    { id: "x", userId: OWNER, key: "GOLD", direction: "above", threshold: 3700, active: true, createdAt: 0, triggeredAt: null },
    3712.5,
    Date.now(),
  );
  assert.match(text, /黃金\(GOLD\)已漲破 3,700/);
  assert.match(text, /現價 3,712\.50/);
});

// ── 儲存 + 檢查器(in-memory 全流程) ───────────────────────────

async function seedQuotes() {
  const now = Date.now();
  await saveMt5Quotes([
    { key: "GOLD", symbol: "GC=F", bid: 3750, ask: 3750, time: now },
    { key: "BTCUSD", symbol: "BTC-USD", bid: 49986, ask: 49986, time: now },
  ]);
}

test("檢查器:到價 push 一次並停用,第二輪不再推;未到價不推", async () => {
  resetMt5AlertsState();
  await seedQuotes();
  await createPriceAlert(OWNER, "GOLD", "above", 3700); // 現價 3750 已過門檻
  await createPriceAlert(OWNER, "BTCUSD", "below", 45000); // 現價 49986 未到
  assert.equal((await listActiveAlerts(OWNER)).length, 2);

  const pushed = [];
  const push = async (userId, text) => {
    pushed.push({ userId, text });
    return true;
  };
  const r1 = await checkMt5AlertsOnce(push);
  assert.equal(r1.triggered, 1);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].userId, OWNER);
  assert.match(pushed[0].text, /黃金\(GOLD\)已漲破 3,700/);

  const active = await listActiveAlerts(OWNER);
  assert.equal(active.length, 1);
  assert.equal(active[0].key, "BTCUSD");

  const r2 = await checkMt5AlertsOnce(push);
  assert.equal(r2.triggered, 0);
  assert.equal(pushed.length, 1); // 已停用的不再推
});

test("檢查器:push 失敗也只推一次(已標記停用,不下輪重推)", async () => {
  resetMt5AlertsState();
  await seedQuotes();
  await createPriceAlert(OWNER, "GOLD", "above", 3700);
  let calls = 0;
  const failingPush = async () => {
    calls++;
    return false;
  };
  await checkMt5AlertsOnce(failingPush);
  await checkMt5AlertsOnce(failingPush);
  assert.equal(calls, 1);
  assert.equal((await listActiveAlerts(OWNER)).length, 0);
});

test("取消:編號取消與整組取消", async () => {
  resetMt5AlertsState();
  await createPriceAlert(OWNER, "GOLD", "above", 3700);
  await createPriceAlert(OWNER, "GOLD", "above", 3800);
  await createPriceAlert(OWNER, "BTCUSD", "below", 45000);

  const cancelled = await cancelAlertAtIndex(OWNER, 2);
  assert.equal(cancelled?.threshold, 3800);
  assert.equal(await cancelAlertAtIndex(OWNER, 9), null); // 編號不存在

  const n = await cancelAlertsForSymbol(OWNER, "GOLD");
  assert.equal(n, 1); // 只剩第一條黃金
  const left = await listActiveAlerts(OWNER);
  assert.equal(left.length, 1);
  assert.equal(left[0].key, "BTCUSD");
});

// ── 回覆組裝(走 handler) ───────────────────────────────────────

test("mt5AlertsReply:無方向設定依現價推斷(現價 3750、門檻 3700 → 等跌破)", async () => {
  resetMt5AlertsState();
  await seedQuotes();
  const msgs = await mt5AlertsReply({ kind: "set", key: "GOLD", threshold: 3700 }, OWNER);
  assert.match(msgs[0].text, /價格提醒已設定/);
  assert.match(msgs[0].text, /跌破 3,700/);
  const active = await listActiveAlerts(OWNER);
  assert.equal(active.length, 1);
  assert.equal(active[0].direction, "below");
});

test("mt5AlertsReply:清單編號與取消回覆", async () => {
  resetMt5AlertsState();
  await seedQuotes();
  await mt5AlertsReply({ kind: "set", key: "GOLD", threshold: 4000, direction: "above" }, OWNER);
  const list = await mt5AlertsReply({ kind: "list" }, OWNER);
  assert.match(list[0].text, /1\. 黃金 漲破 4,000/);
  const cancel = await mt5AlertsReply({ kind: "cancelIndex", index: 1 }, OWNER);
  assert.match(cancel[0].text, /已取消第 1 條提醒/);
  const empty = await mt5AlertsReply({ kind: "list" }, OWNER);
  assert.match(empty[0].text, /沒有作用中的價格提醒/);
});
