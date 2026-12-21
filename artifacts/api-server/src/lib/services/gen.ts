import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";

// ════════════════════════════════════════════════════════════════════════
// 桌機生成服務(共用底層)— 畫圖(draw.ts)與做影片(video.ts)的共用客戶端。
// ────────────────────────────────────────────────────────────────────────
// 生成服務跑在使用者桌機(ComfyUI 本地生成,免費、不耗雲端額度),經
// GEN_API_URL 指向的基底網址呼叫:
//   POST {GEN_API_URL}/jobs        body {"kind":"image"|"video","text":題材}
//   GET  {GEN_API_URL}/jobs/{id}   查狀態(done 時帶 file 檔名)
//   GET  {GEN_API_URL}/files/{檔名} 成品公開網址(LINE 伺服器來抓,不帶密鑰,
//                                  檔名是不可猜的 uuid)
// 標頭 X-Gen-Secret 帶共用密鑰(查狀態/送單用)。
//
// 需要的環境變數(缺任一 → 畫圖/影片功能自動停用,不影響 bot 其他功能):
//   GEN_API_URL / GEN_SECRET
//   設定方式見 OPERATIONS.md「畫圖與做影片功能」。
//
// 生成是慢工(圖約 1~2 分鐘、影片約 5~15 分鐘,桌機忙時更久),reply
// token 1 分鐘就過期,所以流程是:router 先 reply「生成中」,這裡的
// 背景工作輪詢到完成後改用 push 把成品送給使用者本人(比照 cwa.ts
// watcher 的 dynamic import 寫法,不要在 service 層頂層 import
// ../line,以免 pino 依賴被 esbuild 測試打包拉進來)。
// ════════════════════════════════════════════════════════════════════════

export const GEN_NOT_CONFIGURED_IMAGE_TEXT = "畫圖功能還沒完成設定(缺桌機生成服務),暫時畫不了 🙏";
export const GEN_NOT_CONFIGURED_VIDEO_TEXT = "做影片功能還沒完成設定(缺桌機生成服務),暫時做不了 🙏";
export const GEN_UNREACHABLE_IMAGE_TEXT = "畫圖服務休息中(桌機沒開或生成服務沒啟動),這張沒畫成 🙏 等桌機開了再叫我畫一次";
export const GEN_UNREACHABLE_VIDEO_TEXT = "影片服務休息中(桌機沒開或生成服務沒啟動),這支沒做成 🙏 等桌機開了再叫我做一次";
export const GEN_FAILED_IMAGE_TEXT = "這張畫失敗了 🙏 換個題材再試一次看看";
export const GEN_FAILED_VIDEO_TEXT = "這支影片做失敗了 🙏 換個題材再試一次看看";

export function isGenEnabled(): boolean {
  return Boolean(process.env.GEN_API_URL && process.env.GEN_SECRET);
}

function genBase(): string {
  return (process.env.GEN_API_URL ?? "").replace(/\/$/, "");
}

/** 成品檔的公開網址(LINE 圖片/影片訊息的 originalContentUrl)。 */
export function genFileUrl(file: string): string {
  return `${genBase()}/files/${file}`;
}

/** 預覽圖網址:桌機服務在成品旁邊固定產生 <jobId>_prev.jpg。 */
export function genPreviewUrl(file: string): string {
  const stem = file.replace(/\.[^.]+$/, "");
  return `${genBase()}/files/${stem}_prev.jpg`;
}

export type GenKind = "image" | "video";

export interface GenJobStatus {
  state: "queued" | "running" | "done" | "error";
  file?: string;
  error?: string;
  elapsedSec?: number;
}

type SubmitResult = { ok: true; jobId: string } | { ok: false; reason: "unreachable" | "failed" };

const SUBMIT_TIMEOUT_MS = 20_000;
const POLL_TIMEOUT_MS = 15_000;
// 背景輪詢間隔;測試可用 env 縮短,正式環境不要設。
const POLL_INTERVAL_MS = Math.max(50, Number(process.env.GEN_POLL_MS) || 8_000);
// 輪詢總預算:圖 15 分鐘、影片 45 分鐘(桌機與其他工作共用 GPU 時會變慢)。
const IMAGE_BUDGET_MS = 15 * 60_000;
// 影片預算給得寬:全尺寸 Wan 在 GPU 被本地腦 Strata 共用時實測非常慢
// (縮小版 1/20 規格就要 ~8 分鐘),45 分鐘常常等不到;給 90 分鐘,
// 等不到才回報失敗,不要讓明明會好的成品被預算砍掉。
const VIDEO_BUDGET_MS = 90 * 60_000;

function isGatewayDead(status: number): boolean {
  // Funnel/代理還活著、但桌機生成服務已死時會回 502/503/504 → 「服務休息中」
  return status === 502 || status === 503 || status === 504;
}

/** 送一張生成單去桌機;失敗不丟例外,用 reason 區分連不上/失敗。 */
export async function submitGenJob(kind: GenKind, text: string): Promise<SubmitResult> {
  const url = genBase();
  const secret = process.env.GEN_SECRET;
  if (!url || !secret) return { ok: false, reason: "failed" };
  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${url}/jobs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gen-Secret": secret },
        body: JSON.stringify({ kind, text }),
      },
      SUBMIT_TIMEOUT_MS,
    );
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return { ok: false, reason: "failed" };
    return { ok: false, reason: "unreachable" };
  }
  if (!res.ok) {
    return { ok: false, reason: isGatewayDead(res.status) ? "unreachable" : "failed" };
  }
  try {
    const data = (await res.json()) as { job_id?: unknown };
    const jobId = typeof data.job_id === "string" ? data.job_id : "";
    if (!jobId) return { ok: false, reason: "failed" };
    return { ok: true, jobId };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** 查一張單的狀態;查不到/壞掉回 null(背景輪詢會自己決定要不要放棄)。 */
export async function pollGenJob(jobId: string): Promise<GenJobStatus | null> {
  const url = genBase();
  const secret = process.env.GEN_SECRET;
  if (!url || !secret) return null;
  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${url}/jobs/${jobId}`,
      { headers: { "X-Gen-Secret": secret } },
      POLL_TIMEOUT_MS,
    );
  } catch {
    return null;
  }
  if (!res.ok) return null;
  try {
    const data = (await res.json()) as {
      state?: unknown;
      file?: unknown;
      error?: unknown;
      elapsed_sec?: unknown;
    };
    const state = data.state;
    if (state !== "queued" && state !== "running" && state !== "done" && state !== "error") return null;
    return {
      state,
      file: typeof data.file === "string" ? data.file : undefined,
      error: typeof data.error === "string" ? data.error : undefined,
      elapsedSec: typeof data.elapsed_sec === "number" ? data.elapsed_sec : undefined,
    };
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pushTo(userId: string, messages: LineMessage[]): Promise<void> {
  try {
    const { pushMessages } = await import("../line");
    await pushMessages(userId, messages);
  } catch (err) {
    try {
      const { logger } = await import("../logger");
      logger.warn({ err }, "gen: push failed");
    } catch {
      /* log 也掛了就算了,背景工作不要把程序弄崩 */
    }
  }
}

function mediaMessage(kind: GenKind, file: string): LineMessage {
  const url = genFileUrl(file);
  const preview = genPreviewUrl(file);
  return kind === "image"
    ? { type: "image", originalContentUrl: url, previewImageUrl: preview }
    : { type: "video", originalContentUrl: url, previewImageUrl: preview };
}

/**
 * 背景生成工作(fire-and-forget,呼叫端不要 await):
 * 送單 → 輪詢 → 完成 push 成品圖/影片 + 一句說明;連不上 push
 * 「服務休息中」;失敗/逾時 push 失敗訊息。沒有 userId 就整段跳過
 * (push 不出去,成品沒人收)。
 */
export function startGenJob(kind: GenKind, userId: string | undefined, subject: string): void {
  if (!userId || !isGenEnabled()) return;
  const unreachableText = kind === "image" ? GEN_UNREACHABLE_IMAGE_TEXT : GEN_UNREACHABLE_VIDEO_TEXT;
  const failedText = kind === "image" ? GEN_FAILED_IMAGE_TEXT : GEN_FAILED_VIDEO_TEXT;
  void (async () => {
    const submitted = await submitGenJob(kind, subject);
    if (!submitted.ok) {
      await pushTo(userId, [textMessage(submitted.reason === "unreachable" ? unreachableText : failedText)]);
      return;
    }
    const budget = kind === "image" ? IMAGE_BUDGET_MS : VIDEO_BUDGET_MS;
    const deadline = Date.now() + budget;
    let nullStreak = 0;
    while (Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      const status = await pollGenJob(submitted.jobId);
      if (!status) {
        // 偶發查不到先忍耐;連續 10 次(約 80 秒)都查不到才當服務死掉
        nullStreak += 1;
        if (nullStreak >= 10) {
          await pushTo(userId, [textMessage(unreachableText)]);
          return;
        }
        continue;
      }
      nullStreak = 0;
      if (status.state === "done" && status.file) {
        const caption =
          kind === "image" ? `🎨 畫好了!「${subject}」` : `🎬 做好了!「${subject}」`;
        await pushTo(userId, [mediaMessage(kind, status.file), textMessage(caption)]);
        return;
      }
      if (status.state === "error") {
        // 桌機 ComfyUI 沒開是服務環境問題,歸「休息中」讓使用者知道等桌機
        const msg = status.error === "comfy_down" ? unreachableText : failedText;
        await pushTo(userId, [textMessage(msg)]);
        return;
      }
    }
    await pushTo(userId, [textMessage(failedText)]);
  })();
}
