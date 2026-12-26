import { randomUUID } from "node:crypto";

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
// 安全:
//   - 交辦入口只認版主本人:userId 必須 === env OWNER_LINE_USER_ID
//     (沿用 calendar.ts isCalendarOwner / brain.ts 的同一條判斷;
//     env 沒設定時一律 false,安全預設)。
//   - 桌機 client 端點另以共用密鑰驗證(header x-bridge-key 對
//     env AGENT_BRIDGE_SECRET,timingSafeEqual 在 route 層做,
//     比照 garbage-seed.ts)。env 沒設定 → isAgentBridgeEnabled()
//     為 false,route 一律 503、router 不接交辦。
//   - 任務只存 in-memory(比照 brain.ts 的對話上下文):程序重啟
//     未完成的任務就消失,版主會收到交辦回覆但等不到結果——
//     v1 接受這個限制,之後要跨重啟保留再搬 DB。
//
// 需要的環境變數(缺任一 → 功能自動停用,不影響 bot 其他功能):
//   AGENT_BRIDGE_SECRET   桌機 client 與後端共用密鑰
//   OWNER_LINE_USER_ID    版主本人的 LINE user ID(既有設定)
// 設定方式見 ~/workspace/line-bridge/REPORT.md 的部署清單。
// ════════════════════════════════════════════════════════════════════════

export function isAgentBridgeEnabled(): boolean {
  return Boolean(process.env.AGENT_BRIDGE_SECRET);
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

export type AgentTaskSource = "text" | "voice";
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
}

const MAX_TASK_TEXT = 2_000; // 交辦內容上限(字元),超過截斷
const MAX_RESULT_TEXT = 10_000; // 回報結果保存上限(字元),超過截斷
const TASK_TTL_MS = 2 * 60 * 60_000; // pending 超過 2 小時沒被領走 → expired
const CLAIM_STALE_MS = 45 * 60_000; // claimed 超過 45 分鐘沒回報 → 視為 client 死了,重新排隊(記事本考試實測約 21 分鐘,留足餘裕)
const MAX_TASKS = 200; // 佇列總量上限,超過先清過期/完成的舊任務

const tasks = new Map<string, AgentTask>();
type Waiter = {
  resolve: (task: AgentTask | null) => void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
};
const waiters = new Set<Waiter>();

function bridgeLog(fields: Record<string, unknown>): void {
  // services 層不 import pino logger(esbuild 打包會壞),比照 tdx.ts 用
  // console.warn 打一行 JSON。
  console.warn(JSON.stringify({ scope: "agent-bridge", ...fields }));
}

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

/** 把 claimed 超過 CLAIM_STALE_MS 的任務放回 pending(client 中途死掉時用)。 */
function requeueStaleClaims(now: number): void {
  for (const t of tasks.values()) {
    if (t.status === "claimed" && t.claimedAt && now - t.claimedAt > CLAIM_STALE_MS) {
      t.status = "pending";
      t.claimedAt = undefined;
      bridgeLog({ event: "task_requeued", taskId: t.id });
    }
  }
}

export function enqueueAgentTask(text: string, source: AgentTaskSource, userId: string): AgentTask {
  const now = Date.now();
  cleanup(now);
  const task: AgentTask = {
    id: randomUUID(),
    text: text.slice(0, MAX_TASK_TEXT),
    source,
    userId,
    status: "pending",
    createdAt: now,
  };
  tasks.set(task.id, task);
  bridgeLog({ event: "task_enqueued", taskId: task.id, source, len: task.text.length });
  wakeWaiter();
  return task;
}

/** 領走最舊的一件 pending 任務(標記 claimed);沒有回 null。 */
export function claimAgentTask(): AgentTask | null {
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
  bridgeLog({ event: "task_claimed", taskId: oldest.id });
  return oldest;
}

function wakeWaiter(): void {
  const waiter = waiters.values().next().value as Waiter | undefined;
  if (!waiter) return;
  waiters.delete(waiter);
  clearTimeout(waiter.timer);
  if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener("abort", waiter.onAbort);
  waiter.resolve(claimAgentTask());
}

/**
 * 長輪詢:有任務立刻 claim 回傳;沒有就等到有新任務進來或 timeoutMs
 * 到期(回 null)。signal abort(client 斷線)時也回 null 並清掉 waiter。
 */
export function waitForAgentTask(timeoutMs: number, signal?: AbortSignal): Promise<AgentTask | null> {
  const immediate = claimAgentTask();
  if (immediate) return Promise.resolve(immediate);
  if (timeoutMs <= 0) return Promise.resolve(null);
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const waiter: Waiter = {
      resolve,
      signal,
      timer: setTimeout(() => {
        waiters.delete(waiter);
        if (signal && waiter.onAbort) signal.removeEventListener("abort", waiter.onAbort);
        resolve(claimAgentTask());
      }, timeoutMs),
    };
    waiter.onAbort = () => {
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      resolve(null);
    };
    if (signal) signal.addEventListener("abort", waiter.onAbort, { once: true });
    waiters.add(waiter);
  });
}

/**
 * 回報任務結果:只有 claimed 狀態能回報(防重複回報/回報別人的任務)。
 * 成功回傳任務(呼叫端據此 push 給 task.userId),失敗回 null。
 */
export function submitAgentTaskResult(taskId: string, ok: boolean, resultText: string): AgentTask | null {
  const task = tasks.get(taskId);
  if (!task || task.status !== "claimed") return null;
  task.status = ok ? "done" : "failed";
  task.resultOk = ok;
  task.resultText = resultText.slice(0, MAX_RESULT_TEXT);
  task.finishedAt = Date.now();
  bridgeLog({ event: "task_result", taskId, ok, len: task.resultText.length });
  return task;
}

export function getAgentTask(taskId: string): AgentTask | null {
  return tasks.get(taskId) ?? null;
}

export function agentBridgeQueueStats(): { pending: number; claimed: number; total: number } {
  let pending = 0;
  let claimed = 0;
  for (const t of tasks.values()) {
    if (t.status === "pending") pending++;
    else if (t.status === "claimed") claimed++;
  }
  return { pending, claimed, total: tasks.size };
}

/** 測試專用:清空全部佇列狀態(正式流程不要呼叫)。 */
export function resetAgentBridgeState(): void {
  tasks.clear();
  for (const w of waiters) {
    clearTimeout(w.timer);
    w.resolve(null);
  }
  waiters.clear();
}
