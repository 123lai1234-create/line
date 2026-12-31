// 執行橋 v45（2026-12-31）的測試：
//   node --test test/bridge-db.test.mjs
// 覆蓋：橋的任務佇列 DB handle 選擇（resolveBridgeDb）。
// 背景：共用 DATABASE_URL 的舊 Neon 額度死透後，橋的 DB 操作全
// 失敗、靜默退回 in-memory，服務一重啟（部署）佇列整批消失——
// 站主 20:04 交辦的任務在 20:11 問「進度」已查無此單。修法：
// 有 partyDb（PARTY_DATABASE_URL 專用 pool、活著的獨立 Neon）
// 就優先用它存任務表，否則沿用共用 db（向後相容）。
// 本檔只驗純函數的選擇邏輯；DB 實連與 in-memory 退路行為由
// agent-bridge.test.mjs 覆蓋。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundlePath = path.join(artifactDir, `.bridge-db-test-${process.pid}.mjs`);
await build({
  stdin: {
    contents: 'export { resolveBridgeDb } from "./src/lib/services/agent-bridge.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["express", "drizzle-orm", "@workspace/db", "pino", "pino-http", "thread-stream"],
  logLevel: "silent",
});
const { resolveBridgeDb } = await import(pathToFileURL(bundlePath).href);
await fs.rm(bundlePath, { force: true });

test("resolveBridgeDb：有 partyDb 優先用 partyDb", () => {
  const db = { tag: "main" };
  const partyDb = { tag: "party" };
  assert.equal(resolveBridgeDb({ db, partyDb }), partyDb);
});

test("resolveBridgeDb：partyDb 為 null/未定義時用共用 db", () => {
  const db = { tag: "main" };
  assert.equal(resolveBridgeDb({ db, partyDb: null }), db);
  assert.equal(resolveBridgeDb({ db }), db);
});
