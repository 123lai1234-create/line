import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createCanvas, GlobalFonts, loadImage, type SKRSContext2D } from "@napi-rs/canvas";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(__dirname, "..", "assets");
const FONT_PATH = join(ASSETS, "jf-openhuninn.ttf");
const FONT_FAMILY = "huninn";

const W = 2500;
const H = 1686;
const TAB_H = 264;
const G = 60;

const CANVAS_BG = "#F8FAFC";
const CARD_BG = "#FFFFFF";
const HAIRLINE = "#E2E8F0";
const INK = "#0F172A";
const MUTED = "#94A3B8";
const SUB = "#64748B";

const WEBSITE_URL = "https://donttalk.vercel.app/";

const LINE_API = "https://api.line.me/v2/bot";
const LINE_DATA = "https://api-data.line.me/v2/bot";

type IconFn = (ctx: SKRSContext2D, cx: number, cy: number, color: string) => void;

interface Tile {
  title: string;
  subtitle: string;
  accent: string;
  tint: string;
  /** 線條 icon(預設);有 image 時改畫人偶 PNG,不畫 icon chip */
  icon?: IconFn;
  /** 人偶 PNG(相對於 scripts/assets/,例如 "characters/corgi.png") */
  image?: string;
  action: Record<string, unknown>;
}

interface Tab {
  key: string;
  label: string;
  accent: string;
  alias: string;
  tiles: Tile[];
  /** 每列幾格(預設 2);人偶頁 3 格 × 2 列放六隻 */
  cols?: number;
}

// ── drawing helpers ────────────────────────────────────────────────
function stroke(ctx: SKRSContext2D, width: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}

function fillDot(ctx: SKRSContext2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function rrPath(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ── icons (drawn around a center, stroked in the tile accent) ──────
const waveIcon: IconFn = (ctx, cx, cy, color) => {
  const w = 150;
  for (const yr of [cy - 38, cy, cy + 38]) {
    let x = cx - w / 2;
    ctx.beginPath();
    ctx.moveTo(x, yr);
    for (let i = 0; i < 4; i++) {
      const dir = i % 2 === 0 ? -24 : 24;
      ctx.quadraticCurveTo(x + 18.75, yr + dir, x + 37.5, yr);
      x += 37.5;
    }
    stroke(ctx, 11, color);
  }
};

// 「回到首頁 / 全部功能」用的房子 icon
const homeIcon: IconFn = (ctx, cx, cy, color) => {
  ctx.beginPath();
  ctx.moveTo(cx - 84, cy - 6);
  ctx.lineTo(cx, cy - 80);
  ctx.lineTo(cx + 84, cy - 6);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.moveTo(cx - 58, cy - 22);
  ctx.lineTo(cx - 58, cy + 68);
  ctx.lineTo(cx + 58, cy + 68);
  ctx.lineTo(cx + 58, cy - 22);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.moveTo(cx - 20, cy + 68);
  ctx.lineTo(cx - 20, cy + 16);
  ctx.lineTo(cx + 20, cy + 16);
  ctx.lineTo(cx + 20, cy + 68);
  stroke(ctx, 11, color);
};

const chartIcon: IconFn = (ctx, cx, cy, color) => {
  const x0 = cx - 78;
  ctx.beginPath();
  ctx.moveTo(x0, cy + 40);
  ctx.lineTo(x0 + 44, cy - 8);
  ctx.lineTo(x0 + 88, cy + 16);
  ctx.lineTo(x0 + 156, cy - 56);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.moveTo(x0 + 118, cy - 52);
  ctx.lineTo(x0 + 156, cy - 56);
  ctx.lineTo(x0 + 150, cy - 18);
  stroke(ctx, 11, color);
};

const dnaIcon: IconFn = (ctx, cx, cy, color) => {
  const h = 150;
  const top = cy - h / 2;
  const strand = (phase: number): void => {
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const y = top + t * h;
      const x = cx + Math.sin(t * Math.PI * 2 + phase) * 46;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    stroke(ctx, 10, color);
  };
  strand(0);
  strand(Math.PI);
  for (let i = 1; i < 4; i++) {
    const t = i / 4;
    const y = top + t * h;
    const x1 = cx + Math.sin(t * Math.PI * 2) * 46;
    const x2 = cx + Math.sin(t * Math.PI * 2 + Math.PI) * 46;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    stroke(ctx, 8, color);
  }
};

const gridIcon: IconFn = (ctx, cx, cy, color) => {
  const s = 58;
  const o = (s + 20) / 2;
  for (const dx of [-o, o]) {
    for (const dy of [-o, o]) {
      rrPath(ctx, cx + dx - s / 2, cy + dy - s / 2, s, s, 12);
      stroke(ctx, 10, color);
    }
  }
};

const musicIcon: IconFn = (ctx, cx, cy, color) => {
  const bx = cx - 48;
  ctx.beginPath();
  ctx.moveTo(bx, cy + 36);
  ctx.lineTo(bx, cy - 64);
  ctx.lineTo(bx + 104, cy - 92);
  ctx.lineTo(bx + 104, cy + 4);
  stroke(ctx, 11, color);
  fillDot(ctx, bx, cy + 36, 22, color);
  fillDot(ctx, bx + 104, cy + 4, 22, color);
};

const projectIcon: IconFn = (ctx, cx, cy, color) => {
  const pts: [number, number][] = [
    [cx, cy - 60],
    [cx - 60, cy - 8],
    [cx + 60, cy - 8],
    [cx - 34, cy + 52],
    [cx + 34, cy + 52],
  ];
  const edges: [number, number][] = [
    [0, 1],
    [0, 2],
    [1, 3],
    [2, 4],
    [3, 4],
  ];
  for (const [a, b] of edges) {
    ctx.beginPath();
    ctx.moveTo(pts[a][0], pts[a][1]);
    ctx.lineTo(pts[b][0], pts[b][1]);
    stroke(ctx, 8, color);
  }
  for (const [x, y] of pts) fillDot(ctx, x, y, 18, color);
};

const personIcon: IconFn = (ctx, cx, cy, color) => {
  ctx.beginPath();
  ctx.arc(cx, cy - 34, 34, 0, Math.PI * 2);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.arc(cx, cy + 96, 72, Math.PI * 1.18, Math.PI * 1.82, false);
  stroke(ctx, 11, color);
};

const globeIcon: IconFn = (ctx, cx, cy, color) => {
  const r = 66;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  stroke(ctx, 8, color);
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.42, r, 0, 0, Math.PI * 2);
  stroke(ctx, 8, color);
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, r * 0.5, 0, 0, Math.PI * 2);
  stroke(ctx, 8, color);
};

// 惜食特價:購物袋(折扣/即期品)
const bagIcon: IconFn = (ctx, cx, cy, color) => {
  // 提把(上半圓)
  ctx.beginPath();
  ctx.arc(cx, cy - 28, 40, Math.PI, Math.PI * 2);
  stroke(ctx, 11, color);
  // 袋身(上寬下窄的梯形)
  ctx.beginPath();
  ctx.moveTo(cx - 78, cy - 14);
  ctx.lineTo(cx - 62, cy + 80);
  ctx.lineTo(cx + 62, cy + 80);
  ctx.lineTo(cx + 78, cy - 14);
  ctx.closePath();
  stroke(ctx, 11, color);
};

// 折扣時段:時鐘
const clockIcon: IconFn = (ctx, cx, cy, color) => {
  ctx.beginPath();
  ctx.arc(cx, cy, 74, 0, Math.PI * 2);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy - 46);
  stroke(ctx, 11, color);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + 36, cy + 20);
  stroke(ctx, 11, color);
};

// ── tabs & tiles ───────────────────────────────────────────────────
const TABS: Tab[] = [
  {
    key: "news",
    label: "即時資訊",
    accent: "#0EA5E9",
    alias: "bot-news",
    tiles: [
      { title: "潛水海況", subtitle: "6 大潛點 · 未來 5 天浪高風速", accent: "#0EA5E9", tint: "#E0F2FE", icon: waveIcon, action: { type: "message", text: "潛水海況" } },
      { title: "台股快訊", subtitle: "大盤 + 熱門股即時報價", accent: "#DC2626", tint: "#FEE2E2", icon: chartIcon, action: { type: "postback", data: "s=stk", displayText: "看台股快訊" } },
      // 2026-12-29：揪團公開頁改掛 donttalk.pages.dev（Pages Function 反向
      // 代理到本後端 /party）。⚠️ 部署順序：先確認 donttalk 的 /party 代理
      // 已上線，再跑本腳本重發布，否則選單會指向還沒通的網址。
      { title: "揪團", subtitle: "劇本殺・密室 缺人中的團", accent: "#7C3AED", tint: "#EDE9FE", icon: gridIcon, action: { type: "uri", uri: "https://donttalk.pages.dev/party" } },
      { title: "音樂欣賞", subtitle: "創作 MV 精選輪播", accent: "#DB2777", tint: "#FCE7F3", icon: musicIcon, action: { type: "message", text: "音樂欣賞" } },
    ],
  },
  {
    key: "food",
    label: "惜食特價",
    accent: "#16A34A",
    alias: "bot-food",
    tiles: [
      { title: "惜食特價", subtitle: "即時折扣 · 4 大超商", accent: "#16A34A", tint: "#DCFCE7", icon: bagIcon, action: { type: "message", text: "惜食特價" } },
      { title: "折扣時段", subtitle: "今日各時段一覽", accent: "#0EA5E9", tint: "#E0F2FE", icon: clockIcon, action: { type: "message", text: "惜食時段" } },
      { title: "服務選單", subtitle: "展開全部功能與細節", accent: "#0F172A", tint: "#E2E8F0", icon: gridIcon, action: { type: "message", text: "選單" } },
      { title: "回到首頁", subtitle: "切回第 1 頁即時資訊", accent: "#D97706", tint: "#FEF3C7", icon: homeIcon, action: { type: "richmenuswitch", richMenuAliasId: "bot-news", data: "switch=news" } },
    ],
  },
  {
    key: "projects",
    label: "AI 專案",
    accent: "#7C3AED",
    alias: "bot-projects",
    tiles: [
      { title: "蛋白質設計", subtitle: "AI 流程導覽 + 序列分析", accent: "#059669", tint: "#D1FAE5", icon: dnaIcon, action: { type: "message", text: "蛋白質設計" } },
      { title: "專案介紹", subtitle: "生醫 AI · 量化研究作品", accent: "#D97706", tint: "#FEF3C7", icon: projectIcon, action: { type: "message", text: "專案介紹" } },
      { title: "完整選單", subtitle: "展開全部功能與細節", accent: "#0F172A", tint: "#E2E8F0", icon: gridIcon, action: { type: "message", text: "選單" } },
      { title: "個人網站", subtitle: "donttalk.vercel.app", accent: "#2563EB", tint: "#DBEAFE", icon: globeIcon, action: { type: "uri", uri: WEBSITE_URL } },
    ],
  },
  {
    key: "about",
    label: "關於不說",
    accent: "#D97706",
    alias: "bot-about",
    tiles: [
      { title: "關於我", subtitle: "創作者介紹與理念", accent: "#D97706", tint: "#FEF3C7", icon: personIcon, action: { type: "message", text: "關於我" } },
      { title: "服務總覽", subtitle: "一次看完所有功能", accent: "#0EA5E9", tint: "#E0F2FE", icon: gridIcon, action: { type: "postback", data: "s=menu&style=bento", displayText: "打開服務選單" } },
      { title: "回到首頁", subtitle: "切回第 1 頁即時資訊", accent: "#0F172A", tint: "#E2E8F0", icon: homeIcon, action: { type: "richmenuswitch", richMenuAliasId: "bot-news", data: "switch=news" } },
      { title: "官方網站", subtitle: "完整作品集都在這", accent: "#2563EB", tint: "#DBEAFE", icon: globeIcon, action: { type: "uri", uri: WEBSITE_URL } },
    ],
  },
  {
    // 第 3 項 Rich menu 人偶圖(2026-11-19):六隻人偶 3×2,點一隻進介紹卡
    // (postback s=char&id=<id>,router.ts routePostback 已有對應處理)。
    // 人偶圖跟網站 3D 頁、LINE 輪播同一批 800×800 渲染圖,放 scripts/assets/characters/。
    key: "dolls",
    label: "人偶",
    accent: "#EC4899",
    alias: "bot-dolls",
    cols: 3,
    tiles: [
      { title: "香菇柯基", subtitle: "網站吉祥物，戴菇帽的柯基", accent: "#D97706", tint: "#FEF3C7", image: "characters/corgi.png", action: { type: "postback", data: "s=char&id=corgi", displayText: "看香菇柯基的介紹" } },
      { title: "綠機器人", subtitle: "軍綠裝甲，單顆青藍大眼", accent: "#16A34A", tint: "#DCFCE7", image: "characters/robot.png", action: { type: "postback", data: "s=char&id=robot", displayText: "看綠機器人的介紹" } },
      { title: "哲學家", subtitle: "白髮白鬍，月桂冠老者", accent: "#2563EB", tint: "#DBEAFE", image: "characters/philosopher.png", action: { type: "postback", data: "s=char&id=philosopher", displayText: "看哲學家的介紹" } },
      { title: "黑貓", subtitle: "黃眼粉鼻，雙臂交叉", accent: "#334155", tint: "#E2E8F0", image: "characters/cat.png", action: { type: "postback", data: "s=char&id=cat", displayText: "看黑貓的介紹" } },
      { title: "水晶怪", subtitle: "淺藍多面體小怪", accent: "#0EA5E9", tint: "#E0F2FE", image: "characters/crystal.png", action: { type: "postback", data: "s=char&id=crystal", displayText: "看水晶怪的介紹" } },
      { title: "小豬", subtitle: "粉紅身體，橢圓豬鼻垂耳捲尾", accent: "#EC4899", tint: "#FCE7F3", image: "characters/pig.png", action: { type: "postback", data: "s=char&id=pig", displayText: "看小豬的介紹" } },
    ],
  },
];

// 卡片從畫面最上方開始排；tab bar 固定在**底部**(thumb reach,也跟截圖一致)
// 每頁格數由 tab.cols 決定(預設 2×2;人偶頁 3×2),格寬/列高依格數動態算,
// 這樣既有頁的 1160×621 尺寸不變,人偶頁拿到 753×621。
interface CellLayout {
  colW: number;
  rowH: number;
  xy: [number, number][];
}

function cellLayout(tab: Tab): CellLayout {
  const cols = tab.cols ?? 2;
  const rows = Math.ceil(tab.tiles.length / cols);
  const colW = (W - G * (cols + 1)) / cols;
  const rowH = (H - TAB_H - G * (rows + 1)) / rows;
  const xy: [number, number][] = tab.tiles.map((_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return [G + col * (colW + G), G + row * (rowH + G)];
  });
  return { colW, rowH, xy };
}

// ── rendering ──────────────────────────────────────────────────────
// hex → rgba(r,g,b,a),漸層背景要帶透明度
function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = Number.parseInt(h.slice(0, 2), 16);
  const g = Number.parseInt(h.slice(2, 4), 16);
  const b = Number.parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** 底部 tab bar:3 格,選中格是 accent 膠囊 + 頁碼指示(1/3)。 */
function renderTabBar(ctx: SKRSContext2D, activeIndex: number): void {
  const top = H - TAB_H;

  // bar 本體 + 上緣陰影,讓它有「浮在內容上」的感覺
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.10)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = -10;
  ctx.fillStyle = CARD_BG;
  ctx.fillRect(0, top, W, TAB_H);
  ctx.restore();

  ctx.strokeStyle = HAIRLINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, top + 1);
  ctx.lineTo(W, top + 1);
  ctx.stroke();

  const segW = W / TABS.length;

  // 分隔線只在非選中區之間畫,選中區被膠囊蓋住
  ctx.strokeStyle = HAIRLINE;
  ctx.lineWidth = 2;
  for (let i = 1; i < TABS.length; i++) {
    ctx.beginPath();
    ctx.moveTo(i * segW, top + 52);
    ctx.lineTo(i * segW, top + TAB_H - 52);
    ctx.stroke();
  }

  TABS.forEach((tab, i) => {
    const cx = i * segW + segW / 2;
    const on = i === activeIndex;

    if (on) {
      const pw = segW - 120;
      rrPath(ctx, cx - pw / 2, top + 30, pw, TAB_H - 100, 44);
      ctx.fillStyle = withAlpha(tab.accent, 0.12);
      ctx.fill();
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold 74px ${FONT_FAMILY}`;
    ctx.fillStyle = on ? INK : MUTED;
    ctx.fillText(tab.label, cx, top + TAB_H / 2 - 34);

    // 頁碼指示:選中頁才顯示,讓人知道還有幾頁
    if (on) {
      ctx.font = `bold 34px ${FONT_FAMILY}`;
      ctx.fillStyle = tab.accent;
      ctx.fillText(`${i + 1}/${TABS.length}`, cx, top + TAB_H / 2 + 44);
    }
  });
}

function renderCard(ctx: SKRSContext2D, px: number, py: number, colW: number, rowH: number, t: Tile): void {
  // 陰影
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 12;
  rrPath(ctx, px, py, colW, rowH, 36);
  ctx.fillStyle = CARD_BG;
  ctx.fill();
  ctx.restore();

  rrPath(ctx, px, py, colW, rowH, 36);
  ctx.strokeStyle = HAIRLINE;
  ctx.lineWidth = 2;
  ctx.stroke();

  // 頂端一條 accent 細線,當成卡片的主色識別
  rrPath(ctx, px + 36, py, colW - 72, 10, 5);
  ctx.fillStyle = t.accent;
  ctx.fill();

  const chip = 168;
  const chipX = px + 74;
  const chipY = py + 76;
  rrPath(ctx, chipX, chipY, chip, chip, 40);
  ctx.fillStyle = t.tint;
  ctx.fill();
  t.icon?.(ctx, chipX + chip / 2, chipY + chip / 2, t.accent);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = INK;
  ctx.font = `bold 88px ${FONT_FAMILY}`;
  ctx.fillText(t.title, px + 74, py + rowH - 128);
  ctx.fillStyle = SUB;
  ctx.font = `46px ${FONT_FAMILY}`;
  ctx.fillText(t.subtitle, px + 74, py + rowH - 60);
}

/** 人偶卡:人偶 PNG 置中大圖 + 名字/一句話置中(人偶頁 3×2 專用)。 */
function renderDollCard(
  ctx: SKRSContext2D,
  px: number,
  py: number,
  colW: number,
  rowH: number,
  t: Tile,
  img: Parameters<SKRSContext2D["drawImage"]>[0],
): void {
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 12;
  rrPath(ctx, px, py, colW, rowH, 36);
  ctx.fillStyle = CARD_BG;
  ctx.fill();
  ctx.restore();

  rrPath(ctx, px, py, colW, rowH, 36);
  ctx.strokeStyle = HAIRLINE;
  ctx.lineWidth = 2;
  ctx.stroke();

  rrPath(ctx, px + 36, py, colW - 72, 10, 5);
  ctx.fillStyle = t.accent;
  ctx.fill();

  // 人偶圖置中:取 min(格寬-80,列高-240),保持 1:1
  const size = Math.min(colW - 80, rowH - 240);
  const ix = px + (colW - size) / 2;
  const iy = py + 36;
  ctx.drawImage(img, ix, iy, size, size);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = INK;
  ctx.font = `bold 68px ${FONT_FAMILY}`;
  ctx.fillText(t.title, px + colW / 2, py + rowH - 108);
  ctx.fillStyle = SUB;
  ctx.font = `40px ${FONT_FAMILY}`;
  ctx.fillText(t.subtitle, px + colW / 2, py + rowH - 52);
}

async function renderTab(activeIndex: number): Promise<Buffer> {
  GlobalFonts.register(readFileSync(FONT_PATH), FONT_FAMILY);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const tab = TABS[activeIndex];
  const accent = tab.accent;

  // 由 accent 淡出的垂直漸層,比純色背景有層次
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, withAlpha(accent, 0.16));
  grad.addColorStop(0.42, withAlpha(accent, 0.04));
  grad.addColorStop(1, CANVAS_BG);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const layout = cellLayout(tab);
  for (let i = 0; i < tab.tiles.length; i++) {
    const t = tab.tiles[i];
    const [px, py] = layout.xy[i];
    if (t.image) {
      const img = await loadImage(join(ASSETS, t.image));
      renderDollCard(ctx, px, py, layout.colW, layout.rowH, t, img);
    } else {
      renderCard(ctx, px, py, layout.colW, layout.rowH, t);
    }
  }
  renderTabBar(ctx, activeIndex);
  return canvas.toBuffer("image/png");
}

// ── LINE publishing ────────────────────────────────────────────────
interface Area {
  bounds: { x: number; y: number; width: number; height: number };
  action: Record<string, unknown>;
}

function areasFor(activeIndex: number): Area[] {
  const segW = W / TABS.length;
  const barTop = H - TAB_H;
  const areas: Area[] = TABS.map((tab, i) => ({
    bounds: { x: i * segW, y: barTop, width: segW, height: TAB_H },
    action: { type: "richmenuswitch", richMenuAliasId: tab.alias, data: `switch=${tab.key}` },
  }));
  const layout = cellLayout(TABS[activeIndex]);
  TABS[activeIndex].tiles.forEach((t, i) => {
    const [x, y] = layout.xy[i];
    areas.push({ bounds: { x, y, width: layout.colW, height: layout.rowH }, action: t.action });
  });
  return areas;
}

function token(): string {
  const t = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!t) throw new Error("LINE_CHANNEL_ACCESS_TOKEN is not set");
  return t;
}

// ⚠️ 2026-10-30 改為「增量發布」
// 舊版 applyRichMenus() 會先把 channel 上**所有** rich menu + alias 刪光再重建,
//   等於把別處(手動發布、外部工具)建立的頁一起洗掉 —— 惜食頁就是這樣消失的。
//
// LINE Messaging API **沒有「更新 rich menu」的端點**(POST /v2/bot/richmenu/{id} → 405),
//   所以 areas 一旦要改(例如 tab bar 由 3 格變 4 格)就只能「新建一頁 + 把 alias 改指向」。
//   alias 可以改指向(POST /richmenu/alias/{aliasId})。
//
// ⚠️ 圖**不能**重傳:對已經有圖的 rich menu 再 POST /richmenu/{id}/content 會回
//   400 {"message":"An image has already been uploaded to the richmenu"}
//   (2026-12-29 實測,workflow run 52523320893 就死在 [keep] 路徑的重傳)。
//   所以圖要換也只能整頁重建,不能原地換圖。反過來說,areas 與圖都沒變的頁
//   就完全不用碰 —— 下載線上圖比對 bytes 就知道圖有沒有變(workflow 的
//   SHA256 驗證步證明 LINE 回傳的圖與上傳 bytes 完全一致,比對可靠)。
//
// 刪舊頁安不安全?顯示優先序是 per-user(API 設定) → API 預設頁 → OA Manager 預設頁。
//   這個 bot 從沒用過 per-user 端點,所以使用者看的都是預設頁 → 刪掉舊頁不會開天窗。
//
// 現在的規則:
//   • 別人的頁(名稱不是 menuName() 產生的格式)一律不碰、不刪
//   • 我們自己的頁:areas 與圖都相同 → 原樣保留,不做任何寫入(冪等,重跑安全);
//     任一不同 → 新建 + alias 改指向
//   • 發布尾聲全域掃除:名稱是我們的格式、又不在這次最終頁面集合裡的
//     (被取代的舊頁、先前失敗執行留下的孤兒),在預設頁改設完成後一律刪掉,
//     不讓孤兒越積越多
interface AliasInfo {
  richMenuAliasId: string;
  richMenuId: string;
}
interface RichMenuInfo {
  richMenuId: string;
  name: string;
  areas?: Area[];
}

function menuName(i: number, tab: Tab): string {
  return `不說助手 ${i + 1}/${TABS.length} - ${tab.label}`;
}

/** 穩定序列化(key 排序):LINE 回傳的 action key 順序跟送出時不一定相同。 */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${k}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** 既有頁的 areas 是否跟這次要發布的一樣(不一樣就必須重建)。 */
function sameAreas(current: Area[] | undefined, desired: Area[]): boolean {
  if (!current || current.length !== desired.length) return false;
  return stable(current) === stable(desired);
}

async function apiGet<T>(path: string, auth: Record<string, string>): Promise<T> {
  const res = await fetch(`${LINE_API}${path}`, { headers: auth });
  if (!res.ok) throw new Error(`GET ${path} failed ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}

async function apiSend(path: string, auth: Record<string, string>, init: RequestInit): Promise<Response> {
  const res = await fetch(`${LINE_API}${path}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} failed ${res.status}: ${await res.text()}`);
  return res;
}

async function uploadContent(auth: Record<string, string>, richMenuId: string, png: Buffer): Promise<void> {
  const res = await fetch(`${LINE_DATA}/richmenu/${richMenuId}/content`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "image/png" },
    body: new Uint8Array(png),
  });
  if (!res.ok) throw new Error(`upload content ${richMenuId} failed ${res.status}: ${await res.text()}`);
}

/** 下載既有頁目前線上的圖;讀不到(API/網路失敗)回 null,呼叫端把 null 當「圖不同」處理。 */
async function downloadContent(auth: Record<string, string>, richMenuId: string): Promise<Buffer | null> {
  const res = await fetch(`${LINE_DATA}/richmenu/${richMenuId}/content`, { headers: auth });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

/** 我們自己頁面的命名格式(menuName() 產生);符合這個格式才算是「我們的頁」。 */
const OUR_NAME_RE = /^不說助手 \d+\/\d+ - /;

/**
 * 找出「我們的頁、但不在存活集合裡」的孤兒:被取代的舊頁、之前執行中途
 * 失敗留下的半成品頁。別人的頁(名稱格式不同)永遠不會進這個清單。
 */
async function findOrphans(auth: Record<string, string>, survivors: Set<string>): Promise<RichMenuInfo[]> {
  const list = await apiGet<{ richmenus?: RichMenuInfo[] }>("/richmenu/list", auth);
  return (list.richmenus ?? []).filter((m) => OUR_NAME_RE.test(m.name) && !survivors.has(m.richMenuId));
}

async function publishRichMenus(images: Buffer[]): Promise<void> {
  if (images.length !== TABS.length) throw new Error(`expected ${TABS.length} images, got ${images.length}`);
  const auth = { Authorization: `Bearer ${token()}` };
  /** PLAN_ONLY=1 → 只查不改,印出發布計畫 */
  const planOnly = process.env.PLAN_ONLY === "1";

  const aliasList = await apiGet<{ aliases?: AliasInfo[] }>("/richmenu/alias/list", auth);
  const aliasToId = new Map((aliasList.aliases ?? []).map((a) => [a.richMenuAliasId, a.richMenuId]));

  const ids: string[] = [];
  /** 這次原樣保留、會活下來的既有頁(plan 模式推演尾聲掃除時的存活集合) */
  const keepIds: string[] = [];

  for (let i = 0; i < TABS.length; i++) {
    const tab = TABS[i];
    const desired = areasFor(i);
    const existing = aliasToId.get(tab.alias);

    // 既有頁 areas 相同 **而且** 線上圖與這次 render 完全相同 → 原樣保留。
    // 已有圖的頁不能再傳圖(400),所以 keep 的條件必須連圖一起比;
    // 只有文字/配色變(areas 不變、圖變)時,一樣要走下面的重建路徑。
    if (existing) {
      const info = await apiGet<RichMenuInfo>(`/richmenu/${existing}`, auth);
      if (sameAreas(info.areas, desired)) {
        const current = await downloadContent(auth, existing);
        if (current && current.equals(images[i])) {
          ids.push(existing);
          keepIds.push(existing);
          console.log(`[keep]    ${tab.label} → ${existing} (areas 與圖都相同,不動)`);
          continue;
        }
        console.log(`[note]    ${tab.label} 線上圖與新版不同${current ? "" : "(或讀不到)"},改走重建`);
      }
    }

    if (planOnly) {
      console.log(`[replace] ${tab.label} → 新建一頁(alias ${tab.alias},舊頁 ${existing ?? "無"} 將被取代)`);
      ids.push("<new>");
      continue;
    }

    // areas 或圖不同(或頁不存在)→ 只能新建:LINE 沒有更新 rich menu 的端點,也不能原地換圖
    const res = await apiSend("/richmenu", auth, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        size: { width: W, height: H },
        // ⚠️ LINE 強制要求 `selected` 欄位,不給會回 400
        // {"message":"must be specified","property":"selected"}
        selected: false,
        name: menuName(i, tab),
        chatBarText: "開啟服務選單",
        areas: desired,
      }),
    });
    const { richMenuId } = (await res.json()) as { richMenuId: string };
    await uploadContent(auth, richMenuId, images[i]);

    if (existing) {
      // alias 保留同一個 id,改指向新頁(使用者端 richmenuswitch 不用改)
      await apiSend(`/richmenu/alias/${tab.alias}`, auth, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ richMenuId }),
      });
      console.log(`[replace] ${tab.label} → ${richMenuId} (alias ${tab.alias} 已改指向,舊頁 ${existing} 待尾聲掃除)`);
    } else {
      await apiSend("/richmenu/alias", auth, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ richMenuAliasId: tab.alias, richMenuId }),
      });
      console.log(`[new]     ${tab.label} → ${richMenuId} (alias ${tab.alias} 已建立)`);
    }
    ids.push(richMenuId);
  }

  if (planOnly) {
    console.log(`[plan]    預設頁會設為第 1 頁(${TABS[0].label})`);
    const orphans = await findOrphans(auth, new Set(keepIds));
    if (orphans.length) {
      console.log(`[plan]    發布尾聲會掃除這些我們的舊頁/孤兒:${orphans.map((o) => `${o.richMenuId}(${o.name})`).join(", ")}`);
    }
    return;
  }

  // 預設頁 = 第 1 頁(使用者端看到的入口)
  await apiSend(`/user/all/richmenu/${ids[0]}`, auth, { method: "POST" });
  console.log(`Default rich menu → ${TABS[0].label} (${ids[0]}) ✅`);

  // 尾聲掃除:名稱是我們的格式、又不在最終頁面集合裡的,一律刪掉 ——
  // 包含這次被取代的舊頁,以及之前失敗執行留下的孤兒(例如 alias 已改指向、
  // 但預設頁還沒改設就中斷,留下的未上線新頁與無人指向的舊預設頁)。
  // 預設頁已在上一步改成 ids[0],掃除不會刪到正在顯示的頁;
  // 別人的頁名稱格式不同,永遠不在名單內。
  const orphans = await findOrphans(auth, new Set(ids));
  for (const o of orphans) {
    await apiSend(`/richmenu/${o.richMenuId}`, auth, { method: "DELETE" });
    console.log(`[cleanup] 孤兒頁 ${o.richMenuId}(${o.name})已刪除`);
  }
}

async function main(): Promise<void> {
  const images: Buffer[] = [];
  for (let i = 0; i < TABS.length; i++) images.push(await renderTab(i));
  TABS.forEach((tab, i) => {
    const p = join(ASSETS, `richmenu-${tab.key}.png`);
    writeFileSync(p, images[i]);
    console.log(`Rendered ${p} (${(images[i].length / 1024).toFixed(0)} KB)`);
  });

  if (process.env.APPLY === "1") {
    await publishRichMenus(images);
  } else {
    console.log("Preview only. Set APPLY=1 to publish the rich menu to LINE.");
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
