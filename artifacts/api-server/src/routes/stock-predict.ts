import { Router, type IRouter, type Request } from "express";
import cors from "cors";
import { timingSafeEqual } from "node:crypto";
import {
  FLAT_THRESHOLD_PCT,
  getLiveStats,
  listPredictions,
  runBacktestOnce,
  runPredictions,
  runReconcile,
  taipeiNow,
  type PredictionRow,
} from "../lib/services/stock-predict";

// 台股盯盤預測覆盤 API:
//   GET  /api/stock-predictions       網站 /markets 頁「盯盤預測覆盤」區讀取(公開資訊)
//   POST /api/stock-predictions/run   手動補跑(predict/reconcile/backtest),驗密鑰
// 寫入驗證比照 mt5.ts:header `x-seed-key` 須等於 env MT5_SEED_SECRET,
// env 未設定 → 503、密鑰不符 → 401。密鑰值不進 repo。
// 讀取端 CORS 比照 mt5.ts:只開給本站與本機開發。

const readCors = cors({
  origin: [/^https:\/\/donttalk\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/],
});

function seedAuthorized(req: Request): boolean {
  const secret = process.env.MT5_SEED_SECRET?.trim();
  if (!secret) return false;
  const given = req.header("x-seed-key");
  if (!given) return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function publicRow(r: PredictionRow) {
  return {
    code: r.code,
    name: r.name,
    direction: r.direction,
    reason: r.reason,
    baseClose: r.baseClose,
    status: r.status,
    actualClose: r.actualClose,
    actualPct: r.actualPct,
    actualDirection: r.actualDirection,
    hit: r.hit,
  };
}

const router: IRouter = Router();

router.get("/stock-predictions", readCors, async (_req, res) => {
  try {
    const today = taipeiNow().date;
    const stats = await getLiveStats();
    const todayRows = await listPredictions("live", today);
    const lastRows = stats.lastDate ? await listPredictions("live", stats.lastDate) : [];
    const lastReconciled = lastRows.filter((r) => r.status === "reconciled");
    const lastHits = lastReconciled.filter((r) => r.hit).length;
    res.json({
      thresholdPct: FLAT_THRESHOLD_PCT,
      today: {
        date: today,
        generatedAt: todayRows.length > 0 ? Math.max(...todayRows.map((r) => r.createdAt)) : null,
        items: todayRows.map(publicRow),
      },
      lastDay: stats.lastDate
        ? {
            date: stats.lastDate,
            total: lastReconciled.length,
            hits: lastHits,
            hitRate: lastReconciled.length > 0 ? lastHits / lastReconciled.length : null,
            items: lastRows.map(publicRow),
          }
        : null,
      stats: {
        overall: stats.overall,
        last20: stats.last20,
      },
      updatedAt: Date.now(),
    });
  } catch (err) {
    res.status(500).json({ error: "stock_predictions_read_failed", detail: String(err) });
  }
});

router.post("/stock-predictions/run", async (req, res) => {
  if (!process.env.MT5_SEED_SECRET) {
    res.status(503).json({ error: "seed_secret_not_configured" });
    return;
  }
  if (!seedAuthorized(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const job = (req.body as { job?: unknown } | undefined)?.job;
  try {
    if (job === "predict") {
      const date = typeof req.body?.date === "string" ? req.body.date : taipeiNow().date;
      res.json(await runPredictions(date, "live"));
    } else if (job === "reconcile") {
      const date = typeof req.body?.date === "string" ? req.body.date : taipeiNow().date;
      res.json(await runReconcile(date, "live"));
    } else if (job === "backtest") {
      res.json((await runBacktestOnce()) ?? { error: "no_completed_session" });
    } else {
      res.status(400).json({ error: "job_must_be_predict_reconcile_or_backtest" });
    }
  } catch (err) {
    res.status(500).json({ error: "stock_predictions_run_failed", detail: String(err) });
  }
});

export default router;
