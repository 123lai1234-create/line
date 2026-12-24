// 查行事曆(services/calendar.ts)的測試:
//   node --test test/calendar.test.mjs
// 比照 loading-card.test.mjs:esbuild 把 service 包成暫存 .mjs 再 import。
// 只打 stub 的 fetch(假 Google token / events 端點),不打真 API。
// 驗:intent 解析(含指定月份/跨年/下個月)、owner 閘門、月份查詢視窗、
// 該月無行程與有行程的回覆格式。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { generateKeyPairSync } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(os.tmpdir(), `calendar-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export * from "./src/lib/services/calendar.ts";',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  logLevel: "silent",
});
const {
  parseCalendarIntent,
  isCalendarOwner,
  monthWindow,
  calendarReply,
} = await import(pathToFileURL(bundlePath).href);

// 固定「現在」= 台北時間 2026-12-25 中午(跨年情境:12 月問一月 = 明年)
const NOW = new Date("2026-12-25T12:00:00+08:00");

test("intent:一月份行程 → 跨年到明年 1 月", () => {
  assert.deepEqual(parseCalendarIntent("一月份行程", NOW), { year: 2027, month: 1 });
  assert.deepEqual(parseCalendarIntent("一月行程", NOW), { year: 2027, month: 1 });
});

test("intent:1月有啥行程(阿拉伯數字)→ 明年 1 月", () => {
  assert.deepEqual(parseCalendarIntent("1月有啥行程", NOW), { year: 2027, month: 1 });
});

test("intent:下個月 / 下下個月", () => {
  assert.deepEqual(parseCalendarIntent("下個月行程", NOW), { year: 2027, month: 1 });
  assert.deepEqual(parseCalendarIntent("下個月有啥行程", NOW), { year: 2027, month: 1 });
  assert.deepEqual(parseCalendarIntent("下下個月行程", NOW), { year: 2027, month: 2 });
});

test("intent:明年一月 / 明年三月", () => {
  assert.deepEqual(parseCalendarIntent("明年一月行程", NOW), { year: 2027, month: 1 });
  assert.deepEqual(parseCalendarIntent("明年三月行程", NOW), { year: 2027, month: 3 });
});

test("intent:中文數字月份(二/十/十一/十二)", () => {
  assert.deepEqual(parseCalendarIntent("二月行程", NOW), { year: 2027, month: 2 });
  assert.deepEqual(parseCalendarIntent("十月行程", NOW), { year: 2027, month: 10 });
  assert.deepEqual(parseCalendarIntent("十一月行程", NOW), { year: 2027, month: 11 });
  assert.deepEqual(parseCalendarIntent("十二月行程", NOW), { year: 2026, month: 12 });
});

test("intent:今年的已過月份照今年查,不跳明年", () => {
  assert.deepEqual(parseCalendarIntent("今年十一月行程", NOW), { year: 2026, month: 11 });
  assert.deepEqual(parseCalendarIntent("今年一月行程", NOW), { year: 2026, month: 1 });
});

test("intent:既有日範圍不變(今天/明天/後天/這週/裸行程)", () => {
  assert.equal(parseCalendarIntent("今天行程", NOW), "today");
  assert.equal(parseCalendarIntent("明天行程", NOW), "tomorrow");
  assert.equal(parseCalendarIntent("後天行程", NOW), "dayAfter");
  assert.equal(parseCalendarIntent("這週行程", NOW), "week");
  assert.equal(parseCalendarIntent("行程", NOW), "today");
});

test("intent:沒行程關鍵字 → null(不搶其他功能)", () => {
  assert.equal(parseCalendarIntent("一月天氣", NOW), null);
  assert.equal(parseCalendarIntent("你好", NOW), null);
  assert.equal(parseCalendarIntent("1月", NOW), null);
});

test("owner 閘門:只有 OWNER_LINE_USER_ID 本人能查", () => {
  const prev = process.env.OWNER_LINE_USER_ID;
  try {
    process.env.OWNER_LINE_USER_ID = "U_owner_123";
    assert.equal(isCalendarOwner("U_owner_123"), true);
    assert.equal(isCalendarOwner("U_someone_else"), false);
    assert.equal(isCalendarOwner(undefined), false);
    delete process.env.OWNER_LINE_USER_ID;
    assert.equal(isCalendarOwner("U_owner_123"), false);
  } finally {
    if (prev === undefined) delete process.env.OWNER_LINE_USER_ID;
    else process.env.OWNER_LINE_USER_ID = prev;
  }
});

test("monthWindow:2027 年 1 月的查詢視窗與標題", () => {
  const win = monthWindow(2027, 1);
  assert.equal(win.timeMin, "2027-01-01T00:00:00+08:00");
  assert.equal(win.timeMax, "2027-02-01T00:00:00+08:00");
  assert.equal(win.withDate, true);
  assert.match(win.title, /2027/);
  assert.match(win.title, /1 月/);
});

test("monthWindow:12 月的 timeMax 跨年", () => {
  const win = monthWindow(2026, 12);
  assert.equal(win.timeMin, "2026-12-01T00:00:00+08:00");
  assert.equal(win.timeMax, "2027-01-01T00:00:00+08:00");
});

// ── calendarReply:stub Google 端點 ────────────────────────────────
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
  client_email: "test@example.iam.gserviceaccount.com",
  private_key: pem,
});
process.env.GOOGLE_CALENDAR_ID = "owner@example.com";

let stubItems = [];
let lastEventsUrl = null;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith("https://oauth2.googleapis.com/token")) {
    return new Response(
      JSON.stringify({ access_token: "stub-token", expires_in: 3600 }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (u.includes("googleapis.com/calendar")) {
    lastEventsUrl = u;
    return new Response(JSON.stringify({ items: stubItems }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  throw new Error(`unexpected fetch: ${u}`);
};

test("reply:該月沒行程 → 明說該月沒有行程,不掉 fallback", async () => {
  stubItems = [];
  const msgs = await calendarReply({ year: 2027, month: 1 });
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].type, "text");
  assert.match(msgs[0].text, /2027 年 1 月/);
  assert.match(msgs[0].text, /沒有行程/);
  // 查詢視窗真的打到 2027 年 1 月整月
  const params = new URL(lastEventsUrl).searchParams;
  assert.equal(params.get("timeMin"), "2027-01-01T00:00:00+08:00");
  assert.equal(params.get("timeMax"), "2027-02-01T00:00:00+08:00");
});

test("reply:該月有行程 → 列出日期+時間+標題", async () => {
  stubItems = [
    {
      summary: "《法徒》劇本殺",
      start: { dateTime: "2027-01-04T19:00:00+08:00" },
      end: { dateTime: "2027-01-04T23:00:00+08:00" },
    },
    {
      summary: "台北國際電玩展",
      location: "南港展覽館",
      start: { date: "2027-01-23" },
      end: { date: "2027-01-24" },
    },
  ];
  const msgs = await calendarReply({ year: 2027, month: 1 });
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].text, /2027 年 1 月的行程/);
  assert.match(msgs[0].text, /1\/4/);
  assert.match(msgs[0].text, /19:00/);
  assert.match(msgs[0].text, /《法徒》劇本殺/);
  assert.match(msgs[0].text, /1\/23/);
  assert.match(msgs[0].text, /台北國際電玩展/);
});
