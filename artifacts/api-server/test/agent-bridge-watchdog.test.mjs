// 執行橋停滯看門狗(2027-01-01)測試:node --test test/agent-bridge-watchdog.test.mjs
// 重點:
//  - isTaskStalled 純函數:claimed 且最後活動超過門檻才算停滯;
//    有新進度(progressAt)就重新計時,pending/done 不算。
//  - listStalledAgentTasks(in-memory 模式):領取後無聲 16 分鐘入列、
//    10 分鐘不入列;回報進度後以 progressAt 重新起算。
//  - sweepStalledTasks:對停滯任務 push 一次警告給交辦者本人,
//    同一最後活動時間戳不重複推(去重);進度推進後再停滯可再推。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.AGENT_BRIDGE_SECRET = "test-bridge-" + "secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-line-" + "token";
delete process.env.DATABASE_URL;
delete process.env.PARTY_DATABASE_URL;

const OWNER = "U_OWNER_TEST";
const MIN = 60_000;

const realFetch = globalThis.fetch;
const pushCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) {
    pushCalls.push({ url: u, body: JSON.parse(init?.body ?? "{}") });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.agent-bridge-watchdog-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export * from "./src/lib/services/agent-bridge.ts";\n' +
      'export { sweepStalledTasks } from "./src/routes/agent-bridge.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "drizzle-orm", "@workspace/db", "pino", "pino-http", "thread-stream"],
  logLevel: "silent",
});
const mod = await import(pathToFileURL(bundlePath).href);
const {
  enqueueAgentTask,
  claimAgentTask,
  submitAgentTaskProgress,
  getAgentTask,
  listStalledAgentTasks,
  isTaskStalled,
  decideStallPush,
  resetAgentBridgeState,
  sweepStalledTasks,
} = mod;

after(async () => {
  globalThis.fetch = realFetch;
  await fs.rm(bundlePath, { force: true });
});

test("isTaskStalled:只有 claimed 且最後活動過期才算停滯", () => {
  const now = 1_700_000_000_000;
  const base = { id: "x", text: "t", source: "text", userId: OWNER, createdAt: now - 60 * MIN };
  assert.equal(isTaskStalled({ ...base, status: "claimed", claimedAt: now - 16 * MIN }, now), true);
  assert.equal(isTaskStalled({ ...base, status: "claimed", claimedAt: now - 10 * MIN }, now), false);
  // 有進度回報 → 以 progressAt 起算,剛回報過就不算停滯
  assert.equal(
    isTaskStalled({ ...base, status: "claimed", claimedAt: now - 60 * MIN, progressAt: now - 1 * MIN }, now),
    false,
  );
  assert.equal(isTaskStalled({ ...base, status: "pending", claimedAt: now - 60 * MIN }, now), false);
  assert.equal(isTaskStalled({ ...base, status: "done", claimedAt: now - 60 * MIN }, now), false);
});

test("decideStallPush:同一活動時間戳只警告一次,時間戳變新可再警告", () => {
  assert.equal(decideStallPush(undefined, 100), true);
  assert.equal(decideStallPush(100, 100), false);
  assert.equal(decideStallPush(100, 200), true);
});

test("listStalledAgentTasks:無聲 16 分鐘入列、進度回報重新起算", async () => {
  resetAgentBridgeState();
  const t = await enqueueAgentTask("看門狗測試任務", "text", OWNER);
  const claimed = await claimAgentTask();
  assert.equal(claimed?.id, t.id);
  const t0 = Date.now();
  assert.deepEqual((await listStalledAgentTasks(t0 + 10 * MIN)).map((x) => x.id), []);
  assert.deepEqual((await listStalledAgentTasks(t0 + 16 * MIN)).map((x) => x.id), [t.id]);
  // 回報進度後以 progressAt 起算:+14 分鐘不入列、+16 分鐘入列
  assert.equal(await submitAgentTaskProgress(t.id, 3, "處理中"), true);
  const after = await getAgentTask(t.id);
  const pAt = after.progressAt;
  assert.ok(typeof pAt === "number" && pAt >= t0);
  assert.deepEqual((await listStalledAgentTasks(pAt + 14 * MIN)).map((x) => x.id), []);
  assert.deepEqual((await listStalledAgentTasks(pAt + 16 * MIN)).map((x) => x.id), [t.id]);
});

test("sweepStalledTasks:停滯任務 push 警告一次,去重後不再推", async () => {
  resetAgentBridgeState();
  pushCalls.length = 0;
  const t = await enqueueAgentTask("會卡住的任務", "muse", OWNER);
  await claimAgentTask();
  const now = Date.now();
  // 還沒停滯:sweep 不推
  assert.equal(await sweepStalledTasks(now + 5 * MIN), 0);
  assert.equal(pushCalls.length, 0);
  // 停滯:sweep 推一則,內容含警告與任務摘要
  assert.equal(await sweepStalledTasks(now + 20 * MIN), 1);
  assert.equal(pushCalls.length, 1);
  const msg = JSON.stringify(pushCalls[0].body);
  assert.ok(msg.includes("卡住了"), "警告應說明可能卡住了");
  assert.ok(msg.includes("會卡住的任務"), "警告應含任務摘要");
  assert.equal(pushCalls[0].body.to, OWNER, "應推給交辦者本人");
  // 同一停滯再 sweep:去重,不重複推
  assert.equal(await sweepStalledTasks(now + 25 * MIN), 0);
  assert.equal(pushCalls.length, 1);
});
