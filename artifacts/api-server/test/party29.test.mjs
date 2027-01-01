// 揪團 v48（2026-12-31）的測試：
//   node --test test/party29.test.mjs
// 覆蓋：密室主題補上逃脫吧「類型分類」（密室逃脫／實境解謎／
// 角色扮演／沉浸劇場／活動）。站主指出逃脫吧的類型就是這四類，
// 但本站目錄的密室主題 genres 全空，「類型」篩選只剩全部類型。
// 資料來源 escape.bar 主題頁 kind 欄位（party-escape-types-data.ts），
// listScripts 掛 escapeType 並併入 genres，篩選即吃得到。
// 樣本（抓取實證）：INSANE=沉浸劇場（theater）、總督諜影=角色扮演
// （scenario）、眷村小孩的試膽大會=實境解謎（site_specific）。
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
const bundleDir = path.join(artifactDir, `.party29-test-dist-${process.pid}`);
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
let escapeAll = [];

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
  // 種子 async 植入，先暖機到密室目錄非空
  for (let i = 0; i < 20; i++) {
    const r = await realFetch(`${base}/api/party-admin/scripts?kind=escape&played=all`, { headers: { cookie } });
    const b = await r.json();
    if ((b.scripts?.length ?? 0) > 0) {
      escapeAll = b.scripts;
      break;
    }
    await new Promise((res2) => setTimeout(res2, 300));
  }
  assert.ok(escapeAll.length > 100, `密室目錄應有數百筆，實際 ${escapeAll.length}`);
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await fs.rm(bundleDir, { recursive: true, force: true });
});

const byName = (name) => escapeAll.find((s) => s.name === name);

test("v48：已知樣本的類型正確掛上（theater/scenario/site_specific）", () => {
  // v52 定名沉浸式劇場；v54 改照逃脫吧分類：實境解謎獨立成類。
  assert.equal(byName("INSANE")?.escapeType, "沉浸式劇場");
  assert.equal(byName("總督諜影")?.escapeType, "角色扮演");
  assert.equal(byName("眷村小孩的試膽大會")?.escapeType, "實境解謎");
});

test("v48：類型有併入 genres（類型篩選吃得到）", () => {
  for (const name of ["INSANE", "總督諜影", "眷村小孩的試膽大會"]) {
    const s = byName(name);
    assert.ok(s, `${name} 應在目錄`);
    const tokens = (s.genres || "").split(/[・、,\/／\s]+/).filter(Boolean);
    assert.ok(tokens.includes(s.escapeType), `${name} 的 genres 應含 ${s.escapeType}，實際 ${s.genres}`);
  }
});

test("v48：有類型的密室主題佔多數，且類型值只出自逃脫吧分類（v54）", () => {
  const typed = escapeAll.filter((s) => s.escapeType);
  assert.ok(typed.length > 150, `有類型的應超過 150 筆，實際 ${typed.length}`);
  const allowed = new Set(["密室逃脫", "實境解謎", "角色扮演", "沉浸式劇場", "活動"]);
  assert.ok(typed.every((s) => allowed.has(s.escapeType)), "類型值應只出自逃脫吧分類");
  const kinds = new Set(typed.map((s) => s.escapeType));
  assert.ok(kinds.has("沉浸式劇場") && kinds.has("角色扮演"), "沉浸式劇場/角色扮演應存在（meta 備援只有兩類，不夠）");
  assert.ok(kinds.has("實境解謎") && !kinds.has("實境遊戲"), "實境解謎應獨立成類、實境遊戲不再出現");
});
