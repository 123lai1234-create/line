import { Router, type IRouter, type Request } from "express";
import { timingSafeEqual } from "node:crypto";
import {
  getSeedData,
  saveSeedLive,
  saveSeedPoints,
  type SeedPoint,
  type SeedTruck,
} from "../lib/services/garbage-seed";

// 垃圾車種子資料中繼(2026-12-24 使用者核准):
// 台南/台中/高雄/宜蘭的政府 API 擋 Cloudflare 國外 IP,網站抓不到,
// 改由使用者桌機(台灣 IP)抓取正規化後寫進這裡,網站 /api/garbage
// 再打 GET /api/garbage-seed.json 公開讀取(種子資料是政府公開資料
// 的轉載,讀取公開;寫入必須驗密鑰)。
//
// 寫入驗證:header `x-seed-key` 須等於 env GARBAGE_SEED_SECRET
// (timingSafeEqual 比照 boards.ts)。env 未設定時寫入一律 503、
// 不開放裸寫;密鑰不符 401。密鑰經 GitHub Actions
// (sync-render-env.yml)同步進 Render,值不進 repo。
const MAX_POINTS = 60000;
const MAX_TRUCKS = 5000;

function seedAuthorized(req: Request): boolean {
  const secret = process.env.GARBAGE_SEED_SECRET?.trim();
  if (!secret) return false;
  const given = req.header("x-seed-key");
  if (!given) return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isCoord(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

// 基本驗證:必須是物件、la/lo 為合法經緯度數字;其餘欄位照原樣保留
// (格式由桌機同步程式與網站消費端約定,中繼不擅自刪欄位)。
function validItems(items: unknown, max: number): items is Array<Record<string, unknown>> {
  if (!Array.isArray(items) || items.length > max) return false;
  return items.every(
    (it) =>
      typeof it === "object" &&
      it !== null &&
      isCoord((it as Record<string, unknown>).la, -90, 90) &&
      isCoord((it as Record<string, unknown>).lo, -180, 180),
  );
}

const router: IRouter = Router();

router.post("/garbage-seed/points", async (req, res) => {
  if (!process.env.GARBAGE_SEED_SECRET) {
    res.status(503).json({ error: "seed secret not configured" });
    return;
  }
  if (!seedAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const points = (req.body as { points?: unknown } | undefined)?.points;
  if (!validItems(points, MAX_POINTS)) {
    res.status(400).json({ error: "invalid points" });
    return;
  }
  await saveSeedPoints(points as SeedPoint[]);
  res.json({ ok: true, count: points.length });
});

router.post("/garbage-seed/live", async (req, res) => {
  if (!process.env.GARBAGE_SEED_SECRET) {
    res.status(503).json({ error: "seed secret not configured" });
    return;
  }
  if (!seedAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const trucks = (req.body as { trucks?: unknown } | undefined)?.trucks;
  if (!validItems(trucks, MAX_TRUCKS)) {
    res.status(400).json({ error: "invalid trucks" });
    return;
  }
  await saveSeedLive(trucks as SeedTruck[]);
  res.json({ ok: true, count: trucks.length });
});

// 公開讀取:網站後端(Pages Function)打這支,瀏覽器不直打。
// pointsAt/liveAt 為 epoch ms,無資料時為 null、陣列為 []。
router.get("/garbage-seed.json", async (_req, res) => {
  const data = await getSeedData();
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json(data);
});

export default router;
