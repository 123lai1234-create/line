import { fetchWithTimeout } from "./flex";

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

/** 帶 Bearer token 打 TDX v2 API(傳完整 URL);失敗一律回 null,不丟例外。 */
export async function tdxGet<T>(url: string): Promise<T | null> {
  const token = await getAccessToken();
  if (!token) return null;
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { Authorization: `Bearer ${token}` } },
      FETCH_TIMEOUT_MS,
    );
    if (!res || !res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
