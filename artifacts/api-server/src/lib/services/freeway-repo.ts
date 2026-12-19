import { cached } from "../cache";
import { tdxGet } from "./tdx";

// ════════════════════════════════════════════════════════════════════════
// 高速公路靜態資料 Repository — 國道路段清單與壅塞級別定義的「唯一」
// 存取點(比照 stations-repo / parking-repo 的模式)。
// ────────────────────────────────────────────────────────────────────────
// 策略:TDX 免費額度很緊,靜態資料一律集中經這個 repo 存取(程序內
// 快取包 TDX 同步 loader),service(freeway.ts)不直接打 TDX 路段
// 基本資料端點。之後改成「先同步進 DB、查詢讀 DB」時只改本檔案。
//
// 端點與欄位以交通部「即時路況資料標準」v2 與 TDX Road/Traffic
// 規格查證(2026-12-19;本機無 TDX 憑證,無金鑰實打四支端點皆回
// 401,確認路徑存在;欄位形狀另以 TDX 規格轉錄的 SDK 型別交叉比對,
// 比照 bike/parking 的查證方式,非真金鑰實打):
//   - 路段基本資料:/v2/Road/Traffic/Section/Freeway
//     欄位:SectionID / SectionName(中文描述,形如「國道1號(基隆端
//     到基隆)」) / RoadID / RoadName / RoadDirection(N/S/E/W…) /
//     RoadSection{Start, End}(起迄點名,多為交流道名) /
//     SectionLength(公里) / SectionMile{StartKM, EndKM}(字串) /
//     SpeedLimit。
//   - 壅塞級別定義:/v2/Road/Traffic/CongestionLevel/Freeway
//     欄位:CongestionLevelID / Levels[]{Level, LevelName, …}。
//     標準級別:-1=封閉、0=未知、1=順暢、2=車多、3=壅塞、
//     4=嚴重壅塞、5=極度壅塞。Live 端點的 CongestionLevel 是字串,
//     要配 CongestionLevelID 來這裡查 LevelName;查不到時 service
//     退回內建對照表。
//   - 即時路況 /v2/Road/Traffic/Live/Freeway 與消息
//     /v2/Road/Traffic/Live/News/Freeway 是即時資料,不進 repo,
//     由 freeway.ts 自帶 60 秒短快取(分頁抓取共用本檔的
//     fetchFreewayAllPages)。
//   - OData $top 預設只有 30 筆,loader 一律 $top/$skip 分頁抓全量。
//
// 快取:路段與級別定義都是靜態資料,24 小時(與 parking-repo 同級)。
// ════════════════════════════════════════════════════════════════════════

export const FREEWAY_API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Road/Traffic";
const STATIC_CACHE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

// ── 國道清單與別名 ─────────────────────────────────────────────────
export interface FreewayDef {
  /** 編號鍵:"1"、"3甲"、"10"…(與路段資料解析出的鍵一致) */
  key: string;
  /** 顯示名:國道一號 */
  label: string;
  /** 正式別稱:中山高速公路(顯示用,可空) */
  name: string;
  /** 使用者常講的別名(解析意圖用) */
  aliases: string[];
}

export const FREEWAYS: FreewayDef[] = [
  { key: "1", label: "國道一號", name: "中山高速公路", aliases: ["中山高"] },
  { key: "2", label: "國道二號", name: "機場系統", aliases: ["機場系統"] },
  { key: "3", label: "國道三號", name: "福爾摩沙高速公路", aliases: ["福高", "福爾摩沙", "二高"] },
  { key: "3甲", label: "國道三甲", name: "台北聯絡道", aliases: ["國三甲", "台北聯絡道"] },
  { key: "4", label: "國道四號", name: "台中環線", aliases: ["台中環線"] },
  { key: "5", label: "國道五號", name: "北宜高速公路", aliases: ["北宜高", "雪山隧道", "雪隧"] },
  { key: "6", label: "國道六號", name: "水沙連高速公路", aliases: ["水沙連"] },
  { key: "8", label: "國道八號", name: "台南支線", aliases: ["台南支線"] },
  { key: "10", label: "國道十號", name: "高雄支線", aliases: ["高雄支線"] },
];

export function freewayByKey(key: string): FreewayDef | null {
  return FREEWAYS.find((f) => f.key === key) ?? null;
}

// ── TDX OData 分頁抓全量(比照 parking-repo 的 fetchParkingAllPages) ──
/**
 * 任一頁失敗就整批丟錯(上層 cached 不寫快取,下次重試)。
 * TDX v2 正常回裸陣列;若遇到包一層的回應,取第一個陣列欄位容錯。
 */
export async function fetchFreewayAllPages<T>(baseUrl: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const data = await tdxGet<unknown>(`${baseUrl}${sep}$top=${PAGE_SIZE}&$skip=${page * PAGE_SIZE}`);
    if (data === null || data === undefined) {
      throw new Error(`TDX freeway page unavailable: ${baseUrl}`);
    }
    const rows = (Array.isArray(data)
      ? data
      : (Object.values(data as Record<string, unknown>).find((v) => Array.isArray(v)) as unknown[] | undefined)) as T[] | undefined;
    if (!rows) throw new Error(`TDX freeway page shape unexpected: ${baseUrl}`);
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

// ── 路段基本資料 ────────────────────────────────────────────────────
export interface FreewaySection {
  sectionId: string;
  /** 國道編號鍵(由 RoadName/SectionName 解析,如 "1"、"3甲") */
  freewayKey: string;
  /** 方向代碼:N/S/E/W…(原文) */
  direction: string;
  /** 顯示用方向:北上/南下/東向/西向 */
  directionLabel: string;
  /** 起點名(原文,如「基隆端」「南港系統」) */
  startName: string;
  /** 迄點名(原文) */
  endName: string;
  /** 比對用起點名(去掉「系統/交流道/端」尾綴、臺→台) */
  startKey: string;
  /** 比對用迄點名 */
  endKey: string;
  /** 顯示用路段名:基隆端到基隆(取自 SectionName 括號內文) */
  routeLabel: string;
  startKm: number | null;
  endKm: number | null;
  lengthKm: number | null;
}

interface RawSection {
  SectionID?: string;
  SectionName?: string;
  RoadName?: string;
  RoadDirection?: string;
  RoadSection?: { Start?: string; End?: string };
  SectionLength?: number | null;
  SectionMile?: { StartKM?: string | number; EndKM?: string | number };
}

const DIRECTION_LABELS: Record<string, string> = {
  N: "北上",
  S: "南下",
  E: "東向",
  W: "西向",
};

/** 國道編號解析:「國道1號」「國道3甲」→ "1"、"3甲";解析不到回 null。 */
export function parseFreewayKey(text: string | undefined): string | null {
  if (!text) return null;
  const m = text.replace(/臺/g, "台").match(/國道\s*(\d+)\s*(甲|乙)?/);
  if (!m) return null;
  return m[2] ? `${m[1]}${m[2]}` : m[1];
}

/** 交流道名比對正規化:臺→台、去尾綴(系統交流道/交流道/系統/端)。 */
export function interchangeKey(name: string): string {
  let s = (name ?? "").replace(/臺/g, "台").trim();
  s = s.replace(/(系統交流道|交流道|系統|端)$/, "").trim();
  return s;
}

function kmValue(v: string | number | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** SectionName 括號內文(「國道1號(基隆端到基隆)」→「基隆端到基隆」)。 */
function routeLabelOf(sectionName: string, startName: string, endName: string): string {
  const m = sectionName.match(/[（(]([^（）()]*)[）)]/);
  if (m && m[1].trim()) return m[1].replace(/臺/g, "台").trim();
  if (startName && endName) return `${startName}到${endName}`;
  return sectionName.replace(/臺/g, "台").trim();
}

async function loadSections(): Promise<FreewaySection[]> {
  const data = await fetchFreewayAllPages<RawSection>(
    `${FREEWAY_API_BASE}/Section/Freeway?$format=JSON`,
  );
  const out: FreewaySection[] = [];
  for (const s of data) {
    if (!s.SectionID) continue;
    const freewayKey = parseFreewayKey(s.RoadName) ?? parseFreewayKey(s.SectionName);
    if (!freewayKey) continue;
    const startName = (s.RoadSection?.Start ?? "").replace(/臺/g, "台").trim();
    const endName = (s.RoadSection?.End ?? "").replace(/臺/g, "台").trim();
    const direction = (s.RoadDirection ?? "").trim().toUpperCase();
    out.push({
      sectionId: s.SectionID,
      freewayKey,
      direction,
      directionLabel: DIRECTION_LABELS[direction] ?? (direction ? `${direction}向` : ""),
      startName,
      endName,
      startKey: interchangeKey(startName),
      endKey: interchangeKey(endName),
      routeLabel: routeLabelOf(s.SectionName ?? "", startName, endName),
      startKm: kmValue(s.SectionMile?.StartKM),
      endKm: kmValue(s.SectionMile?.EndKM),
      lengthKm: typeof s.SectionLength === "number" ? s.SectionLength : null,
    });
  }
  return out;
}

/** 全部國道路段清單;同步失敗且無快取回 null(空陣列是合法結果)。 */
export async function getFreewaySections(): Promise<FreewaySection[] | null> {
  try {
    return await cached("freeway-repo:sections", STATIC_CACHE_MS, loadSections);
  } catch {
    return null;
  }
}

// ── 壅塞級別定義 ────────────────────────────────────────────────────
interface RawCongestionLevelSet {
  CongestionLevelID?: string;
  Levels?: { Level?: number; LevelName?: string }[];
}

/** 查級別文字:key = `${CongestionLevelID}:${Level}` → LevelName。 */
export type CongestionLevelNames = Map<string, string>;

async function loadCongestionNames(): Promise<CongestionLevelNames> {
  const data = await fetchFreewayAllPages<RawCongestionLevelSet>(
    `${FREEWAY_API_BASE}/CongestionLevel/Freeway?$format=JSON`,
  );
  const map: CongestionLevelNames = new Map();
  for (const set of data) {
    if (!set.CongestionLevelID) continue;
    for (const lv of set.Levels ?? []) {
      if (typeof lv.Level === "number" && lv.LevelName) {
        map.set(`${set.CongestionLevelID}:${lv.Level}`, lv.LevelName.replace(/臺/g, "台").trim());
      }
    }
  }
  return map;
}

/** 壅塞級別定義;失敗回 null(service 退回內建對照表)。 */
export async function getCongestionNames(): Promise<CongestionLevelNames | null> {
  try {
    return await cached("freeway-repo:congestion", STATIC_CACHE_MS, loadCongestionNames);
  } catch {
    return null;
  }
}
