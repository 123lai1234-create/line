import { Router, type IRouter } from "express";
import { requireAuth } from "../lib/auth";
import {
  createEvent,
  createScript,
  deleteEvent,
  deleteScript,
  listEvents,
  listScripts,
  setEventStatus,
  validateCreateEvent,
  validateCreateScript,
} from "../lib/services/party";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 — 主揪管理 API（掛在 /api 下，全部走既有 admin session）
//   GET    /party-admin/events             列出所有團（含名單）
//   POST   /party-admin/events             開新團
//   POST   /party-admin/events/:id/status  截止 / 重開一團 {status}
//   DELETE /party-admin/events/:id         v2：刪除一團（含公開開的團）
//   GET    /party-admin/scripts            v4：劇本目錄列表
//   POST   /party-admin/scripts            v4：新增一本劇本到目錄
//   DELETE /party-admin/scripts/:id        v4：從目錄刪除一本劇本
// 認證沿用 lib/auth 的 requireAuth（/line-admin 同一套密碼 session），
// 不另外發明驗證方式。管理頁殼在 routes/party.ts 的 GET /party-admin。
// ════════════════════════════════════════════════════════════════════════

const router: IRouter = Router();

router.get("/party-admin/scripts", requireAuth, async (_req, res) => {
  const scripts = await listScripts();
  res.json({ scripts });
});

router.post("/party-admin/scripts", requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateCreateScript(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const script = await createScript(parsed.value);
  res.status(201).json({ script });
});

router.delete("/party-admin/scripts/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteScript(id);
  if (!ok) {
    res.status(404).json({ error: "script not found" });
    return;
  }
  res.json({ ok: true });
});

router.get("/party-admin/events", requireAuth, async (_req, res) => {
  const events = await listEvents();
  res.json({ events });
});

router.post("/party-admin/events", requireAuth, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = validateCreateEvent(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const event = await createEvent(parsed.value);
  res.status(201).json({ event });
});

router.post("/party-admin/events/:id/status", requireAuth, async (req, res) => {
  const status = (req.body as Record<string, unknown> | undefined)?.status;
  if (status !== "open" && status !== "closed") {
    res.status(400).json({ error: "status 必須是 open 或 closed" });
    return;
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const event = await setEventStatus(id, status);
  if (!event) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({ event });
});

router.delete("/party-admin/events/:id", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const ok = await deleteEvent(id);
  if (!ok) {
    res.status(404).json({ error: "event not found" });
    return;
  }
  res.json({ ok: true });
});

export default router;
