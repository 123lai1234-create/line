import { textMessage, type LineMessage } from "./flex";
import { isGenEnabled, startGenJob, GEN_NOT_CONFIGURED_VIDEO_TEXT } from "./gen";

// ════════════════════════════════════════════════════════════════════════
// 做影片 — 使用者傳「做影片 …」→ 桌機先用 ComfyUI 畫一張圖,再用
// Wan2.2 圖生影片讓它動起來 → 完成後 push 影片回 LINE(底層在 gen.ts)。
// ────────────────────────────────────────────────────────────────────────
// 這是「下單式」功能:一支約 4 秒的短片要跑好幾分鐘(桌機 GPU 跟其他
// 工作共用時更久),先 reply「接單了,約 5~15 分鐘」,成品 push 回來。
// 文案照實寫時間,不要假裝即時。
//
// 觸發句型(一定要有「做/生成/製作/拍」等動詞 + 影片):
//   「做影片 貓在營火邊」「生成影片 海邊日落」「把這張圖做成影片」
// 純「影片」二字不接 — 那是既有「音樂欣賞」的 MV 入口(在 router 裡
// 排在本功能之後,本功能只攔帶動詞的句型,不會搶走)。
//
// 需要 GEN_API_URL / GEN_SECRET(見 gen.ts),缺任一自動停用。
// ════════════════════════════════════════════════════════════════════════

export const VIDEO_GUIDE_TEXT =
  "想做什麼影片?這樣跟我說就會做:\n・做影片 柯基在營火邊搖尾巴\n・生成影片 海邊日落,海浪慢慢拍上岸\n(先畫一張圖再讓它動起來,約 10~30 分鐘,桌機忙的時候會更久,做好直接傳給你)";

export function isVideoEnabled(): boolean {
  return isGenEnabled();
}

export interface VideoIntent {
  subject: string;
}

function cleanSubject(s: string): string {
  return s.replace(/^[\s:：、，,]+/, "").replace(/[。!！?？]+$/, "").trim();
}

/** 訊息裡有沒有做影片意圖(有 → 就算沒題材也要回覆說明)。 */
export function hasVideoKeyword(raw: string): boolean {
  const text = (raw ?? "").trim();
  if (/(做|生成|製作|拍攝|拍)(一段|一支|個)?影片/.test(text)) return true;
  if (/(做成|變成|生成)影片/.test(text)) return true;
  return false;
}

/**
 * 解析做影片意圖。認得的句型:
 *   「做影片 X」「生成影片 X」「做一支影片 X」「幫我做影片 X」
 *   「X 做成影片」(題材在前面)
 * 只有關鍵字、沒有題材 → 回 null,router 改回範例說明。
 */
export function parseVideoIntent(raw: string): VideoIntent | null {
  const text = (raw ?? "").trim();
  if (!text) return null;

  // 「X 做成影片」句型:題材在動詞前面
  const tail = text.match(/^(.+?)(?:做成|變成)影片[。!！?？]*$/);
  if (tail) {
    const subject = cleanSubject(tail[1]);
    if (subject) return { subject };
  }

  const head = text.match(
    /^(?:請)?(?:幫我)?(?:做|生成|製作|拍攝|拍)(?:一段|一支|個)?影片[\s:：、]*(.*)$/,
  );
  if (head) {
    const subject = cleanSubject(head[1] ?? "");
    if (subject) return { subject };
  }
  return null;
}

/**
 * 做影片回覆:先回「接單了」給 router 用 reply 送出,同時啟動 gen.ts
 * 的背景工作(送單→輪詢→push 成品)。沒有 userId 時 push 不出去,
 * 直接說明無法回傳,不要白白生成。
 */
export async function videoReply(intent: VideoIntent, userId?: string): Promise<LineMessage[]> {
  if (!isVideoEnabled()) {
    return [textMessage(GEN_NOT_CONFIGURED_VIDEO_TEXT)];
  }
  if (!userId) {
    return [textMessage("做影片要知道要傳給誰 🙏 請在一對一聊天裡叫我做影片")];
  }
  startGenJob("video", userId, intent.subject);
  return [
    textMessage(
      `🎬 接單了!我來做「${intent.subject}」的影片\n(先畫一張圖再讓它動起來,約 10~30 分鐘,桌機正忙著別的事時會更久,做好會直接傳給你,不用等在這裡)`,
    ),
  ];
}
