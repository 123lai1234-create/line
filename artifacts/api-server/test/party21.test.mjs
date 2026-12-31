// 揪團 v39 修正（2026-12-31）的測試：
//   node --test test/party21.test.mjs
// 覆蓋：冷啟動假空根治——目錄/詳情頁在資料未就緒時出載入頁，
// 絕不出「尚無店家資料」/0 間/假 404。
//   背景：v34 起讀取改「背景 sync、memory 立即回應」，冷啟動第一
//   次 sync 未完成時 memory 是空的，/stores 渲出 0 間假空（站主
//   錄影實證，稍後同頁變 155 間）。v39 在 handler 前加 gate：
//   有界等待 waitForPartyData（含一次自動重試），等不到出載入頁
//   （自動重載續等、多次失敗轉「載入失敗，點此重試」）。
//   1. 慢 DB（sync 還在跑）→ /stores 出載入頁、不出假空；sync
//      落地後同頁渲出真資料。
//   2. 慢 DB → /g/<code> 不出假 404；落地後正常出團頁。
//   3. DB 全壞（sync settle 但全表失敗）→ /stores、/scripts 出
//      載入頁（失敗路徑），不出假空。
//   4. DB 恢復 → sync 成功後頁面自動回到真資料。
//   5. 純 memory 模式回歸：建立資料後 /stores 正常出頁（不被
//      gate 擋），與既有測試套件行為一致。
// DB：假 module 注入（__setPartyDbModuleForTest），不連真 DB。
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
// gate 等待預算縮短，測試才不會被 9 秒預設值拖慢（route 模組在
// 載入時讀一次，必須在 bundle import 前設好）。
process.env.PARTY_READ_WAIT_MS = "700";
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
const bundleDir = path.join(artifactDir, `.party21-test-dist-${process.pid}`);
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

beforeEach(() => {
  partyService.__resetPartyMemory();
});

async function getHtml(p) {
  const r = await realFetch(base + p);
  return { status: r.status, body: await r.text() };
}

// ── 假 DB（形狀照 party17，另加 selectDelayMs 模擬慢 DB） ──────
function flattenSqlText(node, out = []) {
  if (node == null) return out;
  if (typeof node === "string") {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const c of node) flattenSqlText(c, out);
    return out;
  }
  if (typeof node === "object") {
    if (Array.isArray(node.queryChunks)) {
      for (const c of node.queryChunks) flattenSqlText(c, out);
      return out;
    }
    if (
      Array.isArray(node.value) &&
      node.value.every((v) => typeof v === "string")
    ) {
      out.push(node.value.join(""));
      return out;
    }
  }
  return out;
}

function eventRow(id, code, title) {
  const now = Date.now();
  return {
    id, code, title,
    starts_at: now + 7 * 24 * 3600 * 1000,
    venue: "測試店", fee: 500, capacity: 8, note: "", host_name: "主揪",
    status: "open", created_at: now, type: "larp", city: "台北市",
    seats_taken: 0, contact_note: "", need_male: 0, need_female: 0,
    need_any: 0, can_crossdress: 0, beginner_ok: 0, role_note: "",
    cover_url: "", subsidy: "", group_url: "", member_note: "",
    date_text: "", time_text: "",
  };
}

function scriptRow(id, name) {
  return {
    id, name, players: 6, genres: "歡樂", created_at: 1, kind: "larp",
    city: "台北市", studio: "", source: "", cover_url: "", cover_file: "",
    duration_text: "", male: 3, female: 3, intro: "",
  };
}

function venueRow(id, name) {
  return {
    id, name, city: "台北市", kind: "larp", district: "", address: "",
    source: "", created_at: 1, org_type: "store",
  };
}

function baseRows() {
  return {
    party_events: [eventRow("ev1", "code0001", "第一團")],
    party_joins: [],
    party_scripts: [scriptRow("s1", "測試劇本")],
    party_escape_themes: [],
    party_venues: [venueRow("v1", "測試場地")],
    party_questions: [],
    party_script_marks: [],
    party_script_comments: [],
    party_script_reports: [],
    party_event_comments: [],
  };
}

function makeFakeDb({ rows = {}, broken = new Set(), selectDelayMs = 0 } = {}) {
  const fake = {
    rows,
    broken,
    async execute(query) {
      const text = flattenSqlText(query).join(" ").trim();
      if (/^(CREATE|ALTER)\b/i.test(text)) return { rows: [] };
      if (/^INSERT\s+INTO\s+party_escape_themes[\s\S]*\bSELECT\b/i.test(text)) {
        return { rows: [] };
      }
      if (/^DELETE\s+FROM\s+party_scripts\b/i.test(text)) return { rows: [] };
      const from = text.match(/\bFROM\s+(party_\w+)/i);
      if (/^SELECT\b/i.test(text) && from) {
        const table = from[1];
        if (selectDelayMs > 0) {
          await new Promise((r) => setTimeout(r, selectDelayMs));
        }
        if (fake.broken.has(table)) {
          throw new Error(`fake select failure on ${table}`);
        }
        return { rows: fake.rows[table] ?? [] };
      }
      return { rows: [] };
    },
    async transaction(cb) {
      return cb(fake);
    },
  };
  return { mod: { db: fake }, fake };
}

const ALL_TABLES = new Set([
  "party_events", "party_joins", "party_scripts", "party_escape_themes",
  "party_venues", "party_questions", "party_script_marks",
  "party_script_comments", "party_script_reports", "party_event_comments",
]);

test("1. 慢 DB 冷啟動：/stores 先出載入頁（不假空），sync 落地後出真資料", async () => {
  const { mod: fakeMod } = makeFakeDb({ rows: baseRows(), selectDelayMs: 600 });
  partyService.__setPartyDbModuleForTest(fakeMod);
  partyService.__resetPartyMemory();

  const first = await getHtml("/stores");
  assert.equal(first.status, 200);
  assert.ok(first.body.includes("資料載入中"), "未就緒要出載入頁");
  assert.ok(first.body.includes("partyLoadRetry"), "載入頁要帶自動重載機制");
  assert.ok(!first.body.includes("尚無店家資料"), "絕不出假空狀態");
  assert.ok(!first.body.includes("全台店家"), "未就緒不出目錄頁本體");

  // 等 gate 觸發的那份 sync 完整落地（in-flight 去重，會接上同一份）。
  await partyService.__syncPartyFromDbForTest();

  const second = await getHtml("/stores");
  assert.equal(second.status, 200);
  assert.ok(second.body.includes("全台店家"));
  assert.ok(second.body.includes("測試場地"));
  assert.ok(!second.body.includes("尚無店家資料"));
});

test("2. 慢 DB 冷啟動：/g/<code> 不出假 404，落地後正常出團頁", async () => {
  const { mod: fakeMod } = makeFakeDb({ rows: baseRows(), selectDelayMs: 600 });
  partyService.__setPartyDbModuleForTest(fakeMod);
  partyService.__resetPartyMemory();

  const first = await getHtml("/g/code0001");
  assert.equal(first.status, 200, "未就緒不該回 404");
  assert.ok(first.body.includes("資料載入中"));
  assert.ok(!first.body.includes("找不到這團"), "絕不出假 404");

  await partyService.__syncPartyFromDbForTest();

  const second = await getHtml("/g/code0001");
  assert.equal(second.status, 200);
  assert.ok(second.body.includes("第一團"));
});

test("3. DB 全壞：/stores 與 /scripts 出載入/失敗頁，不出假空", async () => {
  const { mod: fakeMod } = makeFakeDb({ rows: baseRows(), broken: ALL_TABLES });
  partyService.__setPartyDbModuleForTest(fakeMod);
  partyService.__resetPartyMemory();

  const stores = await getHtml("/stores");
  assert.equal(stores.status, 200);
  assert.ok(stores.body.includes("資料載入中"));
  assert.ok(stores.body.includes("載入失敗"), "載入頁要含失敗狀態與重試鈕");
  assert.ok(!stores.body.includes("尚無店家資料"));

  const scripts = await getHtml("/scripts");
  assert.equal(scripts.status, 200);
  assert.ok(scripts.body.includes("資料載入中"), "劇本目錄同樣要被 gate 擋下");
});

test("4. DB 恢復後：sync 成功，/stores 回到真資料", async () => {
  const bad = makeFakeDb({ rows: baseRows(), broken: ALL_TABLES });
  partyService.__setPartyDbModuleForTest(bad.mod);
  partyService.__resetPartyMemory();
  const down = await getHtml("/stores");
  assert.ok(down.body.includes("資料載入中"));

  const good = makeFakeDb({ rows: baseRows() });
  partyService.__setPartyDbModuleForTest(good.mod);
  const ok = await partyService.__syncPartyFromDbForTest();
  assert.equal(ok, true);

  const up = await getHtml("/stores");
  assert.equal(up.status, 200);
  assert.ok(up.body.includes("測試場地"));
  assert.ok(!up.body.includes("尚無店家資料"));
});

test("5. 純 memory 模式回歸：建資料後 /stores 正常出頁", async () => {
  partyService.__setPartyDbModuleForTest(null);
  partyService.__resetPartyMemory();
  await partyService.createVenue({
    name: "記憶體模式測試店",
    city: "台北",
    kind: "larp",
    district: "",
    address: "",
    source: "",
    orgType: "store",
  });
  const r = await getHtml("/stores");
  assert.equal(r.status, 200);
  assert.ok(r.body.includes("記憶體模式測試店"));
  assert.ok(!r.body.includes("資料載入中"), "memory 模式不該被 gate 擋下");
});
