import { Router, type IRouter, type Request } from "express";
import type { Logger } from "pino";
import { verifyLineSignature, replyMessages, pushMessages, startChatLoading, webhookEventDeduper } from "../lib/line";
import { routeMessage, routePostback, routeLocation, mainMenu } from "../lib/services/router";
import { handleVoiceMessage } from "../lib/services/voice";
import { charactersWelcome } from "../lib/services/characters";
import { stockUpdate } from "../lib/services/stock";
import { ensureProfile, DEFAULT_PROFILE } from "./profile";
import { recordLineUser } from "../lib/services/user-registry";

const router: IRouter = Router();

interface LineWebhookEvent {
  type: string;
  replyToken?: string;
  webhookEventId?: string;
  deliveryContext?: { isRedelivery?: boolean };
  source?: { type?: string; userId?: string };
  message?: { type: string; id?: string; text?: string; latitude?: number; longitude?: number; address?: string };
  postback?: { data?: string };
}

// reply token 只有約 1 分鐘壽命,單一事件的處理預算壓在 50 秒,
// 超時就回一句話,不要讓使用者空等、也不要讓後面的事件跟著過期。
const EVENT_TIMEOUT_MS = 50_000;
// 語音:下載音檔 + STT 轉寫本身就允許到 50 秒,再加上轉完文字後的查詢,
// 預算給寬一點;真的拖過 reply token 壽命,deliver 會自動改走 push 補送。
const VOICE_TIMEOUT_MS = 100_000;
const FALLBACK_TEXT = "查詢逾時或服務暫時異常,請再試一次 🙏";

// 上次成功抓到的 profile:DB 短暫故障時用舊值繼續跑,
// 連一次都沒成功過才退回程式內建預設值,不要因為 profile 抓不到就整批丟掉。
type ProfileCtx = typeof DEFAULT_PROFILE;
let lastKnownProfile: ProfileCtx = DEFAULT_PROFILE;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

// 先用 reply 送;被 LINE 拒絕(最常見:Render 免費層冷啟動太久、
// reply token 已過期)就改用 push 把同一批訊息補送給使用者本人。
// push 會計入每月訊息額度,所以只在 reply 失敗時才用。
async function deliver(
  replyToken: string,
  userId: string | undefined,
  messages: unknown[],
  log: Logger,
): Promise<void> {
  const ok = await replyMessages(replyToken, messages);
  if (ok) {
    log.info("reply sent");
    return;
  }
  if (!userId) {
    log.error("reply failed and no userId for push fallback");
    return;
  }
  const pushed = await pushMessages(userId, messages);
  log.info({ pushed }, "reply failed, push fallback attempted");
}

// 哪些事件會觸發回覆(值得先亮「回覆中」動畫):文字/語音/位置訊息
// 與 postback。貼圖等不會回覆的事件亮了動畫只會空轉,不列入。
function triggersReply(event: LineWebhookEvent): boolean {
  if (event.type === "postback") return Boolean(event.postback?.data);
  if (event.type !== "message" || !event.message) return false;
  return event.message.type === "text" || event.message.type === "audio" || event.message.type === "location";
}

async function handleEvent(event: LineWebhookEvent, ctx: ProfileCtx, log: Logger): Promise<void> {
  if (!event.replyToken) return;
  // LINE 重送的同一個事件(webhookEventId 相同)直接跳過,不然使用者
  // 會收到兩則一模一樣的回覆(見 line.ts createEventDeduper 的說明)。
  if (webhookEventDeduper.isDuplicate(event.webhookEventId)) {
    log.info(
      { webhookEventId: event.webhookEventId, redelivery: event.deliveryContext?.isRedelivery },
      "duplicate webhook event skipped",
    );
    return;
  }
  const replyToken = event.replyToken;
  const userId = event.source?.userId;
  try {
    if (event.type === "follow") {
      // 加好友 → 人偶開場大圖 + bento 主選單先用 reply 秒送。
      // 「即時快報」stockUpdate() 要現查外部股價,以前跟歡迎訊息綁在同一個
      // reply 裡,查太久會拖到整個回覆逾時;改成移出關鍵路徑:先送歡迎,
      // 股價查到再用 push 補送,逾時或失敗就跳過,不擋新好友的第一則回覆。
      const base = [...charactersWelcome(ctx.websiteUrl), ...mainMenu(ctx.botName, ctx.websiteUrl)];
      await deliver(replyToken, userId, base, log);
      if (userId) {
        try {
          const stock = await withTimeout(stockUpdate(), EVENT_TIMEOUT_MS);
          if (stock) {
            const pushed = await pushMessages(userId, [stock]);
            log.info({ pushed }, "follow stock update pushed");
          }
        } catch (err) {
          log.warn({ err }, "follow stock update skipped");
        }
      }
      return;
    }
    // 先亮「回覆中」動畫(fire-and-forget,不 await、不擋主流程):
    // 慢查詢與本地腦要等幾秒才有回覆,沒動靜使用者會以為帳號掛掉。
    // 僅 1:1 聊天(source.type === "user");群組不支援,跳過。
    // follow 歡迎訊息是秒回,已在上面處理完,不需要動畫。
    if (userId && event.source?.type === "user" && triggersReply(event)) {
      void startChatLoading(userId);
    }
    let messages: unknown[] | null | undefined;
    if (event.type === "message" && event.message?.type === "text") {
      const text = event.message.text ?? "";
      const t0 = Date.now();
      log.info({ text, len: text.length }, "routing text");
      messages = await withTimeout(routeMessage(text, ctx, userId), EVENT_TIMEOUT_MS);
      log.info({ ms: Date.now() - t0, msgs: messages?.length ?? 0 }, "routed, sending reply");
    } else if (event.type === "message" && event.message?.type === "audio" && event.message.id) {
      // 語音訊息 → 下載音檔送桌機 STT 轉文字,轉出的文字當打字訊息走既有 router。
      const t0 = Date.now();
      log.info({ messageId: event.message.id }, "routing voice message");
      messages = await withTimeout(handleVoiceMessage(event.message.id, ctx, userId), VOICE_TIMEOUT_MS);
      log.info({ ms: Date.now() - t0, msgs: messages?.length ?? 0 }, "voice routed, sending reply");
    } else if (
      event.type === "message" &&
      event.message?.type === "location" &&
      typeof event.message.latitude === "number" &&
      typeof event.message.longitude === "number"
    ) {
      // 位置訊息 → 存成問路起點 + 回附近車站(routeLocation 內處理),
      // 同時附查附近全家友善食光逐店庫存。
      messages = await withTimeout(
        routeLocation(event.message.latitude, event.message.longitude, userId, event.message.address),
        EVENT_TIMEOUT_MS,
      );
    } else if (event.type === "postback" && event.postback?.data) {
      messages = await withTimeout(routePostback(event.postback.data, ctx), EVENT_TIMEOUT_MS);
    } else {
      return;
    }

    if (!messages) {
      // 逾時:至少回一句話,不要靜悄悄沒反應。
      await deliver(replyToken, userId, [{ type: "text", text: FALLBACK_TEXT }], log);
      return;
    }
    await deliver(replyToken, userId, messages, log);
  } catch (err) {
    // 一個 event 失敗不能影響其他 events;失敗時也盡量回一句話。
    // reply token 過期時 deliver 會自動改走 push 補送。
    log.error({ err, type: event.type }, "event handler failed");
    try {
      await deliver(replyToken, userId, [{ type: "text", text: FALLBACK_TEXT }], log);
    } catch {
      // 備援回覆也失敗就真的沒辦法了,log 已經記了。
    }
  }
}

async function handleWebhookEvents(req: Request): Promise<void> {
  const log = req.log.child({ route: "line-webhook" });
  const events = Array.isArray((req.body as { events?: unknown[] })?.events)
    ? (req.body as { events: LineWebhookEvent[] }).events
    : [];
  if (events.length === 0) {
    log.warn("no events in payload");
    return;
  }
  log.info({ count: events.length }, "processing webhook events");

  let profile = lastKnownProfile;
  try {
    const fresh = await ensureProfile();
    profile = {
      botName: fresh.botName,
      introMessage: fresh.introMessage,
      websiteUrl: fresh.websiteUrl,
    };
    lastKnownProfile = profile;
  } catch (err) {
    log.warn({ err }, "ensureProfile failed, using last known profile");
  }
  const ctx = {
    botName: profile.botName,
    introMessage: profile.introMessage,
    websiteUrl: profile.websiteUrl,
  };

  // 平行處理:循序 await 會讓後面的事件等前面的慢查詢,
  // 拖到 reply token 過期。allSettled 保證單一事件失敗不影響其他。
  // 同時把有互動的人記進好友名單（best-effort，與回覆平行、不互相影響）：
  // LINE 不給未認證帳號完整追蹤名單，只能靠事件逐筆累積。
  const RECORDABLE = new Set(["follow", "unfollow", "message", "postback"]);
  await Promise.allSettled(
    events.flatMap((event) => {
      const tasks: Promise<void>[] = [handleEvent(event, ctx, log)];
      const uid = event.source?.userId;
      if (uid && RECORDABLE.has(event.type)) {
        tasks.push(recordLineUser(uid, event.type, log));
      }
      return tasks;
    }),
  );
}

// LINE Developers Console 的「Verify」按鈕會送 **GET**(空 body、空簽章)來測試 webhook。
// 沒有這個 handler,按下去只會顯示 Failed(其實 webhook 本身是好的)。
router.get("/line/webhook", (_req, res) => {
  res.status(200).json({ ok: true });
});

router.post("/line/webhook", (req, res) => {
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  const signature = req.header("x-line-signature");

  // 空的 POST 也是 LINE 的驗證 ping → 回 200,但不放行任何事件
  if (!rawBody || rawBody.length === 0) {
    res.status(200).json({ ok: true });
    return;
  }

  if (!verifyLineSignature(rawBody, signature)) {
    res.status(401).json({ error: "Invalid signature" });
    return;
  }

  res.status(200).json({});

  void handleWebhookEvents(req).catch((err: unknown) => {
    req.log.error({ err }, "Failed to process LINE webhook events");
  });
});

export default router;
