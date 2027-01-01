import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";

// ════════════════════════════════════════════════════════════════════════
// LINE 執行橋 — 版主在 LINE 下指令,桌機的本地智能體(nanobot)去做,
// 做完把結果經這裡 push 回版主的 LINE。
// ────────────────────────────────────────────────────────────────────────
// 架構:後端在雲端(Render)、智能體在桌機,桌機不能被雲端直接連入,
// 所以由桌機端 client 主動連出:
//   1. 版主傳「桌機：<指令>」→ router.ts 的 routeMessage 攔截 →
//      enqueueAgentTask() 把任務放進佇列,webhook 立刻回「已交辦」。
//      (語音訊息經 STT 轉成文字後同樣走 routeMessage,講「桌機,…」
//      開頭一樣會進橋,見 parseAgentCommand 的標點容忍。)
//   2. 桌機 client 帶密鑰打 POST /api/agent-bridge/poll(長輪詢),
//      claimAgentTask / waitForAgentTask 領走最舊的 pending 任務。
//   3. client 在桌機呼叫 nanobot 執行,做完打
//      POST /api/agent-bridge/result 回報,route 層把結果
//      pushMessages 給版主本人(lib/line 只准 route 層 import,
//      service 層不碰,比照 voice.ts 的分工)。
//
// 佇列儲存(2026-12-26 改版):任務存進 DB 的 agent_bridge_tasks 表
// (Postgres,重啟不遺失)。DB 機制比照 user-locations.ts /
// garbage-seed.ts:@workspace/db 在 DATABASE_URL 未設定時會於載入期
// throw,所以用動態 import 把爆炸點推遲,建表走 CREATE TABLE IF NOT
// EXISTS 懶建表。DB 不可用(本機/測試沒設 DATABASE_URL、或查詢失敗)
// 時退回程序內 in-memory 佇列(best-effort 備援,語意相同、重啟會
// 遺失)——正式環境有 DB 就全走 DB。
// claim 用單句 UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP
// LOCKED) 原子領取,兩個 client 同時 poll 不會領到同一件。
//
// 安全:
//   - 交辦入口只認版主本人:userId 必須 === env OWNER_LINE_USER_ID
//     (沿用 calendar.ts isCalendarOwner / brain.ts 的同一條判斷;
//     env 沒設定時一律 false,安全預設)。
//   - 桌機 client 端點另以共用密鑰驗證(header x-bridge-key 對
//     env AGENT_BRIDGE_SECRET,timingSafeEqual 在 route 層做,
//     比照 garbage-seed.ts)。env 沒設定 → isAgentBridgeEnabled()
//     為 false,route 一律 503、router 不接交辦。
//
// 需要的環境變數(缺任一 → 功能自動停用,不影響 bot 其他功能):
//   AGENT_BRIDGE_SECRET   桌機 client 與後端共用密鑰
//   BRIDGE_DISPATCH_TOKEN Muse 派工端點專屬密鑰(2026-12-31 新增,
//                         只影響 /api/bridge/dispatch,沒設只有該端點停用)
//   OWNER_LINE_USER_ID    版主本人的 LINE user ID(既有設定)
//   DATABASE_URL          佇列持久化用(既有設定;沒設退回 in-memory)
// 設定方式見 ~/workspace/line-bridge/REPORT.md 的部署清單。
// ════════════════════════════════════════════════════════════════════════

export function isAgentBridgeEnabled(): boolean {
  return Boolean(process.env.AGENT_BRIDGE_SECRET);
}

/**
 * Muse 派工通道(2026-12-31,版主本人明示授權建立):主對話可經
 * routes/agent-bridge.ts 的 POST /api/bridge/dispatch 直接下工單給
 * 桌機智能體,不必再借道版主的 LINE 訊息。啟用條件是專屬密鑰
 * BRIDGE_DISPATCH_TOKEN 有設定(與桌機 client 的 AGENT_BRIDGE_SECRET
 * 分開:兩把鑰匙、兩種身分,任一外洩不互相牽連)。工單本身與版主
 * 本人交辦同構(userId = 版主、走同一佇列與執行路徑),只差
 * source 標記 "muse",且結果照舊 push 回版主 LINE、版主傳「進度」
 * 也查得到。
 */
export function isBridgeDispatchEnabled(): boolean {
  return Boolean(process.env.BRIDGE_DISPATCH_TOKEN?.trim());
}

/** 只有版主本人能交辦;沒設定 OWNER_LINE_USER_ID 時一律 false。 */
export function isAgentBridgeOwner(userId: string | undefined): boolean {
  const owner = process.env.OWNER_LINE_USER_ID;
  return Boolean(owner) && Boolean(userId) && userId === owner;
}

// 交辦指令的開頭:「桌機」+ 分隔符(全形/半形冒號、逗號、頓號、空白
// 都收——語音 STT 轉出來的標點不穩定,要容忍),或「@桌機」開頭。
// 回傳值:不是交辦指令 → null;是交辦但沒寫內容 → "";有內容 → 內容。
const AGENT_COMMAND_RE = /^(?:@桌機|桌機)\s*[：:，,、]?\s*/;

export function parseAgentCommand(text: string): string | null {
  const m = AGENT_COMMAND_RE.exec(text);
  if (!m) return null;
  return text.slice(m[0].length).trim();
}

// 媒體處理交辦:「幫我去浮水印」「處理這支影片」「幫影片加字幕」這類
// ——對象是使用者剛傳進 LINE 的影片/照片,要連檔案一起交辦桌機
// (檔案走 services/media-inbox.ts)。以前這類句子會被 nav 的「去○○」
// 句型誤攔成問路(2026-12-30 版主實測:傳影片+「幫我去浮水印」被回
// 「找不到這個地方」),所以 router 把它排在 nav 之前判斷。
// 回傳:不是媒體處理指令 → null;是 → 原句(即交辦內容)。
const MEDIA_TASK_PATTERNS: RegExp[] = [
  /(去|移除|拿掉|消掉|消除|刪除|清掉).{0,4}(浮水印|水印)/,
  /(浮水印|水印).{0,3}(去掉|移除|拿掉|消除)/,
  /(幫我)?(處理|剪輯|編輯|剪|修|改|轉檔|壓縮|裁切|合併).{0,6}(影片|視頻|短片|照片|相片|圖片|圖|音檔|錄音|檔案)/,
  /(影片|視頻|短片).{0,4}(轉檔|壓縮|裁切|合併|剪輯|編輯)/,
  /(幫我)?(加|加上|上).{0,2}字幕/,
];

export function parseMediaTaskCommand(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  return MEDIA_TASK_PATTERNS.some((re) => re.test(t)) ? t : null;
}

export type AgentTaskSource = "text" | "voice" | "muse";
export type AgentTaskStatus = "pending" | "claimed" | "done" | "failed" | "expired";

export interface AgentTask {
  id: string;
  text: string;
  source: AgentTaskSource;
  userId: string;
  status: AgentTaskStatus;
  createdAt: number;
  claimedAt?: number;
  finishedAt?: number;
  resultOk?: boolean;
  resultText?: string;
  /** 執行中進度(2026-12-28):桌機 client 從 nanobot 輸出數到的工具步驟數。 */
  progressSteps?: number;
  /** 最近一步在做什麼(例:「↳ ls C:/Tools」),查進度時跑馬燈顯示用。 */
  progressNote?: string;
  /** 最後一次進度回報時間(epoch ms)。 */
  progressAt?: number;
}

const MAX_TASK_TEXT = 2_000; // 交辦內容上限(字元),超過截斷
const MAX_RESULT_TEXT = 10_000; // 回報結果保存上限(字元),超過截斷
const TASK_TTL_MS = 2 * 60 * 60_000; // pending 超過 2 小時沒被領走 → 不再發放(expired)
const CLAIM_STALE_MS = 45 * 60_000; // claimed 後「最後活動」(進度回報優先,否則領取時間)超過 45 分鐘 → 視為 client 死了,可被重新領取(記事本考試實測約 21 分鐘,留足餘裕)
const STALL_WARN_MS = 15 * 60_000; // claimed 後 15 分鐘没有任何進度回報 → 看門狗警告版主(2027-01-01:長任務中途停滯逾 50 分鐘無人知道、版主問「為啥不聽話」才發現,點名要修)
const MAX_TASKS = 200; // in-memory 備援佇列的總量上限(DB 模式改用保留期清理,見 FINISHED_RETENTION_MS)
const FINISHED_RETENTION_MS = 7 * 24 * 60 * 60_000; // DB 模式:done/failed 超過 7 天的列在 enqueue 時順手刪掉
const WAITER_RECHECK_MS = 3_000; // 長輪詢等待期間重查佇列的間隔(涵蓋跨 process 入列與重啟後遺留任務)

function bridgeLog(fields: Record<string, unknown>): void {
  // services 層不 import pino logger(esbuild 打包會壞),比照 tdx.ts 用
  // console.warn 打一行 JSON。
  console.warn(JSON.stringify({ scope: "agent-bridge", ...fields }));
}

// ────────────────────────────────────────────────────────────────────
// DB 層(比照 user-locations.ts:動態 import + 懶建表)
// ────────────────────────────────────────────────────────────────────

type DbModule = typeof import("@workspace/db");
type Db = DbModule["db"];

let dbModulePromise: Promise<DbModule | null> | null = null;
function loadDbModule(): Promise<DbModule | null> {
  if (!dbModulePromise) {
    dbModulePromise = import("@workspace/db").catch(() => null);
  }
  return dbModulePromise;
}

let ensurePromise: Promise<void> | null = null;
async function ensureTable(db: Db): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS agent_bridge_tasks (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          text text NOT NULL,
          source text NOT NULL,
          status text NOT NULL DEFAULT 'pending',
          result text,
          result_ok boolean,
          created_at timestamptz NOT NULL DEFAULT now(),
          claimed_at timestamptz,
          completed_at timestamptz
        )`,
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS agent_bridge_tasks_status_created_idx
            ON agent_bridge_tasks (status, created_at)`,
      );
      // 進度欄位(2026-12-28 新增;舊表用 ALTER 補,新表 CREATE 時沒有也靠這三句補齊)。
      await db.execute(sql`ALTER TABLE agent_bridge_tasks ADD COLUMN IF NOT EXISTS progress_steps int`);
      await db.execute(sql`ALTER TABLE agent_bridge_tasks ADD COLUMN IF NOT EXISTS progress_note text`);
      await db.execute(sql`ALTER TABLE agent_bridge_tasks ADD COLUMN IF NOT EXISTS progress_at timestamptz`);
    })().catch((err: unknown) => {
      // 建表失敗不要永久快取,下次再試。
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

interface AgentTaskRow {
  id: string;
  user_id: string;
  text: string;
  source: string;
  status: string;
  result: string | null;
  result_ok: boolean | null;
  created_at: string | Date;
  claimed_at: string | Date | null;
  completed_at: string | Date | null;
  progress_steps: number | null;
  progress_note: string | null;
  progress_at: string | Date | null;
}

function rowsOf(result: unknown): AgentTaskRow[] {
  return (result as { rows?: AgentTaskRow[] }).rows ?? [];
}

function rowToTask(row: AgentTaskRow): AgentTask {
  const task: AgentTask = {
    id: row.id,
    text: row.text,
    source: row.source as AgentTaskSource,
    userId: row.user_id,
    status: row.status as AgentTaskStatus,
    createdAt: new Date(row.created_at).getTime(),
  };
  if (row.claimed_at) task.claimedAt = new Date(row.claimed_at).getTime();
  if (row.completed_at) task.finishedAt = new Date(row.completed_at).getTime();
  if (row.result != null) task.resultText = row.result;
  if (row.result_ok != null) task.resultOk = row.result_ok;
  if (row.progress_steps != null) task.progressSteps = row.progress_steps;
  if (row.progress_note != null) task.progressNote = row.progress_note;
  if (row.progress_at) task.progressAt = new Date(row.progress_at).getTime();
  return task;
}

/**
 * v45：橋的 DB handle 選擇——有 partyDb（PARTY_DATABASE_URL 專用
 * pool）就用它，否則用共用 db。背景：2026-12-31 共用 DATABASE_URL
 * 的舊 Neon 額度死透，橋的每個 DB 操作都失敗、靜默退回 in-memory，
 * 服務一重啟（部署）任務佇列就整批消失——站主 20:04 交辦的任務
 * 591538b5 在 20:09 還有進度推播、20:11 問「進度」已查無此單。
 * party DB 是活著的獨立 Neon，任務表懶建在那邊即可持久化。
 */
export function resolveBridgeDb(mod: { db: Db; partyDb?: Db | null }): Db {
  return mod.partyDb ?? mod.db;
}

/**
 * 跑一段 DB 操作:DB 模組載不到 → 回 undefined(呼叫端退回 in-memory);
 * 查詢出錯 → 記 log 後回 undefined(同上)。undefined 是「DB 不可用」
 * 的哨兵值,與「查到了、結果是 null/空」嚴格區分。
 */
async function withDb<T>(op: string, fn: (db: Db) => Promise<T>): Promise<T | undefined> {
  const mod = await loadDbModule();
  if (!mod) return undefined;
  const handle = resolveBridgeDb(mod as { db: Db; partyDb?: Db | null });
  try {
    await ensureTable(handle);
    return await fn(handle);
  } catch (err) {
    bridgeLog({ event: "db_fallback", op, err: String(err) });
    return undefined;
  }
}

const TASK_COLUMNS = sql`id, user_id, text, source, status, result, result_ok, created_at, claimed_at, completed_at, progress_steps, progress_note, progress_at`;

async function enqueueTaskDb(task: AgentTask): Promise<AgentTask | undefined> {
  return withDb("enqueue", async (db) => {
    // 順手清掉放太久的已完成/失敗舊列,避免表無限長大。
    await db.execute(sql`
      DELETE FROM agent_bridge_tasks
      WHERE status IN ('done', 'failed')
        AND completed_at < ${new Date(Date.now() - FINISHED_RETENTION_MS).toISOString()}
    `);
    const res = await db.execute(sql`
      INSERT INTO agent_bridge_tasks (id, user_id, text, source, status, created_at)
      VALUES (${task.id}, ${task.userId}, ${task.text}, ${task.source}, 'pending',
              ${new Date(task.createdAt).toISOString()})
      RETURNING ${TASK_COLUMNS}
    `);
    const row = rowsOf(res)[0];
    return row ? rowToTask(row) : task;
  });
}

async function claimTaskDb(): Promise<AgentTask | null | undefined> {
  return withDb("claim", async (db) => {
    const now = Date.now();
    // 單句原子領取:候選 = 未過期的 pending + 超過 45 分鐘沒回報的
    // claimed(視為 client 已死,可重領);FOR UPDATE SKIP LOCKED 讓
    // 併發的 poll 各領各的、不會雙領。prev_status 用來分辨重領。
    const res = await db.execute(sql`
      WITH candidate AS (
        SELECT id, status AS prev_status
        FROM agent_bridge_tasks
        WHERE (status = 'pending' AND created_at > ${new Date(now - TASK_TTL_MS).toISOString()})
           OR (status = 'claimed' AND COALESCE(progress_at, claimed_at) < ${new Date(now - CLAIM_STALE_MS).toISOString()})
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      UPDATE agent_bridge_tasks t
      SET status = 'claimed', claimed_at = now()
      FROM candidate c
      WHERE t.id = c.id
      RETURNING t.id, t.user_id, t.text, t.source, t.status, t.result,
                t.result_ok, t.created_at, t.claimed_at, t.completed_at,
                t.progress_steps, t.progress_note, t.progress_at,
                c.prev_status
    `);
    const row = rowsOf(res)[0] as (AgentTaskRow & { prev_status?: string }) | undefined;
    if (!row) return null;
    if (row.prev_status === "claimed") {
      bridgeLog({ event: "task_requeued", taskId: row.id });
    }
    return rowToTask(row);
  });
}

async function submitResultDb(
  taskId: string,
  ok: boolean,
  resultText: string,
): Promise<AgentTask | null | undefined> {
  return withDb("submit_result", async (db) => {
    // WHERE status='claimed' 是防重複回報的關卡:不是 claimed 就
    // 更新不到任何列 → 回 null(呼叫端回 404)。
    const res = await db.execute(sql`
      UPDATE agent_bridge_tasks
      SET status = ${ok ? "done" : "failed"},
          result = ${resultText},
          result_ok = ${ok},
          completed_at = now()
      WHERE id = ${taskId} AND status = 'claimed'
      RETURNING ${TASK_COLUMNS}
    `);
    const row = rowsOf(res)[0];
    return row ? rowToTask(row) : null;
  });
}

async function submitProgressDb(
  taskId: string,
  steps: number,
  note: string,
): Promise<boolean | undefined> {
  return withDb("submit_progress", async (db) => {
    // 只有 claimed 能回報進度(還沒被領走/已結束的任務不接受進度,
    // 避免 client 拿舊任務 id 亂寫)。
    const res = await db.execute(sql`
      UPDATE agent_bridge_tasks
      SET progress_steps = ${steps}, progress_note = ${note}, progress_at = now()
      WHERE id = ${taskId} AND status = 'claimed'
      RETURNING id
    `);
    return rowsOf(res).length > 0;
  });
}

async function getTaskDb(taskId: string): Promise<AgentTask | null | undefined> {
  return withDb("get", async (db) => {
    const res = await db.execute(sql`
      SELECT ${TASK_COLUMNS} FROM agent_bridge_tasks WHERE id = ${taskId} LIMIT 1
    `);
    const row = rowsOf(res)[0];
    return row ? rowToTask(row) : null;
  });
}

async function latestTaskDb(userId: string): Promise<AgentTask | null | undefined> {
  return withDb("latest", async (db) => {
    const res = await db.execute(sql`
      SELECT ${TASK_COLUMNS} FROM agent_bridge_tasks
      WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1
    `);
    const row = rowsOf(res)[0];
    return row ? rowToTask(row) : null;
  });
}

async function recentTasksDb(userId: string, limit: number): Promise<AgentTask[] | undefined> {
  return withDb("recent", async (db) => {
    const res = await db.execute(sql`
      SELECT ${TASK_COLUMNS} FROM agent_bridge_tasks
      WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${limit}
    `);
    return rowsOf(res).map(rowToTask);
  });
}

async function taskByPrefixDb(prefix: string, userId: string): Promise<AgentTask | null | undefined> {
  return withDb("by_prefix", async (db) => {
    const res = await db.execute(sql`
      SELECT ${TASK_COLUMNS} FROM agent_bridge_tasks
      WHERE user_id = ${userId} AND id LIKE ${`${prefix}%`} ORDER BY created_at DESC LIMIT 1
    `);
    const row = rowsOf(res)[0];
    return row ? rowToTask(row) : null;
  });
}

async function queueStatsDb(): Promise<{ pending: number; claimed: number; total: number } | undefined> {
  return withDb("stats", async (db) => {
    const res = await db.execute(sql`
      SELECT
        COUNT(*) FILTER (
          WHERE status = 'pending'
            AND created_at > ${new Date(Date.now() - TASK_TTL_MS).toISOString()}
        )::int AS pending,
        COUNT(*) FILTER (WHERE status = 'claimed')::int AS claimed,
        COUNT(*)::int AS total
      FROM agent_bridge_tasks
    `);
    const row = (res as { rows?: Record<string, number>[] }).rows?.[0];
    return {
      pending: row?.pending ?? 0,
      claimed: row?.claimed ?? 0,
      total: row?.total ?? 0,
    };
  });
}

// ────────────────────────────────────────────────────────────────────
// in-memory 備援(DB 不可用時;語意與 DB 版相同,只是重啟會遺失)
// ────────────────────────────────────────────────────────────────────

const tasks = new Map<string, AgentTask>();

function cleanup(now: number): void {
  for (const t of tasks.values()) {
    if (t.status === "pending" && now - t.createdAt > TASK_TTL_MS) {
      t.status = "expired";
      bridgeLog({ event: "task_expired", taskId: t.id });
    }
  }
  if (tasks.size > MAX_TASKS) {
    // 先丟已結束(done/failed/expired)的舊任務,再丟最舊的 pending。
    const sorted = [...tasks.values()].sort((a, b) => a.createdAt - b.createdAt);
    for (const t of sorted) {
      if (tasks.size <= MAX_TASKS) break;
      if (t.status === "done" || t.status === "failed" || t.status === "expired") {
        tasks.delete(t.id);
      }
    }
    for (const t of sorted) {
      if (tasks.size <= MAX_TASKS) break;
      if (t.status === "pending") tasks.delete(t.id);
    }
  }
}

/** 任務最後活動時間:有進度回報用 progressAt,否則用 claimedAt(都沒有回 0)。 */
export function lastActivityAt(t: AgentTask): number {
  return t.progressAt ?? t.claimedAt ?? 0;
}

/** 把 claimed 且最後活動超過 CLAIM_STALE_MS 的任務放回 pending(client 中途死掉時用)。 */
function requeueStaleClaims(now: number): void {
  for (const t of tasks.values()) {
    if (t.status === "claimed" && t.claimedAt && now - lastActivityAt(t) > CLAIM_STALE_MS) {
      t.status = "pending";
      t.claimedAt = undefined;
      bridgeLog({ event: "task_requeued", taskId: t.id });
    }
  }
}

function enqueueTaskMemory(task: AgentTask): AgentTask {
  cleanup(Date.now());
  tasks.set(task.id, task);
  return task;
}

function claimTaskMemory(): AgentTask | null {
  const now = Date.now();
  cleanup(now);
  requeueStaleClaims(now);
  let oldest: AgentTask | null = null;
  for (const t of tasks.values()) {
    if (t.status !== "pending") continue;
    if (!oldest || t.createdAt < oldest.createdAt) oldest = t;
  }
  if (!oldest) return null;
  oldest.status = "claimed";
  oldest.claimedAt = now;
  return oldest;
}

function submitProgressMemory(taskId: string, steps: number, note: string): boolean {
  const task = tasks.get(taskId);
  if (!task || task.status !== "claimed") return false;
  task.progressSteps = steps;
  task.progressNote = note;
  task.progressAt = Date.now();
  return true;
}

function submitResultMemory(taskId: string, ok: boolean, resultText: string): AgentTask | null {
  const task = tasks.get(taskId);
  if (!task || task.status !== "claimed") return null;
  task.status = ok ? "done" : "failed";
  task.resultOk = ok;
  task.resultText = resultText;
  task.finishedAt = Date.now();
  return task;
}

function queueStatsMemory(): { pending: number; claimed: number; total: number } {
  let pending = 0;
  let claimed = 0;
  for (const t of tasks.values()) {
    if (t.status === "pending") pending++;
    else if (t.status === "claimed") claimed++;
  }
  return { pending, claimed, total: tasks.size };
}

// ────────────────────────────────────────────────────────────────────
// 對外 API(DB 優先,DB 不可用退回 in-memory)
// ────────────────────────────────────────────────────────────────────

export async function enqueueAgentTask(
  text: string,
  source: AgentTaskSource,
  userId: string,
): Promise<AgentTask> {
  const task: AgentTask = {
    id: randomUUID(),
    text: text.slice(0, MAX_TASK_TEXT),
    source,
    userId,
    status: "pending",
    createdAt: Date.now(),
  };
  const fromDb = await enqueueTaskDb(task);
  const saved = fromDb ?? enqueueTaskMemory(task);
  bridgeLog({
    event: "task_enqueued",
    taskId: saved.id,
    source,
    len: saved.text.length,
    store: fromDb ? "db" : "memory",
  });
  notifyWaiters();
  return saved;
}

/** 領走最舊的一件可領任務(標記 claimed);沒有回 null。 */
export async function claimAgentTask(): Promise<AgentTask | null> {
  const fromDb = await claimTaskDb();
  if (fromDb !== undefined) {
    if (fromDb) bridgeLog({ event: "task_claimed", taskId: fromDb.id, store: "db" });
    return fromDb;
  }
  const task = claimTaskMemory();
  if (task) bridgeLog({ event: "task_claimed", taskId: task.id, store: "memory" });
  return task;
}

interface Waiter {
  attempt: () => void;
  finish: (task: AgentTask | null) => void;
}
const waiters = new Set<Waiter>();

function notifyWaiters(): void {
  for (const w of [...waiters]) w.attempt();
}

/**
 * 長輪詢:有任務立刻 claim 回傳;沒有就等到有新任務進來、同 process
 * 的 enqueue 喚醒,或每 WAITER_RECHECK_MS 重查一次(涵蓋其他
 * process 入列、後端重啟後 DB 裡遺留的 pending),timeoutMs 到期回
 * null。signal abort(client 斷線)時也回 null 並清掉 waiter。
 */
export function waitForAgentTask(timeoutMs: number, signal?: AbortSignal): Promise<AgentTask | null> {
  return (async () => {
    const immediate = await claimAgentTask();
    if (immediate) return immediate;
    if (timeoutMs <= 0) return null;
    if (signal?.aborted) return null;
    return new Promise<AgentTask | null>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let interval: ReturnType<typeof setInterval> | undefined;
      const settle = (task: AgentTask | null): void => {
        if (settled) return;
        settled = true;
        waiters.delete(waiter);
        if (timer) clearTimeout(timer);
        if (interval) clearInterval(interval);
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve(task);
      };
      const tryClaim = async (): Promise<void> => {
        if (settled) return;
        const task = await claimAgentTask().catch(() => null);
        if (task) settle(task);
      };
      const onAbort = (): void => settle(null);
      const waiter: Waiter = {
        attempt: () => void tryClaim(),
        finish: (task) => settle(task),
      };
      timer = setTimeout(() => {
        void (async () => settle(await claimAgentTask().catch(() => null)))();
      }, timeoutMs);
      interval = setInterval(() => void tryClaim(), WAITER_RECHECK_MS);
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      waiters.add(waiter);
    });
  })();
}

/**
 * 回報任務結果:只有 claimed 狀態能回報(防重複回報/回報別人的任務)。
 * 成功回傳任務(呼叫端據此 push 給 task.userId),失敗回 null。
 */
export async function submitAgentTaskResult(
  taskId: string,
  ok: boolean,
  resultText: string,
): Promise<AgentTask | null> {
  const clipped = resultText.slice(0, MAX_RESULT_TEXT);
  const fromDb = await submitResultDb(taskId, ok, clipped);
  const task = fromDb !== undefined ? fromDb : submitResultMemory(taskId, ok, clipped);
  if (task) {
    progressPushMarks.delete(taskId); // 任務結束,推播標記一併清掉
    bridgeLog({
      event: "task_result",
      taskId,
      ok,
      len: task.resultText?.length ?? 0,
      store: fromDb !== undefined ? "db" : "memory",
    });
  }
  return task;
}

const MAX_PROGRESS_NOTE = 200; // 進度備註保存上限(字元)

/**
 * 桌機 client 回報執行中進度(已執行步數 + 最近一步在做什麼)。
 * 只有 claimed 中的任務能回報;成功回 true、任務不存在或不在
 * claimed 回 false(route 層據此回 404)。進度存檔後,route 層會
 * 再問 claimProgressPush 是否要主動推播(2026-12-29 改版,見下);
 * 版主傳「進度」主動查的路徑不變,同樣由 formatAgentTaskStatus
 * 秀進度條 + 跑馬燈。
 */
export async function submitAgentTaskProgress(
  taskId: string,
  steps: number,
  note: string,
): Promise<boolean> {
  const s = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0;
  const n = (note ?? "").slice(0, MAX_PROGRESS_NOTE);
  const fromDb = await submitProgressDb(taskId, s, n);
  if (fromDb !== undefined) return fromDb;
  return submitProgressMemory(taskId, s, n);
}

// ────────────────────────────────────────────────────────────────────
// 進度主動推播(2026-12-29):使用者要求交辦任務執行期間自動看到
// 進度,不要自己傳「進度」才看得到。規則寫死:
//   - 新步驟出現(步數或備註與上次推播不同)才推;內容沒變不推。
//   - 同一任務最快 PROGRESS_PUSH_MIN_INTERVAL_MS 推一則;間隔內的
//     新步驟先攢著,等下一次進度回報且間隔已過才補推(標記只在
//     真的決定推播時更新,不會把待推的新步驟吞掉)。
//   - 0 步又沒備註 = 還沒有實質進度,不推(避免一領任務就吵人)。
// 額度考量:LINE push 是每月免費額度制,長任務(桌機 client 約每
// 15 秒回報一次進度)若每步都推,單件任務就能燒掉上百則;2 分鐘
// 節流後單件任務每小時上限 30 則,且只有「真的有新步驟」才推。
// 推播標記只存 in-memory(重啟後最多多推一則,可接受),不進 DB。
// 推播對象是 task.userId——交辦入口本來就只認版主本人(enqueue
// 前 router 已驗 owner),不會推給其他使用者。
// ────────────────────────────────────────────────────────────────────

export const PROGRESS_PUSH_MIN_INTERVAL_MS = 2 * 60_000; // 同一任務推播最小間隔

export interface ProgressPushMark {
  steps: number;
  note: string;
  at: number;
}

/** 純函式:依上次推播標記判斷這次進度要不要推播(測試直接打這支)。 */
export function decideProgressPush(
  mark: ProgressPushMark | undefined,
  steps: number,
  note: string,
  now: number,
): boolean {
  if (steps <= 0 && !note) return false;
  if (!mark) return true;
  if (mark.steps === steps && mark.note === note) return false;
  return now - mark.at >= PROGRESS_PUSH_MIN_INTERVAL_MS;
}

const progressPushMarks = new Map<string, ProgressPushMark>();

/**
 * 檢查並佔下這次推播:回 true = 呼叫端(route 層)應該推播,且
 * 標記已更新;回 false = 節流/內容未變,不要推。service 層不碰
 * LINE API,實際 push 由 route 層做(比照 result 的分工)。
 */
export function claimProgressPush(
  taskId: string,
  steps: number,
  note: string,
  now = Date.now(),
): boolean {
  const s = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0;
  const n = (note ?? "").slice(0, MAX_PROGRESS_NOTE);
  if (!decideProgressPush(progressPushMarks.get(taskId), s, n, now)) return false;
  progressPushMarks.set(taskId, { steps: s, note: n, at: now });
  return true;
}

// ────────────────────────────────────────────────────────────────────
// 停滯看門狗(2027-01-01):claimed 後無聲太久的任務要有人發現。
// 背景:長清單任務中途停滯逾 50 分鐘、沒完成也沒回報,版主問了
// 才知道;舊的 stale 重領只看 claimed_at,而且靜默發生、沒人收到
// 通知。改法:①停滯判定與重領一律以「最後活動」(progressAt 優先)
// 計(見 claimTaskDb / requeueStaleClaims);②route 層每 5 分鐘
// sweep 一次,無聲超過 STALL_WARN_MS(15 分鐘)的 claimed 任務
// push 警告給交辦者本人。警告去重比照 claimProgressPush:同一
// 最後活動時間戳只警告一次;進度恢復(progressAt 變新)後若再
// 次停滯,可再警告。標記只存 in-memory(重啟最多多警告一則)。
// ────────────────────────────────────────────────────────────────────

/** 純函數:claimed 且最後活動距今超過 stallMs = 停滯。 */
export function isTaskStalled(t: AgentTask, now: number, stallMs: number = STALL_WARN_MS): boolean {
  if (t.status !== "claimed") return false;
  const last = lastActivityAt(t);
  return last > 0 && now - last > stallMs;
}

async function listStalledDb(now: number, stallMs: number): Promise<AgentTask[] | undefined> {
  return withDb("list_stalled", async (db) => {
    const res = await db.execute(sql`
      SELECT ${TASK_COLUMNS} FROM agent_bridge_tasks
      WHERE status = 'claimed'
        AND COALESCE(progress_at, claimed_at) < ${new Date(now - stallMs).toISOString()}
      ORDER BY created_at ASC
    `);
    return rowsOf(res).map(rowToTask);
  });
}

function listStalledMemory(now: number, stallMs: number): AgentTask[] {
  return [...tasks.values()].filter((t) => isTaskStalled(t, now, stallMs));
}

/** 目前停滯中的 claimed 任務(看門狗 sweep 用)。 */
export async function listStalledAgentTasks(
  now: number = Date.now(),
  stallMs: number = STALL_WARN_MS,
): Promise<AgentTask[]> {
  const fromDb = await listStalledDb(now, stallMs);
  if (fromDb !== undefined) return fromDb;
  return listStalledMemory(now, stallMs);
}

/** 純函數:這個最後活動時間戳還沒警告過 → 應該警告。 */
export function decideStallPush(markedStamp: number | undefined, activityStamp: number): boolean {
  return markedStamp !== activityStamp;
}

const stallPushMarks = new Map<string, number>();

/** 檢查並佔下這次停滯警告:回 true = route 層應該 push。 */
export function claimStallPush(taskId: string, activityStamp: number): boolean {
  if (!decideStallPush(stallPushMarks.get(taskId), activityStamp)) return false;
  stallPushMarks.set(taskId, activityStamp);
  return true;
}

export async function getAgentTask(taskId: string): Promise<AgentTask | null> {
  const fromDb = await getTaskDb(taskId);
  if (fromDb !== undefined) return fromDb;
  return tasks.get(taskId) ?? null;
}

/** 版主最近一筆交辦(查進度用)。 */
export async function getLatestAgentTask(userId: string): Promise<AgentTask | null> {
  const fromDb = await latestTaskDb(userId);
  if (fromDb !== undefined) return fromDb;
  let latest: AgentTask | null = null;
  for (const t of tasks.values()) {
    if (t.userId !== userId) continue;
    if (!latest || t.createdAt > latest.createdAt) latest = t;
  }
  return latest;
}

/** 版主最近的交辦清單(新到舊,「任務清單」查詢用)。 */
export async function getRecentAgentTasks(userId: string, limit = 8): Promise<AgentTask[]> {
  const fromDb = await recentTasksDb(userId, limit);
  if (fromDb !== undefined) return fromDb;
  return [...tasks.values()]
    .filter((t) => t.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
}

/**
 * 「任務清單」意圖:看智能體跑過/正在跑哪些任務、各跑多久。
 * 問法要夠明確才攔,避免誤傷一般對話(「任務」單獨出現不算)。
 */
export function parseAgentTaskListQuery(raw: string): boolean {
  const text = (raw ?? "").trim();
  return /任務清單|任務列表|列出任務|有哪些任務|跑了哪些|哪些任務|做過哪些|任務總覽/.test(text);
}

// ────────────────────────────────────────────────────────────────────
// 結果硬過濾(2026-12-29):桌機 client 回報的是 nanobot 的完整輸出,
// 裡面混著 ↳ 工具呼叫行與英文思考段落,後端原樣推播時使用者兩度
// 回報看不懂、文不對題。人設守則已要求智能體只回中文結論,但那靠
// 模型自律;這支是程式層的硬過濾,雙保險:凡是要送到使用者眼前的
// 結果文字(完成推播、失敗原因、清單摘要)都先過這支,只留最後的
// 中文結論段。存檔(submitAgentTaskResult)保留原文不動,查案用。
// ────────────────────────────────────────────────────────────────────

/** 過濾後沒有實質結論時的固定誠實句(不准拿逐字稿回填充數)。 */
export const AGENT_RESULT_NO_CONCLUSION = "任務結束，但智能體沒有留下結論，原始輸出已過濾。";

const MAX_FILTERED_RESULT_CHARS = 1_500; // 結論段保留上限,超過截斷並加註

function hasCjk(s: string): boolean {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(s);
}

/** 招牌行(品牌字樣)或純符號/分隔線——不是內容,比照 briefLine 的跳過規則。 */
function isBrandOrSymbolLine(line: string): boolean {
  if (/^[\s\p{Extended_Pictographic}\p{So}·.。…\-=*_~#>|]+$/u.test(line)) return true;
  if (/nanobot/i.test(line) && line.length < 30) return true;
  return false;
}

/**
 * 工具回音行:↳ 開頭的步驟行,或「工具名 + URL/引號查詢」形狀的
 * 回音(如 search "https://…" plugin list)。一般中文結論不會長這樣。
 */
function isToolEchoLine(line: string): boolean {
  if (line.startsWith("↳")) return true;
  if (
    /^(search|fetch|web_search|web_fetch|read_file|write_file|list_dir|exec|shell)\b/i.test(line) &&
    /(https?:\/\/|["“「『])/.test(line)
  ) {
    return true;
  }
  return false;
}

/** 英文思考段落的開頭詞(「Okay, so the user wants me to…」那類)。 */
const EN_THINKING_HEAD_RE =
  /^(okay|ok|so|hmm|well|let me|let's|i'll|i will|i need|i should|first|next|then|now|the user|it seems|looks like|wait|since|but)\b/i;

/**
 * 把智能體原始輸出過濾成「只剩結論」:砍工具回音行、招牌/符號行、
 * 英文思考段落,只保留尾巴連續的中文段落(= 結論段)。全文找不到
 * 中文結論時,最後一段若是短英文且不像思考過程就勉強採用;再
 * 不行回固定誠實句。純函式,測試直接打這支。
 */
export function filterAgentResultText(raw: string | undefined): string {
  // 逐行清:※ 是 nanobot 逐字稿的段落符號(思考/回覆都掛),不是內容;
  // 每個 ※ 段落自成一段(逐字稿常整段沒有空白行,不強制分段的話
  // 英文思考會跟中文結論黏成同一段、整段被當結論留下)。
  const cleaned: string[] = [];
  for (const rawLine of (raw ?? "").split("\n")) {
    let line = rawLine.trim();
    const isSegment = line.startsWith("※");
    if (isSegment) line = line.slice(1).trim();
    if (!line) {
      cleaned.push("");
      continue;
    }
    if (isToolEchoLine(line) || isBrandOrSymbolLine(line)) continue;
    if (isSegment && cleaned.length && cleaned[cleaned.length - 1] !== "") cleaned.push("");
    cleaned.push(line);
  }
  // 段落切分(空白行分隔)。
  const paras: string[] = [];
  let cur: string[] = [];
  for (const line of cleaned) {
    if (line === "") {
      if (cur.length) {
        paras.push(cur.join("\n"));
        cur = [];
      }
    } else {
      cur.push(line);
    }
  }
  if (cur.length) paras.push(cur.join("\n"));

  // 從尾巴往前收連續的中文段落:遇到英文段落就停,那之前都是過程。
  const tail: string[] = [];
  for (let i = paras.length - 1; i >= 0; i--) {
    if (!hasCjk(paras[i])) break;
    tail.unshift(paras[i]);
  }
  // 結論段的第一段若混著開頭的英文行(沒 ※ 標記黏在一起的情況),
  // 把開頭連續的無中文行削掉,只留中文部分。
  if (tail.length) {
    const firstLines = tail[0].split("\n");
    let cut = 0;
    while (cut < firstLines.length - 1 && !hasCjk(firstLines[cut])) cut++;
    if (cut > 0) tail[0] = firstLines.slice(cut).join("\n");
  }
  let conclusion = tail.join("\n\n");
  if (!conclusion) {
    // 全文沒有中文段落:最後一段短英文、不像思考,才當結論收下。
    const last = paras[paras.length - 1] ?? "";
    if (last && last.length <= 200 && !EN_THINKING_HEAD_RE.test(last) && !/wants me to/i.test(last)) {
      conclusion = last;
    }
  }
  if (!conclusion) return AGENT_RESULT_NO_CONCLUSION;
  if (conclusion.length > MAX_FILTERED_RESULT_CHARS) {
    conclusion = `${conclusion.slice(0, MAX_FILTERED_RESULT_CHARS)}…（結論過長，以下省略）`;
  }
  return conclusion;
}

/**
 * 從智能體回覆本文抓第一句「有內容的」話當摘要。
 * 回覆開頭常有招牌行(如「🐈 nanobot」)或符號分隔線,直接取第一行
 * 使用者看不懂(2026-12-28 實測回報),要跳過這類行。
 */
export function briefLine(text: string | undefined): string {
  for (const raw of (text ?? "").split("\n")) {
    const line = raw.trim();
    if (line.length < 4) continue;
    // 純符號/emoji/分隔線
    if (/^[\s\p{Extended_Pictographic}\p{So}·.。…\-=*_~#>|]+$/u.test(line)) continue;
    // 招牌行:短短一行只有品牌字樣
    if (/nanobot/i.test(line) && line.length < 30) continue;
    return line;
  }
  return "";
}

/** 任務清單回覆本文(每件一行:狀態 + 已跑/耗時 + 任務預覽)。 */
export function formatAgentTaskList(list: AgentTask[], now = Date.now()): string {
  if (!list.length) {
    return "你還沒有交辦過任務喔。想叫桌機智能體做事,訊息用「桌機：」開頭就可以了。";
  }
  const lines = ["最近的交辦任務："];
  for (const t of list) {
    const preview = t.text.length > 30 ? `${t.text.slice(0, 30)}…` : t.text;
    const head = `${t.id.slice(0, 8)} ${preview}`;
    if (t.status === "claimed") {
      const claimedFor = now - (t.claimedAt ?? t.createdAt);
      // 失聯孤兒:claimed 超過 CLAIM_STALE_MS 又沒有新鮮進度 = 領走它的
      // client 已不在(重啟/中斷),不要再顯示「執行中」騙人;橋下一次
      // 領取時會自動撿回重跑(claimTaskDb 的 stale 條款)。
      const orphan =
        claimedFor > CLAIM_STALE_MS && (!t.progressAt || now - t.progressAt > CLAIM_STALE_MS);
      if (orphan) {
        lines.push(`▶ ${head}（⚠️ 執行端失聯,已 ${fmtElapsed(claimedFor)} 沒下文）`);
        lines.push(`　└ 等目前這件跑完,橋會自動把這件撿回重跑`);
      } else {
        const steps = t.progressSteps != null ? `、${t.progressSteps} 步` : "";
        lines.push(`▶ ${head}（執行中,已跑 ${fmtElapsed(claimedFor)}${steps}）`);
        // 情況說明:目前在做什麼 + 最後活動;停太久直接標可能卡住。
        if (t.progressNote) lines.push(`　└ 目前：${t.progressNote.slice(0, 40)}`);
        if (t.progressAt) {
          const idle = now - t.progressAt;
          lines.push(
            idle > 3 * 60_000
              ? `　└ ⚠️ 已 ${fmtElapsed(idle)} 沒有新動作,可能卡住了`
              : `　└ 最後活動：${fmtElapsed(idle)}前`,
          );
        } else if (claimedFor > 10 * 60_000) {
          lines.push(`　└ ⚠️ 已 ${fmtElapsed(claimedFor)} 沒有任何進度回報`);
        }
      }
    } else if (t.status === "pending") {
      lines.push(`⏳ ${head}（排隊中,已等 ${fmtElapsed(now - t.createdAt)}）`);
    } else if (t.status === "done") {
      const dur = t.finishedAt && t.claimedAt ? `,耗時 ${fmtElapsed(t.finishedAt - t.claimedAt)}` : "";
      lines.push(`✅ ${head}（已完成${dur}）`);
      // 情況說明:結果先過硬過濾(只剩結論)再取第一句,不要讓逐字稿
      // 的工具行/英文思考冒充摘要。
      const brief = briefLine(t.resultText ? filterAgentResultText(t.resultText) : undefined);
      if (brief) lines.push(`　└ 結果：${brief.slice(0, 40)}`);
    } else if (t.status === "failed") {
      lines.push(`❌ ${head}（執行失敗）`);
      const brief = briefLine(t.resultText ? filterAgentResultText(t.resultText) : undefined);
      if (brief) lines.push(`　└ 原因：${brief.slice(0, 40)}`);
    } else {
      lines.push(`⌛ ${head}（逾時未被領取）`);
    }
  }
  lines.push("傳「進度」看最近一筆的即時進度條,傳「進度 + 編號」看指定那一筆。");
  return lines.join("\n");
}

/** 用任務編號前綴(交辦回覆顯示的 8 碼)查版主的任務。 */
export async function findAgentTaskByPrefix(prefix: string, userId: string): Promise<AgentTask | null> {
  const clean = (prefix ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (clean.length < 6) return null;
  const fromDb = await taskByPrefixDb(clean, userId);
  if (fromDb !== undefined) return fromDb;
  let best: AgentTask | null = null;
  for (const t of tasks.values()) {
    if (t.userId !== userId || !t.id.toLowerCase().startsWith(clean)) continue;
    if (!best || t.createdAt > best.createdAt) best = t;
  }
  return best;
}

/**
 * 「查進度」意圖:訊息裡有 進度/做到哪/好了嗎/完成了嗎 才成立,
 * 可帶任務編號(6–8 碼 hex)。智能體只在完成時 push 結果,中途進度
 * 靠這支查狀態,不要落到本地腦瞎猜(2026-12-27 使用者實測回報:
 * 問進度被腦回了一段「沒看到你之前回覆」的道歉文)。
 */
export function parseAgentProgressQuery(raw: string): { idPrefix?: string } | null {
  const text = (raw ?? "").trim();
  if (!/進度|做到哪|好了嗎|完成了嗎|做完了嗎/.test(text)) return null;
  const m = text.match(/[0-9a-fA-F]{6,8}/);
  return { idPrefix: m ? m[0].toLowerCase() : undefined };
}

function fmtTimeTaipei(ts: number): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

function fmtElapsed(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "不到 1 分鐘";
  if (min < 60) return `${min} 分鐘`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} 小時 ${rest} 分鐘` : `${h} 小時`;
}

const PROGRESS_BAR_CELLS = 10;
const PROGRESS_BAR_FULL_STEPS = 20; // 步數沒有總數可比,用 20 步當滿格的粗估刻度

/** 進度條:▓░ 十格 + 步數(2026-12-28 使用者要求複雜任務顯示進度條)。 */
export function formatProgressBar(steps: number): string {
  const s = Number.isFinite(steps) ? Math.max(0, Math.floor(steps)) : 0;
  const filled =
    s === 0
      ? 0
      : Math.min(
          PROGRESS_BAR_CELLS,
          Math.max(1, Math.ceil((s / PROGRESS_BAR_FULL_STEPS) * PROGRESS_BAR_CELLS)),
        );
  return `${"▓".repeat(filled)}${"░".repeat(PROGRESS_BAR_CELLS - filled)} ${s} 步`;
}

/**
 * 跑馬燈:把目前步驟文字做成定寬窗口,窗口起點隨時間移動——
 * LINE 訊息是靜態文字,每次查進度看到的窗口位置不同,就有跑馬燈感。
 */
export function marqueeWindow(text: string, now: number, width = 18): string {
  const t = (text ?? "").trim();
  if (t.length <= width) return t;
  const ring = `${t}　　`;
  const off = Math.floor(now / 2000) % ring.length;
  return (ring + ring).slice(off, off + width);
}

/** 查進度回覆本文(狀態用人話講,附交辦時間與已等時間)。 */
export function formatAgentTaskStatus(task: AgentTask, now = Date.now()): string {
  const preview = task.text.length > 60 ? `${task.text.slice(0, 60)}…` : task.text;
  const lines = [`任務編號：${task.id.slice(0, 8)}`, `任務：${preview}`];
  if (task.status === "pending") {
    lines.push(`狀態：排隊中（桌機還沒領走，已等 ${fmtElapsed(now - task.createdAt)}）`);
  } else if (task.status === "claimed") {
    const since = task.claimedAt ?? task.createdAt;
    lines.push(`狀態：智能體執行中（已跑 ${fmtElapsed(now - since)}）`);
    if (task.progressSteps != null || task.progressNote) {
      lines.push(`進度：${formatProgressBar(task.progressSteps ?? 0)}`);
      if (task.progressNote) lines.push(`▶ ${marqueeWindow(task.progressNote, now)}`);
    }
    // 有沒有當掉看「最後活動」:有進度回報就看最後回報時間,超過
    // 3 分鐘沒新動作標警告;完全沒回報過且已跑超過 10 分鐘也標
    // (舊版 client 看不到中途步驟的任務至少有這個粗訊號)。
    if (task.progressAt) {
      lines.push(`最後活動：${fmtTimeTaipei(task.progressAt)}（${fmtElapsed(now - task.progressAt)}前）`);
      if (now - task.progressAt > 3 * 60_000) {
        lines.push("⚠️ 已超過 3 分鐘沒有新動作,可能卡住了,我會等它回報結果或逾時重排。");
      }
    } else if (now - since > 10 * 60_000) {
      lines.push("⚠️ 已跑超過 10 分鐘還沒有任何進度回報,可能卡住了,我會等它回報結果或逾時重排。");
    }
    lines.push("它做事比較慢，完成後我會把結果傳回來給你。");
  } else if (task.status === "done") {
    lines.push(`狀態：已完成 ✅（${task.finishedAt ? fmtTimeTaipei(task.finishedAt) : ""} 完成，結果已經另外傳給你了）`);
  } else if (task.status === "failed") {
    lines.push(`狀態：執行失敗 ❌（${task.finishedAt ? fmtTimeTaipei(task.finishedAt) : ""}）`);
    // 失敗原因同樣先過硬過濾:原始輸出常整段是逐字稿,直接截 200 字
    // 只會把英文思考送到使用者眼前。
    if (task.resultText) lines.push(`失敗原因：${filterAgentResultText(task.resultText).slice(0, 200)}`);
  } else {
    lines.push("狀態：逾時未被領取（桌機可能沒開或橋沒在跑），請重新交辦一次。");
  }
  lines.push(`交辦時間：${fmtTimeTaipei(task.createdAt)}`);
  return lines.join("\n");
}

export async function agentBridgeQueueStats(): Promise<{ pending: number; claimed: number; total: number }> {
  const fromDb = await queueStatsDb();
  if (fromDb !== undefined) return fromDb;
  return queueStatsMemory();
}

/** 測試專用:清空全部佇列狀態(正式流程不要呼叫)。 */
export function resetAgentBridgeState(): void {
  tasks.clear();
  progressPushMarks.clear();
  stallPushMarks.clear();
  for (const w of [...waiters]) w.finish(null);
  waiters.clear();
  // DB 若可用順手清表(測試環境通常沒 DB,失敗無所謂)。
  void (async () => {
    const mod = await loadDbModule();
    if (!mod) return;
    try {
      await ensureTable(mod.db);
      await mod.db.execute(sql`DELETE FROM agent_bridge_tasks`);
    } catch {
      // 清不到就算了。
    }
  })();
}
