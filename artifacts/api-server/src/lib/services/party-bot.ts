import { textMessage, linkButton, type LineMessage } from "./flex";
import {
  listPublicEvents,
  getEventByCode,
  joinEvent,
  formatNeed,
  formatWhen,
  needBadges,
  PARTY_TYPE_LABELS,
  type PartyEventWithJoins,
} from "./party";

// ════════════════════════════════════════════════════════════════════════
// 揪團 × LINE 機器人整合（不說小幫手的聊天入口）
// ────────────────────────────────────────────────────────────────────────
// - 使用者傳「揪團」→ Flex carousel 列出目前缺人的團（open、未過期、
//   未額滿，上限 10 張），卡片上有「加入」（postback）與「看詳情」
//   （開 /g/:code 網頁）兩顆鈕。
// - 加入走 postback `s=party&act=join&code=<短碼>`（router.ts 的
//   routePostback 接），身分用 webhook 事件的 source.userId，顯示名
//   向 LINE profile API 查（lib/line 的 getUserProfile）；寫入一律
//   走 services/party.ts 的 joinEvent，不另寫 SQL，冪等/滿團/截止
//   的判定也都在 service 裡。
// - 有人加入成功 → push 通知站主本人（OWNER_LINE_USER_ID，認定方式
//   比照 calendar.ts isCalendarOwner）；push 走 cwa.ts /
//   mt5-alerts.ts 的 service 層慣例（動態 import lib/line），失敗
//   只記一行 JSON log，不影響加入主流程。
// - 開團仍是站主專屬（/party-admin），聊天裡只有查團與加入。
//
// log 規矩：services 層不 import pino，用 console.warn 打一行 JSON。
// ════════════════════════════════════════════════════════════════════════

function partyBotLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "party-bot", ...fields }));
}

/**
 * lib/line 一律動態 import（比照 cwa.ts / mt5-alerts.ts 的 service 層
 * 慣例）：不在載入期相依，避免 lib/line→logger(pino) 被拉進
 * router.ts 的模組圖，弄壞不 external pino 的既有打包測試。
 */
function lineApi(): Promise<typeof import("../line")> {
  return import("../line");
}

/** 機器人自己的公開網址（/g 連結用），比照 characters.ts 的 PUBLIC_URL 慣例。 */
export function partyPublicBaseUrl(): string {
  return (process.env.PUBLIC_URL || "https://line-bot-api-sxhz.onrender.com").replace(/\/+$/, "");
}

/** 「揪團」關鍵字：訊息含這兩個字就進揪團列表（router 的 hasXKeyword 慣例）。 */
export function hasPartyKeyword(text: string): boolean {
  return text.includes("揪團");
}

const MAX_CARDS = 10;

function partyBubble(ev: PartyEventWithJoins, baseUrl: string): LineMessage {
  const place = ev.city ? `${ev.city}・${ev.venue}` : ev.venue;
  const lines: LineMessage[] = [
    { type: "text", text: PARTY_TYPE_LABELS[ev.type], size: "xs", weight: "bold", color: "#0EA5E9" },
    { type: "text", text: `《${ev.title}》`, size: "xl", weight: "bold", color: "#0F172A", margin: "sm", wrap: true },
    { type: "text", text: `🗓 ${formatWhen(ev.startsAt)}`, size: "sm", color: "#334155", margin: "md", wrap: true },
    { type: "text", text: `📍 ${place}`, size: "sm", color: "#334155", margin: "xs", wrap: true },
    {
      type: "text",
      text: `👥 目前 ${ev.headcount}/${ev.seatsTotal} 人・還缺 ${ev.spotsLeft} 人`,
      size: "sm",
      weight: "bold",
      color: "#0F172A",
      margin: "xs",
      wrap: true,
    },
  ];
  const needText = formatNeed(ev);
  if (needText) {
    lines.push({ type: "text", text: `🎯 ${needText}`, size: "xs", color: "#64748B", margin: "xs", wrap: true });
  }
  const badges = needBadges(ev);
  if (badges.length) {
    lines.push({ type: "text", text: `🏷 ${badges.join("・")}`, size: "xs", color: "#64748B", margin: "xs", wrap: true });
  }
  if (ev.fee > 0) {
    lines.push({ type: "text", text: `💰 每人 ${ev.fee} 元`, size: "xs", color: "#64748B", margin: "xs", wrap: true });
  }
  return {
    type: "bubble",
    size: "mega",
    body: { type: "box", layout: "vertical", paddingAll: "20px", spacing: "none", contents: lines },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      spacing: "sm",
      contents: [
        {
          type: "button",
          style: "primary",
          height: "sm",
          color: "#0F172A",
          action: {
            type: "postback",
            label: "加入",
            data: `s=party&act=join&code=${ev.code}`,
            displayText: `報名《${ev.title}》`,
          },
        },
        linkButton("看詳情", `${baseUrl}/g/${ev.code}`, "#64748B"),
      ],
    },
  } as LineMessage;
}

/** 「揪團」回覆：缺人中的團做成 Flex carousel；一團都沒有時回友善文字。 */
export async function partyCarouselReply(): Promise<LineMessage[]> {
  const events = (await listPublicEvents())
    .filter((ev) => ev.spotsLeft > 0)
    .slice(0, MAX_CARDS);
  if (events.length === 0) {
    return [textMessage("目前沒有缺人的團 🙏 有新團的時候主揪會再揪大家！")];
  }
  const base = partyPublicBaseUrl();
  return [
    {
      type: "flex",
      altText: `揪團・目前缺人的團（${events.length} 團）`,
      contents: { type: "carousel", contents: events.map((ev) => partyBubble(ev, base)) },
    },
  ];
}

/** 加入成功 → push 通知站主本人；失敗只記 log，不擋加入流程。 */
async function notifyOwnerOfJoin(ev: PartyEventWithJoins, displayName: string): Promise<void> {
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return;
  try {
    const { pushMessages } = await lineApi();
    await pushMessages(owner, [
      {
        type: "text",
        text: `《${ev.title}》新增報名：${displayName}，目前 ${ev.headcount}/${ev.seatsTotal} 人，還缺 ${ev.spotsLeft} 人`,
      },
    ]);
  } catch (err) {
    partyBotLog({ msg: "owner join notify failed", err: String(err) });
  }
}

function notFoundReply(): LineMessage[] {
  return [textMessage("找不到這團了，可能已經被主揪刪除 🙏 傳「揪團」看目前還缺人的團。")];
}

function closedReply(title: string): LineMessage[] {
  return [textMessage(`《${title}》已經截止報名了 🙏 傳「揪團」看其他還缺人的團。`)];
}

/**
 * 卡片「加入」鈕的 postback 處理：用 webhook 的 userId 報名。
 * 過期（已開始）的團在 service 的 joinEvent 沒有擋，這裡先攔成
 * 「已截止」，避免使用者對著過期卡片報名成功。
 */
export async function partyJoinReply(
  code: string,
  userId: string | undefined,
): Promise<LineMessage[]> {
  if (!userId) {
    return [textMessage("要在 1:1 聊天裡點「加入」，我才認得你是誰喔 🙏")];
  }
  const found = await getEventByCode(code);
  if (!found) return notFoundReply();
  if (found.status !== "open" || found.startsAt <= Date.now()) {
    return closedReply(found.title);
  }
  const { getUserProfile } = await lineApi();
  const profile = await getUserProfile(userId);
  const displayName = profile?.displayName ?? "LINE 好友";
  const result = await joinEvent(code, { lineUserId: userId, displayName });
  switch (result.kind) {
    case "joined": {
      const ev = result.event;
      await notifyOwnerOfJoin(ev, displayName);
      const tail = ev.spotsLeft > 0 ? `還缺 ${ev.spotsLeft} 人` : "剛好額滿 🎉";
      return [
        textMessage(
          `報名成功 ✅\n《${ev.title}》\n🗓 ${formatWhen(ev.startsAt)}\n👥 目前 ${ev.headcount}/${ev.seatsTotal} 人，${tail}`,
        ),
      ];
    }
    case "already": {
      const ev = result.event;
      return [
        textMessage(
          `你已經報名了 🙏\n《${ev.title}》\n👥 目前 ${ev.headcount}/${ev.seatsTotal} 人，還缺 ${ev.spotsLeft} 人`,
        ),
      ];
    }
    case "full":
      return [textMessage(`《${result.event.title}》已經額滿了 🙏 傳「揪團」看其他還缺人的團。`)];
    case "closed":
      return closedReply(result.event.title);
    default:
      return notFoundReply();
  }
}
