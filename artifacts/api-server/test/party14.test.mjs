// 揪團 v30 修正（2026-12-31 站主實測兩問題）的測試：
//   node --test test/party14.test.mjs
// 覆蓋：
//  1. 票券 PNG 真的有文字——舊版字型用 CSS @font-face 內嵌（resvg 不吃）
//     ＋指向不存在的字型檔，正式環境無系統字型 → 文字全被略過、只剩
//     封面。改共用 party-og 的子集字型（fontFiles＋loadSystemFonts:false）
//     後，在本機也要能渲染出文字像素，且不同標題產出不同 bytes。
//  2. /g 頁 __TICKET__.ticket 與 og:image 走後端直連網址
//     （RENDER_EXTERNAL_URL）——donttalk.pages.dev 有登入牆會 302，
//     LINE 在站外抓圖永遠抓不到；給人點的 url 仍是公開站網域。
//  3. /g 分享退路：copyText 共用複製（clipboard→execCommand→失敗提示），
//     不再靜默。
//  4. v38：/party-admin 不再有「只看玩過」切換——玩過的由 server 端
//     （listScriptsCatalog）排除出選本器目錄，彙總帶 playedHidden 計數。
//  5. v38：/g 分享 sheet 的「LINE 群組」按鈕用 LINE 官方綠 #06C755。
// DB：刻意不設 DATABASE_URL，走 service 的 in-memory 退路。
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import zlib from "node:zlib";
import express from "express";
import cookieParser from "cookie-parser";
import { Router } from "express";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.NODE_ENV = "production";
process.env.ADMIN_PASSWORD = "test-admin-pw";
process.env.SESSION_SECRET = "test-secret";
process.env.OWNER_LINE_USER_ID = "U_OWNER_TEST";
process.env.LINE_CHANNEL_ACCESS_TOKEN = "test-token";
delete process.env.DATABASE_URL;
delete process.env.PARTY_LIFF_ID;
delete process.env.PUBLIC_BASE_URL;
// 票券/OG 圖的直連網址來源（assetBaseUrl 優先吃這個）
process.env.RENDER_EXTERNAL_URL = "https://backend.example.test";

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://api.line.me/")) return Response.json({});
  return realFetch(url, init);
};

const artifactDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundleDir = path.join(artifactDir, `.party14-test-dist-${process.pid}`);
const bundlePath = path.join(bundleDir, "bundle.mjs");
await fs.mkdir(bundleDir, { recursive: true });
await build({
  stdin: {
    contents:
      'export { default as partyRouter } from "./src/routes/party.ts";\n' +
      'export { default as partyAdminRouter } from "./src/routes/party-admin.ts";\n' +
      'export { default as authRouter } from "./src/routes/auth.ts";\n' +
      'export * as partyService from "./src/lib/services/party.ts";\n' +
      'export * as ticket from "./src/lib/services/party-ticket.ts";\n',
    resolveDir: artifactDir,
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundlePath,
  external: [
    "express",
    "cookie-parser",
    "drizzle-orm",
    "@workspace/db",
    "@resvg/resvg-js",
    "pino",
    "pino-http",
    "thread-stream",
  ],
  logLevel: "silent",
});

const mod = await import(pathToFileURL(bundlePath).href);
const { partyService, ticket } = mod;

let server;
let base;
let cookie = "";

before(async () => {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  const api = Router();
  api.use(mod.authRouter);
  api.use(mod.partyAdminRouter);
  app.use("/api", api);
  app.use(mod.partyRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await realFetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-admin-pw" }),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie") ?? "";
  assert.ok(cookie);
});

after(async () => {
  server?.close();
  await fs.rm(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  partyService.__resetPartyMemory();
});

// ── 最小 PNG 解碼（resvg 輸出 8-bit RGB/RGBA、非交錯） ─────────────
function decodePng(buf) {
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "PNG magic");
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString("ascii");
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8, "bit depth 8");
      colorType = data[9];
    }
    if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  assert.ok(colorType === 6 || colorType === 2, `colorType ${colorType}`);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const row = raw.subarray(p, p + stride);
    p += stride;
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = x >= bpp && prev ? prev[x - bpp] : 0;
      let v = row[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      cur[x] = v;
    }
  }
  return { width, height, bpp, data: out };
}

/** 數 (x0,y0)-(x1,y1) 區域內「不是票券底色 #241d33」的像素數。 */
function nonBgPixels(img, x0, y0, x1, y1) {
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * img.bpp;
      const d =
        Math.abs(img.data[i] - 0x24) +
        Math.abs(img.data[i + 1] - 0x1d) +
        Math.abs(img.data[i + 2] - 0x33);
      if (d > 60) n++;
    }
  }
  return n;
}

const TICKET_SAMPLE = {
  title: "侵門．他．who?",
  spec: "4 人本・恐怖",
  when: "1/9 週六 19:00",
  place: "台北-聚樂邦 Clubon",
  fee: "每人 1,000 元",
  host: "不說",
  subsidy: "",
  status: "招募中",
  statusSub: "還缺 3 位",
  coverUrl: "",
  full: false,
  cancelled: false,
  code: "testcode",
};

test("票券 PNG：文字真的渲染出來（標題＋內文＋存根區都有像素）", async () => {
  const png = await ticket.renderTicketPng(TICKET_SAMPLE);
  const img = decodePng(png);
  assert.equal(img.width, 1080);
  assert.equal(img.height, 405);
  // 標題帶（x 330–860, y 40–110）：舊 bug 時這裡是 0
  assert.ok(nonBgPixels(img, 330, 40, 860, 110) > 500, "標題區應有文字像素");
  // 內文區（時間/地點/費用）
  assert.ok(nonBgPixels(img, 330, 150, 860, 290) > 500, "內文區應有文字像素");
  // 存根區（狀態字，x 900–1060）
  assert.ok(nonBgPixels(img, 900, 150, 1060, 260) > 100, "存根區應有狀態文字像素");
});

test("票券 PNG：不同標題產出不同 bytes（不是同一張空殼圖）", async () => {
  const a = await ticket.renderTicketPng(TICKET_SAMPLE);
  const b = await ticket.renderTicketPng({ ...TICKET_SAMPLE, title: "龍宴" });
  assert.notDeepEqual(a, b);
});

test("票券 SVG：不再用 resvg 不吃的 @font-face 內嵌字型", () => {
  const svg = ticket.buildTicketSvg(TICKET_SAMPLE, "");
  assert.ok(!svg.includes("@font-face"), "SVG 不應含 @font-face");
  assert.ok(svg.includes("Noto Sans CJK TC"), "SVG 應指定子集字型 family");
});

const FUTURE = Date.now() + 7 * 24 * 3600 * 1000;

async function adminJson(urlPath, init = {}) {
  const res = await realFetch(`${base}${urlPath}`, {
    ...init,
    headers: { "content-type": "application/json", cookie, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function makeEvent(overrides = {}) {
  const res = await adminJson("/api/party-admin/events", {
    method: "POST",
    body: JSON.stringify({
      type: "larp",
      title: "龍宴",
      startsAt: FUTURE,
      city: "台北",
      venue: "宮月城",
      fee: 750,
      seatsTotal: 8,
      hostName: "不說",
      ...overrides,
    }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.event;
}

test("GET /ticket/:code.png：正式路由回有文字的 PNG", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/ticket/${ev.code}.png`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /image\/png/);
  const img = decodePng(Buffer.from(await res.arrayBuffer()));
  assert.ok(nonBgPixels(img, 330, 40, 860, 110) > 500, "路由產出的票券標題區應有文字");
});

test("/g 頁：票券圖與 OG 圖走後端直連網址，人點的網址維持公開站", async () => {
  const ev = await makeEvent();
  const res = await realFetch(`${base}/g/${ev.code}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  const ticketUrl = html.match(/\bticket: "([^"]+)"/)?.[1];
  assert.equal(
    ticketUrl,
    `https://backend.example.test/ticket/${ev.code}.png`,
    "__TICKET__.ticket 應為後端直連網址",
  );
  assert.ok(
    html.includes(`og:image" content="https://backend.example.test/og/${ev.code}.png`),
    "og:image 應為後端直連網址",
  );
  assert.ok(
    html.includes(`"url": "http://127.0.0.1:${server.address().port}/g/${ev.code}"`) ||
      html.includes(`/g/${ev.code}`),
    "給人點的團頁網址維持原公開網址邏輯",
  );
  // 分享退路不再靜默：共用 copyText 且失敗有提示
  assert.ok(html.includes("function copyText("), "/g 應有共用 copyText");
  assert.ok(html.includes("自動複製失敗"), "複製失敗應給提示而不是吞掉");
  // v38：分享 sheet 的「LINE 群組」按鈕用 LINE 官方綠
  assert.ok(html.includes("#06C755"), "/g 分享 sheet 應有 LINE 綠 #06C755 樣式");
  assert.ok(html.includes("#shLine"), "LINE 綠應套在 #shLine 按鈕上");
});

test("/party-admin：舊 playedOnly 切換已移除，彙總行顯示已隱藏本數（v46 改版見 party28）", async () => {
  const res = await realFetch(`${base}/party-admin`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(!html.includes('id="playedOnly"'), "管理頁不應再有舊 playedOnly 切換");
  // v46（2026-12-31 站主要求）：玩過篩選以 playedSel 下拉加回（含
  // 「只看玩過」選項），預設仍是未玩過；細節斷言在 party28。
  assert.ok(html.includes('id="playedSel"'), "管理頁應有 v46 的 playedSel 玩過篩選");
  assert.ok(html.includes("playedHidden"), "彙總行應讀 summary.playedHidden 顯示隱藏本數");
});

test("/api/party-admin/scripts：玩過的本被 server 端排除、playedHidden 計數", async () => {
  // reset 後目錄為空是測試既定語意（見 service 註解），自己建兩筆
  // 對得到靜態標記的劇本：一筆逃脫吧 played、一筆劇點 spotPlayed。
  const mk = async (body) => {
    const r = await adminJson("/api/party-admin/scripts", {
      method: "POST",
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  };
  await mk({ name: "INSANE", players: 4, genres: "", kind: "escape", city: "", studio: "夢遊王國" });
  await mk({ name: "松鼠一敗塗地", players: 6, genres: "", kind: "larp", city: "", studio: "劇光燈 Spotlight" });

  const esc = await adminJson("/api/party-admin/scripts?kind=escape");
  assert.equal(esc.status, 200);
  assert.ok(
    !(esc.body.scripts ?? []).some((s) => s.name === "INSANE"),
    "玩過的 INSANE 不應進選本器目錄",
  );
  assert.ok((esc.body.summary?.playedHidden ?? 0) >= 1, "escape 的 playedHidden 應至少 1");

  const larp = await adminJson("/api/party-admin/scripts?kind=larp");
  assert.equal(larp.status, 200);
  assert.ok(
    !(larp.body.scripts ?? []).some((s) => s.name === "松鼠一敗塗地"),
    "玩過的松鼠一敗塗地 不應進選本器目錄",
  );
  assert.ok((larp.body.summary?.playedHidden ?? 0) >= 1, "larp 的 playedHidden 應至少 1");
});
