// 揪團 v34 緊急修復（2026-12-31）的測試：
//   node --test test/party19.test.mjs
// 背景：正式環境 party 頁全面卡死——pg Pool 零逾時＋讀取 await
// 完整 sync＋syncInFlight 單一 promise，一句等鎖的 SQL 就能讓
// 所有 party 頁永久空白。本檔驗 v34 的三道防線：
//   A. 每句 DB 呼叫有逾時（PARTY_DB_TIMEOUT_MS=250 驗證）：查詢
//      永不回應時，讀取立即回空（不等 sync）、sync 自己在逾時後
//      結算（events 記失敗、其他表照載）。
//   B. 等鎖/逾時觸發自動清鎖：pg_stat_activity 裡的殭屍 backend
//      被 pg_terminate_backend 清掉後，失敗的表重試成功。
//   C. PARTY_DATABASE_URL 專用 db（module.partyDb）優先於共用 db；
//      沒 partyDb 時沿用共用 db（party17 全套即此情境）。
// DB：假 module 注入，不連真 DB；DATABASE_URL 刻意不設。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.PARTY_DB_TIMEOUT_MS = "250";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party19-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents: 'export * as partyService from "./src/lib/services/party.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: ["drizzle-orm", "@workspace/db"],
  logLevel: "silent",
});

const mod = await import(pathToFileURL(bundlePath).href);
const { partyService } = mod;

after(async () => {
  await fs.rm(bundleDir, { recursive: true, force: true });
});

const warnLines = [];
const origWarn = console.warn;
console.warn = (...args) => {
  warnLines.push(args.join(" "));
};
after(() => {
  console.warn = origWarn;
});

// ── 假 DB ────────────────────────────────────────────────────────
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

/** 從 drizzle sql 物件裡撈數字參數（pg_terminate_backend 的 pid 用）。
 * drizzle 把模板參數以裸值直接放進 queryChunks（不一定包成物件）。 */
function extractNumericParams(node, out = []) {
  if (typeof node === "number") {
    out.push(node);
    return out;
  }
  if (node == null || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const c of node) extractNumericParams(c, out);
    return out;
  }
  if (typeof node.value === "number") out.push(node.value);
  for (const v of Object.values(node)) extractNumericParams(v, out);
  return out;
}

function eventRow(id, code, title) {
  const now = Date.now();
  return {
    id,
    code,
    title,
    starts_at: now + 7 * 24 * 3600 * 1000,
    venue: "測試店",
    fee: 500,
    capacity: 8,
    note: "",
    host_name: "主揪",
    status: "open",
    created_at: now,
    type: "larp",
    city: "台北市",
    seats_taken: 0,
    contact_note: "",
    need_male: 0,
    need_female: 0,
    need_any: 0,
    can_crossdress: 0,
    beginner_ok: 0,
    role_note: "",
    cover_url: "",
    subsidy: "",
    group_url: "",
    member_note: "",
    date_text: "",
    time_text: "",
  };
}

function joinRow(id, eventId) {
  return {
    id,
    event_id: eventId,
    line_user_id: "U_TEST_1",
    display_name: "阿明",
    created_at: 1,
    status: "accepted",
    contact: "",
    note: "",
    segment: "",
    picture_url: "",
    is_test: 0,
  };
}

function scriptRow(id, name) {
  return {
    id,
    name,
    players: 6,
    genres: "歡樂",
    created_at: 1,
    kind: "larp",
    city: "台北市",
    studio: "",
    source: "",
    cover_url: "",
    cover_file: "",
    duration_text: "",
    male: 3,
    female: 3,
    intro: "",
  };
}

function venueRow(id, name) {
  return {
    id,
    name,
    city: "台北市",
    kind: "larp",
    district: "",
    address: "",
    source: "",
    created_at: 1,
    org_type: "store",
  };
}

function baseRows() {
  return {
    party_events: [eventRow("ev1", "code0001", "第一團")],
    party_joins: [joinRow("j1", "ev1")],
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

/**
 * 假 DB：hangTables 的 SELECT 永不 resolve（模擬等鎖卡死）；
 * hangOnceTables 只有第一次 SELECT 卡死（模擬清鎖後恢復）；
 * activityRows = 清鎖掃描（pg_stat_activity）回傳的候選名單；
 * terminatedPids 記錄 pg_terminate_backend 真的清掉的 pid。
 */
function makeFakeDb({
  rows = {},
  broken = new Set(),
  failDdl = false,
  hangTables = new Set(),
  hangOnceTables = new Set(),
  activityRows = [],
} = {}) {
  const fake = {
    rows,
    broken,
    failDdl,
    hangTables,
    hangOnceTables,
    activityRows,
    selectCounts: {},
    terminatedPids: [],
    async execute(query) {
      const text = flattenSqlText(query).join(" ").trim();
      if (/pg_stat_activity/i.test(text)) return { rows: fake.activityRows };
      if (/pg_terminate_backend/i.test(text)) {
        for (const pid of extractNumericParams(query)) {
          fake.terminatedPids.push(pid);
        }
        return { rows: [{ pg_terminate_backend: true }] };
      }
      if (/^(CREATE|ALTER)\b/i.test(text)) {
        if (fake.failDdl) throw new Error("fake ddl failure");
        return { rows: [] };
      }
      if (/^INSERT\s+INTO\s+party_escape_themes[\s\S]*\bSELECT\b/i.test(text)) {
        return { rows: [] };
      }
      if (/^DELETE\s+FROM\s+party_scripts\b/i.test(text)) return { rows: [] };
      const from = text.match(/\bFROM\s+(party_\w+)/i);
      if (/^SELECT\b/i.test(text) && from) {
        const table = from[1];
        fake.selectCounts[table] = (fake.selectCounts[table] ?? 0) + 1;
        if (fake.hangTables.has(table)) {
          return new Promise(() => {}); // 永不回應
        }
        if (fake.hangOnceTables.has(table)) {
          fake.hangOnceTables.delete(table);
          return new Promise(() => {}); // 只有這一次卡死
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

async function settleSync(prevAt) {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    const st = partyService.getPartySyncStatus();
    if (st.at > 0 && st.at !== prevAt) return st;
    await new Promise((r) => setTimeout(r, 10));
  }
  return partyService.getPartySyncStatus();
}

test("A. 查詢永不回應：讀取立即回、sync 在逾時後自行結算", async () => {
  const { mod } = makeFakeDb({
    rows: baseRows(),
    hangTables: new Set(["party_events"]),
  });
  partyService.__setPartyDbModuleForTest(mod);
  partyService.__resetPartyMemory();

  const t0 = Date.now();
  const list = await partyService.listPublicEvents();
  const elapsed = Date.now() - t0;
  assert.equal(list.length, 0);
  assert.ok(elapsed < 1000, `讀取不該等 sync，實際花了 ${elapsed}ms`);

  // 背景 sync 應在 statement 逾時（250ms）後自己結算：events 記
  // 失敗、其他表照常載入，不再像舊版永遠 pending。
  const st = await settleSync(0);
  assert.equal(st.ok, false);
  assert.ok(st.failedTables.includes("events"));
  assert.equal(st.counts.joins, 1);
  assert.ok(
    warnLines.some((l) => l.includes("timed out")),
    "逾時錯誤要有 log",
  );
});

test("B. 等鎖殭屍：自動 terminate 後重試載入成功", async () => {
  const { mod, fake } = makeFakeDb({
    rows: baseRows(),
    hangOnceTables: new Set(["party_events"]),
    activityRows: [
      {
        pid: 4242,
        state: "idle in transaction",
        query_head: "UPDATE party_events SET status = 'closed'",
        lock_reason: "idle-in-transaction",
        query_age_s: 700,
        state_age_s: 700,
      },
    ],
  });
  partyService.__setPartyDbModuleForTest(mod);
  partyService.__resetPartyMemory();

  const ok = await partyService.__syncPartyFromDbForTest();
  assert.equal(ok, true);
  assert.ok(
    fake.terminatedPids.includes(4242),
    `殭屍 backend 4242 應被 terminate，實際：${JSON.stringify(fake.terminatedPids)}`,
  );
  const st = partyService.getPartySyncStatus();
  assert.equal(st.ok, true);
  assert.equal(st.counts.events, 1);
  assert.ok(
    warnLines.some(
      (l) => l.includes("lock cleanup terminating backend") && l.includes("4242"),
    ),
    "清鎖動作要有 log 記 pid",
  );
  const list = await partyService.listEvents();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "ev1");
});

test("C. partyDb（PARTY_DATABASE_URL 專用）優先於共用 db", async () => {
  const shared = makeFakeDb({
    rows: {
      ...baseRows(),
      party_events: [eventRow("evShared", "codeshared", "共用團")],
    },
  });
  const dedicated = makeFakeDb({ rows: baseRows() });
  partyService.__setPartyDbModuleForTest({
    db: shared.fake,
    partyDb: dedicated.fake,
  });
  partyService.__resetPartyMemory();

  const ok = await partyService.__syncPartyFromDbForTest();
  assert.equal(ok, true);
  const list = await partyService.listEvents();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "ev1");
  assert.equal(shared.fake.selectCounts.party_events ?? 0, 0);
  assert.equal(dedicated.fake.selectCounts.party_events, 1);
});
