// 揪團 v32 修正（2026-12-31）的測試：
//   node --test test/party17.test.mjs
// 覆蓋：syncFromDb 結構性重構——逐表隔離＋自癒。
//   背景：v30 部署重啟後正式環境舊團全消失、新團正常。舊 sync 是
//   all-or-nothing（十來個 SELECT 串一個 try，任一 throw 整批不
//   載入，log 只有一句話看不出哪張表壞）。本檔用假 DB module 注入
//   （__setPartyDbModuleForTest）驗：
//   1. 邊角表（eventComments/scriptReports）壞掉 → events/joins 照常載入。
//   2. events 表壞掉 → 舊 memory 不被清空、讀取路徑照常回舊資料。
//   3. joins 表壞掉 → events 照常換新、sync 判定仍 ok。
//   4. ensureTables（DDL）壞掉 → sync 照常載入 events（v33 脫鉤：
//      建表失敗不擋讀取；failedTables 記 ensureTables、逐句失敗有 log）。
//   5. 讀取路徑自癒：events 為空時 listPublicEvents 觸發 sync 載入；
//      失敗後 60 秒節流，不會每個請求都打 DB。
// DB：假 module 注入，不連真 DB；DATABASE_URL 刻意不設。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
delete process.env.DATABASE_URL;

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party17-test-dist-${process.pid}`);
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

// partyLog 走 console.warn(JSON)——收起來驗逐表錯誤有被記下。
const warnLines = [];
const origWarn = console.warn;
console.warn = (...args) => {
  warnLines.push(args.join(" "));
};
after(() => {
  console.warn = origWarn;
});

// ── 假 DB ────────────────────────────────────────────────────────
// drizzle 的 sql 物件是 queryChunks 樹；攤平成文字只為了認表名，
// 參數值不影響表名判定。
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
    id,
    code,
    title,
    starts_at: now + 7 * 24 * 3600 * 1000, // 未來時間，公開列表才列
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

/**
 * 假 DB module：rows = { party_xxx: [...] } 為 SELECT 回傳；
 * broken = Set<party_xxx> 指定哪些表的 SELECT 要 throw；
 * failDdl = true 時 CREATE/ALTER throw。selectCounts 記每表 SELECT 次數。
 */
function makeFakeDb({ rows = {}, broken = new Set(), failDdl = false } = {}) {
  const fake = {
    rows,
    broken,
    failDdl,
    selectCounts: {},
    async execute(query) {
      const text = flattenSqlText(query).join(" ").trim();
      if (/^(CREATE|ALTER)\b/i.test(text)) {
        if (fake.failDdl) throw new Error("fake ddl failure");
        return { rows: [] };
      }
      // ensureTables 的密室搬移（INSERT ... SELECT）與清表：no-op。
      if (/^INSERT\s+INTO\s+party_escape_themes[\s\S]*\bSELECT\b/i.test(text)) {
        return { rows: [] };
      }
      if (/^DELETE\s+FROM\s+party_scripts\b/i.test(text)) return { rows: [] };
      const from = text.match(/\bFROM\s+(party_\w+)/i);
      if (/^SELECT\b/i.test(text) && from) {
        const table = from[1];
        fake.selectCounts[table] = (fake.selectCounts[table] ?? 0) + 1;
        if (fake.broken.has(table)) {
          throw new Error(`fake select failure on ${table}`);
        }
        return { rows: fake.rows[table] ?? [] };
      }
      // 其餘 INSERT/UPDATE/DELETE（種子植入、寫入路徑）：一律成功。
      return { rows: [] };
    },
    // v34：ensureTables 改走交易（SET LOCAL＋SAVEPOINT）；假 DB
    // 不模擬交易語意，callback 直接拿 fake 本人當 tx（execute 同一支）。
    async transaction(cb) {
      return cb(fake);
    },
  };
  return { mod: { db: fake }, fake };
}

// v34：讀取路徑改為「背景觸發 sync、永不 await」，讀到的第一拍
// 可能是舊 memory；要驗 sync 落地結果的斷言先用這個等 syncStatus.at
// 推進，或直接呼叫 __syncPartyFromDbForTest 等完整 sync。
async function settleSync(prevAt) {
  const start = Date.now();
  while (Date.now() - start < 3000) {
    const st = partyService.getPartySyncStatus();
    if (st.at > 0 && st.at !== prevAt) return st;
    await new Promise((r) => setTimeout(r, 10));
  }
  return partyService.getPartySyncStatus();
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

test("1. 邊角表壞掉不拖垮 events/joins", async () => {
  const { mod } = makeFakeDb({
    rows: baseRows(),
    broken: new Set(["party_event_comments", "party_script_reports"]),
  });
  partyService.__setPartyDbModuleForTest(mod);
  partyService.__resetPartyMemory();

  // v34：第一拍讀取只觸發背景 sync、立即回空；sync 落地後才有資料。
  const firstRead = await partyService.listEvents();
  assert.equal(firstRead.length, 0);
  await settleSync(0);

  const list = await partyService.listEvents();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "ev1");
  assert.equal(list[0].joins.length, 1);
  assert.equal(list[0].headcount, 1);

  const st = partyService.getPartySyncStatus();
  assert.equal(st.ok, true);
  assert.ok(st.failedTables.includes("eventComments"));
  assert.ok(st.failedTables.includes("scriptReports"));
  assert.equal(st.counts.events, 1);
  assert.equal(st.counts.joins, 1);
  assert.ok(st.lastSuccessAt > 0);
  assert.ok(
    warnLines.some(
      (l) => l.includes("db sync table failed") && l.includes("eventComments"),
    ),
    "逐表失敗要有 log 記下表名",
  );
});

test("2. events 表壞掉時舊 memory 不被清空", async () => {
  const { mod, fake } = makeFakeDb({ rows: baseRows() });
  partyService.__setPartyDbModuleForTest(mod);
  partyService.__resetPartyMemory();

  await partyService.listEvents();
  await settleSync(0);
  const first = await partyService.listEvents();
  assert.equal(first.length, 1);
  assert.equal(first[0].id, "ev1");

  // DB 內容換成另一團、同時 events 查詢開始 throw：memory 必須
  // 保留舊的 ev1，不能被清空、也不能換成新資料。
  fake.rows.party_events = [eventRow("ev2", "code0002", "第二團")];
  fake.broken.add("party_events");

  const syncOk = await partyService.__syncPartyFromDbForTest();
  assert.equal(syncOk, false);

  const second = await partyService.listEvents();
  assert.equal(second.length, 1);
  assert.equal(second[0].id, "ev1");

  const byCode = await partyService.getEventByCode("code0001");
  assert.ok(byCode);
  assert.equal(byCode.id, "ev1");

  const st = partyService.getPartySyncStatus();
  assert.equal(st.ok, false);
  assert.ok(st.failedTables.includes("events"));
});

test("3. joins 表壞掉時 events 照常換新", async () => {
  const { mod, fake } = makeFakeDb({ rows: baseRows() });
  partyService.__setPartyDbModuleForTest(mod);
  partyService.__resetPartyMemory();

  await partyService.listEvents();
  await settleSync(0);
  const first = await partyService.listEvents();
  assert.equal(first[0].id, "ev1");

  fake.rows.party_events = [eventRow("ev2", "code0002", "第二團")];
  fake.broken.add("party_joins");

  const syncOk = await partyService.__syncPartyFromDbForTest();
  assert.equal(syncOk, true);

  const second = await partyService.listEvents();
  assert.equal(second.length, 1);
  assert.equal(second[0].id, "ev2");
  assert.equal(second[0].joins.length, 0);

  const st = partyService.getPartySyncStatus();
  assert.equal(st.ok, true);
  assert.ok(st.failedTables.includes("joins"));
  assert.equal(st.counts.events, 1);
});

test("4. ensureTables 壞掉：sync 照常載入 events（v33 建表/讀取脫鉤）", async () => {
  const { mod, fake } = makeFakeDb({ rows: baseRows() });
  partyService.__setPartyDbModuleForTest(mod);
  partyService.__resetPartyMemory();

  await partyService.listEvents();
  await settleSync(0);
  const first = await partyService.listEvents();
  assert.equal(first.length, 1);

  // 重新注入（重置 ensureTables 旗標）並讓 DDL 全數 throw；同時把
  // DB 裡的活動換成 ev2——若 sync 真的有載入，第二讀會看到 ev2，
  // 不是靠舊 memory 撐著（舊版行為是整批放棄、永遠只剩舊資料）。
  partyService.__setPartyDbModuleForTest(mod);
  fake.failDdl = true;
  fake.rows.party_events = [eventRow("ev2", "code0002", "第二團")];

  const syncOk = await partyService.__syncPartyFromDbForTest();
  assert.equal(syncOk, true);

  const second = await partyService.listEvents();
  assert.equal(second.length, 1);
  assert.equal(second[0].id, "ev2");

  const st = partyService.getPartySyncStatus();
  assert.equal(st.ok, true);
  assert.deepEqual(st.failedTables, ["ensureTables"]);
  assert.equal(st.counts.events, 1);
  assert.ok(
    warnLines.some((l) => l.includes("ensureTables statement failed")),
    "逐句 DDL 失敗要有 log",
  );
  assert.ok(
    warnLines.some((l) => l.includes("db probe ok")),
    "sync 開頭要有 DB 探針 log",
  );
});

test("5. 讀取路徑自癒＋失敗節流", async () => {
  // 自癒：events 為空、DB 正常 → 公開列表觸發背景 sync，落地後
  // 載得到（v34：第一拍立即回空，不再等 sync）。
  const good = makeFakeDb({ rows: baseRows() });
  partyService.__setPartyDbModuleForTest(good.mod);
  partyService.__resetPartyMemory();
  const pub0 = await partyService.listPublicEvents();
  assert.equal(pub0.length, 0);
  await settleSync(0);
  assert.equal(good.fake.selectCounts.party_events, 1);
  const pub = await partyService.listPublicEvents();
  assert.equal(pub.length, 1);
  assert.equal(pub[0].id, "ev1");

  // 節流：events 為空且 DB 壞掉 → 第一次讀觸發 sync 失敗，緊接著的
  // 第二次讀不能再打 DB（60 秒節流），回空陣列即可。
  const bad = makeFakeDb({
    rows: baseRows(),
    broken: new Set(["party_events"]),
  });
  partyService.__setPartyDbModuleForTest(bad.mod);
  partyService.__resetPartyMemory();
  const empty1 = await partyService.listPublicEvents();
  assert.equal(empty1.length, 0);
  await settleSync(0);
  assert.equal(bad.fake.selectCounts.party_events, 1);
  const empty2 = await partyService.listPublicEvents();
  assert.equal(empty2.length, 0);
  assert.equal(bad.fake.selectCounts.party_events, 1);
});
