// 揪團 v46 修正（2026-12-31）的測試：
//   node --test test/party28.test.mjs
// 覆蓋：站主晚間要求把「玩過篩選」加回管理頁。v38 把玩過的本
// 一律 server 端排除＋移除切換，他在管理頁找不到玩過的本。
// v46：管理頁加「玩過篩選」下拉（未玩過=預設／只看玩過／全部），
// API ?played=only|all 才回玩過的本；公開目錄不傳參數＝維持排除。
// 選到的玩過本要帶徽章（逃脫吧玩過／劇點玩過，產生端加回）。
// DB：刻意不設 DATABASE_URL，走 in-memory 退路（種子照常植入）。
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
const bundleDir = path.join(artifactDir, `.party28-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "cookie-parser", "drizzle-orm", "@workspace/db", "@resvg/resvg-js", "pino", "pino-http", "thread-stream"],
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
  // 種子植入是 async 背景進行（ensureSyncedForRead 不等它），先暖機
  // 到目錄非空再開始測，免得第一發查詢撞上還沒植完的空目錄。
  for (let i = 0; i < 20; i++) {
    const r = await realFetch(`${base}/api/party-admin/scripts?kind=larp`, { headers: { cookie } });
    const b = await r.json();
    if ((b.scripts?.length ?? 0) > 0) break;
    await new Promise((res2) => setTimeout(res2, 300));
  }
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundleDir, { recursive: true, force: true });
});

async function catalog(qs) {
  const res = await realFetch(`${base}/api/party-admin/scripts${qs}`, { headers: { cookie } });
  assert.equal(res.status, 200);
  return res.json();
}
const isPlayed = (s) => Boolean(s.played || s.spotPlayed);

test("v46：預設（不帶 played）維持排除玩過", async () => {
  const body = await catalog("?kind=larp");
  assert.ok(body.scripts.length > 400, `預設應有大量未玩過劇本，實際 ${body.scripts.length}`);
  assert.equal(body.scripts.filter(isPlayed).length, 0, "預設結果不應含玩過的本");
  assert.ok((body.summary?.playedHidden ?? 0) > 50, "playedHidden 應有計數");
});

test("v46：?played=only 只回玩過的本", async () => {
  const body = await catalog("?kind=larp&played=only");
  assert.ok(body.scripts.length > 50, `只看玩過應有相當數量，實際 ${body.scripts.length}`);
  assert.ok(body.scripts.every(isPlayed), "only 模式每本都應是玩過的");
});

test("v46：?played=all 總數 = 預設 + 只看玩過", async () => {
  const def = await catalog("?kind=larp");
  const only = await catalog("?kind=larp&played=only");
  const all = await catalog("?kind=larp&played=all");
  assert.equal(all.scripts.length, def.scripts.length + only.scripts.length);
});

test("v47：管理頁 sharebar 的 LINE 群組鈕是 LINE 綠 #06C755", async () => {
  const res = await realFetch(`${base}/party-admin`);
  const html = await res.text();
  assert.ok(html.includes('id="shareMultiLine"'), "sharebar 應有 LINE 群組鈕");
  assert.ok(
    /#shareMultiLine\s*\{\s*background:\s*#06C755/i.test(html),
    "LINE 群組鈕應有 #06C755 綠底規則（站主定版）",
  );
});

test("v46：管理頁有玩過篩選下拉與徽章產生端", async () => {
  const res = await realFetch(`${base}/party-admin`);
  const html = await res.text();
  assert.ok(html.includes('id="playedSel"'), "管理頁應有 playedSel 下拉");
  assert.ok(html.includes("只看玩過"), "下拉應有只看玩過選項");
  assert.ok(html.includes('tile-played'), "頁面應含徽章樣式/產生端");
  assert.ok(html.includes('pb.textContent = "逃脫吧玩過"'), "應有逃脫吧玩過徽章產生端");
  assert.ok(html.includes('sb2.textContent = "劇點玩過"'), "應有劇點玩過徽章產生端");
  assert.ok(html.includes("&played="), "catalogQuery 應帶 played 參數");
});
