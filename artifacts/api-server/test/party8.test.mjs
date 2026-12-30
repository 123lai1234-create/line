// 揪團系統 v21（/s 詳情頁照 que1go 實測全結構對齊）的測試：
//   node --test test/party8.test.mjs
// 覆蓋：
//  - 標記（想玩／玩過）：toggle 開/關、per-user 分開計數、state 端點
//    （含 isOwner 判定）、驗證擋爛資料、不存在的劇本 404。
//  - 評論：發表→公開頁與管理清單可見、驗證、管理刪除（需登入、
//    刪後頁面消失、重刪 404）。
//  - 資料回報：送出→push 站主＋管理清單可見；匿名可送；站主自己
//    回報不 push；驗證與 404。
//  - /s 頁面結構：返回列/分享、規格格式、簡介標題、CTA 站主限定
//    （匿名 hidden、session 站主可見）、三分頁與計數、相關推薦
//    （排除自己）、無角色資料不出現角色區；密室頁規格「N 人」制
//    ＋主題介紹＋標記可用。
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
const bundleDir = path.join(artifactDir, `.party8-test-dist-${process.pid}`);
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

async function postJson(pathname, body, headers = {}) {
  const res = await realFetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function makeScript(over = {}) {
  return partyService.createScript({
    name: "龍宴", players: 8, genres: "陣營・機制・古風", kind: "larp", city: "台北",
    studio: "宮月城", source: "", coverUrl: "", coverFile: "",
    durationText: "約 5 小時", male: 5, female: 3, intro: "宮廷權謀，一夜定江山。",
    ...over,
  });
}

test("標記：toggle 開關、per-user 計數、state 與 isOwner", async () => {
  const sc = await makeScript();

  // 阿明標想玩 → 計數 1、mine.want true
  let r = await postJson(`/s/${sc.id}/marks`, { lineUserId: AMIN, displayName: "阿明", mark: "want" });
  assert.equal(r.status, 200);
  assert.equal(r.body.state.want, 1);
  assert.equal(r.body.state.played, 0);
  assert.equal(r.body.state.mine.want, true);

  // 小寶也標想玩＋玩過 → want 2、played 1；小寶視角 mine 兩者皆 true
  await postJson(`/s/${sc.id}/marks`, { lineUserId: BOB, displayName: "小寶", mark: "want" });
  r = await postJson(`/s/${sc.id}/marks`, { lineUserId: BOB, displayName: "小寶", mark: "played" });
  assert.equal(r.body.state.want, 2);
  assert.equal(r.body.state.played, 1);
  assert.equal(r.body.state.mine.want, true);
  assert.equal(r.body.state.mine.played, true);

  // 阿明視角 state：計數相同、mine 只有 want
  const stA = await (await realFetch(`${base}/s/${sc.id}/state?uid=${AMIN}`)).json();
  assert.equal(stA.state.want, 2);
  assert.equal(stA.state.mine.want, true);
  assert.equal(stA.state.mine.played, false);
  assert.equal(stA.isOwner, false);

  // 站主視角：isOwner true
  const stO = await (await realFetch(`${base}/s/${sc.id}/state?uid=${OWNER}`)).json();
  assert.equal(stO.isOwner, true);

  // 未登入 state：只回計數、mine 全 false
  const stAnon = await (await realFetch(`${base}/s/${sc.id}/state`)).json();
  assert.equal(stAnon.state.want, 2);
  assert.equal(stAnon.state.mine.want, false);
  assert.equal(stAnon.isOwner, false);

  // 阿明再按一次想玩 → toggle 取消，want 回 1
  r = await postJson(`/s/${sc.id}/marks`, { lineUserId: AMIN, displayName: "阿明", mark: "want" });
  assert.equal(r.body.state.want, 1);
  assert.equal(r.body.state.mine.want, false);

  // 驗證：缺 uid、爛 mark → 400；不存在的劇本 → 404
  assert.equal((await postJson(`/s/${sc.id}/marks`, { displayName: "x", mark: "want" })).status, 400);
  assert.equal((await postJson(`/s/${sc.id}/marks`, { lineUserId: AMIN, mark: "love" })).status, 400);
  assert.equal((await postJson(`/s/nope-id/marks`, { lineUserId: AMIN, mark: "want" })).status, 404);
  assert.equal((await realFetch(`${base}/s/nope-id/state`)).status, 404);
});

test("評論：發表→頁面可見→管理清單→站主刪除", async () => {
  const sc = await makeScript();

  const r = await postJson(`/s/${sc.id}/comments`, { lineUserId: AMIN, displayName: "阿明", text: "這本超好玩，推！" });
  assert.equal(r.status, 200);
  assert.equal(r.body.comment.text, "這本超好玩，推！");
  assert.ok(r.body.comment.dateText);

  // 公開頁看得到評論與則數
  const html = await (await realFetch(`${base}/s/${sc.id}`)).text();
  assert.match(html, /這本超好玩，推！/);
  assert.match(html, /id="cmTabN">1</);
  assert.match(html, /1 則評論/);

  // 驗證：空內容、缺 uid → 400；不存在劇本 → 404
  assert.equal((await postJson(`/s/${sc.id}/comments`, { lineUserId: AMIN, text: "  " })).status, 400);
  assert.equal((await postJson(`/s/${sc.id}/comments`, { text: "嗨" })).status, 400);
  assert.equal((await postJson(`/s/nope/comments`, { lineUserId: AMIN, text: "嗨" })).status, 404);

  // 管理清單：未登入 401、登入後看得到（附劇本名）
  const noAuth = await realFetch(`${base}/api/party-admin/script-comments`);
  assert.equal(noAuth.status, 401);
  const list = await adminJson("/api/party-admin/script-comments");
  assert.equal(list.body.comments.length, 1);
  assert.equal(list.body.comments[0].scriptName, "龍宴");
  const cid = list.body.comments[0].id;

  // 站主刪除 → 頁面消失；重刪 404
  const del = await adminJson(`/api/party-admin/script-comments/${cid}`, { method: "DELETE" });
  assert.equal(del.status, 200);
  const html2 = await (await realFetch(`${base}/s/${sc.id}`)).text();
  assert.doesNotMatch(html2, /這本超好玩，推！/);
  assert.match(html2, /還沒有人評論/);
  const del2 = await adminJson(`/api/party-admin/script-comments/${cid}`, { method: "DELETE" });
  assert.equal(del2.status, 404);
});

test("資料回報：push 站主＋管理清單；匿名可送；站主自送不 push", async () => {
  const sc = await makeScript();

  const r = await postJson(`/s/${sc.id}/reports`, { lineUserId: AMIN, displayName: "阿明", text: "人數寫錯了，是 7 人本" });
  assert.equal(r.status, 200);
  const pushes = pushCalls.filter((c) => c.to === OWNER);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].messages[0].text, /龍宴/);
  assert.match(pushes[0].messages[0].text, /人數寫錯了/);

  // 管理清單看得到（附劇本名）
  const list = await adminJson("/api/party-admin/script-reports");
  assert.equal(list.body.reports.length, 1);
  assert.equal(list.body.reports[0].scriptName, "龍宴");
  assert.equal(list.body.reports[0].text, "人數寫錯了，是 7 人本");

  // 匿名（無 uid）也可送
  pushCalls.length = 0;
  const anon = await postJson(`/s/${sc.id}/reports`, { text: "店家地址變了" });
  assert.equal(anon.status, 200);
  assert.equal(pushCalls.filter((c) => c.to === OWNER).length, 1);

  // 站主自己回報 → 存檔但不 push
  pushCalls.length = 0;
  const self = await postJson(`/s/${sc.id}/reports`, { lineUserId: OWNER, displayName: "不說", text: "自己修一下" });
  assert.equal(self.status, 200);
  assert.equal(pushCalls.filter((c) => c.to === OWNER).length, 0);

  // 驗證：空內容 → 400；不存在劇本 → 404
  assert.equal((await postJson(`/s/${sc.id}/reports`, { text: "" })).status, 400);
  assert.equal((await postJson(`/s/nope/reports`, { text: "嗨" })).status, 404);
});

test("/s 頁面結構 v21：返回列/規格/簡介/CTA 站主限定/三分頁/相關推薦/無角色區", async () => {
  const sc = await makeScript();
  const other = await makeScript({ name: "血腥愛情故事", genres: "陣營・情感", intro: "另一本。" });
  await makeScript({ name: "不相干推理本", genres: "推理", intro: "湊數。" });

  const html = await (await realFetch(`${base}/s/${sc.id}`)).text();
  // 返回列＋分享鈕
  assert.match(html, /‹ 返回/);
  assert.match(html, /id="shareBtn"/);
  // 規格格式（範本）：8 人本 5 男 3 女 約 5 小時
  assert.match(html, /8 人本 5 男 3 女 約 5 小時/);
  // 簡介段標題照範本叫「簡介」（v20 的「故事簡介」改版）
  assert.match(html, /<h2>簡介<\/h2>/);
  assert.doesNotMatch(html, /故事簡介/);
  // 互動列＋評論引導列
  assert.match(html, /id="mkWant"/);
  assert.match(html, /id="mkPlayed"/);
  assert.match(html, /還沒有人評論/);
  assert.match(html, /寫第一則/);
  // CTA：匿名看不到（hidden），且文字在頁上是給站主的
  assert.match(html, /id="ctaHost" hidden/);
  // 三分頁＋計數（揪團 0、哪裡玩 1＝studio 退路列）
  assert.match(html, /data-tab="ev"/);
  assert.match(html, /哪裡玩<span class="n">1</);
  // 相關推薦：有其他陣營本、排除自己
  assert.match(html, /喜歡這本，也可以看/);
  const relSeg = html.slice(html.indexOf("喜歡這本，也可以看"));
  assert.match(relSeg, new RegExp(`/s/${other.id}`));
  assert.doesNotMatch(relSeg, new RegExp(`/s/${sc.id}"`));
  // 無角色資料 → 不出現角色區（不編造）
  assert.doesNotMatch(html, /<h2>角色<\/h2>/);
  // 資料回報鈕
  assert.match(html, /資料有錯，回報/);

  // 站主 session 視角：CTA 直接可見（無 hidden）
  const ownerHtml = await (await realFetch(`${base}/s/${sc.id}`, { headers: { cookie } })).text();
  assert.match(ownerHtml, /id="ctaHost"\s+style="margin/);
  assert.doesNotMatch(ownerHtml, /id="ctaHost" hidden/);
  assert.match(ownerHtml, /用這本開團/);
});

test("密室 /s：規格 N 人制、主題介紹、標記與評論可用、kind 不混", async () => {
  const esc = await makeScript({
    name: "同名測試", players: 4, genres: "恐怖", kind: "escape",
    studio: "測試密室館", durationText: "約 60 分鐘", male: 0, female: 0, intro: "密室主題介紹文字。",
  });
  const html = await (await realFetch(`${base}/s/${esc.id}`)).text();
  assert.match(html, /<title>《同名測試》4 人密室逃脫｜簡介、時長、哪裡玩｜不說揪團<\/title>/);
  assert.match(html, /<h2>主題介紹<\/h2>/);
  // 規格用「4 人」不用「4 人本」
  const specSeg = html.slice(html.indexOf('<p class="spec">'), html.indexOf("</p>", html.indexOf('<p class="spec">')));
  assert.ok(specSeg.includes("4 人"), specSeg);
  assert.equal(specSeg.includes("4 人本"), false, specSeg);

  // 標記/評論在密室頁同樣可用（走 script id，與劇本列各自獨立）
  const mk = await postJson(`/s/${esc.id}/marks`, { lineUserId: AMIN, displayName: "阿明", mark: "played" });
  assert.equal(mk.status, 200);
  assert.equal(mk.body.state.played, 1);
  const cm = await postJson(`/s/${esc.id}/comments`, { lineUserId: AMIN, displayName: "阿明", text: "密室很好玩" });
  assert.equal(cm.status, 200);
  const html2 = await (await realFetch(`${base}/s/${esc.id}`)).text();
  assert.match(html2, /密室很好玩/);
});
