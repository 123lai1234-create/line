import {
  isCwaEnabled,
  fetchForecast,
  fetchWarnings,
  fetchLatestQuake,
  type ForecastSlot,
  type Warning,
  type Quake,
} from "./cwa";
import { isAqiEnabled, fetchStations, aqiLevel, aqiAdvice, type Station } from "./aqi";
import { fetchFx, twdPerUnit, CURRENCIES } from "./fx";
import { fetchInvoice, type InvoicePeriod } from "./lottery";

// ════════════════════════════════════════════════════════════════════════
// 生活看板 JSON 彙整 — 給網站 /life/ 頁面讀的公開唯讀資料。
// 資料全部重用既有 services 的抓取函式與快取(cwa/aqi/fx/lottery),
// 這裡只做「組裝成 JSON」;任何一塊上游失敗或缺鑰,只讓該區塊變
// null,整支彙整照樣回(前端對 null 顯示「暫時無法取得」)。
// 不回傳任何 env 值;鑰匙只留在各 service 內部打上游時使用。
// ════════════════════════════════════════════════════════════════════════

export const LIFE_DEFAULT_COUNTY = "臺北市";

/** 看板匯率總覽要的幣別(順序即顯示順序)。 */
const LIFE_FX_CODES = ["USD", "JPY", "EUR", "CNY"];

export interface LifeWeather {
  county: string;
  slots: ForecastSlot[];
}

export interface LifeAqi {
  county: string;
  worst: { site: string; aqi: number; status: string; pm25: number | null };
  stations: { site: string; aqi: number; status: string; pm25: number | null }[];
  advice: string;
  publishTime: string;
}

export interface LifeFxRate {
  code: string;
  name: string;
  flag: string;
  /** 顯示單位(日圓這種小面額用 100 顯示,其餘 1)。 */
  unit: number;
  /** unit 單位外幣 = 多少台幣 */
  twd: number;
}

export interface LifeFx {
  updatedUtc: string;
  rates: LifeFxRate[];
}

export interface LifeData {
  generatedAt: string;
  county: string;
  weather: LifeWeather | null;
  quake: Quake | null;
  alerts: Warning[] | null;
  aqi: LifeAqi | null;
  fx: LifeFx | null;
  invoice: InvoicePeriod | null;
}

async function orNull<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export async function getLifeData(county: string = LIFE_DEFAULT_COUNTY): Promise<LifeData> {
  const [weather, quake, alerts, stations, fxData, invoicePeriods] = await Promise.all([
    isCwaEnabled() ? orNull(() => fetchForecast(county)) : Promise.resolve(null),
    isCwaEnabled() ? orNull(() => fetchLatestQuake()) : Promise.resolve(null),
    isCwaEnabled() ? orNull(() => fetchWarnings(county)) : Promise.resolve(null),
    isAqiEnabled() ? orNull(() => fetchStations()) : Promise.resolve(null),
    orNull(() => fetchFx()),
    orNull(() => fetchInvoice()),
  ]);

  let aqi: LifeAqi | null = null;
  if (stations) {
    const countyNorm = county.replace(/臺/g, "台");
    const local = (stations as Station[])
      .filter((s) => s.county.replace(/臺/g, "台") === countyNorm && s.aqi !== null)
      .sort((a, b) => (b.aqi ?? 0) - (a.aqi ?? 0));
    if (local.length > 0) {
      const worst = local[0];
      aqi = {
        county,
        worst: {
          site: worst.site,
          aqi: worst.aqi ?? 0,
          status: worst.status || aqiLevel(worst.aqi ?? 0),
          pm25: worst.pm25,
        },
        stations: local.slice(0, 5).map((s) => ({
          site: s.site,
          aqi: s.aqi ?? 0,
          status: s.status || aqiLevel(s.aqi ?? 0),
          pm25: s.pm25,
        })),
        advice: aqiAdvice(worst.aqi ?? 0),
        publishTime: worst.publishTime,
      };
    }
  }

  let fx: LifeFx | null = null;
  if (fxData) {
    const rates: LifeFxRate[] = [];
    for (const code of LIFE_FX_CODES) {
      const def = CURRENCIES.find((c) => c.code === code);
      const per = twdPerUnit(fxData, code);
      if (!def || per === null) continue;
      const unit = def.unit ?? 1;
      rates.push({ code, name: def.name, flag: def.flag, unit, twd: per * unit });
    }
    if (rates.length > 0) fx = { updatedUtc: fxData.updatedUtc, rates };
  }

  return {
    generatedAt: new Date().toISOString(),
    county,
    weather: weather ? { county, slots: weather } : null,
    quake: quake ?? null,
    alerts: alerts ?? null,
    aqi,
    fx,
    invoice: invoicePeriods ? (invoicePeriods[0] ?? null) : null,
  };
}
