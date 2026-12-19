import { textMessage, type LineMessage } from "./flex";
import { cached } from "../cache";
import { tdxGet, taipeiYmd, taipeiHhmm, ymdLabel } from "./tdx";
import { normalizeStationName, resolveStation, type TraStation } from "./train";

// ════════════════════════════════════════════════════════════════════════
// 查高鐵時刻表 — 台灣高鐵(THSR)站間時刻表 + 標準車廂全票票價,
// 資料來源:交通部 TDX v2 Rail/THSR。認證與日期工具共用 tdx.ts,
// 與台鐵(train.ts)共用同一組 TDX_CLIENT_ID / TDX_CLIENT_SECRET。
//
// 查詢範圍:只查「今天」接下來的班次(台北時間),最多 5 班;
//   票價查不到就不顯示,不擋時刻表。高鐵沒有 TrainLiveBoard
//   這類即時誤點欄位可對照,v1 不顯示誤點。
// ════════════════════════════════════════════════════════════════════════

const API_BASE = "https://tdx.transportdata.tw/api/basic/v2/Rail/THSR";
const MAX_RESULTS = 5;
const STATION_CACHE_MS = 24 * 60 * 60 * 1000;

function thsrGet<T>(path: string): Promise<T | null> {
  return tdxGet<T>(`${API_BASE}${path}`);
}

/** 訊息裡有沒有高鐵關鍵字(有 → 就算解析不到站名也要回覆說明)。 */
export function hasThsrKeyword(raw: string): boolean {
  return /高鐵|高铁|THSR/i.test(raw);
}

export interface ThsrIntent {
  fromName: string;
  toName: string;
}

/**
 * 從訊息文字解析高鐵起訖站。一定要有「高鐵」關鍵字才算數
 * (沒有的話「台北到台中」是台鐵的句型,交給 train.ts)。
 * 認得的句型:「高鐵 台北到左營」「高鐵 台中 台北」「搭高鐵去台南」不支援。
 */
export function parseThsrIntent(raw: string): ThsrIntent | null {
  if (!hasThsrKeyword(raw)) return null;
  const cleaned = raw
    .trim()
    .replace(/時刻表/g, "")
    .replace(/高鐵|高铁|THSR/gi, "")
    .replace(/^查詢|^查/, "")
    .trim();
  if (!cleaned) return null;

  const arrow = cleaned.match(/^(.{1,8}?)\s*(?:到|去|往|→|->|➜)\s*(.{1,8})$/);
  if (arrow) {
    const fromName = arrow[1].trim();
    const toName = arrow[2].trim();
    if (fromName && toName) return { fromName, toName };
    return null;
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 2) return { fromName: parts[0], toName: parts[1] };
  return null;
}

// ── 高鐵車站清單(站名 → StationID,與台鐵共用 resolve 邏輯) ───────
interface RawStation {
  StationID?: string;
  StationName?: { Zh_tw?: string };
}

async function loadStations(): Promise<TraStation[]> {
  const data = await thsrGet<RawStation[]>("/Station?$format=JSON");
  if (!data) throw new Error("TDX THSR station list unavailable");
  const stations: TraStation[] = [];
  for (const s of data) {
    const zh = s.StationName?.Zh_tw;
    if (s.StationID && zh) stations.push({ id: s.StationID, name: normalizeStationName(zh) });
  }
  if (stations.length === 0) throw new Error("TDX THSR station list empty");
  return stations;
}

async function getStations(): Promise<TraStation[] | null> {
  try {
    return await cached("thsr:stations", STATION_CACHE_MS, loadStations);
  } catch {
    return null;
  }
}

// ── 站間票價(ODFare):取單程/全票/標準車廂 ───────────────────────
interface OdFare {
  Fares?: {
    TicketType?: number;
    FareClass?: number;
    CabinClass?: number;
    Price?: number;
  }[];
}

/** 票價是加分資訊:拿不到就回 null,不要讓時刻表跟著失敗。 */
async function getFare(fromId: string, toId: string): Promise<number | null> {
  const data = await thsrGet<OdFare[]>(`/ODFare/${fromId}/to/${toId}?$format=JSON`);
  const fares = data?.[0]?.Fares ?? [];
  const std =
    fares.find((f) => f.TicketType === 1 && f.FareClass === 1 && f.CabinClass === 1) ??
    fares.find((f) => f.FareClass === 1 && f.CabinClass === 1) ??
    fares.find((f) => f.FareClass === 1);
  return typeof std?.Price === "number" ? std.Price : null;
}

// ── 站間每日時刻表 ─────────────────────────────────────────────────
interface OdTrain {
  DailyTrainInfo?: { TrainNo?: string };
  OriginStationTime?: { DepartureTime?: string };
  DestinationStationTime?: { ArrivalTime?: string };
}

const EXAMPLE_HINT =
  "這樣問我就會查:\n・高鐵 台北到左營\n・高鐵 台中 台北\n(只查高鐵、今天接下來的班次)";

const STATION_LIST_TEXT =
  "高鐵只有 12 站:南港、台北、板橋、桃園、新竹、苗栗、台中、彰化、雲林、嘉義、台南、左營。";

/**
 * 組出查高鐵時刻表的回覆。intent 只在帶「高鐵」關鍵字時成立,
 * 所以這裡一律回友善訊息(不回 null、不靜默)。
 */
export async function thsrReply(intent: ThsrIntent): Promise<LineMessage[]> {
  const stations = await getStations();
  if (!stations) {
    return [textMessage("高鐵時刻表查詢暫時失敗,請稍後再試 🙏")];
  }
  const from = resolveStation(stations, intent.fromName);
  const to = resolveStation(stations, intent.toName);
  if (!from || !to) {
    const bad = !from ? intent.fromName : intent.toName;
    return [textMessage(`找不到高鐵車站「${bad}」🤔 ${STATION_LIST_TEXT}\n${EXAMPLE_HINT}`)];
  }
  if (from.id === to.id) {
    return [textMessage(`出發站和抵達站都是「${from.name}」耶,換個目的地試試 🚄`)];
  }

  const now = new Date();
  const today = taipeiYmd(now);
  const nowHhmm = taipeiHhmm(now);
  const [trains, fare] = await Promise.all([
    thsrGet<OdTrain[]>(`/DailyTimetable/OD/${from.id}/to/${to.id}/${today}?$format=JSON`),
    getFare(from.id, to.id),
  ]);
  if (!trains) {
    return [textMessage("高鐵時刻表查詢暫時失敗,請稍後再試 🙏")];
  }

  // 只留還沒發車的,依發車時間排序(跨午夜班次同台鐵 v1 先不處理)。
  const upcoming = trains
    .map((t) => ({
      no: t.DailyTrainInfo?.TrainNo ?? "",
      dep: (t.OriginStationTime?.DepartureTime ?? "").slice(0, 5),
      arr: (t.DestinationStationTime?.ArrivalTime ?? "").slice(0, 5),
    }))
    .filter((t) => t.no && t.dep && t.dep >= nowHhmm)
    .sort((a, b) => a.dep.localeCompare(b.dep))
    .slice(0, MAX_RESULTS);

  if (upcoming.length === 0) {
    return [
      textMessage(
        `🚄 ${from.name} → ${to.name}:今天剩下的車都開完了,明天再查查看,或試試其他起訖站。`,
      ),
    ];
  }

  const lines = upcoming.map((t) => `・${t.no} 次 ${t.dep} → ${t.arr}`);
  const fareText = fare ? `,標準車廂全票 ${fare} 元` : "";
  return [
    textMessage(
      `🚄 ${from.name} → ${to.name}(${ymdLabel(today)} 接下來的班次${fareText})\n${lines.join("\n")}\n(資料來源:交通部 TDX)`,
    ),
  ];
}
