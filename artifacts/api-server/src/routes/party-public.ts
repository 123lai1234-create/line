import { Router, type IRouter, urlencoded } from "express";
import { requireAuth } from "../lib/auth";
import { createEvent, getEventById, validateCreateEvent } from "../lib/services/party";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 — 開團 API（掛在 /api 下，僅站主本人）
//   POST /api/party/events   開團（需既有 admin session）
//
// v3 起開團改為站主專用：站主在 /party-admin 管理頁開團（該頁送的是
// /api/party-admin/events），這支端點保留給程式化/表單提交用，認證
// 沿用 lib/auth 的 requireAuth（跟 /api/party-admin/* 同一套 session），
// 未登入一律 401。v2 的公開節流已隨公開開團一起移除。
//
// 進來的格式兩種都吃：
//   - JSON（fetch 呼叫）：startsAt 是 epoch ms 數字。
//   - urlencoded form：startsAt 是 datetime-local 字串（無時區 →
//     一律視為 Asia/Taipei +08:00），成功後 302 導向該團 /g/:code 頁；
//     JSON 則回 201 + event。
// ════════════════════════════════════════════════════════════════════════

const router: IRouter = Router();
router.use(urlencoded({ extended: false }));

/** 把 form 傳來的 datetime-local 字串轉 epoch ms（無時區視為 +08:00）。 */
function normalizeStartsAt(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    return Date.parse(`${s}+08:00`);
  }
  const n = Number(s);
  return Number.isFinite(n) && s !== "" ? n : v;
}

router.post("/party/events", requireAuth, async (req, res) => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const body: Record<string, unknown> = { ...raw, startsAt: normalizeStartsAt(raw.startsAt) };
  const parsed = validateCreateEvent(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const event = await createEvent(parsed.value);

  // 原生 form 提交（瀏覽器）→ 直接導向該團頁面讓主揪複製連結分享。
  if (req.is("application/x-www-form-urlencoded")) {
    res.redirect(302, `/g/${event.code}`);
    return;
  }
  // 回帶 joins 視圖（含 spotsLeft/headcount），欄位跟 /g 頁、列表一致。
  const full = await getEventById(event.id);
  res.status(201).json({ event: full ?? event });
});

export default router;
