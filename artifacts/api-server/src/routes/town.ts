import { Router, type IRouter } from "express";
import cors from "cors";
import { isTownEnabled, fetchTownState, fetchTownReplay, postTownAnnounce, postTownResident } from "../lib/services/town";

// 網站 little-town 頁「AI 居民」模式跨域使用:
//   GET  /api/town/state    讀小鎮目前狀態(經後端代理,密鑰不外露)
//   GET  /api/town/replay   讀今日回放逐 tick 格(頁面回放模式用)
//   POST /api/town/announce 貼公告到廣場公告板(居民下一個 tick 反應)
//   POST /api/town/resident 新增自訂居民(捏臉/性格滑桿/初始關係,桌機引擎驗證)
// CORS 只開給本站與本機開發,不要用全開 origin(比照 /api/life)。
// POST 帶 Content-Type: application/json 會觸發 preflight,
// cors middleware 掛在 route 上會自動回應 OPTIONS。
const townCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

const router: IRouter = Router();

router.options("/town/state", townCors);
router.options("/town/replay", townCors);
router.options("/town/announce", townCors);
router.options("/town/resident", townCors);

router.get("/town/state", townCors, async (_req, res) => {
  if (!isTownEnabled()) {
    // 功能未啟用不是錯誤:回 enabled:false,前端顯示「尚未啟用」。
    res.json({ enabled: false, state: null });
    return;
  }
  const state = await fetchTownState();
  // 狀態每 tick(4 分鐘)才變,但前端 60 秒輪詢;短快取擋一下重複打桌機。
  res.setHeader("Cache-Control", "public, max-age=30");
  res.json({ enabled: true, state });
});

router.get("/town/replay", townCors, async (_req, res) => {
  if (!isTownEnabled()) {
    res.json({ enabled: false, replay: null });
    return;
  }
  const replay = await fetchTownReplay();
  // 回放一 tick 才多一格;短快取與 state 一致,擋重複打桌機。
  res.setHeader("Cache-Control", "public, max-age=30");
  res.json({ enabled: true, replay });
});

router.post("/town/announce", townCors, async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  const result = await postTownAnnounce(text);
  if (result.ok) {
    res.json({ ok: true });
    return;
  }
  if (result.reason === "disabled") {
    res.status(503).json({ ok: false, error: "disabled", message: "AI 居民功能尚未啟用" });
    return;
  }
  if (result.reason === "empty") {
    res.status(400).json({ ok: false, error: "empty", message: "公告內容是空的，先打幾個字吧" });
    return;
  }
  res.status(502).json({ ok: false, error: "upstream", message: "小鎮服務暫時連不上，請稍後再試" });
});

router.post("/town/resident", townCors, async (req, res) => {
  const result = await postTownResident(req.body);
  if (result.ok) {
    res.json({ ok: true, resident_id: result.residentId });
    return;
  }
  if (result.reason === "disabled") {
    res.status(503).json({ ok: false, error: "disabled", message: "AI 居民功能尚未啟用" });
    return;
  }
  if (result.reason === "invalid") {
    res.status(400).json({ ok: false, error: "invalid", message: result.message || "居民資料不合規定" });
    return;
  }
  res.status(502).json({ ok: false, error: "upstream", message: "小鎮服務暫時連不上，請稍後再試" });
});

export default router;
