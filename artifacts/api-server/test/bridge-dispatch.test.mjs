// Muse 派工端點(POST/GET /api/bridge/dispatch)的測試:
//   node --test test/bridge-dispatch.test.mjs
// 重點:
//  - 驗 x-dispatch-key 對 env BRIDGE_DISPATCH_TOKEN;缺/錯 → 401、
//    env 未設定 → 503。與桌機 client 的 x-bridge-key 互不通用。
//  - 建立的工單 source="muse"、userId=版主本人,走同一佇列:
//    桌機 client 用既有 poll 領得到、result 回報後狀態變 done,
//    結果照舊 push 回版主 LINE(fetch stub 攔 api.line.me 驗證)。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production"; // 讓 lib/logger 不要啟 pino-pretty transport
process.env.AGENT_BRIDGE_SECRET = "test-bridge-secret";
process.env.BRIDGE_DISPATCH_TOKEN = "test-dispatch-token";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-line-token";
delete process.env.DATABASE_URL;
delete process.env.BRAIN_URL;
delete process.env.BRAIN_SECRET;

const OWNER = "U_OWNER_TEST";
const BRIDGE_KEY = "test-bridge-secret";
const DISPATCH_KEY = "test-dispatch-token";

// ── fetch stub:只攔 LINE API(push),其餘放行給真的 fetch ──────────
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
const bundlePath = path.join(artifactDir, `.bridge-dispatch-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { default } from "./src/routes/agent-bridge.ts";\n' +
      'export * from "./src/lib/services/agent-bridge.ts";',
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
const bridgeRouter = mod.default;
const { resetAgentBridgeState } = mod;

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json({ limit: "16mb" }));
  app.use("/api", bridgeRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundlePath, { force: true });
});

async function dispatch(body, key) {
  const headers = { "content-type": "application/json" };
  if (key !== undefined) headers["x-dispatch-key"] = key;
  return realFetch(`${base}/api/bridge/dispatch`, {
    method: "POST",
    headers,
    body: JSON.stringify(body ?? {}),
  });
}

async function dispatchStatus(id, key) {
  const headers = {};
  if (key !== undefined) headers["x-dispatch-key"] = key;
  return realFetch(`${base}/api/bridge/dispatch/${id}`, { headers });
}

async function bridgePost(pathname, body, key) {
  const headers = { "content-type": "application/json" };
  if (key !== undefined) headers["x-bridge-key"] = key;
  return realFetch(`${base}${pathname}`, { method: "POST", headers, body: JSON.stringify(body ?? {}) });
}

test("dispatch 驗證:沒帶密鑰 → 401;密鑰錯 → 401;拿桌機橋密鑰來打 → 401", async () => {
  resetAgentBridgeState();
  assert.equal((await dispatch({ text: "回報時間" })).status, 401);
  assert.equal((await dispatch({ text: "回報時間" }, "wrong-token")).status, 401);
  assert.equal((await dispatch({ text: "回報時間" }, BRIDGE_KEY)).status, 401);
  assert.equal((await dispatchStatus("whatever")).status, 401);
});

test("dispatch:env 未設定 BRIDGE_DISPATCH_TOKEN → 503", async () => {
  const saved = process.env.BRIDGE_DISPATCH_TOKEN;
  delete process.env.BRIDGE_DISPATCH_TOKEN;
  try {
    assert.equal((await dispatch({ text: "回報時間" }, DISPATCH_KEY)).status, 503);
  } finally {
    process.env.BRIDGE_DISPATCH_TOKEN = saved;
  }
});

test("dispatch:空 text → 400", async () => {
  resetAgentBridgeState();
  assert.equal((await dispatch({ text: "  " }, DISPATCH_KEY)).status, 400);
  assert.equal((await dispatch({}, DISPATCH_KEY)).status, 400);
});

test("dispatch 建單 → source=muse/pending;poll 領得到;result 後 done 且 push 回版主", async () => {
  resetAgentBridgeState();
  pushCalls.length = 0;

  const created = await dispatch({ text: "回報桌機目前時間" }, DISPATCH_KEY);
  assert.equal(created.status, 201);
  const task = await created.json();
  assert.ok(task.id);
  assert.equal(task.source, "muse");
  assert.equal(task.status, "pending");
  assert.equal(task.text, "回報桌機目前時間");

  // 查狀態:還沒被領走
  const st1 = await dispatchStatus(task.id, DISPATCH_KEY);
  assert.equal(st1.status, 200);
  assert.equal((await st1.json()).status, "pending");

  // 桌機 client 用既有 poll 領走(source 會帶 muse)
  const poll = await bridgePost("/api/agent-bridge/poll", { waitMs: 0 }, BRIDGE_KEY);
  assert.equal(poll.status, 200);
  const claimed = (await poll.json()).task;
  assert.ok(claimed);
  assert.equal(claimed.id, task.id);
  assert.equal(claimed.source, "muse");

  // client 回報結果 → route 層 push 回版主本人
  const result = await bridgePost(
    "/api/agent-bridge/result",
    { taskId: task.id, ok: true, text: "目前時間是上午 10 點半。" },
    BRIDGE_KEY,
  );
  assert.equal(result.status, 200);
  assert.equal((await result.json()).pushed, true);
  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].body.to, OWNER);

  // 再查狀態:done + 結果原文
  const st2 = await dispatchStatus(task.id, DISPATCH_KEY);
  const done = await st2.json();
  assert.equal(done.status, "done");
  assert.equal(done.resultOk, true);
  assert.match(done.resultText, /10 點半/);
});

test("dispatch 查不存在的工單 → 404", async () => {
  resetAgentBridgeState();
  const res = await dispatchStatus("00000000-0000-0000-0000-000000000000", DISPATCH_KEY);
  assert.equal(res.status, 404);
});
