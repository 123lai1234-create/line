import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { cached } from "../cache";

// ════════════════════════════════════════════════════════════════════════
// 統一發票 + 台彩開獎查詢(免金鑰):
//   發票:財政部電子發票整合服務平台官方 RSS
//     https://invoice.etax.nat.gov.tw/invoice.xml
//     每期一個 item:title「115年 09~10月」、description 內含
//     特別獎/特獎/頭獎號碼(HTML <p> 包著),正則解析即可,不需 XML 庫。
//   台彩:台灣彩券官方 API(www.taiwanlottery.com 網頁同款端點)
//     https://api.taiwanlottery.com/TLCAPIWeB/Lottery/{Game}Result
//       ?period=&month=YYYY-MM&pageNum=1&pageSize=5
//     回傳 { content: { <game>Res: [{ period, lotteryDate,
//       drawNumberSize: [...主號(由小到大), 特別號/第二區] ,
//       *JackpotAssign: { winnerCount, perPrize } }] } }
//     端點名與欄位形狀查證:開源專案 adsandcode/taiwan-lottery 的
//     fixtures(2026-10 錄下的官方回應)逐欄對照,非猜測。
//     注意:官方 API 對部分國外/機房 IP 會回 403;Render 若被擋,
//     回覆會明說「官網暫時擋住」,不掰號碼。發票那邊沒有這問題。
//   台彩官方每晚 21:30 公布號碼、22:00 公布獎金,剛開獎時查到
//   舊一期是正常現象,回覆會帶期別與日期讓使用者自己核對。
//
// 路由邊界:「發票」或台彩遊戲名(威力彩/大樂透/今彩539/台彩)
// 才成立;「樂透」泛稱分不出遊戲,不搶,留給腦閒聊。
// ════════════════════════════════════════════════════════════════════════

const INVOICE_URL = "https://invoice.etax.nat.gov.tw/invoice.xml";
const LOTTO_API_BASE = "https://api.taiwanlottery.com/TLCAPIWeB/Lottery";
const INVOICE_CACHE_MS = 6 * 60 * 60 * 1000;
const LOTTO_CACHE_MS = 30 * 60 * 1000;

export function isLotteryEnabled(): boolean {
  return true; // 免金鑰
}

// ── 意圖 ────────────────────────────────────────────────────────────

export type LotteryIntent =
  | { kind: "invoice" }
  | { kind: "invoice-check"; digits: string }
  | { kind: "lotto"; game: LottoGame }
  | { kind: "lotto-all" };

interface LottoGame {
  id: string;
  name: string;
  endpoint: string;
  mainCount: number;
  extraLabel: string | null; // 特別號 / 第二區 / null
}

const GAMES: LottoGame[] = [
  { id: "superlotto", name: "威力彩", endpoint: "SuperLotto638Result", mainCount: 6, extraLabel: "第二區" },
  { id: "lotto649", name: "大樂透", endpoint: "Lotto649Result", mainCount: 6, extraLabel: "特別號" },
  { id: "daily539", name: "今彩539", endpoint: "Daily539Result", mainCount: 5, extraLabel: null },
];

function findGame(text: string): LottoGame | undefined {
  if (/威力彩/.test(text)) return GAMES[0];
  if (/大樂透/.test(text)) return GAMES[1];
  if (/今彩\s?539|539/.test(text)) return GAMES[2];
  return undefined;
}

export function hasLotteryKeyword(raw: string): boolean {
  const text = raw ?? "";
  if (/發票|台彩|彩券|威力彩|大樂透|今彩/.test(text)) return true;
  return false;
}

export function parseLotteryIntent(raw: string): LotteryIntent | null {
  const text = (raw ?? "").replace(/臺/g, "台").trim();
  if (!hasLotteryKeyword(text)) return null;

  if (/發票/.test(text)) {
    const digits = text.replace(/\D/g, "");
    if (digits.length === 8 || digits.length === 3) return { kind: "invoice-check", digits };
    return { kind: "invoice" };
  }
  const game = findGame(text);
  if (game) return { kind: "lotto", game };
  if (/台彩|彩券|開獎/.test(text)) return { kind: "lotto-all" };
  return { kind: "lotto-all" };
}

// ── 發票 ────────────────────────────────────────────────────────────

export interface InvoicePeriod {
  title: string;
  special: string; // 特別獎(1000萬)
  grand: string; // 特獎(200萬)
  first: string[]; // 頭獎(三組)
}

function parseInvoiceXml(xml: string): InvoicePeriod[] {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  const out: InvoicePeriod[] = [];
  for (const item of items) {
    const title = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/)?.[1] ?? "";
    const desc = item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/)?.[1] ?? "";
    const special = desc.match(/特別獎：(\d{8})/)?.[1];
    const grand = desc.match(/特獎：(\d{8})/)?.[1];
    const firstRaw = desc.match(/頭獎：([\d、]+)/)?.[1];
    if (!title || !special || !grand || !firstRaw) continue;
    out.push({ title, special, grand, first: firstRaw.split("、").filter(Boolean) });
  }
  return out;
}

export async function fetchInvoice(): Promise<InvoicePeriod[]> {
  return cached("lottery:invoice", INVOICE_CACHE_MS, async () => {
    const res = await fetchWithTimeout(INVOICE_URL, {}, 20000);
    if (!res.ok) throw new Error(`invoice ${res.status}`);
    const periods = parseInvoiceXml(await res.text());
    if (periods.length === 0) throw new Error("invoice parse empty");
    return periods;
  });
}

function invoiceText(p: InvoicePeriod): string {
  return [
    `🧾 統一發票 ${p.title} 中獎號碼`,
    `特別獎(1000萬):${p.special}`,
    `特獎(200萬):${p.grand}`,
    `頭獎(20萬):${p.first.join("、")}`,
    "頭獎末三碼相同也有六獎 200 元喔",
    "對獎:傳「發票 12345678」或末三碼給我,我幫你對",
    "(資料來源:財政部電子發票平台)",
  ].join("\n");
}

function invoiceCheckText(p: InvoicePeriod, digits: string): string {
  if (digits.length === 8) {
    if (digits === p.special) return `🎉🎉 中了!${digits} 是 ${p.title} 特別獎,1000 萬!快去領獎!`;
    if (digits === p.grand) return `🎉 中了!${digits} 是 ${p.title} 特獎,200 萬!`;
    const hit = p.first.find((f) => f === digits);
    if (hit) return `🎉 中了!${digits} 是 ${p.title} 頭獎,20 萬!`;
    const tail3 = p.first.some((f) => f.slice(-3) === digits.slice(-3));
    const tail4 = p.first.some((f) => f.slice(-4) === digits.slice(-4));
    const tail5 = p.first.some((f) => f.slice(-5) === digits.slice(-5));
    const tail6 = p.first.some((f) => f.slice(-6) === digits.slice(-6));
    const tail7 = p.first.some((f) => f.slice(-7) === digits.slice(-7));
    if (tail7) return `🎉 ${digits} 對中 ${p.title} 頭獎末 7 碼:二獎 4 萬元!`;
    if (tail6) return `🎉 ${digits} 對中 ${p.title} 頭獎末 6 碼:三獎 1 萬元!`;
    if (tail5) return `🎉 ${digits} 對中 ${p.title} 頭獎末 5 碼:四獎 4,000 元!`;
    if (tail4) return `🎉 ${digits} 對中 ${p.title} 頭獎末 4 碼:五獎 1,000 元!`;
    if (tail3) return `🎉 ${digits} 對中 ${p.title} 頭獎末 3 碼:六獎 200 元!`;
    return `${digits} 這期(${p.title})沒中 😢 特別獎 ${p.special}、特獎 ${p.grand}、頭獎 ${p.first.join("、")}`;
  }
  // 末三碼
  const hit = p.first.some((f) => f.slice(-3) === digits);
  return hit
    ? `🎉 末三碼 ${digits} 有對中 ${p.title} 頭獎末三碼,至少六獎 200 元!完整號碼傳給我可以再確認有沒有更大的獎`
    : `末三碼 ${digits} 沒有對中 ${p.title} 頭獎末三碼,這期沒中六獎。`;
}

// ── 台彩 ────────────────────────────────────────────────────────────

interface LottoDraw {
  period: number;
  dateLabel: string;
  main: number[];
  extra: number | null;
  jackpotWinners: number | null;
  jackpotPerPrize: number | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function taipeiMonth(offset: number): string {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

function parseLottoDraw(game: LottoGame, json: unknown): LottoDraw | null {
  const content = (json as { content?: Record<string, unknown> })?.content;
  if (!content) return null;
  // res 陣列的 key 各遊戲不同(lotto649Res / superLotto638Res / ...),
  // 不寫死:找 content 裡第一個「元素帶 period 與 drawNumberSize」的陣列。
  let rows: Record<string, unknown>[] | null = null;
  for (const v of Object.values(content)) {
    if (Array.isArray(v) && v.length > 0 && typeof v[0] === "object" && v[0] !== null && "drawNumberSize" in (v[0] as object)) {
      rows = v as Record<string, unknown>[];
      break;
    }
  }
  if (!rows || rows.length === 0) return null;
  const latest = rows.reduce((a, b) => (Number(b.period) > Number(a.period) ? b : a));
  const nums = (latest.drawNumberSize as number[]).map(Number);
  if (nums.length < game.mainCount) return null;
  const main = nums.slice(0, game.mainCount);
  const extra = game.extraLabel !== null && nums.length > game.mainCount ? nums[game.mainCount] : null;
  // 頭獎分配 key 各遊戲不同(jackpotAssign / super638JackpotAssign),用後綴找
  let jackpotWinners: number | null = null;
  let jackpotPerPrize: number | null = null;
  for (const [k, v] of Object.entries(latest)) {
    if (/jackpotassign$/i.test(k) && v && typeof v === "object") {
      const j = v as { winnerCount?: number; perPrize?: number };
      jackpotWinners = typeof j.winnerCount === "number" ? j.winnerCount : null;
      jackpotPerPrize = typeof j.perPrize === "number" ? j.perPrize : null;
    }
  }
  const dateRaw = String(latest.lotteryDate ?? "");
  const dateLabel = dateRaw ? dateRaw.slice(0, 10) : "";
  return { period: Number(latest.period), dateLabel, main, extra, jackpotWinners, jackpotPerPrize };
}

async function fetchLatestDraw(game: LottoGame): Promise<LottoDraw | null> {
  return cached(`lottery:${game.id}`, LOTTO_CACHE_MS, async () => {
    for (const offset of [0, -1]) {
      const month = taipeiMonth(offset);
      const url = `${LOTTO_API_BASE}/${game.endpoint}?period=&month=${month}&pageNum=1&pageSize=10`;
      const res = await fetchWithTimeout(url, { headers: { "User-Agent": "donttalk-line-bot/1.0" } }, 8000);
      if (!res.ok) throw new Error(`taiwanlottery ${res.status}`);
      const draw = parseLottoDraw(game, await res.json());
      if (draw) return draw;
    }
    return null;
  });
}

function lottoText(game: LottoGame, d: LottoDraw): string {
  const lines = [
    `🎰 ${game.name} 第 ${d.period} 期(${d.dateLabel})`,
    `開獎號碼:${d.main.map(pad2).join(" ")}${d.extra !== null ? ` + ${game.extraLabel} ${pad2(d.extra)}` : ""}`,
  ];
  if (d.jackpotWinners !== null) {
    lines.push(
      d.jackpotWinners > 0
        ? `頭獎:${d.jackpotWinners} 注中獎,每注 ${(d.jackpotPerPrize ?? 0).toLocaleString("en-US")} 元`
        : "頭獎:槓龜,沒人中",
    );
  }
  return lines.join("\n");
}

// ── 回覆 ────────────────────────────────────────────────────────────

export async function lotteryReply(intent: LotteryIntent): Promise<LineMessage[]> {
  if (intent.kind === "invoice" || intent.kind === "invoice-check") {
    let periods: InvoicePeriod[];
    try {
      periods = await fetchInvoice();
    } catch {
      return [textMessage("發票開獎資料暫時抓不到,等一下再問我一次 🙏")];
    }
    const latest = periods[0];
    if (intent.kind === "invoice") return [textMessage(invoiceText(latest))];
    return [textMessage(invoiceCheckText(latest, intent.digits) + `\n(對的是最新一期 ${latest.title})`)];
  }

  if (intent.kind === "lotto") {
    let draw: LottoDraw | null;
    try {
      draw = await fetchLatestDraw(intent.game);
    } catch {
      return [textMessage(`台彩官網暫時擋住查詢或忙線中,${intent.game.name} 等一下再問我一次 🙏(號碼以台彩官方公告為準)`)];
    }
    if (!draw) return [textMessage(`暫時查不到${intent.game.name}的開獎資料 🙏(台彩每晚 21:30 才公布當期號碼)`)];
    return [textMessage(lottoText(intent.game, draw) + "\n(資料來源:台灣彩券官方 API)")];
  }

  // lotto-all:三個遊戲一起
  const parts: string[] = [];
  let anyOk = false;
  for (const game of GAMES) {
    try {
      const draw = await fetchLatestDraw(game);
      if (draw) {
        parts.push(lottoText(game, draw));
        anyOk = true;
      } else {
        parts.push(`🎰 ${game.name}:暫時查不到`);
      }
    } catch {
      parts.push(`🎰 ${game.name}:官網暫時擋住查詢`);
    }
  }
  if (!anyOk) {
    return [textMessage("台彩官網暫時擋住查詢,等一下再問我一次 🙏 發票開獎可以照常查:傳「發票開獎」給我")];
  }
  return [textMessage(parts.join("\n\n") + "\n(資料來源:台灣彩券官方 API,號碼以官方公告為準)")];
}

export const LOTTERY_GUIDE_TEXT =
  "想看開獎?這樣問我就會查:\n・發票開獎(最新一期中獎號碼)\n・發票 12345678(幫你對獎)\n・威力彩 / 大樂透 / 今彩539(最新開獎)\n・台彩開獎(三種一起看)";
