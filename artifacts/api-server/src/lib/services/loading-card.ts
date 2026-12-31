// loading-card.ts — LINE 隨機角色 loading 卡(51 隻像素角色)。
//
// 背景:LINE 官方 chat loading 動畫(startChatLoading)不能自訂圖,
// 使用者希望等待時看到的是自己的角色。改法:請求處理超過 2.5 秒
// (line-webhook.ts 的 LOADING_CARD_DELAY_MS)時,先用 replyToken 秒送
// 這張卡告訴使用者「有人在處理了」,真正的答案完成後改走 push 送出。
// 處理快的請求不送卡、照舊 reply,不多花 push 額度。
//
// 名單照 ddd repo frontend/scripts/chatbot-main.js 的 PIXEL_GUESTS
// (id → 中文名);該名單實際有 52 筆(系列名叫「51 隻」,名單含
// boy 可愛男孩共 52 隻),這裡全數收錄,與名單逐筆一致。
//
// 圖片由機器人自己托管(正面站立像素圖,奶油色底 320×320):
//   <PUBLIC_URL>/loading51-anim/<id>.png(APNG 動畫版,hero 設 animated:true)
// 動畫版是 tools/make-loading-anim.py 以 data/loading51/ 靜態圖逐幀合成的:
// 角色上下彈跳 + 底部「正在努力處理中…」跑馬燈帶。LINE 規格:animated 圖
// 超過 300KB 就不播放,產出逐張 ≤280KB(實測最大約 120KB)。
// 素材放 artifacts/api-server/data/loading51-anim/(Docker 會把 data/ 整包
// 帶進 runtime image),app.ts 以 express.static 對外。靜態版 data/loading51/
// 與 /loading51 路由保留不刪,當退路。
// ⚠️ 不要改放主站:主站全站(含圖片)被 Google 登入閘門擋住,
// 未登入請求一律 302 到 /login/,LINE 伺服器抓不到圖、卡片會破圖;
// vercel.app 對未登入請求則是 404(2026-12-23 實測兩邊都不通)。
//
// 2026-12-29 補送圖片訊息(已於同日晚間實機驗收後撤除):原本以為
// 「聊天室裡的圖片訊息會播 APNG」,在 Flex 卡之外再補一則指向同一張
// APNG 的獨立 image 訊息;使用者實機回報該則圖片訊息顯示為破圖
// (LINE 圖片訊息不收 APNG,同網址的 Flex hero 卻正常顯示)。
// 結論:等待卡只送 Flex 一則,不要再補 APNG 圖片訊息。
// isLoadingAnimApng / pngBufferIsApng 保留,供日後改走其他動畫形式
// (例如短影片訊息)時判斷素材用。
//
// 2026-12-31 十種風格納入:使用者指示「除了點陣圖風格也可以有別的
// 風格」。51 隻的十種風格整批(原始Q版/3D卡通/手繪水彩/日系動漫/
// 黏土手作/像素風/手繪線稿/賽璐璐美式/3D擬真/國風水墨)是平面卡圖
// (592×804 WebP),已用 tools/make-loading-styles.py 轉 JPEG 托管在
// data/loading51-styles/<id>-sNN.jpg + manifest.json(52 隻×10 全齊)。
// 選圖邏輯:先抽角色、再從「像素 APNG + 該角色 manifest 有的風格」
// 裡均勻抽一個變體;manifest 讀不到就自動退回只有像素版(不硬湊)。
// 風格圖是靜態圖:hero 不設 animated、aspectRatio 用卡圖的 3:4;
// 像素版維持 1:1 + animated:true + 彈跳/跑馬燈 APNG,原樣不動。
// 風格圖不做 APNG:AI 繪圖壓 APNG 會遠超 LINE 動畫 300KB 上限,
// 且 Flex 內 APNG 在使用者手機本來就不播(2026-12-29 實測)。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type LineMessage } from "./flex";

export interface LoadingCharacter {
  id: string;
  name: string;
}

export const CHARACTERS_51: LoadingCharacter[] = [
  { id: "arsonist", name: "縱火犯" },
  { id: "ashen", name: "阿燼" },
  { id: "assassin", name: "刺客" },
  { id: "bartender", name: "飲品師" },
  { id: "berserker", name: "狂戰士" },
  { id: "bodyguard", name: "保鑣" },
  { id: "bomb", name: "橡膠人" },
  { id: "boss", name: "黑社會老大" },
  { id: "butcher", name: "屠夫" },
  { id: "chef", name: "廚師" },
  { id: "chemist", name: "化學家" },
  { id: "climber", name: "攀岩者" },
  { id: "courier", name: "郵差" },
  { id: "detective", name: "私家偵探" },
  { id: "diver", name: "潛水員" },
  { id: "exorcist", name: "還魂師" },
  { id: "fatty", name: "肥宅" },
  { id: "fatty2", name: "肥宅二號" },
  { id: "gambler", name: "賭徒" },
  { id: "geneFreak", name: "基因怪人" },
  { id: "gourmet", name: "老饕" },
  { id: "hacker", name: "黑客" },
  { id: "herbalist", name: "草藥師" },
  { id: "hunter", name: "獵人" },
  { id: "janitor", name: "清潔工" },
  { id: "leader", name: "團長" },
  { id: "lucky", name: "幸運兒" },
  { id: "medic", name: "醫官" },
  { id: "merc", name: "雇傭兵" },
  { id: "miner", name: "礦工" },
  { id: "paramedic", name: "急救員" },
  { id: "qing", name: "晴" },
  { id: "runner", name: "馬拉松跑者" },
  { id: "scavenger", name: "拾荒者" },
  { id: "sentinel", name: "哨兵" },
  { id: "shade", name: "暗影使者" },
  { id: "sniper", name: "狙擊手" },
  { id: "survivor", name: "求生教官" },
  { id: "tamer", name: "馴獸師" },
  { id: "trucker", name: "貨車司機" },
  { id: "tycoon", name: "富豪" },
  { id: "vampire", name: "吸血鬼" },
  { id: "veteran", name: "鐵血老兵" },
  { id: "witch", name: "女巫" },
  { id: "mediocre", name: "庸才" },
  { id: "chair", name: "斷腿椅子" },
  { id: "locker", name: "空的鐵櫃" },
  { id: "quilt", name: "發霉棉被" },
  { id: "sock", name: "一雙襪子" },
  { id: "tin", name: "過期罐頭" },
  { id: "torch", name: "壞掉的手電筒" },
  { id: "boy", name: "可愛男孩" },
];

function loadingImageUrl(baseUrl: string, id: string): string {
  const base = (baseUrl || "https://line-bot-api-sxhz.onrender.com").replace(/\/$/, "");
  return `${base}/loading51-anim/${id}.png`;
}

function loadingStyleImageUrl(baseUrl: string, id: string, style: string): string {
  const base = (baseUrl || "https://line-bot-api-sxhz.onrender.com").replace(/\/$/, "");
  return `${base}/loading51-styles/${id}-s${style}.jpg`;
}

// ── 十種風格 manifest ─────────────────────────────────────────────
// data/loading51-styles/manifest.json 由 tools/make-loading-styles.py
// 產出:{ "<charId>": ["01", ..., "10"] },只列真的有圖的組合。
// 目錄解析比照 ANIM_DIR_CANDIDATES;讀不到/壞掉一律當「沒有風格圖」,
// 等待卡退回像素版,不讓選圖邏輯因為缺檔出事。
const STYLE_DIR_CANDIDATES = (() => {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  return [
    path.resolve(moduleDir, "../../../data/loading51-styles"),
    path.resolve(moduleDir, "../../data/loading51-styles"),
    path.resolve(moduleDir, "../data/loading51-styles"),
    path.resolve(process.cwd(), "data/loading51-styles"),
  ];
})();

let styleManifestCache: Record<string, string[]> | undefined;
export function loadingStyleManifest(): Record<string, string[]> {
  if (styleManifestCache !== undefined) return styleManifestCache;
  const manifest: Record<string, string[]> = {};
  const dir = STYLE_DIR_CANDIDATES.find((p) => fs.existsSync(p));
  if (dir) {
    try {
      const parsed: unknown = JSON.parse(
        fs.readFileSync(path.join(dir, "manifest.json"), "utf-8"),
      );
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [id, styles] of Object.entries(parsed)) {
          if (Array.isArray(styles)) {
            manifest[id] = styles.filter(
              (s): s is string => typeof s === "string" && /^[0-9]{2}$/.test(s),
            );
          }
        }
      }
    } catch {
      // manifest 壞掉就當沒有風格圖,不要讓等待卡跟著壞。
    }
  }
  styleManifestCache = manifest;
  return manifest;
}

export interface LoadingCardOptions {
  /** 測試注入:charId → 風格編號清單;預設讀 data 裡的 manifest。 */
  styles?: Record<string, string[]>;
}

// ── APNG 實檔檢查 ────────────────────────────────────────────────
// data/loading51-anim/ 的位置比照 app.ts 的候選路徑:dev 時本檔在
// src/lib/services/(往上三層到 api-server),打包後在 dist/(往上
// 兩層);再加 cwd 候選(Render 以 api-server 為工作目錄啟動)。
// 找不到目錄或讀檔失敗一律視為「不是 APNG」→ 只送 Flex,不硬補圖。
const ANIM_DIR_CANDIDATES = (() => {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  return [
    path.resolve(moduleDir, "../../../data/loading51-anim"),
    path.resolve(moduleDir, "../../data/loading51-anim"),
    path.resolve(moduleDir, "../data/loading51-anim"),
    path.resolve(process.cwd(), "data/loading51-anim"),
  ];
})();

let animDirCache: string | null | undefined;
function loadingAnimDir(): string | null {
  if (animDirCache === undefined) {
    animDirCache = ANIM_DIR_CANDIDATES.find((p) => fs.existsSync(p)) ?? null;
  }
  return animDirCache;
}

/** PNG 內容是否為 APNG(有 acTL 動畫控制 chunk)。 */
export function pngBufferIsApng(buf: Buffer): boolean {
  return buf.indexOf("acTL") >= 0;
}

const apngCache = new Map<string, boolean>();

/** 該角色的托管圖檔實際上是不是 APNG(結果快取,圖檔運行中不會變)。 */
export function isLoadingAnimApng(id: string): boolean {
  const cached = apngCache.get(id);
  if (cached !== undefined) return cached;
  let result = false;
  const dir = loadingAnimDir();
  if (dir) {
    try {
      result = pngBufferIsApng(fs.readFileSync(path.join(dir, `${id}.png`)));
    } catch {
      result = false;
    }
  }
  apngCache.set(id, result);
  return result;
}

// 隨機挑一隻角色,組「處理中」訊息:只送 Flex 卡一則(補送 APNG
// 圖片訊息會變破圖,見檔頭 2026-12-29 說明)。
// baseUrl 是機器人自己的公開網址(PUBLIC_URL),圖片由機器人托管。
// rng 可注入(測試用),預設 Math.random;會呼叫兩次(先抽角色、再抽
// 變體),回傳值都 clamp 在範圍內,rng() === 1 這種邊界也不會抽出
// undefined。變體第 0 個永遠是像素 APNG,其後接該角色 manifest 有
// 的十種風格(缺哪種就少哪種),均勻抽選。
export function randomLoadingCard(
  baseUrl: string,
  rng: () => number = Math.random,
  opts: LoadingCardOptions = {},
): LineMessage[] {
  const idx = Math.min(Math.floor(rng() * CHARACTERS_51.length), CHARACTERS_51.length - 1);
  const c = CHARACTERS_51[Math.max(idx, 0)];
  const title = `${c.name} 正在努力處理中…`;
  const styles = (opts.styles ?? loadingStyleManifest())[c.id] ?? [];
  const variantCount = 1 + styles.length;
  const vIdx = Math.min(Math.floor(rng() * variantCount), variantCount - 1);
  const variant = Math.max(vIdx, 0);
  const hero: Record<string, unknown> =
    variant === 0
      ? {
          type: "image",
          url: loadingImageUrl(baseUrl, c.id),
          size: "full",
          aspectRatio: "1:1",
          aspectMode: "cover",
          // APNG 動畫開關:沒設 true 就算圖是動畫版也只會顯示第一幀。
          animated: true,
        }
      : {
          type: "image",
          url: loadingStyleImageUrl(baseUrl, c.id, styles[variant - 1]),
          size: "full",
          // 風格卡圖是 592×804(約 3:4),照原比例顯示才不會裁掉
          // 上方的風格名橫幅;靜態圖不設 animated。
          aspectRatio: "3:4",
          aspectMode: "cover",
        };
  const messages: LineMessage[] = [
    {
      type: "flex",
      altText: title,
      contents: {
        type: "bubble",
        size: "kilo",
        hero,
        body: {
          type: "box",
          layout: "vertical",
          paddingAll: "18px",
          spacing: "none",
          contents: [
            { type: "text", text: title, size: "lg", weight: "bold", color: "#0F172A", wrap: true },
            { type: "text", text: "馬上就好，請稍等一下", size: "xs", color: "#64748B", wrap: true, margin: "sm" },
          ],
        },
      },
    },
  ];
  return messages;
}
