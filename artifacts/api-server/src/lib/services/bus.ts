import { textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 查公車即時到站 — 以站牌名查各路線預估到站時間,
// 資料來源:交通部 TDX v2 Bus/EstimatedTimeOfArrival/City。
// 認證共用 tdx.ts,與台鐵/高鐵共用同一組 TDX_CLIENT_ID /
// TDX_CLIENT_SECRET。
//
// 查詢方式:訊息含「公車」+ 站牌名(例:「公車 台北車站」)。
//   城市先查 Taipei,查不到再查 NewTaipei;訊息帶「新北」線索
//   (例:「公車 新北 板橋車站」)時改先查 NewTaipei。
//   站牌名在 TDX 是「臺北車站」這種寫法,查詢時台/臺兩種都試。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Bus/EstimatedTimeOfArrival/City";
const ETA_CACHE_MS = 20 * 1000;
const MAX_LINES = 10;

const CITIES = [
  { id: "Taipei", label: "台北市" },
  { id: "NewTaipei", label: "新北市" },
] as const;

type City = (typeof CITIES)[number];

/** 訊息裡有沒有公車關鍵字。 */
export function hasBusKeyword(raw: string): boolean {
  return /公車|巴士/.test(raw);
}

export interface BusIntent {
  stopName: string;
  /** 訊息帶「新北」線索 → 先查 NewTaipei */
  preferNewTaipei: boolean;
}

/**
 * 從訊息文字解析站牌名。一定要有「公車」關鍵字才算數。
 * 認得的句型:「公車 台北車站」「公車 新北 板橋車站」「查公車 捷運劍潭站」。
 * 只打「公車」或「公車到站」(選單按鈕文字)→ 回 null,router 回範例說明。
 */
export function parseBusIntent(raw: string): BusIntent | null {
  if (!hasBusKeyword(raw)) return null;
  let cleaned = raw.trim();
  const preferNewTaipei = /^公車\s*新北市?\s/.test(cleaned) || /新北/.test(cleaned);
  cleaned = cleaned
    .replace(/公車|巴士/g, "")
    .replace(/即時到站|到站時間|到站/g, "")
    .replace(/^查詢|^查/, "")
    .trim()
    .replace(/^新北市?\s+/, "")
    .replace(/^台[北臺]市?\s+/, "")
    .trim();
  if (!cleaned) return null;
  return { stopName: cleaned, preferNewTaipei };
}

// ── 預估到站查詢 ───────────────────────────────────────────────────
export interface EtaItem {
  RouteName?: { Zh_tw?: string };
  Direction?: number;
  StopName?: { Zh_tw?: string };
  /** 預估到站秒數(StopStatus 非 0 時通常為 null) */
  EstimateTime?: number | null;
  /** 0:正常 1:尚未發車 2:交管不停靠 3:末班車已過 4:今日未營運 */
  StopStatus?: number;
}

/**
 * 用站牌名查某城市的 ETA。TDX 站名用「臺」字,使用者常打「台」,
 * 兩種寫法都用 eq 試一次;API 失敗回 null、查無資料回空陣列。
 */
async function fetchEta(cityId: string, stopName: string): Promise<EtaItem[] | null> {
  const variants = [
    ...new Set([stopName, stopName.replace(/台/g, "臺"), stopName.replace(/臺/g, "台")]),
  ];
  for (const v of variants) {
    const filter = encodeURIComponent(`StopName/Zh_tw eq '${v}'`);
    const data = await tdxGet<EtaItem[]>(`${API_BASE}/${cityId}?$format=JSON&$filter=${filter}`);
    if (data === null) return null;
    if (data.length > 0) return data;
  }
  return [];
}

/** ETA 變動快,只快取 20 秒;loader 失敗不寫快取(比照 train.ts 模式)。 */
async function getEta(cityId: string, stopName: string): Promise<EtaItem[] | null> {
  try {
    return await cached(`bus:eta:${cityId}:${stopName}`, ETA_CACHE_MS, async () => {
      const r = await fetchEta(cityId, stopName);
      if (r === null) throw new Error("TDX bus ETA unavailable");
      return r;
    });
  } catch {
    return null;
  }
}

// ── 回覆格式 ───────────────────────────────────────────────────────
const NO_DATA_SORT = Number.MAX_SAFE_INTEGER;

function etaText(item: EtaItem): { text: string; sortKey: number } {
  switch (item.StopStatus ?? 0) {
    case 1:
      return { text: "尚未發車", sortKey: NO_DATA_SORT - 4 };
    case 2:
      return { text: "交管不停靠", sortKey: NO_DATA_SORT - 3 };
    case 3:
      return { text: "末班車已過", sortKey: NO_DATA_SORT - 2 };
    case 4:
      return { text: "今日未營運", sortKey: NO_DATA_SORT - 1 };
    default:
      break;
  }
  const sec = item.EstimateTime;
  if (typeof sec !== "number") return { text: "無即時資料", sortKey: NO_DATA_SORT };
  if (sec <= 60) return { text: "即將到站", sortKey: sec };
  return { text: `${Math.round(sec / 60)} 分`, sortKey: sec };
}

function formatEta(city: City, queriedName: string, items: EtaItem[]): string {
  // 同路線同方向只留最近的一筆,依到站時間排序。
  const byRoute = new Map<string, { route: string; text: string; sortKey: number }>();
  for (const item of items) {
    const route = item.RouteName?.Zh_tw ?? "";
    if (!route) continue;
    const { text, sortKey } = etaText(item);
    const key = `${route}|${item.Direction ?? ""}`;
    const prev = byRoute.get(key);
    if (!prev || sortKey < prev.sortKey) byRoute.set(key, { route, text, sortKey });
  }
  const rows = [...byRoute.values()]
    .sort((a, b) => a.sortKey - b.sortKey)
    .slice(0, MAX_LINES);
  const stopLabel = items.find((i) => i.StopName?.Zh_tw)?.StopName?.Zh_tw ?? queriedName;
  const lines = rows.map((r) => `・${r.route}：${r.text}`);
  return `🚌 ${stopLabel}(${city.label})接下來的公車\n${lines.join("\n")}\n(即時資訊僅供參考;資料來源:交通部 TDX)`;
}

const EXAMPLE_HINT = "這樣問我就會查:\n・公車 台北車站\n・公車 捷運劍潭站\n・公車 新北 板橋車站";

/**
 * 組出公車到站回覆。先查預設城市,查無資料再查另一個城市;
 * 兩個城市都查不到 → 友善訊息(不丟錯誤、不靜默)。
 */
export async function busReply(intent: BusIntent): Promise<LineMessage[]> {
  const ordered = intent.preferNewTaipei ? [CITIES[1], CITIES[0]] : [CITIES[0], CITIES[1]];
  for (const city of ordered) {
    const items = await getEta(city.id, intent.stopName);
    if (items === null) {
      return [textMessage("公車到站查詢暫時失敗,請稍後再試 🙏")];
    }
    if (items.length > 0) {
      return [textMessage(formatEta(city, intent.stopName, items))];
    }
  }
  return [
    textMessage(
      `查不到站牌「${intent.stopName}」的公車資料 🤔 站牌名可能要打完整一點(例如站牌上寫的「臺北車站」)。\n${EXAMPLE_HINT}`,
    ),
  ];
}
