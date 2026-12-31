// 揪團系統 v23（站主自測申請）的測試：
//   node --test test/party10.test.mjs
// 覆蓋：
//  - 未登入（無 admin session）送測試申請 → 401、不建 join。
//  - 站主送測試申請 → 200，join 是 isTest 假身分（test_ 前綴 userId、
//    「測試小明（系統測試）」、contact=test_line_id、status=pending），
//    且主揪推播照常觸發（push 給 OWNER，Flex 卡按鈕帶 focus 深連結）。
//  - 不佔名額：測試申請被接受後 headcount/spotsLeft 不變；真人額滿時
//    接受測試申請照樣成功（不回 409 full）。
//  - 申請人向推播全面略過：接受/婉拒測試申請都不 push 給假 userId。
//  - 測試申請可由管理端移除；不存在的團 → 404。
// LINE verify/push 用 fetch stub 攔截（比照 party9），不打真 LINE。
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
process.env.PARTY_LIFF_ID = "2013488028-YjRzqzN3";
process.env.LINE_IDTOKEN_VERIFY_URL = "https://idtoken.test/verify";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const OWNER = "U_OWNER_TEST";
const AMIN = "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1";
const TOKENS = {
  "tok-amin": { sub: AMIN, aud: "2013488028", exp: 1999999999, name: "阿明", picture: "https://profile.line-scdn.net/amin.jpg" },
};

const realFetch = globalThis.fetch;
const pushCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u === "https://idtoken.test/verify") {
    const token = new URLSearchParams(String(init?.body ?? "")).get("id_token");
    const payload = TOKENS[token];
    if (!payload) {
      return new Response(JSON.stringify({ error: "invalid" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    return Response.json(payload);
  }
  if (u === "https://api.line.me/v2/bot/message/push") {
    pushCalls.push(JSON.parse(init?.body ?? "{}"));
    return Response.json({});
  }
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party10-test-dist-${process.pid}`);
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

const FUTURE = Date.parse("2027-02-14T19:00:00+08:00");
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
  cookie = login.headers.getSetCookie().join("; ");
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

async function adminJson(pathname, init = {}) {
  const res = await realFetch(`${base}${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function makeEvent(over = {}) {
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "龍宴",
      startsAt: FUTURE,
      city: "台北",
      venue: "宮月城",
      fee: 750,
      seatsTotal: 6,
      seatsTaken: 0,
      hostName: "不說",
      ...over,
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.event;
}

async function sendTestJoin(eventId, withAuth = true) {
  const res = await realFetch(`${base}/api/party-admin/events/${eventId}/test-join`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(withAuth ? { cookie } : {}),
    },
    body: "{}",
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function pushesTo(uid) {
  return pushCalls.filter((c) => c.to === uid);
}

test("未登入送測試申請 → 401，且不建 join", async () => {
  const ev = await makeEvent();
  const res = await sendTestJoin(ev.id, false);
  assert.equal(res.status, 401);
  const list = await adminJson("/api/party-admin/events");
  const found = list.body.events.find((e) => e.id === ev.id);
  assert.equal(found.joins.length, 0);
  assert.equal(pushesTo(OWNER).length, 0);
});

test("不存在的團送測試申請 → 404", async () => {
  const res = await sendTestJoin("no-such-event-id");
  assert.equal(res.status, 404);
});

test("站主送測試申請：假身分欄位正確＋主揪推播照常觸發（Flex 卡帶 focus）", async () => {
  const ev = await makeEvent();
  const res = await sendTestJoin(ev.id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const join = res.body.join;
  assert.equal(join.isTest, true);
  assert.ok(join.lineUserId.startsWith("test_"), join.lineUserId);
  assert.equal(join.displayName, "測試小明（系統測試）");
  assert.equal(join.contact, "test_line_id");
  assert.equal(join.note, "這是系統測試申請");
  assert.equal(join.status, "pending");
  assert.ok(join.pictureUrl.startsWith("https://"), join.pictureUrl);
  // 主揪推播：push 給 OWNER，Flex 卡＋文字版各一則在同一次 push 裡。
  const ownerPushes = pushesTo(OWNER);
  assert.equal(ownerPushes.length, 1);
  const msgs = ownerPushes[0].messages;
  const flex = msgs.find((m) => m.type === "flex");
  assert.ok(flex, "要有 Flex 卡");
  assert.ok(flex.altText.includes("測試小明"), flex.altText);
  const flexJson = JSON.stringify(flex.contents);
  assert.ok(flexJson.includes(`focus=${join.id}`), "卡片按鈕要帶 focus 深連結");
  const text = msgs.find((m) => m.type === "text");
  assert.ok(text && text.text.includes(`focus=${join.id}`), "文字版也要帶 focus 連結");
  // 名單裡查得到、pendingCount 有算到（站主看得到待審核）。
  assert.equal(res.body.event.pendingCount, 1);
});

test("測試申請不佔名額：接受後 headcount/spotsLeft 不變，且不 push 給假 userId", async () => {
  const ev = await makeEvent({ seatsTotal: 2 });
  const sent = await sendTestJoin(ev.id);
  const join = sent.body.join;
  pushCalls.length = 0;
  const acc = await adminJson(`/api/party-admin/events/${ev.id}/joins/${join.id}/accept`, { method: "POST" });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  assert.equal(acc.body.join.status, "accepted");
  assert.equal(acc.body.event.headcount, 0, "測試人頭不算 headcount");
  assert.equal(acc.body.event.spotsLeft, 2, "測試人不佔名額");
  assert.equal(pushesTo(join.lineUserId).length, 0, "接受通知不可 push 給假 userId");
});

test("真人額滿時，接受測試申請照樣成功（不被 full 擋）", async () => {
  const ev = await makeEvent({ seatsTotal: 1 });
  // 真人阿明申請並被接受 → 額滿。
  const jr = await realFetch(`${base}/g/${ev.code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken: "tok-amin", contact: "amin_line", note: "" }),
  });
  const jbody = await jr.json();
  assert.equal(jr.status, 200, JSON.stringify(jbody));
  const accReal = await adminJson(`/api/party-admin/events/${ev.id}/joins/${jbody.join.id}/accept`, { method: "POST" });
  assert.equal(accReal.status, 200, JSON.stringify(accReal.body));
  assert.equal(accReal.body.event.spotsLeft, 0);
  // 測試申請 → 接受應成功且不影響人數。
  const sent = await sendTestJoin(ev.id);
  assert.equal(sent.status, 200);
  const accTest = await adminJson(`/api/party-admin/events/${ev.id}/joins/${sent.body.join.id}/accept`, { method: "POST" });
  assert.equal(accTest.status, 200, JSON.stringify(accTest.body));
  assert.equal(accTest.body.event.headcount, 1, "只有真人算人頭");
  assert.equal(accTest.body.event.spotsLeft, 0);
});

test("婉拒測試申請不 push 給假 userId；測試申請可移除", async () => {
  const ev = await makeEvent();
  const sent = await sendTestJoin(ev.id);
  const join = sent.body.join;
  pushCalls.length = 0;
  const dec = await adminJson(`/api/party-admin/events/${ev.id}/joins/${join.id}/decline`, { method: "POST" });
  assert.equal(dec.status, 200, JSON.stringify(dec.body));
  assert.equal(pushesTo(join.lineUserId).length, 0, "婉拒通知不可 push 給假 userId");
  const del = await adminJson(`/api/party-admin/events/${ev.id}/joins/${join.id}`, { method: "DELETE" });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(del.body.event.joins.find((j) => j.id === join.id), undefined);
});

test("連送兩筆測試申請：各自獨立（userId 不撞）、都通知主揪", async () => {
  const ev = await makeEvent();
  const a = await sendTestJoin(ev.id);
  const b = await sendTestJoin(ev.id);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.notEqual(a.body.join.lineUserId, b.body.join.lineUserId);
  assert.equal(pushesTo(OWNER).length, 2);
  const list = await adminJson("/api/party-admin/events");
  const found = list.body.events.find((e) => e.id === ev.id);
  assert.equal(found.joins.filter((j) => j.isTest).length, 2);
});
