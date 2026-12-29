import { Router, type IRouter, urlencoded } from "express";
import { createEvent, getEventById, validateCreateEvent } from "../lib/services/party";

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 v2 — 公開開團 API（掛在 /api 下，不需登入）
//   POST /api/party/events   任何人開團（仿 que1go 的公開開團）
//
// 防濫用（最小實作，repo 沒有現成的 rate-limit 中介層可沿用）：
// in-memory 滑動視窗節流，10 分鐘內
//   - 同 IP＋主揪名：最多 3 團
//   - 同主揪名（不限 IP）：最多 5 團
// 超過回 429。成功建立才計入次數；驗證失敗不計（但欄位驗證本身會擋
// 爛資料）。行程記錄只存 epoch ms 陣列、上限自動修剪，程序重啟歸零
// ——揪團量級可接受，要更嚴（跨實例/持久化）再升級。
//
// 進來的格式兩種都吃：
//   - JSON（fetch 呼叫）：startsAt 是 epoch ms 數字。
//   - 原生 form（/party/new 免 JS 提交，urlencoded）：startsAt 是
//     datetime-local 字串（無時區 → 一律視為 Asia/Taipei +08:00），
//     成功後 302 導向該團 /g/:code 頁；JSON 則回 201 + event。
// ════════════════════════════════════════════════════════════════════════

const router: IRouter = Router();
router.use(urlencoded({ extended: false }));

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP_NAME = 3;
const MAX_PER_NAME = 5;

const hitLog = new Map<string, number[]>();

function recentHits(key: string, now: number): number[] {
  const arr = (hitLog.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  hitLog.set(key, arr);
  return arr;
}

function clientIp(req: { headers: Record<string, unknown>; ip?: string }): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : typeof fwd === "string" ? fwd : "")
    .split(",")[0]
    ?.trim();
  return first || req.ip || "unknown";
}

/** 測試用：清掉節流紀錄。 */
export function __resetPartyThrottle(): void {
  hitLog.clear();
}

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

router.post("/party/events", async (req, res) => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const body: Record<string, unknown> = { ...raw, startsAt: normalizeStartsAt(raw.startsAt) };
  const parsed = validateCreateEvent(body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const now = Date.now();
  const ip = clientIp(req as { headers: Record<string, unknown>; ip?: string });
  const nameKey = `name:${parsed.value.hostName}`;
  const ipNameKey = `ipname:${ip}|${parsed.value.hostName}`;
  if (
    recentHits(nameKey, now).length >= MAX_PER_NAME ||
    recentHits(ipNameKey, now).length >= MAX_PER_IP_NAME
  ) {
    res.status(429).json({ error: "開團太頻繁了，請等幾分鐘再試一次" });
    return;
  }

  const event = await createEvent(parsed.value);
  recentHits(nameKey, now).push(now);
  recentHits(ipNameKey, now).push(now);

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
