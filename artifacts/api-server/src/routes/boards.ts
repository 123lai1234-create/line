import { Router, type IRouter } from "express";
import cors from "cors";
import { getTodaySchedule } from "../lib/services/calendar";

// 公開唯讀:網站 /boards/「今日行程」看板跨域讀取。
// 資料來自版主共用給服務帳號的 Google 日曆(唯讀);行事曆功能未啟用
// 或上游失敗時 getTodaySchedule 回空清單,這支照樣 200 不崩。
// CORS 只開給本站與本機開發,不要用全開 origin(比照 /api/life)。
const boardsCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

const router: IRouter = Router();

// 前端是無自訂標頭的簡單 GET(不觸發 preflight);這行是保險,
// 萬一有 preflight 走到 router 層,也用同一份白名單回應。
router.options("/boards/today", boardsCors);

router.get("/boards/today", boardsCors, async (_req, res) => {
  const data = await getTodaySchedule();
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(data);
});

export default router;
