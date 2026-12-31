// 揪團 SEO 落地頁（2026-12-31，站主裁決比照 que1go）的測試：
//   node --test test/party18.test.mjs
// 覆蓋：
//  1. GET /groups/:city → 200＋canonical/og:url/JSON-LD ItemList＋團卡連結。
//  2. GET /groups/<無資料城市> → 仍 200（空狀態），不 404。
//  3. GET /scripts/:genre → 200＋canonical＋/s 連結＋ItemList。
//  4. GET /stores/:city → 劇本殺店家／密室工作室分段列＋canonical。
//  5. GET /sitemap-party.xml → 合法 XML、公開網域前綴、落地頁/劇本/密室
//     /店家/單團全收錄。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路；資料用
// service 的 create* 自建，不依賴種子（__resetPartyMemory 後目錄為空）。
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
const bundleDir = path.join(artifactDir, `.party18-test-dist-${process.pid}`);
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

const FUTURE = Date.now() + 7 * 24 * 3600 * 1000;
const ORIGIN = "https://donttalk.pages.dev";
let world;

async function seedWorld() {
  await partyService.createVenue({
    name: "SEO測試劇本館",
    city: "台北",
    kind: "larp",
    district: "中山區",
    address: "台北市中山區測試路1號",
    source: "",
    orgType: "store",
  });
  await partyService.createVenue({
    name: "SEO測試密室工作室",
    city: "台北",
    kind: "escape",
    district: "大安區",
    address: "台北市大安區測試路2號",
    source: "",
    orgType: "store",
  });
  const larpScript = await partyService.createScript({
    name: "SEO測試推理本",
    players: 6,
    genres: "推理",
    kind: "larp",
    city: "台北",
    studio: "SEO測試劇本館",
    source: "",
    coverUrl: "",
    coverFile: "",
    durationText: "",
    male: 3,
    female: 3,
    intro: "",
  });
  const escapeScript = await partyService.createScript({
    name: "SEO測試密室",
    players: 4,
    genres: "",
    kind: "escape",
    city: "台北",
    studio: "SEO測試密室工作室",
    source: "",
    coverUrl: "",
    coverFile: "",
    durationText: "",
    male: 0,
    female: 0,
    intro: "",
  });
  await partyService.createEvent({
    type: "larp",
    title: "SEO測試推理本",
    startsAt: FUTURE,
    city: "台北",
    venue: "SEO測試劇本館",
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
  const open = await partyService.listPublicEvents({});
  return { larpScript, escapeScript, eventCode: open[0]?.code ?? "" };
}

beforeEach(async () => {
  partyService.__resetPartyMemory();
  world = await seedWorld();
});

async function getText(p) {
  const r = await realFetch(`${base}${p}`);
  return { status: r.status, type: r.headers.get("content-type") ?? "", body: await r.text() };
}

test("1. /groups/:city 有 canonical/og:url/JSON-LD 與團卡", async () => {
  const { status, body } = await getText(`/groups/${encodeURIComponent("台北")}`);
  assert.equal(status, 200);
  assert.ok(body.includes(`<link rel="canonical" href="${ORIGIN}/groups/${encodeURIComponent("台北")}">`));
  assert.ok(body.includes(`<meta property="og:url" content="${ORIGIN}/groups/${encodeURIComponent("台北")}">`));
  assert.ok(body.includes('<meta property="og:site_name" content="不說揪團">'));
  assert.ok(body.includes('"@type":"ItemList"'));
  assert.ok(body.includes("台北劇本殺揪團"));
  assert.ok(world.eventCode);
  assert.ok(body.includes(`/g/${world.eventCode}`));
  assert.ok(body.includes("SEO測試推理本"));
});

test("2. /groups/<無資料城市> 仍 200 空狀態", async () => {
  const { status, body } = await getText(`/groups/${encodeURIComponent("月球市")}`);
  assert.equal(status, 200);
  assert.ok(body.includes("目前沒有招募中的團"));
  assert.ok(body.includes(`href="${ORIGIN}/groups/${encodeURIComponent("月球市")}"`) || body.includes(`<link rel="canonical" href="${ORIGIN}/groups/${encodeURIComponent("月球市")}">`));
});

test("3. /scripts/:genre 有 canonical 與 /s 連結、ItemList", async () => {
  const { status, body } = await getText(`/scripts/${encodeURIComponent("推理")}`);
  assert.equal(status, 200);
  assert.ok(body.includes(`<link rel="canonical" href="${ORIGIN}/scripts/${encodeURIComponent("推理")}">`));
  assert.ok(body.includes(`href="/s/${world.larpScript.id}"`));
  assert.ok(body.includes('"@type":"ItemList"'));
  assert.ok(body.includes(`${ORIGIN}/s/${world.larpScript.id}`));
  assert.ok(body.includes("推理劇本殺"));
});

test("4. /stores/:city 劇本殺與密室分段列", async () => {
  const { status, body } = await getText(`/stores/${encodeURIComponent("台北")}`);
  assert.equal(status, 200);
  assert.ok(body.includes(`<link rel="canonical" href="${ORIGIN}/stores/${encodeURIComponent("台北")}">`));
  const iLarp = body.indexOf("<h2>劇本殺店家</h2>");
  const iEscape = body.indexOf("<h2>密室工作室</h2>");
  assert.ok(iLarp >= 0 && iEscape > iLarp, "劇本殺段在前、密室段在後");
  assert.ok(body.includes("SEO測試劇本館"));
  assert.ok(body.includes("SEO測試密室工作室"));
  // 密室店家不該出現在劇本殺段裡
  const larpSeg = body.slice(iLarp, iEscape);
  assert.ok(larpSeg.includes("SEO測試劇本館"));
  assert.ok(!larpSeg.includes("SEO測試密室工作室"));
});

test("5. /sitemap-party.xml 收錄落地頁與內容頁", async () => {
  const { status, type, body } = await getText(`/sitemap-party.xml`);
  assert.equal(status, 200);
  assert.ok(type.includes("application/xml"));
  assert.ok(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(body.trimEnd().endsWith("</urlset>"));
  assert.ok(body.includes(`<loc>${ORIGIN}/party</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/groups/${encodeURIComponent("台北")}</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/scripts/${encodeURIComponent("推理")}</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/scripts/${encodeURIComponent("密室逃脫")}</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/stores/${encodeURIComponent("台北")}</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/s/${world.larpScript.id}</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/s/${world.escapeScript.id}</loc>`));
  assert.ok(body.includes(`<loc>${ORIGIN}/g/${world.eventCode}</loc>`));
});
