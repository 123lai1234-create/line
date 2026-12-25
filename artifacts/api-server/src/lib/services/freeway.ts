import { fetchWithTimeout, textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled, taipeiHhmm } from "./tdx";
import {
  FREEWAY_API_BASE,
  FREEWAYS,
  fetchFreewayAllPages,
  freewayByKey,
  getCongestionNames,
  getFreewaySections,
  interchangeKey,
  type CongestionLevelNames,
  type FreewayDef,
  type FreewaySection,
} from "./freeway-repo";

// ════════════════════════════════════════════════════════════════════════
// 查高速公路即時路況 — 某條國道的壅塞路段總覽,或「國道 A 到 B」的
// 行經路段即時速度與預估車程,資料來源:交通部 TDX v2 Road/Traffic
// (高速公路局)。認證共用 tdx.ts,與其他交通功能共用同一組金鑰。
// 靜態資料(路段清單/壅塞級別定義)一律走 freeway-repo.ts。
//
// 端點形狀以「即時路況資料標準」v2 + TDX 規格查證(2026-12-19;
// 本機無金鑰,實打回 401 確認路徑存在,欄位另以規格轉錄的 SDK
// 型別交叉比對,比照 bike/parking 的查證方式):
//   - 即時路況:/v2/Road/Traffic/Live/Freeway,欄位 SectionID /
//     TravelTime(秒;-1 = 封閉) / TravelSpeed(km/h;-1 = 封閉) /
//     CongestionLevelID / CongestionLevel(字串:"1"順暢…"5"極度
//     壅塞、"0"未知、"-1"封閉、"-99"資料異常) / DataCollectTime。
//     即時資料不進 repo,本檔自帶 60 秒短快取。
//   - 消息:/v2/Road/Traffic/Live/News/Freeway(Title/Language/
//     PublishTime;國道 feed 的 Description 依規格註記是缺的,只用
//     標題)。總覽時附上標題提到該國道的最新消息,最多 2 則。
//   - 2026-12-25 補官方備援(比照 rail-timetable 來源鏈):即時路況
//     TDX 失敗或回空時,改抓高速公路局交通資料庫的官方即時檔
//     tisvcloud.freeway.gov.tw/history/motc20/LiveTraffic.xml
//     (免金鑰、每分鐘更新、欄位與 TDX Live 完全同標準:SectionID/
//     TravelTime/TravelSpeed/CongestionLevel/DataCollectTime,
//     2026-12-25 經桌機實打驗證:229KB、UpdateTime 為當下分鐘)。
//     備援檔要過新鮮度(UpdateTime 距今 20 分鐘內)與 SectionID
//     對得上路段清單兩關,任一不過視為失敗;兩來源全滅才回
//     「查詢暫時失敗」。消息(News)沒有對應的官方公開檔,仍只走
//     TDX,抓不到就不附消息(不影響路況本體)。
//
// 路由邊界:本區塊在 router 裡排在問路(nav)之前——「去花蓮路況」
// 會被 parseNavIntent 當成目的地「花蓮路況」攔走;而 freeway 意圖
// 要求含路況/國道關鍵字、且句中有「怎麼搭/怎麼去」一律不接
// (parseFreewayIntent 直接回 null),不會搶走問路句型。
// ════════════════════════════════════════════════════════════════════════

const LIVE_CACHE_MS = 60 * 1000;
const MAX_CONGESTED_ROWS = 8;
const MAX_SLOWEST_ROWS = 3;
const MAX_AREA_ROWS = 6;
const MAX_NEWS_ROWS = 2;

export function isFreewayEnabled(): boolean {
  return isTdxEnabled();
}

// ── 國道指稱解析(編號/中文數字/別名) ───────────────────────────────
const CN_DIGITS: Record<string, string> = {
  一: "1", 二: "2", 三: "3", 四: "4", 五: "5",
  六: "6", 七: "7", 八: "8", 九: "9", 十: "10",
};

function fullWidthToAscii(s: string): string {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

export interface FreewayRef {
  /** 解析出的編號鍵(可能是 FREEWAYS 沒有的編號,如 "7") */
  key: string;
  /** 在原文中命中的指稱文字(剝除意圖用) */
  matched: string;
  def: FreewayDef | null;
}

/** 從文字裡找國道指稱:「國道一號」「國1」「國三甲」或別名(中山高/雪隧…)。 */
export function findFreewayRef(text: string): FreewayRef | null {
  const t = fullWidthToAscii(text);
  const num = t.match(/(?:國道|國)\s*(\d+|[一二三四五六七八九十]+)\s*(甲|乙)?\s*號?/);
  if (num) {
    const digits = /^\d+$/.test(num[1]) ? num[1] : CN_DIGITS[num[1]];
    if (digits) {
      const key = num[2] ? `${digits}${num[2]}` : digits;
      return { key, matched: num[0], def: freewayByKey(key) };
    }
  }
  for (const def of FREEWAYS) {
    // 先比完整名稱、再比別名(長的優先):「中山高速公路」要整段命中,
    // 只命中別名「中山高」會在意圖解析時留下「速公路」殘字。
    const candidates = [def.name, ...[...def.aliases].sort((a, b) => b.length - a.length)];
    for (const alias of candidates) {
      if (alias && t.includes(alias)) return { key: def.key, matched: alias, def };
    }
  }
  return null;
}

/** 訊息裡有沒有國道路況關鍵字(有 → 就算解析不到也要回覆說明)。 */
export function hasFreewayKeyword(raw: string): boolean {
  const text = raw.trim();
  if (/怎麼/.test(text)) return false;
  if (findFreewayRef(text)) return true;
  if (/國道|高速公路/.test(text)) return true;
  // 「去花蓮路況」這類:只有路況、沒有國道指稱也算(問路句型已被
  // 上面的「怎麼」檢查排除)。
  return /路況/.test(text);
}

// ── 意圖解析 ───────────────────────────────────────────────────────
export type FreewayIntent =
  | { kind: "overview"; def: FreewayDef }
  | { kind: "od"; def: FreewayDef | null; fromName: string; toName: string }
  | { kind: "area"; place: string }
  | { kind: "unknown"; key: string };

const OD_SPLIT = /^(.{1,12}?)\s*(?:到|→|->|➜)\s*(.{1,12})$/;

/**
 * 從訊息文字解析國道路況意圖。認得的句型:
 *   「國道一號塞嗎」「國1路況」「中山高」「雪隧塞嗎」→ 總覽
 *   「國道一號 台北到桃園」「國道 台北到桃園」「台北到桃園路況」→ 起訖
 *   「去花蓮路況」「花蓮路況」→ 地區(找行經該地的路段;沒有就明說)
 *   「國道七號路況」→ unknown(編號認得但不在清單,友善回覆)
 * 句中有「怎麼搭/怎麼去」一律回 null(那是問路的);純「A 到 B」
 * 沒有國道指稱也沒有「路況」→ 回 null,留給台鐵/高鐵。
 * 只打「國道」「國道路況」(選單按鈕文字)→ 回 null,router 回範例說明。
 */
export function parseFreewayIntent(raw: string): FreewayIntent | null {
  const text = fullWidthToAscii(raw.trim());
  if (!text || /怎麼/.test(text)) return null;

  const ref = findFreewayRef(text);
  // 剝掉國道指稱與路況語助詞,剩下的拿來判 OD / 地區
  let rest = ref ? text.replace(ref.matched, " ") : text;
  rest = rest
    .replace(/^(請問|幫我|我想|我要|幫我查|查詢|查一下|查|看一下|看)/, "")
    .replace(/高速公路|國道/g, " ")
    .replace(/路況|壅塞|塞車|塞嗎|塞不塞|塞|車多|順不順|順暢嗎|即時|現在|目前|如何|怎麼樣/g, " ")
    .replace(/[?？!！~～。\s]+/g, " ")
    .trim();

  const od = rest.match(OD_SPLIT);
  // OD 閘門:有國道指稱才直接成立;沒指稱時句中要有「國道/路況」
  // 才算(「國道 台北到桃園」「台北到桃園路況」),純「A 到 B」
  // (台北到花蓮、公車到站)是別人的句型,不接。
  if (od && (ref || /國道|高速公路|路況/.test(text))) {
    const fromName = od[1].trim();
    const toName = od[2].trim();
    if (fromName && toName) {
      // 有明確指稱但編號不在清單 → unknown 優先(不要默默查別條)
      if (ref && !ref.def) return { kind: "unknown", key: ref.key };
      return { kind: "od", def: ref?.def ?? null, fromName, toName };
    }
  }
  if (ref) {
    if (!ref.def) return { kind: "unknown", key: ref.key };
    if (!rest) return { kind: "overview", def: ref.def };
    // 有指稱、剩下的是地名(例「國五 頭城路況」的殘字) → 當地區查
    return { kind: "area", place: rest };
  }
  if (!rest) return null;
  // 沒指稱:剩下整段是地名(「去花蓮路況」剝完剩「花蓮」)
  const place = rest.replace(/^去/, "").trim();
  if (place && /路況/.test(text)) return { kind: "area", place };
  return null;
}

// ── Live:即時路況(60 秒短快取,本檔自管) ──────────────────────────
interface RawLiveTraffic {
  SectionID?: string;
  /** 秒;-1 = 封閉 */
  TravelTime?: number | null;
  /** km/h;-1 = 封閉 */
  TravelSpeed?: number | null;
  CongestionLevelID?: string;
  /** 字串:"1"…"5"、"0" 未知、"-1" 封閉、"-99" 異常 */
  CongestionLevel?: string | number | null;
  DataCollectTime?: string;
}

export interface LiveEntry {
  travelTimeSec: number | null;
  travelSpeed: number | null;
  /** 壅塞級別(整數);null = 無資料/異常 */
  level: number | null;
  levelId: string;
  collectTime: string | null;
  closed: boolean;
}

function numOrNull(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

async function loadLive(): Promise<Map<string, LiveEntry>> {
  const data = await fetchFreewayAllPages<RawLiveTraffic>(
    `${FREEWAY_API_BASE}/Live/Freeway?$format=JSON`,
  );
  const map = new Map<string, LiveEntry>();
  for (const r of data) {
    if (!r.SectionID) continue;
    const speed = numOrNull(r.TravelSpeed);
    const time = numOrNull(r.TravelTime);
    const levelRaw =
      typeof r.CongestionLevel === "number"
        ? r.CongestionLevel
        : typeof r.CongestionLevel === "string"
          ? Number.parseInt(r.CongestionLevel, 10)
          : NaN;
    const closed = speed === -1 || time === -1 || levelRaw === -1;
    map.set(r.SectionID, {
      travelTimeSec: closed ? null : time,
      travelSpeed: closed ? null : speed,
      level: Number.isFinite(levelRaw) && levelRaw > 0 ? levelRaw : null,
      levelId: r.CongestionLevelID ?? "",
      collectTime: r.DataCollectTime ?? null,
      closed,
    });
  }
  return map;
}

// ── 官方備援:高公局交通資料庫 LiveTraffic.xml(免金鑰) ──────────
const NFB_LIVE_URL = "https://tisvcloud.freeway.gov.tw/history/motc20/LiveTraffic.xml";
/** 官方檔每分鐘更新;UpdateTime 超過 20 分鐘沒動 = 來源凍結,視為失敗。 */
const NFB_FRESH_MS = 20 * 60 * 1000;
/** 備援 SectionID 至少要對上路段清單 3 段,否則視為 ID 體系不合。 */
const NFB_MIN_OVERLAP = 3;

function logFreewayWarn(fields: Record<string, unknown>, msg: string): void {
  console.warn(JSON.stringify({ level: "warn", ...fields, msg }));
}

function xmlField(seg: string, tag: string): string | null {
  const m = seg.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m ? m[1].trim() : null;
}

function xmlNum(seg: string, tag: string): number | null {
  const raw = xmlField(seg, tag);
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * 解析高公局 LiveTraffic.xml(結構:<LiveTrafficList><UpdateTime>…
 * <LiveTraffics><LiveTraffic><SectionID/>…</LiveTraffic>* )。
 * UpdateTime 缺失或過期 → 回 null(不把舊資料當即時);解析邏輯與
 * TDX loadLive 對齊(-1 = 封閉、級別 <= 0 視為無級別)。
 */
export function parseLiveTrafficXml(xml: string, now: Date = new Date()): Map<string, LiveEntry> | null {
  const updRaw = xmlField(xml.slice(0, 2000), "UpdateTime");
  const updMs = updRaw ? Date.parse(updRaw) : NaN;
  if (!Number.isFinite(updMs)) return null;
  if (now.getTime() - updMs > NFB_FRESH_MS || updMs - now.getTime() > 5 * 60 * 1000) return null;
  const map = new Map<string, LiveEntry>();
  for (const block of xml.matchAll(/<LiveTraffic>([\s\S]*?)<\/LiveTraffic>/g)) {
    const seg = block[1];
    const id = xmlField(seg, "SectionID");
    if (!id) continue;
    const speed = xmlNum(seg, "TravelSpeed");
    const time = xmlNum(seg, "TravelTime");
    const levelRaw = xmlNum(seg, "CongestionLevel");
    const closed = speed === -1 || time === -1 || levelRaw === -1;
    map.set(id, {
      travelTimeSec: closed ? null : time,
      travelSpeed: closed ? null : speed,
      level: levelRaw !== null && levelRaw > 0 ? levelRaw : null,
      levelId: xmlField(seg, "CongestionLevelID") ?? "",
      collectTime: xmlField(seg, "DataCollectTime"),
      closed,
    });
  }
  return map.size > 0 ? map : null;
}

async function loadLiveFromNfb(): Promise<Map<string, LiveEntry>> {
  const res = await fetchWithTimeout(NFB_LIVE_URL, {}, 20_000);
  if (!res || !res.ok) {
    throw new Error(`NFB live traffic unavailable: ${res?.status ?? "no response"}`);
  }
  const map = parseLiveTrafficXml(await res.text());
  if (!map) throw new Error("NFB live traffic stale or unparsable");
  // ID 體系把關:備援的 SectionID 要對得上 TDX 路段清單,對不上
  // 整包不用(寧可回暫時失敗,也不要逐段掛「無即時資料」誤導)。
  const sections = await getFreewaySections();
  if (sections) {
    let overlap = 0;
    for (const s of sections) if (map.has(s.sectionId)) overlap++;
    if (overlap < NFB_MIN_OVERLAP) {
      throw new Error(`NFB live traffic section id mismatch: overlap ${overlap}`);
    }
  }
  return map;
}

export interface FreewayLiveResult {
  map: Map<string, LiveEntry>;
  /** true = 這次是高公局官方備援接手(頁尾資料來源照實標) */
  official: boolean;
}

let freewayCacheGen = 0;

/** 測試用:讓即時路況/消息快取整代失效。 */
export function resetFreewayCacheForTests(): void {
  freewayCacheGen += 1;
}

async function loadLiveChain(): Promise<FreewayLiveResult> {
  try {
    const map = await loadLive();
    if (map.size > 0) return { map, official: false };
    logFreewayWarn({}, "TDX freeway live empty, trying NFB official");
  } catch {
    logFreewayWarn({}, "TDX freeway live failed, trying NFB official");
  }
  const map = await loadLiveFromNfb();
  logFreewayWarn({ count: map.size }, "freeway live served by NFB official fallback");
  return { map, official: true };
}

async function getLive(): Promise<FreewayLiveResult | null> {
  try {
    return await cached(`freeway:live:${freewayCacheGen}`, LIVE_CACHE_MS, loadLiveChain);
  } catch {
    return null;
  }
}

// ── News:最新消息(60 秒短快取;只取標題) ───────────────────────────
interface RawNews {
  Title?: string;
  Language?: string;
}

async function loadNewsTitles(): Promise<string[]> {
  const data = await fetchFreewayAllPages<RawNews>(
    `${FREEWAY_API_BASE}/Live/News/Freeway?$format=JSON`,
  );
  return data
    .filter((n) => n.Title && (!n.Language || n.Language === "Zh_tw"))
    .map((n) => (n.Title ?? "").replace(/臺/g, "台").trim())
    .filter(Boolean);
}

async function getNewsTitles(): Promise<string[]> {
  try {
    return await cached(`freeway:news:${freewayCacheGen}`, LIVE_CACHE_MS, loadNewsTitles);
  } catch {
    return [];
  }
}

// ── 壅塞級別文字 ────────────────────────────────────────────────────
const FALLBACK_LEVEL_NAMES: Record<number, string> = {
  1: "順暢",
  2: "車多",
  3: "壅塞",
  4: "嚴重壅塞",
  5: "極度壅塞",
};

function levelName(names: CongestionLevelNames | null, entry: LiveEntry | undefined): string {
  if (!entry) return "";
  if (entry.closed) return "封閉";
  if (entry.level === null) return "";
  return names?.get(`${entry.levelId}:${entry.level}`) ?? FALLBACK_LEVEL_NAMES[entry.level] ?? "";
}

/** 壅塞判定:級別 >= 3,或沒級別時用速度 < 40 兜底。封閉另計。 */
function isCongested(entry: LiveEntry | undefined): boolean {
  if (!entry || entry.closed) return false;
  if (entry.level !== null) return entry.level >= 3;
  return entry.travelSpeed !== null && entry.travelSpeed > 0 && entry.travelSpeed < 40;
}

// ── 回覆文案 ───────────────────────────────────────────────────────
const EXAMPLE_HINT =
  "這樣問我就會查:\n・國道一號塞嗎\n・國道 台北到桃園\n・雪隧路況\n(查國道一號/二號/三號/三甲/四號/五號/六號/八號/十號的即時路況)";

const FAIL_TEXT = "國道路況查詢暫時失敗,請稍後再試 🙏";

function speedText(entry: LiveEntry | undefined, names: CongestionLevelNames | null): string {
  if (!entry) return "無即時資料";
  if (entry.closed) return "封閉";
  const name = levelName(names, entry);
  if (entry.travelSpeed === null) return name || "無即時資料";
  return `時速 ${Math.round(entry.travelSpeed)} 公里` + (name ? `(${name})` : "");
}

function sectionRow(
  s: FreewaySection,
  live: Map<string, LiveEntry>,
  names: CongestionLevelNames | null,
): string {
  return `・${s.directionLabel} ${s.routeLabel}:${speedText(live.get(s.sectionId), names)}`;
}

function latestCollectText(live: Map<string, LiveEntry>): string {
  let latest: string | null = null;
  for (const e of live.values()) {
    if (e.collectTime && (!latest || e.collectTime > latest)) latest = e.collectTime;
  }
  if (!latest) return "";
  const d = new Date(latest);
  return Number.isNaN(d.getTime()) ? "" : `(資料時間 ${taipeiHhmm(d)})`;
}

/** router 呼叫入口:依意圖種類分流。 */
export async function freewayReply(intent: FreewayIntent): Promise<LineMessage[]> {
  switch (intent.kind) {
    case "overview":
      return overviewReply(intent.def);
    case "od":
      return odReply(intent.def, intent.fromName, intent.toName);
    case "area":
      return areaReply(intent.place);
    case "unknown":
      return [
        textMessage(
          `「國道${intent.key}號」我這邊還沒有路況資料 🤔 目前查得到的是國道一號、二號、三號、三甲、四號、五號、六號、八號、十號。\n${EXAMPLE_HINT}`,
        ),
      ];
  }
}

// ── 總覽 ───────────────────────────────────────────────────────────
async function overviewReply(def: FreewayDef): Promise<LineMessage[]> {
  const [sections, liveRes, names, news] = await Promise.all([
    getFreewaySections(),
    getLive(),
    getCongestionNames(),
    getNewsTitles(),
  ]);
  if (sections === null || liveRes === null) return [textMessage(FAIL_TEXT)];
  const live = liveRes.map;
  const mine = sections.filter((s) => s.freewayKey === def.key);
  if (mine.length === 0) return [textMessage(FAIL_TEXT)];

  const closed = mine.filter((s) => live.get(s.sectionId)?.closed);
  const congested = mine.filter((s) => isCongested(live.get(s.sectionId)));
  const sortKey = (s: FreewaySection) => (s.startKm ?? Number.MAX_SAFE_INTEGER) + (s.direction === "S" || s.direction === "E" ? 0 : 1_000_000);
  const header = `🛣️ ${def.label}${def.name ? `(${def.name})` : ""}目前路況${latestCollectText(live)}`;
  const lines: string[] = [header];

  if (closed.length === 0 && congested.length === 0) {
    lines.push("目前大致順暢 ✅");
    const slowest = mine
      .map((s) => ({ s, e: live.get(s.sectionId) }))
      .filter((x) => x.e && !x.e.closed && x.e.travelSpeed !== null && x.e.travelSpeed > 0)
      .sort((a, b) => (a.e!.travelSpeed ?? 0) - (b.e!.travelSpeed ?? 0))
      .slice(0, MAX_SLOWEST_ROWS);
    if (slowest.length > 0) {
      lines.push("相對較慢的路段:");
      for (const { s } of slowest) lines.push(sectionRow(s, live, names));
    }
  } else {
    const bad = [...closed, ...congested].sort((a, b) => sortKey(a) - sortKey(b));
    lines.push(`有 ${bad.length} 個路段壅塞/封閉:`);
    for (const s of bad.slice(0, MAX_CONGESTED_ROWS)) lines.push(sectionRow(s, live, names));
    if (bad.length > MAX_CONGESTED_ROWS) lines.push(`…還有 ${bad.length - MAX_CONGESTED_ROWS} 段,先列最前面的`);
  }

  const myNews = news
    .filter(
      (t) =>
        t.includes(def.label) ||
        t.includes(`國道${def.key}號`) ||
        def.aliases.some((a) => t.includes(a)),
    )
    .slice(0, MAX_NEWS_ROWS);
  for (const t of myNews) lines.push(`・📰 ${t}`);
  lines.push(`(即時資訊僅供參考;資料來源:${liveRes.official ? "高速公路局" : "交通部 TDX"})`);
  return [textMessage(lines.join("\n"))];
}

// ── 起訖:路徑推導 ───────────────────────────────────────────────────
interface OdPath {
  def: FreewayDef;
  directionLabel: string;
  sections: FreewaySection[];
  totalTimeSec: number | null;
  hasClosed: boolean;
  partialTime: boolean;
}

/** 某方向群組的行車方向:沿里程遞增(inc)還是遞減(dec)。 */
function groupOrientation(group: FreewaySection[]): "inc" | "dec" {
  const sorted = [...group].sort((a, b) => (a.startKm ?? 0) - (b.startKm ?? 0));
  let inc = 0;
  let dec = 0;
  for (let i = 0; i + 1 < sorted.length; i++) {
    if (sorted[i].endKey && sorted[i].endKey === sorted[i + 1].startKey) inc++;
    if (sorted[i].startKey && sorted[i].startKey === sorted[i + 1].endKey) dec++;
  }
  return inc >= dec ? "inc" : "dec";
}

/**
 * 在某方向群組裡找 place 的里程位置。路段的起迄名可能是里程順序
 * (inc 群組:start 在小里程端),也可能是行車順序(dec 群組:start
 * 在大里程端),要用 groupOrientation 換算,start/end 對到的里程
 * 才正確。優先找 place 當起點命中的路段,其次當迄點。
 */
function placeKm(group: FreewaySection[], placeKey: string): number | null {
  const o = groupOrientation(group);
  for (const s of group) {
    if (s.startKey === placeKey) return o === "inc" ? s.startKm : s.endKm;
  }
  for (const s of group) {
    if (s.endKey === placeKey) return o === "inc" ? s.endKm : s.startKm;
  }
  return null;
}

function buildPath(
  def: FreewayDef,
  group: FreewaySection[],
  live: Map<string, LiveEntry>,
  fromKey: string,
  toKey: string,
): OdPath | null {
  const fromKm = placeKm(group, fromKey);
  const toKm = placeKm(group, toKey);
  if (fromKm === null || toKm === null || fromKm === toKm) return null;
  const lo = Math.min(fromKm, toKm);
  const hi = Math.max(fromKm, toKm);
  const span = group
    .filter(
      (s) =>
        s.startKm !== null &&
        s.endKm !== null &&
        s.startKm >= lo - 0.01 &&
        s.endKm <= hi + 0.01 &&
        s.endKm > s.startKm,
    )
    .sort((a, b) => (a.startKm ?? 0) - (b.startKm ?? 0));
  if (span.length === 0) return null;
  // 路徑兩端要真的接到起訖交流道(容差 0.6 公里),不然是別條路的片段
  const head = span[0];
  const tail = span[span.length - 1];
  const touches = (s: FreewaySection, km: number | null) =>
    km !== null &&
    ((s.startKm !== null && Math.abs(s.startKm - km) <= 0.6) ||
      (s.endKm !== null && Math.abs(s.endKm - km) <= 0.6));
  if (!touches(head, lo) && !touches(tail, lo)) return null;
  if (!touches(head, hi) && !touches(tail, hi)) return null;

  let total = 0;
  let counted = 0;
  let hasClosed = false;
  for (const s of span) {
    const e = live.get(s.sectionId);
    if (e?.closed) hasClosed = true;
    if (e && e.travelTimeSec !== null) {
      total += e.travelTimeSec;
      counted++;
    }
  }
  return {
    def,
    directionLabel: span[0].directionLabel,
    sections: span,
    totalTimeSec: counted > 0 ? total : null,
    hasClosed,
    partialTime: counted < span.length,
  };
}

/** 在指定(或全部)國道裡找 from→to 的路徑;指定國道先試,找不到再跨國道推斷。 */
function findOdPath(
  sections: FreewaySection[],
  live: Map<string, LiveEntry>,
  preferred: FreewayDef | null,
  fromKey: string,
  toKey: string,
): OdPath | null {
  const keys = preferred
    ? [preferred.key, ...FREEWAYS.map((f) => f.key).filter((k) => k !== preferred.key)]
    : FREEWAYS.map((f) => f.key);
  for (const key of keys) {
    const def = freewayByKey(key);
    if (!def) continue;
    const mine = sections.filter((s) => s.freewayKey === key);
    if (mine.length === 0) continue;
    const directions = [...new Set(mine.map((s) => s.direction))];
    // 逐方向群組算起訖里程(換算後各群組結果一致),挑「行車方向
    // 與里程增減吻合」的群組先試,另一邊當備援。
    const infos = directions
      .map((d) => mine.filter((s) => s.direction === d))
      .filter((g) => g.length > 0)
      .map((g) => ({ g, f: placeKm(g, fromKey), t: placeKm(g, toKey) }))
      .filter((i) => i.f !== null && i.t !== null && i.f !== i.t);
    if (infos.length === 0) continue;
    const need = (infos[0].f as number) < (infos[0].t as number) ? "inc" : "dec";
    infos.sort((a, b) => {
      const sa = groupOrientation(a.g) === need ? 0 : 1;
      const sb = groupOrientation(b.g) === need ? 0 : 1;
      return sa - sb;
    });
    for (const { g } of infos) {
      const path = buildPath(def, g, live, fromKey, toKey);
      if (path) return path;
    }
  }
  return null;
}

async function odReply(
  def: FreewayDef | null,
  fromName: string,
  toName: string,
): Promise<LineMessage[]> {
  const [sections, liveRes, names] = await Promise.all([
    getFreewaySections(),
    getLive(),
    getCongestionNames(),
  ]);
  if (sections === null || liveRes === null) return [textMessage(FAIL_TEXT)];
  const live = liveRes.map;
  const fromKey = interchangeKey(fromName);
  const toKey = interchangeKey(toName);
  if (fromKey === toKey) {
    return [textMessage(`出發和抵達都是「${fromName}」耶,換個目的地試試 🛣️`)];
  }
  const path = findOdPath(sections, live, def, fromKey, toKey);
  if (!path) {
    return [
      textMessage(
        `在國道路段裡找不到「${fromName} → ${toName}」這段路 🤔 起訖要用交流道名,例如「國道 台北到桃園」「國道一號 汐止到新竹」。\n${EXAMPLE_HINT}`,
      ),
    ];
  }
  const lines: string[] = [
    `🛣️ ${path.def.label} ${fromName} → ${toName}(${path.directionLabel})${latestCollectText(live)}`,
  ];
  if (path.hasClosed) {
    lines.push("⚠️ 行經路段有封閉,請改道或出發前再確認");
  } else if (path.totalTimeSec !== null) {
    lines.push(
      `・預估車程約 ${Math.max(1, Math.round(path.totalTimeSec / 60))} 分` +
        (path.partialTime ? "(部分路段無即時資料,僅供參考)" : ""),
    );
  } else {
    lines.push("・目前沒有足夠的即時資料估算車程,先看行經路段速度:");
  }
  const slow = path.sections
    .map((s) => ({ s, e: live.get(s.sectionId) }))
    .filter((x) => x.e && (x.e.closed || isCongested(x.e)))
    .slice(0, MAX_SLOWEST_ROWS);
  if (slow.length > 0) {
    for (const { s } of slow) lines.push(sectionRow(s, live, names));
  } else if (!path.hasClosed) {
    const slowest = path.sections
      .map((s) => ({ s, e: live.get(s.sectionId) }))
      .filter((x) => x.e && !x.e.closed && x.e.travelSpeed !== null && x.e.travelSpeed > 0)
      .sort((a, b) => (a.e!.travelSpeed ?? 0) - (b.e!.travelSpeed ?? 0))
      .slice(0, 1);
    lines.push(
      slowest.length > 0
        ? `・沿途大致順暢,最慢在 ${slowest[0].s.routeLabel}(${speedText(slowest[0].e, names)})`
        : "・沿途大致順暢 ✅",
    );
  }
  lines.push(`(即時資訊僅供參考;資料來源:${liveRes.official ? "高速公路局" : "交通部 TDX"})`);
  return [textMessage(lines.join("\n"))];
}

// ── 地區:找行經該地的路段 ──────────────────────────────────────────
async function areaReply(place: string): Promise<LineMessage[]> {
  const [sections, liveRes, names] = await Promise.all([
    getFreewaySections(),
    getLive(),
    getCongestionNames(),
  ]);
  if (sections === null || liveRes === null) return [textMessage(FAIL_TEXT)];
  const live = liveRes.map;
  const key = interchangeKey(place);
  const hits = sections.filter(
    (s) => key && (s.startKey === key || s.endKey === key || s.routeLabel.includes(key)),
  );
  if (hits.length === 0) {
    return [
      textMessage(
        `查不到行經「${place}」的國道路段 🤔 這個地方可能沒有國道行經,或不在交流道附近。\n${EXAMPLE_HINT}`,
      ),
    ];
  }
  const sorted = [...hits].sort((a, b) => (a.startKm ?? 0) - (b.startKm ?? 0));
  const lines: string[] = [`🛣️ 行經「${place}」的國道路段${latestCollectText(live)}`];
  for (const s of sorted.slice(0, MAX_AREA_ROWS)) {
    const def = freewayByKey(s.freewayKey);
    lines.push(`・${def ? def.label : ""} ${s.directionLabel} ${s.routeLabel}:${speedText(live.get(s.sectionId), names)}`);
  }
  if (sorted.length > MAX_AREA_ROWS) lines.push(`…共 ${sorted.length} 段,只列前 ${MAX_AREA_ROWS} 段`);
  lines.push(`(即時資訊僅供參考;資料來源:${liveRes.official ? "高速公路局" : "交通部 TDX"})`);
  return [textMessage(lines.join("\n"))];
}
