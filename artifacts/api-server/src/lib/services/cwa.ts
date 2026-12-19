import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { cached } from "../cache";
// 注意:../line 與 ../logger 只在 watcher 裡用 dynamic import 載入,
// 不要改回頂層 import——pino 的 dynamic require 會讓 test 的
// esbuild 純 ESM 打包炸掉(正式 build 有 pino plugin 不受影響)。


// ════════════════════════════════════════════════════════════════════════
// 中央氣象署開放資料(需免費金鑰,env CWA_API_KEY;opendata.cwa.gov.tw
// 註冊會員即可取得,免審核):
//   天氣預報 F-C0032-001:今明 36 小時縣市預報(Wx 天氣現象 / PoP
//     降雨機率 / MinT / MaxT / CI),records.location[] 每縣市一筆,
//     weatherElement 以 elementName 區分、time[] 是時段。
//   天氣警特報 W-C0033-001:records.location[].hazardConditions.
//     hazards.hazard[].info{phenomena, significance} + validTime。
//   顯著有感地震 E-A0015-001:records.Earthquake[](新到舊),
//     EarthquakeInfo{OriginTime, Magnitude.MagnitudeValue,
//     Epicenter.Location, FocalDepth} + Intensity.ShakingArea[]
//     {CountyName, AreaIntensity}。
// 欄位形狀照氣象署開放資料的長期公開規格撰寫,解析採防禦式
// (缺欄位就少顯示,不整支掛掉);金鑰到手後第一次實機查詢即驗收。
//
// 主動推播(cwa watcher):程序內每 5 分鐘查一次,有「新的」顯著
// 有感地震、或臺北市新發布的警特報,就 push 給版主本人
// (OWNER_LINE_USER_ID)。第一次啟動只記住目前最新狀態不推播,
// 避免重啟就把舊地震重送一次。Render 免費層會休眠,醒著時才
// 巡邏;地震速報以「有感地震報告」為準,不是即時警報系統,
// 回覆與推播都會提醒以氣象署/國家級警報為準。
//
// 路由邊界:本區塊在潛水海況之前——「天氣」泛問歸這裡,
// 帶潛水/海況/浪/潛點字眼的仍歸潛水海況(cwa 意圖直接放行)。
// 沒金鑰時照 TDX 家族慣例明說還沒完成設定。
// ════════════════════════════════════════════════════════════════════════

const CWA_BASE = "https://opendata.cwa.gov.tw/api/v1/rest/datastore";
const FORECAST_CACHE_MS = 30 * 60 * 1000;
const WARNING_CACHE_MS = 10 * 60 * 1000;
const QUAKE_CACHE_MS = 5 * 60 * 1000;

export function isCwaEnabled(): boolean {
  return !!process.env.CWA_API_KEY;
}

function cwaUrl(dataset: string, extra = ""): string {
  return `${CWA_BASE}/${dataset}?Authorization=${encodeURIComponent(process.env.CWA_API_KEY ?? "")}${extra}`;
}

// ── 縣市 ────────────────────────────────────────────────────────────

const COUNTIES = [
  "臺北市", "新北市", "桃園市", "臺中市", "臺南市", "高雄市", "基隆市",
  "新竹市", "新竹縣", "嘉義市", "嘉義縣", "苗栗縣", "彰化縣", "南投縣",
  "雲林縣", "屏東縣", "宜蘭縣", "花蓮縣", "臺東縣", "澎湖縣", "金門縣", "連江縣",
];

export function findCounty(text: string): string | undefined {
  const t = text.replace(/臺/g, "台");
  return COUNTIES.find((c) => t.includes(c.replace(/臺/g, "台")) || t.includes(c.replace(/臺/g, "台").slice(0, 2)));
}

const DEFAULT_COUNTY = "臺北市";

// ── 意圖 ────────────────────────────────────────────────────────────

export type CwaIntent =
  | { kind: "forecast"; county: string }
  | { kind: "quake" };

const DIVING_WORDS = /潛水|海況|浪高|潛點|下水|浮潛/;

export function hasCwaKeyword(raw: string): boolean {
  const text = raw ?? "";
  if (DIVING_WORDS.test(text)) return false;
  return /天氣|氣象|下雨|降雨|氣溫|地震|警特報|特報|颱風/.test(text);
}

export function parseCwaIntent(raw: string): CwaIntent | null {
  const text = (raw ?? "").replace(/臺/g, "台").trim();
  if (DIVING_WORDS.test(text)) return null;
  if (/地震/.test(text)) return { kind: "quake" };
  if (/天氣|氣象|下雨|降雨|氣溫|警特報|特報|颱風/.test(text)) {
    return { kind: "forecast", county: findCounty(text) ?? DEFAULT_COUNTY };
  }
  return null;
}

// ── 天氣預報 ────────────────────────────────────────────────────────

export interface ForecastSlot {
  label: string;
  wx: string;
  pop: number | null;
  minT: number | null;
  maxT: number | null;
}

interface CwaElement {
  elementName: string;
  time: { startTime: string; endTime: string; parameter: { parameterName: string; parameterValue?: string } }[];
}

function slotLabel(startTime: string, endTime: string): string {
  // startTime "2026-12-20 06:00:00" → 「12/20 白天」/「12/20 晚上」
  const md = startTime.slice(5, 10).replace("-", "/");
  const startH = Number(startTime.slice(11, 13));
  const endH = Number(endTime.slice(11, 13));
  const dayPart = startH >= 6 && endH <= 18 && endH > startH ? "白天" : "晚上";
  return `${md} ${dayPart}`;
}

export async function fetchForecast(county: string): Promise<ForecastSlot[]> {
  return cached(`cwa:forecast:${county}`, FORECAST_CACHE_MS, async () => {
    const url = cwaUrl("F-C0032-001", `&locationName=${encodeURIComponent(county)}`);
    const res = await fetchWithTimeout(url, {}, 8000);
    if (!res.ok) throw new Error(`cwa forecast ${res.status}`);
    const json = (await res.json()) as {
      records?: { location?: { locationName: string; weatherElement: CwaElement[] }[] };
    };
    const loc = json.records?.location?.[0];
    if (!loc) throw new Error("cwa forecast empty");
    const byName = new Map(loc.weatherElement.map((e) => [e.elementName, e]));
    const wxTimes = byName.get("Wx")?.time ?? [];
    const num = (el: string, i: number): number | null => {
      const v = byName.get(el)?.time?.[i]?.parameter?.parameterName;
      const n = v !== undefined ? Number(v) : NaN;
      return Number.isFinite(n) ? n : null;
    };
    return wxTimes.map((t, i) => ({
      label: slotLabel(t.startTime, t.endTime),
      wx: t.parameter.parameterName,
      pop: num("PoP", i),
      minT: num("MinT", i),
      maxT: num("MaxT", i),
    }));
  });
}

// ── 警特報 ──────────────────────────────────────────────────────────

export interface Warning {
  phenomena: string;
  significance: string;
}

export async function fetchWarnings(county: string): Promise<Warning[]> {
  return cached(`cwa:warnings:${county}`, WARNING_CACHE_MS, async () => {
    const url = cwaUrl("W-C0033-001", `&locationName=${encodeURIComponent(county)}`);
    const res = await fetchWithTimeout(url, {}, 8000);
    if (!res.ok) throw new Error(`cwa warnings ${res.status}`);
    const json = (await res.json()) as {
      records?: {
        location?: {
          hazardConditions?: { hazards?: { hazard?: { info?: { phenomena?: string; significance?: string } }[] } };
        }[];
      };
    };
    const hazards = json.records?.location?.[0]?.hazardConditions?.hazards?.hazard ?? [];
    return hazards
      .map((h) => ({ phenomena: h.info?.phenomena ?? "", significance: h.info?.significance ?? "" }))
      .filter((w) => w.phenomena);
  });
}

// ── 地震 ────────────────────────────────────────────────────────────

export interface Quake {
  no: number;
  originTime: string;
  location: string;
  magnitude: number | null;
  depthKm: number | null;
  content: string;
  topIntensity: { county: string; intensity: string }[];
}

export async function fetchLatestQuake(): Promise<Quake | null> {
  return cached("cwa:quake:latest", QUAKE_CACHE_MS, async () => {
    const res = await fetchWithTimeout(cwaUrl("E-A0015-001"), {}, 8000);
    if (!res.ok) throw new Error(`cwa quake ${res.status}`);
    const json = (await res.json()) as {
      records?: {
        Earthquake?: {
          EarthquakeNo: number;
          ReportContent?: string;
          EarthquakeInfo: {
            OriginTime: string;
            FocalDepth?: number;
            Epicenter?: { Location?: string };
            Magnitude?: { MagnitudeValue?: number };
          };
          Intensity?: { ShakingArea?: { CountyName: string; AreaIntensity: string }[] };
        }[];
      };
    };
    const q = json.records?.Earthquake?.[0];
    if (!q) return null;
    const areas = q.Intensity?.ShakingArea ?? [];
    // 同縣市有多個測區,只留最大震度那筆,避免「宜蘭縣 4級、宜蘭縣 4級」重複
    const bestByCounty = new Map<string, string>();
    for (const a of areas) {
      const cur = bestByCounty.get(a.CountyName);
      if (!cur || intensityRank(a.AreaIntensity) > intensityRank(cur)) {
        bestByCounty.set(a.CountyName, a.AreaIntensity);
      }
    }
    const topIntensity = [...bestByCounty.entries()]
      .map(([county, intensity]) => ({ county, intensity }))
      .sort((a, b) => intensityRank(b.intensity) - intensityRank(a.intensity))
      .slice(0, 3);
    return {
      no: q.EarthquakeNo,
      originTime: q.EarthquakeInfo.OriginTime,
      location: q.EarthquakeInfo.Epicenter?.Location ?? "",
      magnitude: q.EarthquakeInfo.Magnitude?.MagnitudeValue ?? null,
      depthKm: q.EarthquakeInfo.FocalDepth ?? null,
      content: q.ReportContent ?? "",
      topIntensity,
    };
  });
}

function intensityRank(s: string): number {
  // "5強" > "5弱" > "4" ... 粗略排序用
  const base = parseInt(s, 10);
  if (!Number.isFinite(base)) return 0;
  return base * 2 + (s.includes("強") ? 1 : 0);
}

function quakeText(q: Quake): string {
  const lines = [
    `😱 地震報告(第 ${q.no} 號)`,
    `時間:${q.originTime}`,
    `震央:${q.location}`,
  ];
  if (q.magnitude !== null) lines.push(`規模:M ${q.magnitude}${q.depthKm !== null ? `,深度 ${q.depthKm} 公里` : ""}`);
  if (q.topIntensity.length > 0) {
    lines.push(`最大震度:${q.topIntensity.map((a) => `${a.county} ${a.intensity}`).join("、")}`);
  }
  if (q.content) lines.push(q.content);
  lines.push("(資料來源:中央氣象署;緊急狀況以國家級警報為準)");
  return lines.join("\n");
}

// ── 回覆 ────────────────────────────────────────────────────────────

export async function cwaReply(intent: CwaIntent): Promise<LineMessage[]> {
  if (intent.kind === "quake") {
    let q: Quake | null;
    try {
      q = await fetchLatestQuake();
    } catch {
      return [textMessage("地震資料暫時抓不到,等一下再問我一次 🙏")];
    }
    if (!q) return [textMessage("最近沒有顯著有感地震報告 🙂")];
    return [textMessage(quakeText(q))];
  }

  let slots: ForecastSlot[];
  let warnings: Warning[] = [];
  try {
    slots = await fetchForecast(intent.county);
    warnings = await fetchWarnings(intent.county).catch(() => []);
  } catch {
    return [textMessage(`${intent.county}天氣暫時抓不到,等一下再問我一次 🙏`)];
  }
  const lines = [`🌦️ ${intent.county}天氣預報`];
  for (const s of slots.slice(0, 3)) {
    const temp = s.minT !== null && s.maxT !== null ? ` ${s.minT}~${s.maxT}°C` : "";
    const rain = s.pop !== null ? ` 降雨 ${s.pop}%` : "";
    lines.push(`・${s.label}:${s.wx}${temp}${rain}`);
  }
  if (warnings.length > 0) {
    lines.push(`⚠️ 目前警特報:${warnings.map((w) => `${w.phenomena}${w.significance}`).join("、")}`);
  }
  lines.push("(資料來源:中央氣象署)");
  return [textMessage(lines.join("\n"))];
}

export const CWA_GUIDE_TEXT =
  "想查天氣?這樣問我就會查:\n・台北天氣(縣市名+天氣)\n・明天會下雨嗎\n・地震(最新有感地震報告)\n(資料來源:中央氣象署)";

// ── 主動推播 watcher ────────────────────────────────────────────────

const WATCH_INTERVAL_MS = 5 * 60 * 1000;
const WATCH_COUNTY = DEFAULT_COUNTY;
let lastQuakeNo: number | null = null;
let lastWarningSig = "";

async function watchTick(): Promise<void> {
  if (!isCwaEnabled()) return;
  const owner = process.env.OWNER_LINE_USER_ID;
  if (!owner) return;
  const { pushMessages } = await import("../line");
  const { logger } = await import("../logger");
  try {
    const q = await fetchLatestQuake();
    if (q) {
      if (lastQuakeNo === null) {
        lastQuakeNo = q.no; // 首次只記住,不推舊報告
      } else if (q.no > lastQuakeNo) {
        lastQuakeNo = q.no;
        await pushMessages(owner, [{ type: "text", text: quakeText(q) }]);
      }
    }
    const warnings = await fetchWarnings(WATCH_COUNTY).catch(() => [] as Warning[]);
    const sig = warnings.map((w) => `${w.phenomena}:${w.significance}`).sort().join("|");
    if (lastWarningSig === "" && sig !== "") {
      lastWarningSig = sig; // 首次只記住
    } else if (sig !== lastWarningSig) {
      const prev = new Set(lastWarningSig ? lastWarningSig.split("|") : []);
      const fresh = warnings.filter((w) => !prev.has(`${w.phenomena}:${w.significance}`));
      lastWarningSig = sig;
      if (fresh.length > 0) {
        await pushMessages(owner, [
          { type: "text", text: `⚠️ ${WATCH_COUNTY}發布警特報:${fresh.map((w) => `${w.phenomena}${w.significance}`).join("、")}\n(中央氣象署)` },
        ]);
      }
    }
  } catch (err) {
    logger.warn({ err }, "cwa watcher tick failed");
  }
}

export function startCwaWatcher(): void {
  void (async () => {
    const { logger } = await import("../logger");
    if (!isCwaEnabled() || !process.env.OWNER_LINE_USER_ID) {
      logger.info("CWA watcher disabled (missing CWA_API_KEY or OWNER_LINE_USER_ID)");
      return;
    }
    void watchTick();
    setInterval(() => void watchTick(), WATCH_INTERVAL_MS).unref();
    logger.info("CWA watcher started (earthquake + warning push to owner)");
  })();
}
