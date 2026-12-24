import { createSign } from "node:crypto";
import { fetchWithTimeout, textMessage, type LineMessage } from "./flex";

// ════════════════════════════════════════════════════════════════════════
// 查行事曆 — 唯讀 Google 日曆(服務帳號),只有版主本人能查
// ────────────────────────────────────────────────────────────────────────
// 接法:Google Cloud 服務帳號(service account)+ 日曆唯讀 scope。
//   授權 scope 只給 https://www.googleapis.com/auth/calendar.readonly,
//   就算金鑰外洩也只能讀、不能新增/修改/刪除任何行程。
//   不用版主個人 OAuth token 長駐在 bot 上。
//
// 需要的環境變數(缺任一 → 功能自動停用,不影響 bot 其他功能):
//   GOOGLE_SERVICE_ACCOUNT_JSON  服務帳號金鑰 JSON 整包(或改用下面兩個)
//   GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY(擇一組即可)
//   GOOGLE_CALENDAR_ID           要讀的日曆 ID(通常是版主的 Gmail 地址;
//                                服務帳號自己的 primary 是空日曆,不能用)
//   OWNER_LINE_USER_ID           版主本人的 LINE user ID;沒設定時
//                                「查行事曆」對所有人停用(安全預設)。
//
// 日曆端還要把目標日曆「共用」給服務帳號信箱(檢視權限即可),
// 否則 API 會回 404。設定步驟見 OPERATIONS.md「查行事曆功能」。
// ════════════════════════════════════════════════════════════════════════

const TZ = "Asia/Taipei";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars";
const READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_EVENTS = 30;

interface ServiceAccount {
  email: string;
  privateKey: string;
}

function loadServiceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { client_email?: string; private_key?: string };
      if (parsed.client_email && parsed.private_key) {
        return { email: parsed.client_email, privateKey: parsed.private_key };
      }
    } catch {
      // JSON 壞掉就當沒設定,功能停用,不讓 bot 跟著掛
    }
    return null;
  }
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (email && key) {
    // 在 env 裡貼的私鑰常把換行存成字面 \n,還原回真的換行
    return { email, privateKey: key.replace(/\\n/g, "\n") };
  }
  return null;
}

export function isCalendarEnabled(): boolean {
  return loadServiceAccount() !== null && Boolean(process.env.GOOGLE_CALENDAR_ID);
}

/** 只有版主本人(OWNER_LINE_USER_ID)能查;沒設定 env 時一律 false。 */
export function isCalendarOwner(userId: string | undefined): boolean {
  const owner = process.env.OWNER_LINE_USER_ID;
  return Boolean(owner) && Boolean(userId) && userId === owner;
}

export type CalendarRange = "today" | "tomorrow" | "dayAfter" | "week";

/** 指定月份查詢(西元年 + 月 1-12),例:「一月份行程」「下個月行程」。 */
export interface CalendarMonthQuery {
  year: number;
  month: number;
}

export type CalendarIntent = CalendarRange | CalendarMonthQuery;

const CN_MONTH: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
  七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12,
};

/** 從文字裡抓「幾月」:阿拉伯數字或中文數字(一月…十二月);抓不到回 null。 */
function matchMonthNumber(text: string): number | null {
  const arabic = text.match(/(\d{1,2})\s*月份?/);
  if (arabic) {
    const n = Number(arabic[1]);
    return n >= 1 && n <= 12 ? n : null;
  }
  const cn = text.match(/(十[一二]|[一二三四五六七八九十])\s*月份?/);
  if (cn) return CN_MONTH[cn[1]] ?? null;
  return null;
}

function addMonths(year: number, month: number, delta: number): CalendarMonthQuery {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/**
 * 指定月份的解析:下個月/下下個月/本月直接算;有講月份時,年份以
 * 「明年/今年/西元年」為準,都沒講就取下一個還沒過去的同名月份
 * (12 月問「一月」= 明年 1 月;問「十二月」= 今年 12 月)。
 */
function parseMonthIntent(text: string, now: Date): CalendarMonthQuery | null {
  const [cy, cm] = taipeiYmd(now).split("-").map(Number);
  if (/下下個?月/.test(text)) return addMonths(cy, cm, 2);
  if (/下個?月/.test(text)) return addMonths(cy, cm, 1);
  if (/這個月|本月|這月/.test(text)) return { year: cy, month: cm };
  const month = matchMonthNumber(text);
  if (month === null) return null;
  const explicitYear = text.match(/(\d{4})\s*年/);
  if (explicitYear) return { year: Number(explicitYear[1]), month };
  if (/明年/.test(text)) return { year: cy + 1, month };
  if (/今年/.test(text)) return { year: cy, month };
  return month >= cm ? { year: cy, month } : { year: cy + 1, month };
}

/** 從訊息文字判斷是不是在問行程;不是回 null。now 可注入(測試用)。 */
export function parseCalendarIntent(raw: string, now: Date = new Date()): CalendarIntent | null {
  const text = raw.trim();
  if (!/行程|行事曆|日曆|calendar/i.test(text)) return null;
  const month = parseMonthIntent(text, now);
  if (month) return month;
  if (/後天/.test(text)) return "dayAfter";
  if (/明天|明日/.test(text)) return "tomorrow";
  if (/這週|本周|這星期|這禮拜|未來|接下來|一週|一周|七天|7天/.test(text)) return "week";
  return "today";
}

// ── 台北時區的日期工具 ──────────────────────────────────────────────
function taipeiYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function shiftYmd(ymd: string, days: number): string {
  const base = new Date(`${ymd}T12:00:00+08:00`);
  base.setUTCDate(base.getUTCDate() + days);
  return taipeiYmd(base);
}

function ymdLabel(ymd: string): string {
  const [, m, d] = ymd.split("-");
  const weekday = new Intl.DateTimeFormat("zh-TW", {
    timeZone: TZ,
    weekday: "short",
  }).format(new Date(`${ymd}T12:00:00+08:00`));
  return `${Number(m)}/${Number(d)}(${weekday})`;
}

interface RangeWindow {
  timeMin: string;
  timeMax: string;
  title: string;
  /** week/月份檢視時每筆行程要帶日期,單日檢視不用 */
  withDate: boolean;
  /** 整月行程可能超過單日上限,月份查詢放寬 */
  maxResults?: number;
}

/** 指定月份的查詢視窗:該月 1 日 00:00 到下月 1 日 00:00(台北時間)。 */
export function monthWindow(year: number, month: number): RangeWindow {
  const mm = String(month).padStart(2, "0");
  const next = addMonths(year, month, 1);
  const nmm = String(next.month).padStart(2, "0");
  return {
    timeMin: `${year}-${mm}-01T00:00:00+08:00`,
    timeMax: `${next.year}-${nmm}-01T00:00:00+08:00`,
    title: `${year} 年 ${month} 月`,
    withDate: true,
    maxResults: 100,
  };
}

function rangeWindow(range: CalendarIntent): RangeWindow {
  if (typeof range === "object") return monthWindow(range.year, range.month);
  const today = taipeiYmd(new Date());
  if (range === "week") {
    const end = shiftYmd(today, 7);
    return {
      timeMin: `${today}T00:00:00+08:00`,
      timeMax: `${end}T00:00:00+08:00`,
      title: `未來 7 天(${ymdLabel(today)} 起)`,
      withDate: true,
    };
  }
  const offset = range === "tomorrow" ? 1 : range === "dayAfter" ? 2 : 0;
  const day = shiftYmd(today, offset);
  const name = range === "today" ? "今天" : range === "tomorrow" ? "明天" : "後天";
  return {
    timeMin: `${day}T00:00:00+08:00`,
    timeMax: `${shiftYmd(day, 1)}T00:00:00+08:00`,
    title: `${name} ${ymdLabel(day)}`,
    withDate: false,
  };
}

// ── 服務帳號 OAuth2(JWT bearer,手工簽,不加相依套件) ────────────────
let tokenCache: { token: string; expiresAt: number } | null = null;

function b64url(input: string): string {
  return Buffer.from(input).toString("base64url");
}

async function getAccessToken(sa: ServiceAccount): Promise<string | null> {
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt > now + 60_000) return tokenCache.token;
  try {
    const iat = Math.floor(now / 1000);
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claim = b64url(
      JSON.stringify({
        iss: sa.email,
        scope: READONLY_SCOPE,
        aud: TOKEN_URL,
        iat,
        exp: iat + 3600,
      }),
    );
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${claim}`);
    const signature = signer.sign(sa.privateKey).toString("base64url");
    const assertion = `${header}.${claim}.${signature}`;

    const res = await fetchWithTimeout(
      TOKEN_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
      },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) return null;
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    tokenCache = {
      token: data.access_token,
      expiresAt: now + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

// ── 讀行程 ──────────────────────────────────────────────────────────
interface CalEvent {
  summary?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

async function fetchEvents(win: RangeWindow): Promise<CalEvent[] | null> {
  const sa = loadServiceAccount();
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!sa || !calendarId) return null;
  const token = await getAccessToken(sa);
  if (!token) return null;
  try {
    const qs = new URLSearchParams({
      timeMin: win.timeMin,
      timeMax: win.timeMax,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: String(win.maxResults ?? MAX_EVENTS),
    });
    const res = await fetchWithTimeout(
      `${EVENTS_URL}/${encodeURIComponent(calendarId)}/events?${qs}`,
      { headers: { Authorization: `Bearer ${token}` } },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) return null;
    const data = (await res.json()) as { items?: CalEvent[] };
    return data.items ?? [];
  } catch {
    return null;
  }
}

function fmtTime(iso: string): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function formatEvent(ev: CalEvent, withDate: boolean): string {
  const title = ev.summary?.trim() || "(無標題)";
  const loc = ev.location?.trim() ? ` 📍${ev.location.trim()}` : "";
  if (ev.start?.date && !ev.start.dateTime) {
    // 全天事件
    const datePrefix = withDate ? `${ymdLabel(ev.start.date)} ` : "";
    return `・${datePrefix}全天 ${title}${loc}`;
  }
  const startIso = ev.start?.dateTime;
  if (!startIso) return `・${title}${loc}`;
  const datePrefix = withDate ? `${ymdLabel(taipeiYmd(new Date(startIso)))} ` : "";
  let time = fmtTime(startIso);
  // 結束時間同一天才顯示,跨日活動只顯示開始
  if (ev.end?.dateTime && taipeiYmd(new Date(ev.end.dateTime)) === taipeiYmd(new Date(startIso))) {
    time += `–${fmtTime(ev.end.dateTime)}`;
  }
  return `・${datePrefix}${time} ${title}${loc}`;
}

// ── 網站看板:今日行程(JSON) ─────────────────────────────────────
export interface BoardEvent {
  title: string;
  location: string | null;
  allDay: boolean;
  /** 有時間的事件是 ISO dateTime;全天事件是 YYYY-MM-DD(結束日可能為 null) */
  start: string | null;
  end: string | null;
}

export interface TodaySchedule {
  /** YYYY-MM-DD(Asia/Taipei) */
  date: string;
  events: BoardEvent[];
}

/**
 * 網站 /boards/「今日行程」看板用:只回今天(Asia/Taipei)的結構化清單。
 * 功能未啟用或上游失敗 → 空清單(不丟例外,看板顯示「今天沒有行程」)。
 */
export async function getTodaySchedule(): Promise<TodaySchedule> {
  const today = taipeiYmd(new Date());
  if (!isCalendarEnabled()) return { date: today, events: [] };
  const events = await fetchEvents(rangeWindow("today"));
  if (!events) return { date: today, events: [] };
  return {
    date: today,
    events: events.map((ev) => ({
      title: ev.summary?.trim() || "(無標題)",
      location: ev.location?.trim() || null,
      allDay: Boolean(ev.start?.date && !ev.start.dateTime),
      start: ev.start?.dateTime ?? ev.start?.date ?? null,
      end: ev.end?.dateTime ?? ev.end?.date ?? null,
    })),
  };
}

/** 組出查行事曆的回覆訊息(呼叫前已確認是版主且功能啟用)。 */
export async function calendarReply(range: CalendarIntent): Promise<LineMessage[]> {
  const win = rangeWindow(range);
  const events = await fetchEvents(win);
  if (events === null) {
    return [textMessage("行事曆查詢暫時失敗,請稍後再試 🙏")];
  }
  if (events.length === 0) {
    return [textMessage(`📅 ${win.title}沒有行程 🎉`)];
  }
  const lines = events.map((ev) => formatEvent(ev, win.withDate));
  return [textMessage(`📅 ${win.title}的行程:\n${lines.join("\n")}`)];
}
