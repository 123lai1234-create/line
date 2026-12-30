// 揪團系統 v1(routes/party.ts + routes/party-admin.ts +
// services/party.ts + services/party-og.ts)的測試:
//   node --test test/party.test.mjs
// 重點:
//  - 管理 API 沿用既有 admin session:未登入 401、密碼登入後可建團。
//  - 公開頁 SSR:OG 標籤齊全,og:title 自動組「《劇本名》缺 N 人｜日期 地點」。
//  - OG 海報圖:真的回 1200×630 PNG(resvg + 子集字型,本機有 native)。
//  - 加入流程:成功 → 重複加入回 already 且不重複計數 → 滿團 409 →
//    截止 409 → 重開後可再加入;欄位驗證 400;不存在的 code 404。
// DB:刻意不設 DATABASE_URL,走 service 的 in-memory 退路(本機無 PG)。
import test, { before, after } from "node:test";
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
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// bundle 放類 dist 的子目錄:party-og 用 __dirname/../data 找字型,
// 與正式 dist/index.mjs 的相對關係一致。
const bundleDir = path.join(artifactDir, `.party-test-dist-${process.pid}`);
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

// 2027-01-23（六）19:00 台北時間
const STARTS_AT = Date.parse("2027-01-23T19:00:00+08:00");

let server;
let base;
let cookie = "";
let code = "";
let eventId = "";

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
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

async function api(pathname, init = {}) {
  const headers = { ...(init.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  if (init.body && !headers["content-type"]) headers["content-type"] = "application/json";
  return fetch(`${base}${pathname}`, { ...init, headers });
}

test("formatWhen / ogTitle 純函式組字正確", () => {
  assert.equal(partyService.formatWhen(STARTS_AT), "1/23 週六 19:00");
  const ev = {
    title: "無盡夏的謊言",
    startsAt: STARTS_AT,
    venue: "台北-優雅謀殺",
    fee: 900,
    note: "缺 3 女",
    hostName: "不說",
    status: "open",
    joins: [{}, {}],
    capacity: 6,
    spotsLeft: 4,
  };
  assert.equal(
    partyService.ogTitle(ev),
    "《無盡夏的謊言》缺 4 人｜1/23 週六 19:00 台北-優雅謀殺｜不說揪團",
  );
});

test("管理 API 未登入 → 401；錯密碼 → 401；正確密碼 → 登入", async () => {
  const noAuth = await fetch(`${base}/api/party-admin/events`);
  assert.equal(noAuth.status, 401);

  const bad = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "wrong" }),
  });
  assert.equal(bad.status, 401);

  const ok = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-admin-pw" }),
  });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.match(cookie, /^admin_session=/);
});

test("建團 → 201 + 短碼格式；欄位驗證擋爛資料", async () => {
  const badRes = await api("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({ title: "", startsAt: STARTS_AT, venue: "x", hostName: "y", capacity: 6 }),
  });
  assert.equal(badRes.status, 400);

  const res = await api("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      title: "無盡夏的謊言",
      startsAt: STARTS_AT,
      venue: "台北-優雅謀殺",
      fee: 900,
      capacity: 2,
      note: "男女不限",
      hostName: "不說",
    }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  code = body.event.code;
  eventId = body.event.id;
  assert.match(code, /^[a-hj-km-np-z2-9]{8}$/);
  assert.equal(body.event.status, "open");
});

test("公開頁 200 且 OG 標籤齊全、組字正確", async () => {
  const res = await fetch(`${base}/g/${code}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /property="og:title" content="《無盡夏的謊言》缺 2 人｜1\/23 週六 19:00 台北-優雅謀殺｜不說揪團"/);
  assert.match(html, new RegExp(`property="og:image" content="[^"]*/og/${code}\\.png\\?v=0"`));
  assert.match(html, new RegExp(`property="og:url" content="[^"]*/g/${code}"`));
  assert.match(html, /property="og:description"/);
  assert.match(html, /缺 2 人/);
  assert.match(html, /id="joinBtn"/);
  assert.match(html, /申請加入/);
});

test("OG 海報圖回 1200×630 PNG 且不是空白圖", async () => {
  const res = await fetch(`${base}/og/${code}.png`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /image\/png/);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47");
  assert.equal(buf.readUInt32BE(16), 1200);
  assert.equal(buf.readUInt32BE(20), 630);
  assert.ok(buf.length > 15000, `poster too small (${buf.length}), text may not have rendered`);
});

test("申請流程（v14）：申請 pending 不佔位 → 團主收了才佔位 → 額滿擋新申請", async () => {
  const join = (uid, name, extra = {}) =>
    fetch(`${base}/g/${code}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // v22：聯絡方式改必填，helper 預設帶一個（個別案例可覆寫）
      body: JSON.stringify({ lineUserId: uid, displayName: name, contact: "line:test", ...extra }),
    });
  const accept = (joinId) =>
    api(`/api/party-admin/events/${eventId}/joins/${joinId}/accept`, { method: "POST" });

  const badUid = await join("x", "阿明");
  assert.equal(badUid.status, 400);

  // 阿明申請（帶聯絡/備註）：pending、不佔位（count 0、spotsLeft 仍 2）
  const a = await join("Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1", "阿明", {
    contact: "line:aming",
    note: "我只有一個人",
  });
  assert.equal(a.status, 200);
  const aBody = await a.json();
  assert.equal(aBody.already, false);
  assert.equal(aBody.status, "pending");
  assert.equal(aBody.count, 0);
  assert.equal(aBody.spotsLeft, 2);
  assert.equal(aBody.join.contact, "line:aming");
  assert.equal(aBody.join.note, "我只有一個人");

  // 重複申請被擋（already）
  const dup = await join("Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1", "阿明");
  assert.equal(dup.status, 200);
  const dupBody = await dup.json();
  assert.equal(dupBody.already, true);
  assert.equal(dupBody.count, 0);

  // status：還沒被收 → joined false、myStatus pending
  const st1 = await (await fetch(`${base}/g/${code}/status?uid=Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1`)).json();
  assert.equal(st1.joined, false);
  assert.equal(st1.myStatus, "pending");

  // 團主按「收」→ accepted、開始佔位
  const acc = await accept(aBody.join.id);
  assert.equal(acc.status, 200);
  const accBody = await acc.json();
  assert.equal(accBody.join.status, "accepted");
  assert.equal(accBody.event.spotsLeft, 1);
  const st2 = await (await fetch(`${base}/g/${code}/status?uid=Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1`)).json();
  assert.equal(st2.joined, true);
  assert.equal(st2.myStatus, "accepted");

  // 小華申請＋被收 → 額滿
  const b = await join("Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2", "小華");
  assert.equal(b.status, 200);
  const bBody = await b.json();
  const accB = await accept(bBody.join.id);
  assert.equal(accB.status, 200);
  assert.equal((await accB.json()).event.spotsLeft, 0);

  // 額滿後新申請 → 409
  const c = await join("Uccccccccccccccccccccccccccccccc3", "阿花");
  assert.equal(c.status, 409);

  const page = await (await fetch(`${base}/g/${code}`)).text();
  assert.match(page, /已額滿/);
  // v20：照範本訪客頁沒有公開團員名單——已加入者暱稱也不出現在公開頁
  // （名單只有主揪在 roster 看得到）。
  assert.doesNotMatch(page, /阿明/);
  assert.doesNotMatch(page, /小華/);
});

test("截止 → 加入 409；重開後狀態恢復 open（仍額滿則改擋滿團）；管理頁殼 200", async () => {
  const close = await api(`/api/party-admin/events/${eventId}/status`, {
    method: "POST",
    body: JSON.stringify({ status: "closed" }),
  });
  assert.equal(close.status, 200);

  const d = await fetch(`${base}/g/${code}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: "Uddddddddddddddddddddddddddddddd4", displayName: "阿國", contact: "line:test" }),
  });
  assert.equal(d.status, 409);

  const badStatus = await api(`/api/party-admin/events/${eventId}/status`, {
    method: "POST",
    body: JSON.stringify({ status: "weird" }),
  });
  assert.equal(badStatus.status, 400);

  const reopen = await api(`/api/party-admin/events/${eventId}/status`, {
    method: "POST",
    body: JSON.stringify({ status: "open" }),
  });
  assert.equal(reopen.status, 200);
  assert.equal((await reopen.json()).event.status, "open");
  // 已額滿（2/2），重開後加入改回擋「額滿」而非「截止」——兩種 409
  // 都回 409，這裡只確認狀態欄位與名單 API 形狀正確。
  const list = await api("/api/party-admin/events");
  assert.equal(list.status, 200);
  const listBody = await list.json();
  const mine = listBody.events.find((e) => e.id === eventId);
  assert.equal(mine.joins.length, 2);
  assert.equal(mine.spotsLeft, 0);

  const page = await fetch(`${base}/party-admin`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /揪團管理/);
});

test("不存在的 code → 頁面與 OG 都 404", async () => {
  assert.equal((await fetch(`${base}/g/zzzzzzzz`)).status, 404);
  assert.equal((await fetch(`${base}/og/zzzzzzzz.png`)).status, 404);
  const j = await fetch(`${base}/g/zzzzzzzz/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lineUserId: "Ueeeeeeeeeeeeeeeeeeeeeeeeeeeeeee5", displayName: "路人", contact: "line:test" }),
  });
  assert.equal(j.status, 404);
});
