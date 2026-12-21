import { textMessage, fetchWithTimeout, type LineMessage } from "./flex";
import { getUserLocation } from "./user-locations";

// ════════════════════════════════════════════════════════════════════════
// 垃圾車查詢（2026-12-21）— 用存過的位置查最近的垃圾清運點與下一班時間。
// 資料不自己抓：打網站後端 /api/garbage（雙北開放資料已同步進該站 DB
// 快照，集中一處抓、共用一份），機器人只負責格式化回答。
//   臺北市：班表制（環保局 CSV），週三、週日停收，無即時 GPS。
//   新北市：每日班表 + 回收/廚餘星期，另有即時車輛位置（地圖上看）。
// 觸發邊界：句中含「垃圾車/清運」或整句就是「垃圾/倒垃圾」才接；
// 一般聊天提到垃圾（罵人、垃圾話）不搶，留給本地腦。
// ════════════════════════════════════════════════════════════════════════

const SITE_API_BASE = process.env.SITE_API_BASE || "https://donttalk.pages.dev";

export interface GarbageNext {
  label: string; // 今天 / 明天 / 週X
  time: string; // 'HH:MM'
  inMin: number | null; // 今天且還沒到才有值
}

export interface GarbageResult {
  name: string;
  district: string;
  village: string;
  route: string;
  time: string;
  timeLeave: string | null;
  city: string;
  dist: number; // 公尺
  gToday: boolean;
  rcToday: boolean | null; // null = 無資料（台北），不要 claim
  fsToday: boolean | null;
  next: GarbageNext | null;
}

export function hasGarbageKeyword(text: string): boolean {
  const t = text.trim();
  return /垃圾車|清運/.test(t) || /^(垃圾|倒垃圾|丟垃圾)$/.test(t);
}

const NO_LOCATION_TEXT =
  "查垃圾車要先知道你在哪 📍\n" +
  "先傳一次你的位置給我：按輸入框旁的「＋」→ 選「位置」→ 傳送目前位置。\n" +
  "傳好之後再打「垃圾車」就好。（我只會用你傳的這一次位置，不會即時追蹤你）";

const FAIL_TEXT = "垃圾車資料暫時查不到 🙏 等一下再打「垃圾車」試一次。";

function distText(m: number): string {
  return m < 1000 ? `約 ${m} 公尺` : `約 ${(m / 1000).toFixed(1)} 公里`;
}

function nextText(r: GarbageResult): string {
  if (!r.next) return "最近一週沒有班次";
  const { label, time, inMin } = r.next;
  if (label === "今天" && inMin !== null) {
    if (inMin <= 0) return `今天 ${time}，就是現在，快出門！`;
    if (inMin <= 60) return `今天 ${time}（約 ${inMin} 分鐘後）`;
    return `今天 ${time}（約 ${Math.floor(inMin / 60)} 小時 ${inMin % 60} 分後）`;
  }
  if (label === "今天") return `今天 ${time}（已過）`;
  return `下一班：${label} ${time}`;
}

/** 純格式化（測試打這支）：nearest 結果 → 一則文字訊息內容。 */
export function formatGarbageResults(results: GarbageResult[]): string {
  if (!results.length) {
    return "你附近 3 公里內沒有雙北的清運點 🤔\n目前只支援臺北市＋新北市，其他縣市還沒接。";
  }
  const rows = results.map((r, i) => {
    const lines = [
      `${i + 1}. ${r.name}（${distText(r.dist)}）`,
      `　${r.city}${r.district}${r.village ? " " + r.village : ""} · ${r.route}`,
      `　🚛 ${nextText(r)}`,
    ];
    if (r.rcToday !== null || r.fsToday !== null) {
      const bits: string[] = [];
      if (r.rcToday !== null) bits.push(`回收${r.rcToday ? "有收" : "今天沒有"}`);
      if (r.fsToday !== null) bits.push(`廚餘${r.fsToday ? "有收" : "今天沒有"}`);
      lines.push(`　♻️ ${bits.join(" · ")}`);
    }
    return lines.join("\n");
  });
  return `你附近的垃圾清運點：\n${rows.join("\n")}\n（班表時間僅供參考，提早幾分鐘出門比較保險）`;
}

export async function garbageReply(userId?: string): Promise<LineMessage[]> {
  const loc = userId ? await getUserLocation(userId) : null;
  if (!loc) return [textMessage(NO_LOCATION_TEXT)];
  try {
    const url =
      `${SITE_API_BASE}/api/garbage?mode=nearest` +
      `&lat=${encodeURIComponent(loc.lat)}&lng=${encodeURIComponent(loc.lng)}&limit=3`;
    const res = await fetchWithTimeout(url, {}, 8000);
    if (!res.ok) return [textMessage(FAIL_TEXT)];
    const data = (await res.json()) as { ok?: boolean; results?: GarbageResult[] };
    if (!data.ok || !Array.isArray(data.results)) return [textMessage(FAIL_TEXT)];
    return [textMessage(formatGarbageResults(data.results))];
  } catch {
    return [textMessage(FAIL_TEXT)];
  }
}
