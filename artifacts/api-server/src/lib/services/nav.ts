import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { cached } from "../cache";
import { isTdxEnabled } from "./tdx";
import { getTraStations, getThsrStations, type RailStation } from "./stations-repo";
import { trainReply } from "./train";
import { thsrReply } from "./thsr";
import { saveUserLocation, getUserLocation } from "./user-locations";

// ════════════════════════════════════════════════════════════════════════
// 導航問路 v1 — 傳位置當起點、問「去 X 怎麼搭」,回最近車站 + 班次
// ────────────────────────────────────────────────────────────────────────
// 流程:
//   1. 使用者傳 LINE「位置訊息」→ saveUserLocation 保存最後位置,
//      navLocationReply() 回他附近最近的台鐵/高鐵站。
//   2. 使用者問「去花蓮怎麼搭」→ 終點用 OpenStreetMap Nominatim
//      轉座標,起點用保存的最後位置,兩端各找最近的台鐵/高鐵站,
//      能配成一條鐵路路線就重用 train.ts / thsr.ts 的 OD 查詢給班次。
//
// 誠實限制(文案裡也這樣寫):
//   LINE 沒有背景持續定位 —— 位置只能靠使用者「主動傳一次」位置訊息,
//   我們只用那一次的位置當起點,不會、也不能即時追蹤他現在在哪。
//   v1 是啟發式建議(最近站配對),不是完整轉乘引擎:沒有公車轉乘、
//   沒有步行路線,下車後只給直線距離與約略步行分鐘。
//
// 資料存取:車站清單一律走 stations-repo.ts(先同步、查詢讀快取/DB),
//   本檔案不直接打 TDX 車站 API;班次查詢重用 train/thsr 的 OD 函式。
//   Nominatim 免費免金鑰,遵守其使用政策:帶正確 User-Agent、
//   結果快取、請求間隔 ≥ 1 秒。
// ════════════════════════════════════════════════════════════════════════

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_UA = "donttalk-line-bot/1.0 (LINE nav feature; contact: site admin)";
const GEOCODE_CACHE_MS = 24 * 60 * 60 * 1000;
/** 起訖任一端離最近台鐵站超過這個距離,就不硬湊台鐵路線 */
const TRA_MAX_KM = 30;
/** 高鐵站比較稀疏,門檻放寬一點 */
const THSR_MAX_KM = 50;

export const NAV_GUIDE_TEXT =
  "🧭 問路這樣用:\n" +
  "1. 先傳一次你的位置給我:按輸入框旁的「＋」→ 選「位置」→ 傳送目前位置\n" +
  "2. 再問我「去花蓮怎麼搭」或「怎麼去故宮」\n" +
  "我會用你傳的那個位置當起點,告訴你最近的車站、搭哪班車。" +
  "(我不會即時追蹤你的位置,只用你主動傳的那一次喔)";

const NO_LOCATION_TEXT =
  "我還不知道你在哪裡,沒辦法幫你看怎麼搭 🙏\n" +
  "先傳一次你的位置給我:按輸入框旁的「＋」→ 選「位置」→ 傳送目前位置。\n" +
  "傳好之後再問我「去○○怎麼搭」就好。(我只會用你傳的這一次位置當起點,不會即時追蹤你)";

// ── 意圖解析 ───────────────────────────────────────────────────────
export interface NavIntent {
  destination: string;
}

/** 訊息裡有沒有問路關鍵字(有 → 就算解析不到目的地也要回覆說明)。 */
export function hasNavKeyword(raw: string): boolean {
  return /問路|導航|怎麼去|怎麼搭/.test(raw);
}

/**
 * 解析問路句型。認得的:
 *   「去花蓮怎麼搭」「去花蓮」「我要去花蓮」「怎麼去故宮」「故宮怎麼去」
 *   「帶我去機場」「導航去動物園」
 * 解析不到回 null。帶高鐵/公車/火車關鍵字的句子不搶(那是時刻表查詢),
 * 純「A 到 B」也不搶(那是台鐵 OD 句型)。
 */
export function parseNavIntent(raw: string): NavIntent | null {
  const text = raw.trim();
  if (!text) return null;
  if (/高鐵|高铁|公車|公车|火車|台鐵|臺鐵/.test(text)) return null;

  let t = text.replace(/^(請問|我想問|麻煩你?|幫我看?)/, "").trim();
  let dest: string | null = null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^怎麼去\s*(.+)$/))) dest = m[1];
  else if ((m = t.match(/^(.+?)\s*怎麼去$/))) dest = m[1];
  else if ((m = t.match(/^(?:我要去|我想去|要去|帶我去|導航去|導航到|去)\s*(.+)$/))) dest = m[1];
  else return null;

  dest = dest
    .replace(/怎麼搭$/, "")
    .replace(/[。！？!?~～]+$/, "")
    .trim();
  if (!dest) return null;
  // 「去台北到花蓮」這種其實是 OD 句型,交給台鐵解析,不要在這裡搶。
  if (/^.{1,8}(到|→).{1,8}$/.test(dest) && !text.includes("怎麼")) return null;
  return { destination: dest };
}

// ── 距離工具 ───────────────────────────────────────────────────────
export interface GeoPoint {
  lat: number;
  lng: number;
}

export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface NearestStation {
  station: RailStation;
  km: number;
}

/** 找離某座標最近的車站(沒有座標的站跳過);清單為空回 null。 */
export function nearestStation(
  stations: RailStation[] | null,
  point: GeoPoint,
): NearestStation | null {
  if (!stations) return null;
  let best: NearestStation | null = null;
  for (const s of stations) {
    if (s.lat === null || s.lng === null) continue;
    const km = distanceKm(point, { lat: s.lat, lng: s.lng });
    if (!best || km < best.km) best = { station: s, km };
  }
  return best;
}

function kmText(km: number): string {
  return km < 1 ? `約 ${Math.max(50, Math.round(km * 1000))} 公尺` : `約 ${km.toFixed(1)} 公里`;
}

function walkText(km: number): string {
  const min = Math.max(1, Math.round(km * 12)); // 步行約 5 km/h
  return `步行約 ${min} 分`;
}

// ── 終點 geocode(OpenStreetMap Nominatim) ─────────────────────────
export interface GeoResult extends GeoPoint {
  displayName: string;
}

let lastNominatimAt = 0;

/** Nominatim 使用政策:最多 1 req/s,連續查詢要自己節流。 */
async function nominatimThrottle(): Promise<void> {
  const wait = lastNominatimAt + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimAt = Date.now();
}

async function loadGeocode(query: string): Promise<GeoResult | null> {
  await nominatimThrottle();
  const url =
    `${NOMINATIM_URL}?format=jsonv2&limit=1&countrycodes=tw` +
    `&q=${encodeURIComponent(query)}`;
  const res = await fetchWithTimeout(
    url,
    { headers: { "User-Agent": NOMINATIM_UA, "Accept-Language": "zh-TW" } },
    8000,
  ).catch(() => null);
  if (!res || !res.ok) throw new Error("nominatim unavailable");
  const data = (await res.json()) as { lat?: string; lon?: string; display_name?: string }[];
  const hit = data?.[0];
  if (!hit || !hit.lat || !hit.lon) return null;
  return {
    lat: Number.parseFloat(hit.lat),
    lng: Number.parseFloat(hit.lon),
    displayName: hit.display_name ?? query,
  };
}

/** 地名 → 座標(快取 24 小時,含「查不到」的結果);服務掛掉回 null。 */
export async function geocodePlace(query: string): Promise<GeoResult | null> {
  try {
    return await cached(`nav:geocode:${query}`, GEOCODE_CACHE_MS, () => loadGeocode(query));
  } catch {
    return null;
  }
}

// ── 位置訊息回覆 ───────────────────────────────────────────────────
/**
 * 使用者傳位置訊息時:保存為他的最後位置,回覆附近最近的台鐵/高鐵站。
 * 由 router.routeLocation 呼叫(它還會接著附上附近全家庫存,兩者不衝突)。
 */
export async function navLocationReply(
  userId: string,
  lat: number,
  lng: number,
  address?: string,
): Promise<LineMessage[]> {
  await saveUserLocation(userId, { lat, lng, address });
  const point = { lat, lng };
  const head =
    "📍 收到你的位置了!我先記住這個位置當問路的起點" +
    "(只用你傳的這一次,不會即時追蹤你)。";
  if (!isTdxEnabled()) {
    return [textMessage(`${head}\n想去哪裡?直接問我「去○○怎麼搭」🧭`)];
  }
  const [tra, thsr] = await Promise.all([getTraStations(), getThsrStations()]);
  const nearTra = nearestStation(tra, point);
  const nearThsr = nearestStation(thsr, point);
  const lines = [head];
  if (nearTra) lines.push(`🚆 最近的台鐵:${nearTra.station.name}站(${kmText(nearTra.km)})`);
  if (nearThsr) lines.push(`🚄 最近的高鐵:${nearThsr.station.name}站(${kmText(nearThsr.km)})`);
  if (!nearTra && !nearThsr) {
    lines.push("車站資料暫時查不到,但位置我記好了。");
  }
  lines.push("想去哪裡?直接問我「去花蓮怎麼搭」就好 🧭");
  return [textMessage(lines.join("\n"))];
}

// ── 問路回覆 ───────────────────────────────────────────────────────
/**
 * 回答「去 X 怎麼搭」。沒保存過位置 → 引導他先傳位置;
 * 終點查不到 → 友善訊息;兩端能配成台鐵/高鐵路線 → 附接下來的班次;
 * 配不起來 → 列出兩端各自最近的車站與建議方向,不丟錯誤。
 */
export async function navReply(intent: NavIntent, userId?: string): Promise<LineMessage[]> {
  const dest = intent.destination;
  const origin = userId ? await getUserLocation(userId) : null;
  if (!origin) {
    return [textMessage(NO_LOCATION_TEXT)];
  }
  const geo = await geocodePlace(dest);
  if (!geo) {
    return [
      textMessage(
        `找不到「${dest}」這個地方 🤔 試著給我更完整的地名或地址,例如「台北市大安區○○路」或知名地標名稱。`,
      ),
    ];
  }
  const [tra, thsr] = await Promise.all([getTraStations(), getThsrStations()]);
  if (!tra && !thsr) {
    return [textMessage("車站資料暫時查不到,請稍後再試 🙏")];
  }
  const fromTra = nearestStation(tra, origin);
  const toTra = nearestStation(tra, geo);
  const fromThsr = nearestStation(thsr, origin);
  const toThsr = nearestStation(thsr, geo);

  // 同一站:目的地就在起點最近車站附近,不用搭車。
  if (fromTra && toTra && fromTra.station.id === toTra.station.id) {
    return [
      textMessage(
        `🧭 去${dest}:\n` +
          `你離${fromTra.station.name}站很近,目的地也在這一站附近(離車站${kmText(toTra.km)},${walkText(toTra.km)}),走路或騎車過去就好,不用搭車 🙂`,
      ),
    ];
  }

  // 台鐵配對:兩端最近台鐵站都在門檻內 → 查接下來的班次。
  if (fromTra && toTra && fromTra.km <= TRA_MAX_KM && toTra.km <= TRA_MAX_KM) {
    const msgs = await trainReply({
      fromName: fromTra.station.name,
      toName: toTra.station.name,
      explicit: true,
    });
    const schedule = msgs?.[0]?.text;
    if (typeof schedule === "string" && schedule.includes("→")) {
      return [
        textMessage(
          `🧭 去${dest}這樣搭:\n` +
            `📍 先到 ${fromTra.station.name}站(離你${kmText(fromTra.km)})\n` +
            `${schedule}\n` +
            `🏁 下車後:${toTra.station.name}站離目的地${kmText(toTra.km)}(${walkText(toTra.km)})`,
        ),
      ];
    }
  }

  // 高鐵配對:台鐵湊不起來、兩端離高鐵站都不遠時改走高鐵。
  if (fromThsr && toThsr && fromThsr.km <= THSR_MAX_KM && toThsr.km <= THSR_MAX_KM && fromThsr.station.id !== toThsr.station.id) {
    const msgs = await thsrReply({ fromName: fromThsr.station.name, toName: toThsr.station.name });
    const schedule = msgs?.[0]?.text;
    if (typeof schedule === "string" && schedule.includes("→")) {
      return [
        textMessage(
          `🧭 去${dest}這樣搭(高鐵):\n` +
            `📍 先到 ${fromThsr.station.name}站(離你${kmText(fromThsr.km)})\n` +
            `${schedule}\n` +
            `🏁 下車後:${toThsr.station.name}站離目的地${kmText(toThsr.km)}(${walkText(toThsr.km)})`,
        ),
      ];
    }
  }

  // 配不起來:列出兩端各自最近的車站,給方向,不丟錯誤。
  const lines = [`🧭 去${dest}:我先幫你看了兩邊最近的車站 —`];
  if (fromTra) lines.push(`📍 你附近的台鐵:${fromTra.station.name}站(${kmText(fromTra.km)})`);
  if (fromThsr) lines.push(`📍 你附近的高鐵:${fromThsr.station.name}站(${kmText(fromThsr.km)})`);
  if (toTra) lines.push(`🏁 目的地附近的台鐵:${toTra.station.name}站(${kmText(toTra.km)})`);
  if (toThsr) lines.push(`🏁 目的地附近的高鐵:${toThsr.station.name}站(${kmText(toThsr.km)})`);
  lines.push(
    "這段距離有點尷尬,沒有一條鐵路能直達兩邊最近的站;可以先搭到離目的地最近的那一站,再轉公車或計程車。想查某一段的班次,直接打「台北到花蓮」或「高鐵 台北到左營」問我。",
  );
  return [textMessage(lines.join("\n"))];
}
