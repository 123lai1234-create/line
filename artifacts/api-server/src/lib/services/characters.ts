// characters.ts — LINE 人偶卡片:六隻 3D 角色的 Flex 輪播 + 單隻介紹 + 開場大圖。
//
// 第 1 項:主選單「🎭 人偶」→ 六隻輪播(charactersCarousel)、點一隻看介紹(characterDetail)。
// 第 2 項:加好友 follow 事件的開場大圖(charactersWelcome)——香菇柯基大圖 hero,
//         點圖或按鈕都進六隻輪播;跟在主選單、即時快報之前送出。
// 第 3 項:Rich menu 人偶頁(bot-dolls)——六隻人偶 3×2,點一隻進介紹(s=char&id=<id>)。
//
// 圖片是網站的角色渲染圖(跟 3D 頁、右下角浮動人偶同一批角色,800x800)。
// ⚠️ 圖片網址必須是機器人自己托管的 <PUBLIC_URL>/characters/<id>.png:
// 原圖在主站 astro/public/images/characters/,但主站全站被 Google 登入
// 閘門擋住(未登入 302 到 /login),vercel.app 又回 404,LINE 伺服器兩邊
// 都抓不到圖、人偶卡長期破圖(2026-12-24 查實)。修法照 loading51 模式:
// 六張圖複製進 artifacts/api-server/data/characters/ 隨 Docker 帶上線,
// app.ts 掛 /characters 靜態路由公開給 LINE 匿名抓圖。
// 「去網站看 3D」按鈕是給人點的連結,不受影響,維持原網站網址。
import { type LineMessage } from "./flex";

export interface Character {
  id: string;
  name: string;
  emoji: string;
  tagline: string;
  desc: string;
  stats: string;
}

const CHARACTERS: Character[] = [
  {
    id: "corgi",
    name: "香菇柯基",
    emoji: "🍄",
    tagline: "網站吉祥物，戴菇帽的柯基",
    desc: "網站的招牌吉祥物。棕色菇帽、白色身體，吐著舌頭、右前爪舉起，3D 頁和右下角浮動人偶都是牠。",
    stats: "TRELLIS.2 · 131 K 三角面 · 3.6 MB",
  },
  {
    id: "robot",
    name: "綠機器人",
    emoji: "🤖",
    tagline: "軍綠裝甲，單顆青藍大眼",
    desc: "軍綠裝甲機器人。單顆青藍大眼、胸口三條通風口、黑色關節，站得直挺挺。",
    stats: "Blender 程序化 · 186 K 三角面 · 0.6 MB",
  },
  {
    id: "philosopher",
    name: "哲學家",
    emoji: "🧙",
    tagline: "白髮白鬍，月桂冠老者",
    desc: "白髮白鬍的老哲學家。白袍藍腰帶、頭戴月桂冠，左手持卷軸、右手持法杖。",
    stats: "Blender 程序化 · 147 K 三角面 · 0.6 MB",
  },
  {
    id: "cat",
    name: "黑貓",
    emoji: "🐈⬛",
    tagline: "黃眼粉鼻，雙臂交叉",
    desc: "黑貓。黃色直瞳眼睛、粉紅鼻子、白色鬍鬚，雙臂交叉、尾巴在身後。",
    stats: "Blender 程序化 · 49.6 K 三角面 · 0.2 MB",
  },
  {
    id: "crystal",
    name: "水晶怪",
    emoji: "💎",
    tagline: "淺藍多面體小怪",
    desc: "淺藍多面體小怪。黑色圓眼睛、微笑小嘴，有手臂和雙腿，六隻裡最小、最輕的一隻。",
    stats: "Blender 程序化 · 3.3 K 三角面 · 39 KB",
  },
  {
    id: "pig",
    name: "小豬",
    emoji: "🐷",
    tagline: "粉紅身體，橢圓豬鼻垂耳捲尾",
    desc: "粉紅身體、橢圓豬鼻、垂耳捲尾的小豬，黑珠眼睛帶白高光，六隻裡最新加入的一隻。",
    stats: "Blender 程序化 · 55.9 K 三角面 · 0.2 MB",
  },
];

// 圖片 base 一律用機器人自己的公開網址(PUBLIC_URL,render.yaml 已設定);
// websiteUrl 參數是主站網址,只剩簽名相容用途,圖片不能再指回主站
// (理由見檔頭)。PUBLIC_URL 沒設定時退回正式服務網址,不退回主站。
export function charImageUrl(_websiteUrl: string, id: string): string {
  const base = (process.env.PUBLIC_URL || "https://line-bot-api-sxhz.onrender.com").replace(/\/$/, "");
  return `${base}/characters/${id}.png`;
}

// 單隻輪播卡:大圖 hero + 名字 + 一句話,點圖或按鈕都進介紹。
function charBubble(c: Character, websiteUrl: string): LineMessage {
  const detail: Record<string, unknown> = {
    type: "postback",
    label: c.name,
    data: `s=char&id=${c.id}`,
    displayText: `看${c.name}的介紹`,
  };
  return {
    type: "bubble",
    size: "kilo",
    hero: {
      type: "image",
      url: charImageUrl(websiteUrl, c.id),
      size: "full",
      aspectRatio: "1:1",
      aspectMode: "cover",
      action: detail,
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "18px",
      spacing: "none",
      contents: [
        { type: "text", text: `${c.emoji} ${c.name}`, size: "lg", weight: "bold", color: "#0F172A", wrap: true },
        { type: "text", text: c.tagline, size: "xs", color: "#64748B", wrap: true, margin: "sm" },
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      paddingTop: "0px",
      contents: [
        {
          type: "button",
          style: "primary",
          color: "#0F172A",
          action: { ...detail, label: "看介紹" },
        },
      ],
    },
  };
}

// 開場大圖:加好友時的第一則訊息。香菇柯基(網站吉祥物)大圖 hero,
// 點圖或按鈕都進五隻輪播;複用第 1 項的圖片與 flex 樣式,不另畫圖。
export function charactersWelcome(websiteUrl: string): LineMessage[] {
  const mascot = CHARACTERS[0]; // 香菇柯基
  const toCarousel: Record<string, unknown> = {
    type: "postback",
    label: "認識五隻人偶",
    data: "s=char",
    displayText: "人偶",
  };
  return [
    {
      type: "flex",
      altText: "人偶・香菇柯基來打招呼",
      contents: {
        type: "bubble",
        size: "mega",
        hero: {
          type: "image",
          url: charImageUrl(websiteUrl, mascot.id),
          size: "full",
          aspectRatio: "1:1",
          aspectMode: "cover",
          action: toCarousel,
        },
        body: {
          type: "box",
          layout: "vertical",
          paddingAll: "20px",
          spacing: "none",
          contents: [
            { type: "text", text: "🎭 六隻人偶在這裡等你", size: "xl", weight: "bold", color: "#0F172A", wrap: true },
            { type: "text", text: "香菇柯基帶著五位朋友來打招呼，點圖片或按鈕，認識六隻 3D 角色。", size: "sm", color: "#64748B", margin: "sm", wrap: true },
          ],
        },
        footer: {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          contents: [
            {
              type: "button",
              style: "primary",
              color: "#0F172A",
              action: toCarousel,
            },
          ],
        },
      },
    },
  ];
}

// 五隻輪播:左右滑著看,點一隻進介紹。
export function charactersCarousel(websiteUrl: string): LineMessage[] {
  return [
    {
      type: "flex",
      altText: "人偶・六隻 3D 角色",
      contents: { type: "carousel", contents: CHARACTERS.map((c) => charBubble(c, websiteUrl)) },
    },
  ];
}

// 單隻介紹卡:大圖 + 介紹 + 數據,底部回輪播 / 去網站看 3D。
export function characterDetail(id: string, websiteUrl: string): LineMessage[] {
  const c = CHARACTERS.find((x) => x.id === id);
  if (!c) return charactersCarousel(websiteUrl);
  const bubble: LineMessage = {
    type: "bubble",
    size: "mega",
    hero: {
      type: "image",
      url: charImageUrl(websiteUrl, c.id),
      size: "full",
      aspectRatio: "1:1",
      aspectMode: "cover",
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "20px",
      spacing: "none",
      contents: [
        { type: "text", text: "CHARACTERS", size: "xs", weight: "bold", color: "#94A3B8" },
        { type: "text", text: `${c.emoji} ${c.name}`, size: "xl", weight: "bold", color: "#0F172A", margin: "md", wrap: true },
        { type: "text", text: c.desc, size: "sm", color: "#64748B", margin: "sm", wrap: true },
        { type: "text", text: c.stats, size: "xxs", color: "#94A3B8", margin: "md", wrap: true },
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "12px",
      spacing: "sm",
      contents: [
        {
          type: "button",
          style: "primary",
          color: "#0F172A",
          action: { type: "postback", label: "看其他人偶", data: "s=char", displayText: "看其他人偶" },
        },
        {
          type: "button",
          style: "link",
          action: { type: "uri", label: "去網站看 3D", uri: "https://donttalk.vercel.app/3d-mascot" },
        },
      ],
    },
  };
  return [
    {
      type: "flex",
      altText: `${c.emoji} ${c.name}・人偶介紹`,
      contents: bubble,
    },
  ];
}
