import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { cached } from "../cache";

// ════════════════════════════════════════════════════════════════════════
// 加密貨幣價格 — CoinGecko 免費端點(免金鑰):
//   /api/v3/simple/price?ids=...&vs_currencies=twd,usd&include_24hr_change=true
// 免費層有速率限制(共用 IP 約每分鐘十餘次),本地快取 60 秒擋連打;
// 價格本來就秒級跳動,60 秒快取對「看一下多少」的使用情境足夠。
// 只做查價,不做買賣建議;回覆固定帶風險提醒一行。
//
// 路由邊界:要有「加密貨幣/幣價」字眼,或認得的幣名(比特幣/以太幣/
// BTC/ETH…)才成立。幣名與 fx 的法幣別名不重疊,不會互搶。
// ════════════════════════════════════════════════════════════════════════

const CRYPTO_CACHE_MS = 60 * 1000;

export function isCryptoEnabled(): boolean {
  return true; // 免金鑰,永遠可用
}

interface CoinDef {
  id: string;
  symbol: string;
  name: string;
  aliases: string[];
}

const COINS: CoinDef[] = [
  { id: "bitcoin", symbol: "BTC", name: "比特幣", aliases: ["比特幣", "BTC"] },
  { id: "ethereum", symbol: "ETH", name: "以太幣", aliases: ["以太幣", "以太坊", "ETH"] },
  { id: "solana", symbol: "SOL", name: "Solana", aliases: ["Solana", "SOL"] },
  { id: "dogecoin", symbol: "DOGE", name: "狗狗幣", aliases: ["狗狗幣", "DOGE"] },
  { id: "ripple", symbol: "XRP", name: "瑞波幣", aliases: ["瑞波幣", "XRP"] },
  { id: "tether", symbol: "USDT", name: "泰達幣", aliases: ["泰達幣", "USDT"] },
  { id: "binancecoin", symbol: "BNB", name: "幣安幣", aliases: ["幣安幣", "BNB"] },
  { id: "cardano", symbol: "ADA", name: "艾達幣", aliases: ["艾達幣", "ADA"] },
  { id: "polkadot", symbol: "DOT", name: "波卡幣", aliases: ["波卡幣", "DOT"] },
  { id: "litecoin", symbol: "LTC", name: "萊特幣", aliases: ["萊特幣", "LTC"] },
];

const OVERVIEW_IDS = ["bitcoin", "ethereum", "solana"];

function findCoin(text: string): CoinDef | undefined {
  const up = text.toUpperCase();
  return COINS.find((c) => c.aliases.some((a) => up.includes(a.toUpperCase())));
}

/** 訊息裡有沒有加密貨幣意圖。 */
export function hasCryptoKeyword(raw: string): boolean {
  const text = raw ?? "";
  if (/加密貨幣|虛擬貨幣|幣價|幣圈/.test(text)) return true;
  return findCoin(text) !== undefined;
}

export type CryptoIntent = { kind: "overview" } | { kind: "single"; coin: CoinDef };

export function parseCryptoIntent(raw: string): CryptoIntent | null {
  const text = (raw ?? "").replace(/臺/g, "台").trim();
  if (!hasCryptoKeyword(text)) return null;
  const coin = findCoin(text);
  if (!coin) return { kind: "overview" };
  return { kind: "single", coin };
}

// ── 資料 ────────────────────────────────────────────────────────────

interface CoinPrice {
  twd: number;
  usd: number;
  twdChange24h: number | null;
}

type PriceMap = Partial<Record<string, CoinPrice>>;

async function fetchPrices(ids: string[]): Promise<PriceMap> {
  const key = `crypto:${[...ids].sort().join(",")}`;
  return cached(key, CRYPTO_CACHE_MS, async () => {
    const url =
      `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(",")}` +
      `&vs_currencies=twd,usd&include_24hr_change=true`;
    const res = await fetchWithTimeout(url, {}, 8000);
    if (!res.ok) throw new Error(`coingecko ${res.status}`);
    const json = (await res.json()) as Record<string, { twd?: number; usd?: number; twd_24h_change?: number }>;
    const out: PriceMap = {};
    for (const id of ids) {
      const row = json[id];
      if (row && typeof row.twd === "number") {
        out[id] = { twd: row.twd, usd: row.usd ?? 0, twdChange24h: typeof row.twd_24h_change === "number" ? row.twd_24h_change : null };
      }
    }
    if (Object.keys(out).length === 0) throw new Error("coingecko empty payload");
    return out;
  });
}

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return n.toFixed(4);
}

function changeText(ch: number | null): string {
  if (ch === null) return "";
  const arrow = ch > 0 ? "📈" : ch < 0 ? "📉" : "➖";
  return ` ${arrow} 24h ${ch > 0 ? "+" : ""}${ch.toFixed(1)}%`;
}

function priceLine(coin: CoinDef, p: CoinPrice): string {
  return `🪙 ${coin.name}(${coin.symbol}):${fmtPrice(p.twd)} 台幣${changeText(p.twdChange24h)}`;
}

const RISK_NOTE = "(價格來源 CoinGecko,波動大,僅供參考不是投資建議)";

export async function cryptoReply(intent: CryptoIntent): Promise<LineMessage[]> {
  if (intent.kind === "overview") {
    let prices: PriceMap;
    try {
      prices = await fetchPrices(OVERVIEW_IDS);
    } catch {
      return [textMessage("幣價暫時抓不到(CoinGecko 忙線中),等一下再問我一次 🙏")];
    }
    const lines = OVERVIEW_IDS
      .map((id) => COINS.find((c) => c.id === id)!)
      .filter((coin) => prices[coin.id])
      .map((coin) => priceLine(coin, prices[coin.id]!));
    return [
      textMessage(
        `🪙 主流幣價(對台幣)\n${lines.join("\n")}\n\n查單一幣:「比特幣多少」「狗狗幣」\n${RISK_NOTE}`,
      ),
    ];
  }

  const coin = intent.coin;
  let prices: PriceMap;
  try {
    prices = await fetchPrices([coin.id]);
  } catch {
    return [textMessage("幣價暫時抓不到(CoinGecko 忙線中),等一下再問我一次 🙏")];
  }
  const p = prices[coin.id];
  if (!p) return [textMessage(`暫時查不到${coin.name}的價格 🙏`)];
  return [
    textMessage(
      `🪙 ${coin.name}(${coin.symbol})\n台幣:${fmtPrice(p.twd)} 元\n美金:${fmtPrice(p.usd)} USD${changeText(p.twdChange24h)}\n${RISK_NOTE}`,
    ),
  ];
}

export const CRYPTO_GUIDE_TEXT =
  "想查幣價?這樣問我就會查:\n・加密貨幣(看主流幣總覽)\n・比特幣多少\n・狗狗幣\n(價格來源 CoinGecko,僅供參考)";
