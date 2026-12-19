import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { cached } from "../cache";
import { findCounty } from "./cwa";

// ════════════════════════════════════════════════════════════════════════
// 空氣品質 AQI — 環境部開放資料(需免費金鑰,env MOENV_API_KEY;
// data.moenv.gov.tw 註冊會員即可取得):
//   aqx_p_432「空氣品質指標(AQI)」:
//   GET https://data.moenv.gov.tw/api/v2/aqx_p_432?api_key=KEY&format=json
//   回傳 { records: [{ sitename, county, aqi, status, "pm2.5",
//   pm10, publishtime, ... }] }(全國測站一包,本地依縣市過濾)。
//   欄位解析採防禦式:pm2.5 的 key 在不同版本有 "pm2.5"/pm2_5
//   兩種寫法,都試;aqi 可能是字串數字,統一轉 Number。
// 沒金鑰時照慣例明說還沒完成設定。金鑰到手後第一次實機查詢即驗收。
// ════════════════════════════════════════════════════════════════════════

const AQI_URL = "https://data.moenv.gov.tw/api/v2/aqx_p_432";
const AQI_CACHE_MS = 30 * 60 * 1000;
const DEFAULT_COUNTY = "臺北市";

export function isAqiEnabled(): boolean {
  return !!process.env.MOENV_API_KEY;
}

export function hasAqiKeyword(raw: string): boolean {
  return /空氣品質|空品|空氣好|空氣差|AQI|PM2\.?5|霾|霧霾/i.test(raw ?? "");
}

export type AqiIntent = { kind: "county"; county: string };

export function parseAqiIntent(raw: string): AqiIntent | null {
  const text = (raw ?? "").replace(/臺/g, "台").trim();
  if (!hasAqiKeyword(text)) return null;
  return { kind: "county", county: findCounty(text) ?? DEFAULT_COUNTY };
}

// ── 資料 ────────────────────────────────────────────────────────────

export interface Station {
  site: string;
  county: string;
  aqi: number | null;
  pm25: number | null;
  status: string;
  publishTime: string;
}

function toNum(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

export async function fetchStations(): Promise<Station[]> {
  return cached("aqi:all-stations", AQI_CACHE_MS, async () => {
    const url = `${AQI_URL}?api_key=${encodeURIComponent(process.env.MOENV_API_KEY ?? "")}&format=json`;
    const res = await fetchWithTimeout(url, {}, 10000);
    if (!res.ok) throw new Error(`moenv aqi ${res.status}`);
    const json = (await res.json()) as { records?: Record<string, unknown>[] } | Record<string, unknown>[];
    // 環境部 v2 API 實際回頂層裸陣列;舊形狀 { records: [...] } 也相容
    const records = Array.isArray(json) ? json : (json.records ?? []);
    const out: Station[] = records
      .map((r) => ({
        site: String(r.sitename ?? ""),
        county: String(r.county ?? ""),
        aqi: toNum(r.aqi),
        pm25: toNum(r["pm2.5"] ?? r.pm2_5 ?? r.pm25),
        status: String(r.status ?? ""),
        publishTime: String(r.publishtime ?? ""),
      }))
      .filter((s) => s.site);
    if (out.length === 0) throw new Error("moenv aqi empty");
    return out;
  });
}

export function aqiLevel(aqi: number): string {
  if (aqi <= 50) return "良好";
  if (aqi <= 100) return "普通";
  if (aqi <= 150) return "對敏感族群不健康";
  if (aqi <= 200) return "對所有族群不健康";
  if (aqi <= 300) return "非常不健康";
  return "危害";
}

export function aqiAdvice(maxAqi: number): string {
  if (maxAqi <= 50) return "空氣很好,放心出門運動 🌿";
  if (maxAqi <= 100) return "空氣普通,正常活動沒問題";
  if (maxAqi <= 150) return "敏感族群(過敏/氣喘/長輩小孩)出門建議戴口罩 😷";
  return "空氣不好,出門戴口罩,盡量減少戶外劇烈運動 😷";
}

export async function aqiReply(intent: AqiIntent): Promise<LineMessage[]> {
  let stations: Station[];
  try {
    stations = await fetchStations();
  } catch {
    return [textMessage("空氣品質資料暫時抓不到,等一下再問我一次 🙏")];
  }
  const countyNorm = intent.county.replace(/臺/g, "台");
  const local = stations.filter((s) => s.county.replace(/臺/g, "台") === countyNorm && s.aqi !== null);
  if (local.length === 0) {
    return [textMessage(`暫時查不到${intent.county}的空氣品質資料 🙏`)];
  }
  const sorted = [...local].sort((a, b) => (b.aqi ?? 0) - (a.aqi ?? 0));
  const worst = sorted[0];
  const lines = [
    `🌫️ ${intent.county}空氣品質(最差的站在前面)`,
    ...sorted.slice(0, 5).map(
      (s) => `・${s.site}:AQI ${s.aqi}(${s.status || aqiLevel(s.aqi ?? 0)})${s.pm25 !== null ? ` PM2.5 ${s.pm25}` : ""}`,
    ),
  ];
  if (worst.aqi !== null) lines.push(aqiAdvice(worst.aqi));
  if (worst.publishTime) lines.push(`(資料時間 ${worst.publishTime},來源:環境部)`);
  return [textMessage(lines.join("\n"))];
}

export const AQI_GUIDE_TEXT =
  "想查空氣品質?這樣問我就會查:\n・空氣品質(預設台北市)\n・高雄空氣好嗎\n・今天 PM2.5 多少\n(資料來源:環境部)";
