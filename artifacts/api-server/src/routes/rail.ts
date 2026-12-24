import { Router, type IRouter, type Request } from "express";
import cors from "cors";
import { timingSafeEqual } from "node:crypto";
import { getTraLiveboard } from "../lib/services/train";
import { getMetroRawAll } from "../lib/services/metro-bridge";

// 網站鐵道地圖借機器人這組 TDX app 拿台鐵即時誤點(網站那組 app 對
// TrainLiveBoard 被 TDX 限流)。把關方式比照 /boards:env BOARDS_SECRET
// 有設定時,請求必須帶 X-Boards-Secret 且值相符,否則 401;正式路徑是
// 網站的 Pages Function 帶密鑰轉打進來,瀏覽器不直打這支。
const railCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

function railAuthorized(req: Request): boolean {
  const secret = process.env.BOARDS_SECRET;
  if (!secret) return true;
  const given = req.header("X-Boards-Secret");
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const router: IRouter = Router();

router.options("/rail/liveboard", railCors);
router.options("/rail/metro-raw", railCors);

// 捷運原始列橋接:網站那組 TDX app 的捷運資料集被限流時,改跟機器人要
// 八家營運者的 Station/StationOfLine/Line/LiveBoard/FirstLastTimetable
// 原始列,網站端自己組裝。
router.get("/rail/metro-raw", railCors, async (req, res) => {
  if (!railAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const data = await getMetroRawAll();
    res.setHeader("Cache-Control", "public, max-age=30");
    res.json({ ok: true, ...data });
  } catch {
    res.status(502).json({ ok: false, error: "upstream" });
  }
});

router.get("/rail/liveboard", railCors, async (req, res) => {
  if (!railAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const data = await getTraLiveboard();
    res.setHeader("Cache-Control", "public, max-age=30");
    res.json({ ok: true, ...data });
  } catch {
    res.status(502).json({ ok: false, error: "upstream" });
  }
});

export default router;
