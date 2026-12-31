import type { LineMessage } from "./flex";
import {
  formatEventWhen,
  formatNeed,
  subsidyBadgeText,
  type PartyEventWithJoins,
  type PartyScript,
} from "./party";

// ════════════════════════════════════════════════════════════════════════
// party-ticket-flex.ts — v27 分享 Flex 票根卡
// ────────────────────────────────────────────────────────────────────────
// 站主裁決（2026-12-31）：分享改「像範本那樣票根」——形式與欄位照
// 缺一角在 LINE 群裡的分享卡（橫式票根：左封面、標題/規格/日期/
// 地點/價格、右下性別條件＋缺額、垂直虛線撕線、右側存根直式大字
// 加入/取消），但視覺不複刻範本配色，用本站既有 Flex 卡的語言
// （白/天藍實色、#0F172A 標題、#0284C7 天藍重點色、#64748B 次要字）。
//
// 用途兩處：
//  1. /g 頁 LIFF shareTargetPicker 分享到 LINE（routes/party.ts 把
//     本模組組好的 Flex 訊息 JSON 嵌進頁面，取代 v26 的票券圖訊息；
//     PNG 票券圖保留給存圖片/OG 預覽，不在此模組範圍）。
//  2. 機器人「揪團」carousel 卡片本體（party-bot.ts 加掛原 footer
//     兩顆鈕：加入 postback／看詳情，申請入口流程不變）。
//
// Flex 沒有虛線邊框、也沒有直式書寫：撕線用一欄小色塊以
// space-between 均分高度模擬虛線；存根直字用逐字堆疊的文字元件。
// 狀態三態＋截止：open（淡藍底、存根藍字「加入 ›」、右下缺額大字）、
// full（存根灰字「額滿」）、closed（存根灰字「截止」）、
// cancelled（灰底、存根灰字「取消」、不顯示缺額）。
// 欄位缺資料就留空不硬湊（無封面→文字磚、無需求組字→不列該行）。
// ════════════════════════════════════════════════════════════════════════

export type TicketFlexState = "open" | "full" | "closed" | "cancelled";

export interface TicketFlexData {
  /** 劇本名／主題名（不加書名號，比照範本卡面） */
  title: string;
  /** 副列規格：「6 人本・推理・還原・日式」（密室為「6 人・…」），"" = 不列 */
  spec: string;
  /** 日期時間：「1/23 週六 19:00」（待定團為待定文字） */
  when: string;
  /** 地點：「台北-優雅謀殺」（城市-店家），私團為「私團・名稱」 */
  place: string;
  /** 價格字：「900 元」／「免費」 */
  feeText: string;
  /** 性別/需求小字（formatNeed 組字，例「缺 3 女」「男女不限」），"" = 不列 */
  needLine: string;
  /** 主揪補貼徽章字（subsidyBadgeText），"" = 不列 */
  subsidy: string;
  /** 還缺幾人（open 才顯示大字） */
  spotsLeft: number;
  state: TicketFlexState;
  /** 封面圖網址，"" = 文字磚 */
  coverUrl: string;
  /** 點卡片/存根開啟的團頁網址（LIFF 優先） */
  url: string;
}

const INK = "#0F172A";
const SUB = "#64748B";
const FAINT = "#94A3B8";
const ACCENT = "#0284C7";

const STATE_STYLE: Record<
  TicketFlexState,
  { bg: string; stub: string[]; stubColor: string; brickBg: string; brickColor: string }
> = {
  open: { bg: "#F0F9FF", stub: ["加", "入"], stubColor: ACCENT, brickBg: "#E0F2FE", brickColor: ACCENT },
  full: { bg: "#F8FAFC", stub: ["額", "滿"], stubColor: SUB, brickBg: "#E2E8F0", brickColor: SUB },
  closed: { bg: "#F8FAFC", stub: ["截", "止"], stubColor: SUB, brickBg: "#E2E8F0", brickColor: SUB },
  cancelled: { bg: "#F1F5F9", stub: ["取", "消"], stubColor: FAINT, brickBg: "#E2E8F0", brickColor: FAINT },
};

export function ticketFlexState(ev: { status: string; spotsLeft: number }): TicketFlexState {
  if (ev.status === "cancelled") return "cancelled";
  if (ev.status !== "open") return "closed";
  if (ev.spotsLeft <= 0) return "full";
  return "open";
}

/** 類型字串切分（與 routes/party.ts 的 splitGenres 同規則）。 */
function splitGenres(genres: string): string[] {
  return genres.split(/[・、,/／\s]+/).map((g) => g.trim()).filter(Boolean);
}

/**
 * 從事件（＋可選的目錄劇本）組票根卡資料。各顯示面共用同一支組裝，
 * routes/party.ts 的 /g 頁可傳 specText/whenText/placeText 覆寫成
 * 頁面已算好的字串（私團地點、待定文字等），不傳就照事件欄位組。
 */
export function ticketFlexDataFromEvent(
  ev: PartyEventWithJoins,
  opts: {
    url: string;
    script?: PartyScript | null;
    placeText?: string;
    specText?: string;
    whenText?: string;
  },
): TicketFlexData {
  const sc = opts.script ?? null;
  let spec = opts.specText ?? "";
  if (opts.specText === undefined) {
    const segs: string[] = [];
    const players = sc?.players || ev.seatsTotal;
    if (players > 0) segs.push(ev.type === "escape" ? `${players} 人` : `${players} 人本`);
    if (sc) segs.push(...splitGenres(sc.genres));
    if (sc?.durationText) segs.push(sc.durationText);
    spec = segs.join("・");
  }
  return {
    title: ev.title,
    spec,
    when: opts.whenText ?? formatEventWhen(ev),
    place: opts.placeText ?? (ev.city ? `${ev.city}-${ev.venue}` : ev.venue),
    feeText: ev.fee > 0 ? `${ev.fee.toLocaleString("zh-Hant")} 元` : "免費",
    needLine: formatNeed(ev),
    subsidy: subsidyBadgeText(ev.subsidy),
    spotsLeft: Math.max(0, ev.spotsLeft),
    state: ticketFlexState(ev),
    coverUrl: ev.coverUrl || sc?.coverUrl || "",
    url: opts.url,
  };
}

function dashColumn(): LineMessage {
  const dashes: LineMessage[] = [];
  for (let i = 0; i < 9; i++) {
    dashes.push({
      type: "box",
      layout: "vertical",
      width: "2px",
      height: "7px",
      backgroundColor: "#CBD5E1",
      cornerRadius: "1px",
      contents: [{ type: "filler" }],
    });
  }
  return {
    type: "box",
    layout: "vertical",
    flex: 0,
    width: "2px",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: "12px",
    paddingBottom: "12px",
    contents: dashes,
  };
}

function coverColumn(d: TicketFlexData, style: (typeof STATE_STYLE)[TicketFlexState]): LineMessage {
  if (d.coverUrl) {
    return {
      type: "box",
      layout: "vertical",
      flex: 0,
      width: "106px",
      justifyContent: "center",
      contents: [
        {
          type: "image",
          url: d.coverUrl,
          size: "full",
          aspectRatio: "4:5",
          aspectMode: "cover",
          gravity: "center",
        },
      ],
    };
  }
  return {
    type: "box",
    layout: "vertical",
    flex: 0,
    width: "106px",
    backgroundColor: style.brickBg,
    justifyContent: "center",
    alignItems: "center",
    contents: [
      {
        type: "text",
        text: d.title.slice(0, 1) || "劇",
        size: "3xl",
        weight: "bold",
        color: style.brickColor,
        align: "center",
      },
    ],
  };
}

function stubColumn(d: TicketFlexData, style: (typeof STATE_STYLE)[TicketFlexState]): LineMessage {
  const chars: LineMessage[] = style.stub.map((ch) => ({
    type: "text",
    text: ch,
    size: "lg",
    weight: "bold",
    color: style.stubColor,
    align: "center",
  }));
  if (d.state === "open") {
    chars.push({ type: "text", text: "›", size: "xl", weight: "bold", color: style.stubColor, align: "center" });
  }
  return {
    type: "box",
    layout: "vertical",
    flex: 0,
    width: "46px",
    justifyContent: "center",
    alignItems: "center",
    action: { type: "uri", uri: d.url },
    contents: chars,
  };
}

function infoColumn(d: TicketFlexData): LineMessage {
  const cancelled = d.state === "cancelled";
  const contents: LineMessage[] = [];
  // 標題列：標題（左）＋價格（右上）
  contents.push({
    type: "box",
    layout: "horizontal",
    alignItems: "flex-start",
    contents: [
      {
        type: "text",
        text: d.title,
        size: "lg",
        weight: "bold",
        color: cancelled ? SUB : INK,
        wrap: true,
        flex: 1,
      },
      {
        type: "text",
        text: d.feeText,
        size: "sm",
        weight: "bold",
        color: cancelled ? FAINT : INK,
        flex: 0,
        align: "end",
        margin: "md",
      },
    ],
  });
  if (d.spec) {
    contents.push({ type: "text", text: d.spec, size: "xs", color: SUB, margin: "xs", wrap: true });
  }
  if (d.subsidy) {
    contents.push({
      type: "box",
      layout: "horizontal",
      margin: "sm",
      contents: [
        {
          type: "box",
          layout: "vertical",
          flex: 0,
          backgroundColor: "#FDE68A",
          cornerRadius: "8px",
          paddingStart: "8px",
          paddingEnd: "8px",
          paddingTop: "2px",
          paddingBottom: "2px",
          contents: [{ type: "text", text: d.subsidy, size: "xxs", weight: "bold", color: "#92400E" }],
        },
        { type: "filler", flex: 1 },
      ],
    });
  }
  contents.push({
    type: "text",
    text: d.when,
    size: "md",
    weight: "bold",
    color: cancelled ? SUB : INK,
    margin: "lg",
    wrap: true,
  });
  // 底列：地點（左）＋性別條件/缺額（右下）
  const bottomRight: LineMessage[] = [];
  if (d.state === "open" || d.state === "full") {
    const rightCol: LineMessage[] = [];
    if (d.needLine) {
      rightCol.push({ type: "text", text: d.needLine, size: "xxs", color: SUB, align: "end", wrap: true });
    }
    if (d.state === "open") {
      rightCol.push({
        type: "box",
        layout: "baseline",
        flex: 0,
        contents: [
          { type: "text", text: "缺", size: "sm", color: "#334155", flex: 0 },
          { type: "text", text: String(d.spotsLeft), size: "xxl", weight: "bold", color: ACCENT, flex: 0, margin: "xs" },
          { type: "text", text: "人", size: "sm", color: "#334155", flex: 0, margin: "xs" },
        ],
      });
    } else {
      rightCol.push({ type: "text", text: "額滿", size: "lg", weight: "bold", color: SUB, align: "end" });
    }
    bottomRight.push({ type: "box", layout: "vertical", flex: 0, alignItems: "flex-end", contents: rightCol });
  }
  contents.push({
    type: "box",
    layout: "horizontal",
    alignItems: "flex-end",
    margin: "sm",
    contents: [
      { type: "text", text: d.place, size: "xs", color: SUB, flex: 1, wrap: true },
      ...bottomRight,
    ],
  });
  return {
    type: "box",
    layout: "vertical",
    flex: 1,
    paddingAll: "12px",
    paddingLeft: "14px",
    contents,
  };
}

/** 票根卡 bubble 本體（不含 footer；機器人 carousel 會再加掛按鈕列）。 */
export function buildTicketFlexBubble(d: TicketFlexData): LineMessage {
  const style = STATE_STYLE[d.state];
  return {
    type: "bubble",
    size: "mega",
    body: {
      type: "box",
      layout: "horizontal",
      paddingAll: "0px",
      backgroundColor: style.bg,
      action: { type: "uri", uri: d.url },
      contents: [coverColumn(d, style), infoColumn(d), dashColumn(), stubColumn(d, style)],
    },
  } as LineMessage;
}

export function ticketFlexAltText(d: TicketFlexData): string {
  const state =
    d.state === "cancelled"
      ? "已取消"
      : d.state === "closed"
        ? "已截止"
        : d.state === "full"
          ? "已額滿"
          : `缺 ${d.spotsLeft} 人`;
  return `《${d.title}》${state}｜${d.when}・${d.place}`.slice(0, 400);
}

/** 完整的 Flex 訊息（shareTargetPicker／push／reply 直接送的形狀）。 */
export function buildTicketFlexMessage(d: TicketFlexData): LineMessage {
  return {
    type: "flex",
    altText: ticketFlexAltText(d),
    contents: buildTicketFlexBubble(d),
  };
}
