import { textMessage, linkButton, type LineMessage } from "./flex";
import {
  listPublicEvents,
  listScripts,
  getEventByCode,
  joinEvent,
  firstWaitlistJoin,
  formatEventWhen,
  PARTY_TYPE_LABELS,
  type PartyEventComment,
  type PartyEventWithJoins,
  type PartyJoin,
  type PartyQuestion,
  type PartyScript,
  type PartyScriptReport,
} from "./party";
import { buildTicketFlexBubble, ticketFlexDataFromEvent } from "./party-ticket-flex";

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

/**
 * 開團意圖關鍵字（v43）：「我要揪團／我想揪團／開團」——站主 2026-12-31
 * 指定：跟機器人說要揪團就直接進開團 LIFF 畫面。router 要先判這支
 * 再判 hasPartyKeyword，否則「我要揪團」會被找團列表吃掉。
 */
export function hasPartyHostKeyword(text: string): boolean {
  return text.includes("開團") || /(我要|我想)揪團/.test(text);
}

/** 開團頁 LIFF 連結（比照 partyReviewUrl：有 LIFF 走深連結，沒有退回公開網址）。 */
export function partyHostUrl(): string {
  const liffId = (process.env.PARTY_LIFF_ID || "").trim();
  if (liffId) return `https://liff.line.me/${liffId}/party/host`;
  return "https://donttalk.pages.dev/party/host";
}

/**
 * 「我要揪團」回覆（v43）：站主本人 → 開團卡，按鈕直達 LIFF 開團頁
 * （/party/host，點開就在 LINE 裡開團）；非站主 → 照實說明開團限
 * 主揪本人，附找團入口（開團權限仍由 /party/host 的 LINE 登入驗
 * 身分把關，這裡只是聊天入口的分流）。
 */
export function partyHostReply(isOwner: boolean): LineMessage[] {
  if (!isOwner) {
    return [
      textMessage(
        `開團目前只有主揪本人能開 🙏 你可以傳「揪團」看目前缺人的團，或到這裡找團：\n${partyPublicBaseUrl()}/party`,
      ),
    ];
  }
  return [
    {
      type: "flex",
      altText: "開團：點開進 LIFF 開團畫面",
      contents: {
        type: "bubble",
        size: "mega",
        body: {
          type: "box",
          layout: "vertical",
          paddingAll: "20px",
          contents: [
            { type: "text", text: "🛠 開一團新的", size: "xl", weight: "bold", color: "#0F172A", wrap: true },
            {
              type: "text",
              text: "點下方按鈕進開團畫面：選劇本／密室、地區、場地、時間跟缺額，一頁開好。",
              size: "sm",
              color: "#334155",
              margin: "md",
              wrap: true,
            },
          ],
        },
        footer: {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          contents: [linkButton("開始開團", partyHostUrl(), "#0F172A")],
        },
      },
    },
  ];
}

/**
 * v6：加好友歡迎訊息裡的揪團段（line-webhook 的 follow 分支附加在
 * 既有歡迎訊息後一起 reply）。文案自寫：兩個入口（看缺人團／主揪
 * 開團）＋異動通知說明。開團目前限主揪本人，/party-admin 對非站主
 * 只會看到登入頁，文案照實註明。
 */
export function partyWelcomeMessage(): LineMessage {
  const base = partyPublicBaseUrl();
  return textMessage(
    [
      "歡迎來到不說小幫手 🙌 這裡可以揪劇本殺和密室逃脫的團，缺人、找團都先來看看：",
      "",
      "🎲 看哪些團缺人",
      `${base}/party`,
      "",
      "🛠 主揪開團（限主揪本人）",
      `${base}/party-admin`,
      "",
      "之後只要你報名的團有異動（改時間或取消），或是你開的團有人報名，我都會在這裡通知你，不怕漏訊息。",
    ].join("\n"),
  );
}

const MAX_CARDS = 10;

/**
 * v27：carousel 卡片本體改用 Flex 票根卡（party-ticket-flex，與 /g
 * 分享同一張卡：左封面、規格/日期/地點/價格、缺額大字、存根「加入」），
 * spec 前綴分類標籤比照舊卡第一列；footer 兩顆鈕（加入 postback／
 * 看詳情）原樣保留——聊天內申請入口與流程不變，點卡片本體開 /g 頁。
 */
function partyBubble(
  ev: PartyEventWithJoins,
  baseUrl: string,
  script?: PartyScript | null,
): LineMessage {
  const data = ticketFlexDataFromEvent(ev, {
    script: script ?? null,
    url: `${baseUrl}/g/${ev.code}`,
  });
  data.spec = data.spec
    ? `${PARTY_TYPE_LABELS[ev.type]}・${data.spec}`
    : PARTY_TYPE_LABELS[ev.type];
  const bubble = buildTicketFlexBubble(data) as Record<string, unknown>;
  bubble.footer = {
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
  };
  return bubble as LineMessage;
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
  // 票根卡規格列要帶目錄劇本的類型標籤；目錄讀不到就用事件欄位組卡。
  let scriptByKey = new Map<string, PartyScript>();
  try {
    const scripts = await listScripts();
    scriptByKey = new Map(scripts.map((s) => [`${s.kind}:${s.name}`, s]));
  } catch {
    scriptByKey = new Map();
  }
  return [
    {
      type: "flex",
      altText: `揪團・目前缺人的團（${events.length} 團）`,
      contents: {
        type: "carousel",
        contents: events.map((ev) =>
          partyBubble(ev, base, scriptByKey.get(`${ev.type}:${ev.title}`) ?? null),
        ),
      },
    },
  ];
}

/**
 * v15：站主審核深連結——優先 LIFF（env PARTY_LIFF_ID），點了直接在
 * LINE 內開該團頁的團主審核區；env 沒設就退回公開團頁網址。
 * v22：帶 joinId 時加 ?focus=<joinId>——/g 頁載入名單後會捲到該筆
 * 申請並高亮，主揪點了就直接審這一筆，不用自己找。
 */
export function partyReviewUrl(code: string, joinId?: string): string {
  const liffId = (process.env.PARTY_LIFF_ID || "").trim();
  const q = joinId ? `?focus=${encodeURIComponent(joinId)}` : "";
  if (liffId) return `https://liff.line.me/${liffId}/g/${code}${q}`;
  return `https://donttalk.pages.dev/g/${code}${q}`;
}

/**
 * v15：站主申請通知的 Flex 卡（照缺一角官方帳號的通知樣式）：有封面
 * 放 hero 圖，body 列團名／時間／地點／申請者／聯絡／備註／人數，
 * footer 一顆「審核申請」直達 LIFF 審核頁。視覺比照 partyBubble
 * （同色票實色、mega 寬、20px 內距），不另起一套。
 * v22：申請者改頭像＋顯示名稱的橫列（有頭像才放圖）、補申請身分
 * （性別段）；主按鈕改「審核這筆申請」＋深連結帶 focus 到該筆；
 * 候補申請（kind="waitlist"）比照辦理，標題與文案換候補版。
 */
function ownerApplicationBubble(
  ev: PartyEventWithJoins,
  join: PartyJoin,
  kind: "apply" | "waitlist" = "apply",
): LineMessage {
  const place = ev.city ? `${ev.city}・${ev.venue}` : ev.venue;
  const isWl = kind === "waitlist";
  const lines: LineMessage[] = [
    { type: "text", text: isWl ? "🎫 揪團新候補" : "📨 揪團新申請", size: "xs", weight: "bold", color: "#0EA5E9" },
    { type: "text", text: `《${ev.title}》`, size: "xl", weight: "bold", color: "#0F172A", margin: "sm", wrap: true },
    { type: "text", text: `🗓 ${formatEventWhen(ev)}`, size: "sm", color: "#334155", margin: "md", wrap: true },
    { type: "text", text: `📍 ${place}`, size: "sm", color: "#334155", margin: "xs", wrap: true },
    { type: "separator", margin: "md" },
  ];
  // v22：申請者橫列——LINE 頭像（有才放）＋顯示名稱／身分／聯絡／備註。
  const whoTexts: LineMessage[] = [
    { type: "text", text: join.displayName, size: "md", weight: "bold", color: "#0F172A", wrap: true },
  ];
  const seg =
    join.segment === "male" ? "男" : join.segment === "female" ? "女" : join.segment === "any" ? "男女不限" : "";
  if (seg) {
    whoTexts.push({ type: "text", text: `申請身分：${seg}`, size: "sm", color: "#334155", margin: "xs", wrap: true });
  }
  if (join.contact) {
    whoTexts.push({ type: "text", text: `聯絡：${join.contact}`, size: "sm", color: "#334155", margin: "xs", wrap: true });
  }
  if (join.note) {
    whoTexts.push({ type: "text", text: `備註：${join.note}`, size: "sm", color: "#334155", margin: "xs", wrap: true });
  }
  const whoContents: LineMessage[] = [];
  if (join.pictureUrl) {
    whoContents.push({
      type: "image",
      url: join.pictureUrl,
      size: "sm",
      aspectRatio: "1:1",
      aspectMode: "cover",
      flex: 0,
    } as LineMessage);
  }
  whoContents.push({
    type: "box",
    layout: "vertical",
    flex: 1,
    contents: whoTexts,
  } as LineMessage);
  lines.push({
    type: "box",
    layout: "horizontal",
    margin: "md",
    spacing: "md",
    contents: whoContents,
  } as LineMessage);
  lines.push({
    type: "text",
    text: `👥 目前 ${ev.headcount}/${ev.seatsTotal} 人・還缺 ${ev.spotsLeft} 人`,
    size: "sm",
    weight: "bold",
    color: "#0F172A",
    margin: "md",
    wrap: true,
  });
  if (isWl) {
    lines.push({ type: "text", text: `🎫 候補名單共 ${ev.waitlistCount} 人`, size: "xs", color: "#64748B", margin: "xs", wrap: true });
  } else if (ev.pendingCount > 0) {
    lines.push({ type: "text", text: `⏳ 另有 ${ev.pendingCount} 人申請中`, size: "xs", color: "#64748B", margin: "xs", wrap: true });
  }
  const bubble: Record<string, unknown> = {
    type: "bubble",
    size: "mega",
    body: { type: "box", layout: "vertical", paddingAll: "20px", spacing: "none", contents: lines },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      spacing: "sm",
      contents: [linkButton("審核這筆申請", partyReviewUrl(ev.code, join.id), "#0F172A")],
    },
  };
  if (ev.coverUrl) {
    bubble.hero = { type: "image", url: ev.coverUrl, size: "full", aspectRatio: "20:13", aspectMode: "cover" };
  }
  return bubble as LineMessage;
}

/**
 * v14：有人申請 → push 通知站主本人（申請制文案，帶申請者名字／
 * 聯絡方式／備註，方便團主直接審核）。失敗只記 log，不擋申請流程。
 * v15：升級成 Flex 卡（ownerApplicationBubble）＋純文字版第二則併送，
 * 文字版承載完整資訊並附審核連結，Flex 的 altText 也含團名＋申請者名。
 * v22：連結改帶 focus 深連結（直達該筆申請）；候補申請（kind=
 * "waitlist"）比照辦理——文案換候補版、一樣附 focus 連結。
 * v28：站主實測截圖回報申請通知同內容來兩則（Flex 卡＋文字版），
 * 明令只要出現一次——kind="apply" 改只推 Flex 卡一則，文字版整則
 * 拿掉（Flex 卡本體已含申請者／聯絡／備註／人數與審核鈕，資訊不缺）。
 * v29：候補（waitlist）比照辦理——同樣只推 Flex 卡一則，文字版拿掉。
 */
export async function notifyOwnerOfApplication(
  ev: PartyEventWithJoins,
  join: PartyJoin,
  kind: "apply" | "waitlist" = "apply",
): Promise<void> {
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return;
  const isWl = kind === "waitlist";
  const messages: LineMessage[] = [
    {
      type: "flex",
      altText: `《${ev.title}》收到新${isWl ? "候補" : "申請"}：${join.displayName}（目前 ${ev.headcount}/${ev.seatsTotal} 人，還缺 ${ev.spotsLeft} 人）`,
      contents: ownerApplicationBubble(ev, join, kind),
    } as LineMessage,
  ];
  // v28/v29：申請與候補都只推 Flex 一則（見函式頭註），不再附文字版。
  try {
    const { pushMessages } = await lineApi();
    await pushMessages(owner, messages);
  } catch (err) {
    partyBotLog({ msg: "owner application notify failed", err: String(err) });
  }
}

/**
 * v14：團主按「收」→ push 申請者已被接受（只推有 LINE 身分的人）。
 * v22：團有設群組邀請連結時一併附上（申請人在 /g 頁也會看到
 * 「加入 LINE 群組」按鈕，雙路並行）。push 失敗只記 log、不擋接受。
 */
export async function notifyJoinAccepted(ev: PartyEventWithJoins, join: PartyJoin): Promise<void> {
  if (join.isTest) return; // v23：測試申請是假人，不發申請人向推播
  if (!join.lineUserId) return;
  const lines = [
    `你申請的《${ev.title}》已被接受 ✅`,
    `🗓 ${formatEventWhen(ev)}`,
    `📍 ${ev.city ? `${ev.city}・` : ""}${ev.venue}`,
  ];
  if (ev.groupUrl) {
    lines.push(`👉 加入本團的 LINE 群組：${ev.groupUrl}`);
  }
  lines.push("記得準時到，到時見 🙏");
  await pushText(join.lineUserId, lines.join("\n"));
}

/** v14：團主按「婉拒」→ push 申請者（只推有 LINE 身分的人）。 */
export async function notifyJoinDeclined(ev: PartyEventWithJoins, join: PartyJoin): Promise<void> {
  if (join.isTest) return; // v23：測試申請是假人，不發申請人向推播
  if (!join.lineUserId) return;
  await pushText(
    join.lineUserId,
    `《${ev.title}》這次沒能收你 🙏\n名額有限，歡迎下次再來一起玩！傳「揪團」看看其他還缺人的團。`,
  );
}

/**
 * v20：「問主揪」→ push 通知站主本人（帶團名、提問者與內容＋團頁連結，
 * 主揪在團頁名單區看得到完整列表）。失敗只記 log，不擋提問流程。
 */
export async function notifyOwnerOfQuestion(
  ev: PartyEventWithJoins,
  q: PartyQuestion,
): Promise<void> {
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return;
  if (q.lineUserId && q.lineUserId === owner) return; // 主揪問自己不用通知
  const text = [
    `❓《${ev.title}》有人問主揪`,
    `${q.displayName}：${q.text}`,
    `🗓 ${formatEventWhen(ev)}`,
    `團頁：${partyReviewUrl(ev.code)}`,
  ].join("\n");
  await pushText(owner, text);
}

/**
 * v37：團頁留言板（v26 留言/回覆串）新留言 → push 通知站主本人。
 * v26 上線時留言只有存檔＋公開顯示、沒有任何通知，站主實測回報
 * 「玩家在留言板留言我收不到」——補這條：Flex 卡比照申請通知
 * （ownerApplicationBubble）的樣式（封面 hero、同色票、mega 寬），
 * 帶團名／時間／地點／留言者頭像與名字／留言全文，footer 一顆
 * 「去看留言」直達該團頁（LIFF 深連結，留言就公開列在團頁）。
 * 站主本人留言不通知自己：LIFF 身分 == OWNER_LINE_USER_ID，或
 * 管理頁身分（前端 cmtIdentity 送的 lineUserId "owner"）都跳過。
 * 失敗只記 log，不擋留言流程。
 */
function ownerCommentBubble(
  ev: PartyEventWithJoins,
  c: PartyEventComment,
): LineMessage {
  const place = ev.city ? `${ev.city}・${ev.venue}` : ev.venue;
  const lines: LineMessage[] = [
    { type: "text", text: c.parentId ? "💬 揪團留言・新回覆" : "💬 揪團新留言", size: "xs", weight: "bold", color: "#0EA5E9" },
    { type: "text", text: `《${ev.title}》`, size: "xl", weight: "bold", color: "#0F172A", margin: "sm", wrap: true },
    { type: "text", text: `🗓 ${formatEventWhen(ev)}`, size: "sm", color: "#334155", margin: "md", wrap: true },
    { type: "text", text: `📍 ${place}`, size: "sm", color: "#334155", margin: "xs", wrap: true },
    { type: "separator", margin: "md" },
  ];
  const whoTexts: LineMessage[] = [
    { type: "text", text: c.displayName, size: "md", weight: "bold", color: "#0F172A", wrap: true },
    { type: "text", text: c.text, size: "sm", color: "#334155", margin: "xs", wrap: true },
  ];
  const whoContents: LineMessage[] = [];
  if (c.pictureUrl) {
    whoContents.push({
      type: "image",
      url: c.pictureUrl,
      size: "sm",
      aspectRatio: "1:1",
      aspectMode: "cover",
      flex: 0,
    } as LineMessage);
  }
  whoContents.push({
    type: "box",
    layout: "vertical",
    flex: 1,
    contents: whoTexts,
  } as LineMessage);
  lines.push({
    type: "box",
    layout: "horizontal",
    margin: "md",
    spacing: "md",
    contents: whoContents,
  } as LineMessage);
  const bubble: Record<string, unknown> = {
    type: "bubble",
    size: "mega",
    body: { type: "box", layout: "vertical", paddingAll: "20px", spacing: "none", contents: lines },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      spacing: "sm",
      contents: [linkButton("去看留言", partyReviewUrl(ev.code), "#0F172A")],
    },
  };
  if (ev.coverUrl) {
    bubble.hero = { type: "image", url: ev.coverUrl, size: "full", aspectRatio: "20:13", aspectMode: "cover" };
  }
  return bubble as LineMessage;
}

export async function notifyOwnerOfComment(
  ev: PartyEventWithJoins,
  c: PartyEventComment,
): Promise<void> {
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return;
  if (c.lineUserId === owner || c.lineUserId === "owner") return; // 主揪自己留言不通知自己
  const preview = c.text.length > 60 ? `${c.text.slice(0, 60)}…` : c.text;
  const messages: LineMessage[] = [
    {
      type: "flex",
      altText: `《${ev.title}》收到新${c.parentId ? "回覆" : "留言"}：${c.displayName}：${preview}`,
      contents: ownerCommentBubble(ev, c),
    } as LineMessage,
  ];
  try {
    const { pushMessages } = await lineApi();
    await pushMessages(owner, messages);
  } catch (err) {
    partyBotLog({ msg: "owner comment notify failed", err: String(err) });
  }
}

/**
 * v21：劇本頁「資料有錯，回報」→ push 通知站主（回報只存 DB＋通知，
 * 公開頁面不顯示；站主在 /party-admin 的回報區看全文）。
 */
export async function notifyOwnerOfScriptReport(
  sc: PartyScript,
  rp: PartyScriptReport,
): Promise<void> {
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return;
  if (rp.lineUserId && rp.lineUserId === owner) return; // 站主自己回報不用通知
  const base = (process.env.PUBLIC_BASE_URL || partyPublicBaseUrl()).replace(/\/+$/, "");
  const text = [
    `🛠《${sc.name}》收到資料回報`,
    `${rp.displayName || "訪客"}：${rp.text}`,
    `作品頁：${base}/s/${sc.id}`,
  ].join("\n");
  await pushText(owner, text);
}

/**
 * v20：名額空出（移除已收的人等）→ push 通知第一位候補者。
 * 只通知、不自動轉正：候補者點連結回來正式申請才進審核。
 * ev 必須是異動後的最新狀態；spotsLeft <= 0 或無候補就不送。
 * 回傳實際通知到的候補者（沒有回 null），供呼叫端/測試判讀。
 */
export async function notifyWaitlistSpotAvailable(
  ev: PartyEventWithJoins,
): Promise<PartyJoin | null> {
  if (ev.status !== "open" || ev.spotsLeft <= 0) return null;
  const first = firstWaitlistJoin(ev);
  if (!first || !first.lineUserId || first.isTest) return null;
  const ok = await pushText(
    first.lineUserId,
    [
      `🎉《${ev.title}》有名額空出來了！`,
      `🗓 ${formatEventWhen(ev)}`,
      `📍 ${ev.city ? `${ev.city}・` : ""}${ev.venue}`,
      `你是候補第一位，點連結回來正式申請（送出後等主揪確認）：`,
      `${partyPublicBaseUrl()}/g/${ev.code}`,
    ].join("\n"),
  );
  return ok ? first : null;
}

/**
 * v6→v14：異動通知的收件人篩選——只有「已被收（accepted）」且留了
 * LINE userId 的成員推得到；pending 申請者還沒進團、不通知異動；
 * userId 空字串的（早期網頁報名或手動資料）跳過。回傳 {targets, skipped}。
 */
export function notifiableJoins(ev: PartyEventWithJoins): {
  targets: { lineUserId: string; displayName: string }[];
  skipped: number;
} {
  const targets: { lineUserId: string; displayName: string }[] = [];
  let skipped = 0;
  for (const j of ev.joins) {
    if (j.isTest) continue; // v23：測試申請不是真成員，異動通知不算它
    if (j.status !== "accepted") continue;
    if (j.lineUserId && j.lineUserId.trim()) {
      targets.push({ lineUserId: j.lineUserId, displayName: j.displayName });
    } else {
      skipped++;
    }
  }
  return { targets, skipped };
}

/** push 一則文字給單一使用者；失敗只記 log，回 true/false。 */
async function pushText(userId: string, text: string): Promise<boolean> {
  try {
    const { pushMessages } = await lineApi();
    await pushMessages(userId, [{ type: "text", text }]);
    return true;
  } catch (err) {
    partyBotLog({ msg: "party push failed", err: String(err) });
    return false;
  }
}

/**
 * v6：改時間通知——推給該團所有有 userId 的報名者，再推一則完成
 * 通知給站主（附實際通知到幾人）。push 失敗只記 log，不擋管理操作。
 */
export async function notifyEventTimeChanged(
  ev: PartyEventWithJoins,
): Promise<{ notified: number; skipped: number }> {
  const { targets, skipped } = notifiableJoins(ev);
  const text = `《${ev.title}》時間改為 ${formatEventWhen(ev)}\n📍 ${ev.city ? `${ev.city}・` : ""}${ev.venue}\n到時見 🙏`;
  let notified = 0;
  for (const t of targets) {
    if (await pushText(t.lineUserId, text)) notified++;
  }
  const owner = process.env.OWNER_LINE_USER_ID;
  if (owner) {
    await pushText(
      owner,
      `《${ev.title}》時間已改為 ${formatEventWhen(ev)}，已通知 ${notified} 位報名者${skipped ? `（${skipped} 位無 LINE 身分未通知）` : ""}。`,
    );
  }
  return { notified, skipped };
}

/** v6：取消整團通知——同改時間，文案換成已取消。ev 是刪除前的快照。 */
export async function notifyEventCancelled(
  ev: PartyEventWithJoins,
): Promise<{ notified: number; skipped: number }> {
  const { targets, skipped } = notifiableJoins(ev);
  const text = `《${ev.title}》已取消 🙏\n原定 ${formatEventWhen(ev)} 的這團取消了，抱歉！傳「揪團」看看其他還缺人的團。`;
  let notified = 0;
  for (const t of targets) {
    if (await pushText(t.lineUserId, text)) notified++;
  }
  const owner = process.env.OWNER_LINE_USER_ID;
  if (owner) {
    await pushText(
      owner,
      `《${ev.title}》已取消，已通知 ${notified} 位報名者${skipped ? `（${skipped} 位無 LINE 身分未通知）` : ""}。`,
    );
  }
  return { notified, skipped };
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
      // v14：申請制——送出申請，等團主確認，不是直接入團。
      const ev = result.event;
      await notifyOwnerOfApplication(ev, result.join);
      return [
        textMessage(
          `申請已送出 📨\n《${ev.title}》\n🗓 ${formatEventWhen(ev)}\n申請中，等團主確認——確認後我會在這裡通知你 🙏`,
        ),
      ];
    }
    case "already": {
      const ev = result.event;
      if (result.join.status === "pending") {
        return [
          textMessage(
            `你已經申請了，申請中，等團主確認中 📨\n《${ev.title}》\n確認後我會在這裡通知你 🙏`,
          ),
        ];
      }
      return [
        textMessage(
          `你已經報名了 🙏\n《${ev.title}》\n👥 目前 ${ev.headcount}/${ev.seatsTotal} 人，還缺 ${ev.spotsLeft} 人`,
        ),
      ];
    }
    case "owner": {
      // v6：主揪本人按了自己團的「加入」——不建報名、不通知，只回現況。
      const ev = result.event;
      return [
        textMessage(
          `這是你開的團，不用報名 🙏\n《${ev.title}》目前 ${ev.headcount}/${ev.seatsTotal} 人，還缺 ${ev.spotsLeft} 人`,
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
