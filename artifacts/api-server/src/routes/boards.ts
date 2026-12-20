import { Router, type IRouter, type Request } from "express";
import cors from "cors";
import { timingSafeEqual } from "node:crypto";
import { getTodaySchedule } from "../lib/services/calendar";

// 網站 /boards/「今日行程」看板用。行程含標題/時間/地點,是隱私資料,
// 不能裸奔:env BOARDS_SECRET 有設定時,請求必須帶 X-Boards-Secret 且
// 值相符,否則 401。正式路徑是網站的 Pages Function 驗完站台登入後
// 帶密鑰轉打進來(見 ddd repo functions/api/boards/today.js),瀏覽器
// 不直打這支。env 未設定時維持開放,方便本機開發與測試。
// 資料來自版主共用給服務帳號的 Google 日曆(唯讀);行事曆功能未啟用
// 或上游失敗時 getTodaySchedule 回空清單,這支照樣 200 不崩。
// CORS 只開給本站與本機開發,不要用全開 origin(比照 /api/life)。
const boardsCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

function boardsAuthorized(req: Request): boolean {
  const secret = process.env.BOARDS_SECRET;
  if (!secret) return true;
  const given = req.header("X-Boards-Secret");
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const router: IRouter = Router();

// 前端是無自訂標頭的簡單 GET(不觸發 preflight);這行是保險,
// 萬一有 preflight 走到 router 層,也用同一份白名單回應。
router.options("/boards/today", boardsCors);

router.get("/boards/today", boardsCors, async (req, res) => {
  if (!boardsAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const data = await getTodaySchedule();
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(data);
});

export default router;
