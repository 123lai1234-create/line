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
// 2026-12-29 補送圖片訊息:Flex hero 設 animated:true 在使用者手機的
// LINE 上仍只顯示靜幀(實測回報「角色不會動」),所以 randomLoadingCard
// 在 Flex 卡之外再補一則獨立的 image 訊息(指向同一張 APNG)——
// 聊天室裡的圖片訊息會播 APNG,角色就動得起來。Flex 卡保留當文字
// 說明,順序是先卡後圖(動畫圖落最下面,等待時視線停在最新訊息)。
// 補圖前會檢查實檔真的是 APNG(找 acTL chunk);不是 APNG 就不補,
// 避免多送一張重複的靜圖。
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

export interface LoadingCardOptions {
  /** 該角色圖檔是否為 APNG 的判斷(測試注入用);預設查實檔。 */
  isAnimated?: (id: string) => boolean;
}

// 隨機挑一隻角色,組「處理中」訊息:Flex 卡(文字說明)+ APNG 時
// 補一則獨立圖片訊息(見檔頭 2026-12-29 說明)。
// baseUrl 是機器人自己的公開網址(PUBLIC_URL),圖片由機器人托管。
// rng 可注入(測試用),預設 Math.random;回傳值 clamp 在名單範圍內,
// rng() === 1 這種邊界也不會抽出 undefined。
export function randomLoadingCard(
  baseUrl: string,
  rng: () => number = Math.random,
  opts: LoadingCardOptions = {},
): LineMessage[] {
  const idx = Math.min(Math.floor(rng() * CHARACTERS_51.length), CHARACTERS_51.length - 1);
  const c = CHARACTERS_51[Math.max(idx, 0)];
  const title = `${c.name} 正在努力處理中…`;
  const imageUrl = loadingImageUrl(baseUrl, c.id);
  const messages: LineMessage[] = [
    {
      type: "flex",
      altText: title,
      contents: {
        type: "bubble",
        size: "kilo",
        hero: {
          type: "image",
          url: imageUrl,
          size: "full",
          aspectRatio: "1:1",
          aspectMode: "cover",
          // APNG 動畫開關:沒設 true 就算圖是動畫版也只會顯示第一幀。
          animated: true,
        },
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
  // Flex 內嵌圖在部分 LINE 版本不播動畫 → 補一則獨立圖片訊息,
  // 聊天室的圖片訊息會播 APNG。圖檔不是 APNG 就不補(補了也不動)。
  if ((opts.isAnimated ?? isLoadingAnimApng)(c.id)) {
    messages.push({
      type: "image",
      originalContentUrl: imageUrl,
      previewImageUrl: imageUrl,
    });
  }
  return messages;
}
