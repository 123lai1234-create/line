// 揪團系統 v26（照站主錄影補齊缺一角主揪流程 11 項）的測試：
//   node --test test/party12.test.mjs
// 逐項覆蓋（編號同任務清單）：
//  10 取消歸檔、7 日期/時間待定、6 給成員的話、3 主揪補貼、
//  4 指定角色（既有驗證）、5 私團名稱、1 複製開團、2 分享四路、
//  8 貼上揪團文、9 主揪多選分享/缺額步進、11 /g 留言回覆串。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import cookieParser from "cookie-parser";
import { Router } from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.ADMIN_PASSWORD = "test-admin-pw";
process.env.SESSION_SECRET = "test-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const OWNER = "U_OWNER_TEST";
const AMIN = "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1";
const BOB = "Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2";

const realFetch = globalThis.fetch;
const pushCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u === "https://api.line.me/v2/bot/message/push") {
    pushCalls.push(JSON.parse(init?.body ?? "{}"));
    return Response.json({});
  }
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party12-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n' +
      'export * as partyOg from "./src/lib/services/party-og.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: [
    "express",
    "cookie-parser",
    "drizzle-orm",
    "@workspace/db",
    "@resvg/resvg-js",
    "pino",
    "pino-http",
    "thread-stream",
  ],
  logLevel: "silent",
});

const mod = await import(pathToFileURL(bundlePath).href);
const { partyService } = mod;

let server;
let base;
let cookie = "";

before(async () => {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  const api = Router();
  api.use(mod.authRouter);
  api.use(mod.partyAdminRouter);
  app.use("/api", api);
  app.use(mod.partyRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await realFetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-admin-pw" }),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie") ?? "";
  assert.ok(cookie);
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  partyService.__resetPartyMemory();
  pushCalls.length = 0;
});

async function adminJson(urlPath, init = {}) {
  const res = await realFetch(`${base}${urlPath}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const FUTURE = Date.now() + 7 * 24 * 3600 * 1000;

async function makeEvent(overrides = {}) {
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "龍宴",
      startsAt: FUTURE,
      city: "台北",
      venue: "宮月城",
      fee: 750,
      seatsTotal: 8,
      seatsTaken: 3,
      needFemale: 2,
      needMale: 1,
      needAny: 2,
      hostName: "不說",
      ...overrides,
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.event;
}

// ── 第 7 項：日期待定／時間待定 ──────────────────────────────
test("7 日期待定：免 startsAt 建立、錨點 +90 天、顯示走文字不露錨點", async () => {
  const before = Date.now();
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "無盡夏的謊言",
      startsAt: 0,
      dateText: "六月假日晚上",
      city: "台北",
      venue: "宮月城",
      fee: 600,
      seatsTotal: 6,
      needAny: 2,
      hostName: "不說",
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const ev = res.body.event;
  assert.equal(ev.dateText, "六月假日晚上");
  assert.ok(ev.startsAt >= before + 89 * 24 * 3600 * 1000, "錨點應為建立日 +90 天");
  // 公開列表列得到（錨點在未來）
  const pub = await partyService.listPublicEvents({});
  assert.ok(pub.some((e) => e.id === ev.id));
  // /g 頁顯示待定文字、不顯示錨點日期
  const g = await realFetch(`${base}/g/${ev.code}`);
  const html = await g.text();
  assert.match(html, /六月假日晚上/);
  assert.equal(partyService.formatEventWhen(ev), "六月假日晚上");
});

test("7 時間待定：有日期＋timeText，組字用文字；無待定文字缺 startsAt 仍 400", async () => {
  const ev = await makeEvent({ timeText: "晚上七點左右" });
  assert.equal(ev.timeText, "晚上七點左右");
  assert.match(partyService.formatEventWhen(ev), /晚上七點左右$/);
  assert.ok(!partyService.formatEventWhen(ev).includes(":00"));

  const bad = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "壞團", startsAt: 0, city: "台北", venue: "宮月城",
      fee: 0, seatsTotal: 6, needAny: 1, hostName: "不說",
    }),
  });
  assert.equal(bad.status, 400);

  const longText = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "長文字", startsAt: 0, dateText: "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十甲",
      city: "台北", venue: "宮月城", fee: 0, seatsTotal: 6, needAny: 1, hostName: "不說",
    }),
  });
  assert.equal(longText.status, 400);
});

// ── 第 10 項：取消歸檔 ────────────────────────────────────────
test("10 取消歸檔：狀態 cancelled、不進公開列表、/g 顯示已取消、管理清單仍在", async () => {
  const ev = await makeEvent();
  const j = await partyService.joinEvent(ev.code, { lineUserId: AMIN, displayName: "阿明", contact: "amin_line" });
  assert.equal(j.kind, "joined");
  await partyService.acceptJoin(ev.id, j.join.id);

  const res = await adminJson(`/api/party-admin/events/${ev.id}/cancel`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.notify.notified, 1);

  const kept = await partyService.getEventByCode(ev.code);
  assert.equal(kept.status, "cancelled");
  assert.equal(kept.joins.length, 1); // 名單保留

  const pub = await partyService.listPublicEvents({});
  assert.ok(!pub.some((e) => e.id === ev.id)); // 公開列表不列

  const g = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(g.status, 200);
  const html = await g.text();
  assert.match(html, /這一團已取消/);
  assert.match(html, /本團已取消/);

  const list = await adminJson("/api/party-admin/events");
  const found = list.body.events.find((e) => e.id === ev.id);
  assert.ok(found);
  assert.equal(found.status, "cancelled");

  // 已取消的團不能再申請
  const j2 = await partyService.joinEvent(ev.code, { lineUserId: BOB, displayName: "小鮑", contact: "bob" });
  assert.equal(j2.kind, "closed");

  // 管理頁有「以前的團」歸檔區
  const admin = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  const adminHtml = await admin.text();
  assert.match(adminHtml, /以前的團/);
  assert.match(adminHtml, /archiveList/);
});
