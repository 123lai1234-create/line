// 語音訊息(voice.ts)的 stub 測試:
//   node --test test/voice.test.mjs
// 比照 nav.test.mjs:esbuild 把 voice.ts 包成暫存 .mjs 再 import,
// 全域 fetch 被 stub 換掉:LINE 內容下載回假音檔、STT 端點依 sttMode
// 回不同結果、TDX 餵台鐵 fixture,不打真 API、不需要真金鑰。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TDX_CLIENT_ID = "test-client-id";
process.env.TDX_CLIENT_SECRET = "test-client-secret";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-line-token";
process.env.VOICE_STT_URL = "https://stt.test/transcribe";
process.env.VOICE_STT_SECRET = "test-voice-secret";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `voice-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/voice.ts";',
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

// STT 行為開關:ok / http500 / throw / empty;lastSttInit 記下送去 STT 的請求
let sttMode = "ok";
let lastSttInit = null;

globalThis.fetch = async (url, init) => {
  const u = decodeURIComponent(String(url));
  if (u.includes("api-data.line.me/v2/bot/message/")) {
    return new Response(new Uint8Array([0x00, 0x01, 0x02, 0x03]), { status: 200 });
  }
  if (u === process.env.VOICE_STT_URL) {
    lastSttInit = init;
    if (sttMode === "throw") throw new TypeError("fetch failed");
    if (sttMode === "http500") return json({ error: "boom" }, 500);
    if (sttMode === "http502") return json({ error: "bad gateway" }, 502);
    if (sttMode === "empty") return json({ text: "  " });
    return json({ text: "台北到花蓮" });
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

// ── 主路徑:語音 → STT 回「台北到花蓮」→ 走進台鐵查詢 ─────────────
test("voice: 語音轉文字後走台鐵查詢,STT 請求帶密鑰標頭", async () => {
  sttMode = "ok";
  lastSttInit = null;
  const msgs = await svc.handleVoiceMessage("msg-1", CTX, "u1");
  const text = allText(msgs);
  assert.match(text, /花蓮/);
  assert.ok(text.includes(hhmm(nowMin + 30)), "應含接下來第一班(30 分後)發車時間");
  assert.equal(lastSttInit?.method, "POST");
  assert.equal(lastSttInit?.headers?.["X-Voice-Secret"], "test-voice-secret");
});

// ── STT 回 500 → 聽不清楚 ────────────────────────────────────────
test("voice: STT 失敗(500)→ 我聽不清楚", async () => {
  sttMode = "http500";
  const msgs = await svc.handleVoiceMessage("msg-2", CTX, "u1");
  assert.equal(msgs[0].text, "我聽不清楚，請再說一次，或用打字給我");
});

// ── STT 回空字串 → 聽不清楚 ──────────────────────────────────────
test("voice: STT 回空字串 → 我聽不清楚", async () => {
  sttMode = "empty";
  const msgs = await svc.handleVoiceMessage("msg-3", CTX, "u1");
  assert.equal(msgs[0].text, "我聽不清楚，請再說一次，或用打字給我");
});

// ── STT 連不上(桌機關機)→ 休息中,與聽不清楚分開 ─────────────────
test("voice: STT 連不上 → 語音服務休息中", async () => {
  sttMode = "throw";
  const msgs = await svc.handleVoiceMessage("msg-4", CTX, "u1");
  assert.equal(msgs[0].text, "語音服務休息中（桌機沒開），請先用打字查詢");
  sttMode = "ok";
});

// ── STT 後端已死、Funnel 回 502 → 休息中(不要誤報聽不清楚) ─────
test("voice: STT 回 502 → 語音服務休息中", async () => {
  sttMode = "http502";
  const msgs = await svc.handleVoiceMessage("msg-6", CTX, "u1");
  assert.equal(msgs[0].text, "語音服務休息中（桌機沒開），請先用打字查詢");
  sttMode = "ok";
});

// ── 未設定(缺 VOICE_STT_URL)→ 功能停用訊息,不打任何 API ────────
test("voice: 未設定 → 語音功能還沒設定好", async () => {
  const saved = process.env.VOICE_STT_URL;
  delete process.env.VOICE_STT_URL;
  try {
    assert.equal(svc.isVoiceEnabled(), false);
    const msgs = await svc.handleVoiceMessage("msg-5", CTX, "u1");
    assert.equal(msgs[0].text, "語音功能還沒設定好，請先用打字查詢");
  } finally {
    process.env.VOICE_STT_URL = saved;
  }
});
