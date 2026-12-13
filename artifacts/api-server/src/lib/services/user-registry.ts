import { sql } from "drizzle-orm";
import type { Logger } from "pino";
import { db, lineUsersTable } from "@workspace/db";
import { getUserProfile } from "../line";

// 好友名單累積：LINE 不給未認證帳號完整追蹤者名單（followers/ids 回 403），
// 改在 webhook 事件當下逐筆記錄有互動的人（加好友／傳訊息／按選單），
// 顯示名稱用 profile API 現查。全部 best-effort：失敗只記 log，
// 絕不影響機器人回覆主流程。

let ensurePromise: Promise<void> | null = null;

export function ensureLineUsersTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS line_users (
          user_id text PRIMARY KEY,
          display_name text,
          picture_url text,
          status_message text,
          is_following boolean NOT NULL DEFAULT true,
          last_event text,
          first_seen_at timestamptz NOT NULL DEFAULT now(),
          last_seen_at timestamptz NOT NULL DEFAULT now()
        )`,
      )
      .then(() => undefined)
      .catch((err: unknown) => {
        // 建表失敗不要永久快取，下次事件再試。
        ensurePromise = null;
        throw err;
      });
  }
  return ensurePromise;
}

// 同一個人的檔案不要每則訊息都重查：6 小時內查過就跳過（加好友事件例外，必查）。
const PROFILE_TTL_MS = 6 * 60 * 60 * 1000;
const lastProfileFetch = new Map<string, number>();

export async function recordLineUser(
  userId: string,
  eventType: string,
  log: Logger,
): Promise<void> {
  try {
    await ensureLineUsersTable();

    const nowMs = Date.now();
    const lastFetch = lastProfileFetch.get(userId) ?? 0;
    const shouldFetch =
      eventType === "follow" || nowMs - lastFetch > PROFILE_TTL_MS;
    const profile = shouldFetch ? await getUserProfile(userId) : null;
    if (profile) lastProfileFetch.set(userId, nowMs);

    const now = new Date();
    await db
      .insert(lineUsersTable)
      .values({
        userId,
        displayName: profile?.displayName ?? null,
        pictureUrl: profile?.pictureUrl ?? null,
        statusMessage: profile?.statusMessage ?? null,
        isFollowing: eventType !== "unfollow",
        lastEvent: eventType,
        firstSeenAt: now,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: lineUsersTable.userId,
        set: {
          lastSeenAt: now,
          lastEvent: eventType,
          ...(profile
            ? {
                displayName: profile.displayName,
                pictureUrl: profile.pictureUrl ?? null,
                statusMessage: profile.statusMessage ?? null,
              }
            : {}),
          ...(eventType === "follow" ? { isFollowing: true } : {}),
          ...(eventType === "unfollow" ? { isFollowing: false } : {}),
        },
      });
    log.info({ userId, eventType, named: Boolean(profile) }, "line user recorded");
  } catch (err) {
    log.warn({ err, userId, eventType }, "recordLineUser failed (best-effort, ignored)");
  }
}
