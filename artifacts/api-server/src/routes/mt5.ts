import { Router, type IRouter, type Request } from "express";
import cors from "cors";
import { timingSafeEqual } from "node:crypto";
import { MT5_KEYS, getMt5Quotes, saveMt5Quotes, type Mt5QuoteInput } from "../lib/services/mt5-quotes";

// MT5 國際行情中繼:
//   POST /api/mt5-seed   筆電橋接每 15 秒送最新 bid/ask(寫入驗密鑰)
//   GET  /api/mt5-quotes 網站 /markets 頁讀最新報價 + 當日變化 + 走勢
//
// 寫入驗證:header `x-seed-key` 須等於 env MT5_SEED_SECRET
// (timingSafeEqual 比照 garbage-seed.ts)。env 未設定 → 503、不開放
// 裸寫;密鑰不符 → 401。密鑰值不進 repo,部署時在 Render 設定。
// 讀取端是公開行情(網站頁面本身有全站登入 gate),CORS 比照 town.ts
// 只開給本站與本機開發。
const MAX_ITEMS = 50;

function seedAuthorized(req: Request): boolean {
  const secret = process.env.MT5_SEED_SECRET?.trim();
  if (!secret) return false;
  const given = req.header("x-seed-key");
  if (!given) return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isPrice(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function validItems(items: unknown): items is Mt5QuoteInput[] {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) return false;
  const now = Date.now();
  return items.every((it) => {
    if (typeof it !== "object" || it === null) return false;
    const r = it as Record<string, unknown>;
    return (
      typeof r.key === "string" &&
      (MT5_KEYS as readonly string[]).includes(r.key) &&
      typeof r.symbol === "string" &&
      r.symbol.length > 0 &&
      r.symbol.length <= 40 &&
      isPrice(r.bid) &&
      isPrice(r.ask) &&
      (r.ask as number) >= (r.bid as number) &&
      typeof r.time === "number" &&
      Number.isFinite(r.time) &&
      r.time > 1_000_000_000_000 &&
      r.time < now + 10 * 60_000
    );
  });
}

const quotesCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

const router: IRouter = Router();

router.post("/mt5-seed", async (req, res) => {
  if (!process.env.MT5_SEED_SECRET) {
    res.status(503).json({ error: "seed secret not configured" });
    return;
  }
  if (!seedAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const quotes = (req.body as { quotes?: unknown } | undefined)?.quotes;
  if (!validItems(quotes)) {
    res.status(400).json({ error: "invalid quotes" });
    return;
  }
  await saveMt5Quotes(quotes);
  res.json({ ok: true, count: quotes.length });
});

router.options("/mt5-quotes", quotesCors);
router.get("/mt5-quotes", quotesCors, async (_req, res) => {
  const data = await getMt5Quotes();
  res.setHeader("Cache-Control", "public, max-age=15");
  res.json(data);
});

export default router;
