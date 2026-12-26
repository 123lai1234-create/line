import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { cached } from "../cache";

// ════════════════════════════════════════════════════════════════════════
// 匯率查詢 — 主要貨幣對台幣匯率與雙向換算,資料來源:
// exchangerate-api 免費端點 open.er-api.com/v6/latest/TWD
// (免金鑰、每日更新、回傳以 TWD 為基準的全部貨幣匯率 JSON)。
// 這是市場中間價,不是銀行牌告價,回覆會註明;查銀行實際買賣價
// (台銀牌告)該站有 bot 驗證牆,伺服器打不進去,不採用。
// 匯率一天才更新一次,本地快取 1 小時綽綽有餘,也避免每則訊息打上游。
//
// 路由邊界:要有「匯率/換匯」字眼,或「幣別名 + 多少/換/台幣」句型
// 才成立;單獨出現幣別名(例如聊到美金的話題)不搶,留給本地腦閒聊。
// ════════════════════════════════════════════════════════════════════════

const FX_API_URL = "https://open.er-api.com/v6/latest/TWD";
const FX_CACHE_MS = 60 * 60 * 1000;

export function isFxEnabled(): boolean {
  return true; // 免金鑰,永遠可用
}

export interface CurrencyDef {
  code: string;
  name: string;
  flag: string;
  aliases: string[];
  /** 總覽與單幣顯示時,1 單位太小的幣別改用此單位數顯示(日圓/韓元/越南盾)。 */
  unit?: number;
}

export const CURRENCIES: CurrencyDef[] = [
  { code: "USD", name: "美金", flag: "🇺🇸", aliases: ["美金", "美元", "美圓", "USD"] },
  { code: "JPY", name: "日幣", flag: "🇯🇵", aliases: ["日幣", "日圓", "日元", "JPY"], unit: 100 },
  { code: "EUR", name: "歐元", flag: "🇪🇺", aliases: ["歐元", "EUR"] },
  { code: "CNY", name: "人民幣", flag: "🇨🇳", aliases: ["人民幣", "CNY", "RMB"] },
  { code: "HKD", name: "港幣", flag: "🇭🇰", aliases: ["港幣", "港元", "HKD"] },
  { code: "KRW", name: "韓幣", flag: "🇰🇷", aliases: ["韓幣", "韓元", "韓圓", "KRW"], unit: 100 },
  { code: "GBP", name: "英鎊", flag: "🇬🇧", aliases: ["英鎊", "GBP"] },
  { code: "AUD", name: "澳幣", flag: "🇦🇺", aliases: ["澳幣", "澳元", "AUD"] },
  { code: "THB", name: "泰銖", flag: "🇹🇭", aliases: ["泰銖", "泰幣", "THB"] },
  { code: "SGD", name: "新加坡幣", flag: "🇸🇬", aliases: ["新加坡幣", "新幣", "星幣", "SGD"] },
  { code: "VND", name: "越南盾", flag: "🇻🇳", aliases: ["越南盾", "越盾", "越幣", "VND"], unit: 1000 },
  { code: "CAD", name: "加幣", flag: "🇨🇦", aliases: ["加幣", "加元", "CAD"] },
  { code: "CHF", name: "瑞士法郎", flag: "🇨🇭", aliases: ["瑞士法郎", "瑞郎", "CHF"] },
  { code: "NZD", name: "紐幣", flag: "🇳🇿", aliases: ["紐幣", "紐元", "NZD"] },
  { code: "PHP", name: "菲律賓披索", flag: "🇵🇭", aliases: ["披索", "菲幣", "PHP"] },
  { code: "MYR", name: "馬幣", flag: "🇲🇾", aliases: ["馬幣", "令吉", "MYR"] },
  { code: "IDR", name: "印尼盾", flag: "🇮🇩", aliases: ["印尼盾", "IDR"], unit: 1000 },
];

const TWD_DEF: CurrencyDef = { code: "TWD", name: "台幣", flag: "🇹🇼", aliases: ["台幣", "新台幣", "TWD"] };

/** 總覽顯示的主要幣別(順序即顯示順序)。 */
const OVERVIEW_CODES = ["USD", "JPY", "EUR", "CNY", "HKD", "KRW"];

const isLatinAlias = (a: string) => /^[A-Za-z]+$/.test(a);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 別名是否在文字中以「獨立詞」出現。中文別名用子字串比對即可;
 * 英文字母別名(USD/AUD/EUR…)必須卡單字邊界——曾經出過的真 bug:
 * 使用者貼了一長串插件清單,裡面的「Audio」被子字串比對誤認成
 * 澳幣 AUD,再加上清單裡的數字 2026,被誤判成「2026 澳幣換台幣」。
 */
export function containsAlias(text: string, alias: string): boolean {
  if (!isLatinAlias(alias)) return text.includes(alias);
  const re = new RegExp(`(^|[^A-Za-z])${escapeRegExp(alias)}(?![A-Za-z])`, "i");
  return re.test(text);
}

/** 別名在文字中第一次出現的位置(找不到回 -1),規則同 containsAlias。 */
export function aliasIndex(text: string, alias: string): number {
  if (!isLatinAlias(alias)) return text.indexOf(alias);
  const re = new RegExp(`(^|[^A-Za-z])${escapeRegExp(alias)}(?![A-Za-z])`, "i");
  const m = re.exec(text);
  if (!m) return -1;
  return m.index + m[0].length - alias.length;
}

/** 把別名從文字中抹掉(解析金額前用),英文字母別名同樣卡單字邊界,不誤傷 Audio 這種詞。 */
function stripAliases(text: string, aliases: string[]): string {
  let out = text;
  for (const a of aliases) {
    if (isLatinAlias(a)) {
      out = out.replace(new RegExp(`(^|[^A-Za-z])${escapeRegExp(a)}(?![A-Za-z])`, "gi"), "$1 ");
    } else {
      out = out.split(a).join(" ");
    }
  }
  return out;
}

function findCurrency(text: string): CurrencyDef | undefined {
  // 長別名優先,避免「新加坡幣」被「新幣」之類的短詞搶先誤判(順序本身已大致由長到短排)
  const sorted = [...CURRENCIES].sort((a, b) => Math.max(...b.aliases.map((x) => x.length)) - Math.max(...a.aliases.map((x) => x.length)));
  return sorted.find((c) => c.aliases.some((a) => containsAlias(text, a)));
}

function isTwdMention(text: string): boolean {
  return /台幣|新台幣|TWD/i.test(text);
}

/** 訊息裡有沒有匯率意圖(有 → 就算解析不到幣別也要回覆說明)。 */
export function hasFxKeyword(raw: string): boolean {
  const text = raw ?? "";
  if (/匯率|換匯/.test(text)) return true;
  const cur = findCurrency(text);
  if (cur && /多少|換|兌|台幣|新台幣/.test(text)) return true;
  // 「100美金」「日幣100」這種帶金額的幣別提及也算
  if (cur && /\d/.test(text)) return true;
  return false;
}

export type FxIntent =
  | { kind: "overview" }
  | { kind: "single"; cur: CurrencyDef }
  | { kind: "convert"; amount: number; from: CurrencyDef; to: CurrencyDef };

function parseAmount(text: string): number | null {
  const m = text.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(萬|千|百)?/);
  if (!m) return null;
  let n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (m[2] === "萬") n *= 10000;
  else if (m[2] === "千") n *= 1000;
  else if (m[2] === "百") n *= 100;
  return n;
}

/**
 * 解析匯率意圖。認得的句型:
 *   「匯率」→ 總覽
 *   「日幣多少」「美金匯率」→ 單幣
 *   「100美金多少台幣」「100美金」→ 外幣換台幣
 *   「5000台幣換日幣」「台幣換日幣」→ 台幣換外幣(無金額時用 1000 當範例金額)
 */
export function parseFxIntent(raw: string): FxIntent | null {
  const text = (raw ?? "").replace(/臺/g, "台").trim();
  if (!hasFxKeyword(text)) return null;
  const cur = findCurrency(text);
  if (!cur) return { kind: "overview" };

  const amount = parseAmount(stripAliases(text, cur.aliases));
  const twd = isTwdMention(text);
  const wantsConvert = /換|兌|多少台幣|多少錢/.test(text) || amount !== null;

  if (wantsConvert) {
    // 「台幣換日幣」:台幣出現在幣別名之前,或句中有「台幣換」
    const twdIdx = text.search(/台幣|新台幣/);
    const curIdx = Math.min(...cur.aliases.map((a) => aliasIndex(text, a)).filter((i) => i >= 0));
    if (twd && twdIdx >= 0 && twdIdx < curIdx) {
      return { kind: "convert", amount: amount ?? 1000, from: TWD_DEF, to: cur };
    }
    if (amount !== null) {
      return { kind: "convert", amount, from: cur, to: TWD_DEF };
    }
    if (/換/.test(text)) {
      return { kind: "convert", amount: 100, from: cur, to: TWD_DEF };
    }
  }
  return { kind: "single", cur };
}

// ── 資料 ────────────────────────────────────────────────────────────

export interface FxData {
  /** rates[code] = 1 TWD 可換多少該幣別 */
  rates: Record<string, number>;
  updatedUtc: string;
}

export async function fetchFx(): Promise<FxData> {
  return cached("fx:latest-twd", FX_CACHE_MS, async () => {
    const res = await fetchWithTimeout(FX_API_URL, {}, 8000);
    if (!res.ok) throw new Error(`fx api ${res.status}`);
    const json = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_utc?: string };
    if (json.result !== "success" || !json.rates) throw new Error("fx api bad payload");
    return { rates: json.rates, updatedUtc: json.time_last_update_utc ?? "" };
  });
}

/** 1 單位外幣 = 多少台幣 */
export function twdPerUnit(data: FxData, code: string): number | null {
  const r = data.rates[code];
  if (!r || r <= 0) return null;
  return 1 / r;
}

function fmtTwd(n: number): string {
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 10) return n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

function fmtForeign(n: number): string {
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (n >= 100) return n.toFixed(1).replace(/\.0$/, "");
  return n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function rateLine(data: FxData, cur: CurrencyDef): string | null {
  const per = twdPerUnit(data, cur.code);
  if (per === null) return null;
  const unit = cur.unit ?? 1;
  if (unit > 1) return `${cur.flag} ${cur.name}:${unit} ${cur.code} ≈ ${fmtTwd(per * unit)} 台幣`;
  return `${cur.flag} ${cur.name}:1 ${cur.code} ≈ ${fmtTwd(per)} 台幣`;
}

const SOURCE_NOTE = "(市場匯率,每日更新;實際換匯以銀行牌告為準)";

export async function fxReply(intent: FxIntent): Promise<LineMessage[]> {
  let data: FxData;
  try {
    data = await fetchFx();
  } catch {
    return [textMessage("匯率資料暫時抓不到,等一下再問我一次 🙏")];
  }

  if (intent.kind === "overview") {
    const lines = OVERVIEW_CODES
      .map((code) => CURRENCIES.find((c) => c.code === code)!)
      .map((cur) => rateLine(data, cur))
      .filter((x): x is string => x !== null);
    return [
      textMessage(
        `💱 今日匯率(對台幣)\n${lines.join("\n")}\n\n查單一幣別:「日幣多少」\n換算:「100美金多少台幣」「5000台幣換日幣」\n${SOURCE_NOTE}`,
      ),
    ];
  }

  if (intent.kind === "single") {
    const cur = intent.cur;
    const per = twdPerUnit(data, cur.code);
    if (per === null) return [textMessage(`暫時查不到${cur.name}的匯率 🙏`)];
    const rate = data.rates[cur.code]!;
    const unit = cur.unit ?? 1;
    const lines = [
      `${cur.flag} ${cur.name}(${cur.code})匯率`,
      unit > 1 ? `${unit} ${cur.code} ≈ ${fmtTwd(per * unit)} 台幣` : `1 ${cur.code} ≈ ${fmtTwd(per)} 台幣`,
      `1000 台幣 ≈ ${fmtForeign(1000 * rate)} ${cur.code}`,
      SOURCE_NOTE,
    ];
    return [textMessage(lines.join("\n"))];
  }

  // convert
  const { amount, from, to } = intent;
  let result: number;
  if (from.code === "TWD") {
    const rate = data.rates[to.code];
    if (!rate) return [textMessage(`暫時查不到${to.name}的匯率 🙏`)];
    result = amount * rate;
    return [
      textMessage(
        `💱 ${fmtForeign(amount)} 台幣 ≈ ${fmtForeign(result)} ${to.code}(${to.name})\n(1 台幣 ≈ ${fmtForeign(rate)} ${to.code})\n${SOURCE_NOTE}`,
      ),
    ];
  }
  const per = twdPerUnit(data, from.code);
  if (per === null) return [textMessage(`暫時查不到${from.name}的匯率 🙏`)];
  result = amount * per;
  return [
    textMessage(
      `💱 ${fmtForeign(amount)} ${from.code}(${from.name}) ≈ ${fmtTwd(result)} 台幣\n(1 ${from.code} ≈ ${fmtTwd(per)} 台幣)\n${SOURCE_NOTE}`,
    ),
  ];
}

export const FX_GUIDE_TEXT =
  "想查匯率?這樣問我就會查:\n・匯率(看主要幣別總覽)\n・日幣多少\n・100美金多少台幣\n・5000台幣換日幣\n(市場匯率,每日更新)";
