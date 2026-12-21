// 畫圖/做影片(gen.ts / draw.ts / video.ts + router)的 stub 測試:
//   node --test test/gen.test.mjs
// 比照 voice.test.mjs:esbuild 把 router.ts 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉:桌機生成端點依 genMode 回不同結果、
// LINE push 端點只記錄不真送,不打真 API、不需要真金鑰。
// 背景工作(送單→輪詢→push)的輪詢間隔用 GEN_POLL_MS 縮到 10ms,
// 測試用 waitFor 等 push 被記錄下來才斷言。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// 背景工作的 push 會載入 lib/line → lib/logger;非 production 時
// logger 會掛 pino-pretty transport,在測試 bundle 裡解不出來,
// 所以測試程序直接用 production 模式(正式環境本來就是)。
process.env.NODE_ENV = "production";
process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-line-token";
process.env.GEN_API_URL = "https://gen.test/gen";
process.env.GEN_SECRET = "gen-secret";
process.env.GEN_POLL_MS = "10";
delete process.env.DATABASE_URL;
delete process.env.BRAIN_URL;
delete process.env.BRAIN_SECRET;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `gen-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: [
      'export { routeMessage } from "./src/lib/services/router.ts";',
      'export * from "./src/lib/services/draw.ts";',
      'export * from "./src/lib/services/video.ts";',
      'export * from "./src/lib/services/gen.ts";',
    ].join("\n"),
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
  // gen.ts 的背景工作會 dynamic import ../line(→ pino),純 ESM bundle
  // 裡 pino 的 dynamic require 會炸;比照正式 build.mjs 的 banner 補上
  // 全域 require 讓它能跑(其他測試檔沒用到這條路徑,不需要)。
  banner: {
    js: "import { createRequire as __genTestCrReq } from 'node:module';\nglobalThis.require = __genTestCrReq(import.meta.url);",
  },
});
const svc = await import(pathToFileURL(bundlePath).href);

const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };
const USER = "U1234567890abcdef";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// genMode: ok / http500 / throw;submissions 記下送單內容,pushes 記下 push 內容
let genMode = "ok";
let jobSeq = 0;
let submissions = [];
let pushes = [];

globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://gen.test/gen/jobs")) {
    if (init?.method === "POST") {
      if (genMode === "throw") throw new Error("connect refused");
      if (genMode === "http500") return json({ error: "boom" }, 500);
      const body = JSON.parse(init.body);
      jobSeq += 1;
      const jobId = `job-${jobSeq}`;
      submissions.push({ jobId, ...body });
      return json({ job_id: jobId, state: "queued" });
    }
    // GET /jobs/<id>:直接回 done,檔名依該單 kind
    const jobId = u.split("/").pop();
    const sub = submissions.find((s) => s.jobId === jobId);
    const file = sub?.kind === "video" ? `${jobId}.mp4` : `${jobId}.png`;
    return json({ state: "done", file, elapsed_sec: 42 });
  }
  if (u.includes("api.line.me/v2/bot/message/push")) {
    pushes.push(JSON.parse(init.body));
    return json({});
  }
  // 其他(音樂清單等)一律回空 JSON,不要打真網路
  return json({});
};

async function waitFor(fn, timeoutMs = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return fn();
}

function reset() {
  genMode = "ok";
  submissions = [];
  pushes = [];
}

// ── parse:畫圖 ──────────────────────────────────────────────────
test("parseDrawIntent:句首動詞與量詞句型", () => {
  assert.equal(svc.parseDrawIntent("畫一隻在營火邊的柯基")?.subject, "在營火邊的柯基");
  assert.equal(svc.parseDrawIntent("畫圖 未來城市的夜景")?.subject, "未來城市的夜景");
  assert.equal(svc.parseDrawIntent("幫我畫 穿西裝的吸血鬼")?.subject, "穿西裝的吸血鬼");
  assert.equal(svc.parseDrawIntent("我想畫一隻貓")?.subject, "貓");
  assert.equal(svc.parseDrawIntent("生圖 巫師在圖書館")?.subject, "巫師在圖書館");
  assert.equal(svc.parseDrawIntent("畫圖"), null);
  assert.equal(svc.parseDrawIntent("畫"), null);
});

test("parseDrawIntent:複合詞不誤搶", () => {
  assert.equal(svc.parseDrawIntent("畫面很美"), null);
  assert.equal(svc.hasDrawKeyword("這是我的計畫"), false);
  assert.equal(svc.hasDrawKeyword("畫家介紹"), false);
});

// ── parse:做影片 ────────────────────────────────────────────────
test("parseVideoIntent:動詞+影片才成立", () => {
  assert.equal(svc.parseVideoIntent("做影片 柯基在營火邊搖尾巴")?.subject, "柯基在營火邊搖尾巴");
  assert.equal(svc.parseVideoIntent("生成影片 海邊日落")?.subject, "海邊日落");
  assert.equal(svc.parseVideoIntent("把這張圖做成影片")?.subject, "把這張圖");
  assert.equal(svc.parseVideoIntent("做影片"), null);
  assert.equal(svc.parseVideoIntent("影片"), null);
  assert.equal(svc.hasVideoKeyword("看影片"), false);
});

// ── router:畫圖全流程(先回正在畫,背景完成 push 圖片) ──────────
test("router 畫圖:reply 生成中 + 背景 push 圖片訊息", async () => {
  reset();
  const msgs = await svc.routeMessage("畫一隻在營火邊的柯基", CTX, USER);
  assert.match(msgs[0].text, /我來畫「在營火邊的柯基」/);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].kind, "image");
  assert.equal(submissions[0].text, "在營火邊的柯基");
  const got = await waitFor(() => pushes.length >= 1);
  assert.ok(got, "背景工作應該 push 成品");
  const media = pushes[0].messages[0];
  assert.equal(media.type, "image");
  assert.equal(media.originalContentUrl, "https://gen.test/gen/files/job-1.png");
  assert.equal(media.previewImageUrl, "https://gen.test/gen/files/job-1_prev.jpg");
  assert.match(pushes[0].messages[1].text, /畫好了/);
});

// ── router:做影片全流程 ─────────────────────────────────────────
test("router 做影片:reply 接單 + 背景 push 影片訊息", async () => {
  reset();
  const msgs = await svc.routeMessage("做影片 海邊日落,海浪慢慢拍上岸", CTX, USER);
  assert.match(msgs[0].text, /接單了/);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].kind, "video");
  const got = await waitFor(() => pushes.length >= 1);
  assert.ok(got, "背景工作應該 push 成品");
  const media = pushes[0].messages[0];
  assert.equal(media.type, "video");
  assert.ok(media.originalContentUrl.endsWith(".mp4"));
  assert.ok(media.previewImageUrl.endsWith("_prev.jpg"));
});

// ── router:沒題材 → 範例說明,不送單 ────────────────────────────
test("router 畫圖/做影片沒題材:回範例、不送單", async () => {
  reset();
  const m1 = await svc.routeMessage("畫圖", CTX, USER);
  assert.match(m1[0].text, /想畫什麼/);
  const m2 = await svc.routeMessage("做影片", CTX, USER);
  assert.match(m2[0].text, /想做什麼影片/);
  assert.equal(submissions.length, 0);
});

// ── router:純「影片」仍歸音樂,不被做影片搶走 ───────────────────
test("router 純影片:不進做影片功能", async () => {
  reset();
  const msgs = await svc.routeMessage("影片", CTX, USER);
  const allText = JSON.stringify(msgs);
  assert.ok(!allText.includes("接單了"), "不該回做影片接單");
  assert.ok(!allText.includes("想做什麼影片"), "不該回做影片範例");
  assert.equal(submissions.length, 0);
});

// ── router:服務連不上 → 背景 push「休息中」 ─────────────────────
test("router 畫圖服務連不上:push 休息中", async () => {
  reset();
  genMode = "throw";
  const msgs = await svc.routeMessage("畫一隻貓", CTX, USER);
  assert.match(msgs[0].text, /我來畫/);
  const got = await waitFor(() => pushes.length >= 1);
  assert.ok(got);
  assert.match(pushes[0].messages[0].text, /休息中/);
});

// ── 未設定 env:明說還沒設定好,不送單 ───────────────────────────
test("router 未設定 GEN env:回還沒設定好", async () => {
  reset();
  const url = process.env.GEN_API_URL;
  const secret = process.env.GEN_SECRET;
  delete process.env.GEN_API_URL;
  delete process.env.GEN_SECRET;
  try {
    const msgs = await svc.routeMessage("畫一隻貓", CTX, USER);
    assert.match(msgs[0].text, /還沒完成設定/);
    assert.equal(submissions.length, 0);
  } finally {
    process.env.GEN_API_URL = url;
    process.env.GEN_SECRET = secret;
  }
});
