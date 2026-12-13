import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

export const SESSION_COOKIE_NAME = "admin_session";
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET is not set");
  }
  return secret;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", getSessionSecret()).update(payload).digest("hex");
}

export function createSessionToken(): string {
  const expiresAt = Date.now() + SESSION_MAX_AGE_MS;
  const payload = `admin.${expiresAt}`;
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

export function isValidSessionToken(token: string | undefined): boolean {
  if (!token) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [role, expiresAtStr, signature] = parts;
  if (role !== "admin") return false;

  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;

  const expectedSignature = sign(`${role}.${expiresAtStr}`);
  const expectedBuf = Buffer.from(expectedSignature);
  const actualBuf = Buffer.from(signature);

  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

// 網站後台（donttalk.pages.dev/admin）免密碼直達用的一次性 SSO token。
// 格式與 session token 同款：`sso.<expiresAtMs>.<hex HMAC-SHA256>`，
// 但簽章密鑰是獨立的 SSO_SECRET（只存在網站 Pages 與本服務的環境變數裡），
// 效期由發行端設 60 秒；這裡再加一道上限：exp 距今超過 2 分鐘一律拒絕，
// 避免被拿去當長期通行證重放。
export function isValidSsoToken(token: string | undefined): boolean {
  const secret = process.env.SSO_SECRET;
  if (!secret || !token) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [kind, expiresAtStr, signature] = parts;
  if (kind !== "sso") return false;

  const expiresAt = Number(expiresAtStr);
  const now = Date.now();
  if (!Number.isFinite(expiresAt) || now > expiresAt) return false;
  if (expiresAt - now > 2 * 60 * 1000) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`sso.${expiresAtStr}`)
    .digest("hex");
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signature);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!isValidSessionToken(token)) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  next();
}
