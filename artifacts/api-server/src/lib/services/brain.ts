import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";

// ════════════════════════════════════════════════════════════════════════
// 本地腦 — 固定功能都比對不到的訊息,送去桌機的腦代理服務自由回答。
// ────────────────────────────────────────────────────────────────────────
// 腦代理跑在使用者桌機(本地 LLM,免費、不耗雲端額度),經 BRAIN_URL
// 指向的完整網址呼叫(POST /chat,body JSON {"text","history"},
// 標頭 X-Brain-Secret 帶共用密鑰),回應 JSON {"text": "..."}。
//
// 需要的環境變數(缺任一 → 功能自動停用,router 維持原本 fallback):
//   BRAIN_URL / BRAIN_SECRET
//   設定方式見 OPERATIONS.md「本地腦功能」。
//
// 接法:router 的 routeMessage 只在所有固定功能都比對不到時才呼叫
// brainFallback,固定功能的優先順序完全不變,腦只接 fallback。
//
// 錯誤分兩種,不要混用:
//   - 服務連不上(桌機關機/網路不通) → 「我的腦袋休息中…」
//   - 逾時/失敗/回空字串 → 回 null,router 改用原本的 fallback 回覆,
//     不要讓使用者卡住。
//
// 對話上下文:per-user in-memory 保留最近 6 輪(只有走腦的訊息才進,
// 固定功能訊息不混入),程序重啟就遺失;之後要跨重啟保留再搬 DB
// (user-locations.ts 是現成範例)。
// ════════════════════════════════════════════════════════════════════════

const BRAIN_TIMEOUT_MS = 50_000;

export const BRAIN_RESTING_TEXT =
  "我的腦袋休息中（桌機沒開），固定功能還是能用：查火車、查股票、查行程都可以";

export function isBrainEnabled(): boolean {
  return Boolean(process.env.BRAIN_URL && process.env.BRAIN_SECRET);
}

export interface BrainTurn {
  role: "user" | "assistant";
  text: string;
}

export type BrainResult = { ok: true; text: string } | { ok: false; reason: "unreachable" | "failed" };

/** 把一句話送去腦代理自由回答;失敗不丟例外,用 reason 區分連不上/失敗。
 *  owner=true 只有在 userId === OWNER_LINE_USER_ID 時才可傳:桌機端據此
 *  決定要不要注入版主本人的知識庫(RAG),非本人永遠 false。 */
export async function askBrain(text: string, history: BrainTurn[], owner: boolean): Promise<BrainResult> {
  const url = process.env.BRAIN_URL;
  const secret = process.env.BRAIN_SECRET;
  if (!url || !secret) return { ok: false, reason: "failed" };
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Brain-Secret": secret },
        body: JSON.stringify({ text, history, owner }),
      },
      BRAIN_TIMEOUT_MS,
    );
  } catch (err) {
    // 逾時(AbortError)算回答失敗;其餘(連不上、DNS、連線被拒)算腦休息中。
    if (err instanceof Error && err.name === "AbortError") return { ok: false, reason: "failed" };
    return { ok: false, reason: "unreachable" };
  }
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = (await res.json()) as { text?: unknown };
    const reply = typeof data.text === "string" ? data.text.trim() : "";
    if (!reply) return { ok: false, reason: "failed" };
    return { ok: true, text: reply };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

// ── 對話上下文(in-memory,per-user) ──────────────────────────────────
const MAX_ROUNDS = 6; // 每人保留最近 6 輪(一輪 = user + assistant 各一則)
const HISTORY_TTL_MS = 30 * 60_000; // 閒置超過 30 分鐘就忘掉,下一句當新對話
const MAX_USERS = 1000; // 總人數上限,超過先清掉過期的 entry

interface HistoryEntry {
  turns: BrainTurn[];
  updatedAt: number;
}

const histories = new Map<string, HistoryEntry>();

function loadHistory(userId: string): BrainTurn[] {
  const entry = histories.get(userId);
  if (!entry) return [];
  if (Date.now() - entry.updatedAt > HISTORY_TTL_MS) {
    histories.delete(userId);
    return [];
  }
  return entry.turns;
}

function saveRound(userId: string, userText: string, assistantText: string): void {
  if (histories.size >= MAX_USERS) {
    const now = Date.now();
    for (const [id, e] of histories) {
      if (now - e.updatedAt > HISTORY_TTL_MS) histories.delete(id);
    }
  }
  const turns: BrainTurn[] = [
    ...loadHistory(userId),
    { role: "user", text: userText },
    { role: "assistant", text: assistantText },
  ];
  histories.set(userId, { turns: turns.slice(-MAX_ROUNDS * 2), updatedAt: Date.now() });
}

/**
 * router fallback 專用:腦有回答就回腦的訊息;沒啟用/逾時/失敗/回空
 * 回 null(router 改用原本的 fallback 回覆);連不上(桌機關機)回
 * 「腦袋休息中」。沒有 userId(群組匿名事件)時不保存上下文,
 * 每句都當獨立問題問。
 */
export async function brainFallback(text: string, userId?: string): Promise<LineMessage[] | null> {
  if (!isBrainEnabled()) return null;
  const history = userId ? loadHistory(userId) : [];
  const ownerId = process.env.OWNER_LINE_USER_ID;
  const owner = Boolean(userId && ownerId && userId === ownerId);
  const result = await askBrain(text, history, owner);
  if (!result.ok) {
    return result.reason === "unreachable" ? [textMessage(BRAIN_RESTING_TEXT)] : null;
  }
  if (userId) saveRound(userId, text, result.text);
  return [textMessage(result.text)];
}
