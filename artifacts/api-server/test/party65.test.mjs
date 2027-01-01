// 揪團 v65（2027-01-01）的測試：
//   node --test test/party65.test.mjs
// 覆蓋：/g 分享 sheet 補齊照 que1go 五加一動作——LINE群組、
// LINE社群（新鈕，走 line.me 官方分享）、其他地方（改走
// navigator.share 系統分享、不支援才複製）、複製文字、
// 存圖片、存影片。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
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
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
process.env.PARTY_LIFF_ID = "2000000000-testliff";
delete process.env.DATABASE_URL;
delete process.env.PUBLIC_BASE_URL;
delete process.env.RENDER_EXTERNAL_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party65-test-dist-${process.pid}`);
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

test("v65：/g 分享 sheet 補社群與系統分享", async () => {
  const created = await realFetch(`${base}/api/party-admin/events`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "escape", title: "第九夜", startsAt: Date.now() + 7 * 24 * 3600 * 1000,
      city: "桃園", venue: "A5 Studio", fee: 650, seatsTotal: 6, seatsTaken: 3,
      needAny: 3, hostName: "不說",
    }),
  });
  assert.equal(created.status, 201);
  const ev = (await created.json()).event;
  const g = await realFetch(`${base}/g/${ev.code}`, { headers: { "user-agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Line/13.5.0" } });
  assert.equal(g.status, 200);
  const html = await g.text();
  assert.ok(html.includes('id="shComm"'), "分享 sheet 應有 LINE社群鈕");
  assert.ok(html.includes("LINE社群"), "應有 LINE社群 文字");
  assert.ok(html.includes("navigator.share"), "其他地方應走系統分享");
  for (const id of ["shLine", "shOther", "shCopy", "shImg", "shVid"]) {
    assert.ok(html.includes(`id="${id}"`), `分享 sheet 應保留 ${id}`);
  }
});