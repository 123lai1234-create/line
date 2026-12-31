// party-ticket.ts — v26 分享票券圖（1080×405 靜態 PNG）
// 比照 v20 票券的視覺語言（深紫底、左封面、右側狀態票根），server 端
// 用 resvg 渲染 SVG → PNG，供 /g 分享彈窗「存圖片」下載與 LIFF
// shareTargetPicker 圖片訊息共用（GET /ticket/:code.png）。
// 字型直接內嵌 NotoSansTC-Bold（server 端渲染、體積不敏感），
// 找不到字型檔時退回系統字型名稱。
import { Resvg } from "@resvg/resvg-js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface TicketImageData {
  title: string;
  spec: string;
  when: string;
  place: string;
  fee: string;
  host: string;
  subsidy: string;
  status: string;
  statusSub: string;
  coverUrl: string;
  full: boolean;
  cancelled: boolean;
  code: string;
}

const FONT_CANDIDATES = [
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "fonts", "NotoSansTC-Bold.otf"),
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
  "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
];

let fontCssCache: string | null | undefined;
function fontCss(): string {
  if (fontCssCache !== undefined) return fontCssCache ?? "";
  for (const p of FONT_CANDIDATES) {
    try {
      if (existsSync(p)) {
        const b64 = readFileSync(p).toString("base64");
        fontCssCache = `@font-face{font-family:'NotoSansTC';src:url(data:font/otf;base64,${b64}) format('opentype');font-weight:100 900;}`;
        return fontCssCache;
      }
    } catch {
      /* 下一個候選 */
    }
  }
  fontCssCache = null;
  return "";
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

async function fetchImageDataUri(url: string): Promise<string> {
  if (!url) return "";
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return "";
    const ct = res.headers.get("content-type") || "image/jpeg";
    if (!ct.startsWith("image/")) return "";
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 4_000_000) return "";
    return `data:${ct};base64,${buf.toString("base64")}`;
  } catch {
    return "";
  }
}

export function buildTicketSvg(d: TicketImageData, coverDataUri: string): string {
  const W = 1080;
  const H = 405;
  const title = truncate(d.title, 16);
  const statusColor = d.cancelled ? "#9a8fb0" : d.full ? "#9a8fb0" : "#ff6b9d";
  const cover = coverDataUri
    ? `<image href="${coverDataUri}" x="0" y="0" width="300" height="405" preserveAspectRatio="xMidYMid slice"${d.full || d.cancelled ? ' style="filter:grayscale(1)"' : ""}/>`
    : `<rect x="0" y="0" width="300" height="405" fill="#372e45"/><text x="150" y="225" font-size="110" font-weight="900" fill="#8f86a3" text-anchor="middle">${esc(d.title.slice(0, 1) || "劇")}</text>`;
  const subsidy = d.subsidy
    ? `<rect x="330" y="300" width="${36 + d.subsidy.length * 25}" height="42" rx="21" fill="#f5b942"/><text x="348" y="330" font-size="24" font-weight="800" fill="#231d2b">${esc(d.subsidy)}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>${fontCss()} text{font-family:'NotoSansTC','Noto Sans TC',sans-serif;}</style>
<rect width="${W}" height="${H}" fill="#241d33"/>
${cover}
<rect x="300" y="0" width="4" height="405" fill="#171221"/>
<text x="330" y="86" font-size="46" font-weight="900" fill="#ffffff">《${esc(title)}》</text>
<text x="330" y="132" font-size="25" fill="#cfc9d6">${esc(truncate(d.spec, 30))}</text>
<text x="330" y="188" font-size="34" font-weight="800" fill="#ffffff">${esc(truncate(d.when, 26))}</text>
<text x="330" y="230" font-size="25" fill="#cfc9d6">${esc(truncate(d.place, 30))}</text>
<text x="330" y="272" font-size="23" fill="#b9b2c9">${esc(truncate(`${d.fee}・主揪 ${d.host}`, 30))}</text>
${subsidy}
<text x="330" y="382" font-size="19" fill="#8f86a3">donttalk.pages.dev/g/${esc(d.code)}</text>
<line x1="884" y1="24" x2="884" y2="381" stroke="#57496e" stroke-width="2" stroke-dasharray="8 8"/>
<text x="982" y="196" font-size="40" font-weight="900" fill="${statusColor}" text-anchor="middle">${esc(d.status)}</text>
<text x="982" y="240" font-size="23" fill="#cfc9d6" text-anchor="middle">${esc(d.statusSub)}</text>
<text x="982" y="368" font-size="18" fill="#8f86a3" text-anchor="middle">不說揪團</text>
</svg>`;
}

export async function renderTicketPng(d: TicketImageData): Promise<Buffer> {
  const coverDataUri = await fetchImageDataUri(d.coverUrl);
  const svg = buildTicketSvg(d, coverDataUri);
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: 1080 } });
  return Buffer.from(resvg.render().asPng());
}
