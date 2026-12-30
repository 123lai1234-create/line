// 揪團系統 v22（加入改強制 LINE 登入＋自動帶入 LINE 身分＋群組連結）的測試：
//   node --test test/party9.test.mjs
// 覆蓋：
//  - 強制登入：PARTY_LIFF_ID 已設定時，無 idToken 的 web join → 401；
//    假 token／aud 不符／過期 token → 401；都不建 join。
//  - 身分帶入：真 token 申請 → lineUserId/displayName/pictureUrl 一律
//    以 token 驗證結果為準（前端自報假值被覆蓋）；聯絡改必填（400）。
//  - 主揪通知：申請 push 的 Flex 卡帶申請人頭像＋顯示名＋聯絡摘要，
//    主按鈕「審核這筆申請」深連結帶 ?focus=<joinId>；候補比照（候補版）。
//  - 群組連結：開團帶 groupUrl；被接受後 status 端點才回 groupUrl
//    （pending／外人拿不到）；接受通知 push 附連結；管理端點可補填，
//    非 line.me 網址 400、未登入 401。
//  - roster 回 pictureUrl（/g 主揪名單畫頭像的資料源）；/g 頁含
//    groupBtn 與新 placeholder。
// LINE verify 端點用 env LINE_IDTOKEN_VERIFY_URL 指向假網域、fetch
// stub 攔截回預置 payload，不打真 LINE；push 同樣 stub 記錄。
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
process.env.LINE_CHANNEL_ACCESS_TOKEN = ["test", "token"].join("-");
process.env.PARTY_LIFF_ID = "2013488028-YjRzqzN3"; // v22：已設定 → join 強制驗證
process.env.LINE_IDTOKEN_VERIFY_URL = "https://idtoken.test/verify";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const OWNER = "U_OWNER_TEST";
const AMIN = "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1";
const BOB = "Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2";
const PIC_AMIN = "https://profile.line-scdn.net/amin.jpg";
const PIC_BOB = "https://profile.line-scdn.net/bob.jpg";
const GROUP_URL = "https://line.me/ti/g/AbCdEfGh";

const TOKENS = {
  "tok-amin": { sub: AMIN, aud: "2013488028", exp: 1999999999, name: "阿明", picture: PIC_AMIN },
  "tok-bob": { sub: BOB, aud: "2013488028", exp: 1999999999, name: "小寶", picture: PIC_BOB },
  "tok-wrongaud": { sub: AMIN, aud: "9999999999", exp: 1999999999, name: "阿明", picture: PIC_AMIN },
  "tok-expired": { sub: AMIN, aud: "2013488028", exp: 1000000000, name: "阿明", picture: PIC_AMIN },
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
const bundleDir = path.join(artifactDir, `.party9-test-dist-${process.pid}`);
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
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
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

async function join(code, body) {
  const res = await realFetch(`${base}/g/${code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function pushesTo(uid) {
  return pushCalls.filter((c) => c.to === uid);
}

test("強制登入：無 idToken 的 web join → 401，不建 join", async () => {
  const ev = await makeEvent();
  const r = await join(ev.code, { lineUserId: AMIN, displayName: "阿明", contact: "line:amin" });
  assert.equal(r.status, 401);
  const cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.joins.length, 0);
});

test("強制登入：假 token／aud 不符／過期 token → 401", async () => {
  const ev = await makeEvent();
  for (const token of ["tok-fake", "tok-wrongaud", "tok-expired"]) {
    const r = await join(ev.code, { idToken: token, contact: "line:amin" });
    assert.equal(r.status, 401, token);
  }
  const cur = await partyService.getEventByCode(ev.code);
  assert.equal(cur.joins.length, 0);
});

test("身分帶入：token 為準（假自報被覆蓋）＋聯絡必填＋通知卡帶頭像與 focus 連結", async () => {
  const ev = await makeEvent();
  // 沒帶聯絡 → 400（v22 聯絡必填）
  const noContact = await join(ev.code, { idToken: "tok-amin" });
  assert.equal(noContact.status, 400);

  // body 故意帶假身分，後端必須以 token 驗證結果為準
  const r = await join(ev.code, {
    idToken: "tok-amin",
    lineUserId: BOB,
    displayName: "冒充者",
    pictureUrl: "https://evil.example/fake.jpg",
    contact: "line:aming",
    note: "第一次玩",
    segment: "male",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.join.lineUserId, AMIN);
  assert.equal(r.body.join.displayName, "阿明");
  assert.equal(r.body.join.pictureUrl, PIC_AMIN);
  assert.equal(r.body.join.status, "pending");

  // 主揪收到官方帳號 push：Flex 卡＋文字版，兩則都指向這一筆
  const ownerPushes = pushesTo(OWNER);
  assert.equal(ownerPushes.length, 1);
  const [flexMsg, textMsg] = ownerPushes[0].messages;
  assert.equal(flexMsg.type, "flex");
  const bubbleJson = JSON.stringify(flexMsg.contents);
  assert.match(bubbleJson, /profile\.line-scdn\.net\/amin\.jpg/); // 申請人頭像
  assert.match(bubbleJson, /"text":"阿明"/); // LINE 顯示名稱
  assert.match(bubbleJson, /申請身分：男/);
  assert.match(bubbleJson, /聯絡：line:aming/);
  const btn = flexMsg.contents.footer.contents[0];
  assert.equal(btn.action.label, "審核這筆申請");
  assert.equal(
    btn.action.uri,
    `https://liff.line.me/2013488028-YjRzqzN3/g/${ev.code}?focus=${r.body.join.id}`,
  );
  assert.match(textMsg.text, new RegExp(`審核連結：https://liff\\.line\\.me/2013488028-YjRzqzN3/g/${ev.code}\\?focus=${r.body.join.id}`));

  // roster（主揪名單資料源）帶 pictureUrl，前端才畫得出頭像
  const roster = await (await realFetch(`${base}/g/${ev.code}/roster?uid=${OWNER}`)).json();
  assert.equal(roster.event.joins[0].pictureUrl, PIC_AMIN);
  assert.equal(roster.event.joins[0].displayName, "阿明");
});

test("候補比照：滿團候補申請也推主揪（候補版卡＋focus 連結）", async () => {
  const ev = await makeEvent({ seatsTotal: 2, seatsTaken: 1 });
  const a = await join(ev.code, { idToken: "tok-amin", contact: "line:aming" });
  assert.equal(a.status, 200);
  const acc = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(acc.status, 200); // 額滿（1 卡位 + 1 收）
  pushCalls.length = 0;

  const w = await join(ev.code, { idToken: "tok-bob", contact: "line:bob", waitlist: true });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.equal(w.body.status, "waitlist");
  assert.equal(w.body.join.pictureUrl, PIC_BOB);

  const ownerPushes = pushesTo(OWNER);
  assert.equal(ownerPushes.length, 1);
  const [flexMsg, textMsg] = ownerPushes[0].messages;
  assert.match(flexMsg.altText, /收到新候補：小寶/);
  const bubbleJson = JSON.stringify(flexMsg.contents);
  assert.match(bubbleJson, /揪團新候補/);
  assert.match(bubbleJson, /profile\.line-scdn\.net\/bob\.jpg/);
  const btn = flexMsg.contents.footer.contents[0];
  assert.equal(btn.action.label, "審核這筆申請");
  assert.equal(
    btn.action.uri,
    `https://liff.line.me/2013488028-YjRzqzN3/g/${ev.code}?focus=${w.body.join.id}`,
  );
  assert.match(textMsg.text, /收到新候補：小寶/);
});

test("群組連結：接受後才揭露（status＋接受通知），pending／外人拿不到", async () => {
  const ev = await makeEvent({ groupUrl: GROUP_URL });
  const a = await join(ev.code, { idToken: "tok-amin", contact: "line:aming" });
  assert.equal(a.status, 200);
  assert.equal(a.body.groupUrl, ""); // pending 不給

  const stPending = await (await realFetch(`${base}/g/${ev.code}/status?uid=${AMIN}`)).json();
  assert.equal(stPending.groupUrl, "");
  const stOutsider = await (await realFetch(`${base}/g/${ev.code}/status?uid=${BOB}`)).json();
  assert.equal(stOutsider.groupUrl, "");

  pushCalls.length = 0;
  const acc = await adminJson(`/api/party-admin/events/${ev.id}/joins/${a.body.join.id}/accept`, { method: "POST" });
  assert.equal(acc.status, 200);

  // 接受通知 push 給申請人，附群組連結
  const aminPushes = pushesTo(AMIN);
  assert.equal(aminPushes.length, 1);
  assert.match(aminPushes[0].messages[0].text, /已被接受/);
  assert.ok(aminPushes[0].messages[0].text.includes(GROUP_URL));

  // 接受後 status 才回 groupUrl（/g 頁顯示「加入 LINE 群組」按鈕的資料源）
  const stAccepted = await (await realFetch(`${base}/g/${ev.code}/status?uid=${AMIN}`)).json();
  assert.equal(stAccepted.joined, true);
  assert.equal(stAccepted.groupUrl, GROUP_URL);
});

test("群組連結：管理端點補填（驗格式／要登入），開團帶非法連結 400", async () => {
  const bad = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp", title: "壞連結團", startsAt: FUTURE, city: "台北", venue: "宮月城",
      fee: 0, seatsTotal: 6, seatsTaken: 0, hostName: "不說", groupUrl: "https://example.com/g/1",
    }),
  });
  assert.equal(bad.status, 400);

  const ev = await makeEvent();
  const set = await adminJson(`/api/party-admin/events/${ev.id}/group-url`, {
    method: "POST",
    body: JSON.stringify({ groupUrl: GROUP_URL }),
  });
  assert.equal(set.status, 200);
  assert.equal(set.body.event.groupUrl, GROUP_URL);

  const badSet = await adminJson(`/api/party-admin/events/${ev.id}/group-url`, {
    method: "POST",
    body: JSON.stringify({ groupUrl: "https://evil.example/x" }),
  });
  assert.equal(badSet.status, 400);

  const noAuth = await realFetch(`${base}/api/party-admin/events/${ev.id}/group-url`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ groupUrl: GROUP_URL }),
  });
  assert.equal(noAuth.status, 401);
});

test("/g 頁：含群組按鈕節點與新聯絡 placeholder", async () => {
  const ev = await makeEvent();
  const page = await (await realFetch(`${base}/g/${ev.code}`)).text();
  assert.match(page, /id="groupBtn"/);
  assert.match(page, /加入 LINE 群組/);
  assert.match(page, /填你的 LINE ID，主揪確認後加你好友/);
  // 開團表單有群組連結欄位
  const admin = await (await realFetch(`${base}/party-admin`, { headers: { cookie } })).text();
  assert.match(admin, /id="fGroupUrl"/);
});
