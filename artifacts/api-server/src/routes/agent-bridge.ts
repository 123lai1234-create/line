import { Router, type IRouter, type Request } from "express";
import { timingSafeEqual } from "node:crypto";
import { pushMessages } from "../lib/line";
import { textMessage } from "../lib/services/flex";
import {
  isAgentBridgeEnabled,
  isBridgeDispatchEnabled,
  enqueueAgentTask,
  waitForAgentTask,
  submitAgentTaskResult,
  submitAgentTaskProgress,
  claimProgressPush,
  listStalledAgentTasks,
  claimStallPush,
  lastActivityAt,
  getAgentTask,
  formatAgentTaskStatus,
  filterAgentResultText,
  agentBridgeQueueStats,
  type AgentTask,
} from "../lib/services/agent-bridge";
import { getUserMediaFile } from "../lib/services/media-inbox";

// LINE 執行橋的桌機 client 端點(2026-12-26):
// 桌機智能體在 NAT 後面,雲端連不進去,改由桌機主動連出領任務:
//   POST /api/agent-bridge/poll    長輪詢領任務(見 services/agent-bridge.ts)
//   POST /api/agent-bridge/result  回報結果 → 這裡 push 回版主的 LINE
//   GET  /api/agent-bridge/queue   佇列狀態(部署驗證用)
//   POST /api/bridge/dispatch      Muse 派工(2026-12-31,見下方專節)
//   GET  /api/bridge/dispatch/:id  Muse 查工單狀態/結果
// 驗證比照 garbage-seed.ts:header `x-bridge-key` 須等於 env
// AGENT_BRIDGE_SECRET(timingSafeEqual);env 未設定一律 503、
// 密鑰不符 401。密鑰值不進 repo(部署時在 Render env 設定)。
//
// 注意:交辦入口不在這裡——版主在 LINE 傳「桌機：…」由
// router.ts 的 routeMessage 驗 owner 後 enqueue(見 agent-bridge.ts
// service 的說明)。這裡三支端點全部是給桌機 client 用的。

const MAX_WAIT_MS = 30_000;
const DEFAULT_WAIT_MS = 25_000;
const RESULT_PUSH_LIMIT = 4_800; // LINE 文字訊息上限 5000,留餘裕

function bridgeAuthorized(req: Request): boolean {
  const secret = process.env.AGENT_BRIDGE_SECRET?.trim();
  if (!secret) return false;
  const given = req.header("x-bridge-key");
  if (!given) return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireBridge(req: Request, res: import("express").Response): boolean {
  if (!isAgentBridgeEnabled()) {
    res.status(503).json({ error: "agent bridge not configured" });
    return false;
  }
  if (!bridgeAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  return true;
}

function publicTask(task: AgentTask): { id: string; text: string; source: string; createdAt: number } {
  return { id: task.id, text: task.text, source: task.source, createdAt: task.createdAt };
}

function formatResultMessage(task: AgentTask): string {
  const head = task.resultOk ? "🤖 桌機智能體回報" : "🤖 桌機智能體回報（任務失敗）";
  const cmd = task.text.length > 80 ? `${task.text.slice(0, 80)}…` : task.text;
  // 結果先過硬過濾(services 的 filterAgentResultText):client 回報的
  // 是 nanobot 完整逐字稿,直接推播會把工具行與英文思考整段送到
  // 版主眼前(2026-12-29 兩度被回報看不懂)。存檔的原文不動。
  const body = `${head}\n指令：${cmd}\n結果：${filterAgentResultText(task.resultText)}`;
  return body.length > RESULT_PUSH_LIMIT ? `${body.slice(0, RESULT_PUSH_LIMIT)}…` : body;
}

const router: IRouter = Router();

// ────────────────────────────────────────────────────────────────────
// 停滯看門狗(2027-01-01):每 5 分鐘掃一次 claimed 後無聲超過
// 15 分鐘的任務,push 警告給交辦者本人(判定/去重在 service 層,
// 這裡只負責 push,比照 progress 推播的分工)。interval 懶啟動:
// 第一支通過驗證的橋請求(poll)進來才掛上,測試 import 路由時
// 不會殘留計時器。sweep 本身 export 出來供測試直接呼叫。
// ────────────────────────────────────────────────────────────────────

const STALL_SWEEP_MS = 5 * 60_000;

function formatStallMessage(task: AgentTask, now: number): string {
  const silentMin = Math.max(1, Math.round((now - lastActivityAt(task)) / 60_000));
  const cmd = task.text.length > 80 ? `${task.text.slice(0, 80)}…` : task.text;
  const last = task.progressNote ? `最後進度：${task.progressNote}` : "尚未回報任何進度";
  return (
    `⚠️ 桌機智能體可能卡住了\n任務：${cmd}\n` +
    `已 ${silentMin} 分鐘沒有新進度（${last}）。\n` +
    "若一直沒動靜，系統會在無聲滿 45 分鐘後把任務放回佇列，讓它重新領取執行。"
  );
}

export async function sweepStalledTasks(now: number = Date.now()): Promise<number> {
  let pushed = 0;
  try {
    const stalled = await listStalledAgentTasks(now);
    for (const task of stalled) {
      if (!claimStallPush(task.id, lastActivityAt(task))) continue;
      try {
        if (await pushMessages(task.userId, [textMessage(formatStallMessage(task, now))])) pushed++;
      } catch (err) {
        console.warn(JSON.stringify({ scope: "agent-bridge", event: "stall_push_failed", taskId: task.id, err: String(err) }));
      }
    }
  } catch (err) {
    console.warn(JSON.stringify({ scope: "agent-bridge", event: "stall_sweep_failed", err: String(err) }));
  }
  return pushed;
}

let stallWatchdogStarted = false;
function ensureStallWatchdog(): void {
  if (stallWatchdogStarted) return;
  stallWatchdogStarted = true;
  const timer = setInterval(() => {
    void sweepStalledTasks();
  }, STALL_SWEEP_MS);
  timer.unref?.();
}

router.post("/agent-bridge/poll", async (req, res) => {
  if (!requireBridge(req, res)) return;
  ensureStallWatchdog();
  const rawWait = (req.body as { waitMs?: unknown } | undefined)?.waitMs ?? req.query.waitMs;
  const waitNum = typeof rawWait === "string" ? Number(rawWait) : rawWait;
  const waitMs =
    typeof waitNum === "number" && Number.isFinite(waitNum)
      ? Math.min(Math.max(Math.trunc(waitNum), 0), MAX_WAIT_MS)
      : DEFAULT_WAIT_MS;
  // client 斷線就取消等待,不要讓 waiter 掛到 timeout。
  const ac = new AbortController();
  res.on("close", () => ac.abort());
  const task = await waitForAgentTask(waitMs, ac.signal);
  res.json({ task: task ? publicTask(task) : null });
});

router.post("/agent-bridge/result", async (req, res) => {
  if (!requireBridge(req, res)) return;
  const body = req.body as { taskId?: unknown; ok?: unknown; text?: unknown } | undefined;
  const taskId = typeof body?.taskId === "string" ? body.taskId : "";
  const ok = body?.ok === true;
  const text = typeof body?.text === "string" ? body.text : "";
  if (!taskId || !text) {
    res.status(400).json({ error: "taskId and text are required" });
    return;
  }
  const task = await submitAgentTaskResult(taskId, ok, text);
  if (!task) {
    res.status(404).json({ error: "task not found or not claimed" });
    return;
  }
  // 結果 push 回交辦者本人(task.userId 是 enqueue 時的版主 userId,
  // 不是 client 能指定的欄位,避免 client 冒名推給別人)。
  let pushed = false;
  try {
    pushed = await pushMessages(task.userId, [textMessage(formatResultMessage(task))]);
  } catch (err) {
    req.log?.error({ err, taskId }, "agent bridge result push failed");
  }
  req.log?.info({ taskId, ok, pushed }, "agent bridge result received");
  res.json({ ok: true, pushed });
});

// 執行中進度回報(2026-12-28):client 從 nanobot 輸出數到新步驟時打這支,
// 存檔供版主傳「進度」時查(進度條 + 跑馬燈)。
// 2026-12-29 起加主動推播:新步驟出現時自動 push 一則進度給交辦者
// 本人(格式同「進度」查詢回覆),不用版主自己開口問。節流規則寫死
// 在 services/agent-bridge.ts 的 claimProgressPush(同任務最快
// 2 分鐘一則、步驟沒變不推),避免燒光 LINE push 免費額度。
router.post("/agent-bridge/progress", async (req, res) => {
  if (!requireBridge(req, res)) return;
  const body = req.body as { taskId?: unknown; steps?: unknown; note?: unknown } | undefined;
  const taskId = typeof body?.taskId === "string" ? body.taskId : "";
  const steps = typeof body?.steps === "number" && Number.isFinite(body.steps) ? body.steps : 0;
  const note = typeof body?.note === "string" ? body.note : "";
  if (!taskId) {
    res.status(400).json({ error: "taskId is required" });
    return;
  }
  const updated = await submitAgentTaskProgress(taskId, steps, note);
  if (!updated) {
    res.status(404).json({ error: "task not found or not claimed" });
    return;
  }
  let progressPushed = false;
  if (claimProgressPush(taskId, steps, note)) {
    const task = await getAgentTask(taskId);
    if (task && task.status === "claimed") {
      // 推給交辦者本人(task.userId 是 enqueue 時的版主 userId,
      // 同 result 的推播對象邏輯,client 不能指定)。
      try {
        progressPushed = await pushMessages(task.userId, [textMessage(formatAgentTaskStatus(task))]);
      } catch (err) {
        req.log?.error({ err, taskId }, "agent bridge progress push failed");
      }
      if (progressPushed) req.log?.info({ taskId, steps }, "agent bridge progress pushed");
    }
  }
  res.json({ ok: true, progressPushed });
});

router.get("/agent-bridge/queue", async (req, res) => {
  if (!requireBridge(req, res)) return;
  res.json(await agentBridgeQueueStats());
});

// ────────────────────────────────────────────────────────────────────
// Muse 派工端點(2026-12-31,版主本人明示授權):主對話不必再請版主
// 轉傳 LINE 訊息,可直接下工單給桌機智能體,再用工單 ID 查狀態。
//   POST /api/bridge/dispatch      { text } → 建立工單(201 + 工單摘要)
//   GET  /api/bridge/dispatch/:id  → 工單狀態/進度/結果
// 驗證:header `x-dispatch-key` 對 env BRIDGE_DISPATCH_TOKEN
// (timingSafeEqual);env 未設定一律 503、密鑰不符 401。與桌機
// client 的 x-bridge-key 是兩把不同的鑰匙,互不通用。
// 工單 userId 一律記版主本人(OWNER_LINE_USER_ID):結果照既有路徑
// push 回版主 LINE、版主傳「進度」/「任務清單」也看得到 Muse 派的
// 工,只差 source="muse" 標記來源。OWNER_LINE_USER_ID 沒設定 →
// 503(無從歸屬,不硬建孤兒工單)。
// ────────────────────────────────────────────────────────────────────

function dispatchAuthorized(req: Request): boolean {
  const token = process.env.BRIDGE_DISPATCH_TOKEN?.trim();
  if (!token) return false;
  const given = req.header("x-dispatch-key");
  if (!given) return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireDispatch(req: Request, res: import("express").Response): boolean {
  if (!isBridgeDispatchEnabled()) {
    res.status(503).json({ error: "bridge dispatch not configured" });
    return false;
  }
  if (!dispatchAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  return true;
}

function dispatchTaskView(task: AgentTask): Record<string, unknown> {
  const view: Record<string, unknown> = {
    id: task.id,
    status: task.status,
    source: task.source,
    text: task.text,
    createdAt: task.createdAt,
  };
  if (task.claimedAt) view.claimedAt = task.claimedAt;
  if (task.finishedAt) view.finishedAt = task.finishedAt;
  if (task.progressSteps != null) view.progressSteps = task.progressSteps;
  if (task.progressNote) view.progressNote = task.progressNote;
  if (task.progressAt) view.progressAt = task.progressAt;
  if (task.resultOk != null) view.resultOk = task.resultOk;
  // resultText 是存檔原文(查案/主對話判讀用);resultFiltered 是給人
  // 看的結論版(與 LINE 推播同一支硬過濾),兩個都給呼叫端自己挑。
  if (task.resultText != null) {
    view.resultText = task.resultText;
    view.resultFiltered = filterAgentResultText(task.resultText);
  }
  return view;
}

router.post("/bridge/dispatch", async (req, res) => {
  if (!requireDispatch(req, res)) return;
  const owner = process.env.OWNER_LINE_USER_ID?.trim();
  if (!owner) {
    res.status(503).json({ error: "owner not configured" });
    return;
  }
  const body = req.body as { text?: unknown } | undefined;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) {
    res.status(400).json({ error: "text is required" });
    return;
  }
  const task = await enqueueAgentTask(text, "muse", owner);
  req.log?.info({ taskId: task.id }, "bridge dispatch task created");
  res.status(201).json(dispatchTaskView(task));
});

router.get("/bridge/dispatch/:id", async (req, res) => {
  if (!requireDispatch(req, res)) return;
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const task = await getAgentTask(id);
  if (!task) {
    res.status(404).json({ error: "task not found" });
    return;
  }
  res.json(dispatchTaskView(task));
});

// 媒體檔案下載(2026-12-30):版主在 LINE 傳的影片/照片存在
// media-inbox,媒體處理任務的文字裡附這支連結,桌機智能體自己下載。
// 這支刻意不用 x-bridge-key:智能體只拿到「這一筆」的連結,連結裡的
// t 是每筆隨機的能力 token(見 services/media-inbox.ts),對不上就
// 404,拿不到其他檔案或端點。
router.get("/agent-bridge/media/:id", async (req, res) => {
  const t = typeof req.query.t === "string" ? req.query.t : "";
  const file = await getUserMediaFile(req.params.id, t);
  if (!file) {
    res.status(404).json({ error: "media not found" });
    return;
  }
  // 人用瀏覽器點開(例如版主在 LINE 裡點任務訊息的連結):Content-Disposition:
  // attachment 會讓 LINE 內建瀏覽器只剩白畫面(2026-12-30 版主實測「啥都
  // 沒有」)。Accept 帶 text/html 且沒指定 raw=1 時,回一個簡單播放頁,媒體
  // 本體走同網址 &raw=1;智能體用腳本抓(Accept 非 html)照舊直接拿檔案。
  const wantsHtml = req.query.raw !== "1" && (req.headers.accept ?? "").includes("text/html");
  if (wantsHtml) {
    const rawUrl = `/api/agent-bridge/media/${encodeURIComponent(req.params.id)}?t=${encodeURIComponent(t)}&raw=1`;
    const mediaTag = file.kind === "video"
      ? `<video controls playsinline src="${rawUrl}" style="max-width:100%;width:100%"></video>`
      : `<img src="${rawUrl}" alt="LINE 媒體" style="max-width:100%;width:100%">`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LINE 媒體檔案</title></head><body style="margin:0;padding:16px;font-family:system-ui,sans-serif;background:#111;color:#eee"><p style="margin:0 0 12px">這是你在 LINE 傳的${file.kind === "video" ? "影片" : "照片"}（${Math.max(1, Math.round(file.bytes.length / 1024))} KB），給桌機智能體處理用的檔案。</p>${mediaTag}<p style="margin:12px 0 0"><a href="${rawUrl}" style="color:#6cf">下載原檔</a></p></body></html>`);
    return;
  }
  const ext = file.kind === "video" ? "mp4" : "jpg";
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="line-media-${req.params.id.slice(0, 8)}.${ext}"`);
  res.send(file.bytes);
});

export default router;
