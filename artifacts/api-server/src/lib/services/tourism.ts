import { textMessage, type LineMessage } from "./flex";
import { isTdxEnabled, taipeiYmd } from "./tdx";
import {
  getActivities,
  normalizeCityText,
  TOURISM_CITIES,
  type ActivityEntry,
  type TourismCity,
} from "./tourism-repo";

// ════════════════════════════════════════════════════════════════════════
// 查觀光活動 — 最近 14 天全台(或指定縣市)正在進行/即將開始的活動、
// 展覽、節慶,資料來源:交通部 TDX v2 Tourism Activity。認證共用
// tdx.ts,與其他 TDX 功能共用同一組金鑰。範圍只做活動(使用者已
// 裁決景點/餐廳/旅館的 TDX 資料太陽春,不做)。
//
// 端點與欄位查證見 tourism-repo.ts 檔頭(2026-12-19 規格查證:
// 無金鑰實打回 401 確認路徑存在,欄位以規格與串接案例型別交叉
// 比對,非真金鑰實打)。活動清單是半動態資料,repo 快取 1 小時
// (不用靜態 repo 的 24 小時,理由見 tourism-repo.ts)。
//
// 日期窗:「從今天(台北時間)起 14 天內」——EndTime >= 今天 00:00
// 且 StartTime < 今天+15 天 00:00 的活動才列(已開始未結束的算
// 進行中)。排序:進行中優先(先結束的在前),再來即將開始的
// (先開始的在前),取最接近的 8 個。
// ════════════════════════════════════════════════════════════════════════

const WINDOW_DAYS = 14;
const MAX_ROWS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const DESC_MAX = 30;
const ADDR_MAX = 24;

export function isTourismEnabled(): boolean {
  return isTdxEnabled();
}

/** 訊息裡有沒有觀光活動關鍵字(有 → 就算解析不到也要回覆說明)。 */
export function hasTourismKeyword(raw: string): boolean {
  return /活動|展覽|節慶/.test(raw);
}

/**
 * 從文字裡找縣市:先比完整縣市名(「新竹縣/嘉義市」這種同名前綴
 * 只有全名分得開),再比去掉市/縣的字根(「台中」「花蓮」);
 * 新竹、嘉義這種市縣同名的,裸稱呼慣例指「市」(清單順序市在
 * 縣之前,字根比對先命中市)。臺/台混寫先正規化再比。
 */
export function findTourismCity(text: string): TourismCity | null {
  const t = normalizeCityText(text);
  for (const c of TOURISM_CITIES) {
    if (t.includes(c.label)) return c;
  }
  for (const c of TOURISM_CITIES) {
    const stem = c.label.replace(/[市縣]$/, "");
    if (stem.length >= 2 && t.includes(stem)) return c;
  }
  return null;
}

// ── 意圖解析 ───────────────────────────────────────────────────────
export type TourismIntent = { kind: "recent" } | { kind: "city"; city: TourismCity };

/**
 * 從訊息文字解析觀光活動意圖。一定要有「活動/展覽/節慶」才算數。
 * 認得的句型:
 *   「最近有什麼活動」「週末有什麼活動」「這週末活動」「觀光活動」
 *     → recent(全台,今天起 14 天)
 *   「台北有什麼活動」「台中活動」「臺北展覽」→ city(該縣市 14 天)
 * 純地名或其他話題(沒有活動關鍵字)回 null,留給其他功能。
 */
export function parseTourismIntent(raw: string): TourismIntent | null {
  const text = normalizeCityText(raw.trim());
  if (!text || !hasTourismKeyword(text)) return null;
  const city = findTourismCity(text);
  return city ? { kind: "city", city } : { kind: "recent" };
}

// ── 日期/文字小工具 ─────────────────────────────────────────────────
const mdFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
});

function fmtMd(ms: number): string {
  return mdFmt.format(new Date(ms));
}

function truncate(s: string, max: number): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function dateLabelOf(a: ActivityEntry, todayStartMs: number): string {
  const startMd = fmtMd(a.startMs);
  const endMd = fmtMd(a.endMs);
  const range = startMd === endMd ? startMd : `${startMd}–${endMd}`;
  return a.startMs < todayStartMs ? `${range}(進行中)` : range;
}

function placeOf(a: ActivityEntry): string {
  const loc = a.location || truncate(a.address, ADDR_MAX);
  const label = a.city?.label ?? "";
  if (!loc) return label;
  const stem = label.replace(/[市縣]$/, "");
  if (label && stem && !loc.includes(stem)) return `${label}・${loc}`;
  return loc;
}

function activityRow(a: ActivityEntry, todayStartMs: number): string {
  const parts = [dateLabelOf(a, todayStartMs)];
  const place = placeOf(a);
  if (place) parts.push(place);
  const desc = truncate(a.description, DESC_MAX);
  if (desc) parts.push(desc);
  return `・${a.name}\n　${parts.join("｜")}`;
}

// ── 回覆文案 ───────────────────────────────────────────────────────
const FAIL_TEXT = "觀光活動查詢暫時失敗,請稍後再試 🙏";

/** router 呼叫入口。now 可注入(測試用固定基準日),預設現在。 */
export async function tourismReply(
  intent: TourismIntent,
  now: Date = new Date(),
): Promise<LineMessage[]> {
  const city = intent.kind === "city" ? intent.city : null;
  const all = await getActivities(city);
  if (all === null) return [textMessage(FAIL_TEXT)];

  const todayStartMs = Date.parse(`${taipeiYmd(now)}T00:00:00+08:00`);
  const endExclusiveMs = todayStartMs + (WINDOW_DAYS + 1) * DAY_MS;
  const inWindow = all.filter((a) => a.endMs >= todayStartMs && a.startMs < endExclusiveMs);
  const nowMs = now.getTime();
  const ongoing = inWindow
    .filter((a) => a.startMs <= nowMs)
    .sort((x, y) => x.endMs - y.endMs);
  const upcoming = inWindow
    .filter((a) => a.startMs > nowMs)
    .sort((x, y) => x.startMs - y.startMs);
  const picked = [...ongoing, ...upcoming].slice(0, MAX_ROWS);

  const rangeLabel = `${fmtMd(todayStartMs)}–${fmtMd(todayStartMs + WINDOW_DAYS * DAY_MS)}`;
  if (picked.length === 0) {
    return [
      textMessage(
        city
          ? `${city.label}最近 14 天(${rangeLabel})查不到活動耶 🤔 換個縣市試試,或問我「最近有什麼活動」看全台。`
          : `最近 14 天(${rangeLabel})全台查不到活動耶 🤔 過幾天再問我看看,或換個縣市問「台北有什麼活動」。`,
      ),
    ];
  }

  const header = city
    ? `🎪 ${city.label}最近 14 天的活動(${rangeLabel})`
    : `🎪 最近 14 天的活動(${rangeLabel})`;
  const lines: string[] = [header];
  for (const a of picked) lines.push(activityRow(a, todayStartMs));
  if (inWindow.length > picked.length) {
    lines.push(`…還有 ${inWindow.length - picked.length} 個,先列最接近的 ${MAX_ROWS} 個`);
  }
  lines.push("(資料來源:交通部 TDX)");
  return [textMessage(lines.join("\n"))];
}
