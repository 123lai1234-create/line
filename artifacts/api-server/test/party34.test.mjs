// 揪團 v53（2027-01-01）的測試：
//   node --test test/party34.test.mjs
// 覆蓋：
//  1. 逃脫吧價格參考對名（escapePriceFor）：級距／單一價／整場價三型
//     與無資料回 undefined。
//  2. 依人數算每人價（priceForPeople）：級距含邊界、對不到回單一價、
//     只有整場價回 null。
//  3. listScripts 把 priceInfo 掛上 escape 主題；/s 頁列出分級表。
//  4. 管理頁開團表單有自動帶費（autoFee／feeHint／feeForPeople）。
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
const bundleDir = path.join(artifactDir, `.party34-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export { escapePriceFor, priceForPeople } from "./src/lib/services/party.ts";\n',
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
let adminHtml = "";
let pricedScript = null;
let pricedCount = 0;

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
  cookie = login.headers.get("set-cookie");

  const page = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(page.status, 200);
  adminHtml = await page.text();

  let data = { scripts: [] };
  for (let i = 0; i < 12; i++) {
    const list = await realFetch(`${base}/api/party-admin/scripts?kind=escape&played=all`, { headers: { cookie } });
    assert.equal(list.status, 200);
    data = await list.json();
    if ((data.scripts ?? []).length > 0) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  assert.ok((data.scripts ?? []).length > 0, "目錄暖機後應有劇本");
  for (const s of data.scripts ?? []) {
    if (s.priceInfo) {
      pricedCount++;
      if (!pricedScript && (s.priceInfo.tiers ?? []).length > 0) pricedScript = s;
    }
  }
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await fs.rm(bundleDir, { recursive: true, force: true });
});

test("escapePriceFor：時光列車是三級距、法老之墓是兩級距", () => {
  const info = mod.escapePriceFor("時光列車", "哇沙謎創意工作室");
  assert.ok(info);
  assert.deepEqual(info.tiers, [
    { min: 4, max: 4, perPerson: 900 },
    { min: 5, max: 6, perPerson: 850 },
    { min: 7, max: 8, perPerson: 800 },
  ]);
  assert.equal(info.flatPerPerson, null);
  const tomb = mod.escapePriceFor("法老之墓", "逃生門工作室");
  assert.ok(tomb);
  assert.deepEqual(tomb.tiers, [
    { min: 2, max: 3, perPerson: 150 },
    { min: 4, max: 4, perPerson: 125 },
  ]);
});

test("escapePriceFor：單一價與整場價、無資料回 undefined", () => {
  const flat = mod.escapePriceFor("眷村小孩的試膽大會", "百分之一相對論");
  assert.ok(flat);
  assert.equal(flat.flatPerPerson, 400);
  assert.deepEqual(flat.tiers, []);
  const sess = mod.escapePriceFor("捉咪藏", "Miss GAME");
  assert.ok(sess);
  assert.equal(sess.perSession.length, 1);
  assert.equal(sess.perSession[0].amount, 699);
  assert.equal(mod.escapePriceFor("不存在的主題", "不存在的工作室"), undefined);
});

test("priceForPeople：級距含邊界、落空回 null、單一價通吃、整場價不帶", () => {
  const train = mod.escapePriceFor("時光列車", "哇沙謎創意工作室");
  assert.equal(mod.priceForPeople(train, 4), 900);
  assert.equal(mod.priceForPeople(train, 5), 850);
  assert.equal(mod.priceForPeople(train, 6), 850);
  assert.equal(mod.priceForPeople(train, 7), 800);
  assert.equal(mod.priceForPeople(train, 8), 800);
  assert.equal(mod.priceForPeople(train, 3), null);
  assert.equal(mod.priceForPeople(train, 9), null);
  assert.equal(mod.priceForPeople(train, 0), null);
  const flat = mod.escapePriceFor("眷村小孩的試膽大會", "百分之一相對論");
  assert.equal(mod.priceForPeople(flat, 2), 400);
  assert.equal(mod.priceForPeople(flat, 12), 400);
  const sess = mod.escapePriceFor("捉咪藏", "Miss GAME");
  assert.equal(mod.priceForPeople(sess, 4), null);
});

test("目錄 escape 主題大量掛上 priceInfo", () => {
  assert.ok(pricedCount > 100, `有 priceInfo 的密室主題應逾 100，實際 ${pricedCount}`);
  assert.ok(pricedScript, "至少一本有級距的主題");
});

test("/s 頁列出價格參考分級表", async () => {
  const res = await realFetch(`${base}/s/${pricedScript.id}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("價格參考"), "/s 頁應有價格參考標題");
  assert.ok(html.includes("每人"), "/s 頁應列每人價");
  assert.ok(html.includes("來源：逃脫吧主題頁"), "/s 頁應標來源");
});

test("管理頁開團表單有自動帶費接線", () => {
  assert.ok(adminHtml.includes('id="feeHint"'), "費用欄下應有 feeHint");
  assert.ok(adminHtml.includes("function autoFee()"), "應有 autoFee");
  assert.ok(adminHtml.includes("function feeForPeople("), "應有 feeForPeople");
  assert.ok(adminHtml.includes("價格參考（逃脫吧）"), "提示應標價格來源");
  assert.ok(adminHtml.includes('$("fCap").addEventListener("input", autoFee)'), "改總名額應觸發自動帶費");
});
