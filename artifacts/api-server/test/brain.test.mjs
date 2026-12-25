// 本地腦(brain.ts + router fallback)的 stub 測試:
//   node --test test/brain.test.mjs
// 比照 voice.test.mjs:esbuild 把 brain.ts + router.ts 包成暫存 .mjs
// 再 import,全域 fetch 被 stub 換掉:腦端點依 brainMode 回不同結果、
// TDX 餵台鐵 fixture,不打真 API、不需要真金鑰。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";
process.env.BRAIN_URL = "https://brain.test/chat";
process.env.BRAIN_SECRET = "test-brain-secret";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `brain-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents:
      'export * from "./src/lib/services/brain.ts";\nexport * from "./src/lib/services/router.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const svc = await import(pathToFileURL(bundlePath).href);

const CTX = { botName: "測試機器人", introMessage: "intro", websiteUrl: "https://example.com" };
const BRAIN_ANSWER = "腦說：有一天烏龜跟兔子賽跑，兔子睡著了。";

// ── 台北時間工具(組 fixture 班次時間用) ──────────────────────────
function taipeiNowMinutes() {
  const s = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
}
function hhmm(totalMin) {
  const t = ((totalMin % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
const nowMin = taipeiNowMinutes();

// ── TDX fixture(台鐵:臺北 1000 → 花蓮 9770) ─────────────────────
const TRA_STATIONS = [
  { StationID: "1000", StationName: { Zh_tw: "臺北" }, StationPosition: { PositionLat: 25.0478, PositionLon: 121.517 } },
  { StationID: "1020", StationName: { Zh_tw: "板橋" }, StationPosition: { PositionLat: 25.0143, PositionLon: 121.4637 } },
  { StationID: "9770", StationName: { Zh_tw: "花蓮" }, StationPosition: { PositionLat: 23.9933, PositionLon: 121.6011 } },
];
// 整天時刻表形狀(DailyTimetable/Today):停靠站列,台北發車 → 花蓮抵達
const TRA_TRAINS = [-30, 30, 90].map((off, i) => ({
  DailyTrainInfo: { TrainNo: `20${i}`, TrainTypeName: { Zh_tw: "自強號" } },
  StopTimes: [
    { StationID: "1000", ArrivalTime: `${hhmm(nowMin + off)}:00`, DepartureTime: `${hhmm(nowMin + off)}:00` },
    { StationID: "9770", ArrivalTime: `${hhmm(nowMin + off + 150)}:00`, DepartureTime: `${hhmm(nowMin + off + 150)}:00` },
  ],
}));

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// 腦行為開關:ok / http500 / throw / empty;brainCalls 計次、
// lastBrainInit / lastBrainBody 記下送去腦的請求
let brainMode = "ok";
let brainCalls = 0;
let lastBrainInit = null;
let lastBrainBody = null;

globalThis.fetch = async (url, init) => {
  const u = decodeURIComponent(String(url));
  if (u === process.env.BRAIN_URL) {
    brainCalls++;
    lastBrainInit = init;
    lastBrainBody = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (brainMode === "throw") throw new TypeError("fetch failed");
    if (brainMode === "http500") return json({ error: "boom" }, 500);
    if (brainMode === "empty") return json({ text: "  " });
    return json({ text: BRAIN_ANSWER });
  }
  if (u.includes("/openid-connect/token")) {
    return json({ access_token: "tok", expires_in: 3600 });
  }
  if (/Rail\/TRA\/Station/.test(u)) return json(TRA_STATIONS);
  if (/Rail\/TRA\/DailyTimetable\/Today/.test(u)) return json(TRA_TRAINS);
  if (/Rail\/TRA\/TrainLiveBoard/.test(u)) return json([]);
  return json({}, 404);
};

function allText(msgs) {
  return msgs.map((m) => m.text ?? "").join("\n");
}

// ── 主路徑:比對不到的訊息 → 走腦,回腦的回答,帶密鑰標頭 ─────────
test("brain: fallback 訊息走腦,回覆內容與 X-Brain-Secret 正確", async () => {
  brainMode = "ok";
  brainCalls = 0;
  lastBrainInit = null;
  lastBrainBody = null;
  const msgs = await svc.routeMessage("講個笑話吧", CTX, "u-brain-1");
  assert.equal(msgs[0].text, BRAIN_ANSWER);
  assert.equal(brainCalls, 1);
  assert.equal(lastBrainInit?.method, "POST");
  assert.equal(lastBrainInit?.headers?.["X-Brain-Secret"], "test-brain-secret");
  assert.equal(lastBrainBody?.text, "講個笑話吧");
  assert.deepEqual(lastBrainBody?.history, []);
});

// ── 上下文累積:同一 user 第二句帶上第一輪的 history ─────────────
test("brain: 第二句帶 history(第一輪 user + assistant)", async () => {
  brainMode = "ok";
  const msgs = await svc.routeMessage("再來一個", CTX, "u-brain-1");
  assert.equal(msgs[0].text, BRAIN_ANSWER);
  assert.equal(lastBrainBody?.text, "再來一個");
  assert.deepEqual(lastBrainBody?.history, [
    { role: "user", text: "講個笑話吧" },
    { role: "assistant", text: BRAIN_ANSWER },
  ]);
});

// ── 腦未啟用 → 原本的 fallback,一字不改 ─────────────────────────
test("brain: 未啟用 → 原 fallback 選單提示", async () => {
  const saved = process.env.BRAIN_URL;
  delete process.env.BRAIN_URL;
  try {
    assert.equal(svc.isBrainEnabled(), false);
    const before = brainCalls;
    const msgs = await svc.routeMessage("講個笑話吧", CTX, "u-brain-2");
    assert.match(allText(msgs), /我還不太懂這個問題/);
    assert.equal(brainCalls, before);
  } finally {
    process.env.BRAIN_URL = saved;
  }
});

// ── 腦連不上(桌機關機)→ 休息中訊息 ─────────────────────────────
test("brain: 連不上 → 我的腦袋休息中", async () => {
  brainMode = "throw";
  const msgs = await svc.routeMessage("講個笑話吧", CTX, "u-brain-3");
  assert.equal(msgs[0].text, "我的腦袋休息中（桌機沒開），固定功能還是能用：查火車、查股票、查行程都可以");
  brainMode = "ok";
});

// ── 腦回空字串 → 原 fallback,不讓使用者卡住 ─────────────────────
test("brain: 回空字串 → 原 fallback", async () => {
  brainMode = "empty";
  const msgs = await svc.routeMessage("講個笑話吧", CTX, "u-brain-4");
  assert.match(allText(msgs), /我還不太懂這個問題/);
  brainMode = "ok";
});

// ── 腦回 500 → 原 fallback ────────────────────────────────────────
test("brain: 回 500 → 原 fallback", async () => {
  brainMode = "http500";
  const msgs = await svc.routeMessage("講個笑話吧", CTX, "u-brain-5");
  assert.match(allText(msgs), /我還不太懂這個問題/);
  brainMode = "ok";
});

// ── 固定功能不打腦:「台北到花蓮」照舊走台鐵 ─────────────────────
test("brain: 固定功能訊息不打腦,照舊走台鐵查詢", async () => {
  brainMode = "ok";
  brainCalls = 0;
  const msgs = await svc.routeMessage("台北到花蓮", CTX, "u-brain-6");
  const text = allText(msgs);
  assert.match(text, /花蓮/);
  assert.ok(text.includes(hhmm(nowMin + 30)), "應含接下來第一班(30 分後)發車時間");
  assert.equal(brainCalls, 0);
});
