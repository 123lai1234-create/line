import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { routeMessage } from "./router";

// ════════════════════════════════════════════════════════════════════════
// 語音訊息 — 使用者傳語音 → 下載音檔 → 送桌機 STT 服務轉文字 →
// 轉出的文字當成打字訊息走既有 router(routeMessage),回覆完全一致。
// ────────────────────────────────────────────────────────────────────────
// STT 服務跑在使用者桌機(本地 whisper,免費、不耗雲端額度),經
// VOICE_STT_URL 指向的完整網址呼叫(POST /transcribe,body = m4a 原始
// bytes,標頭 X-Voice-Secret 帶共用密鑰),回應 JSON {"text": "..."}。
//
// 需要的環境變數(缺任一 → 功能自動停用,不影響 bot 其他功能):
//   VOICE_STT_URL / VOICE_STT_SECRET
//   設定方式見 OPERATIONS.md「語音訊息功能」。
//
// 錯誤分兩種,文案不要混用:
//   - 服務連不上(桌機關機/網路不通/Funnel 回 502/503/504) → 「語音服務休息中…」
//   - 連上了但轉不出來(失敗/逾時/空字串)、音檔下載失敗 → 「我聽不清楚…」
// ════════════════════════════════════════════════════════════════════════

const STT_TIMEOUT_MS = 50_000;

export const VOICE_NOT_CONFIGURED_TEXT = "語音功能還沒設定好，請先用打字查詢";
export const VOICE_UNCLEAR_TEXT = "我聽不清楚，請再說一次，或用打字給我";
export const VOICE_UNREACHABLE_TEXT = "語音服務休息中（桌機沒開），請先用打字查詢";

export function isVoiceEnabled(): boolean {
  return Boolean(process.env.VOICE_STT_URL && process.env.VOICE_STT_SECRET);
}

const LINE_CONTENT_BASE = "https://api-data.line.me/v2/bot/message";
const DOWNLOAD_TIMEOUT_MS = 15_000;

/**
 * 下載使用者傳來的語音檔(m4a):
 * GET https://api-data.line.me/v2/bot/message/{messageId}/content
 * (比照其他 service 自己讀 env、自己打 HTTP 的模式,不依賴 lib/line,
 * 免得把 pino 等 route 層依賴拉進 service 層。)
 * 失敗(非 200、網路錯誤、token 未設定)一律回 null,不丟例外。
 */
export async function downloadVoiceAudio(messageId: string): Promise<Buffer | null> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token) return null;
  try {
    const res = await fetchWithTimeout(
      `${LINE_CONTENT_BASE}/${messageId}/content`,
      { headers: { Authorization: `Bearer ${token}` } },
      DOWNLOAD_TIMEOUT_MS,
    );
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export type SttResult = { ok: true; text: string } | { ok: false; reason: "unreachable" | "failed" };

/** 把音檔送去 STT 服務轉文字;失敗不丟例外,用 reason 區分連不上/轉失敗。 */
export async function transcribeAudio(audio: Buffer): Promise<SttResult> {
  const url = process.env.VOICE_STT_URL;
  const secret = process.env.VOICE_STT_SECRET;
  if (!url || !secret) return { ok: false, reason: "failed" };
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "audio/mp4", "X-Voice-Secret": secret },
        body: new Uint8Array(audio),
      },
      STT_TIMEOUT_MS,
    );
  } catch (err) {
    // 逾時(AbortError)算轉寫失敗;其餘(連不上、DNS、連線被拒)算服務休息中。
    if (err instanceof Error && err.name === "AbortError") return { ok: false, reason: "failed" };
    return { ok: false, reason: "unreachable" };
  }
  if (!res.ok) {
    // Funnel/代理還活著、但後端 STT 服務已死時會回 502/503/504:這是「服務休息中」,
    // 不是使用者說不清楚(2026-12-20 實證:STT 被視窗關閉事件殺掉、Funnel 回 502,
    // 舊邏輯歸成 failed → 誤報「我聽不清楚」,誤導診斷方向)。
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return { ok: false, reason: "unreachable" };
    }
    return { ok: false, reason: "failed" };
  }
  try {
    const data = (await res.json()) as { text?: unknown };
    const text = typeof data.text === "string" ? data.text.trim() : "";
    if (!text) return { ok: false, reason: "failed" };
    return { ok: true, text };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export interface VoiceRouteContext {
  botName: string;
  introMessage: string;
  websiteUrl: string;
}

/**
 * 語音訊息的完整處理:檢查設定 → 下載音檔 → 轉文字 → 走既有 router。
 * 回傳的訊息陣列由 webhook 用既有 deliver(reply 失敗改 push 補送)送出。
 */
export async function handleVoiceMessage(
  messageId: string,
  ctx: VoiceRouteContext,
  userId?: string,
): Promise<LineMessage[]> {
  if (!isVoiceEnabled()) {
    return [textMessage(VOICE_NOT_CONFIGURED_TEXT)];
  }
  const audio = await downloadVoiceAudio(messageId);
  if (!audio) {
    return [textMessage(VOICE_UNCLEAR_TEXT)];
  }
  const stt = await transcribeAudio(audio);
  if (!stt.ok) {
    return [textMessage(stt.reason === "unreachable" ? VOICE_UNREACHABLE_TEXT : VOICE_UNCLEAR_TEXT)];
  }
  return routeMessage(stt.text, ctx, userId, "voice");
}
