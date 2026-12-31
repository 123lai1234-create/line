// 揪團 v31 修正（2026-12-31 站主實測 /me 404）的測試：
//   node --test test/party16.test.mjs
// 背景：/me 在 donttalk.pages.dev 那層沒被代理（ddd 側另修），後端
// 本身也只有 v16 引導頁——owner 被 302 去管理頁、一般人只看到引導，
// 看不到自己的團與標記。v31 改成真的個人頁三塊（我開的團／我申請
// 加入的團／我的玩過・想玩標記），本檔覆蓋後端部分：
//  1. GET /me 未登入 → 200 引導（不 404、不是空白）。
//  2. GET /me（PARTY_LIFF_ID 有設）→ LIFF 登入牆＋三塊容器＋/me/data 組字。
//  3. POST /me/data 一般使用者 → joined 附狀態、標記分玩過/想玩、hosted 空。
//  4. POST /me/data owner → isOwner、hosted 含他開的團。
//  5. POST /me/data 無身分 → 400；LIFF 有設且無憑證 → 401。
//  6. GET /me 帶 admin session → 伺服器端渲染，owner 直接看到自己開的團。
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
process.env.SESSION_SECRET = "test-session-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party16-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n',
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
  const setCookies =
    typeof login.headers.getSetCookie === "function"
      ? login.headers.getSetCookie()
      : [login.headers.get("set-cookie")].filter(Boolean);
  cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  assert.ok(cookie);
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  partyService.__resetPartyMemory();
  delete process.env.PARTY_LIFF_ID;
});

const ALICE = "U_ALICE_TEST";
const FUTURE = Date.now() + 7 * 24 * 3600 * 1000;

async function seedEvent() {
  return partyService.createEvent({
    type: "larp",
    title: "ME測試團",
    startsAt: FUTURE,
    city: "台北",
    venue: "測試場地",
    fee: 500,
    seatsTotal: 6,
    seatsTaken: 1,
    needNote: "",
    needMale: 0,
    needFemale: 0,
    needAny: 2,
    canCrossdress: false,
    beginnerOk: true,
    roleNote: "",
    contactNote: "",
    coverUrl: "",
    subsidy: "",
    groupUrl: "",
    memberNote: "",
    dateText: "",
    timeText: "",
    hostName: "不說",
  });
}

async function seedScript(name, kind) {
  return partyService.createScript({
    name,
    players: 6,
    genres: "推理",
    kind,
    city: "台北",
    studio: "",
    source: "",
    coverUrl: "",
    coverFile: "",
    durationText: "",
    male: 3,
    female: 3,
    intro: "",
  });
}

async function seedAliceWorld() {
  const ev = await seedEvent();
  const joinRes = await realFetch(`${base}/g/${ev.code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      lineUserId: ALICE,
      displayName: "Alice",
      contact: "alice_line_id",
      note: "",
      segment: "any",
    }),
  });
  assert.equal(joinRes.status, 200);
  const played = await seedScript("ME玩過本", "larp");
  const want = await seedScript("ME想玩密室", "escape");
  for (const [script, mark] of [
    [played, "played"],
    [want, "want"],
  ]) {
    const r = await realFetch(`${base}/s/${script.id}/marks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lineUserId: ALICE, displayName: "Alice", mark }),
    });
    assert.equal(r.status, 200);
  }
  return ev;
}

test("GET /me 未登入 → 200 引導頁（不 404）", async () => {
  const res = await realFetch(`${base}/me`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /meGuide/);
  assert.match(html, /申請與通知都在 LINE 裡/);
});

test("GET /me（LIFF 有設）→ 登入牆＋三塊容器＋打 /me/data", async () => {
  process.env.PARTY_LIFF_ID = "1234567890-abcdefgh";
  try {
    const res = await realFetch(`${base}/me`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /id="meWall"/);
    assert.match(html, /id="meMain"/);
    assert.match(html, /id="meHosted"/);
    assert.match(html, /id="meJoined"/);
    assert.match(html, /id="meMarks"/);
    assert.match(html, /\/me\/data/);
  } finally {
    delete process.env.PARTY_LIFF_ID;
  }
});

test("POST /me/data 一般使用者：joined 附狀態、標記分組、hosted 空", async () => {
  const ev = await seedAliceWorld();
  const res = await realFetch(`${base}/me/data`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uid: ALICE }),
  });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.isOwner, false);
  assert.deepEqual(d.hosted, []);
  assert.equal(d.joined.length, 1);
  assert.equal(d.joined[0].code, ev.code);
  assert.equal(d.joined[0].myStatus, "pending");
  assert.equal(d.joined[0].myStatusLabel, "申請中");
  assert.deepEqual(
    d.marksPlayed.map((m) => m.scriptName),
    ["ME玩過本"],
  );
  assert.deepEqual(
    d.marksWant.map((m) => m.scriptName),
    ["ME想玩密室"],
  );
  assert.equal(d.marksWant[0].kind, "escape");
});

test("POST /me/data owner：hosted 含他開的團", async () => {
  const ev = await seedEvent();
  const res = await realFetch(`${base}/me/data`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uid: "U_OWNER_TEST" }),
  });
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.isOwner, true);
  assert.deepEqual(
    d.hosted.map((h) => h.code),
    [ev.code],
  );
  assert.equal(d.hosted[0].statusLabel, "招募中");
  assert.deepEqual(d.joined, []);
});

test("POST /me/data 無身分 → 400；LIFF 有設無憑證 → 401", async () => {
  const noId = await realFetch(`${base}/me/data`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(noId.status, 400);
  process.env.PARTY_LIFF_ID = "1234567890-abcdefgh";
  try {
    const noAuth = await realFetch(`${base}/me/data`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ uid: ALICE }),
    });
    assert.equal(noAuth.status, 401);
  } finally {
    delete process.env.PARTY_LIFF_ID;
  }
});

test("GET /me 帶 admin session：owner 直接看到自己開的團（不被導走）", async () => {
  await seedEvent();
  const res = await realFetch(`${base}/me`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /我開的團/);
  assert.match(html, /ME測試團/);
  assert.match(html, /前往開團管理/);
  assert.match(html, /我申請／加入的團/);
  assert.match(html, /我的玩過／想玩標記/);
});
