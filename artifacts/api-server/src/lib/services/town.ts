import { fetchWithTimeout } from "./flex";

// ════════════════════════════════════════════════════════════════════════
// AI 小鎮代理 — 網站 little-town 頁「AI 居民」模式的後端中繼。
// 小鎮引擎跑在使用者桌機(C:\Tools\ai-town),經 Tailscale Funnel 對外,
// 端點需要共用密鑰(header X-Town-Secret)。密鑰只留在這裡(Render env),
// 前端永遠拿不到:網站打的是本服務的 /api/town/*,由這裡轉打桌機。
//
// 需要的環境變數(缺任一 → 功能自動停用,不影響 bot 其他功能):
//   TOWN_API_URL  桌機小鎮 API 基底網址(含 /town 路徑,
//                 例:https://<桌機>.<tailnet>.ts.net/town)
//   TOWN_SECRET   與桌機服務約定的共用密鑰
// 設定方式見 OPERATIONS.md「AI 小鎮功能」。
//
// 上游契約(桌機 service.py):
//   GET  {TOWN_API_URL}/state     → 小鎮狀態 JSON(web/state.json 形狀)
//   GET  {TOWN_API_URL}/replay    → 今日回放 {day, tick, time, frames[]}
//                                 (逐 tick 格:位置/對話/事件/公告;第九階段)
//   POST {TOWN_API_URL}/announce  body {"text": "..."}(上限 200 字)
//                                 → { ok: true, queued: true, tick_now }
//   POST {TOWN_API_URL}/resident  body 玩家自訂居民規格 {name, job,
//                                 traits{extraversion/friendliness/ambition/
//                                 thrift}, tags, money, relations[...]}
//                                 → { ok: true, resident_id } 或 400 {error: 訊息}
//                                 (驗證與夾限都在桌機引擎,這裡只轉交不重判)
// 失敗一律不丟例外:state 抓不到回 null(前端顯示「暫時無法取得」),
// announce/resident 用 reason 區分停用/不合法/上游失敗,route 再翻成對應訊息。
// ════════════════════════════════════════════════════════════════════════

const TOWN_TIMEOUT_MS = 15_000;
/** 與桌機端一致的公告字數上限(桌機也會自己截斷,這裡先擋)。 */
export const TOWN_ANNOUNCE_MAX = 200;

export function isTownEnabled(): boolean {
  return Boolean(process.env.TOWN_API_URL && process.env.TOWN_SECRET);
}

function townTarget(): { base: string; secret: string } | null {
  const url = process.env.TOWN_API_URL;
  const secret = process.env.TOWN_SECRET;
  if (!url || !secret) return null;
  return { base: url.replace(/\/+$/, ""), secret };
}

/** 抓小鎮目前狀態;未設定/上游失敗/回應壞掉一律回 null,不丟例外。 */
export async function fetchTownState(): Promise<unknown | null> {
  const target = townTarget();
  if (!target) return null;
  try {
    const res = await fetchWithTimeout(
      `${target.base}/state`,
      { headers: { "X-Town-Secret": target.secret } },
      TOWN_TIMEOUT_MS,
    );
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/** 抓今日回放(逐 tick 格);未設定/上游失敗/回應壞掉一律回 null,不丟例外。 */
export async function fetchTownReplay(): Promise<unknown | null> {
  const target = townTarget();
  if (!target) return null;
  try {
    const res = await fetchWithTimeout(
      `${target.base}/replay`,
      { headers: { "X-Town-Secret": target.secret } },
      TOWN_TIMEOUT_MS,
    );
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

export type TownAnnounceResult =
  | { ok: true }
  | { ok: false; reason: "disabled" | "empty" | "failed" };

/** 把公告轉交桌機小鎮(居民下一個 tick 會看到並反應)。 */
export async function postTownAnnounce(rawText: string): Promise<TownAnnounceResult> {
  const target = townTarget();
  if (!target) return { ok: false, reason: "disabled" };
  const text = rawText.trim().slice(0, TOWN_ANNOUNCE_MAX);
  if (!text) return { ok: false, reason: "empty" };
  try {
    const res = await fetchWithTimeout(
      `${target.base}/announce`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Town-Secret": target.secret },
        body: JSON.stringify({ text }),
      },
      TOWN_TIMEOUT_MS,
    );
    if (!res.ok) return { ok: false, reason: "failed" };
    const data = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    if (!data || data.ok !== true) return { ok: false, reason: "failed" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export type TownResidentResult =
  | { ok: true; residentId: string }
  | { ok: false; reason: "disabled" | "invalid" | "failed"; message?: string };

/**
 * 把「新增居民」規格轉交桌機小鎮。驗證(名字/滑桿/關係/上限)由桌機引擎負責,
 * 400 的白話訊息原樣帶回給前端顯示;這裡只擋明顯壞掉的 body 形狀。
 */
export async function postTownResident(spec: unknown): Promise<TownResidentResult> {
  const target = townTarget();
  if (!target) return { ok: false, reason: "disabled" };
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    return { ok: false, reason: "invalid", message: "居民資料格式不正確" };
  }
  try {
    const res = await fetchWithTimeout(
      `${target.base}/resident`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Town-Secret": target.secret },
        body: JSON.stringify(spec),
      },
      TOWN_TIMEOUT_MS,
    );
    const data = (await res.json().catch(() => null)) as
      | { ok?: unknown; resident_id?: unknown; error?: unknown }
      | null;
    if (res.ok && data && data.ok === true) {
      return { ok: true, residentId: String(data.resident_id ?? "") };
    }
    if (res.status === 400) {
      return {
        ok: false,
        reason: "invalid",
        message: typeof data?.error === "string" ? data.error : "居民資料不合規定",
      };
    }
    return { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
