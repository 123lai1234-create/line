// LINE 執行橋(services/agent-bridge.ts + routes/agent-bridge.ts +
// router.ts 交辦入口)的測試:  node --test test/agent-bridge.test.mjs
// 重點:
//  - 交辦入口只認版主本人(OWNER_LINE_USER_ID);非版主 → 婉拒且不入列。
//  - 「桌機：」前綴解析(含語音 STT 常見的逗號/頓號分隔)。
//  - 桌機端點驗 x-bridge-key(缺/錯 → 401;env 未設定 → 503 由
//    isAgentBridgeEnabled 判斷,本檔有設定故走 401 路徑)。
//  - poll 長輪詢:沒任務回 null、有新任務被喚醒;result 回報後
//    route 層把結果 push 給版主(全域 fetch stub 攔 api.line.me 驗證,
//    不打真 LINE)。任務只能回報一次(第二次 → 404)。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production"; // 讓 lib/logger 不要啟 pino-pretty transport
process.env.AGENT_BRIDGE_SECRET = ["test", "bridge", "secret"].join("-");
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-line-token";
delete process.env.DATABASE_URL;
delete process.env.BRAIN_URL;
delete process.env.BRAIN_SECRET;

const OWNER = "U_OWNER_TEST";
const OTHER = "U_SOMEONE_ELSE";
const KEY = "test-bridge-secret";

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
const bundlePath = path.join(artifactDir, `.agent-bridge-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export { default } from "./src/routes/agent-bridge.ts";\n' +
      'export * from "./src/lib/services/agent-bridge.ts";\n' +
      'export { routeMessage } from "./src/lib/services/router.ts";\n' +
      'export * from "./src/lib/services/media-inbox.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  // pino 不能 bundle(CJS dynamic require 會炸,正式 build 用
  // esbuild-plugin-pino 處理);測試改 external,從 node_modules 載真品。
  external: ["express", "drizzle-orm", "@workspace/db", "pino", "pino-http", "thread-stream"],
  logLevel: "silent",
});
const mod = await import(pathToFileURL(bundlePath).href);
const bridgeRouter = mod.default;
const { routeMessage, parseAgentCommand, resetAgentBridgeState } = mod;

const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };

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

async function post(pathname, body, key) {
  const headers = { "content-type": "application/json" };
  if (key !== undefined) headers["x-bridge-key"] = key;
  return realFetch(`${base}${pathname}`, { method: "POST", headers, body: JSON.stringify(body ?? {}) });
}

function replyText(msgs) {
  return (msgs ?? []).map((m) => m.text ?? "").join("\n");
}

test("parseAgentCommand:前綴變體與非指令", () => {
  assert.equal(parseAgentCommand("桌機：打開記事本"), "打開記事本");
  assert.equal(parseAgentCommand("桌機:打開記事本"), "打開記事本");
  assert.equal(parseAgentCommand("桌機，打開記事本"), "打開記事本");
  assert.equal(parseAgentCommand("桌機、打開記事本"), "打開記事本");
  assert.equal(parseAgentCommand("桌機 打開記事本"), "打開記事本");
  assert.equal(parseAgentCommand("@桌機 打開記事本"), "打開記事本");
  assert.equal(parseAgentCommand("桌機："), "");
  assert.equal(parseAgentCommand("今天天氣如何"), null);
  assert.equal(parseAgentCommand("桌上型電腦多少錢"), null);
});

test("poll 驗證:沒帶密鑰 → 401;密鑰錯 → 401", async () => {
  resetAgentBridgeState();
  assert.equal((await post("/api/agent-bridge/poll", { waitMs: 0 })).status, 401);
  assert.equal((await post("/api/agent-bridge/poll", { waitMs: 0 }, "wrong-key")).status, 401);
});

test("poll:沒任務 + waitMs=0 → task null", async () => {
  resetAgentBridgeState();
  const res = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).task, null);
});

test("版主交辦 → 入列;poll 領得到(source=text)", async () => {
  resetAgentBridgeState();
  const msgs = await routeMessage("桌機：打開記事本，把今天待辦寫下來", CTX, OWNER);
  assert.match(replyText(msgs), /已交辦桌機智能體/);
  const res = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await res.json();
  assert.ok(task);
  assert.equal(task.text, "打開記事本，把今天待辦寫下來");
  assert.equal(task.source, "text");
});

test("非版主交辦 → 婉拒且不入列", async () => {
  resetAgentBridgeState();
  const msgs = await routeMessage("桌機：幫我做壞事", CTX, OTHER);
  assert.match(replyText(msgs), /版主專屬功能/);
  const res = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  assert.equal((await res.json()).task, null);
});

test("沒登入身分(userId 缺)交辦 → 婉拒", async () => {
  resetAgentBridgeState();
  const msgs = await routeMessage("桌機：做點事", CTX, undefined);
  assert.match(replyText(msgs), /版主專屬功能/);
});

test("版主只打「桌機：」沒內容 → 用法提示、不入列", async () => {
  resetAgentBridgeState();
  const msgs = await routeMessage("桌機：", CTX, OWNER);
  assert.match(replyText(msgs), /要交辦什麼事/);
  const res = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  assert.equal((await res.json()).task, null);
});

test("語音來源交辦:source=voice、逗號分隔也通", async () => {
  resetAgentBridgeState();
  const msgs = await routeMessage("桌機，幫我把桌面整理一下", CTX, OWNER, "voice");
  assert.match(replyText(msgs), /已交辦桌機智能體/);
  const res = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await res.json();
  assert.equal(task.source, "voice");
  assert.equal(task.text, "幫我把桌面整理一下");
});

test("長輪詢:先 poll 掛著,交辦進來被喚醒", async () => {
  resetAgentBridgeState();
  const pollPromise = post("/api/agent-bridge/poll", { waitMs: 5000 }, KEY);
  await new Promise((r) => setTimeout(r, 150));
  await routeMessage("桌機：算一下 1 加到 100", CTX, OWNER);
  const res = await pollPromise;
  assert.equal(res.status, 200);
  const { task } = await res.json();
  assert.ok(task);
  assert.equal(task.text, "算一下 1 加到 100");
});

test("result 回報 → push 給版主;重複回報 → 404", async () => {
  resetAgentBridgeState();
  pushCalls.length = 0;
  await routeMessage("桌機：打開記事本", CTX, OWNER);
  const pollRes = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await pollRes.json();
  assert.ok(task);

  const res = await post("/api/agent-bridge/result", { taskId: task.id, ok: true, text: "做好了，檔案存在桌面" }, KEY);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.pushed, true);

  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].url, "https://api.line.me/v2/bot/message/push");
  assert.equal(pushCalls[0].body.to, OWNER);
  const pushedText = pushCalls[0].body.messages[0].text;
  assert.match(pushedText, /桌機智能體回報/);
  assert.match(pushedText, /做好了，檔案存在桌面/);

  const again = await post("/api/agent-bridge/result", { taskId: task.id, ok: true, text: "又回報一次" }, KEY);
  assert.equal(again.status, 404);
});

test("結果硬過濾:逐字稿+英文思考+中文結論 → 只剩結論", async () => {
  const { filterAgentResultText } = mod;
  // 模仿 nanobot 逐字稿:招牌行、↳ 工具回音、英文思考(※ 段落)、
  // 最後一段中文結論。
  const transcript = [
    "🐈 nanobot",
    '↳ search "https://example.com/" plugin list',
    '↳ search "https://example.com/" plugin list',
    '↳ search "https://example.com/" FabFilter',
    "※ Okay, so the user wants me to help them find plugins listed on that site and then store them.",
    "※ But every time I try to use web_search, it's giving me errors about repeated external lookups.",
    "※ Let me try fetching the page directly to get the content.",
    '↳ fetch https://example.com/',
    "※ 找到了，共 3 個插件，已經下載好並存到桌面的 Plugins 資料夾。",
  ].join("\n");
  const out = filterAgentResultText(transcript);
  assert.equal(out, "找到了，共 3 個插件，已經下載好並存到桌面的 Plugins 資料夾。");
  assert.doesNotMatch(out, /search|fetch|Okay|Let me|nanobot/);
});

test("結果硬過濾:全是逐字稿、沒有結論 → 換成固定誠實句", async () => {
  const { filterAgentResultText, AGENT_RESULT_NO_CONCLUSION } = mod;
  // 模仿失敗的那份回報:搜尋打轉、英文思考寫到一半就結束,沒有結論。
  const junk = [
    "🐈 nanobot",
    '↳ search "https://example.com/" plugin list',
    '↳ search "https://example.com/" plugin list',
    "※ Okay, so the user wants me to help them find plugins listed on https://example.com/",
    "※ The search results aren't coming through properly.",
    "※ Hmm, maybe the web_search tool isn't able to fetch the page correctly.",
  ].join("\n");
  assert.equal(filterAgentResultText(junk), AGENT_RESULT_NO_CONCLUSION);
  assert.equal(filterAgentResultText(""), AGENT_RESULT_NO_CONCLUSION);
  assert.equal(filterAgentResultText(undefined), AGENT_RESULT_NO_CONCLUSION);
});

test("結果硬過濾:乾淨中文原樣通過;過長結論截斷加註", async () => {
  const { filterAgentResultText } = mod;
  assert.equal(filterAgentResultText("做好了，檔案存在桌面"), "做好了，檔案存在桌面");
  const long = "結論".repeat(900); // 1800 字 > 1500 上限
  const out = filterAgentResultText(long);
  assert.ok(out.length < long.length);
  assert.match(out, /以下省略/);
});

test("result 回報逐字稿 → push 只剩結論(端到端)", async () => {
  resetAgentBridgeState();
  pushCalls.length = 0;
  await routeMessage("桌機：幫我找插件清單", CTX, OWNER);
  const pollRes = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await pollRes.json();
  assert.ok(task);

  const transcript = [
    '↳ search "https://example.com/" plugin list',
    "※ Okay, so the user wants me to find the plugin list first.",
    "※ 清單抓到了，一共 5 項，已經整理成檔案放在桌面。",
  ].join("\n");
  const res = await post("/api/agent-bridge/result", { taskId: task.id, ok: true, text: transcript }, KEY);
  assert.equal(res.status, 200);
  assert.equal(pushCalls.length, 1);
  const pushedText = pushCalls[0].body.messages[0].text;
  assert.match(pushedText, /清單抓到了，一共 5 項/);
  assert.doesNotMatch(pushedText, /↳|Okay, so the user/);
});

test("result 驗證:不存在的 taskId → 404;缺 text → 400;沒密鑰 → 401", async () => {
  resetAgentBridgeState();
  assert.equal((await post("/api/agent-bridge/result", { taskId: "nope", ok: true, text: "x" }, KEY)).status, 404);
  assert.equal((await post("/api/agent-bridge/result", { taskId: "nope", ok: true }, KEY)).status, 400);
  assert.equal((await post("/api/agent-bridge/result", { taskId: "nope", ok: true, text: "x" })).status, 401);
});

test("查進度:沒交辦過 → 明說還沒有", async () => {
  resetAgentBridgeState();
  const msgs = await routeMessage("進度", CTX, OWNER);
  assert.match(replyText(msgs), /還沒有交辦過任務/);
});

test("查進度:排隊中 → 執行中 → 已完成,狀態跟著任務走", async () => {
  resetAgentBridgeState();
  await routeMessage("桌機：打開記事本寫待辦", CTX, OWNER);
  let msgs = await routeMessage("進度", CTX, OWNER);
  assert.match(replyText(msgs), /排隊中/);
  assert.match(replyText(msgs), /打開記事本寫待辦/);

  const pollRes = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await pollRes.json();
  msgs = await routeMessage("做到哪了", CTX, OWNER);
  assert.match(replyText(msgs), /執行中/);

  await post("/api/agent-bridge/result", { taskId: task.id, ok: true, text: "寫好了" }, KEY);
  msgs = await routeMessage(`進度 ${task.id.slice(0, 8)}`, CTX, OWNER);
  assert.match(replyText(msgs), /已完成/);
});

test("查進度:帶不存在的編號 → 查不到;非版主 → 婉拒", async () => {
  resetAgentBridgeState();
  await routeMessage("桌機：任務一", CTX, OWNER);
  const msgs = await routeMessage("進度 deadbeef", CTX, OWNER);
  assert.match(replyText(msgs), /查不到編號/);
  const other = await routeMessage("進度", CTX, OTHER);
  assert.match(replyText(other), /版主專屬功能/);
});

test("queue 端點:回 pending/claimed 數字", async () => {
  resetAgentBridgeState();
  await routeMessage("桌機：任務一", CTX, OWNER);
  await routeMessage("桌機：任務二", CTX, OWNER);
  const res = await realFetch(`${base}/api/agent-bridge/queue`, { headers: { "x-bridge-key": KEY } });
  assert.equal(res.status, 200);
  const stats = await res.json();
  assert.equal(stats.pending, 2);
  assert.equal(stats.claimed, 0);
  const noKey = await realFetch(`${base}/api/agent-bridge/queue`);
  assert.equal(noKey.status, 401);
});

test("progress 回報 → 查進度顯示進度條與目前步驟;結束後再回報 → 404", async () => {
  resetAgentBridgeState();
  await routeMessage("桌機：找三個檔案並整理", CTX, OWNER);
  const pollRes = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await pollRes.json();
  assert.ok(task);

  // 沒密鑰 → 401;不存在的任務 → 404
  assert.equal((await post("/api/agent-bridge/progress", { taskId: task.id, steps: 1, note: "↳ ls" })).status, 401);
  assert.equal((await post("/api/agent-bridge/progress", { taskId: "nope", steps: 1, note: "x" }, KEY)).status, 404);

  const res = await post(
    "/api/agent-bridge/progress",
    { taskId: task.id, steps: 5, note: "↳ ls C:/Tools 正在列出目錄內容確認檔案位置" },
    KEY,
  );
  assert.equal(res.status, 200);

  const msgs = await routeMessage("進度", CTX, OWNER);
  const text = replyText(msgs);
  assert.match(text, /執行中/);
  assert.match(text, /進度：[▓░]+ 5 步/);
  assert.match(text, /▶/);

  // 任務完成後再回報進度 → 404(只有 claimed 能回報)
  await post("/api/agent-bridge/result", { taskId: task.id, ok: true, text: "整理好了" }, KEY);
  assert.equal(
    (await post("/api/agent-bridge/progress", { taskId: task.id, steps: 9, note: "↳ done" }, KEY)).status,
    404,
  );
});

test("decideProgressPush:新步驟才推、同內容不推、2 分鐘節流", () => {
  const { decideProgressPush, PROGRESS_PUSH_MIN_INTERVAL_MS } = mod;
  const t0 = 1_000_000;
  // 還沒有實質進度(0 步 + 空備註)→ 不推
  assert.equal(decideProgressPush(undefined, 0, "", t0), false);
  // 第一次有新步驟 → 推;只有備註也算有進度
  assert.equal(decideProgressPush(undefined, 1, "↳ ls", t0), true);
  assert.equal(decideProgressPush(undefined, 0, "↳ ls", t0), true);
  const mark = { steps: 1, note: "↳ ls", at: t0 };
  // 內容沒變 → 不推(就算間隔早就過了)
  assert.equal(decideProgressPush(mark, 1, "↳ ls", t0 + 10 * PROGRESS_PUSH_MIN_INTERVAL_MS), false);
  // 內容變了但間隔未到 → 不推
  assert.equal(decideProgressPush(mark, 2, "↳ write", t0 + PROGRESS_PUSH_MIN_INTERVAL_MS - 1), false);
  // 內容變了且間隔已到 → 推;只變備註也算新步驟
  assert.equal(decideProgressPush(mark, 2, "↳ write", t0 + PROGRESS_PUSH_MIN_INTERVAL_MS), true);
  assert.equal(decideProgressPush(mark, 1, "↳ write", t0 + PROGRESS_PUSH_MIN_INTERVAL_MS), true);
});

test("progress 主動推播:首步推一則、同內容與節流內新步不推、完成照舊推結果", async () => {
  resetAgentBridgeState();
  pushCalls.length = 0;
  await routeMessage("桌機：慢慢找檔案", CTX, OWNER);
  const pollRes = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const { task } = await pollRes.json();
  assert.ok(task);

  // 第一次有新步驟 → 自動推一則進度給版主本人,格式同「進度」查詢回覆
  const r1 = await post("/api/agent-bridge/progress", { taskId: task.id, steps: 1, note: "↳ ls" }, KEY);
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).progressPushed, true);
  assert.equal(pushCalls.length, 1);
  assert.equal(pushCalls[0].body.to, OWNER);
  const pushText = pushCalls[0].body.messages[0].text;
  assert.match(pushText, /任務編號：/);
  assert.match(pushText, /進度：[▓░]+ 1 步/);
  assert.match(pushText, /執行中（已跑 /);

  // 內容沒變 → 不推
  const r2 = await post("/api/agent-bridge/progress", { taskId: task.id, steps: 1, note: "↳ ls" }, KEY);
  assert.equal((await r2.json()).progressPushed, false);
  assert.equal(pushCalls.length, 1);

  // 有新步驟但距上次推播不到 2 分鐘 → 節流不推
  const r3 = await post("/api/agent-bridge/progress", { taskId: task.id, steps: 2, note: "↳ write_file" }, KEY);
  assert.equal((await r3.json()).progressPushed, false);
  assert.equal(pushCalls.length, 1);

  // 完成回報照舊推結果(與進度推播分開計)
  const rr = await post("/api/agent-bridge/result", { taskId: task.id, ok: true, text: "找到了" }, KEY);
  assert.equal(rr.status, 200);
  assert.equal(pushCalls.length, 2);
  assert.match(pushCalls[1].body.messages[0].text, /桌機智能體回報/);
});

test("formatProgressBar / marqueeWindow:刻度與跑馬燈窗口", () => {
  const { formatProgressBar, marqueeWindow } = mod;
  assert.equal(formatProgressBar(0), "░░░░░░░░░░ 0 步");
  assert.match(formatProgressBar(5), /^▓{3}░{7} 5 步$/);
  assert.match(formatProgressBar(20), /^▓{10} 20 步$/);
  assert.match(formatProgressBar(99), /^▓{10} 99 步$/);
  // 短字串不捲動;長字串窗口隨時間移動
  assert.equal(marqueeWindow("短步驟", 0), "短步驟");
  const long = "↳ 正在搜尋下載來源並確認版本編號與檔案大小中";
  const w0 = marqueeWindow(long, 0);
  const w1 = marqueeWindow(long, 4000);
  assert.equal(w0.length, 18);
  assert.equal(w1.length, 18);
  assert.notEqual(w0, w1);
});

test("查進度 claimed:最後活動與卡住警告", () => {
  const { formatAgentTaskStatus } = mod;
  const now = 1_700_000_000_000;
  const base = {
    id: "abcdef123456",
    text: "找檔案",
    source: "text",
    userId: OWNER,
    status: "claimed",
    createdAt: now - 20 * 60_000,
    claimedAt: now - 15 * 60_000,
  };
  // 有新鮮進度 → 顯示最後活動、沒有警告
  let s = formatAgentTaskStatus(
    { ...base, progressSteps: 3, progressNote: "↳ write_file", progressAt: now - 30_000 },
    now,
  );
  assert.match(s, /最後活動/);
  assert.doesNotMatch(s, /⚠️/);
  // 進度停 10 分鐘 → 警告
  s = formatAgentTaskStatus({ ...base, progressSteps: 3, progressAt: now - 10 * 60_000 }, now);
  assert.match(s, /⚠️.*沒有新動作/);
  // 完全沒進度、已跑 15 分鐘 → 警告
  s = formatAgentTaskStatus({ ...base }, now);
  assert.match(s, /⚠️.*還沒有任何進度回報/);
  // 完全沒進度、才跑 2 分鐘 → 不警告
  s = formatAgentTaskStatus({ ...base, claimedAt: now - 2 * 60_000 }, now);
  assert.doesNotMatch(s, /⚠️/);
});

test("任務清單:解析、列表格式與 routeMessage 流程", async () => {
  const { parseAgentTaskListQuery, formatAgentTaskList } = mod;
  assert.equal(parseAgentTaskListQuery("任務清單"), true);
  assert.equal(parseAgentTaskListQuery("有哪些任務"), true);
  assert.equal(parseAgentTaskListQuery("任務"), false);
  assert.equal(parseAgentTaskListQuery("今天天氣如何"), false);

  const now = 1_700_000_000_000;
  const listText = formatAgentTaskList(
    [
      { id: "aaaa1111bbbb", text: "找檔案", source: "text", userId: OWNER, status: "claimed", createdAt: now - 12 * 60_000, claimedAt: now - 10 * 60_000, progressSteps: 4, progressNote: "↳ write_file", progressAt: now - 30_000 },
      { id: "bbbb2222cccc", text: "整理桌面", source: "text", userId: OWNER, status: "done", createdAt: now - 60 * 60_000, claimedAt: now - 59 * 60_000, finishedAt: now - 40 * 60_000, resultText: "🐈 nanobot\n整理好了，檔案在桌面\n第二行" },
      { id: "cccc3333dddd", text: "排隊的", source: "text", userId: OWNER, status: "pending", createdAt: now - 60_000 },
      { id: "dddd4444eeee", text: "被遺落的", source: "text", userId: OWNER, status: "claimed", createdAt: now - 52 * 60_000, claimedAt: now - 50 * 60_000 },
    ],
    now,
  );
  assert.match(listText, /執行中,已跑 10 分鐘、4 步/);
  assert.match(listText, /目前：↳ write_file/);
  assert.match(listText, /最後活動：1 分鐘前/);
  assert.match(listText, /結果：整理好了，檔案在桌面/);
  assert.doesNotMatch(listText, /結果：🐈/);
  assert.match(listText, /dddd4444 被遺落的（⚠️ 執行端失聯,已 50 分鐘 沒下文）/);
  assert.match(listText, /撿回重跑/);
  assert.match(listText, /已完成,耗時 19 分鐘/);
  assert.match(listText, /排隊中/);

  resetAgentBridgeState();
  let msgs = await routeMessage("任務清單", CTX, OWNER);
  assert.match(replyText(msgs), /還沒有交辦過任務/);
  await routeMessage("桌機：打開記事本", CTX, OWNER);
  msgs = await routeMessage("任務清單", CTX, OWNER);
  assert.match(replyText(msgs), /最近的交辦任務/);
  assert.match(replyText(msgs), /打開記事本/);
  const other = await routeMessage("任務清單", CTX, OTHER);
  assert.match(replyText(other), /版主專屬功能/);
});

// ── 媒體處理交辦(2026-12-30):去浮水印不再被 nav 誤攔 ──────────────
test("parseMediaTaskCommand:媒體處理句型與非媒體句", () => {
  const { parseMediaTaskCommand } = mod;
  assert.equal(parseMediaTaskCommand("幫我去浮水印"), "幫我去浮水印");
  assert.equal(parseMediaTaskCommand("去浮水印"), "去浮水印");
  assert.equal(parseMediaTaskCommand("移除影片的水印"), "移除影片的水印");
  assert.equal(parseMediaTaskCommand("處理這支影片"), "處理這支影片");
  assert.equal(parseMediaTaskCommand("幫我剪輯這個影片"), "幫我剪輯這個影片");
  assert.equal(parseMediaTaskCommand("幫影片加字幕"), "幫影片加字幕");
  assert.equal(parseMediaTaskCommand("去台北車站怎麼走"), null);
  assert.equal(parseMediaTaskCommand("台北天氣"), null);
  assert.equal(parseMediaTaskCommand("揪團"), null);
  assert.equal(parseMediaTaskCommand(""), null);
});

test("routeMessage:去浮水印(無媒體)→ 提示先傳檔案,不被 nav 誤攔", async () => {
  const msgs = await routeMessage("幫我去浮水印", CTX, OWNER);
  const text = replyText(msgs);
  assert.match(text, /先把要處理的影片或照片傳給我/);
  assert.doesNotMatch(text, /找不到/);
});

test("routeMessage:去浮水印(非版主)→ 版主專屬婉拒", async () => {
  const msgs = await routeMessage("幫我去浮水印", CTX, OTHER);
  assert.match(replyText(msgs), /版主專屬/);
});

test("media-inbox → 交辦:先收影片再下指令,任務附下載連結且可下載", async () => {
  resetAgentBridgeState();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://api-data.line.me/")) {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "video/mp4" },
      });
    }
    return prevFetch(url, init);
  };
  try {
    assert.equal(await mod.stashLineMedia(OWNER, "MSG_VIDEO_1", "video"), true);
  } finally {
    globalThis.fetch = prevFetch;
  }
  const msgs = await routeMessage("幫我去浮水印", CTX, OWNER);
  assert.match(replyText(msgs), /連同你剛傳的影片一起交辦/);
  const res = await post("/api/agent-bridge/poll", { waitMs: 0 }, KEY);
  const claimed = (await res.json()).task;
  assert.ok(claimed, "應該有一件待領任務");
  assert.match(claimed.text, /去浮水印/);
  const m = claimed.text.match(/\/api\/agent-bridge\/media\/([0-9a-f-]+)\?t=([0-9a-f]+)/);
  assert.ok(m, "任務文字應附媒體下載連結");
  const dl = await realFetch(`${base}/api/agent-bridge/media/${m[1]}?t=${m[2]}`);
  assert.equal(dl.status, 200);
  assert.equal((await dl.arrayBuffer()).byteLength, 4);
  const bad = await realFetch(`${base}/api/agent-bridge/media/${m[1]}?t=deadbeef`);
  assert.equal(bad.status, 404);
});
