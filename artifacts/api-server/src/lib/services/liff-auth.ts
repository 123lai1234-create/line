// ════════════════════════════════════════════════════════════════════════
// LIFF ID token 伺服器端驗證（v22）
// ────────────────────────────────────────────────────────────────────────
// /g 申請改強制 LINE 登入：前端 LIFF 拿 liff.getIDToken() 送來，後端
// 向 LINE 官方 verify 端點驗章，驗過才認身分（userId／顯示名／頭像
// 一律以 token 內容為準，不信前端自報）。驗證規格照 LINE 官方文件：
//   POST https://api.line.me/oauth2/v2.1/verify
//   body: id_token=<token>&client_id=<LINE Login channel ID>
//   200 回 { iss, sub, aud, exp, iat, name, picture, ... }；
//   aud 必須等於本站 channel ID、exp 必須未過期才算通過。
// channel ID 由 PARTY_LIFF_ID 前段推導（LIFF ID 格式 <channelId>-<亂數>）。
//
// 測試接縫：verify 端點網址可用 env LINE_IDTOKEN_VERIFY_URL 覆寫
// （測試指向本機假端點，不打真 LINE）；正式環境不設即走官方端點。
//
// log 規矩：services 層不 import pino，用 console.warn 打一行 JSON；
// token 本體絕不寫進 log。
// ════════════════════════════════════════════════════════════════════════

export interface LiffIdentity {
  lineUserId: string;
  displayName: string;
  pictureUrl: string;
}

function liffLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "liff-auth", ...fields }));
}

/** PARTY_LIFF_ID（<channelId>-<亂數>）→ LINE Login channel ID；格式不對回 ""。 */
export function liffChannelId(): string {
  const liffId = (process.env.PARTY_LIFF_ID ?? "").trim();
  const head = liffId.split("-")[0] ?? "";
  return /^\d{5,}$/.test(head) ? head : "";
}

const VERIFY_URL_DEFAULT = "https://api.line.me/oauth2/v2.1/verify";

/**
 * 驗證 LIFF ID token。通過回身分（sub/name/picture），任何失敗
 * （格式、網路、aud 不符、過期、缺 sub）一律回 null，不丟例外。
 */
export async function verifyLiffIdToken(idToken: string): Promise<LiffIdentity | null> {
  const token = typeof idToken === "string" ? idToken.trim() : "";
  if (!token || token.length > 4096) return null;
  const channelId = liffChannelId();
  if (!channelId) {
    liffLog({ msg: "verify skipped: PARTY_LIFF_ID missing or malformed" });
    return null;
  }
  const url = (process.env.LINE_IDTOKEN_VERIFY_URL ?? "").trim() || VERIFY_URL_DEFAULT;
  let data: Record<string, unknown>;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: token, client_id: channelId }).toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      liffLog({ msg: "verify rejected by LINE", status: res.status });
      return null;
    }
    data = (await res.json()) as Record<string, unknown>;
  } catch (err) {
    liffLog({ msg: "verify request failed", err: String(err) });
    return null;
  }
  const sub = typeof data.sub === "string" ? data.sub : "";
  const aud = typeof data.aud === "string" ? data.aud : "";
  const exp = typeof data.exp === "number" ? data.exp : 0;
  if (!sub || aud !== channelId) {
    liffLog({ msg: "verify payload mismatch", hasSub: Boolean(sub), audOk: aud === channelId });
    return null;
  }
  if (exp > 0 && exp * 1000 <= Date.now()) {
    liffLog({ msg: "verify token expired" });
    return null;
  }
  return {
    lineUserId: sub,
    displayName: typeof data.name === "string" && data.name ? data.name : "LINE 好友",
    pictureUrl: typeof data.picture === "string" ? data.picture : "",
  };
}
