import { textMessage, type LineMessage } from "./flex";
import { isGenEnabled, startGenJob, GEN_NOT_CONFIGURED_IMAGE_TEXT } from "./gen";

// ════════════════════════════════════════════════════════════════════════
// 畫圖 — 使用者傳「畫 …」→ 桌機 ComfyUI(Animagine XL)本地生圖 →
// 完成後 push 圖片回 LINE(底層在 gen.ts)。
// ────────────────────────────────────────────────────────────────────────
// 觸發句型(句首為主,避免誤搶別人的話):
//   「畫一隻貓」「畫圖 貓」「幫我畫 營火邊的柯基」「生圖 巫師」
//   「畫一張 台北101 的夜景」
// 「畫」是常用字(計畫/畫面/畫家),所以:
//   - 裸「畫」只認句首 + 分隔符,或句首 + 非「畫X」複合詞開頭的題材;
//   - 量詞句型(畫一張/畫一隻/畫一個…)可以在句中出現(例「我想畫一隻貓」)。
// 生成要 1~2 分鐘,先 reply「正在畫」,成品由 gen.ts 背景工作 push。
//
// 需要 GEN_API_URL / GEN_SECRET(見 gen.ts),缺任一自動停用。
// ════════════════════════════════════════════════════════════════════════

export const DRAW_GUIDE_TEXT =
  "想畫什麼?這樣跟我說就會畫:\n・畫一隻在營火邊的柯基\n・畫圖 未來城市的夜景\n・幫我畫 穿西裝的吸血鬼\n(桌機本地生成,約 1~2 分鐘,畫好直接傳給你)";

export function isDrawEnabled(): boolean {
  return isGenEnabled();
}

export interface DrawIntent {
  subject: string;
}

// 「畫」開頭的複合詞,不是叫我畫圖(畫面/畫布/畫家/畫作…)
const NOT_DRAW_HEADS = ["面", "布", "家", "作", "冊", "報", "框", "廊", "展", "筆", "紙", "板", "布景"];

function cleanSubject(s: string): string {
  return s.replace(/^[\s:：、，,]+/, "").replace(/[。!！?？]+$/, "").trim();
}

/** 訊息裡有沒有畫圖意圖(有 → 就算沒題材也要回覆說明)。 */
export function hasDrawKeyword(raw: string): boolean {
  const text = (raw ?? "").trim();
  if (/^(請)?(幫我)?(畫圖|畫畫|生圖|生成圖片|生成圖|出圖)/.test(text)) return true;
  if (/(畫一張|畫一幅|畫一隻|畫一個|畫一頭|畫一朵|畫一台|畫一輛)/.test(text)) return true;
  if (/^畫/.test(text)) {
    const rest = text.slice(1);
    if (!NOT_DRAW_HEADS.some((h) => rest.startsWith(h))) return true;
  }
  return false;
}

/**
 * 解析畫圖意圖。認得的句型:
 *   「畫一隻貓」「畫圖：貓」「幫我畫 貓」「生圖 貓」
 *   「我想畫一隻貓」(量詞句型在句中)
 * 只有關鍵字、沒有題材 → 回 null,router 改回範例說明。
 */
export function parseDrawIntent(raw: string): DrawIntent | null {
  const text = (raw ?? "").trim();
  if (!text) return null;

  // 量詞句型(句中也可以):畫一張/畫一隻/… 後面接題材
  const measure = text.match(/(畫一張|畫一幅|畫一隻|畫一個|畫一頭|畫一朵|畫一台|畫一輛)[\s:：、]*(.+)$/);
  if (measure) {
    const subject = cleanSubject(measure[2]);
    if (subject) return { subject };
  }

  // 句首動詞句型
  const head = text.match(/^(?:請)?(?:幫我)?(畫圖|畫畫|生圖|生成圖片|生成圖|出圖|畫)[\s:：、]*(.*)$/);
  if (head) {
    const verb = head[1];
    const rest = head[2] ?? "";
    if (verb === "畫" && NOT_DRAW_HEADS.some((h) => rest.startsWith(h))) return null;
    const subject = cleanSubject(rest);
    if (subject) return { subject };
  }
  return null;
}

/**
 * 畫圖回覆:先回「正在畫」給 router 用 reply 送出,同時啟動 gen.ts 的
 * 背景工作(送單→輪詢→push 成品)。沒有 userId 時 push 不出去,直接
 * 說明無法回傳,不要白白生成。
 */
export async function drawReply(intent: DrawIntent, userId?: string): Promise<LineMessage[]> {
  if (!isDrawEnabled()) {
    return [textMessage(GEN_NOT_CONFIGURED_IMAGE_TEXT)];
  }
  if (!userId) {
    return [textMessage("畫圖要知道要傳給誰 🙏 請在一對一聊天裡叫我畫圖")];
  }
  startGenJob("image", userId, intent.subject);
  return [
    textMessage(
      `🎨 收到!我來畫「${intent.subject}」\n(桌機本地生成,約 1~2 分鐘,畫好會直接傳給你,不用等在這裡)`,
    ),
  ];
}
