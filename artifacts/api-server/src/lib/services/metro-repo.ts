import { cached } from "../cache";
import { tdxGet } from "./tdx";
import { normalizeStationName } from "./stations-repo";

// ════════════════════════════════════════════════════════════════════════
// 捷運/輕軌靜態資料 Repository — 六個系統的車站 / 站序 / 站間時間 / 首末班
// ────────────────────────────────────────────────────────────────────────
// 策略比照 stations-repo.ts 與 intercity-repo.ts:TDX 免費額度很緊,
// 靜態資料一律集中經這個 repo 存取(程序內快取包 TDX 同步 loader),
// service(metro.ts)不直接打 TDX 靜態端點。之後改成「先同步進 DB、
// 查詢讀 DB」時只改本檔案,呼叫端不用動。
//
// 端點形狀以 TDX 軌道 v2 規格 + 實測資料為準(2026-12-19 查證):
//   - 系統代碼:TRTC 北捷 / KRTC 高捷 / TYMC 桃捷 / TMRT 中捷 /
//     NTDLRT 淡海輕軌 / KLRT 高雄輕軌(注意:高雄輕軌是 KLRT)。
//   - 票價端點是 ODFare/{系統}(沒有 S2SFare),且 ODFare 每筆自帶
//     TravelTime(分鐘),起訖車程優先用它;S2STravelTime 是「逐站區間」
//     的 RunTime/StopTime(秒),只當 ODFare 缺資料時的備援推算。
//   - LiveBoard 是即時資料,不放 repo(比照 intercity 的 ETA 例外),
//     由 metro.ts 自帶 30 秒短快取。
//
// 快取:Station / StationOfLine / S2STravelTime / FirstLastTimetable
//   都是靜態或近靜態資料,一律 24 小時(與 stations-repo 的車站清單同級)。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/Metro";
const STATIC_CACHE_MS = 24 * 60 * 60 * 1000;

export interface MetroSystem {
  /** TDX RailSystem 代碼 */
  code: string;
  /** 短標籤(回覆標頭用):北捷 / 高捷 / … */
  label: string;
  /** 完整名稱:臺北捷運 / 高雄捷運 / … */
  fullName: string;
  /** 是否支援 LiveBoard 即時看板(TMRT、NTDLRT 打了會回 400) */
  liveBoard: boolean;
}

/** 陣列順序就是同名站跨系統命中時的優先序:北捷優先,其次依此序。 */
export const METRO_SYSTEMS: MetroSystem[] = [
  { code: "TRTC", label: "北捷", fullName: "臺北捷運", liveBoard: true },
  { code: "KRTC", label: "高捷", fullName: "高雄捷運", liveBoard: true },
  { code: "TYMC", label: "桃捷", fullName: "桃園捷運", liveBoard: true },
  { code: "TMRT", label: "中捷", fullName: "臺中捷運", liveBoard: false },
  { code: "NTDLRT", label: "淡海輕軌", fullName: "淡海輕軌", liveBoard: false },
  { code: "KLRT", label: "高雄輕軌", fullName: "高雄輕軌", liveBoard: true },
];

export function metroSystemByCode(code: string): MetroSystem | null {
  return METRO_SYSTEMS.find((s) => s.code === code) ?? null;
}

export interface MetroStationEntry {
  system: MetroSystem;
  /** 站碼,如 BL12 */
  stationId: string;
  /** TDX 原始站名(臺→台,保留「車站」尾巴),顯示用 */
  displayName: string;
  /** 正規化站名(臺→台、去尾巴的站/車站),比對用 */
  name: string;
  lat: number | null;
  lng: number | null;
}

// ── Station ─────────────────────────────────────────────────────────
interface RawStation {
  StationID?: string;
  StationName?: { Zh_tw?: string };
  StationPosition?: { PositionLat?: number; PositionLon?: number };
}

async function loadStations(system: MetroSystem): Promise<MetroStationEntry[]> {
  const data = await tdxGet<RawStation[]>(`${API_BASE}/Station/${system.code}?$format=JSON`);
  if (!data) throw new Error(`TDX metro ${system.code} station list unavailable`);
  const out: MetroStationEntry[] = [];
  for (const s of data) {
    const zh = s.StationName?.Zh_tw;
    if (!s.StationID || !zh) continue;
    const lat = s.StationPosition?.PositionLat;
    const lng = s.StationPosition?.PositionLon;
    out.push({
      system,
      stationId: s.StationID,
      displayName: zh.replace(/臺/g, "台"),
      name: normalizeStationName(zh),
      lat: typeof lat === "number" ? lat : null,
      lng: typeof lng === "number" ? lng : null,
    });
  }
  return out;
}

/** 單一系統的車站清單;同步失敗且無快取回 null(空陣列是合法結果,不算失敗)。 */
export async function getMetroStations(code: string): Promise<MetroStationEntry[] | null> {
  const system = metroSystemByCode(code);
  if (!system) return null;
  try {
    return await cached(`metro-repo:stations:${code}`, STATIC_CACHE_MS, () => loadStations(system));
  } catch {
    return null;
  }
}

// ── 站名解析(跨系統) ──────────────────────────────────────────────
export interface MetroStationMatch {
  system: MetroSystem;
  /** 同系統同名的所有站(轉乘站會有 2 個以上 StationID,如台北車站 BL12+R10) */
  entries: MetroStationEntry[];
}

interface NameGroup {
  system: MetroSystem;
  name: string;
  entries: MetroStationEntry[];
}

function groupByName(entries: MetroStationEntry[]): NameGroup[] {
  const map = new Map<string, NameGroup>();
  for (const e of entries) {
    const key = `${e.system.code}|${e.name}`;
    const g = map.get(key);
    if (g) g.entries.push(e);
    else map.set(key, { system: e.system, name: e.name, entries: [e] });
  }
  return [...map.values()];
}

const systemPriority = (s: MetroSystem) => METRO_SYSTEMS.indexOf(s);

/**
 * 用使用者打的站名找捷運站(跨六系統):
 *   1. 先找完全比對的站名,有就回那些系統(依優先序)。
 *   2. 沒有才退到模糊比對(站名包含查詢、或查詢以站名開頭如「西門町」),
 *      每系統取名字最短的一組,依(名字長度、系統優先序)排序。
 * 全部系統都同步失敗 → 回 null(分辨「查不到站」與「資料拿不到」);
 * 有載入成功但沒對到 → 回空陣列。
 */
export async function findMetroStations(query: string): Promise<MetroStationMatch[] | null> {
  const q = normalizeStationName(query);
  if (!q) return [];
  const perSystem = await Promise.all(METRO_SYSTEMS.map((s) => getMetroStations(s.code)));
  if (perSystem.every((r) => r === null)) return null;
  const groups = groupByName(perSystem.flatMap((r) => r ?? []));

  const exact = groups
    .filter((g) => g.name === q)
    .sort((a, b) => systemPriority(a.system) - systemPriority(b.system));
  if (exact.length > 0) return exact.map((g) => ({ system: g.system, entries: g.entries }));

  const fuzzyBySystem = new Map<string, NameGroup>();
  for (const g of groups) {
    if (!(g.name.includes(q) || (g.name.length >= 2 && q.startsWith(g.name)))) continue;
    const prev = fuzzyBySystem.get(g.system.code);
    if (!prev || g.name.length < prev.name.length) fuzzyBySystem.set(g.system.code, g);
  }
  return [...fuzzyBySystem.values()]
    .sort((a, b) => a.name.length - b.name.length || systemPriority(a.system) - systemPriority(b.system))
    .map((g) => ({ system: g.system, entries: g.entries }));
}

// ── StationOfLine(站序,給方向/終點站判斷) ─────────────────────────
export interface MetroLineStation {
  sequence: number;
  stationId: string;
  /** 顯示用站名(臺→台) */
  name: string;
}

export interface MetroLineStations {
  lineId: string;
  stations: MetroLineStation[];
}

interface RawStationOfLine {
  LineID?: string;
  Stations?: { Sequence?: number; StationID?: string; StationName?: { Zh_tw?: string } }[];
}

async function loadStationOfLine(system: MetroSystem): Promise<MetroLineStations[]> {
  const data = await tdxGet<RawStationOfLine[]>(
    `${API_BASE}/StationOfLine/${system.code}?$format=JSON`,
  );
  if (!data) throw new Error(`TDX metro ${system.code} StationOfLine unavailable`);
  const out: MetroLineStations[] = [];
  for (const line of data) {
    if (!line.LineID || !line.Stations) continue;
    const stations = line.Stations.filter(
      (s): s is { Sequence: number; StationID: string; StationName?: { Zh_tw?: string } } =>
        typeof s.Sequence === "number" && Boolean(s.StationID),
    )
      .map((s) => ({
        sequence: s.Sequence,
        stationId: s.StationID,
        name: (s.StationName?.Zh_tw ?? "").replace(/臺/g, "台"),
      }))
      .sort((a, b) => a.sequence - b.sequence);
    if (stations.length > 0) out.push({ lineId: line.LineID, stations });
  }
  return out;
}

/** 某系統各線的站序清單;失敗回 null。 */
export async function getMetroStationOfLine(code: string): Promise<MetroLineStations[] | null> {
  const system = metroSystemByCode(code);
  if (!system) return null;
  try {
    return await cached(`metro-repo:stationofline:${code}`, STATIC_CACHE_MS, () =>
      loadStationOfLine(system),
    );
  } catch {
    return null;
  }
}

// ── S2STravelTime(逐站區間秒數,ODFare 缺車程時的備援推算) ───────
export interface MetroTravelSegment {
  lineId: string;
  fromId: string;
  toId: string;
  /** 行駛秒數 */
  runTimeSec: number;
  /** 在起站的停靠秒數 */
  stopTimeSec: number;
}

interface RawS2STravelTime {
  LineID?: string;
  TravelTimes?: {
    FromStationID?: string;
    ToStationID?: string;
    RunTime?: number;
    StopTime?: number | null;
  }[];
}

async function loadTravelSegments(system: MetroSystem): Promise<MetroTravelSegment[]> {
  const data = await tdxGet<RawS2STravelTime[]>(
    `${API_BASE}/S2STravelTime/${system.code}?$format=JSON`,
  );
  if (!data) throw new Error(`TDX metro ${system.code} S2STravelTime unavailable`);
  const out: MetroTravelSegment[] = [];
  for (const route of data) {
    if (!route.LineID || !route.TravelTimes) continue;
    for (const t of route.TravelTimes) {
      if (!t.FromStationID || !t.ToStationID || typeof t.RunTime !== "number") continue;
      out.push({
        lineId: route.LineID,
        fromId: t.FromStationID,
        toId: t.ToStationID,
        runTimeSec: t.RunTime,
        stopTimeSec: typeof t.StopTime === "number" ? t.StopTime : 0,
      });
    }
  }
  return out;
}

/** 某系統全部站間區間(已攤平跨 Route);失敗回 null。 */
export async function getMetroTravelSegments(code: string): Promise<MetroTravelSegment[] | null> {
  const system = metroSystemByCode(code);
  if (!system) return null;
  try {
    return await cached(`metro-repo:s2s:${code}`, STATIC_CACHE_MS, () => loadTravelSegments(system));
  } catch {
    return null;
  }
}

// ── FirstLastTimetable(首末班車,LiveBoard 無資料時的備援) ────────
export interface MetroServiceDay {
  Monday?: boolean;
  Tuesday?: boolean;
  Wednesday?: boolean;
  Thursday?: boolean;
  Friday?: boolean;
  Saturday?: boolean;
  Sunday?: boolean;
  NationalHolidays?: boolean;
}

export interface MetroFirstLastEntry {
  lineId: string;
  stationId: string;
  /** 方向描述,如「往南港展覽館」;TDX 可能不給 */
  headSign: string;
  /** 終點站名(顯示用,臺→台) */
  destinationName: string;
  firstTrainTime: string;
  lastTrainTime: string;
  serviceDay: MetroServiceDay;
}

interface RawFirstLast {
  LineID?: string;
  StationID?: string;
  TripHeadSign?: string | null;
  DestinationStationName?: { Zh_tw?: string };
  FirstTrainTime?: string;
  LastTrainTime?: string;
  ServiceDay?: MetroServiceDay;
}

async function loadFirstLast(system: MetroSystem): Promise<MetroFirstLastEntry[]> {
  const data = await tdxGet<RawFirstLast[]>(
    `${API_BASE}/FirstLastTimetable/${system.code}?$format=JSON`,
  );
  if (!data) throw new Error(`TDX metro ${system.code} FirstLastTimetable unavailable`);
  const out: MetroFirstLastEntry[] = [];
  for (const r of data) {
    if (!r.LineID || !r.StationID || !r.FirstTrainTime || !r.LastTrainTime) continue;
    out.push({
      lineId: r.LineID,
      stationId: r.StationID,
      headSign: (r.TripHeadSign ?? "").replace(/臺/g, "台"),
      destinationName: (r.DestinationStationName?.Zh_tw ?? "").replace(/臺/g, "台"),
      firstTrainTime: r.FirstTrainTime,
      lastTrainTime: r.LastTrainTime,
      serviceDay: r.ServiceDay ?? {},
    });
  }
  return out;
}

/** 某系統的首末班車表(近靜態,快取 24 小時);失敗回 null。 */
export async function getMetroFirstLast(code: string): Promise<MetroFirstLastEntry[] | null> {
  const system = metroSystemByCode(code);
  if (!system) return null;
  try {
    return await cached(`metro-repo:firstlast:${code}`, STATIC_CACHE_MS, () => loadFirstLast(system));
  } catch {
    return null;
  }
}
