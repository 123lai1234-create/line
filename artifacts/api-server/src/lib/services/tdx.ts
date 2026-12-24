import { fetchWithTimeout } from "./flex";

// 注意:services 層不 import pino logger(測試用 esbuild 純打包會壞),
// 失敗紀錄走 console.warn 寫 JSON 一行,Render log 一樣看得到。
function logTdxWarn(fields: Record<string, unknown>, msg: string): void {
  console.warn(JSON.stringify({ level: "warn", ...fields, msg }));
}

// ════════════════════════════════════════════════════════════════════════
// 交通部 TDX 共用客戶端 — train.ts(台鐵)/ thsr.ts(高鐵)/ bus.ts(公車)共用
// ────────────────────────────────────────────────────────────────────────
// 接法:TDX 會員 API 金鑰(Client Id / Client Secret),用 OIDC
//   client_credentials 換 access token 再呼叫 v2 基礎 API。
//   金鑰是「一般會員」等級的免費額度,只能讀公開運輸資料。
//
// 需要的環境變數(缺任一 → 相關功能自動停用,不影響 bot 其他功能):
//   TDX_CLIENT_ID / TDX_CLIENT_SECRET
//   取得與設定方式見 OPERATIONS.md「查火車時刻表功能」。
// ════════════════════════════════════════════════════════════════════════

const TZ = "Asia/Taipei";
const AUTH_URL =
  "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";
const FETCH_TIMEOUT_MS = 10_000;

export function isTdxEnabled(): boolean {
  return Boolean(process.env.TDX_CLIENT_ID && process.env.TDX_CLIENT_SECRET);
}

// ── 台北時區的日期/時間工具 ────────────────────────────────────────
export function taipeiYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function taipeiHhmm(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function ymdLabel(ymd: string): string {
  const [, m, d] = ymd.split("-");
  const weekday = new Intl.DateTimeFormat("zh-TW", {
    timeZone: TZ,
    weekday: "short",
  }).format(new Date(`${ymd}T12:00:00+08:00`));
  return `${Number(m)}/${Number(d)}(${weekday})`;
}

// ── TDX 認證(OIDC client_credentials,token 快取到到期前) ─────────
let tokenCache: { token: string; expiresAt: number } | null = null;

export async function getAccessToken(): Promise<string | null> {
  const id = process.env.TDX_CLIENT_ID;
  const secret = process.env.TDX_CLIENT_SECRET;
  if (!id || !secret) return null;
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt > now + 60_000) return tokenCache.token;
  try {
    const res = await fetchWithTimeout(
      AUTH_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: id,
          client_secret: secret,
        }).toString(),
      },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) {
      // 認證失敗要留 status,不然上游全斷時 log 只看到功能回 null、無法歸因。
      logTdxWarn({ status: res?.status ?? null }, "TDX token request failed");
      return null;
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    tokenCache = {
      token: data.access_token,
      expiresAt: now + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  } catch (err) {
    logTdxWarn({ err: err instanceof Error ? err.message : String(err) }, "TDX token request error");
    return null;
  }
}

/** 帶 Bearer token 打 TDX v2 API(傳完整 URL);失敗一律回 null,不丟例外。
    失敗原因(沒 token / HTTP status / 例外)一律記 log:2026-12-24 診斷
    liveboard 反覆 502 時發現舊版全吞掉,分不出是 429 限流、認證失敗
    還是逾時。log 只記 URL 的 path(不含 query 與 token)。 */
export async function tdxGet<T>(url: string): Promise<T | null> {
  const token = await getAccessToken();
  if (!token) {
    logTdxWarn({ path: safePath(url) }, "TDX request skipped: no access token");
    return null;
  }
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Authorization: `Bearer ${token}` } },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) {
      logTdxWarn({ path: safePath(url), status: res?.status ?? null }, "TDX request failed");
      return null;
    }
    return (await res.json()) as T;
  } catch (err) {
    logTdxWarn({ path: safePath(url), err: err instanceof Error ? err.message : String(err) }, "TDX request error");
    return null;
  }
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "(bad url)";
  }
}
