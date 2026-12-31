import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatEventWhen, formatNeed, type PartyEventWithJoins } from "./party";

// ════════════════════════════════════════════════════════════════════════
// 揪團 OG 海報圖（1200×630 PNG）
// ────────────────────────────────────────────────────────────────────────
// 做法：伺服器端組 SVG（文字直接寫進 SVG）→ @resvg/resvg-js 轉 PNG。
// resvg 是純 prebuilt native（免系統相依），repo 的 scripts 套件已在
// 用同版（2.6.2）；build.mjs 已把 *.node 列 external，bundle 不會炸。
//
// 中文字型：Render 免費層沒有中文字型，所以自帶子集化的 Noto Sans
// TC Bold（data/fonts/noto-sans-tc-bold.subset.ttf，約 2MB，字集取自
// 使用者實際語料＋揪團常用字，涵蓋 4,238 字）。resvg 以
// loadSystemFonts:false 只吃這支字型，環境走到哪渲染都一致。
// 注意：og:title 是 LINE 用裝置字型顯示的純文字，永遠不會缺字；
// 只有海報圖裡的字若超出字集會被 resvg 略過（見 REPORT 的限制說明）。
//
// resvg 載入失敗（例如部署環境缺 native binary）時退回共用靜態圖
// data/party-og-default.png，至少 LINE 卡片有圖、不開天窗。
//
// log 規矩：services 層不 import pino，用 console.warn 打一行 JSON。
// ════════════════════════════════════════════════════════════════════════

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FONT_CANDIDATES = [
  path.resolve(__dirname, "../data/fonts/noto-sans-tc-bold.subset.ttf"),
  path.resolve(__dirname, "../../data/fonts/noto-sans-tc-bold.subset.ttf"),
  path.resolve(process.cwd(), "artifacts/api-server/data/fonts/noto-sans-tc-bold.subset.ttf"),
];

const DEFAULT_PNG_CANDIDATES = [
  path.resolve(__dirname, "../data/party-og-default.png"),
  path.resolve(__dirname, "../../data/party-og-default.png"),
  path.resolve(process.cwd(), "artifacts/api-server/data/party-og-default.png"),
];

function ogLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "party-og", ...fields }));
}

let fontPath: string | null | undefined;
function loadFontPath(): string | null {
  if (fontPath !== undefined) return fontPath;
  for (const p of FONT_CANDIDATES) {
    try {
      if (fs.existsSync(p)) {
        fontPath = p;
        return fontPath;
      }
    } catch {
      // 繼續試下一個候選路徑
    }
  }
  ogLog({ msg: "subset font not found", candidates: FONT_CANDIDATES });
  fontPath = null;
  return null;
}

/** 票券圖（party-ticket）共用同一支子集字型，避免各帶一份字型邏輯。 */
export function subsetFontPath(): string | null {
  return loadFontPath();
}

let defaultPng: Buffer | null | undefined;
export function loadDefaultPng(): Buffer | null {
  if (defaultPng !== undefined) return defaultPng;
  for (const p of DEFAULT_PNG_CANDIDATES) {
    try {
      if (fs.existsSync(p)) {
        defaultPng = fs.readFileSync(p);
        return defaultPng;
      }
    } catch {
      // 繼續試下一個候選路徑
    }
  }
  defaultPng = null;
  return null;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** 把標題依每行字數切行（給 SVG <text> 用）。 */
export function wrapTitle(title: string, perLine: number, maxLines: number): string[] {
  const chars = [...title];
  const lines: string[] = [];
  for (let i = 0; i < chars.length && lines.length < maxLines; i += perLine) {
    lines.push(chars.slice(i, i + perLine).join(""));
  }
  if (chars.length > perLine * maxLines && lines.length > 0) {
    lines[lines.length - 1] = lines[lines.length - 1].slice(0, perLine - 1) + "…";
  }
  return lines;
}

const FONT_FAMILY = "Noto Sans CJK TC";

/** 組海報 SVG。配色：深底＋琥珀色重點，不用漸層（站方 UI 慣例）。 */
export function buildOgSvg(ev: PartyEventWithJoins): string {
  const W = 1200;
  const H = 630;
  const titleLines = wrapTitle(`《${ev.title}》`, 10, 2);
  const twoLines = titleLines.length > 1;
  const titleSize = twoLines || titleLines.some((l) => [...l].length > 8) ? 84 : 96;
  const titleY = twoLines ? 176 : 218;
  const lineH = titleSize + 12;
  const titleSvg = titleLines
    .map(
      (l, i) =>
        `<text x="72" y="${titleY + i * lineH}" font-size="${titleSize}" font-weight="700" fill="#f2f4f6">${escapeXml(l)}</text>`,
    )
    .join("");
  const stateSize = twoLines ? 88 : 110;
  const stateY = titleY + titleLines.length * lineH + (twoLines ? 48 : 56);

  const stateText =
    ev.status === "cancelled"
      ? "已取消"
      : ev.status !== "open"
        ? "已截止"
        : ev.spotsLeft <= 0
          ? "已額滿"
          : `缺 ${ev.spotsLeft} 人`;
  const stateFill = ev.status === "open" && ev.spotsLeft > 0 ? "#f5b942" : "#9aa7b1";

  const meta = `${formatEventWhen(ev)}・${ev.city ? `${ev.city} ` : ""}${ev.venue}`;
  const head =
    typeof ev.headcount === "number" ? ev.headcount : (ev.seatsTaken ?? 0) + ev.joins.length;
  const total = typeof ev.seatsTotal === "number" ? ev.seatsTotal : ev.capacity;
  const sub = [
    ev.fee > 0 ? `每人 ${ev.fee} 元` : "免費",
    formatNeed(ev),
    `主揪 ${ev.hostName}`,
    `目前 ${head}/${total} 人`,
  ]
    .filter(Boolean)
    .join("　｜　");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#101418"/>
  <rect x="24" y="24" width="${W - 48}" height="${H - 48}" rx="20" fill="none" stroke="#2b3641" stroke-width="2"/>
  <rect x="72" y="76" width="150" height="46" rx="23" fill="#f5b942"/>
  <text x="147" y="109" font-size="26" font-weight="700" fill="#101418" text-anchor="middle">不說揪團</text>
  <g font-family="${FONT_FAMILY}">${titleSvg}</g>
  <text x="72" y="${stateY}" font-family="${FONT_FAMILY}" font-size="${stateSize}" font-weight="700" fill="${stateFill}">${escapeXml(stateText)}</text>
  <text x="72" y="${H - 118}" font-family="${FONT_FAMILY}" font-size="44" font-weight="700" fill="#e8edf1">${escapeXml(meta)}</text>
  <text x="72" y="${H - 62}" font-family="${FONT_FAMILY}" font-size="30" fill="#9aa7b1">${escapeXml(sub)}</text>
</svg>`;
}

type ResvgModule = typeof import("@resvg/resvg-js");
let resvgPromise: Promise<ResvgModule | null> | null = null;
function loadResvg(): Promise<ResvgModule | null> {
  if (!resvgPromise) {
    resvgPromise = import("@resvg/resvg-js").catch((err: unknown) => {
      ogLog({ msg: "resvg load failed, og falls back to default png", err: String(err) });
      return null;
    });
  }
  return resvgPromise;
}

const pngCache = new Map<string, Buffer>();

/** 產生（或取快取）某團的 OG PNG；任何失敗退回共用靜態圖，再不行回 null。 */
export async function renderOgPng(ev: PartyEventWithJoins): Promise<Buffer | null> {
  const cacheKey = `${ev.code}:${ev.status}:${ev.spotsLeft}:${ev.headcount}:${ev.startsAt}:${ev.type}:${ev.city}`;
  const hit = pngCache.get(cacheKey);
  if (hit) return hit;
  try {
    const mod = await loadResvg();
    const font = loadFontPath();
    if (mod && font) {
      const resvg = new mod.Resvg(buildOgSvg(ev), {
        fitTo: { mode: "width", value: 1200 },
        font: {
          fontFiles: [font],
          loadSystemFonts: false,
          defaultFontFamily: FONT_FAMILY,
          sansSerifFamily: FONT_FAMILY,
        },
      });
      const png = Buffer.from(resvg.render().asPng());
      if (pngCache.size > 64) pngCache.clear();
      pngCache.set(cacheKey, png);
      return png;
    }
  } catch (err) {
    ogLog({ msg: "og render failed, fallback to default", code: ev.code, err: String(err) });
  }
  return loadDefaultPng();
}
