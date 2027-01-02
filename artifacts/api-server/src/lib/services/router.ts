import { textMessage, quickReply, type LineMessage, type QuickItem } from "./flex";
import { charactersCarousel, characterDetail } from "./characters";
import { parseMySoftwareIntent, mySoftwareReply } from "./my-software";
import { weatherEntry, weatherFor, locByKeyword } from "./weather";
import { stockMenu, stockTrend, parseStockIntent, hasStockMenuIntent } from "./stock";
import { musicMenu } from "./music";
import { projectsMenu, projectResult } from "./projects";
import { proteinGuide, proteinHowto, proteinAnalyze, looksLikeProteinSeq } from "./protein";
import { foodRescue, foodScheduleText } from "./food";
import { getFoodSchedule } from "./food-source";
import { fetchFamilyStock, familyStockCard } from "./family-stock";
import { parseCalendarIntent, isCalendarOwner, isCalendarEnabled, calendarReply } from "./calendar";
import { parseTrainIntent, hasTrainKeyword, isTrainEnabled, trainReply } from "./train";
import { parseThsrIntent, hasThsrKeyword, thsrReply } from "./thsr";
import { parseBusIntent, hasBusKeyword, busReply } from "./bus";
import { parseMetroIntent, hasMetroKeyword, isMetroEnabled, metroReply } from "./metro";
import { parseBikeIntent, hasBikeKeyword, isBikeEnabled, bikeReply } from "./bike";
import { parseParkingIntent, hasParkingKeyword, isParkingEnabled, parkingReply } from "./parking";
import { parseIntercityIntent, hasIntercityKeyword, intercityReply } from "./intercity";
import { parseFreewayIntent, hasFreewayKeyword, isFreewayEnabled, freewayReply } from "./freeway";
import { parseFlightIntent, hasFlightKeyword, isFlightEnabled, flightReply } from "./flight";
import { parseTourismIntent, hasTourismKeyword, isTourismEnabled, tourismReply } from "./tourism";
import { parseFxIntent, hasFxKeyword, fxReply, FX_GUIDE_TEXT } from "./fx";
import { parseMarketsIntent, hasMarketsKeyword, marketsReply, MARKETS_GUIDE_TEXT } from "./markets";
import { parseAlertIntent, hasAlertKeyword, mt5AlertsReply, MT5_ALERTS_GUIDE_TEXT } from "./mt5-alerts";
import { parseCryptoIntent, hasCryptoKeyword, cryptoReply, CRYPTO_GUIDE_TEXT } from "./crypto";
import { parseLotteryIntent, hasLotteryKeyword, lotteryReply, LOTTERY_GUIDE_TEXT } from "./lottery";
import { parseCwaIntent, hasCwaKeyword, isCwaEnabled, cwaReply, CWA_GUIDE_TEXT } from "./cwa";
import { parseAqiIntent, hasAqiKeyword, isAqiEnabled, aqiReply, AQI_GUIDE_TEXT } from "./aqi";
import { hasGarbageKeyword, garbageReply } from "./garbage";
import { parseNavIntent, hasNavKeyword, navReply, navLocationReply, NAV_GUIDE_TEXT } from "./nav";
import { parseDrawIntent, hasDrawKeyword, drawReply, DRAW_GUIDE_TEXT } from "./draw";
import { parseVideoIntent, hasVideoKeyword, videoReply, VIDEO_GUIDE_TEXT } from "./video";
import { hasPartyKeyword, hasPartyHostKeyword, partyCarouselReply, partyHostReply, partyJoinReply } from "./party-bot";
import { brainFallback } from "./brain";
import {
  parseAgentCommand,
  isAgentBridgeEnabled,
  isAgentBridgeOwner,
  enqueueAgentTask,
  parseMediaTaskCommand,
  parseAgentProgressQuery,
  getLatestAgentTask,
  findAgentTaskByPrefix,
  formatAgentTaskStatus,
  parseAgentTaskListQuery,
  getRecentAgentTasks,
  formatAgentTaskList,
} from "./agent-bridge";
import { getLatestUserMedia, mediaDownloadUrl } from "./media-inbox";

// 主選單(兩層設計):交通各項(火車/捷運/YouBike/停車場/國道/航班/高鐵/公車/客運/問路)
// 收成一顆「🚆 交通查詢」,點開才展開 TRANSPORT_MENU_ITEMS 子選單。
// 主選單因此從 13 項(LINE quick reply 上限)降到 10 項,留出擴充空間。
export const MAIN_MENU_ITEMS: QuickItem[] = [
  { label: "🚆 交通查詢", text: "交通查詢" },
  { label: "🛒 惜食特價", text: "惜食特價" },
  { label: "🤿 潛水海況", text: "潛水海況" },
  { label: "📈 股票走勢", text: "股票走勢" },
  { label: "🎧 音樂欣賞", text: "音樂欣賞" },
  { label: "🎭 人偶", text: "人偶" },
  { label: "🧬 蛋白質設計", text: "蛋白質設計" },
  { label: "🗂 專案介紹", text: "專案介紹" },
  { label: "ℹ️ 關於我", text: "關於我" },
  { label: "🎪 觀光活動", text: "觀光活動" },
  { label: "🧰 生活工具", text: "生活工具" },
];

// 生活子選單:匯率/加密貨幣/發票台彩這類生活查詢收在這裡,
// 之後的天氣/空氣品質也進這組,主選單維持精簡。
export const LIFE_MENU_ITEMS: QuickItem[] = [
  { label: "💱 匯率", text: "匯率" },
  { label: "🪙 加密貨幣", text: "加密貨幣" },
  { label: "🧾 發票開獎", text: "發票開獎" },
  { label: "🎰 台彩開獎", text: "台彩開獎" },
  { label: "🌦️ 天氣", text: "天氣" },
  { label: "😱 地震", text: "地震" },
  { label: "🌫️ 空氣品質", text: "空氣品質" },
  { label: "🗑️ 垃圾車", text: "垃圾車" },
  { label: "↩️ 回主選單", text: "主選單" },
];

// 交通子選單:十個交通功能 + 回主選單。交通家族的回覆(範例提示與查詢
// 結果)都附這組 quick reply,讓使用者能在交通功能之間直接切換。
export const TRANSPORT_MENU_ITEMS: QuickItem[] = [
  { label: "🚆 查火車", text: "查火車" },
  { label: "🚇 查捷運", text: "查捷運" },
  { label: "🚲 YouBike", text: "YouBike" },
  { label: "🅿️ 停車場", text: "停車場" },
  { label: "🛣️ 國道路況", text: "國道路況" },
  { label: "✈️ 國內航班", text: "國內航班" },
  { label: "🚄 查高鐵", text: "查高鐵" },
  { label: "🚌 公車到站", text: "公車到站" },
  { label: "🚍 查客運", text: "查客運" },
  { label: "🧭 問路", text: "問路" },
  { label: "↩️ 回主選單", text: "主選單" },
];

interface Service {
  emoji: string;
  title: string;
  desc: string;
  action: string;
  accent: string;
  bg: string;
}

// 主選單以「Bento 色塊磚牆」呈現:每個服務是一塊代表色磚,依分類分組
const SERVICES: Service[] = [
  { emoji: "🤿", title: "潛水海況", desc: "6 大潛點 · 未來 5 天浪高風速", action: "潛水海況", accent: "#0EA5E9", bg: "#E0F2FE" },
  { emoji: "📈", title: "股票走勢", desc: "台股即時報價 · 一個月走勢圖", action: "股票走勢", accent: "#DC2626", bg: "#FEE2E2" },
  { emoji: "🛒", title: "惜食特價", desc: "超商即期品折扣 · 4 大超商時段", action: "惜食特價", accent: "#16A34A", bg: "#DCFCE7" },
  { emoji: "🎧", title: "音樂欣賞", desc: "創作 MV 精選輪播", action: "音樂欣賞", accent: "#7C3AED", bg: "#EDE9FE" },
  { emoji: "🧬", title: "蛋白質設計", desc: "AI 流程導覽 + 序列分析", action: "蛋白質設計", accent: "#059669", bg: "#D1FAE5" },
  { emoji: "🗂", title: "專案介紹", desc: "生醫 AI、量化研究作品", action: "專案介紹", accent: "#D97706", bg: "#FEF3C7" },
];

const S = Object.fromEntries(SERVICES.map((s) => [s.title, s])) as Record<string, Service>;
const TOOLS = [S["潛水海況"], S["股票走勢"], S["惜食特價"]];
const CREATIONS = [S["音樂欣賞"], S["蛋白質設計"], S["專案介紹"]];

export type MenuStyle = "bento" | "hero" | "seg";
type SegTab = "tools" | "creations";

// 圖示格:圓角色塊內放 emoji
function iconChip(s: Service, size: string, chipBg: string): LineMessage {
  return {
    type: "box",
    layout: "vertical",
    width: size,
    height: size,
    cornerRadius: "12px",
    backgroundColor: chipBg,
    justifyContent: "center",
    alignItems: "center",
    flex: 0,
    contents: [{ type: "text", text: s.emoji, size: "lg", align: "center" }],
  };
}

// 單塊 Bento 磚:代表色底、白色半透明圖示格、彩色標題 + 說明。feature=橫向大磚。
function tile(s: Service, feature = false): LineMessage {
  const iconChip: LineMessage = {
    type: "box",
    layout: "vertical",
    width: feature ? "48px" : "40px",
    height: feature ? "48px" : "40px",
    cornerRadius: "12px",
    backgroundColor: "#FFFFFF80",
    justifyContent: "center",
    alignItems: "center",
    flex: 0,
    contents: [{ type: "text", text: s.emoji, size: feature ? "xl" : "lg", align: "center" }],
  };
  const textBox: LineMessage = {
    type: "box",
    layout: "vertical",
    flex: 1,
    contents: [
      { type: "text", text: s.title, size: "sm", weight: "bold", color: s.accent },
      { type: "text", text: s.desc, size: "xxs", color: "#64748B", margin: "xs", wrap: true },
    ],
  };
  return {
    type: "box",
    layout: feature ? "horizontal" : "vertical",
    backgroundColor: s.bg,
    cornerRadius: "16px",
    paddingAll: "12px",
    spacing: feature ? "md" : "none",
    alignItems: feature ? "center" : undefined,
    flex: 1,
    action: { type: "message", label: s.title, text: s.action },
    contents: feature ? [iconChip, textBox] : [iconChip, { ...textBox, margin: "md" }],
  } as LineMessage;
}

function tileRow(a: Service, b: Service, margin = "sm"): LineMessage {
  return { type: "box", layout: "horizontal", spacing: "md", margin, contents: [tile(a), tile(b)] };
}

function sectionLabel(text: string): LineMessage {
  return {
    type: "box",
    layout: "horizontal",
    alignItems: "center",
    spacing: "sm",
    margin: "lg",
    contents: [
      {
        type: "box",
        layout: "vertical",
        width: "6px",
        height: "6px",
        cornerRadius: "3px",
        backgroundColor: "#CBD5E1",
        flex: 0,
        contents: [{ type: "filler" }],
      },
      { type: "text", text, size: "xs", weight: "bold", color: "#94A3B8" },
    ],
  };
}

function footerCell(label: string, action: Record<string, unknown>): LineMessage {
  return {
    type: "box",
    layout: "vertical",
    flex: 1,
    paddingTop: "13px",
    paddingBottom: "13px",
    action,
    contents: [{ type: "text", text: label, size: "xs", weight: "bold", color: "#475569", align: "center" }],
  };
}

// 全寬清單列(圖示格 + 標題 + 說明 + ›),用於 Hero / 分段清單 樣式
function listRow(s: Service): LineMessage {
  return {
    type: "box",
    layout: "horizontal",
    alignItems: "center",
    spacing: "md",
    paddingTop: "13px",
    paddingBottom: "13px",
    action: { type: "message", label: s.title, text: s.action },
    contents: [
      iconChip(s, "42px", s.bg),
      {
        type: "box",
        layout: "vertical",
        flex: 1,
        contents: [
          { type: "text", text: s.title, size: "md", weight: "bold", color: "#0F172A" },
          { type: "text", text: s.desc, size: "xxs", color: "#94A3B8", margin: "xs", wrap: true },
        ],
      },
      { type: "text", text: "›", size: "xl", color: "#CBD5E1", flex: 0, gravity: "center" },
    ],
  };
}

function separatedRows(items: Service[]): LineMessage[] {
  const out: LineMessage[] = [];
  items.forEach((s, i) => {
    if (i > 0) out.push({ type: "separator", color: "#F1F5F9" });
    out.push(listRow(s));
  });
  return out;
}

// 樣式切換 chip 列(色塊 / 導覽 / 清單),目前樣式反白;其餘可點,送 postback 重繪
function styleSwitcher(active: MenuStyle): LineMessage {
  const chips: { key: MenuStyle; label: string }[] = [
    { key: "bento", label: "色塊" },
    { key: "hero", label: "導覽" },
    { key: "seg", label: "清單" },
  ];
  return {
    type: "box",
    layout: "vertical",
    paddingAll: "12px",
    paddingBottom: "0px",
    spacing: "sm",
    contents: [
      { type: "text", text: "切換選單樣式", size: "xxs", weight: "bold", color: "#94A3B8" },
      {
        type: "box",
        layout: "horizontal",
        spacing: "sm",
        contents: chips.map((c) => {
          const on = c.key === active;
          const chip: LineMessage = {
            type: "box",
            layout: "vertical",
            flex: 1,
            cornerRadius: "8px",
            paddingTop: "8px",
            paddingBottom: "8px",
            backgroundColor: on ? "#0F172A" : "#FFFFFF",
            contents: [
              {
                type: "text",
                text: c.label,
                size: "xs",
                weight: "bold",
                align: "center",
                color: on ? "#FFFFFF" : "#475569",
              },
            ],
          };
          if (!on) {
            chip.borderWidth = "1px";
            chip.borderColor = "#E2E8F0";
            chip.action = {
              type: "postback",
              data: `s=menu&style=${c.key}`,
              displayText: `切換為${c.label}樣式`,
            };
          }
          return chip;
        }),
      },
    ],
  };
}

// 分段清單樣式的頁籤列:兩個標籤 + 選中底線;未選的點擊送 postback 切換分頁
function segTabBar(active: SegTab): LineMessage {
  const tabs: { key: SegTab; label: string; accent: string }[] = [
    { key: "tools", label: "即時工具", accent: "#0EA5E9" },
    { key: "creations", label: "創作作品", accent: "#7C3AED" },
  ];
  return {
    type: "box",
    layout: "horizontal",
    margin: "lg",
    contents: tabs.map((t) => {
      const on = t.key === active;
      const cell: LineMessage = {
        type: "box",
        layout: "vertical",
        flex: 1,
        spacing: "sm",
        contents: [
          {
            type: "text",
            text: t.label,
            size: "sm",
            weight: "bold",
            align: "center",
            color: on ? "#0F172A" : "#94A3B8",
          },
          {
            type: "box",
            layout: "vertical",
            height: "3px",
            cornerRadius: "2px",
            backgroundColor: on ? t.accent : "#00000000",
            contents: [{ type: "filler" }],
          },
        ],
      };
      if (!on) {
        cell.action = {
          type: "postback",
          data: `s=menu&style=seg&tab=${t.key}`,
          displayText: `切換到${t.label}`,
        };
      }
      return cell;
    }),
  };
}

function greetingBlock(botName: string, eyebrowColor = "#94A3B8", titleColor = "#0F172A", subColor = "#64748B"): LineMessage[] {
  return [
    { type: "text", text: "MAIN MENU", size: "xs", weight: "bold", color: eyebrowColor },
    { type: "text", text: `你好,我是 ${botName}`, size: "xl", weight: "bold", color: titleColor, margin: "md", wrap: true },
    { type: "text", text: "選一個分類,或直接輸入指令。", size: "sm", color: subColor, margin: "sm", wrap: true },
  ];
}

function bentoBody(botName: string): LineMessage {
  return {
    type: "box",
    layout: "vertical",
    paddingAll: "20px",
    spacing: "none",
    contents: [
      ...greetingBlock(botName),
      sectionLabel("即時工具"),
      tileRow(TOOLS[0], TOOLS[1]),
      tile(TOOLS[2], true),
      sectionLabel("創作作品"),
      tile(CREATIONS[0], true),
      tileRow(CREATIONS[1], CREATIONS[2]),
    ],
  };
}

function heroBody(botName: string): LineMessage {
  const hero: LineMessage = {
    type: "box",
    layout: "vertical",
    paddingAll: "22px",
    spacing: "none",
    background: { type: "linearGradient", angle: "135deg", startColor: "#7C3AED", endColor: "#EC4899" },
    contents: [
      {
        type: "box",
        layout: "vertical",
        cornerRadius: "20px",
        backgroundColor: "#FFFFFF33",
        paddingAll: "6px",
        paddingStart: "12px",
        paddingEnd: "12px",
        flex: 0,
        contents: [{ type: "text", text: "MAIN MENU", size: "xs", weight: "bold", color: "#FFFFFF" }],
      },
      { type: "text", text: `你好,我是 ${botName}`, size: "xl", weight: "bold", color: "#FFFFFF", margin: "lg", wrap: true },
      { type: "text", text: "選一個分類,或直接輸入指令。", size: "sm", color: "#FFFFFFDD", margin: "sm", wrap: true },
    ],
  };
  const sections: LineMessage = {
    type: "box",
    layout: "vertical",
    paddingAll: "20px",
    spacing: "none",
    contents: [
      { ...sectionLabel("即時工具"), margin: "none" },
      ...separatedRows(TOOLS),
      sectionLabel("創作作品"),
      ...separatedRows(CREATIONS),
    ],
  };
  return { type: "box", layout: "vertical", paddingAll: "0px", spacing: "none", contents: [hero, sections] };
}

function segBody(botName: string, tab: SegTab): LineMessage {
  const rows = tab === "tools" ? TOOLS : CREATIONS;
  return {
    type: "box",
    layout: "vertical",
    paddingAll: "20px",
    spacing: "none",
    contents: [...greetingBlock(botName), segTabBar(tab), { type: "box", layout: "vertical", margin: "md", spacing: "none", contents: separatedRows(rows) }],
  };
}

function menuFooter(active: MenuStyle, websiteUrl?: string): LineMessage {
  const linkCells: LineMessage[] = [];
  if (websiteUrl) {
    linkCells.push(footerCell("前往網站", { type: "uri", label: "前往網站", uri: websiteUrl }));
    linkCells.push({ type: "separator", color: "#E2E8F0" });
  }
  linkCells.push(footerCell("關於我", { type: "message", label: "關於我", text: "關於我" }));
  return {
    type: "box",
    layout: "vertical",
    backgroundColor: "#F8FAFC",
    paddingBottom: "4px",
    contents: [
      styleSwitcher(active),
      { type: "separator", color: "#E2E8F0", margin: "md" },
      { type: "box", layout: "horizontal", contents: linkCells },
    ],
  };
}

export function mainMenu(
  botName: string,
  websiteUrl?: string,
  style: MenuStyle = "bento",
  tab: SegTab = "tools",
): LineMessage[] {
  const body = style === "hero" ? heroBody(botName) : style === "seg" ? segBody(botName, tab) : bentoBody(botName);
  const bubble: LineMessage = {
    type: "flex",
    altText: `${botName}・服務選單`,
    contents: { type: "bubble", size: "mega", body, footer: menuFooter(style, websiteUrl) },
    quickReply: quickReply(MAIN_MENU_ITEMS),
  };
  return [bubble];
}

export function aboutMessage(introMessage: string, websiteUrl: string): LineMessage[] {
  return [
    {
      ...textMessage(`${introMessage}\n\n也可以直接傳語音訊息給我\n\n${websiteUrl}`),
      quickReply: quickReply(MAIN_MENU_ITEMS),
    },
  ];
}

interface RouteContext {
  botName: string;
  introMessage: string;
  websiteUrl: string;
}

function isMenuTrigger(t: string): boolean {
  return /^(選單|主選單|menu|hi|hello|哈囉|你好|嗨|\?|？|幫助|help|開始|start)$/i.test(t);
}

// 直接以文字指令叫出特定選單樣式
function menuStyleByText(t: string): MenuStyle | null {
  if (/^(色塊|bento|磚|磚牆)$/i.test(t)) return "bento";
  if (/^(導覽|hero|banner|橫幅)$/i.test(t)) return "hero";
  if (/^(清單|分段|列表|segment|list)$/i.test(t)) return "seg";
  return null;
}

function withMenu(messages: LineMessage[]): LineMessage[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1];
  if (!last.quickReply) last.quickReply = quickReply(MAIN_MENU_ITEMS);
  return messages;
}

// 交通家族專用:回覆附交通子選單,使用者可直接切去查另一種交通。
function withTransportMenu(messages: LineMessage[]): LineMessage[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1];
  if (!last.quickReply) last.quickReply = quickReply(TRANSPORT_MENU_ITEMS);
  return messages;
}

// 點主選單的「🚆 交通查詢」(或直接打「交通」) → 短訊息 + 交通子選單
export function transportMenu(): LineMessage[] {
  return [textMessage("想查哪種交通?點下面選一個,或直接打字問我 🚆", TRANSPORT_MENU_ITEMS)];
}

function isTransportMenuTrigger(t: string): boolean {
  return /^(交通|交通查詢)$/.test(t);
}

// 生活家族專用:回覆附生活子選單。
function withLifeMenu(messages: LineMessage[]): LineMessage[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1];
  if (!last.quickReply) last.quickReply = quickReply(LIFE_MENU_ITEMS);
  return messages;
}

// 點主選單的「🧰 生活工具」→ 短訊息 + 生活子選單
export function lifeMenu(): LineMessage[] {
  return [textMessage("生活小工具都在這,點下面選一個,或直接打字問我 🧰", LIFE_MENU_ITEMS)];
}

// Fallback 導引:固定功能與本地腦都接不住時回這份(只有 routeMessage
// 尾巴在用,其他入口不要再複製一份)。2026-12-22 改條列分組版:
// 原本是一整段逗號串把十幾項功能全擠在一起,使用者實機回報「很亂」
// 看不完。功能清單以 routeMessage 實際有的功能為準,新增/下架功能
// 時記得同步這裡;每項只留一個範例句,控制在 LINE 文字訊息長度內。
export const FALLBACK_GUIDE_TEXT = [
  "我還不太懂這個問題🤔 你可以點下面的按鈕，或試著這樣打：",
  "",
  "🚆 交通",
  "・火車：台北到花蓮",
  "・捷運：捷運 台北車站到西門",
  "・高鐵：高鐵 台北到左營",
  "・公車：公車 台北車站",
  "・客運：客運 1815",
  "・問路：去花蓮怎麼搭（要先傳一次位置給我）",
  "・YouBike：YouBike 西門站",
  "・停車場：西門町停車",
  "・國道路況：雪隧路況",
  "・國內航班：航班 松山到金門",
  "・垃圾車：垃圾車（要先傳過一次位置給我）",
  "",
  "🧰 生活",
  "・天氣：台北天氣",
  "・地震：地震",
  "・空氣品質：高雄空氣好嗎",
  "・匯率：日幣多少",
  "・加密貨幣：比特幣多少",
  "・發票：發票 12345678（幫你對獎）",
  "・台彩：威力彩",
  "",
  "🎵 其他",
  "・潛水海況：潛水海況",
  "・股票走勢：股票走勢",
  "・音樂欣賞：音樂欣賞",
  "・蛋白質設計：蛋白質設計",
  "・人偶：人偶",
  "・揪團：揪團",
  "・開團：我要揪團（主揪專屬）",
  "・惜食特價：惜食特價",
  "・觀光活動：最近有什麼活動",
  "・專案介紹：專案介紹",
  "・畫圖：畫一隻在營火邊的柯基",
  "・做影片：做影片 柯基在營火邊搖尾巴",
  "・行事曆：今天行程（版主專屬）",
  "也可以直接傳語音訊息給我 🎤",
].join("\n");

function isLifeMenuTrigger(t: string): boolean {
  return /^(生活|生活工具|生活查詢)$/.test(t);
}

export async function routeMessage(
  raw: string,
  ctx: RouteContext,
  userId?: string,
  source: "text" | "voice" = "text",
): Promise<LineMessage[]> {
  const text = raw.trim();

  if (isMenuTrigger(text)) return mainMenu(ctx.botName, ctx.websiteUrl);
  const styleCmd = menuStyleByText(text);
  if (styleCmd) return mainMenu(ctx.botName, ctx.websiteUrl, styleCmd);

  // 交辦桌機智能體:「桌機：<指令>」開頭 → LINE 執行橋(services/agent-bridge.ts)。
  // 只有版主本人能交辦(比照查行事曆的 owner 判斷);語音訊息經 STT 轉文字
  // 後也走這裡,講「桌機,…」開頭同樣成立。智能體執行要幾分鐘起跳,
  // 這裡只回「已交辦」,結果由桌機 client 回報後 push 回來。
  const agentCmd = parseAgentCommand(text);
  if (agentCmd !== null) {
    if (!isAgentBridgeOwner(userId)) {
      return withMenu([textMessage("叫桌機智能體做事是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    if (!isAgentBridgeEnabled()) {
      return withMenu([textMessage("桌機執行橋還沒完成設定，暫時不能交辦 🙏")]);
    }
    if (!agentCmd) {
      return withMenu([textMessage("要交辦什麼事？在「桌機：」後面接著說，例如：桌機：打開記事本，把今天的待辦寫下來")]);
    }
    const task = await enqueueAgentTask(agentCmd, source, userId as string);
    const preview = agentCmd.length > 60 ? `${agentCmd.slice(0, 60)}…` : agentCmd;
    return withMenu([
      textMessage(
        `收到，已交辦桌機智能體 ✅\n任務：${preview}\n（智能體做事比較慢，完成後我會把結果傳回來給你）\n任務編號：${task.id.slice(0, 8)}`,
      ),
    ]);
  }
  // 媒體處理交辦:「幫我去浮水印」「處理這支影片」→ 連同他剛傳的
  // 影片/照片一起交辦桌機(檔案走 media-inbox)。一定要排在 nav
  // 之前:nav 的「去○○」句型會把「去浮水印」誤攔成問路目的地
  // (2026-12-30 版主實測)。一樣只有版主能用(收的檔案是版主傳的)。
  const mediaCmd = parseMediaTaskCommand(text);
  if (mediaCmd !== null) {
    if (!isAgentBridgeOwner(userId)) {
      return withMenu([textMessage("叫桌機智能體處理檔案是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    if (!isAgentBridgeEnabled()) {
      return withMenu([textMessage("桌機執行橋還沒完成設定，暫時不能交辦 🙏")]);
    }
    // 只認 30 分鐘內傳的檔案,避免拿很久以前的舊檔誤交辦。
    const media = await getLatestUserMedia(userId as string, 30 * 60_000);
    if (!media) {
      return withMenu([
        textMessage("好——先把要處理的影片或照片傳給我，再下指令（例如「幫我去浮水印」），我會連檔案一起交辦桌機。"),
      ]);
    }
    const kindLabel = media.kind === "video" ? "影片" : "照片";
    const instruction =
      `使用者在 LINE 傳了一個${kindLabel}並交辦：「${mediaCmd}」。\n` +
      `檔案下載（一次性連結）：${mediaDownloadUrl(media)}\n` +
      `請先把檔案下載存到 C:\\Tools\\line-bridge\\inbox\\ 再照交辦內容處理，處理完把成品路徑與結果照常回報。`;
    const task = await enqueueAgentTask(instruction, source, userId as string);
    const preview = mediaCmd.length > 60 ? `${mediaCmd.slice(0, 60)}…` : mediaCmd;
    return withMenu([
      textMessage(
        `收到，已連同你剛傳的${kindLabel}一起交辦桌機智能體 ✅\n任務：${preview}\n（智能體做事比較慢，完成後我會把結果傳回來給你）\n任務編號：${task.id.slice(0, 8)}`,
      ),
    ]);
  }
  // 任務清單:「任務清單」→ 最近交辦一覽(哪些在跑、各跑多久)。
  // 一樣只有版主能看,且要在本地腦 fallback 之前攔。
  if (parseAgentTaskListQuery(text)) {
    if (!isAgentBridgeOwner(userId)) {
      return withMenu([textMessage("查桌機智能體的任務清單是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    const recent = await getRecentAgentTasks(userId as string);
    return withMenu([textMessage(formatAgentTaskList(recent))]);
  }
  // 查交辦進度:「進度」「做到哪了」或帶任務編號 → 查執行橋狀態回覆。
  // 只有版主能查(交辦內容是版主的)。一定要在本地腦 fallback 之前攔:
  // 智能體只在完成時 push 結果,中途問進度若落到腦,腦沒資料只會瞎猜
  // (2026-12-27 使用者實測:被回「沒看到你之前回覆的內容」道歉文)。
  const progressQuery = parseAgentProgressQuery(text);
  if (progressQuery !== null) {
    if (!isAgentBridgeOwner(userId)) {
      return withMenu([textMessage("查桌機智能體的進度是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    const task = progressQuery.idPrefix
      ? await findAgentTaskByPrefix(progressQuery.idPrefix, userId as string)
      : await getLatestAgentTask(userId as string);
    if (!task) {
      return withMenu([
        textMessage(
          progressQuery.idPrefix
            ? `查不到編號 ${progressQuery.idPrefix} 這筆任務 🙏 傳「進度」我幫你看最近一筆交辦的狀態。`
            : "你還沒有交辦過任務喔。想叫桌機智能體做事,訊息用「桌機：」開頭就可以了。",
        ),
      ]);
    }
    return withMenu([textMessage(formatAgentTaskStatus(task))]);
  }

  if (isTransportMenuTrigger(text)) return transportMenu();
  if (isLifeMenuTrigger(text)) return lifeMenu();
  if (/關於我|about|作者|你是誰|自我介紹/i.test(text)) {
    return aboutMessage(ctx.introMessage, ctx.websiteUrl);
  }

  // 查行事曆:唯讀 Google 日曆(服務帳號),只有版主本人能查。
  // 不是版主 → 友善婉拒,不洩漏任何行程;是版主但憑證還沒設定 → 明說還沒接好。
  const calRange = parseCalendarIntent(text);
  if (calRange) {
    if (!isCalendarOwner(userId)) {
      return withMenu([textMessage("查行事曆是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    if (!isCalendarEnabled()) {
      return withMenu([textMessage("行事曆功能還沒完成設定(缺服務帳號憑證),暫時查不到 🙏")]);
    }
    return withMenu(await calendarReply(calRange));
  }

  // 查客運(公路/國道客運):路線編號查詢 + 起訖查詢(交通部 TDX),所有人可用。
  // 一定要在問路/高鐵/公車/台鐵之前判斷:「客運 台北到台中」的「A 到 B」
  // 句型會被台鐵攔走,含「客運」關鍵字一律優先走這裡。
  // TDX 金鑰共用同一組(isTrainEnabled 即 TDX 是否已設定)。
  const intercityIntent = parseIntercityIntent(text);
  if (intercityIntent || hasIntercityKeyword(text)) {
    if (!isTrainEnabled()) {
      return withTransportMenu([textMessage("客運查詢還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!intercityIntent) {
      return withTransportMenu([
        textMessage("想查哪條客運?這樣問我就會查:\n・客運 1815\n・客運 9005\n・客運 台北到桃園\n(查公路/國道客運的業者、起訖站與今天接下來的班次)"),
      ]);
    }
    return withTransportMenu(await intercityReply(intercityIntent));
  }

  // 查高速公路即時路況:國道壅塞總覽 + 起訖路段速度/預估車程
  // (交通部 TDX Road/Traffic),所有人可用。一定要排在問路(nav)
  // 之前:「去花蓮路況」會被 parseNavIntent 當成目的地攔走;反過來
  // freeway 意圖要求含路況/國道指稱、句中有「怎麼」一律不接
  // (parseFreewayIntent 回 null),不會搶「去○○怎麼搭」的問路句型。
  // 客運區塊在更前面:「國道客運」先由客運攔截,不會進來。
  // TDX 金鑰共用同一組(isFreewayEnabled 即 TDX 是否已設定)。
  const freewayIntent = parseFreewayIntent(text);
  if (freewayIntent || hasFreewayKeyword(text)) {
    if (!isFreewayEnabled()) {
      return withTransportMenu([textMessage("國道路況還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!freewayIntent) {
      return withTransportMenu([
        textMessage("想查哪條國道?這樣問我就會查:\n・國道一號塞嗎\n・國道 台北到桃園\n・雪隧路況\n(查各國道的即時壅塞路段、速度與預估車程)"),
      ]);
    }
    return withTransportMenu(await freewayReply(freewayIntent));
  }

  // 查國內線航班:今天該航線的即時航班(FIDS 看板)或機場出發看板
  // (交通部 TDX Air),所有人可用。一定要排在問路/台鐵之前:意圖要求
  // 含「航班/飛機/班機/飛」才成立(parseFlightIntent),純「台北到
  // 花蓮」沒有飛字不會進來;反過來「航班 松山到金門」的「A 到 B」
  // 句型若先被台鐵解析,松山是台鐵站會被誤搶,所以航班先判。
  // TDX 金鑰共用同一組(isFlightEnabled 即 TDX 是否已設定)。
  const flightIntent = parseFlightIntent(text);
  if (flightIntent || hasFlightKeyword(text)) {
    if (!isFlightEnabled()) {
      return withTransportMenu([textMessage("航班查詢還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!flightIntent) {
      return withTransportMenu([
        textMessage("想查哪班飛機?這樣問我就會查:\n・航班 松山到金門\n・航班 松山\n・飛澎湖\n(查國內線今天接下來的航班與即時狀態)"),
      ]);
    }
    return withTransportMenu(await flightReply(flightIntent));
  }

  // 導航問路:用使用者傳過的位置當起點,問「去 X 怎麼搭」→ 最近車站 + 班次。
  // 要在高鐵/公車/台鐵之前判斷,但 parseNavIntent 已排除帶交通關鍵字的
  // 句子與純「A 到 B」句型,不會搶走時刻表查詢。沒位置的使用者由
  // navReply 引導他先傳位置。TDX 沒設定時跟其他交通功能一樣明說。
  const navIntent = parseNavIntent(text);
  if (navIntent || hasNavKeyword(text)) {
    if (!isTrainEnabled()) {
      return withTransportMenu([textMessage("問路功能還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!navIntent) {
      return withTransportMenu([textMessage(NAV_GUIDE_TEXT)]);
    }
    return withTransportMenu(await navReply(navIntent, userId));
  }

  // 查高鐵時刻表:台灣高鐵站間時刻表 + 票價(交通部 TDX),所有人可用。
  // 一定要在台鐵之前判斷:「高鐵 台北到台中」的「A 到 B」句型會被
  // parseTrainIntent 解析出台鐵意圖,順序反了高鐵永遠查不到。
  // TDX 金鑰共用同一組(isTrainEnabled 即 TDX 是否已設定)。
  const thsrIntent = parseThsrIntent(text);
  if (thsrIntent || hasThsrKeyword(text)) {
    if (!isTrainEnabled()) {
      return withTransportMenu([textMessage("高鐵時刻表還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!thsrIntent) {
      return withTransportMenu([
        textMessage("想查哪一段高鐵?這樣問我就會查:\n・高鐵 台北到左營\n・高鐵 台中 台北\n(只查高鐵、今天接下來的班次)"),
      ]);
    }
    return withTransportMenu(await thsrReply(thsrIntent));
  }

  // 查公車即時到站:以站牌名查各路線預估到站(交通部 TDX),所有人可用。
  // 一樣要在台鐵之前:「公車 台北到台中」這種句子不該被當成火車句型。
  const busIntent = parseBusIntent(text);
  if (busIntent || hasBusKeyword(text)) {
    if (!isTrainEnabled()) {
      return withTransportMenu([textMessage("公車到站查詢還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!busIntent) {
      return withTransportMenu([
        textMessage("想查哪個站牌的公車?這樣問我就會查:\n・公車 台北車站\n・公車 捷運劍潭站\n・公車 新北 板橋車站"),
      ]);
    }
    return withTransportMenu(await busReply(busIntent));
  }

  // 查 YouBike 即時車位:用存過的位置找最近的站,或用站名關鍵字搜尋
  // (交通部 TDX),所有人可用。一定要在捷運之前判斷:YouBike 站名
  // 常含「捷運」二字(例「YouBike 捷運西門站」),捷運區塊只看關鍵字
  // 就會攔截(hasMetroKeyword),順序反了站名查詢永遠被捷運範例提示
  // 吞掉。反過來 bike 關鍵字(youbike/ubike/優拜/公共自行車)很獨特,
  // 捷運句型不會含這些字,不會被這裡搶走。
  // TDX 金鑰共用同一組(isBikeEnabled 即 TDX 是否已設定)。
  const bikeIntent = parseBikeIntent(text);
  if (bikeIntent || hasBikeKeyword(text)) {
    if (!isBikeEnabled()) {
      return withTransportMenu([textMessage("YouBike 查詢還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!bikeIntent) {
      return withTransportMenu([
        textMessage("想查 YouBike?這樣問我就會查:\n・YouBike(找你附近的站,要先傳過一次位置給我)\n・YouBike 西門站\n・YouBike 板橋車站\n(查全台 YouBike 的即時可借/可還車數)"),
      ]);
    }
    return withTransportMenu(await bikeReply(bikeIntent, userId));
  }

  // 查捷運/輕軌:六系統站間票價+車程、車站班次(交通部 TDX),所有人可用。
  // 放在公車之後、台鐵之前:公車先判是因為「公車 捷運劍潭站」的站牌名
  // 含「捷運」二字;捷運意圖要求以「捷運/輕軌」開頭(parseMetroIntent),
  // 不會搶純「A 到 B」的台鐵句型,但要在台鐵之前攔下,免得
  // 「捷運 台北車站到西門」被 parseTrainIntent 當成台鐵 OD 解析。
  // TDX 金鑰共用同一組(isMetroEnabled 即 TDX 是否已設定)。
  const metroIntent = parseMetroIntent(text);
  if (metroIntent || hasMetroKeyword(text)) {
    if (!isMetroEnabled()) {
      return withTransportMenu([textMessage("捷運查詢還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!metroIntent) {
      return withTransportMenu([
        textMessage("想查哪段捷運?這樣問我就會查:\n・捷運 台北車站到西門\n・捷運 台北車站\n・捷運班次 西門\n(查北捷/高捷/桃捷/中捷/淡海輕軌/高雄輕軌的票價、車程與接下來的班次)"),
      ]);
    }
    return withTransportMenu(await metroReply(metroIntent));
  }

  // 查停車場即時車位:用存過的位置找最近的路外停車場,或用地名/站名
  // 查該區停車場(交通部 TDX Parking),所有人可用。放在捷運之後、
  // 台鐵之前:「停車」關鍵字很獨特,不會搶其他交通句型;帶「去」的
  // 「去○○停車」在更前面的問路區塊已被 nav 攔走(parseNavIntent),
  // 這裡只接不帶「去」的停車句型,兩邊不打架。
  // TDX 金鑰共用同一組(isParkingEnabled 即 TDX 是否已設定)。
  const parkingIntent = parseParkingIntent(text);
  if (parkingIntent || hasParkingKeyword(text)) {
    if (!isParkingEnabled()) {
      return withTransportMenu([textMessage("停車場查詢還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!parkingIntent) {
      return withTransportMenu([
        textMessage("想查停車場?這樣問我就會查:\n・停車(找你附近的停車場,要先傳過一次位置給我)\n・西門町停車\n・台北車站停車場\n(查全台路外停車場的即時剩餘車位與收費)"),
      ]);
    }
    return withTransportMenu(await parkingReply(parkingIntent, userId));
  }

  // 查火車時刻表:台鐵站間時刻表 + 即時誤點(交通部 TDX),所有人可用。
  // 帶火車關鍵字 → 一定回覆(查不到站名也回友善說明);只有「A 到 B」句型
  // 且站名對不到台鐵車站時,trainReply 回 null,繼續往下走其他服務。
  // TDX 金鑰還沒設定 → 明說還沒接好(只有帶關鍵字或句型成立時才攔截,
  // 避免誤傷其他功能)。
  const trainIntent = parseTrainIntent(text);
  if (trainIntent || hasTrainKeyword(text)) {
    if (!isTrainEnabled()) {
      return withTransportMenu([textMessage("火車時刻表還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!trainIntent) {
      return withTransportMenu([
        textMessage("想查哪一段火車?這樣問我就會查:\n・台北到花蓮\n・查火車 台中 台北\n(v1 只查台鐵、今天接下來的班次)"),
      ]);
    }
    const trainMsgs = await trainReply(trainIntent);
    if (trainMsgs) return withTransportMenu(trainMsgs);
  }

  // 查觀光活動:最近 14 天全台/指定縣市的活動、展覽、節慶(交通部 TDX
  // Tourism),所有人可用。不是交通功能,放在一般功能區(人偶之前)、
  // 腦 fallback 之前;回覆比照其他一般功能附主選單(withMenu),不附
  // 交通子選單。關鍵字「活動/展覽/節慶」獨特,不搶其他句型;景點/
  // 餐廳/旅館不在範圍內(使用者裁決資料太弱不做)。
  // TDX 金鑰共用同一組(isTourismEnabled 即 TDX 是否已設定)。
  const tourismIntent = parseTourismIntent(text);
  if (tourismIntent || hasTourismKeyword(text)) {
    if (!isTourismEnabled()) {
      return withMenu([textMessage("觀光活動還沒完成設定(缺 TDX 金鑰),暫時查不到 🙏")]);
    }
    if (!tourismIntent) {
      return withMenu([
        textMessage("想查活動?這樣問我就會查:\n・最近有什麼活動\n・這週末活動\n・台北有什麼活動\n(查全台各縣市今天起 14 天內的活動、展覽與節慶)"),
      ]);
    }
    return withMenu(await tourismReply(tourismIntent));
  }

  // 匯率查詢:主要貨幣對台幣匯率與雙向換算(exchangerate-api 免費
  // 端點,免金鑰),所有人可用。放在一般功能區、腦 fallback 之前;
  // 意圖要有「匯率/換匯」或「幣別+多少/換/台幣」句型才成立,單獨
  // 聊到幣別名不搶(見 fx.ts 檔頭)。回覆附生活子選單。
  const fxIntent = parseFxIntent(text);
  if (fxIntent || hasFxKeyword(text)) {
    if (!fxIntent) {
      return withLifeMenu([textMessage(FX_GUIDE_TEXT)]);
    }
    return withLifeMenu(await fxReply(fxIntent));
  }

  // 價格提醒(MT5 第 3 件):「黃金破 3700 提醒我」設定到價提醒,
  // 到價由 mt5-alerts 的檢查器主動 push。僅版主可用(owner 判斷
  // 沿用行事曆的 isCalendarOwner,與執行橋同一條)。一定要排在
  // 國際行情之前:「EURUSD 到 1.08 通知」這類句式裡 EURUSD 是
  // markets 的獨立代號會被行情先搶走;本意圖的成立條件嚴格
  // (標的+門檻數字+提醒/通知字眼),不會誤搶一般行情查詢。
  const alertIntent = parseAlertIntent(text);
  if (alertIntent || hasAlertKeyword(text)) {
    if (!isCalendarOwner(userId)) {
      return withLifeMenu([textMessage("價格提醒是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    if (!alertIntent) {
      return withLifeMenu([textMessage(MT5_ALERTS_GUIDE_TEXT)]);
    }
    return withLifeMenu(await mt5AlertsReply(alertIntent, userId as string));
  }

  // 國際行情:黃金/原油/主要匯率對/美股指數/BTC 的公開報價
  // (後端 Yahoo poller 寫進 mt5_quotes,本功能只讀現成資料),
  // 所有人可用。排在匯率之後、加密貨幣之前:EURUSD 這類完整
  // 代號 fx 的單字邊界比對認不得,不會互搶;「比特幣」單獨出現
  // 仍歸加密貨幣,帶價格問法(比特幣價格/多少)才走這裡的
  // BTCUSD 美元價(分工見 markets.ts 檔頭)。裸詞「行情/報價」
  // 歸這裡的 8 標的總覽;帶股票/股價/大盤等字眼的 parseMarkets-
  // Intent 會放行,仍歸後面的股票選單。
  const marketsIntent = parseMarketsIntent(text);
  if (marketsIntent || hasMarketsKeyword(text)) {
    if (!marketsIntent) {
      return withLifeMenu([textMessage(MARKETS_GUIDE_TEXT)]);
    }
    return withLifeMenu(await marketsReply(marketsIntent));
  }

  // 加密貨幣價格:CoinGecko 免費端點(免金鑰),所有人可用。
  // 排在匯率之後:幣名與法幣別名不重疊不會互搶;「比特幣多少」
  // 這種句型匯率的 findCurrency 也認不得,不會被攔走。
  const cryptoIntent = parseCryptoIntent(text);
  if (cryptoIntent || hasCryptoKeyword(text)) {
    if (!cryptoIntent) {
      return withLifeMenu([textMessage(CRYPTO_GUIDE_TEXT)]);
    }
    return withLifeMenu(await cryptoReply(cryptoIntent));
  }

  // 發票 + 台彩開獎:財政部電子發票官方 RSS + 台彩官方 API
  // (皆免金鑰),所有人可用。「發票 12345678」可對獎;台彩遊戲名
  // (威力彩/大樂透/今彩539)查最新一期。台彩 API 若被官網擋 IP,
  // lotteryReply 會明說,不掰號碼。
  const lotteryIntent = parseLotteryIntent(text);
  if (lotteryIntent || hasLotteryKeyword(text)) {
    if (!lotteryIntent) {
      return withLifeMenu([textMessage(LOTTERY_GUIDE_TEXT)]);
    }
    return withLifeMenu(await lotteryReply(lotteryIntent));
  }

  // 中央氣象署:縣市天氣預報 + 警特報 + 最新有感地震報告,所有人
  // 可用(需 CWA_API_KEY)。一定要排在潛水海況之前:泛問「天氣」
  // 歸這裡;帶潛水/海況/浪字眼的 parseCwaIntent 會放行給海況。
  // 地震主動推播由 index.ts 的 watcher 負責,不在這條路徑。
  const cwaIntent = parseCwaIntent(text);
  if (cwaIntent || hasCwaKeyword(text)) {
    if (!isCwaEnabled()) {
      // 金鑰還沒設定:「地震」是新功能,直接明說還沒接好;
      // 「天氣」泛問先放行給既有的潛水海況入口,不要讓新功能
      // 在上線前把舊行為擋掉。金鑰設定後天氣才切過來。
      if (cwaIntent?.kind === "quake") {
        return withLifeMenu([textMessage("地震功能還沒完成設定(缺氣象署金鑰),暫時查不到 🙏")]);
      }
    } else if (!cwaIntent) {
      return withLifeMenu([textMessage(CWA_GUIDE_TEXT)]);
    } else {
      return withLifeMenu(await cwaReply(cwaIntent));
    }
  }

  // 空氣品質 AQI:環境部開放資料(需 MOENV_API_KEY),所有人可用。
  // 關鍵字「空氣/空品/AQI/PM2.5」獨特,不搶其他句型。
  const aqiIntent = parseAqiIntent(text);
  if (aqiIntent || hasAqiKeyword(text)) {
    if (!isAqiEnabled()) {
      return withLifeMenu([textMessage("空氣品質還沒完成設定(缺環境部金鑰),暫時查不到 🙏")]);
    }
    if (!aqiIntent) {
      return withLifeMenu([textMessage(AQI_GUIDE_TEXT)]);
    }
    return withLifeMenu(await aqiReply(aqiIntent));
  }

  // 垃圾車:用存過的位置查最近清運點+下一班(網站後端 /api/garbage,
  // 雙北開放資料已進該站 DB 快照)。關鍵字「垃圾車/清運」獨特不搶句;
  // 沒存過位置時 garbageReply 會教怎麼傳位置(比照 YouBike 模式)。
  if (hasGarbageKeyword(text)) {
    return withLifeMenu(await garbageReply(userId));
  }

  // 做影片:桌機圖生影片(Wan2.2)的下單式功能,先回接單、成品 push。
  // 一定要在音樂欣賞之前:音樂的關鍵字含「影片」,「做影片 X」若先被
  // 音樂攔走就永遠做不了;反過來本功能只認「動詞+影片」句型
  // (parseVideoIntent),純「影片」/「看影片」不接,仍歸音樂 MV。
  const videoIntent = parseVideoIntent(text);
  if (videoIntent || hasVideoKeyword(text)) {
    if (!videoIntent) {
      return withMenu([textMessage(VIDEO_GUIDE_TEXT)]);
    }
    return withMenu(await videoReply(videoIntent, userId));
  }

  // 畫圖:桌機 ComfyUI 本地生圖,先回「正在畫」、成品 push。
  // 觸發句型以句首動詞與量詞句型為主(draw.ts),「計畫/畫面」等
  // 複合詞不接,不會搶其他功能的話。
  const drawIntent = parseDrawIntent(text);
  if (drawIntent || hasDrawKeyword(text)) {
    if (!drawIntent) {
      return withMenu([textMessage(DRAW_GUIDE_TEXT)]);
    }
    return withMenu(await drawReply(drawIntent, userId));
  }

  // 人偶:六隻 3D 角色輪播(跟網站 3D 頁、右下角浮動人偶同一批)。
  if (/人偶|角色|玩偶|doll|character/i.test(text)) {
    return withMenu(charactersCarousel(ctx.websiteUrl));
  }

  // 揪團・開團(v43):站主說「我要揪團/開團」→ 回開團卡,按鈕直達
  // LIFF 開團頁(/party/host)。要排在找團列表前面,不然「我要揪團」
  // 會被 hasPartyKeyword 吃去列表。非站主回說明+找團入口。
  if (hasPartyHostKeyword(text)) {
    const ownerId = process.env.OWNER_LINE_USER_ID;
    return withMenu(partyHostReply(!!ownerId && userId === ownerId));
  }

  // 揪團:傳「揪團」列出目前還缺人的團(Flex 卡片),卡片上可直接
  // 報名或開網頁看詳情(services/party-bot.ts)。開團是站主專屬
  // (網站 /party-admin),聊天裡只有查團與加入;加入走 postback。
  if (hasPartyKeyword(text)) {
    return withMenu(await partyCarouselReply());
  }

  // 惜食特價:超商即期品折扣時段(7-11 i珍食 / 全家友善食光 / 萊爾富惜福食堂 / OK 午後6折)
  // 時段盡量抓官方公告(food-source.ts),抓不到退回常態時段。
  if (/惜食|特價|折扣|food|rescue/i.test(text)) {
    const schedule = await getFoodSchedule();
    // 「時段 / 時間表」→ 純文字一覽(方便複製);其他關鍵字 → 現況卡
    if (/時段|時間表|schedule/i.test(text)) {
      return withMenu([textMessage(foodScheduleText(schedule.stores, new Date()))]);
    }
    const msgs = foodRescue(schedule.stores, new Date(), {
      liveCount: schedule.liveCount,
      updatedAt: schedule.updatedAt.time,
    });
    // 卡片掛一顆「傳位置查庫存」的 quick reply(location action 開位置挑選器),
    // 使用者傳位置訊息後 routeLocation 回附近全家友善食光逐店庫存。
    const last = msgs[msgs.length - 1];
    const menuItems = (quickReply(MAIN_MENU_ITEMS) as { items: unknown[] }).items;
    last.quickReply = {
      items: [
        { type: "action", action: { type: "location", label: "📍 查附近全家庫存" } },
        ...menuItems.slice(0, 7),
      ],
    };
    return withMenu(msgs);
  }

  // 明確的「專案 <名稱>」請求 → 專案詳情(需早於蛋白質關鍵字,才能讓「專案 蛋白質」進到報告)
  if (/^(專案|作品)/.test(text)) {
    const detail = /蛋白|基因|ngs|互動|mpnn|量化|遺傳|etf/i.test(text);
    return detail ? withMenu(projectResult(text, ctx.websiteUrl)) : withMenu(projectsMenu());
  }

  // 貼上胺基酸序列 → 直接分析(需在其他關鍵字之前判斷)
  if (looksLikeProteinSeq(text)) return withMenu(proteinAnalyze(text));

  // 蛋白質設計:導覽 + 序列分析
  if (/蛋白|protein|mpnn|序列設計|序列分析/i.test(text)) {
    return withMenu(proteinGuide(1));
  }

  // 潛水海況:輸入地名直接到該點,否則顯示潛點挑選卡
  const loc = locByKeyword(text);
  if (loc) return withMenu(await weatherFor(loc.id, 0));
  if (/潛水|海況|天氣|浪|風浪|潛點|下水|澎湖/.test(text)) {
    return withMenu(weatherEntry());
  }

  // 股票:認出具體標的 → 走勢圖;否則大盤快報 + 挑選
  // 意圖先過 stock.ts 閘門(短訊息 + 明確語意):長文裡的裸數字
  // (如設定文字的 num_ctx 16384)不再被誤判成代號(2026-12-27 修復)。
  const stock = parseStockIntent(text);
  if (stock) {
    return withMenu(await stockTrend(stock.sym, stock.name, stock.code));
  }
  if (hasStockMenuIntent(text)) {
    return withMenu(await stockMenu());
  }

  if (/音樂|歌|聽|music|song|mv|影片/i.test(text)) {
    return withMenu(await musicMenu());
  }

  if (/專案|作品|project|介紹/i.test(text)) {
    const hasName = /基因|ngs|互動|量化|遺傳|etf/i.test(text);
    return hasName ? withMenu(projectResult(text, ctx.websiteUrl)) : withMenu(projectsMenu());
  }

  // 我的電腦軟體清單:版主問「你知道我桌機的軟體嗎」→ 回 Muse 盤點過
  // 的靜態清單(services/my-software.ts)。只有版主能查(個人資訊),
  // 且要在本地腦 fallback 之前攔:腦沒有這份清單,只會瞎猜或回不懂
  // (2027-01-02 版主實測被回 fallback 選單)。
  const swIntent = parseMySoftwareIntent(text);
  if (swIntent) {
    if (!isAgentBridgeOwner(userId)) {
      return withMenu([textMessage("查版主電腦裝什麼軟體是版主專屬功能 🙏 其他服務可以照常用下面的選單問我。")]);
    }
    return withMenu([textMessage(mySoftwareReply(swIntent))]);
  }

  // Fallback:固定功能都比對不到 → 先送桌機的本地腦自由回答(brain.ts)。
  // 腦沒啟用、逾時或回空字串時 brainFallback 回 null,維持原本的選單
  // 提示(一字不改);腦連不上(桌機關機)時它會回「腦袋休息中」訊息。
  const brainMsgs = await brainFallback(text, userId);
  if (brainMsgs) return brainMsgs;
  return [textMessage(FALLBACK_GUIDE_TEXT, MAIN_MENU_ITEMS)];
}

// 處理 postback(卡片按鈕、quick reply chip 帶 data)
/**
 * 位置訊息 → 兩件事:
 * 1. 問路功能:把位置存成使用者的「最後位置」(nav.ts / user-locations.ts),
 *    回覆他附近最近的台鐵/高鐵站。有 userId 才存(群組匿名事件存不了)。
 * 2. 查附近全家友善食光逐店庫存(原有功能)。只有全家有可用的公開介面
 *    (見 family-stock.ts);7-11 i珍食查不到,不在這裡處理。
 * 全家查失敗/沒庫存時不再另外佔一則訊息(位置回覆已經送出),
 * 有庫存才附上庫存卡。
 */
export async function routeLocation(
  lat: number,
  lng: number,
  userId?: string,
  address?: string,
): Promise<LineMessage[]> {
  const messages: LineMessage[] = userId
    ? await navLocationReply(userId, lat, lng, address)
    : [textMessage("📍 收到你的位置了!想去哪裡?先傳一次位置再問我「去○○怎麼搭」🧭")];
  const stores = await fetchFamilyStock(lat, lng);
  if (stores && stores.length > 0) {
    messages.push(...familyStockCard(stores));
  }
  return withMenu(messages);
}

export async function routePostback(
  data: string,
  ctx: RouteContext,
  userId?: string,
): Promise<LineMessage[]> {
  const params = new URLSearchParams(data);
  const svc = params.get("s");

  if (svc === "wx") {
    const locId = params.get("loc");
    if (!locId) return withMenu(weatherEntry());
    const d = Number.parseInt(params.get("d") ?? "0", 10);
    return withMenu(await weatherFor(locId, Number.isFinite(d) ? d : 0));
  }

  if (svc === "stk") {
    const sym = params.get("sym");
    if (!sym) return withMenu(await stockMenu());
    return withMenu(await stockTrend(sym));
  }

  if (svc === "pro") {
    if (params.get("act") === "howto") return withMenu(proteinHowto());
    const step = Number.parseInt(params.get("step") ?? "1", 10);
    return withMenu(proteinGuide(Number.isFinite(step) ? step : 1));
  }

  // 人偶:沒 id → 六隻輪播;有 id → 該隻介紹卡。
  if (svc === "char") {
    const id = params.get("id");
    return withMenu(id ? characterDetail(id, ctx.websiteUrl) : charactersCarousel(ctx.websiteUrl));
  }

  // 揪團:卡片「加入」鈕 → 用 webhook 事件的 userId 直接報名
  // (services/party-bot.ts);沒帶 act/code 時回到揪團列表。
  if (svc === "party") {
    const code = params.get("code");
    if (params.get("act") === "join" && code) {
      return withMenu(await partyJoinReply(code, userId));
    }
    return withMenu(await partyCarouselReply());
  }

  // 切換主選單樣式(色塊 / 導覽 / 分段清單),分段清單另帶 tab
  if (svc === "menu") {
    const style = params.get("style");
    const menuStyle: MenuStyle = style === "hero" || style === "seg" ? style : "bento";
    const tab: SegTab = params.get("tab") === "creations" ? "creations" : "tools";
    return mainMenu(ctx.botName, ctx.websiteUrl, menuStyle, tab);
  }

  // 未知 postback → 回主選單
  return mainMenu(ctx.botName, ctx.websiteUrl);
}
