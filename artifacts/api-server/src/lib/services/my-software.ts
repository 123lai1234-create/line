// 我的電腦軟體清單(版主專屬):版主問「你知道我桌機的軟體嗎」時回
// Muse 實際盤點過的桌機/筆電軟體清單。靜態資料,來源是 2026-12 兩機
// 登錄檔+資料夾實查(免安裝版也列了);裝了新軟體要同步改這份。
// 只有版主本人能查(別人的電腦裝什麼是版主的個人資訊),閘門在 router
// 用 isAgentBridgeOwner 把關。一定要在本地腦 fallback 之前攔:腦沒有
// 這份清單,只會瞎猜或回「我還不太懂」(2027-01-02 版主實測)。

export interface SoftwareGroup {
  label: string;
  items: string[];
}

export const DESKTOP_GROUPS: SoftwareGroup[] = [
  { label: "🎨 3D／動畫", items: ["Maya 2027", "Blender 4.5.17＋5.2.6 LTS（免安裝）", "ZBrush 2024（免安裝，I 槽）", "Cinema 4D 2027", "Substance 3D 全套", "AccuRIG 2.1.1", "Sculta"] },
  { label: "🎬 影像／後製", items: ["Adobe 2027 全套（AE／PS／AI／PR）", "DaVinci Resolve", "Red Giant 全套", "Sapphire 2027.01", "Topaz Photo AI", "Topaz Gigapixel"] },
  { label: "🎵 音樂", items: ["FL Studio 2026", "Ableton Live 13 Beta", "Kontakt 音色庫"] },
  { label: "🤖 AI／其他", items: ["ComfyUI（D 槽）", "Ollama", "Deep-Live-Cam", "Voicebox"] },
];

export const LAPTOP_GROUPS: SoftwareGroup[] = [
  { label: "🎨 3D／影像", items: ["Maya 2027", "Substance 全套", "Cinema 4D 2027", "Adobe 2027 全套", "DaVinci Resolve", "Sapphire 2027", "Mocha Pro 2026.5.1", "Topaz Video AI", "Blender 4.5.14（免安裝）"] },
  { label: "🎵 音樂", items: ["FL Studio 2026", "Ableton Live 13 Beta"] },
  { label: "🤖 AI／開發", items: ["ComfyUI", "Unity 6000.7.1f1", "Voicebox", "Ollama", "Docker"] },
];

interface KnownSoftware {
  name: string;
  aliases: string[];
  desktop: boolean;
  laptop: boolean;
  note?: string;
}

// 常被問到的軟體:別名 → 兩台各有沒有。跟上面清單要一致。
const KNOWN: KnownSoftware[] = [
  { name: "Maya", aliases: ["maya"], desktop: true, laptop: true },
  { name: "Blender", aliases: ["blender"], desktop: true, laptop: true, note: "桌機 4.5.17＋5.2.6、筆電 4.5.14，都是免安裝版" },
  { name: "ZBrush", aliases: ["zbrush"], desktop: true, laptop: false, note: "2024 免安裝版在本體 I 槽，要用先複製到 C 槽" },
  { name: "Cinema 4D", aliases: ["cinema 4d", "cinema4d", "c4d"], desktop: true, laptop: true },
  { name: "Substance", aliases: ["substance"], desktop: true, laptop: true },
  { name: "Photoshop", aliases: ["photoshop", "ps"], desktop: true, laptop: true, note: "Adobe 2027 全套裡" },
  { name: "After Effects", aliases: ["after effects", "aftereffects"], desktop: true, laptop: true, note: "Adobe 2027 全套裡" },
  { name: "Premiere", aliases: ["premiere"], desktop: true, laptop: true, note: "Adobe 2027 全套裡" },
  { name: "Illustrator", aliases: ["illustrator"], desktop: true, laptop: true, note: "Adobe 2027 全套裡" },
  { name: "DaVinci Resolve", aliases: ["davinci", "達文西"], desktop: true, laptop: true },
  { name: "Red Giant", aliases: ["red giant", "redgiant"], desktop: true, laptop: false, note: "筆電只有 Trapcode" },
  { name: "Sapphire", aliases: ["sapphire"], desktop: true, laptop: true },
  { name: "Mocha Pro", aliases: ["mocha"], desktop: false, laptop: true, note: "筆電是 Adobe 外掛版 2026.5.1" },
  { name: "Topaz Video AI", aliases: ["topaz video"], desktop: false, laptop: true, note: "桌機只有安裝包在 E 槽、沒裝" },
  { name: "Topaz Photo AI", aliases: ["topaz photo", "gigapixel"], desktop: true, laptop: false },
  { name: "FL Studio", aliases: ["fl studio", "flstudio"], desktop: true, laptop: true },
  { name: "Ableton Live", aliases: ["ableton", "live 13"], desktop: true, laptop: true, note: "兩台都是 13 Beta" },
  { name: "Kontakt", aliases: ["kontakt"], desktop: true, laptop: false, note: "音色庫在桌機，筆電空間不夠沒整套複製" },
  { name: "ComfyUI", aliases: ["comfyui"], desktop: true, laptop: true, note: "桌機在 D 槽，兩台都是 0.45.0" },
  { name: "Unity", aliases: ["unity"], desktop: false, laptop: true, note: "6000.7.1f1 裝在筆電" },
  { name: "Ollama", aliases: ["ollama"], desktop: true, laptop: true },
  { name: "Voicebox", aliases: ["voicebox"], desktop: true, laptop: true },
  { name: "Sculta", aliases: ["sculta"], desktop: true, laptop: false },
  { name: "AccuRIG", aliases: ["accurig"], desktop: true, laptop: false, note: "第一次開啟要登入 Reallusion 帳號" },
  { name: "Docker", aliases: ["docker"], desktop: false, laptop: true },
];

export interface MySoftwareIntent {
  scope: "desktop" | "laptop" | "both";
  software?: KnownSoftware;
}

function findKnownSoftware(t: string): KnownSoftware | undefined {
  const low = t.toLowerCase();
  // 長別名優先,避免 "ps" 這種短別名誤吃("topaz photo" 要先於 "ps" 之類)。
  const sorted = [...KNOWN].sort((a, b) => Math.max(...b.aliases.map((x) => x.length)) - Math.max(...a.aliases.map((x) => x.length)));
  for (const sw of sorted) {
    for (const a of sw.aliases) {
      if (a === "ps") {
        if (/\bps\b/i.test(t)) return sw;
      } else if (low.includes(a)) {
        return sw;
      }
    }
  }
  return undefined;
}

// 認「問我的電腦裝了什麼」的句型:
//   ・機器詞(桌機/筆電/電腦/兩台) + 軟體詞(軟體/程式/工具/裝)
//   ・「有沒有裝 X」「有沒有 X」+ 已知軟體名
//   ・「你知道我桌機的軟體嗎」這類知道/清單問法
// 回 null 表示不是這個意圖,交給後面的路由。
export function parseMySoftwareIntent(raw: string): MySoftwareIntent | null {
  const t = raw.trim();
  if (!t) return null;
  const hasDesktop = /桌機|桌上型|主機/.test(t);
  const hasLaptop = /筆電|筆記型|筆記本|laptop/i.test(t);
  const hasMachine = hasDesktop || hasLaptop || /電腦|兩台|兩機/.test(t);
  const software = findKnownSoftware(t);
  const asksList = /軟體|程式|工具|清單|裝了|有裝|安裝|apps?/i.test(t);
  const asksKnown = /知道|有沒有|有裝|裝了|是不是有/.test(t);

  if (software && (hasMachine || asksKnown)) {
    return { scope: hasLaptop && !hasDesktop ? "laptop" : hasDesktop && !hasLaptop ? "desktop" : "both", software };
  }
  if (hasMachine && (asksList || asksKnown)) {
    return { scope: hasLaptop && !hasDesktop ? "laptop" : hasDesktop && !hasLaptop ? "desktop" : "both" };
  }
  return null;
}

function groupsText(title: string, groups: SoftwareGroup[]): string {
  const lines = [title];
  for (const g of groups) {
    lines.push("", g.label, ...g.items.map((i) => `・${i}`));
  }
  return lines.join("\n");
}

export function mySoftwareReply(intent: MySoftwareIntent): string {
  if (intent.software) {
    const sw = intent.software;
    const where =
      intent.scope === "desktop"
        ? sw.desktop
          ? "桌機有裝 ✅"
          : "桌機沒裝 ❌"
        : intent.scope === "laptop"
          ? sw.laptop
            ? "筆電有裝 ✅"
            : "筆電沒裝 ❌"
          : `${sw.name}：桌機${sw.desktop ? "有裝 ✅" : "沒裝 ❌"}、筆電${sw.laptop ? "有裝 ✅" : "沒裝 ❌"}`;
    const head = intent.scope === "both" ? where : `${sw.name}：${where}`;
    return sw.note ? `${head}\n（${sw.note}）` : head;
  }
  if (intent.scope === "desktop") return groupsText("🖥️ 你桌機（i7-11700／RTX 3070）裝的軟體：", DESKTOP_GROUPS);
  if (intent.scope === "laptop") return groupsText("💻 你筆電（MSI Katana 15／RTX 4060）裝的軟體：", LAPTOP_GROUPS);
  return [
    groupsText("🖥️ 桌機（i7-11700／RTX 3070）", DESKTOP_GROUPS),
    "",
    groupsText("💻 筆電（MSI Katana 15／RTX 4060）", LAPTOP_GROUPS),
    "",
    "想查某一套有沒有裝，直接問我「有沒有裝 Maya」也可以。",
  ].join("\n");
}
