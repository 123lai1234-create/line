// 台鐵 liveboard 橋接(services/train.ts getTraLiveboard)的 stub 測試:
//   node --test test/liveboard.test.mjs
// 2026-12-24 診斷修復:舊版上游(TDX)一失敗就直接 502、且每次請求都重打
// 上游加重限流。新行為:①從未成功過 → throw(502),且 45 秒負快取內不
// 重打上游;②曾成功過 → 上游失敗時回最後成功值(stale,保留原 at)。
// 全域 fetch 被 stub 換掉,不打真 API;每個情境用帶 query 的 import 拿
// 全新模組實例(快取與模組狀態都歸零)。
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `liveboard-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/train.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});

let liveboardMode = "ok"; // "ok" | "fail"
let liveboardCalls = 0;

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/auth/realms/")) {
    return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
  }
  if (u.includes("TrainLiveBoard")) {
    liveboardCalls += 1;
    if (liveboardMode === "fail") return new Response("rate limited", { status: 429 });
    return new Response(JSON.stringify([{ TrainNo: "123", DelayTime: 5 }]), { status: 200 });
  }
  return new Response("not found", { status: 404 });
};

let seq = 0;
async function freshTrain() {
  seq += 1;
  return import(`${pathToFileURL(bundlePath).href}?v=${seq}`);
}

test("從未成功過:上游失敗 → throw,且負快取期內不重打上游", async () => {
  const svc = await freshTrain();
  liveboardMode = "fail";
  liveboardCalls = 0;
  await assert.rejects(() => svc.getTraLiveboard(), /TDX live board unavailable/);
  assert.equal(liveboardCalls, 1);
  // 45 秒退避內第二次呼叫:直接重丟錯誤,不再打 TDX。
  await assert.rejects(() => svc.getTraLiveboard(), /TDX live board unavailable/);
  assert.equal(liveboardCalls, 1);
});

test("曾成功過:上游失敗 → 回 stale 值(保留原 at),退避內不重打", async () => {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-24T00:00:00Z") });
  try {
    const svc = await freshTrain();
    liveboardMode = "ok";
    liveboardCalls = 0;
    const first = await svc.getTraLiveboard();
    assert.equal(first.delays["123"].delay, 5);
    assert.equal(liveboardCalls, 1);

    // 讓 40 秒成功快取過期,上游改成失敗(429)。
    mock.timers.tick(41_000);
    liveboardMode = "fail";
    const stale = await svc.getTraLiveboard();
    assert.equal(stale.at, first.at); // 保留第一次成功的時間戳
    assert.equal(stale.delays["123"].delay, 5);
    assert.equal(liveboardCalls, 2);

    // 退避期內再呼叫:仍回 stale,不再打上游。
    const stale2 = await svc.getTraLiveboard();
    assert.equal(stale2.at, first.at);
    assert.equal(liveboardCalls, 2);
  } finally {
    mock.timers.reset();
  }
});
