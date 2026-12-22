import crypto from "node:crypto";
import { logger } from "./logger";

const LINE_API_BASE = "https://api.line.me/v2/bot";

function getChannelAccessToken(): string {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token) {
    throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
  }
  return token;
}

function getChannelSecret(): string {
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) {
    throw new Error("LINE_CHANNEL_SECRET is not set");
  }
  return secret;
}

export function verifyLineSignature(rawBody: Buffer, signature: string | undefined): boolean {
  if (!signature) return false;

  const expected = crypto.createHmac("sha256", getChannelSecret()).update(rawBody).digest("base64");
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signature);

  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function replyMessage(replyToken: string, text: string): Promise<void> {
  await replyMessages(replyToken, [{ type: "text", text }]);
}

// 回傳 true 表示 LINE 有收下;false 表示被拒絕(最常見是 reply token 過期)。
// 以前失敗只記 log 就吞掉,呼叫端以為送成功了 — 現在把成敗交回去,
// 讓 webhook 在 reply 失敗時能改用 push 補送。
export async function replyMessages(replyToken: string, messages: unknown[]): Promise<boolean> {
  const res = await fetch(`${LINE_API_BASE}/message/reply`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getChannelAccessToken()}`,
    },
    body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) }),
  });

  if (!res.ok) {
    const body = await res.text();
    logger.error({ status: res.status, body }, "LINE reply message failed");
    return false;
  }
  return true;
}

// push 不吃 reply token,任何時候都能送,但會計入每月訊息額度,
// 只當 reply 失敗時的備援(例如 Render 免費層冷啟動超過 token 壽命)。
export async function pushMessages(to: string, messages: unknown[]): Promise<boolean> {
  const res = await fetch(`${LINE_API_BASE}/message/push`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getChannelAccessToken()}`,
    },
    body: JSON.stringify({ to, messages: messages.slice(0, 5) }),
  });

  if (!res.ok) {
    const body = await res.text();
    logger.error({ status: res.status, body }, "LINE push message failed");
    return false;
  }
  return true;
}

// ── Chat loading animation(「回覆中」提示) ─────────────────────
// 使用者傳訊後、機器人還在查資料/等本地腦的幾秒間,先在聊天室顯示
// loading 動畫,免得使用者以為官方帳號掛掉(2026-12-22 實機回報)。
// 官方規格:POST /v2/bot/chat/loading/start,body { chatId,
// loadingSeconds };loadingSeconds 為 5 的倍數、5~60 秒,僅 1:1 聊天
// (chatId = userId);機器人送出訊息或秒數到,動畫自動停。
// 純提示性質:失敗一律吞掉只記 log,不能影響真正的回覆流程。
export async function startChatLoading(chatId: string, loadingSeconds = 20): Promise<void> {
  try {
    const res = await fetch(`${LINE_API_BASE}/chat/loading/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getChannelAccessToken()}`,
      },
      body: JSON.stringify({ chatId, loadingSeconds }),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "LINE chat loading start rejected (ignored)");
    }
  } catch (err) {
    logger.warn({ err }, "LINE chat loading start failed (ignored)");
  }
}

// ── Webhook 事件去重 ────────────────────────────────────────────
// LINE 在投遞失敗/逾時時會重送同一個 webhook 事件(最常見:Render
// 免費層冷啟動太久,LINE 端先 timeout 就重投):重送的事件
// webhookEventId 相同、replyToken 換新。不擋下來,同一個事件會被
// 處理兩次,使用者收到兩則一模一樣的回覆(2026-12-22 實機截圖
// 實證:fallback 導引連送兩顆氣泡)。記憶體 Map + TTL 即可:
// 重送都發生在短時間內,程序重啟後 Map 清空也無妨。
const EVENT_DEDUP_TTL_MS = 10 * 60_000;

export function createEventDeduper(ttlMs: number = EVENT_DEDUP_TTL_MS) {
  const seen = new Map<string, number>();
  return {
    /** 回傳 true = 這個事件最近處理過,呼叫端應直接跳過。 */
    isDuplicate(eventId: string | undefined, now: number = Date.now()): boolean {
      if (!eventId) return false;
      if (seen.size > 1000) {
        for (const [id, t] of seen) {
          if (now - t > ttlMs) seen.delete(id);
        }
      }
      const t = seen.get(eventId);
      if (t !== undefined && now - t <= ttlMs) return true;
      seen.set(eventId, now);
      return false;
    },
  };
}

export const webhookEventDeduper = createEventDeduper();

export async function broadcastMessages(messages: unknown[]): Promise<void> {
  const res = await fetch(`${LINE_API_BASE}/message/broadcast`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getChannelAccessToken()}`,
    },
    body: JSON.stringify({ messages: messages.slice(0, 5) }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`LINE broadcast failed with status ${res.status}: ${body}`);
  }
}

export async function broadcastMessage(text: string): Promise<void> {
  await broadcastMessages([{ type: "text", text }]);
}

export interface LineUserProfile {
  displayName: string;
  pictureUrl?: string;
  statusMessage?: string;
}

// 查單一使用者的公開檔案（顯示名稱／頭像／狀態訊息）。
// 對方必須是好友（有加機器人）才查得到;查不到或非 200 一律回 null,不丟錯。
export async function getUserProfile(userId: string): Promise<LineUserProfile | null> {
  try {
    const res = await fetch(`${LINE_API_BASE}/profile/${userId}`, {
      headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      displayName?: string;
      pictureUrl?: string;
      statusMessage?: string;
    };
    if (!data.displayName) return null;
    return {
      displayName: data.displayName,
      pictureUrl: data.pictureUrl,
      statusMessage: data.statusMessage,
    };
  } catch {
    return null;
  }
}

export async function getFollowerInsight(dateStr: string): Promise<{ followers: number } | null> {
  const res = await fetch(`${LINE_API_BASE}/insight/followers?date=${dateStr}`, {
    headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
  });

  if (!res.ok) return null;

  const data = (await res.json()) as { status?: string; followers?: number };
  if (data.status !== "ready" || typeof data.followers !== "number") return null;

  return { followers: data.followers };
}

export async function getMessageQuota(): Promise<{ type: string; value?: number } | null> {
  const res = await fetch(`${LINE_API_BASE}/message/quota`, {
    headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
  });

  if (!res.ok) return null;
  return (await res.json()) as { type: string; value?: number };
}

export async function getQuotaConsumption(): Promise<{ totalUsage: number } | null> {
  const res = await fetch(`${LINE_API_BASE}/message/quota/consumption`, {
    headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
  });

  if (!res.ok) return null;
  return (await res.json()) as { totalUsage: number };
}

// 廣播前檢查配額,避免發到一半才被 LINE 拒絕。
// - 回傳 { exhausted: true } 表示已確定用完,呼叫端應直接拒絕這次廣播。
// - 配額 API 本身查不到時回傳 { exhausted: false }(fail-open):
//   寧可讓 LINE API 自己擋,也不要因為監控 API 故障就讓排程廣播全部停擺。
export async function checkBroadcastQuota(): Promise<{ exhausted: boolean; remaining: number | null }> {
  try {
    const [quota, consumption] = await Promise.all([getMessageQuota(), getQuotaConsumption()]);
    if (quota?.type !== "limited" || typeof quota.value !== "number") {
      return { exhausted: false, remaining: null };
    }
    const used = consumption?.totalUsage ?? 0;
    const remaining = quota.value - used;
    if (remaining <= 0) {
      logger.warn({ quota: quota.value, used }, "LINE broadcast quota exhausted");
      return { exhausted: true, remaining };
    }
    return { exhausted: false, remaining };
  } catch (err) {
    logger.warn({ err }, "Failed to check LINE broadcast quota, proceeding");
    return { exhausted: false, remaining: null };
  }
}

const LINE_DATA_BASE = "https://api-data.line.me/v2/bot";

export async function listRichMenus(): Promise<{ richMenuId: string }[]> {
  const res = await fetch(`${LINE_API_BASE}/richmenu/list`, {
    headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { richmenus?: { richMenuId: string }[] };
  return data.richmenus ?? [];
}

export async function deleteRichMenu(richMenuId: string): Promise<void> {
  await fetch(`${LINE_API_BASE}/richmenu/${richMenuId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
  });
}

export async function createRichMenu(richMenu: unknown): Promise<string> {
  const res = await fetch(`${LINE_API_BASE}/richmenu`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getChannelAccessToken()}`,
    },
    body: JSON.stringify(richMenu),
  });
  if (!res.ok) {
    throw new Error(`createRichMenu failed ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as { richMenuId: string };
  return data.richMenuId;
}

export async function uploadRichMenuImage(
  richMenuId: string,
  image: Buffer,
  contentType: "image/png" | "image/jpeg",
): Promise<void> {
  const res = await fetch(`${LINE_DATA_BASE}/richmenu/${richMenuId}/content`, {
    method: "POST",
    headers: {
      "Content-Type": contentType,
      Authorization: `Bearer ${getChannelAccessToken()}`,
    },
    body: new Uint8Array(image),
  });
  if (!res.ok) {
    throw new Error(`uploadRichMenuImage failed ${res.status}: ${await res.text()}`);
  }
}

export async function setDefaultRichMenu(richMenuId: string): Promise<void> {
  const res = await fetch(`${LINE_API_BASE}/user/all/richmenu/${richMenuId}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getChannelAccessToken()}` },
  });
  if (!res.ok) {
    throw new Error(`setDefaultRichMenu failed ${res.status}: ${await res.text()}`);
  }
}
