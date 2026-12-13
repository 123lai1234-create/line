import { pgTable, text, timestamp, boolean } from "drizzle-orm/pg-core";

// 機器人「認識的人」名單：LINE 不給未認證帳號完整追蹤者名單
// （followers/ids 回 403），所以改由 webhook 事件當下逐筆累積——
// 有加好友／傳訊息／按選單的人才會被記錄，已追蹤但從未互動的人不會出現。
export const lineUsersTable = pgTable("line_users", {
  userId: text("user_id").primaryKey(),
  displayName: text("display_name"),
  pictureUrl: text("picture_url"),
  statusMessage: text("status_message"),
  isFollowing: boolean("is_following").notNull().default(true),
  lastEvent: text("last_event"),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
});

export type LineUserRow = typeof lineUsersTable.$inferSelect;
