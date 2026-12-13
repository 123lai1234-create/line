import { Router, type IRouter } from "express";
import { desc } from "drizzle-orm";
import { db, lineUsersTable } from "@workspace/db";
import { requireAuth } from "../lib/auth";
import { ensureLineUsersTable } from "../lib/services/user-registry";

const router: IRouter = Router();

// 好友名單：機器人由 webhook 事件累積記錄的人（非 LINE 官方完整追蹤名單，
// 未認證帳號拿不到那份）。最近互動的排前面。
router.get("/users", requireAuth, async (req, res) => {
  try {
    await ensureLineUsersTable();
    const rows = await db
      .select()
      .from(lineUsersTable)
      .orderBy(desc(lineUsersTable.lastSeenAt));
    res.json({
      users: rows.map((r) => ({
        userId: r.userId,
        displayName: r.displayName,
        pictureUrl: r.pictureUrl,
        statusMessage: r.statusMessage,
        isFollowing: r.isFollowing,
        lastEvent: r.lastEvent,
        firstSeenAt: r.firstSeenAt,
        lastSeenAt: r.lastSeenAt,
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to list line users");
    res.status(500).json({ error: "Failed to list users" });
  }
});

export default router;
