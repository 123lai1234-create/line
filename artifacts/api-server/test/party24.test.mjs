// 揪團 v41 修正（2026-12-31）的測試：
//   node --test test/party24.test.mjs
// 覆蓋：管理頁 /party-admin「場地清單雙定義」CSS 殘留 bug。
// 根因：選場地清單的 .venue-row（block、padding 12px 14px）與場地
// 管理列的 .venue-row（flex、padding 7px 0）共用同名 class，後者
// 在樣式表後段、同 specificity 直接覆蓋前者——開團表單的場地清單
// 列被壓成無左右 padding 的 flex 列（站主在 v18 修完 JS 側雙定義
// 後仍回報「還沒解決」，漏網的就是這條 CSS）。修法：管理列改名
// .venue-mrow（CSS＋renderVenueManageList 同步），選場地清單的
// .venue-row 只留一份定義。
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

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party24-test-dist-${process.pid}`);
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

test("管理頁 .venue-row 只剩一份定義、管理列改用 .venue-mrow", async () => {
  const res = await fetch(`${base}/party-admin`);
  assert.equal(res.status, 200);
  const html = await res.text();
  const pickerDefs = html.match(/\.venue-row \{/g) || [];
  assert.equal(pickerDefs.length, 1, `.venue-row 定義應只有一份，實際 ${pickerDefs.length} 份`);
  assert.ok(html.includes(".venue-row { display: block"), "選場地清單的 block 定義應保留");
  assert.ok(html.includes(".venue-mrow { display: flex"), "場地管理列應有自己的 .venue-mrow flex 定義");
  assert.ok(html.includes('row.className = "venue-mrow"'), "renderVenueManageList 應改用 venue-mrow");
  assert.ok(html.includes('b.className = "venue-row"'), "選場地清單列仍用 venue-row");
});
