import { randomUUID, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { PARTY_SCRIPT_SEEDS_WEB, PARTY_VENUE_SEEDS_WEB } from "./party-seed-data";
import { PARTY_SCRIPT_ENRICH, PARTY_ESCAPE_ENRICH, PARTY_VENUE_ENRICH } from "./party-enrich-data";
import { PARTY_PLAYED_META, PARTY_PLAYED_MARKS } from "./party-played-data";
import { PARTY_SPOT_META, PARTY_SPOT_MARKS } from "./party-spot-data";
import { PARTY_ESCAPE_TYPE_MARKS } from "./party-escape-types-data";
import { PARTY_ESCAPE_PRICE_MARKS } from "./party-escape-prices-data";
import {
  PARTY_FIRM_META,
  PARTY_FIRMS,
  PARTY_FIRM_RATING_MARKS,
  type PartyFirm,
} from "./party-firms-data";

/** v5 種子形狀（手寫種子與抓取種子共用；抓取種子在 party-seed-data.ts）。 */
export interface PartyScriptSeed {
  name: string;
  players: number;
  genres: string;
  kind: "larp" | "escape";
  city: string;
  studio: string;
  source?: string;
  /** v8：遊戲時長文字（例「約 5 小時」），抓取補植才有 */
  durationText?: string;
  /** v8：男性角色數，0 = 未標示 */
  male?: number;
  /** v8：女性角色數，0 = 未標示 */
  female?: number;
  /** v8：劇本簡介（來源站官方簡介欄原文） */
  intro?: string;
  /** v5：封面圖原始網址（抓取種子才有；只存參照，不轉存圖檔本體到 repo） */
  coverUrl?: string;
  /** v5：封面圖本機存檔相對路徑（~/workspace/party-system/covers/…，備份用） */
  coverFile?: string;
}

export interface PartyVenueSeed {
  name: string;
  city: string;
  kind: PartyVenueKind;
  district: string;
  address: string;
  source: string;
  /** v10：店家/私團；未給時以名稱含「私團」推斷 */
  orgType?: "store" | "private";
}

/** v10：私團推斷——名稱含「私團」視為主揪私團，其餘為店家。 */
export function inferVenueOrgType(name: string): "store" | "private" {
  return name.includes("私團") ? "private" : "store";
}

// ════════════════════════════════════════════════════════════════════════
// 揪團系統 v1（仿 que1go／缺一角）
// ────────────────────────────────────────────────────────────────────────
// 每團一個公開頁 /g/:code（OG 卡片給 LINE 預覽）、LIFF 一鍵加入、
// 主揪用既有 admin session 在 /party-admin 管理。
//
// 儲存：新表 party_events / party_joins，機制比照 mt5-quotes.ts /
// mt5-alerts.ts —— @workspace/db 在 DATABASE_URL 未設定時載入期會
// throw，所以動態 import 推遲爆炸點；懶建表（CREATE TABLE IF NOT
// EXISTS）不走 drizzle migration；DB 不可用退回 in-memory
// （重啟遺失，可接受）。時間一律 epoch ms（bigint）。
//
// 權限：公開頁與加入 API 不需登入（加入靠 LIFF 傳來的 LINE 身分，
// v1 信任前端傳值、僅做欄位驗證）；管理 API 走 routes 層的
// requireAuth（既有 admin session cookie），本 service 不管 auth。
//
// log 規矩：services 層不 import pino，用 console.warn 打一行 JSON。
// ════════════════════════════════════════════════════════════════════════

/** v26：新增 cancelled——取消整團改「歸檔」不刪除（對照缺一角錄影：
 * 取消後移到「以前的團」標已取消），與 closed（截止報名、團還在收尾）分開。 */
export type PartyEventStatus = "open" | "closed" | "cancelled";

/** v2 分類：larp = 劇本殺、escape = 密室逃脫（仿 que1go 兩大分類）。
 * v66：新增 other = 其他局（站主 2027-01-01 晚要求：揪團不只劇本/密室，
 * 他想自己開各種局）——不綁店家/劇本目錄，標題與地點自由填。 */
export type PartyEventType = "larp" | "escape" | "other";

export const PARTY_TYPE_LABELS: Record<PartyEventType, string> = {
  larp: "劇本殺",
  escape: "密室逃脫",
  other: "其他局",
};

/** 開團表單給的常用城市（city 本身是自由文字，這只是建議清單）。 */
export const COMMON_CITIES = [
  "台北",
  "新北",
  "桃園",
  "台中",
  "台南",
  "高雄",
  "基隆",
  "新竹",
  "嘉義",
  "其他",
];

/**
 * v5：場地改存 party_venues 表（管理頁可新增/刪除，開團下拉依
 * 地區＋類型動態查）。PARTY_VENUES 常數保留兩個用途：
 *  1. party_venues 表第一次建立且為空時的種子來源；
 *  2. 管理頁 HTML 的靜態初始下拉（JS 載入後會被 API 結果取代），
 *     也是 API/DB 不可用時頁面上的退路清單。
 * venue 本身仍是自由文字，下拉之外可選「自訂」手填。
 */
export const PARTY_VENUES: { name: string; city: string }[] = [
  { name: "謀殺衛斯理天祥館", city: "台北" },
  { name: "優雅謀殺工作室", city: "台北" },
  { name: "常望火劇本工作室", city: "台北" },
];

/** v5：場地適用類型（both = 劇本殺/密室都接）。 */
export type PartyVenueKind = "larp" | "escape" | "both";

export interface PartyVenue {
  id: string;
  name: string;
  /** 城市（場地必有城市，不像劇本可不限） */
  city: string;
  kind: PartyVenueKind;
  /** v5：行政區（抓取種子才有，例「中山區」），手寫場地留空 */
  district: string;
  /** v5：地址（抓取種子才有），手寫場地留空 */
  address: string;
  /** v5：資料來源標記（例「Larpedia」「逃脫吧」），手寫資料留空 */
  source: string;
  /** v10：店家 store / 私團 private（私團＝主揪自訂、無固定店面） */
  orgType: "store" | "private";
  createdAt: number;
}

// ── v4：劇本目錄（開團第一步點選用） ────────────────────────────

export interface PartyScript {
  id: string;
  /** 劇本名／密室主題名 */
  name: string;
  /** 人數（幾人本），0 = 未標示 */
  players: number;
  /** 類型字串，例「推理」「情感・歡樂・現代」 */
  genres: string;
  /** v5：分類（larp 劇本／escape 密室主題），舊資料一律 larp。
   * v66：目錄只有這兩類（其他局不進目錄），不用 PartyEventType。 */
  kind: "larp" | "escape";
  /** v5：城市，"" = 不限地區（任何地區都列出） */
  city: string;
  /** v5：店家/工作室名，"" = 未指定；選到帶 studio 的劇本會自動帶入地點 */
  studio: string;
  /** v5：資料來源標記（例「Larpedia」「逃脫吧」），手寫資料留空 */
  source: string;
  /** v5：封面圖原始網址（來源站 CDN），"" = 無；顯示面有值才出圖，失敗退回文字磚 */
  coverUrl: string;
  /** v5：封面圖本機存檔相對路徑（備份；站上顯示先用 coverUrl），"" = 未存檔 */
  coverFile: string;
  /** v8：遊戲時長文字（例「約 5 小時」），"" = 未標示（對照缺一角劇本頁） */
  durationText: string;
  /** v8：男性角色數，0 = 未標示 */
  male: number;
  /** v8：女性角色數，0 = 未標示 */
  female: number;
  /** v8：劇本簡介，"" = 尚無（補抓植入後才有） */
  intro: string;
  /** v19：站主在逃脫吧玩過的標記（party-played-data.ts 對名），未玩過為 undefined */
  played?: PartyPlayedInfo;
  /** v25：站主在劇點玩過的標記（party-spot-data.ts 對名），與 played 分開存、互不覆蓋 */
  spotPlayed?: PartySpotPlayedInfo;
  /** v48：逃脫吧類型分類（密室逃脫／實境解謎／角色扮演／沉浸劇場／
   * 活動；party-escape-types-data.ts 對名），只有 escape 主題有，
   * listScripts 掛上時同步併入 genres 讓類型篩選吃得到。 */
  escapeType?: string;
  /** v53：逃脫吧價格參考（party-escape-prices-data.ts 對名），只有
   * escape 主題有；開團依人數自動帶費與 /s 頁分級表都吃這個欄位。 */
  priceInfo?: PartyEscapePrice;
  /** v60：逃脫吧主題評分（party-firms-data.ts 工作室頁評分對名），
   * 只有 escape 主題有；目錄卡與 /s 頁顯示 ⭐ 用。 */
  rating?: PartyScriptRating;
  /** v21：角色名清單（範本 /s 有「角色」列）——目錄目前無此資料來源，
   * 有值才顯示、無值不顯示，絕不從簡介文字硬湊。 */
  roles?: string[];
  createdAt: number;
}

/** v19：「玩過」標記（來源 escape.bar 站主公開清單，詳 party-played-data.ts）。 */
export interface PartyPlayedInfo {
  source: string;
  /** 抓取日期（yyyy-mm-dd）；注意這不是遊玩日期，頁面不秀日期 */
  fetchedAt: string;
  tier: "exact" | "normalized" | "nameOnly";
  /** 只有主題名對上、工作室對不上（tier=nameOnly 時 true，供站主確認） */
  studioMismatch: boolean;
  /** 逃脫吧類型標籤（密室逃脫／實境解謎／沉浸劇場／角色扮演／活動） */
  playedType: string;
}

// 目錄主題 id 是植入時的隨機 UUID，故標記以「主題名|工作室」自然鍵
// 對應（資料產生方式與逐筆結果見 party-played-data.ts 檔頭）。
const PLAYED_MARK_BY_KEY = new Map(
  PARTY_PLAYED_MARKS.map((m) => [`${m.name}|${m.studio}`, m] as const),
);

/** 查一筆目錄主題的「玩過」標記；沒玩過回 undefined。 */
export function playedInfoFor(name: string, studio: string): PartyPlayedInfo | undefined {
  const m = PLAYED_MARK_BY_KEY.get(`${name}|${studio}`);
  if (!m) return undefined;
  return {
    source: PARTY_PLAYED_META.source,
    fetchedAt: PARTY_PLAYED_META.fetchedAt,
    tier: m.tier,
    studioMismatch: m.studioMismatch,
    playedType: m.playedType,
  };
}

/** v25：「玩過劇本」標記（來源劇點 spot-point 站主公開玩本紀錄，詳 party-spot-data.ts）。 */
export interface PartySpotPlayedInfo {
  source: string;
  /** 抓取日期（yyyy-mm-dd） */
  fetchedAt: string;
  tier: "exact" | "normalized" | "nameOnly";
  /** 劇名對上、但站主是在別家店玩的同一本（劇本殺常態，只記錄不警告） */
  studioMismatch: boolean;
  /** 劇點那筆的遊玩店家（"" = 未標） */
  spotStudio: string;
  /** 遊玩日期 yyyy-mm-dd（劇點逐場真日期）；未給日期為 null */
  playedDate: string | null;
}

const SPOT_MARK_BY_KEY = new Map(
  PARTY_SPOT_MARKS.map((m) => [`${m.name}|${m.studio}`, m] as const),
);

const ESCAPE_TYPE_BY_KEY = new Map(
  PARTY_ESCAPE_TYPE_MARKS.map((m) => [`${m.name}|${m.studio}`, m.type] as const),
);

/** v48：查一筆密室主題的逃脫吧類型分類；無資料回 undefined。 */
export function escapeTypeFor(name: string, studio: string): string | undefined {
  return ESCAPE_TYPE_BY_KEY.get(`${name}|${studio}`);
}

/** v53：逃脫吧價格參考（party-escape-prices-data.ts 對名）。 */
export interface PartyEscapePrice {
  tiers: { min: number; max: number; perPerson: number }[];
  flatPerPerson: number | null;
  perSession: { label: string; amount: number; unit: string }[];
}

const ESCAPE_PRICE_BY_KEY = new Map(
  PARTY_ESCAPE_PRICE_MARKS.map((m) => [`${m.name}|${m.studio}`, m] as const),
);

/** v53：查一筆密室主題的逃脫吧價格參考；無資料回 undefined。 */
export function escapePriceFor(name: string, studio: string): PartyEscapePrice | undefined {
  const m = ESCAPE_PRICE_BY_KEY.get(`${name}|${studio}`);
  if (!m) return undefined;
  return {
    tiers: m.tiers ?? [],
    flatPerPerson: m.flat ?? null,
    perSession: m.sessions ?? [],
  };
}

/** v60：逃脫吧主題評分（工作室頁的逐主題評分）。 */
export interface PartyScriptRating {
  score: number;
  reviews: number;
  source: string;
}

const FIRM_RATING_BY_KEY = new Map(
  PARTY_FIRM_RATING_MARKS.map((m) => [`${m.name}|${m.studio}`, m] as const),
);
const FIRM_RATING_BY_NAME = new Map<string, typeof PARTY_FIRM_RATING_MARKS>();
for (const m of PARTY_FIRM_RATING_MARKS) {
  const arr = FIRM_RATING_BY_NAME.get(m.name) ?? [];
  arr.push(m);
  FIRM_RATING_BY_NAME.set(m.name, arr);
}

/** v60：查一筆密室主題的逃脫吧評分——先以「主題名|工作室」對名，
 * 對不到再以主題名唯一對應退回（同名多家有評分時不猜、回
 * undefined）。rating 為 null 或 reviews=0 視為無評分。 */
export function escapeRatingFor(name: string, studio: string): PartyScriptRating | undefined {
  let m = FIRM_RATING_BY_KEY.get(`${name}|${studio}`);
  if (!m) {
    const byName = FIRM_RATING_BY_NAME.get(name) ?? [];
    const scored = byName.filter((x) => x.rating !== null && x.reviews > 0);
    if (scored.length === 1) m = scored[0];
  }
  if (!m || m.rating === null || m.reviews <= 0) return undefined;
  return { score: m.rating, reviews: m.reviews, source: PARTY_FIRM_META.source };
}

const FIRM_BY_NAME = new Map(PARTY_FIRMS.map((f) => [f.name, f] as const));

/** v61：逃脫吧主題補抓資料（party-enrich-data）以主題名對照。 */
const ESCAPE_ENRICH_BY_NAME = new Map(
  PARTY_ESCAPE_ENRICH.map((e) => [e.name, e] as const),
);

/** v60：以工作室名查逃脫吧工作室資料（介紹／場館／謝幕主題）。 */
export function firmForStudio(studio: string): PartyFirm | undefined {
  if (!studio) return undefined;
  return FIRM_BY_NAME.get(studio);
}

/**
 * v53：依總人數算每人價——先對 tiers 級距（min–max 含邊界），
 * 對不到再用 flat 單一價；只有整場價或無資料回 null（不自動帶）。
 */
export function priceForPeople(info: PartyEscapePrice, people: number): number | null {
  if (!Number.isInteger(people) || people <= 0) return null;
  for (const t of info.tiers) {
    if (people >= t.min && people <= t.max) return t.perPerson;
  }
  return info.flatPerPerson;
}

/** 查一筆目錄劇本的劇點「玩過」標記；沒玩過回 undefined。 */
export function spotPlayedInfoFor(name: string, studio: string): PartySpotPlayedInfo | undefined {
  const m = SPOT_MARK_BY_KEY.get(`${name}|${studio}`);
  if (!m) return undefined;
  return {
    source: PARTY_SPOT_META.source,
    fetchedAt: PARTY_SPOT_META.fetchedAt,
    tier: m.tier,
    studioMismatch: m.studioMismatch,
    spotStudio: m.spotStudio,
    playedDate: m.playedDate,
  };
}

/**
 * 種子劇本：目錄第一次建立（表是空的）時植入，之後站主在管理頁
 * 可自由新增/刪除。人數/類型是合理預設，未查證者以常見值給，
 * 站主發現不對在管理頁刪掉重加即可（見 REPORT-7）。
 * v5：補 kind/city/studio——已知對應的兩本帶城市與店家，其餘
 * city/studio 留空（不限地區）；密室主題種子 0 筆（不編造工作室），
 * 靠管理頁新增。
 */
export const PARTY_SCRIPT_SEEDS: PartyScriptSeed[] = [
  { name: "阿爾戈斯遺忘循環", players: 3, genres: "推理", kind: "larp", city: "", studio: "" },
  { name: "LIFE AGAIN 歸書", players: 6, genres: "情感", kind: "larp", city: "", studio: "" },
  { name: "一方煙火", players: 6, genres: "情感・歡樂・現代", kind: "larp", city: "", studio: "" },
  { name: "厲害了我的國", players: 8, genres: "", kind: "larp", city: "台北", studio: "謀殺衛斯理天祥館" },
  { name: "無盡夏的謊言", players: 6, genres: "", kind: "larp", city: "台北", studio: "優雅謀殺工作室" },
  { name: "法徒", players: 7, genres: "推理", kind: "larp", city: "", studio: "" },
  { name: "北國之春", players: 6, genres: "情感", kind: "larp", city: "", studio: "" },
  { name: "布杜拉島", players: 6, genres: "", kind: "larp", city: "", studio: "" },
  { name: "皮下之芳", players: 6, genres: "", kind: "larp", city: "", studio: "" },
  { name: "高天原", players: 6, genres: "", kind: "larp", city: "", studio: "" },
];

export interface PartyEvent {
  id: string;
  code: string;
  /** v2：分類（舊資料一律 larp） */
  type: PartyEventType;
  /** 劇本名／活動標題 */
  title: string;
  /** epoch ms */
  startsAt: number;
  /** v2：城市（自由文字，可空） */
  city: string;
  venue: string;
  /** 新台幣元，0 = 免費 */
  fee: number;
  /** v2 新名：總名額。與 capacity 同值（capacity 是 v1 相容別名，DB 存 capacity 欄位）。 */
  seatsTotal: number;
  /** v1 相容別名（= seatsTotal），勿單獨修改。 */
  capacity: number;
  /** v2：開團當下就已卡位的人數（主揪先登記的朋友），名單人數在此之上累加。 */
  seatsTaken: number;
  /** v2 新名：需求備註，例如「缺 3 女」「男女不限」。與 note 同值（note 是 v1 相容別名，DB 存 note 欄位）。
   * v4：用步進器開團且 needNote 未填時，createEvent 會自動存入 formatNeed 組字。 */
  needNote: string;
  /** v1 相容別名（= needNote），勿單獨修改。 */
  note: string;
  /** v4：缺額步進器三組（缺男）。三者皆 0 = 沒有分組資料，顯示退回 needNote。 */
  needMale: number;
  /** v4：缺額步進器三組（缺女）。 */
  needFemale: number;
  /** v4：缺額步進器三組（不限男女）。 */
  needAny: number;
  /** v4：可反串（性別不限角）。 */
  canCrossdress: boolean;
  /** v4：新手可。 */
  beginnerOk: boolean;
  /** v63：場次已經訂好（照 que1go 開團表單開關），true 時團頁與
   * 管理頁顯示「場次已訂」標。 */
  booked: boolean;
  /** v4：指定角色（選填），例「想玩醫生角」。 */
  roleNote: string;
  /** v2：主揪聯絡備註，例如「加我 LINE：xxx」，可空。v4 開團 UI 的「說明・給成員的話」也存這裡。 */
  contactNote: string;
  /** v5：封面圖原始網址（開團選到目錄劇本時由該劇本帶入），"" = 無 */
  coverUrl: string;
  /** v16：主揪補貼（自由文字，例「500」或「每人 500 元」），"" = 無補貼（對照缺一角 sub）。 */
  subsidy: string;
  /** v22：LINE 群組邀請連結（https://line.me/ti/g/…），"" = 未設。
   * 被接受的成員才看得到（status 端點只對 accepted 回傳），接受通知也會附上。 */
  groupUrl: string;
  /** v26：給成員的話（私密），"" = 未設。只有被主揪接受的成員能
   * 透過 /g status 端點拿到（比照 groupUrl 的揭露規則）；公開頁 HTML、
   * OG、卡片一律不含。接受通知 push 刻意不附（避免出現在鎖定畫面
   * 預覽外洩），成員在團頁隨時看得到。 */
  memberNote: string;
  /** v26：日期待定文字（例「六月假日晚上」），"" = 有確定日期。
   * 非空時 startsAt 只是排序/到期錨點（建立日 +90 天），顯示一律用此文字。 */
  dateText: string;
  /** v26：時間待定文字（例「晚上七點左右」），"" = 有確定時間。 */
  timeText: string;
  hostName: string;
  status: PartyEventStatus;
  createdAt: number;
}

/** v14：報名改申請審核制（對照缺一角單團頁）：申請先 pending、
 * 團主按「收」才變 accepted 佔位；婉拒 declined 不佔位、列保留。
 * v20：新增 waitlist（候補）——滿團時以候補身分排隊，不佔位、不算
 * pending；有名額空出時通知第一位候補者，他再正式申請（轉 pending）。 */
export type PartyJoinStatus = "pending" | "accepted" | "declined" | "waitlist";

/** v14：申請者自選的性別段（對照缺一角名單的「男女不限」標示）。 */
export type PartyJoinSegment = "" | "male" | "female" | "any";

export interface PartyJoin {
  id: string;
  eventId: string;
  lineUserId: string;
  displayName: string;
  /** v22：LINE 頭像網址（LIFF idToken 驗證帶入），"" = 無（舊資料/機器人申請） */
  pictureUrl: string;
  /** v14：審核狀態；v14 之前的舊資料一律視為 accepted。 */
  status: PartyJoinStatus;
  /** v14：申請者留的聯絡方式（只有團主看得到），"" = 未留 */
  contact: string;
  /** v14：申請備註（例「我只有一個人」），"" = 未留 */
  note: string;
  /** v14：申請的性別段（"" = 未選） */
  segment: PartyJoinSegment;
  /** v23：站主自測申請（管理頁「送測試申請」）——不佔名額、不對其
   * 發任何申請人向推播，名單上加「測試」徽章。 */
  isTest: boolean;
  createdAt: number;
}

/** v14：性別段顯示字（名單列用）。 */
export function joinSegmentLabel(seg: string | undefined): string {
  if (seg === "male") return "男";
  if (seg === "female") return "女";
  if (seg === "any") return "男女不限";
  return "";
}

export interface PartyEventWithJoins extends PartyEvent {
  joins: PartyJoin[];
  /** 缺額 = seatsTotal − seatsTaken − accepted 數（v14：pending/declined 不佔位）。 */
  spotsLeft: number;
  /** 目前總人數 = seatsTaken + accepted 數。 */
  headcount: number;
  /** v14：待審核申請數（團主視角提示用）。 */
  pendingCount: number;
  /** v20：候補人數（不佔位）。 */
  waitlistCount: number;
}

function partyLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "party", ...fields }));
}

/**
 * v33：錯誤真因萃取——drizzle 只把 "Failed query: … params:" 放進
 * err.message，真正的 DB 錯誤（額度/權限/連線）藏在 err.cause 鏈裡，
 * 2026-12-31 正式環境就是這樣瞎了 47 次。log 一律帶 cause 鏈文字與
 * 第一個出現的 code，之後看 log 就能定因，不必再猜。
 */
function errInfo(err: unknown): Record<string, unknown> {
  const info: Record<string, unknown> = { err: String(err) };
  const topCode = (err as { code?: unknown } | null)?.code;
  if (topCode != null) info.code = String(topCode);
  const chain: string[] = [];
  let cause = (err as { cause?: unknown } | null)?.cause;
  let depth = 0;
  while (cause != null && depth < 5) {
    chain.push(String(cause));
    if (info.causeCode === undefined) {
      const c = (cause as { code?: unknown })?.code;
      if (c != null) info.causeCode = String(c);
    }
    cause = (cause as { cause?: unknown }).cause;
    depth += 1;
  }
  if (chain.length > 0) info.cause = chain.join(" <- ");
  return info;
}

// ── v34 DB 逾時基礎設施 ────────────────────────────────────────
// 2026-12-31 正式環境全 party 頁卡死根因（程式可證）：
//   1. @workspace/db 的 pg Pool 沒設任何逾時（statement_timeout／
//      query_timeout／connectionTimeoutMillis 全缺）——一句等鎖的
//      DDL 或卡在半死連線上的查詢可以無限期不回。
//   2. syncFromDb 用單一 syncInFlight promise 去重，其中任何一句
//      execute 永不 settle，整個 promise 永遠不結算、in-flight
//      槽位永遠不清。
//   3. 每個讀取 getter 都 await 那個 promise（events 非空時還每讀
//      必跑完整 sync：探針＋約 45 句 DDL＋9 表載入）→ 一句卡死，
//      全站 party 頁永久空白，直到 process 重啟；重啟後開機 sync
//      又撞同一顆殭屍鎖，立刻再死。
// 修法：party 的每句 DB 呼叫一律過 withTimeout（預設 15 秒，
// PARTY_DB_TIMEOUT_MS 可調，測試用小值）；DDL 另進交易用
// SET LOCAL 把 lock_timeout 壓到 5 秒；讀取路徑改背景觸發 sync、
// 永不 await（見 ensureSyncedForRead）。
const DB_STMT_TIMEOUT_MS = ((): number => {
  const v = Number(process.env.PARTY_DB_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : 15_000;
})();

export class PartyDbTimeoutError extends Error {
  readonly code = "PARTY_DB_TIMEOUT";
  constructor(label: string, ms: number) {
    super(`party db statement timed out after ${ms}ms (${label})`);
    this.name = "PartyDbTimeoutError";
  }
}

/** Promise.race 逾時包裝：underlying promise 超時後仍會在背景跑完
 * （race 已掛 handler，不會 unhandled rejection），但呼叫端保證在
 * ms 內拿到結果或 PartyDbTimeoutError，永不無限等待。 */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PartyDbTimeoutError(label, ms)), ms);
    timer.unref?.();
  });
  return Promise.race([p, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** 遞迴收集 err 與 cause 鏈上的 code（比照 errInfo 的走法）。 */
function errorCodes(err: unknown): string[] {
  const codes: string[] = [];
  let cur: unknown = err;
  let depth = 0;
  while (cur != null && depth < 6) {
    const c = (cur as { code?: unknown }).code;
    if (c != null) codes.push(String(c));
    cur = (cur as { cause?: unknown }).cause;
    depth += 1;
  }
  return codes;
}

/** 是否為「等鎖／逾時」型錯誤：55P03 lock_not_available、
 * 57014 query_canceled（statement_timeout）、自家 race 逾時。
 * 這類錯誤代表 DB 端可能有殭屍 backend 佔鎖 → 觸發清鎖。 */
function isLockishError(err: unknown): boolean {
  if (err instanceof PartyDbTimeoutError) return true;
  return errorCodes(err).some(
    (c) => c === "55P03" || c === "57014" || c === "PARTY_DB_TIMEOUT",
  );
}

// ── 儲存層（DB + in-memory 雙軌，比照 mt5-quotes） ─────────────────

/** v20：「問主揪」私訊（對照缺一角單團頁）——只有主揪看得到，
 * 不進公開頁面；存 party_questions 表＋memory 雙軌（比照 joins）。 */
export interface PartyQuestion {
  id: string;
  eventId: string;
  lineUserId: string;
  displayName: string;
  text: string;
  createdAt: number;
}

/** v21：劇本標記（想玩／玩過）——per-user、LIFF 身分；與 v19 逃脫吧
 * 「玩過」目錄標記是兩回事（那是站主自己的清單對名，這是訪客自標）。 */
export interface PartyScriptMark {
  scriptId: string;
  lineUserId: string;
  displayName: string;
  mark: "want" | "played";
  createdAt: number;
}

/** v21：劇本評論（基本版）——公開顯示，站主可在管理頁刪除。 */
export interface PartyScriptComment {
  id: string;
  scriptId: string;
  lineUserId: string;
  displayName: string;
  text: string;
  createdAt: number;
}

/** v26：團頁留言（可回覆一層串）——公開顯示，站主可在管理頁刪除
 * （刪父留言連同其直接回覆一併刪）。parentId 空字串 = 頂層留言。 */
export interface PartyEventComment {
  id: string;
  eventId: string;
  parentId: string;
  lineUserId: string;
  displayName: string;
  pictureUrl: string;
  text: string;
  createdAt: number;
}

/** v66：團後評分（通知頁「待處理」的「玩得怎麼樣？評分」待辦卡用）——
 * 被接受的成員在團結束後給 1–5 星，一人一團一筆（重評覆蓋）。 */
export interface PartyEventRating {
  id: string;
  eventId: string;
  lineUserId: string;
  displayName: string;
  stars: number;
  createdAt: number;
}

/** v21：資料回報（對照範本頁尾「資料有錯，回報」）——存 DB＋push 站主，
 * 只在 party-admin 看得到，不進公開頁面。 */
export interface PartyScriptReport {
  id: string;
  scriptId: string;
  lineUserId: string;
  displayName: string;
  text: string;
  createdAt: number;
}

/** v64：許願（照 que1go 篩選無團時的「許個願」）——訪客留下想玩
 * 的主題，只在 party-admin 看得到，供站主日後開團參考。 */
export interface PartyWish {
  id: string;
  themeName: string;
  lineUserId: string;
  displayName: string;
  createdAt: number;
}

interface PartyStore {
  events: Map<string, PartyEvent>; // by id
  byCode: Map<string, string>; // code -> event id
  joins: Map<string, PartyJoin[]>; // event id -> joins（照加入順序）
  scripts: Map<string, PartyScript>; // v4 劇本目錄 by id
  venues: Map<string, PartyVenue>; // v5 場地目錄 by id
  questions: Map<string, PartyQuestion[]>; // v20 event id -> 問主揪（照提問順序）
  marks: Map<string, PartyScriptMark[]>; // v21 script id -> 標記
  scriptComments: Map<string, PartyScriptComment[]>; // v21 script id -> 評論
  scriptReports: PartyScriptReport[]; // v21 資料回報（照時間）
  wishes: PartyWish[]; // v64 許願（照時間）
  eventComments: Map<string, PartyEventComment[]>; // v26 event id -> 團頁留言
  eventRatings: Map<string, PartyEventRating[]>; // v66 event id -> 團後評分
}

const memory: PartyStore = {
  events: new Map(),
  byCode: new Map(),
  joins: new Map(),
  scripts: new Map(),
  venues: new Map(),
  questions: new Map(),
  marks: new Map(),
  scriptComments: new Map(),
  scriptReports: [],
  wishes: [],
  eventComments: new Map(),
  eventRatings: new Map(),
};

type DbModule = typeof import("@workspace/db");
type Db = DbModule["db"];

let rawDbModulePromise: Promise<DbModule | null> | null = null;
function loadRawDbModule(): Promise<DbModule | null> {
  if (!rawDbModulePromise) {
    rawDbModulePromise = import("@workspace/db").catch(() => null);
  }
  return rawDbModulePromise;
}

/**
 * 把 db.execute 包上 race 逾時（v34）：party 經手的所有 SQL 都從
 * loadDbModule 拿到的 wrapped db 出去，保證每句最慢
 * DB_STMT_TIMEOUT_MS 必回（結果或逾時錯誤）。其他屬性
 * （transaction 等）原樣綁回 target 透傳。
 */
function withStmtTimeout(db: Db): Db {
  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (prop === "execute" && typeof value === "function") {
        return (...args: unknown[]) =>
          withTimeout(
            (value as (...a: unknown[]) => Promise<unknown>).apply(target, args),
            DB_STMT_TIMEOUT_MS,
            "db.execute",
          );
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

let wrappedDbCache: { raw: unknown; wrapped: DbModule } | null = null;

/**
 * party 資料層的 DB 入口：
 * - @workspace/db 有 partyDb（= 有設 PARTY_DATABASE_URL，專用 pool）
 *   時優先用它，party 流量與主站 DB 完全隔離；沒設就沿用共用 db，
 *   行為與 v33 以前完全相同（向後相容）。
 * - 回傳的 db 一律過 withStmtTimeout 包裝（每句 15 秒上限）。
 * - 測試注入（__setPartyDbModuleForTest）走同一條包裝路徑。
 */
async function loadDbModule(): Promise<DbModule | null> {
  const raw = await loadRawDbModule();
  if (!raw) return null;
  if (wrappedDbCache?.raw === raw) return wrappedDbCache.wrapped;
  const rawAny = raw as unknown as { db: Db; partyDb?: Db | null };
  const usingPartyDb = rawAny.partyDb != null;
  const wrapped = { db: withStmtTimeout(rawAny.partyDb ?? rawAny.db) } as DbModule;
  if (usingPartyDb) {
    partyLog({ msg: "party db source: dedicated PARTY_DATABASE_URL pool" });
  }
  wrappedDbCache = { raw, wrapped };
  return wrapped;
}

/**
 * v33：ensureTables 改逐句容錯＋永不 throw，回傳失敗句數（0 = 全過）。
 * 背景：正式環境開機同步全死在第一句 CREATE TABLE IF NOT EXISTS
 * party_events（24 小時 47 次、零成功），舊版一句 throw 整批 DDL 與
 * 後面的 sync 全放棄，但表其實早就存在、SELECT 本來就能讀。現在每句
 * 各自 try/catch：失敗只 log（句號＋cause），後續句子照跑；有失敗時
 * 不快取結果（ensurePromise 清掉），下次呼叫會重試 DDL。
 */
let ensurePromise: Promise<number> | null = null;
/** 最近一次 DDL 批次是否撞到等鎖/逾時型錯誤（doSyncFromDb 據此
 * 決定要不要觸發清鎖＋重試）。ensureTables 開始時歸零。 */
let lastEnsureLockish = false;
async function ensureTables(db: Db): Promise<number> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      lastEnsureLockish = false;
      // v34：runStmt 只收集語句，整批在 runDdlBatch 裡進單一交易
      // 執行（SET LOCAL lock_timeout/statement_timeout＋逐句
      // SAVEPOINT 容錯），不再逐句裸打 db.execute 無限等鎖。
      const stmts: Parameters<Db["execute"]>[0][] = [];
      const runStmt = (q: Parameters<Db["execute"]>[0]): void => {
        stmts.push(q);
      };
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_events (
          id text PRIMARY KEY,
          code text NOT NULL UNIQUE,
          title text NOT NULL,
          starts_at bigint NOT NULL,
          venue text NOT NULL,
          fee integer NOT NULL DEFAULT 0,
          capacity integer NOT NULL,
          note text NOT NULL DEFAULT '',
          host_name text NOT NULL,
          status text NOT NULL DEFAULT 'open',
          created_at bigint NOT NULL,
          type text NOT NULL DEFAULT 'larp',
          city text NOT NULL DEFAULT '',
          seats_taken integer NOT NULL DEFAULT 0,
          contact_note text NOT NULL DEFAULT '',
          need_male integer NOT NULL DEFAULT 0,
          need_female integer NOT NULL DEFAULT 0,
          need_any integer NOT NULL DEFAULT 0,
          can_crossdress integer NOT NULL DEFAULT 0,
          beginner_ok integer NOT NULL DEFAULT 0,
          booked integer NOT NULL DEFAULT 0,
          role_note text NOT NULL DEFAULT ''
        )`,
      );
      // v2 新欄位：既有 DB 用 ADD COLUMN IF NOT EXISTS 補上（向後相容）。
      // seats_total／need_note 語意與 v1 的 capacity／note 欄位相同，直接
      // 沿用舊欄位儲存，不另開重複欄位，避免雙欄位分歧。
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'larp'`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS seats_taken integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS contact_note text NOT NULL DEFAULT ''`,
      );
      // v4 新欄位：缺額步進器三組＋可反串/新手可（整數 0/1 存、TS 轉 boolean）
      // ＋指定角色。
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS need_male integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS need_female integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS need_any integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS can_crossdress integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS beginner_ok integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS booked integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS role_note text NOT NULL DEFAULT ''`,
      );
      // v4 劇本目錄。v5 補 kind/city/studio/source 四欄（地區動態篩選
      // 與來源標記用）。
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_scripts (
          id text PRIMARY KEY,
          name text NOT NULL,
          players integer NOT NULL DEFAULT 0,
          genres text NOT NULL DEFAULT '',
          created_at bigint NOT NULL,
          kind text NOT NULL DEFAULT 'larp',
          city text NOT NULL DEFAULT '',
          studio text NOT NULL DEFAULT '',
          source text NOT NULL DEFAULT '',
          cover_url text NOT NULL DEFAULT '',
          cover_file text NOT NULL DEFAULT ''
        )`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'larp'`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS studio text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS cover_url text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS cover_file text NOT NULL DEFAULT ''`,
      );
      // v8：劇本詳細資訊（對照缺一角劇本頁：時長／男女比／簡介）。
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS duration_text text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS male integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS female integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_scripts ADD COLUMN IF NOT EXISTS intro text NOT NULL DEFAULT ''`,
      );
      // v11：劇本殺與密室逃脫是兩種娛樂，分表存放（使用者指示）。
      // party_scripts 只放劇本（larp）；密室主題獨立 party_escape_themes。
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_escape_themes (
          id text PRIMARY KEY,
          name text NOT NULL,
          players integer NOT NULL DEFAULT 0,
          genres text NOT NULL DEFAULT '',
          created_at bigint NOT NULL,
          kind text NOT NULL DEFAULT 'escape',
          city text NOT NULL DEFAULT '',
          studio text NOT NULL DEFAULT '',
          source text NOT NULL DEFAULT '',
          cover_url text NOT NULL DEFAULT '',
          cover_file text NOT NULL DEFAULT '',
          duration_text text NOT NULL DEFAULT '',
          male integer NOT NULL DEFAULT 0,
          female integer NOT NULL DEFAULT 0,
          intro text NOT NULL DEFAULT ''
        )`,
      );
      await runStmt(
        sql`INSERT INTO party_escape_themes (id, name, players, genres, created_at, kind, city, studio, source, cover_url, cover_file, duration_text, male, female, intro)
            SELECT id, name, players, genres, created_at, kind, city, studio, source, cover_url, cover_file, duration_text, male, female, intro
            FROM party_scripts WHERE kind = 'escape'
            ON CONFLICT (id) DO NOTHING`,
      );
      await runStmt(
        sql`DELETE FROM party_scripts WHERE kind = 'escape'`,
      );
      // v5：events 也帶封面網址（開團時從目錄劇本複製一份，劇本刪掉後
      // 公開頁仍顯示；來源存檔路徑只留在 scripts，不進公開頁資料）。
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS cover_url text NOT NULL DEFAULT ''`,
      );
      // v16：主揪補貼（對照缺一角 sub 欄位；卡片標籤＋補貼篩選用）。
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS subsidy text NOT NULL DEFAULT ''`,
      );
      // v5 場地目錄（取代 v4 的 PARTY_VENUES 寫死常數；常數保留為種子
      // 來源與管理頁靜態退路）。
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_venues (
          id text PRIMARY KEY,
          name text NOT NULL,
          city text NOT NULL DEFAULT '',
          kind text NOT NULL DEFAULT 'larp',
          district text NOT NULL DEFAULT '',
          address text NOT NULL DEFAULT '',
          source text NOT NULL DEFAULT '',
          created_at bigint NOT NULL
        )`,
      );
      await runStmt(
        sql`ALTER TABLE party_venues ADD COLUMN IF NOT EXISTS org_type text NOT NULL DEFAULT 'store'`,
      );
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_joins (
          id text PRIMARY KEY,
          event_id text NOT NULL,
          line_user_id text NOT NULL,
          display_name text NOT NULL,
          created_at bigint NOT NULL,
          status text NOT NULL DEFAULT 'accepted',
          contact text NOT NULL DEFAULT '',
          note text NOT NULL DEFAULT '',
          segment text NOT NULL DEFAULT '',
          UNIQUE (event_id, line_user_id)
        )`,
      );
      // v14：申請審核制新欄位。status 的 DEFAULT 'accepted' 是刻意的：
      // 既有舊列在 ADD COLUMN 時會被填成 accepted（v14 之前報名即入團，
      // 語意正確）；新申請由 dbInsertJoin 明寫 'pending'，不靠預設值。
      await runStmt(
        sql`ALTER TABLE party_joins ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'accepted'`,
      );
      await runStmt(
        sql`ALTER TABLE party_joins ADD COLUMN IF NOT EXISTS contact text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_joins ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_joins ADD COLUMN IF NOT EXISTS segment text NOT NULL DEFAULT ''`,
      );
      // v22：申請人 LINE 頭像（LIFF 驗證帶入）＋團的群組邀請連結。
      await runStmt(
        sql`ALTER TABLE party_joins ADD COLUMN IF NOT EXISTS picture_url text NOT NULL DEFAULT ''`,
      );
      // v23：站主自測申請標記（1 = 測試，不佔名額）。
      await runStmt(
        sql`ALTER TABLE party_joins ADD COLUMN IF NOT EXISTS is_test integer NOT NULL DEFAULT 0`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS group_url text NOT NULL DEFAULT ''`,
      );
      // v26：日期/時間待定文字（"" = 有確定日期時間）＋給成員的話。
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS member_note text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS date_text text NOT NULL DEFAULT ''`,
      );
      await runStmt(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS time_text text NOT NULL DEFAULT ''`,
      );
      // v20：「問主揪」私訊表（只有主揪看得到）。
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_questions (
          id text PRIMARY KEY,
          event_id text NOT NULL,
          line_user_id text NOT NULL,
          display_name text NOT NULL,
          text text NOT NULL,
          created_at bigint NOT NULL
        )`,
      );
      // v21：劇本標記（想玩／玩過，per-user toggle）、評論、資料回報。
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_script_marks (
          script_id text NOT NULL,
          line_user_id text NOT NULL,
          display_name text NOT NULL DEFAULT '',
          mark text NOT NULL,
          created_at bigint NOT NULL,
          PRIMARY KEY (script_id, line_user_id, mark)
        )`,
      );
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_script_comments (
          id text PRIMARY KEY,
          script_id text NOT NULL,
          line_user_id text NOT NULL,
          display_name text NOT NULL,
          text text NOT NULL,
          created_at bigint NOT NULL
        )`,
      );
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_event_comments (
          id text PRIMARY KEY,
          event_id text NOT NULL,
          parent_id text NOT NULL DEFAULT '',
          line_user_id text NOT NULL DEFAULT '',
          display_name text NOT NULL DEFAULT '',
          picture_url text NOT NULL DEFAULT '',
          text text NOT NULL,
          created_at bigint NOT NULL
        )`,
      );
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_event_ratings (
          id text PRIMARY KEY,
          event_id text NOT NULL,
          line_user_id text NOT NULL DEFAULT '',
          display_name text NOT NULL DEFAULT '',
          stars integer NOT NULL DEFAULT 0,
          created_at bigint NOT NULL
        )`,
      );
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_script_reports (
          id text PRIMARY KEY,
          script_id text NOT NULL,
          line_user_id text NOT NULL DEFAULT '',
          display_name text NOT NULL DEFAULT '',
          text text NOT NULL,
          created_at bigint NOT NULL
        )`,
      );
      await runStmt(
        sql`CREATE TABLE IF NOT EXISTS party_wishes (
          id text PRIMARY KEY,
          theme_name text NOT NULL,
          line_user_id text NOT NULL DEFAULT '',
          display_name text NOT NULL DEFAULT '',
          created_at bigint NOT NULL
        )`,
      );
      return runDdlBatch(db, stmts);
    })().catch((err: unknown) => {
      // 保底：逐句容錯之外若還有未預期錯誤，記真因但不 throw——
      // 建表失敗不該擋住後面的讀取（表多半早就存在）。
      partyLog({ msg: "ensureTables failed", ...errInfo(err) });
      if (isLockishError(err)) lastEnsureLockish = true;
      ensurePromise = null;
      return -1;
    });
  }
  return ensurePromise;
}

/**
 * v34：DDL 批次執行——單一交易＋SET LOCAL 先把伺服器端逾時釘死
 * （lock_timeout 5s：等鎖最多 5 秒就以 55P03 失敗，不再排隊到
 * 天荒地老；statement_timeout 15s：單句執行上限），逐句以
 * SAVEPOINT 隔離（一句失敗 rollback 到 savepoint，交易不 abort、
 * 後續句照跑，維持 v33 逐句容錯語意），每句另有 app 層 race
 * 逾時兜底；整批另有 60 秒總預算，超支的剩餘句直接記失敗跳過。
 * 回傳失敗句數（0 = 全過）；交易層級的未預期錯誤回 -1。
 */
const DDL_BATCH_BUDGET_MS = 60_000;
async function runDdlBatch(
  db: Db,
  stmts: Parameters<Db["execute"]>[0][],
): Promise<number> {
  let failures = 0;
  const deadline = Date.now() + DDL_BATCH_BUDGET_MS;
  try {
    await db.transaction(async (tx) => {
      await withTimeout(
        tx.execute(sql`SET LOCAL lock_timeout = '5s'`),
        10_000,
        "ddl set lock_timeout",
      );
      await withTimeout(
        tx.execute(sql`SET LOCAL statement_timeout = '15s'`),
        10_000,
        "ddl set statement_timeout",
      );
      let txDead = false;
      for (let i = 0; i < stmts.length; i++) {
        const n = i + 1;
        if (Date.now() > deadline) {
          const skipped = stmts.length - i;
          failures += skipped;
          partyLog({ msg: "ensureTables budget exhausted", skipped });
          break;
        }
        try {
          await withTimeout(tx.execute(sql`SAVEPOINT party_ddl`), 5_000, "ddl savepoint");
        } catch {
          txDead = true;
          break;
        }
        try {
          await withTimeout(tx.execute(stmts[i]!), DB_STMT_TIMEOUT_MS, `ddl#${n}`);
          await withTimeout(tx.execute(sql`RELEASE SAVEPOINT party_ddl`), 5_000, "ddl release").catch(
            () => {},
          );
        } catch (err) {
          failures += 1;
          if (isLockishError(err)) lastEnsureLockish = true;
          partyLog({ msg: "ensureTables statement failed", statement: n, ...errInfo(err) });
          await withTimeout(tx.execute(sql`ROLLBACK TO SAVEPOINT party_ddl`), 5_000, "ddl rollback-to").catch(
            () => {},
          );
          await withTimeout(tx.execute(sql`RELEASE SAVEPOINT party_ddl`), 5_000, "ddl release").catch(
            () => {},
          );
        }
      }
      if (txDead) throw new Error("ensureTables transaction died at savepoint setup");
    });
  } catch (err) {
    partyLog({ msg: "ensureTables failed", ...errInfo(err) });
    if (isLockishError(err)) lastEnsureLockish = true;
    ensurePromise = null;
    return -1;
  }
  if (failures > 0) {
    partyLog({ msg: "ensureTables finished with failures", failures, statements: stmts.length });
    // 有失敗就不快取：下次呼叫（sync 重試/寫入路徑）會重跑 DDL。
    ensurePromise = null;
  }
  return failures;
}

/**
 * v4 劇本目錄種子：process 內只嘗試一次；目錄是空的才植入
 * PARTY_SCRIPT_SEEDS（DB 模式寫進 DB、memory 模式只進記憶體）。
 * 站主把劇本全刪光後，重啟會再補回種子——視為「目錄重置」可接受；
 * 同一 process 內刪掉的不會被復活（旗標已設）。__resetPartyMemory
 * 不重置此旗標（測試預期 reset 後目錄為空、自己建資料）。
 */
let scriptsSeedAttempted = false;
async function ensureScriptSeeds(): Promise<void> {
  if (scriptsSeedAttempted) return;
  scriptsSeedAttempted = true;
  // v7 補植修正：舊版邏輯是「目錄非空就不植」，導致 v4 先植入的 10 本
  // 手寫種子擋住 v5 抓取種子（1,095 筆）永遠進不了已上線的 DB——站主
  // 在管理頁只看得到那 10 本。改為逐筆比對 name|city、缺的才補植，
  // 既有列（含站主自建）不動。
  const existing = new Set(
    [...memory.scripts.values()].map((s) => `${s.name}|${s.city}`),
  );
  // v5：手寫種子＋抓取種子（party-seed-data.ts）合併；同名同城重複時
  // 抓取資料覆蓋手寫（抓取 Map 後寫入同 key 即覆蓋）。
  const merged = new Map<string, PartyScriptSeed>();
  for (const s of PARTY_SCRIPT_SEEDS) merged.set(`${s.name}|${s.city}`, s);
  for (const s of PARTY_SCRIPT_SEEDS_WEB) merged.set(`${s.name}|${s.city}`, s);
  const now = Date.now();
  let i = 0;
  for (const seed of merged.values()) {
    if (existing.has(`${seed.name}|${seed.city}`)) continue;
    const rec: PartyScript = {
      id: randomUUID(),
      name: seed.name,
      players: seed.players,
      genres: seed.genres,
      kind: seed.kind,
      city: seed.city,
      studio: seed.studio,
      source: seed.source ?? "",
      coverUrl: seed.coverUrl ?? "",
      coverFile: seed.coverFile ?? "",
      durationText: seed.durationText ?? "",
      male: seed.male ?? 0,
      female: seed.female ?? 0,
      intro: seed.intro ?? "",
      createdAt: now + i, // 保持種子清單順序
    };
    i++;
    memory.scripts.set(rec.id, rec);
    await dbInsertScript(rec);
  }
}

/**
 * v5 場地種子：機制同劇本（process 內只植一次、表空才植）。
 * 來源：PARTY_VENUES 手寫三家（kind=larp、source 空）＋抓取種子
 * （party-seed-data.ts，含 Larpedia/劇點的 larp 店家與逃脫吧的
 * escape 工作室）；同名同城重複以抓取資料為準。
 */
let venuesSeedAttempted = false;

// ── v12：劇本詳細資料回填（Larpedia 補抓） ─────────────────────
// 種子只有基本欄位；詳細頁抓回的時長/男女比/簡介放在
// party-enrich-data.ts，啟動同步時逐筆把「還空著」的欄位補上，
// 已有值（站主手改）不覆蓋。每 process 只跑一次。
let enrichApplied = false;

async function dbUpdateScriptEnrich(s: PartyScript): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    const table = s.kind === "escape" ? "party_escape_themes" : "party_scripts";
    if (table === "party_escape_themes") {
      await mod.db.execute(
        sql`UPDATE party_escape_themes SET duration_text = ${s.durationText}, male = ${s.male}, female = ${s.female}, intro = ${s.intro} WHERE id = ${s.id}`,
      );
    } else {
      await mod.db.execute(
        sql`UPDATE party_scripts SET duration_text = ${s.durationText}, male = ${s.male}, female = ${s.female}, intro = ${s.intro} WHERE id = ${s.id}`,
      );
    }
  } catch (err) {
    partyLog({ msg: "script enrich update failed, memory only", err: String(err) });
  }
}

export async function ensureScriptEnrichment(): Promise<void> {
  if (enrichApplied) return;
  enrichApplied = true;
  const byName = new Map<string, (typeof PARTY_SCRIPT_ENRICH)[number]>();
  for (const e of PARTY_SCRIPT_ENRICH) byName.set(e.name, e);
  for (const s of memory.scripts.values()) {
    const e = byName.get(s.name);
    if (!e) continue;
    let changed = false;
    if (!s.durationText && e.durationText) { s.durationText = e.durationText; changed = true; }
    if (s.male === 0 && e.male > 0) { s.male = e.male; changed = true; }
    if (s.female === 0 && e.female > 0) { s.female = e.female; changed = true; }
    if (!s.intro && e.intro) { s.intro = e.intro; changed = true; }
    if (changed) await dbUpdateScriptEnrich(s);
  }
  const escByName = new Map<string, (typeof PARTY_ESCAPE_ENRICH)[number]>();
  for (const e of PARTY_ESCAPE_ENRICH) escByName.set(e.name, e);
  for (const s of memory.scripts.values()) {
    if (s.kind !== "escape") continue;
    const e = escByName.get(s.name);
    if (!e) continue;
    let changed = false;
    if (!s.durationText && e.durationText) { s.durationText = e.durationText; changed = true; }
    if (!s.genres && e.genres) { s.genres = e.genres; changed = true; }
    if (!s.intro && e.intro) { s.intro = e.intro; changed = true; }
    if (changed) await dbUpdateScriptEnrich(s);
  }
  await ensureVenueEnrichment();
}

let venueEnrichApplied = false;

async function dbUpdateVenueEnrich(v: PartyVenue): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`UPDATE party_venues SET district = ${v.district}, address = ${v.address} WHERE id = ${v.id}`,
    );
  } catch (err) {
    partyLog({ msg: "venue enrich update failed, memory only", err: String(err) });
  }
}

export async function ensureVenueEnrichment(): Promise<void> {
  if (venueEnrichApplied) return;
  venueEnrichApplied = true;
  // v13.1：場地回填必須 name+city 一起對（同名多分店只對名會把台中地址
  // 填進台北店，實測出過這個包）。另外若現值正好是「同名別城」的回填
  // 地址，視為先前誤填、用本城的值修正。
  const byNameCity = new Map<string, (typeof PARTY_VENUE_ENRICH)[number]>();
  const addressesByName = new Map<string, Set<string>>();
  for (const e of PARTY_VENUE_ENRICH) {
    byNameCity.set(e.name + "|" + e.city, e);
    const set = addressesByName.get(e.name) ?? new Set<string>();
    if (e.address) set.add(e.address);
    addressesByName.set(e.name, set);
  }
  for (const v of memory.venues.values()) {
    const e = byNameCity.get(v.name + "|" + v.city);
    if (!e) continue;
    let changed = false;
    if (!v.district && e.district) { v.district = e.district; changed = true; }
    if (!v.address && e.address) { v.address = e.address; changed = true; }
    else if (v.address && e.address && v.address !== e.address && addressesByName.get(v.name)?.has(v.address)) {
      v.address = e.address;
      if (e.district) v.district = e.district;
      changed = true;
    }
    if (changed) await dbUpdateVenueEnrich(v);
  }
}

async function ensureVenueSeeds(): Promise<void> {
  if (venuesSeedAttempted) return;
  venuesSeedAttempted = true;
  // v7 補植修正：同劇本，改逐筆比對 name|city、缺的才補植。
  const existingVenues = new Set(
    [...memory.venues.values()].map((v) => `${v.name}|${v.city}`),
  );
  const merged = new Map<string, PartyVenueSeed>();
  for (const v of PARTY_VENUES) {
    merged.set(`${v.name}|${v.city}`, {
      name: v.name,
      city: v.city,
      kind: "larp",
      district: "",
      address: "",
      source: "",
    });
  }
  for (const v of PARTY_VENUE_SEEDS_WEB) merged.set(`${v.name}|${v.city}`, v);
  const now = Date.now();
  let i = 0;
  for (const seed of merged.values()) {
    if (existingVenues.has(`${seed.name}|${seed.city}`)) continue;
    const rec: PartyVenue = {
      id: randomUUID(),
      name: seed.name,
      city: seed.city,
      kind: seed.kind,
      district: seed.district,
      address: seed.address,
      source: seed.source,
      orgType: seed.orgType ?? inferVenueOrgType(seed.name),
      createdAt: now + i,
    };
    i++;
    memory.venues.set(rec.id, rec);
    await dbInsertVenue(rec);
  }
}

// ── DB 同步（v32 重構：逐表隔離＋自癒） ─────────────────────────
// 舊版是 all-or-nothing：十來個 SELECT 串在同一個 try 裡，任一張表
// throw 就整批不載入；啟動時中招會讓 /party 一直空到下次重啟
// （2026-12-31 v30 部署後實發：舊團全消失、新團正常，log 只有一句
// 「db sync failed」看不出是哪張表）。改版原則：
//   1. 逐表隔離：每張表各自 try/catch，失敗 log 出表名＋錯誤原文，
//      其他表照常載入；換入 memory 一律在該表查詢成功之後，失敗時
//      該表舊 memory 原封不動（不清空）。
//   2. 優先序：events → joins 先載先換；目錄（scripts/venues）與
//      互動表（questions/marks/scriptComments/scriptReports/
//      eventComments）best-effort 後載，壞掉不擋活動列表。
//   3. 自癒：events 載不到時背景重試（先 3 次指數退避，之後每
//      5 分鐘）直到成功；讀取路徑在 events 為空時也會觸發 sync
//      （60 秒節流，見 ensureSyncedForRead）。
//   4. 可觀測：每次 sync 結尾記一條含各表筆數與失敗表名的 log，
//      並透過 getPartySyncStatus() 匯出最新狀態。

export interface PartySyncStatus {
  /** 最近一次 sync 是否有從 DB 載到 events（沒 DB／載不到 = false）。 */
  ok: boolean;
  /** 最近一次 sync 嘗試時間（epoch ms；從未跑過 = 0）。 */
  at: number;
  /** 最近一次 events 載入成功的時間（epoch ms；從未成功 = 0）。 */
  lastSuccessAt: number;
  /** 各表最近一次成功載入的筆數（鍵見 SyncTableKey）。 */
  counts: Record<string, number>;
  /** 最近一次 sync 失敗的表名（ensureTables 失敗記 "ensureTables"）。 */
  failedTables: string[];
}

type SyncTableKey =
  | "events"
  | "joins"
  | "scripts"
  | "venues"
  | "questions"
  | "marks"
  | "scriptComments"
  | "scriptReports"
  | "wishes"
  | "eventComments"
  | "eventRatings";

const syncStatus: PartySyncStatus = {
  ok: false,
  at: 0,
  lastSuccessAt: 0,
  counts: {},
  failedTables: [],
};

export function getPartySyncStatus(): PartySyncStatus {
  return {
    ...syncStatus,
    counts: { ...syncStatus.counts },
    failedTables: [...syncStatus.failedTables],
  };
}

let syncInFlight: Promise<boolean> | null = null;
let lastSyncAttemptAt = 0;

// v39：讀取就緒判定（冷啟動假空根治）。firstSyncSettled = 至少有
// 一次 sync 完整跑完（成功失敗不論）；lastSyncDbBacked = 最近一次
// sync 有沒有真的 DB module（false = 純 memory 模式，種子＋執行期
// 資料就是全部，沒有「還沒載入」這回事）。
let firstSyncSettled = false;
let lastSyncDbBacked = true;

// ── 背景自癒重試：events 載不到時啟動，先指數退避 3 次、之後每 5
// 分鐘試一次，成功即停。timer unref，不擋 process 結束（測試/關機）。
const RECOVERY_BACKOFF_MS = [1000, 3000, 9000];
const RECOVERY_INTERVAL_MS = 5 * 60 * 1000;
let recoveryActive = false;
let recoveryAttempts = 0;
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;

function stopRecovery(): void {
  recoveryActive = false;
  recoveryAttempts = 0;
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
}

function scheduleRecoveryStep(delay: number): void {
  recoveryTimer = setTimeout(() => {
    void recoveryStep();
  }, delay);
  recoveryTimer.unref?.();
}

async function recoveryStep(): Promise<void> {
  recoveryTimer = null;
  if (!recoveryActive) return;
  recoveryAttempts += 1;
  const ok = await syncFromDb();
  if (ok || !recoveryActive) return; // 成功時 noteSyncOutcome 已停鏈
  scheduleRecoveryStep(
    recoveryAttempts <= RECOVERY_BACKOFF_MS.length
      ? RECOVERY_BACKOFF_MS[recoveryAttempts - 1]!
      : RECOVERY_INTERVAL_MS,
  );
}

function startRecovery(): void {
  if (recoveryActive) return;
  recoveryActive = true;
  recoveryAttempts = 0;
  partyLog({ msg: "db sync recovery started" });
  scheduleRecoveryStep(RECOVERY_BACKOFF_MS[0]!);
}

/** 每次 DB sync 結束都記結果；events 載不到就確保自癒鏈在跑。 */
function noteSyncOutcome(dbBacked: boolean, eventsOk: boolean): void {
  if (!dbBacked) return; // 純 memory 模式（沒設 DB）不是故障，不重試
  if (eventsOk) {
    if (recoveryActive) partyLog({ msg: "db sync recovered" });
    stopRecovery();
  } else {
    startRecovery();
  }
}

/** 單表載入器：查詢＋組新內容＋換入 memory 一次做完；throw 由呼叫端
 * 隔離處理（失敗就不換，舊資料保留）。回傳載入筆數。 */
type TableLoader = (db: Db) => Promise<number>;

const tableLoaders: { key: SyncTableKey; load: TableLoader }[] = [
  {
    key: "events",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, code, title, starts_at, venue, fee, capacity, note, host_name, status, created_at, type, city, seats_taken, contact_note, need_male, need_female, need_any, can_crossdress, beginner_ok, role_note, cover_url, subsidy, group_url, member_note, date_text, time_text
            FROM party_events ORDER BY created_at DESC`,
      );
      const nextEvents = new Map<string, PartyEvent>();
      const nextByCode = new Map<string, string>();
      for (const r of res.rows as Record<string, unknown>[]) {
        const ev = rowToEvent(r);
        nextEvents.set(ev.id, ev);
        nextByCode.set(ev.code, ev.id);
      }
      memory.events.clear();
      for (const [id, ev] of nextEvents) memory.events.set(id, ev);
      memory.byCode.clear();
      for (const [code, id] of nextByCode) memory.byCode.set(code, id);
      return nextEvents.size;
    },
  },
  {
    key: "joins",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, event_id, line_user_id, display_name, created_at, status, contact, note, segment, picture_url, is_test
            FROM party_joins ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyJoin[]>();
      let n = 0;
      for (const r of res.rows as Record<string, unknown>[]) {
        const j = rowToJoin(r);
        const list = next.get(j.eventId) ?? [];
        list.push(j);
        next.set(j.eventId, list);
        n += 1;
      }
      memory.joins.clear();
      for (const [k, v] of next) memory.joins.set(k, v);
      return n;
    },
  },
  {
    // 劇本與密室同存 memory.scripts（kind 區分），兩查詢任一失敗整表
    // 不換，避免只換一半把另一半目錄洗掉。
    key: "scripts",
    load: async (db) => {
      const scriptRes = await db.execute(
        sql`SELECT id, name, players, genres, created_at, kind, city, studio, source, cover_url, cover_file, duration_text, male, female, intro
            FROM party_scripts ORDER BY created_at ASC`,
      );
      const escapeRes = await db.execute(
        sql`SELECT id, name, players, genres, created_at, kind, city, studio, source, cover_url, cover_file, duration_text, male, female, intro
            FROM party_escape_themes ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyScript>();
      for (const r of scriptRes.rows as Record<string, unknown>[]) {
        const s = rowToScript(r);
        next.set(s.id, s);
      }
      for (const r of escapeRes.rows as Record<string, unknown>[]) {
        const s = rowToScript(r);
        next.set(s.id, s);
      }
      memory.scripts.clear();
      for (const [k, v] of next) memory.scripts.set(k, v);
      return next.size;
    },
  },
  {
    key: "venues",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, name, city, kind, district, address, source, created_at, org_type
            FROM party_venues ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyVenue>();
      for (const r of res.rows as Record<string, unknown>[]) {
        const v = rowToVenue(r);
        next.set(v.id, v);
      }
      memory.venues.clear();
      for (const [k, v] of next) memory.venues.set(k, v);
      return next.size;
    },
  },
  {
    key: "questions",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, event_id, line_user_id, display_name, text, created_at
            FROM party_questions ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyQuestion[]>();
      let n = 0;
      for (const r of res.rows as Record<string, unknown>[]) {
        const q = rowToQuestion(r);
        const list = next.get(q.eventId) ?? [];
        list.push(q);
        next.set(q.eventId, list);
        n += 1;
      }
      memory.questions.clear();
      for (const [k, v] of next) memory.questions.set(k, v);
      return n;
    },
  },
  {
    key: "marks",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT script_id, line_user_id, display_name, mark, created_at
            FROM party_script_marks ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyScriptMark[]>();
      let n = 0;
      for (const r of res.rows as Record<string, unknown>[]) {
        const mk = rowToScriptMark(r);
        if (!mk) continue;
        const list = next.get(mk.scriptId) ?? [];
        list.push(mk);
        next.set(mk.scriptId, list);
        n += 1;
      }
      memory.marks.clear();
      for (const [k, v] of next) memory.marks.set(k, v);
      return n;
    },
  },
  {
    key: "scriptComments",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, script_id, line_user_id, display_name, text, created_at
            FROM party_script_comments ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyScriptComment[]>();
      let n = 0;
      for (const r of res.rows as Record<string, unknown>[]) {
        const c = rowToScriptComment(r);
        const list = next.get(c.scriptId) ?? [];
        list.push(c);
        next.set(c.scriptId, list);
        n += 1;
      }
      memory.scriptComments.clear();
      for (const [k, v] of next) memory.scriptComments.set(k, v);
      return n;
    },
  },
  {
    key: "scriptReports",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, script_id, line_user_id, display_name, text, created_at
            FROM party_script_reports ORDER BY created_at ASC`,
      );
      const next: PartyScriptReport[] = [];
      for (const r of res.rows as Record<string, unknown>[]) {
        next.push(rowToScriptReport(r));
      }
      memory.scriptReports = next;
      return next.length;
    },
  },
  {
    key: "wishes",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, theme_name, line_user_id, display_name, created_at
            FROM party_wishes ORDER BY created_at ASC`,
      );
      const next: PartyWish[] = [];
      for (const r of res.rows as Record<string, unknown>[]) {
        next.push(rowToWish(r));
      }
      memory.wishes = next;
      return next.length;
    },
  },
  {
    key: "eventComments",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, event_id, parent_id, line_user_id, display_name, picture_url, text, created_at
            FROM party_event_comments ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyEventComment[]>();
      let n = 0;
      for (const r of res.rows as Record<string, unknown>[]) {
        const c = rowToEventComment(r);
        const list = next.get(c.eventId) ?? [];
        list.push(c);
        next.set(c.eventId, list);
        n += 1;
      }
      memory.eventComments.clear();
      for (const [k, v] of next) memory.eventComments.set(k, v);
      return n;
    },
  },
  {
    key: "eventRatings",
    load: async (db) => {
      const res = await db.execute(
        sql`SELECT id, event_id, line_user_id, display_name, stars, created_at
            FROM party_event_ratings ORDER BY created_at ASC`,
      );
      const next = new Map<string, PartyEventRating[]>();
      let n = 0;
      for (const r of res.rows as Record<string, unknown>[]) {
        const rt = rowToEventRating(r);
        const list = next.get(rt.eventId) ?? [];
        list.push(rt);
        next.set(rt.eventId, list);
        n += 1;
      }
      memory.eventRatings.clear();
      for (const [k, v] of next) memory.eventRatings.set(k, v);
      return n;
    },
  },
];

// ── v34 自動清鎖 ──────────────────────────────────────────────
// sync 撞到等鎖/逾時型錯誤時，研判 DB 端有殭屍 backend 佔著
// party 表的鎖（idle in transaction 不放、或查詢跑到天荒地老）。
// 這裡查 pg_stat_activity＋pg_blocking_pids，只 terminate 符合
// 下列條件、且不是自己（pg_backend_pid 排除）的 backend：
//   (a) 正在擋住 party 查詢的 Lock 等待者（blocker）；
//   (b) idle in transaction 超過 5 分鐘、最後一句碰過 party 表；
//   (c) active 超過 5 分鐘、SQL 涉及 party 表。
// 60 秒內最多跑一次（節流），terminate 名單與結果全記 log 供定案。
let lastLockCleanupAt = 0;
const LOCK_CLEANUP_MIN_INTERVAL_MS = 60_000;

async function clearPartyLocks(db: Db, reason: string): Promise<number> {
  const now = Date.now();
  if (now - lastLockCleanupAt < LOCK_CLEANUP_MIN_INTERVAL_MS) {
    partyLog({ msg: "lock cleanup skipped", reason, why: "throttled" });
    return 0;
  }
  lastLockCleanupAt = now;
  let terminated = 0;
  try {
    const res = await db.execute(
      sql`SELECT a.pid AS pid, a.state AS state,
                 left(a.query, 160) AS query_head,
                 COALESCE(EXTRACT(EPOCH FROM (now() - a.query_start)), 0) AS query_age_s,
                 COALESCE(EXTRACT(EPOCH FROM (now() - a.state_change)), 0) AS state_age_s,
                 CASE
                   WHEN a.pid IN (SELECT unnest(pg_blocking_pids(w.pid)) FROM pg_stat_activity w WHERE w.wait_event_type = 'Lock' AND w.query ILIKE '%party_%') THEN 'blocking-party-waiter'
                   WHEN a.state = 'idle in transaction' THEN 'idle-in-transaction'
                   ELSE 'long-active'
                 END AS lock_reason
          FROM pg_stat_activity a
          WHERE a.pid <> pg_backend_pid()
            AND a.datname = current_database()
            AND a.backend_type = 'client backend'
            AND a.query NOT ILIKE '%pg_stat_activity%'
            AND (
              a.pid IN (SELECT unnest(pg_blocking_pids(w.pid)) FROM pg_stat_activity w WHERE w.wait_event_type = 'Lock' AND w.query ILIKE '%party_%')
              OR (a.state = 'idle in transaction' AND a.query ILIKE '%party_%' AND now() - a.state_change > interval '5 minutes')
              OR (a.state = 'active' AND a.query ILIKE '%party_%' AND now() - a.query_start > interval '5 minutes')
            )`,
    );
    const rows = res.rows as Record<string, unknown>[];
    partyLog({ msg: "lock cleanup scan", reason, candidates: rows.length });
    for (const r of rows) {
      const pid = Number(r.pid);
      if (!Number.isFinite(pid) || pid <= 0) continue;
      partyLog({
        msg: "lock cleanup terminating backend",
        pid,
        state: String(r.state ?? ""),
        lockReason: String(r.lock_reason ?? ""),
        queryAgeS: Math.round(Number(r.query_age_s ?? 0)),
        stateAgeS: Math.round(Number(r.state_age_s ?? 0)),
        query: String(r.query_head ?? ""),
      });
      try {
        await db.execute(sql`SELECT pg_terminate_backend(${pid})`);
        terminated += 1;
      } catch (err) {
        partyLog({ msg: "lock cleanup terminate failed", pid, ...errInfo(err) });
      }
    }
    partyLog({ msg: "lock cleanup done", reason, terminated });
  } catch (err) {
    partyLog({ msg: "lock cleanup failed", reason, ...errInfo(err) });
  }
  return terminated;
}

const LOADER_TIMEOUT_MS = 20_000;

async function doSyncFromDb(): Promise<boolean> {
  lastSyncAttemptAt = Date.now();
  const mod = await loadDbModule();
  lastSyncDbBacked = !!mod;
  if (!mod) {
    await ensureScriptSeeds();
    await ensureVenueSeeds();
    syncStatus.at = Date.now();
    syncStatus.ok = false;
    return false;
  }
  // v33 探針：先打一句 SELECT 1，分辨「整個 DB 連不上」vs「只有
  // DDL 失敗」——兩種病因修法完全不同，log 要能一眼分清。
  let lockish = false;
  try {
    await mod.db.execute(sql`SELECT 1`);
    partyLog({ msg: "db probe ok" });
  } catch (err) {
    if (isLockishError(err)) lockish = true;
    partyLog({ msg: "db probe failed", ...errInfo(err) });
  }
  // v33：建表與讀取脫鉤——ensureTables 已改逐句容錯、永不 throw；
  // 就算它整批失敗（回 -1）或有句子失敗（回 >0），表多半早就存在，
  // 照常逐表 SELECT 載入，不再整批放棄（舊版就是死在這裡：DDL 第一
  // 句失敗 → 47 次 sync 全滅、活動全消失）。失敗只記進 failedTables
  // 供觀測，不翻轉 events 的載入判定。
  let ensureFailures = 0;
  try {
    ensureFailures = await ensureTables(mod.db);
    if (ensureFailures !== 0) {
      partyLog({ msg: "db sync ensureTables had failures", failures: ensureFailures });
    }
  } catch (err) {
    ensureFailures = -1;
    partyLog({ msg: "db sync ensureTables failed", ...errInfo(err) });
  }
  if (lastEnsureLockish) lockish = true;
  const counts: Record<string, number> = {};
  const loaded = new Set<SyncTableKey>();
  const failedLoaders: { key: SyncTableKey; load: TableLoader }[] = [];
  for (const { key, load } of tableLoaders) {
    try {
      counts[key] = await withTimeout(load(mod.db), LOADER_TIMEOUT_MS, `load:${key}`);
      loaded.add(key);
    } catch (err) {
      if (isLockishError(err)) lockish = true;
      failedLoaders.push({ key, load });
      partyLog({ msg: "db sync table failed", table: key, ...errInfo(err) });
    }
  }
  // v34：撞到等鎖/逾時且確實有東西失敗 → 清鎖一次，清掉至少一顆
  // backend 後把 ensure 與失敗的表重跑一次（殭屍鎖不清，重試只是
  // 再等一次逾時；清完重試通常立刻通）。
  if (lockish && (ensureFailures !== 0 || failedLoaders.length > 0)) {
    const killed = await clearPartyLocks(mod.db, "sync-lockish-failure");
    if (killed > 0) {
      if (ensureFailures !== 0) {
        try {
          const ef2 = await ensureTables(mod.db);
          if (ef2 === 0) ensureFailures = 0;
        } catch (err) {
          partyLog({ msg: "db sync ensureTables retry failed", ...errInfo(err) });
        }
      }
      for (const f of [...failedLoaders]) {
        try {
          counts[f.key] = await withTimeout(f.load(mod.db), LOADER_TIMEOUT_MS, `load-retry:${f.key}`);
          loaded.add(f.key);
          failedLoaders.splice(failedLoaders.indexOf(f), 1);
          partyLog({ msg: "db sync table recovered after lock cleanup", table: f.key });
        } catch (err) {
          partyLog({ msg: "db sync table retry failed", table: f.key, ...errInfo(err) });
        }
      }
    }
  }
  const failed: string[] = [];
  if (ensureFailures !== 0) failed.push("ensureTables");
  for (const { key } of tableLoaders) {
    if (!loaded.has(key)) failed.push(key);
  }
  const eventsOk = loaded.has("events");
  // 種子/回填是 best-effort 後處理：失敗只記 log，不翻轉本次 sync 判定
  // （舊版把它們包在同一個 try，種子出錯會連同已載入的資料一起被
  // 記成 sync 失敗）。
  try {
    await ensureScriptSeeds();
    await ensureVenueSeeds();
    if (loaded.has("scripts")) await ensureScriptEnrichment();
  } catch (err) {
    partyLog({ msg: "db sync post-load step failed", ...errInfo(err) });
  }
  syncStatus.at = Date.now();
  syncStatus.ok = eventsOk;
  if (eventsOk) syncStatus.lastSuccessAt = Date.now();
  Object.assign(syncStatus.counts, counts);
  syncStatus.failedTables = failed;
  partyLog({ msg: "db sync done", ok: eventsOk, counts, failedTables: failed });
  noteSyncOutcome(true, eventsOk);
  return eventsOk;
}

/**
 * DB 同步入口（回傳 true = events 已從 DB 載入；false = 純 memory
 * 模式或 events 載不到）。同時只跑一份（in-flight 去重），避免大量
 * 請求/操作同時打 DB。
 */
async function syncFromDb(): Promise<boolean> {
  if (syncInFlight) return syncInFlight;
  const p = doSyncFromDb();
  syncInFlight = p;
  try {
    return await p;
  } finally {
    if (syncInFlight === p) syncInFlight = null;
    firstSyncSettled = true;
  }
}

const READ_SYNC_MIN_INTERVAL_MS = 60 * 1000;

/**
 * 讀取路徑（/party、/g、/s、/scripts、/groups、/stores、/store、
 * /sitemap-party.xml、/me 等所有 party 頁）專用 sync 觸發：
 * v34 起「只觸發、不等待」——handler 一律先用 memory 現有狀態
 * 立即回應（空就回空狀態頁），sync 只在背景跑。舊版在這裡 await
 * 完整 sync，DB 任何一句卡住就整頁永久空白（2026-12-31 事故）。
 * 觸發節流：已有 sync 在跑就跳過；上次嘗試未滿 60 秒也跳過
 * （DB 掛掉時不讓每個請求都去敲 DB；持續失敗由背景自癒鏈接手
 * 重試）。新鮮度：寫入路徑本來就會同步更新 memory，讀取看到的
 * 最多舊一個節流週期（60 秒），換取永不卡死。
 */
function ensureSyncedForRead(): void {
  if (syncInFlight) return;
  if (
    lastSyncAttemptAt > 0 &&
    Date.now() - lastSyncAttemptAt < READ_SYNC_MIN_INTERVAL_MS
  ) {
    return;
  }
  void syncFromDb().catch(() => {
    // syncFromDb 設計上不 throw，這裡是保底，避免背景 promise
    // 意外 reject 變 unhandled。
  });
}

/**
 * v39：頁面讀取的資料就緒狀態（冷啟動假空根治）。
 * - "ready"：memory 裡是真資料（DB 模式曾成功載入，或純 memory
 *   模式已 settle）。之後 sync 再失敗也只算資料較舊，照常出頁。
 * - "pending"：第一次 sync 還沒跑完（冷啟動／剛部署）——此時
 *   memory 是空的，出頁只會是假空/假 404，必須先等。
 * - "failed"：DB 模式、sync 試過但從未成功（DB 掛了）——出頁
 *   也是假空，要給失敗狀態而不是空目錄。
 */
export type PartyDataState = "ready" | "pending" | "failed";

export function getPartyDataState(): PartyDataState {
  if (lastSyncDbBacked && syncStatus.lastSuccessAt > 0) return "ready";
  if (!lastSyncDbBacked && firstSyncSettled) return "ready";
  if (firstSyncSettled) return "failed";
  return "pending";
}

const FAILED_RETRY_GAP_MS = 10_000;

function settleWithin(p: Promise<unknown>, deadline: number): Promise<void> {
  const ms = deadline - Date.now();
  if (ms <= 0) return Promise.resolve();
  return Promise.race([
    p.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      t.unref?.();
    }),
  ]);
}

/**
 * v39：給頁面 handler 用的有界等待——只在「還沒 ready」時才等，
 * ready 時立即回傳（熱路徑零成本）。等法：直接跑/等一次 sync
 * （in-flight 去重，不受讀取節流 60 秒限制）；若它 settle 了卻
 * 沒載到資料，預算內自動再試一次。總等待不超過 timeoutMs；
 * 時間到還沒好就回當下狀態（pending/failed），由 route 出載入
 * 頁，絕不讓 handler 無限期掛住（v34 事故的教訓保留）。
 * failed 狀態且 10 秒內剛試過 → 不重敲 DB，直接回 failed。
 */
export async function waitForPartyData(timeoutMs: number): Promise<PartyDataState> {
  let state = getPartyDataState();
  if (state === "ready") return state;
  if (state === "failed" && Date.now() - lastSyncAttemptAt < FAILED_RETRY_GAP_MS) {
    return state;
  }
  const deadline = Date.now() + Math.max(0, timeoutMs);
  await settleWithin(syncFromDb(), deadline);
  state = getPartyDataState();
  if (state === "ready" || Date.now() >= deadline) return state;
  // 第一次 sync 已 settle 但沒載到（DB 剛醒/短暫錯誤）→ 重試一次。
  await settleWithin(syncFromDb(), deadline);
  return getPartyDataState();
}

function cleanCount(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function rowToEvent(r: Record<string, unknown>): PartyEvent {
  const seatsTotal = Number(r.capacity);
  const needNote = String(r.note ?? "");
  return {
    id: String(r.id),
    code: String(r.code),
    type: r.type === "escape" ? "escape" : r.type === "other" ? "other" : "larp",
    title: String(r.title),
    startsAt: Number(r.starts_at),
    city: String(r.city ?? ""),
    venue: String(r.venue),
    fee: Number(r.fee),
    seatsTotal,
    capacity: seatsTotal,
    seatsTaken: cleanCount(r.seats_taken),
    needNote,
    note: needNote,
    needMale: cleanCount(r.need_male),
    needFemale: cleanCount(r.need_female),
    needAny: cleanCount(r.need_any),
    canCrossdress: cleanCount(r.can_crossdress) > 0,
    beginnerOk: cleanCount(r.beginner_ok) > 0,
    booked: cleanCount(r.booked) > 0,
    roleNote: String(r.role_note ?? ""),
    contactNote: String(r.contact_note ?? ""),
    coverUrl: String(r.cover_url ?? ""),
    subsidy: String(r.subsidy ?? ""),
    groupUrl: String(r.group_url ?? ""),
    memberNote: String(r.member_note ?? ""),
    dateText: String(r.date_text ?? ""),
    timeText: String(r.time_text ?? ""),
    hostName: String(r.host_name),
    status: r.status === "closed" ? "closed" : r.status === "cancelled" ? "cancelled" : "open",
    createdAt: Number(r.created_at),
  };
}

function rowToScript(r: Record<string, unknown>): PartyScript {
  return {
    id: String(r.id),
    name: String(r.name),
    players: cleanCount(r.players),
    genres: String(r.genres ?? ""),
    kind: r.kind === "escape" ? "escape" : "larp",
    city: String(r.city ?? ""),
    studio: String(r.studio ?? ""),
    source: String(r.source ?? ""),
    coverUrl: String(r.cover_url ?? ""),
    coverFile: String(r.cover_file ?? ""),
    durationText: String(r.duration_text ?? ""),
    male: cleanCount(r.male),
    female: cleanCount(r.female),
    intro: String(r.intro ?? ""),
    createdAt: Number(r.created_at),
  };
}

function rowToVenue(r: Record<string, unknown>): PartyVenue {
  return {
    id: String(r.id),
    name: String(r.name),
    city: String(r.city ?? ""),
    kind: r.kind === "escape" ? "escape" : r.kind === "both" ? "both" : "larp",
    district: String(r.district ?? ""),
    address: String(r.address ?? ""),
    source: String(r.source ?? ""),
    orgType: r.org_type === "private" ? "private" as const : "store" as const,
    createdAt: Number(r.created_at),
  };
}

function rowToJoin(r: Record<string, unknown>): PartyJoin {
  return {
    id: String(r.id),
    eventId: String(r.event_id),
    lineUserId: String(r.line_user_id),
    displayName: String(r.display_name),
    pictureUrl: String(r.picture_url ?? ""),
    // v14：status 只認已知值，其餘（含舊資料 null/缺欄）一律視為 accepted。
    // v20：waitlist（候補）為第四值。
    status:
      r.status === "pending" || r.status === "declined" || r.status === "waitlist"
        ? r.status
        : "accepted",
    contact: String(r.contact ?? ""),
    note: String(r.note ?? ""),
    isTest: r.is_test === 1 || r.is_test === true,
    segment:
      r.segment === "male" || r.segment === "female" || r.segment === "any"
        ? r.segment
        : "",
    createdAt: Number(r.created_at),
  };
}

function rowToQuestion(r: Record<string, unknown>): PartyQuestion {
  return {
    id: String(r.id),
    eventId: String(r.event_id),
    lineUserId: String(r.line_user_id),
    displayName: String(r.display_name),
    text: String(r.text),
    createdAt: Number(r.created_at),
  };
}

function rowToScriptMark(r: Record<string, unknown>): PartyScriptMark | null {
  if (r.mark !== "want" && r.mark !== "played") return null;
  return {
    scriptId: String(r.script_id),
    lineUserId: String(r.line_user_id),
    displayName: String(r.display_name ?? ""),
    mark: r.mark,
    createdAt: Number(r.created_at),
  };
}

function rowToScriptComment(r: Record<string, unknown>): PartyScriptComment {
  return {
    id: String(r.id),
    scriptId: String(r.script_id),
    lineUserId: String(r.line_user_id),
    displayName: String(r.display_name),
    text: String(r.text),
    createdAt: Number(r.created_at),
  };
}

function rowToEventComment(r: Record<string, unknown>): PartyEventComment {
  return {
    id: String(r.id),
    eventId: String(r.event_id),
    parentId: String(r.parent_id ?? ""),
    lineUserId: String(r.line_user_id ?? ""),
    displayName: String(r.display_name ?? ""),
    pictureUrl: String(r.picture_url ?? ""),
    text: String(r.text),
    createdAt: Number(r.created_at),
  };
}

function rowToEventRating(r: Record<string, unknown>): PartyEventRating {
  return {
    id: String(r.id),
    eventId: String(r.event_id),
    lineUserId: String(r.line_user_id ?? ""),
    displayName: String(r.display_name ?? ""),
    stars: Number(r.stars ?? 0),
    createdAt: Number(r.created_at),
  };
}

function rowToScriptReport(r: Record<string, unknown>): PartyScriptReport {
  return {
    id: String(r.id),
    scriptId: String(r.script_id),
    lineUserId: String(r.line_user_id ?? ""),
    displayName: String(r.display_name ?? ""),
    text: String(r.text),
    createdAt: Number(r.created_at),
  };
}

function rowToWish(r: Record<string, unknown>): PartyWish {
  return {
    id: String(r.id),
    themeName: String(r.theme_name),
    lineUserId: String(r.line_user_id ?? ""),
    displayName: String(r.display_name ?? ""),
    createdAt: Number(r.created_at),
  };
}

async function dbUpsertScriptMark(mk: PartyScriptMark): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_script_marks (script_id, line_user_id, display_name, mark, created_at)
          VALUES (${mk.scriptId}, ${mk.lineUserId}, ${mk.displayName}, ${mk.mark}, ${mk.createdAt})
          ON CONFLICT (script_id, line_user_id, mark) DO NOTHING`,
    );
  } catch (err) {
    partyLog({ msg: "script mark insert failed, memory only", err: String(err) });
  }
}

async function dbDeleteScriptMark(scriptId: string, lineUserId: string, mark: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`DELETE FROM party_script_marks
          WHERE script_id = ${scriptId} AND line_user_id = ${lineUserId} AND mark = ${mark}`,
    );
  } catch (err) {
    partyLog({ msg: "script mark delete failed, memory only", err: String(err) });
  }
}

async function dbInsertScriptComment(c: PartyScriptComment): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_script_comments (id, script_id, line_user_id, display_name, text, created_at)
          VALUES (${c.id}, ${c.scriptId}, ${c.lineUserId}, ${c.displayName}, ${c.text}, ${c.createdAt})`,
    );
  } catch (err) {
    partyLog({ msg: "script comment insert failed, memory only", err: String(err) });
  }
}

async function dbDeleteScriptComment(id: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_script_comments WHERE id = ${id}`);
  } catch (err) {
    partyLog({ msg: "script comment delete failed, memory only", err: String(err) });
  }
}

async function dbInsertEventComment(c: PartyEventComment): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_event_comments (id, event_id, parent_id, line_user_id, display_name, picture_url, text, created_at)
          VALUES (${c.id}, ${c.eventId}, ${c.parentId}, ${c.lineUserId}, ${c.displayName}, ${c.pictureUrl}, ${c.text}, ${c.createdAt})`,
    );
  } catch (err) {
    partyLog({ msg: "event comment insert failed, memory only", err: String(err) });
  }
}

/** v66：一人一團一筆評分——先刪同人同團舊筆再寫入（重評即覆蓋）。 */
async function dbUpsertEventRating(rt: PartyEventRating): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`DELETE FROM party_event_ratings WHERE event_id = ${rt.eventId} AND line_user_id = ${rt.lineUserId}`,
    );
    await mod.db.execute(
      sql`INSERT INTO party_event_ratings (id, event_id, line_user_id, display_name, stars, created_at)
          VALUES (${rt.id}, ${rt.eventId}, ${rt.lineUserId}, ${rt.displayName}, ${rt.stars}, ${rt.createdAt})`,
    );
  } catch (err) {
    partyLog({ msg: "event rating upsert failed, memory only", err: String(err) });
  }
}

async function dbDeleteEventComment(id: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_event_comments WHERE id = ${id}`);
  } catch (err) {
    partyLog({ msg: "event comment delete failed, memory only", err: String(err) });
  }
}

async function dbInsertScriptReport(rp: PartyScriptReport): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_script_reports (id, script_id, line_user_id, display_name, text, created_at)
          VALUES (${rp.id}, ${rp.scriptId}, ${rp.lineUserId}, ${rp.displayName}, ${rp.text}, ${rp.createdAt})`,
    );
  } catch (err) {
    partyLog({ msg: "script report insert failed, memory only", err: String(err) });
  }
}

async function dbInsertWish(w: PartyWish): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_wishes (id, theme_name, line_user_id, display_name, created_at)
          VALUES (${w.id}, ${w.themeName}, ${w.lineUserId}, ${w.displayName}, ${w.createdAt})`,
    );
  } catch (err) {
    partyLog({ msg: "wish insert failed, memory only", err: String(err) });
  }
}

async function dbInsertQuestion(q: PartyQuestion): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_questions (id, event_id, line_user_id, display_name, text, created_at)
          VALUES (${q.id}, ${q.eventId}, ${q.lineUserId}, ${q.displayName}, ${q.text}, ${q.createdAt})`,
    );
  } catch (err) {
    partyLog({ msg: "question insert failed, memory only", err: String(err) });
  }
}

async function dbInsertEvent(ev: PartyEvent): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_events (id, code, title, starts_at, venue, fee, capacity, note, host_name, status, created_at, type, city, seats_taken, contact_note, need_male, need_female, need_any, can_crossdress, beginner_ok, role_note, cover_url, subsidy, group_url, member_note, date_text, time_text, booked)
          VALUES (${ev.id}, ${ev.code}, ${ev.title}, ${ev.startsAt}, ${ev.venue}, ${ev.fee}, ${ev.seatsTotal}, ${ev.needNote}, ${ev.hostName}, ${ev.status}, ${ev.createdAt}, ${ev.type}, ${ev.city}, ${ev.seatsTaken}, ${ev.contactNote}, ${ev.needMale}, ${ev.needFemale}, ${ev.needAny}, ${ev.canCrossdress ? 1 : 0}, ${ev.beginnerOk ? 1 : 0}, ${ev.roleNote}, ${ev.coverUrl}, ${ev.subsidy}, ${ev.groupUrl}, ${ev.memberNote}, ${ev.dateText}, ${ev.timeText}, ${ev.booked ? 1 : 0})`,
    );
  } catch (err) {
    partyLog({ msg: "event insert failed, memory only", err: String(err) });
  }
}

async function dbInsertJoin(j: PartyJoin): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_joins (id, event_id, line_user_id, display_name, created_at, status, contact, note, segment, picture_url, is_test)
          VALUES (${j.id}, ${j.eventId}, ${j.lineUserId}, ${j.displayName}, ${j.createdAt}, ${j.status}, ${j.contact}, ${j.note}, ${j.segment}, ${j.pictureUrl}, ${j.isTest ? 1 : 0})
          ON CONFLICT (event_id, line_user_id) DO NOTHING`,
    );
  } catch (err) {
    partyLog({ msg: "join insert failed, memory only", err: String(err) });
  }
}

/** v14：審核結果（accept/decline）與婉拒後重新申請的欄位更新。 */
async function dbUpdateJoin(j: PartyJoin): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`UPDATE party_joins SET status = ${j.status}, contact = ${j.contact}, note = ${j.note}, segment = ${j.segment}, display_name = ${j.displayName}, picture_url = ${j.pictureUrl}, is_test = ${j.isTest ? 1 : 0}, created_at = ${j.createdAt}
          WHERE id = ${j.id}`,
    );
  } catch (err) {
    partyLog({ msg: "join update failed, memory only", err: String(err) });
  }
}

async function dbUpdateStatus(id: string, status: PartyEventStatus): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`UPDATE party_events SET status = ${status} WHERE id = ${id}`,
    );
  } catch (err) {
    partyLog({ msg: "status update failed, memory only", err: String(err) });
  }
}

async function dbUpdateStartsAt(id: string, startsAt: number): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`UPDATE party_events SET starts_at = ${startsAt} WHERE id = ${id}`,
    );
  } catch (err) {
    partyLog({ msg: "starts_at update failed, memory only", err: String(err) });
  }
}

/** v22：群組邀請連結更新（開團後補填/更換用）。 */
async function dbUpdateGroupUrl(id: string, groupUrl: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`UPDATE party_events SET group_url = ${groupUrl} WHERE id = ${id}`,
    );
  } catch (err) {
    partyLog({ msg: "group_url update failed, memory only", err: String(err) });
  }
}

async function dbDeleteJoin(joinId: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_joins WHERE id = ${joinId}`);
  } catch (err) {
    partyLog({ msg: "join delete failed, memory only", err: String(err) });
  }
}

async function dbDeleteEvent(id: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_joins WHERE event_id = ${id}`);
    await mod.db.execute(sql`DELETE FROM party_questions WHERE event_id = ${id}`);
    await mod.db.execute(sql`DELETE FROM party_events WHERE id = ${id}`);
  } catch (err) {
    partyLog({ msg: "event delete failed, memory only", err: String(err) });
  }
}

async function dbInsertScript(s: PartyScript): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    if (s.kind === "escape") {
      await mod.db.execute(
        sql`INSERT INTO party_escape_themes (id, name, players, genres, created_at, kind, city, studio, source, cover_url, cover_file, duration_text, male, female, intro)
            VALUES (${s.id}, ${s.name}, ${s.players}, ${s.genres}, ${s.createdAt}, ${s.kind}, ${s.city}, ${s.studio}, ${s.source}, ${s.coverUrl}, ${s.coverFile}, ${s.durationText}, ${s.male}, ${s.female}, ${s.intro})
            ON CONFLICT (id) DO NOTHING`,
      );
    } else {
      await mod.db.execute(
        sql`INSERT INTO party_scripts (id, name, players, genres, created_at, kind, city, studio, source, cover_url, cover_file, duration_text, male, female, intro)
            VALUES (${s.id}, ${s.name}, ${s.players}, ${s.genres}, ${s.createdAt}, ${s.kind}, ${s.city}, ${s.studio}, ${s.source}, ${s.coverUrl}, ${s.coverFile}, ${s.durationText}, ${s.male}, ${s.female}, ${s.intro})
            ON CONFLICT (id) DO NOTHING`,
      );
    }
  } catch (err) {
    partyLog({ msg: "script insert failed, memory only", err: String(err) });
  }
}

async function dbInsertVenue(v: PartyVenue): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_venues (id, name, city, kind, district, address, source, created_at, org_type)
          VALUES (${v.id}, ${v.name}, ${v.city}, ${v.kind}, ${v.district}, ${v.address}, ${v.source}, ${v.createdAt}, ${v.orgType})
          ON CONFLICT (id) DO NOTHING`,
    );
  } catch (err) {
    partyLog({ msg: "venue insert failed, memory only", err: String(err) });
  }
}

async function dbDeleteVenue(id: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_venues WHERE id = ${id}`);
  } catch (err) {
    partyLog({ msg: "venue delete failed, memory only", err: String(err) });
  }
}

async function dbDeleteScript(id: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_scripts WHERE id = ${id}`);
    await mod.db.execute(sql`DELETE FROM party_escape_themes WHERE id = ${id}`);
  } catch (err) {
    partyLog({ msg: "script delete failed, memory only", err: String(err) });
  }
}

// ── 短碼 ────────────────────────────────────────────────────────

// 去掉易混字元（0/o、1/l/i）的短碼字母表，仿 que1go 的 /g/<code> 形式。
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const CODE_LENGTH = 8;

export function generateCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

// ── 驗證 ────────────────────────────────────────────────────────

export interface CreateEventInput {
  type: PartyEventType;
  title: string;
  startsAt: number;
  city: string;
  venue: string;
  fee: number;
  seatsTotal: number;
  seatsTaken: number;
  needNote: string;
  /** v4 缺額步進器三組 */
  needMale: number;
  needFemale: number;
  needAny: number;
  /** v4 可反串 */
  canCrossdress: boolean;
  /** v4 新手可 */
  beginnerOk: boolean;
  /** v63 場次已經訂好 */
  booked: boolean;
  /** v4 指定角色（選填） */
  roleNote: string;
  contactNote: string;
  /** v5 封面圖原始網址（開團選到目錄劇本時帶入），"" = 無 */
  coverUrl: string;
  /** v16 主揪補貼（自由文字），"" = 無 */
  subsidy: string;
  /** v22 LINE 群組邀請連結（https://line.me/…），"" = 未設 */
  groupUrl: string;
  /** v26 給成員的話（私密，只有被接受的成員看得到），"" = 未設 */
  memberNote: string;
  /** v26 日期待定文字（"" = 有確定日期；非空時 startsAt 可為 0） */
  dateText: string;
  /** v26 時間待定文字（"" = 有確定時間） */
  timeText: string;
  hostName: string;
}

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (t.length === 0 || t.length > max) return null;
  return t;
}

/** 可空文字欄位：undefined/null 視為 ""，非字串或超長回 null。 */
function cleanOptionalText(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (t.length > max) return null;
  return t;
}

/** v5 封面網址：可空；有值必須是 http(s) 開頭（擋 javascript: 等注入）。 */
function cleanCoverUrl(v: unknown): string | null {
  const t = cleanOptionalText(v, 500);
  if (t === null) return null;
  if (t !== "" && !/^https?:\/\//i.test(t)) return null;
  return t;
}

/**
 * v22 群組邀請連結：可空；有值必須是 https://line.me/ 開頭（LINE 群組
 * 邀請連結的官方格式，例 https://line.me/ti/g/xxxx），擋其他網址混入
 * 「加入 LINE 群組」按鈕。
 */
export function cleanGroupUrl(v: unknown): string | null {
  const t = cleanOptionalText(v, 500);
  if (t === null) return null;
  if (t !== "" && !/^https:\/\/line\.me\//i.test(t)) return null;
  return t;
}

/** v29：把 epoch ms 換成 Asia/Taipei 的日期 key（YYYY-MM-DD），供日期先後比對。 */
export function taipeiDateKey(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * v29：日期不可早於今天（Asia/Taipei、日期粒度——今天整天都算合法）。
 * 站主實測開團選了過去日期（2026/11/18）照樣建團成功、還被系統當
 * 已結束（管理卡片按鈕變「重新開啟」）才補此驗。開團（validateCreateEvent）
 * 與改時間（reschedule route）共用；日期待定沒有日期、不走這支。
 * 合法回 null，不合法回給人看的錯誤訊息。
 */
export function pastEventDateError(startsAt: number, now: number = Date.now()): string | null {
  if (!Number.isFinite(startsAt) || startsAt <= 0) return null;
  return taipeiDateKey(startsAt) < taipeiDateKey(now)
    ? "日期不能選過去的日期，請選今天或之後的日期（日期未定的話請用「日期待定」）"
    : null;
}

export function validateCreateEvent(
  raw: Record<string, unknown>,
): { ok: true; value: CreateEventInput } | { ok: false; error: string } {
  const title = cleanText(raw.title, 60);
  if (!title) return { ok: false, error: "title 必填（1–60 字）" };
  const venue = cleanText(raw.venue, 100);
  if (!venue) return { ok: false, error: "venue 必填（1–100 字）" };
  const hostName = cleanText(raw.hostName, 30);
  if (!hostName) return { ok: false, error: "hostName 必填（1–30 字）" };
  // v2 欄位：新名優先，v1 舊名（note）仍接受。
  const needNote = cleanOptionalText(raw.needNote ?? raw.note, 100);
  if (needNote === null) return { ok: false, error: "needNote 最多 100 字" };
  const contactNote = cleanOptionalText(raw.contactNote, 200);
  if (contactNote === null) return { ok: false, error: "contactNote 最多 200 字" };
  const memberNote = cleanOptionalText(raw.memberNote, 500);
  if (memberNote === null) return { ok: false, error: "memberNote 最多 500 字" };
  const city = cleanOptionalText(raw.city, 20);
  if (city === null) return { ok: false, error: "city 最多 20 字" };
  let type: PartyEventType = "larp";
  if (raw.type !== undefined && raw.type !== null && raw.type !== "") {
    if (raw.type !== "larp" && raw.type !== "escape" && raw.type !== "other") {
      return { ok: false, error: "type 必須是 larp（劇本殺）、escape（密室）或 other（其他局）" };
    }
    type = raw.type;
  }
  // v26：日期待定（dateText 非空）時 startsAt 可缺/為 0，createEvent
  // 會以建立日 +90 天當排序與到期錨點；沒有待定文字時維持必填。
  let dateText = cleanOptionalText(raw.dateText, 30);
  if (dateText === null) return { ok: false, error: "dateText 最多 30 字" };
  // v66：只勾「日期待定」沒填文字 → 存固定文字「日期待定」（對照
  // que1go：待定是一個選項，不必自己想一段文字才能開團）。團頁與
  // 列表本來就照 dateText 顯示，所以存了就到處顯示「日期待定」。
  if (!dateText && raw.dateTbd === true) dateText = "日期待定";
  const timeText = cleanOptionalText(raw.timeText, 30);
  if (timeText === null) return { ok: false, error: "timeText 最多 30 字" };
  const startsAt = Number(raw.startsAt ?? 0);
  if (!dateText && (!Number.isFinite(startsAt) || startsAt <= 0)) {
    return { ok: false, error: "startsAt 必須是 epoch ms" };
  }
  if (dateText && Number.isFinite(startsAt) && startsAt < 0) {
    return { ok: false, error: "startsAt 必須是 epoch ms" };
  }
  // v29：有確定日期（非日期待定）時，日期不可早於今天（Asia/Taipei）。
  // 待定（dateText 非空）沒有日期、startsAt 只是錨點，不在此擋。
  if (!dateText) {
    const pastErr = pastEventDateError(startsAt);
    if (pastErr) return { ok: false, error: pastErr };
    // v50：有確定時間（非時間待定）時，連「今天但時間已過」也擋——
    // 對齊缺一角的「這個時間已經過了」（站主 2026-12-31 錄影）。
    // 時間待定（timeText 非空）時 startsAt 只是當天錨點，不擋。
    if (!timeText && startsAt <= Date.now()) {
      return { ok: false, error: "這個時間已經過了，請選未來的時間" };
    }
  }
  const fee = Number(raw.fee ?? 0);
  if (!Number.isInteger(fee) || fee < 0 || fee > 100000) {
    return { ok: false, error: "fee 必須是 0–100000 的整數" };
  }
  // v2 欄位：seatsTotal 優先，v1 的 capacity 仍接受。
  const seatsTotal = Number(raw.seatsTotal ?? raw.capacity);
  if (!Number.isInteger(seatsTotal) || seatsTotal < 1 || seatsTotal > 99) {
    return { ok: false, error: "seatsTotal 必須是 1–99 的整數" };
  }
  let seatsTaken = Number(raw.seatsTaken ?? 0);
  if (!Number.isInteger(seatsTaken) || seatsTaken < 0 || seatsTaken > 99) {
    return { ok: false, error: "seatsTaken 必須是 0–99 的整數" };
  }
  // v4 缺額步進器：needMale/needFemale/needAny 任一有給才啟用新邏輯。
  // 缺額總數 > 0 時以它為準反推 seatsTaken = seatsTotal − 缺額總數
  // （維持 spotsLeft = seatsTotal − seatsTaken − joins 的既有公式：
  // 開團當下 spotsLeft 就等於步進器設的缺額），此時 raw 的 seatsTaken
  // 不再單獨驗上限（會被反推值覆寫）。needSum = 0 或沒給 need 欄位
  // 時走 v1–v3 舊邏輯：seatsTaken 照 raw、上限照驗。
  const needMale = parseNeedCount(raw.needMale);
  if (needMale === null) return { ok: false, error: "needMale 必須是 0–99 的整數" };
  const needFemale = parseNeedCount(raw.needFemale);
  if (needFemale === null) return { ok: false, error: "needFemale 必須是 0–99 的整數" };
  const needAny = parseNeedCount(raw.needAny);
  if (needAny === null) return { ok: false, error: "needAny 必須是 0–99 的整數" };
  const needSum = needMale + needFemale + needAny;
  if (needSum > 0) {
    if (needSum > seatsTotal) {
      return { ok: false, error: "缺額總數（缺男+缺女+不限）不可大於總名額 seatsTotal" };
    }
    seatsTaken = seatsTotal - needSum;
  } else if (seatsTaken > seatsTotal) {
    return { ok: false, error: "seatsTaken 不可大於總名額 seatsTotal" };
  }
  const roleNote = cleanOptionalText(raw.roleNote, 100);
  if (roleNote === null) return { ok: false, error: "roleNote 最多 100 字" };
  const coverUrl = cleanCoverUrl(raw.coverUrl);
  if (coverUrl === null) return { ok: false, error: "coverUrl 必須是 http(s) 網址（最多 500 字）" };
  const subsidy = cleanOptionalText(raw.subsidy, 50);
  if (subsidy === null) return { ok: false, error: "subsidy 最多 50 字" };
  const groupUrl = cleanGroupUrl(raw.groupUrl);
  if (groupUrl === null) {
    return { ok: false, error: "groupUrl 必須是 https://line.me/ 開頭的群組邀請連結（最多 500 字）" };
  }
  return {
    ok: true,
    value: {
      type,
      title,
      venue,
      hostName,
      city,
      coverUrl,
      subsidy,
      groupUrl,
      memberNote,
      dateText,
      timeText,
      needNote,
      needMale,
      needFemale,
      needAny,
      canCrossdress: parseBool(raw.canCrossdress),
      beginnerOk: parseBool(raw.beginnerOk),
      booked: parseBool(raw.booked),
      roleNote,
      contactNote,
      startsAt: Math.floor(startsAt),
      fee,
      seatsTotal,
      seatsTaken,
    },
  };
}

/** v4 步進器欄位：undefined/null 視為 0；非 0–99 整數回 null。 */
function parseNeedCount(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 99) return null;
  return n;
}

/** v4 布林欄位：true/1/"true"/"1" 才算 true，其餘（含未給）一律 false。 */
function parseBool(v: unknown): boolean {
  return v === true || v === 1 || v === "true" || v === "1";
}

const LINE_USER_ID_RE = /^[A-Za-z0-9_-]{5,64}$/;

export interface JoinInput {
  lineUserId: string;
  displayName: string;
  /** v22：LINE 頭像網址（後端以 idToken 驗證值為準；舊路徑由前端帶入），"" = 無 */
  pictureUrl: string;
  /** v14：聯絡方式；v22 起 web 申請改必填（主揪靠它加好友）。bot 申請走
   * joinEvent 直呼、不經 validateJoinInput，可留空（靠 LINE 身分聯絡）。 */
  contact: string;
  /** v14：申請備註（選填） */
  note: string;
  /** v14：申請的性別段（選填，"" = 未選） */
  segment: PartyJoinSegment;
  /** v20：候補模式（滿團時改排候補，不回額滿錯誤） */
  waitlist?: boolean;
}

export function validateJoinInput(
  raw: Record<string, unknown>,
): { ok: true; value: JoinInput } | { ok: false; error: string } {
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  if (!LINE_USER_ID_RE.test(lineUserId)) {
    return { ok: false, error: "lineUserId 格式不正確" };
  }
  const displayName = cleanText(raw.displayName, 50);
  if (!displayName) return { ok: false, error: "displayName 必填（1–50 字）" };
  // v22：聯絡方式改必填——主揪審核後要靠它加好友（LINE ID 或電話）。
  const contact = cleanOptionalText(raw.contact, 100);
  if (contact === null) return { ok: false, error: "contact 最多 100 字" };
  if (!contact) {
    return { ok: false, error: "請填聯絡方式（你的 LINE ID 或電話），主揪確認後才找得到你" };
  }
  const note = cleanOptionalText(raw.note, 200) ?? "";
  // v22：頭像網址只收 https（LINE CDN），其他值一律丟棄不擋申請。
  const pictureUrl =
    typeof raw.pictureUrl === "string" && /^https:\/\//i.test(raw.pictureUrl.trim()) && raw.pictureUrl.trim().length <= 1000
      ? raw.pictureUrl.trim()
      : "";
  const segment: PartyJoinSegment =
    raw.segment === "male" || raw.segment === "female" || raw.segment === "any"
      ? raw.segment
      : "";
  // v20：滿團候補模式旗標（/g 頁「我要候補」才會帶；bot 路徑不帶）。
  const waitlist = raw.waitlist === true;
  return { ok: true, value: { lineUserId, displayName, pictureUrl, contact, note, segment, waitlist } };
}

// ── 主要操作 ────────────────────────────────────────────────────

export async function createEvent(input: CreateEventInput): Promise<PartyEvent> {
  await syncFromDb();
  // v50 注意：曾試在這裡做「10 秒內整份 payload 相同就回既有團」的
  // 防重複送出，但 party12 留言串測試證明：短時間內連開兩團一模一樣
  // 的團是合法情境（同場加開、測試），服務層合併會把兩團變一團、
  // 連留言 parentId 的跨團檢查都被繞過。防重複送出改由各客戶端在
  // 送出時鎖按鈕（管理頁完成鈕已做），服務層不合併。
  let code = generateCode();
  for (let i = 0; i < 5 && memory.byCode.has(code); i++) code = generateCode();
  // v4：用步進器開團（needSum > 0）且沒另填 needNote 時，自動把組字存進
  // needNote，讓 OG 海報等只讀 needNote 的舊消費者也顯示正確缺額。
  const needSum = input.needMale + input.needFemale + input.needAny;
  const needNote =
    input.needNote ||
    (needSum > 0
      ? formatNeed({
          needMale: input.needMale,
          needFemale: input.needFemale,
          needAny: input.needAny,
          canCrossdress: input.canCrossdress,
          needNote: "",
        })
      : "");
  const now = Date.now();
  const ev: PartyEvent = {
    id: randomUUID(),
    code,
    type: input.type,
    title: input.title,
    // v26：日期待定且沒給 startsAt → 建立日 +90 天當錨點（排序/到期
    // 用；90 天內不會被 listPublicEvents 的「未開始」篩選誤殺，
    // 過了錨點就自然下架，主揪確定日期後用改時間更新）。
    startsAt: input.startsAt > 0 ? input.startsAt : now + 90 * 24 * 3600 * 1000,
    city: input.city,
    venue: input.venue,
    fee: input.fee,
    seatsTotal: input.seatsTotal,
    capacity: input.seatsTotal,
    seatsTaken: input.seatsTaken,
    needNote,
    note: needNote,
    needMale: input.needMale,
    needFemale: input.needFemale,
    needAny: input.needAny,
    canCrossdress: input.canCrossdress,
    beginnerOk: input.beginnerOk,
    booked: input.booked,
    roleNote: input.roleNote,
    contactNote: input.contactNote,
    coverUrl: input.coverUrl,
    subsidy: input.subsidy,
    groupUrl: input.groupUrl || "",
    memberNote: input.memberNote || "",
    dateText: input.dateText || "",
    timeText: input.timeText || "",
    hostName: input.hostName,
    status: "open",
    createdAt: now,
  };
  memory.events.set(ev.id, ev);
  memory.byCode.set(ev.code, ev.id);
  memory.joins.set(ev.id, []);
  await dbInsertEvent(ev);
  return ev;
}

/**
 * v4 缺額顯示組字（各顯示面共用）：
 * - 步進器三組有值（總和 > 0）→「缺 2 女・1 男・不限 3 位」式組字
 *   （女→男→不限的順序；只有第一組帶「缺」字），勾了可反串加註
 *   「・可反串」。
 * - 三組皆 0（舊資料/自訂路徑）→ 退回 needNote 自由文字（v1 相容）。
 * 型別故意放寬：v1 測試的假物件沒有新欄位，undefined 一律當 0/""。
 */
export function formatNeed(ev: {
  needMale?: number;
  needFemale?: number;
  needAny?: number;
  canCrossdress?: boolean;
  needNote?: string;
  note?: string;
}): string {
  const f = ev.needFemale ?? 0;
  const m = ev.needMale ?? 0;
  const a = ev.needAny ?? 0;
  if (f + m + a > 0) {
    const segs: string[] = [];
    if (f > 0) segs.push(`缺 ${f} 女`);
    if (m > 0) segs.push(f > 0 ? `${m} 男` : `缺 ${m} 男`);
    if (a > 0) segs.push(`不限 ${a} 位`);
    if (ev.canCrossdress) segs.push("可反串");
    return segs.join("・");
  }
  return ev.needNote ?? ev.note ?? "";
}

/**
 * v26：主揪補貼徽章字（各顯示面共用）——純數字金額 →「↓補貼 N 元」
 * （對照缺一角的黃色補貼標）；舊資料的自由文字 →「主揪補貼：xxx」；
 * 空字串 → ""（不顯示）。
 */
export function subsidyBadgeText(subsidy: string | undefined): string {
  const s = (subsidy ?? "").trim();
  if (!s) return "";
  if (/^\d+$/.test(s)) return `↓補貼 ${Number(s).toLocaleString("zh-Hant")} 元`;
  return `主揪補貼：${s}`;
}

/** v4 徽章字串（顯示面用）：可反串 / 新手可，有哪個列哪個。
 * v63：加「場次已訂」。 */
export function needBadges(ev: { canCrossdress?: boolean; beginnerOk?: boolean; booked?: boolean }): string[] {
  const out: string[] = [];
  if (ev.canCrossdress) out.push("可反串");
  if (ev.beginnerOk) out.push("新手可");
  if (ev.booked) out.push("場次已訂");
  return out;
}

// ── v4 劇本目錄 CRUD ────────────────────────────────────────────

export interface CreateScriptInput {
  name: string;
  players: number;
  genres: string;
  /** v5 分類（預設 larp）；目錄只有 larp/escape 兩類 */
  kind: "larp" | "escape";
  /** v5 城市（"" = 不限地區） */
  city: string;
  /** v5 店家/工作室（"" = 未指定） */
  studio: string;
  /** v5 來源標記（管理頁手動新增留空） */
  source: string;
  /** v5 封面圖原始網址（選填，貼網址即可） */
  coverUrl: string;
  /** v5 封面圖本機存檔相對路徑（抓取管線寫入；管理頁手動新增留空） */
  coverFile: string;
  /** v8 時長文字（"" = 未標示） */
  durationText: string;
  /** v8 男性角色數（0 = 未標示） */
  male: number;
  /** v8 女性角色數（0 = 未標示） */
  female: number;
  /** v8 簡介（"" = 尚無） */
  intro: string;
}

export function validateCreateScript(
  raw: Record<string, unknown>,
): { ok: true; value: CreateScriptInput } | { ok: false; error: string } {
  const name = cleanText(raw.name, 60);
  if (!name) return { ok: false, error: "name 必填（1–60 字）" };
  const playersRaw = raw.players ?? 0;
  const players = Number(playersRaw);
  if (!Number.isInteger(players) || players < 0 || players > 99) {
    return { ok: false, error: "players 必須是 0–99 的整數" };
  }
  const genres = cleanOptionalText(raw.genres, 60);
  if (genres === null) return { ok: false, error: "genres 最多 60 字" };
  let kind: PartyEventType = "larp";
  if (raw.kind !== undefined && raw.kind !== null && raw.kind !== "") {
    if (raw.kind !== "larp" && raw.kind !== "escape") {
      return { ok: false, error: "kind 必須是 larp（劇本殺）或 escape（密室）" };
    }
    kind = raw.kind;
  }
  const city = cleanOptionalText(raw.city, 20);
  if (city === null) return { ok: false, error: "city 最多 20 字" };
  const studio = cleanOptionalText(raw.studio, 60);
  if (studio === null) return { ok: false, error: "studio 最多 60 字" };
  const source = cleanOptionalText(raw.source, 30);
  if (source === null) return { ok: false, error: "source 最多 30 字" };
  const coverUrl = cleanCoverUrl(raw.coverUrl);
  if (coverUrl === null) return { ok: false, error: "coverUrl 必須是 http(s) 網址（最多 500 字）" };
  const coverFile = cleanOptionalText(raw.coverFile, 300);
  if (coverFile === null) return { ok: false, error: "coverFile 最多 300 字" };
  const durationText = cleanOptionalText(raw.durationText, 60);
  if (durationText === null) return { ok: false, error: "durationText 最多 60 字" };
  const male = Number(raw.male ?? 0);
  if (!Number.isInteger(male) || male < 0 || male > 99) {
    return { ok: false, error: "male 必須是 0–99 的整數" };
  }
  const female = Number(raw.female ?? 0);
  if (!Number.isInteger(female) || female < 0 || female > 99) {
    return { ok: false, error: "female 必須是 0–99 的整數" };
  }
  const intro = cleanOptionalText(raw.intro, 2000);
  if (intro === null) return { ok: false, error: "intro 最多 2000 字" };
  return { ok: true, value: { name, players, genres, kind, city, studio, source, coverUrl, coverFile, durationText, male, female, intro } };
}

/** 劇本目錄（照建立順序，種子在最前面）。 */
export async function listScripts(): Promise<PartyScript[]> {
  ensureSyncedForRead();
  const all = [...memory.scripts.values()].sort((a, b) => a.createdAt - b.createdAt);
  // v19：掛上「玩過」標記（自然鍵對名，見 playedInfoFor）。
  // v25：劇點標記掛在另一個欄位（spotPlayed），兩者分開存、互不覆蓋。
  for (const s of all) {
    if (!s.played) {
      const info = playedInfoFor(s.name, s.studio);
      if (info) s.played = info;
    }
    if (!s.spotPlayed) {
      const spot = spotPlayedInfoFor(s.name, s.studio);
      if (spot) s.spotPlayed = spot;
    }
    // v48：密室主題掛逃脫吧類型分類，並併入 genres（冪等：類型已在
    // genres 裡就不重複加），讓管理頁／公開目錄的「類型」篩選吃得到。
    if (s.kind === "escape" && !s.escapeType) {
      const t = escapeTypeFor(s.name, s.studio);
      if (t) {
        s.escapeType = t;
        const tokens = (s.genres || "").split(/[・、,\/／\s]+/).filter(Boolean);
        if (!tokens.includes(t)) s.genres = [t, ...tokens].join("・");
      }
    }
    // v53：密室主題掛逃脫吧價格參考（開團自動帶費＋/s 頁分級表）。
    if (s.kind === "escape" && !s.priceInfo) {
      const p = escapePriceFor(s.name, s.studio);
      if (p) s.priceInfo = p;
    }
    // v60：密室主題掛逃脫吧評分（目錄卡與 /s 頁 ⭐）。
    if (s.kind === "escape" && !s.rating) {
      const r = escapeRatingFor(s.name, s.studio);
      if (r) s.rating = r;
    }
    // v61：密室主題補逃脫吧 genres（複合詞如「恐怖驚悚」）。原本
    // 靠 sync 時的一次性 enrich 回填，實測正式站多數列沒吃到、
    // in-memory 模式更不會跑；改在 listScripts 冪等補上（只補
    // 還沒出現的詞），供目錄合集／類型磚／g 篩選子字串對照。
    if (s.kind === "escape") {
      const e = ESCAPE_ENRICH_BY_NAME.get(s.name);
      if (e && e.genres) {
        for (const t of e.genres.split(/[、,，]/).map((x) => x.trim()).filter(Boolean)) {
          if (!(s.genres || "").includes(t)) {
            s.genres = s.genres ? `${s.genres}、${t}` : t;
          }
        }
      }
    }
  }
  return all;
}

export async function createScript(input: CreateScriptInput): Promise<PartyScript> {
  await syncFromDb();
  const rec: PartyScript = {
    id: randomUUID(),
    name: input.name,
    players: input.players,
    genres: input.genres,
    kind: input.kind,
    city: input.city,
    studio: input.studio,
    source: input.source,
    coverUrl: input.coverUrl,
    coverFile: input.coverFile,
    durationText: input.durationText,
    male: input.male,
    female: input.female,
    intro: input.intro,
    createdAt: Date.now(),
  };
  memory.scripts.set(rec.id, rec);
  await dbInsertScript(rec);
  return rec;
}

/** 刪除目錄裡的一本劇本；找不到回 false。 */
export async function deleteScript(id: string): Promise<boolean> {
  await syncFromDb();
  if (!memory.scripts.has(id)) return false;
  memory.scripts.delete(id);
  await dbDeleteScript(id);
  return true;
}

// ── v5 目錄查詢（地區動態篩選＋彙總） ──────────────────────────

export interface CatalogFilter {
  kind?: PartyEventType;
  city?: string;
  /**
   * v46：玩過篩選模式（站主 2026-12-31 晚要求把「玩過篩選」加回
   * 管理頁——v38 移除切換後他找不到玩過的本）。預設 exclude（公開
   * 目錄與選本器維持 v38 定版：玩過不進頁面）；only/all 只給管理
   * 頁 API 用，讓站主自己切換查玩過清單。
   */
  playedMode?: "exclude" | "only" | "all";
}

export interface ScriptCatalog {
  scripts: PartyScript[];
  /** 彙總：篩選結果中不重複的 studio 數（有標店家的才算） */
  studioCount: number;
  /** 彙總：篩選結果的劇本/主題數 */
  scriptCount: number;
  /** 該 kind 底下有資料的城市（動態產生，給地區點選用；不含「不限」） */
  cities: string[];
  /** v38：該 kind 底下被「玩過」排除的本數（選本器彙總行顯示用） */
  playedHidden: number;
}

/** v38：「玩過」目錄標記判定（逃脫吧 played ∪ 劇點 spotPlayed）。 */
export function isScriptPlayed(s: PartyScript): boolean {
  return Boolean(s.played || s.spotPlayed);
}

/**
 * v38：站主個人「玩過」標記（v21 marks，uid = OWNER_LINE_USER_ID）
 * 命中的 script id 集合。env 未設時回空集合。
 */
export function ownerPlayedScriptIds(): Set<string> {
  const ownerId = (process.env.OWNER_LINE_USER_ID ?? "").trim();
  const out = new Set<string>();
  if (!ownerId) return out;
  for (const [scriptId, list] of memory.marks) {
    if (list.some((m) => m.lineUserId === ownerId && m.mark === "played")) {
      out.add(scriptId);
    }
  }
  return out;
}

/**
 * v38：「玩過」聯集（逃脫吧 ∪ 劇點 ∪ 站主個人標記）的 script id 集合。
 * 站主指示（2026-12-31）：玩過的不要渲進目錄／選本器頁面，預設排除；
 * 要看去 /played 玩過清單。
 */
export function playedScriptIds(scripts: PartyScript[]): Set<string> {
  const out = ownerPlayedScriptIds();
  for (const s of scripts) if (isScriptPlayed(s)) out.add(s.id);
  return out;
}

/**
 * 劇本目錄動態查詢：
 * - kind 有給才篩分類。
 * - city 有給時，列出 city 相同 **或 city 為空（不限地區）** 的劇本
 *   ——不限地區的劇本在每個地區都可玩，彙總數字與列表一致。
 * - cities 只看 kind（不看 city），讓 UI 能列出該分類所有有資料的城市。
 * - v38：玩過的（playedScriptIds 聯集）一律排除、不進選本器；
 *   被排除的本數（kind 口徑）回 playedHidden 給彙總行顯示。
 */
export async function listScriptsCatalog(filter: CatalogFilter = {}): Promise<ScriptCatalog> {
  const all = await listScripts();
  const playedIds = playedScriptIds(all);
  const kindAll = filter.kind ? all.filter((s) => s.kind === filter.kind) : all;
  const playedHidden = kindAll.filter((s) => playedIds.has(s.id)).length;
  // v46：playedMode——exclude（預設）排除玩過；only 只回玩過；
  // all 全部回。only/all 只由管理頁 API 傳入，公開頁不傳＝exclude。
  const mode = filter.playedMode ?? "exclude";
  const byKind =
    mode === "only"
      ? kindAll.filter((s) => playedIds.has(s.id))
      : mode === "all"
        ? kindAll
        : kindAll.filter((s) => !playedIds.has(s.id));
  const cities: string[] = [];
  for (const s of byKind) {
    if (s.city && !cities.includes(s.city)) cities.push(s.city);
  }
  const scripts = filter.city
    ? byKind.filter((s) => s.city === filter.city || s.city === "")
    : byKind;
  const studios = new Set(scripts.map((s) => s.studio).filter(Boolean));
  return { scripts, studioCount: studios.size, scriptCount: scripts.length, cities, playedHidden };
}

// ── v8 劇本專屬頁（對照缺一角 /s 頁） ─────────────────────────

export interface ScriptDetail {
  script: PartyScript;
  /** 哪裡玩得到：同名劇本所有 studio 對應的場地（含地址），去重 */
  venues: PartyVenue[];
  /** 這本現在缺人的團（title 同名、open、未過期），照時間近到遠 */
  openEvents: PartyEventWithJoins[];
  /** v21：評論列表（舊到新） */
  comments: PartyScriptComment[];
  /** v21：想玩／玩過計數（per-user 標記彙總） */
  markCounts: { want: number; played: number };
  /** v21：「喜歡這本，也可以看」——同 kind、類型重疊優先，最多 10 本（同名去重） */
  related: PartyScript[];
  /** v60：逃脫吧工作室資料（只有 escape 且 studio 對得到工作室時有） */
  firm: PartyFirm | null;
}

/**
 * 劇本專屬頁資料：以單筆 script 為主，彙整同名劇本在其他店家的
 * 場地（含地址）與目前同名開團。找不到 id 回 null。
 */
export async function getScriptDetail(id: string): Promise<ScriptDetail | null> {
  const all = await listScripts();
  const script = all.find((s) => s.id === id);
  if (!script) return null;
  // v20：劇本殺與密室嚴格分開——同名彙整只看同 kind 的列，店家也只配
  // 同 kind 的場地，不混表。
  const studioNames = new Set(
    all
      .filter((s) => s.name === script.name && s.kind === script.kind)
      .map((s) => s.studio)
      .filter(Boolean),
  );
  const venues = (await listVenues()).filter(
    (v) => studioNames.has(v.name) && (v.kind === script.kind || v.kind === "both"),
  );
  const events = await listEvents();
  const now = Date.now();
  // v20：「這本現在缺人的團」只列未滿且還沒開始的同 kind 團（照範本）。
  const openEvents = events
    .filter(
      (e) =>
        e.title === script.name &&
        e.type === script.kind &&
        e.status === "open" &&
        e.startsAt > now &&
        e.spotsLeft > 0,
    )
    .sort((a, b) => a.startsAt - b.startsAt);
  // v21：評論與標記計數（memory 已由 listScripts 的 sync 載入）。
  const comments = [...(memory.scriptComments.get(script.id) ?? [])].sort(
    (a, b) => a.createdAt - b.createdAt,
  );
  const marks = memory.marks.get(script.id) ?? [];
  const markCounts = {
    want: marks.filter((m) => m.mark === "want").length,
    played: marks.filter((m) => m.mark === "played").length,
  };
  // v21：相關推薦——同 kind、排除同名（含自己其他城市列），類型重疊
  // 多的優先，其次同城市；同名只取一列（封面優先）。
  const myGenres = new Set(
    script.genres.split(/[・、,\/／\s]+/).map((g) => g.trim()).filter(Boolean),
  );
  const seenNames = new Set<string>([script.name]);
  const candidates: Array<{ sc: PartyScript; score: number }> = [];
  for (const s of all) {
    if (s.kind !== script.kind || seenNames.has(s.name)) continue;
    seenNames.add(s.name);
    const overlap = s.genres
      .split(/[・、,\/／\s]+/)
      .map((g) => g.trim())
      .filter((g) => g && myGenres.has(g)).length;
    candidates.push({ sc: s, score: overlap * 10 + (s.city === script.city && s.city ? 1 : 0) });
  }
  const related = candidates
    .sort((a, b) => b.score - a.score || a.sc.createdAt - b.sc.createdAt)
    .slice(0, 10)
    .map((c) => c.sc);
  // v60：escape 主題帶工作室資料（介紹／場館／謝幕），/s 頁顯示。
  const firm =
    script.kind === "escape" ? (firmForStudio(script.studio) ?? null) : null;
  return { script, venues, openEvents, comments, markCounts, related, firm };
}

// ── v5 場地目錄 CRUD ────────────────────────────────────────────

export interface CreateVenueInput {
  name: string;
  city: string;
  kind: PartyVenueKind;
  district: string;
  address: string;
  source: string;
  orgType: "store" | "private";
}

export function validateCreateVenue(
  raw: Record<string, unknown>,
): { ok: true; value: CreateVenueInput } | { ok: false; error: string } {
  const name = cleanText(raw.name, 60);
  if (!name) return { ok: false, error: "name 必填（1–60 字）" };
  const city = cleanText(raw.city, 20);
  if (!city) return { ok: false, error: "city 必填（1–20 字）" };
  let kind: PartyVenueKind = "larp";
  if (raw.kind !== undefined && raw.kind !== null && raw.kind !== "") {
    if (raw.kind !== "larp" && raw.kind !== "escape" && raw.kind !== "both") {
      return { ok: false, error: "kind 必須是 larp / escape / both" };
    }
    kind = raw.kind;
  }
  const district = cleanOptionalText(raw.district, 20);
  if (district === null) return { ok: false, error: "district 最多 20 字" };
  const address = cleanOptionalText(raw.address, 120);
  if (address === null) return { ok: false, error: "address 最多 120 字" };
  const source = cleanOptionalText(raw.source, 30);
  if (source === null) return { ok: false, error: "source 最多 30 字" };
  let orgType: "store" | "private" = inferVenueOrgType(name);
  if (raw.orgType !== undefined && raw.orgType !== null && raw.orgType !== "") {
    if (raw.orgType !== "store" && raw.orgType !== "private") {
      return { ok: false, error: "orgType 必須是 store / private" };
    }
    orgType = raw.orgType;
  }
  return { ok: true, value: { name, city, kind, district, address, source, orgType } };
}

/** 場地目錄（照建立順序，種子在最前面）。 */
export async function listVenues(): Promise<PartyVenue[]> {
  ensureSyncedForRead();
  return [...memory.venues.values()].sort((a, b) => a.createdAt - b.createdAt);
}

export async function createVenue(input: CreateVenueInput): Promise<PartyVenue> {
  await syncFromDb();
  const rec: PartyVenue = {
    id: randomUUID(),
    name: input.name,
    city: input.city,
    kind: input.kind,
    district: input.district,
    address: input.address,
    source: input.source,
    orgType: input.orgType,
    createdAt: Date.now(),
  };
  memory.venues.set(rec.id, rec);
  await dbInsertVenue(rec);
  return rec;
}

/** 刪除目錄裡的一個場地；找不到回 false。 */
export async function deleteVenue(id: string): Promise<boolean> {
  await syncFromDb();
  if (!memory.venues.has(id)) return false;
  memory.venues.delete(id);
  await dbDeleteVenue(id);
  return true;
}

export interface VenueCatalog {
  venues: PartyVenue[];
  /** 該 kind 底下有場地的城市（動態產生；不看 city 篩選） */
  cities: string[];
}

/**
 * 場地動態查詢：kind 有給時列 kind 相同或 both 的場地；city 有給時
 * 只列該城市。cities 只看 kind，讓 UI 地區清單與劇本端合併使用。
 */
export async function listVenuesCatalog(filter: CatalogFilter = {}): Promise<VenueCatalog> {
  const all = await listVenues();
  const byKind = filter.kind
    ? all.filter((v) => v.kind === filter.kind || v.kind === "both")
    : all;
  const cities: string[] = [];
  for (const v of byKind) {
    if (v.city && !cities.includes(v.city)) cities.push(v.city);
  }
  const venues = filter.city ? byKind.filter((v) => v.city === filter.city) : byKind;
  return { venues, cities };
}

function withJoins(ev: PartyEvent): PartyEventWithJoins {
  const joins = [...(memory.joins.get(ev.id) ?? [])].sort((a, b) => a.createdAt - b.createdAt);
  // v14 缺額公式：總名額 − 開團已卡位 − 已收（accepted）人數。
  // pending 是申請中、declined 是婉拒，都不佔位（申請審核制）。
  // v23：測試申請被接受也不算真人數（不佔名額、不進 headcount）。
  const acceptedCount = joins.filter((j) => j.status === "accepted" && !j.isTest).length;
  const spotsLeft = Math.max(0, ev.seatsTotal - ev.seatsTaken - acceptedCount);
  return {
    ...ev,
    joins,
    spotsLeft,
    headcount: ev.seatsTaken + acceptedCount,
    pendingCount: joins.filter((j) => j.status === "pending").length,
    waitlistCount: joins.filter((j) => j.status === "waitlist").length,
  };
}

export async function getEventByCode(code: string): Promise<PartyEventWithJoins | null> {
  ensureSyncedForRead();
  const id = memory.byCode.get(code);
  if (!id) return null;
  const ev = memory.events.get(id);
  return ev ? withJoins(ev) : null;
}

export async function getEventById(id: string): Promise<PartyEventWithJoins | null> {
  ensureSyncedForRead();
  const ev = memory.events.get(id);
  return ev ? withJoins(ev) : null;
}

export async function listEvents(): Promise<PartyEventWithJoins[]> {
  ensureSyncedForRead();
  return [...memory.events.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(withJoins);
}

export interface PublicEventFilter {
  type?: PartyEventType | "all";
  city?: string;
}

/**
 * 公開首頁用：只列 open 且尚未開始（未過期）的團，依開始時間近→遠。
 * filter.type / filter.city 有給才篩。
 */
export async function listPublicEvents(
  filter: PublicEventFilter = {},
): Promise<PartyEventWithJoins[]> {
  ensureSyncedForRead();
  const now = Date.now();
  return [...memory.events.values()]
    .filter((ev) => ev.status === "open" && ev.startsAt > now)
    .filter((ev) => !filter.type || filter.type === "all" || ev.type === filter.type)
    .filter((ev) => !filter.city || ev.city === filter.city)
    .sort((a, b) => a.startsAt - b.startsAt)
    .map(withJoins);
}

/** 公開列表中實際出現的城市（給首頁篩選下拉用），依首次出現順序。 */
export async function listPublicCities(): Promise<string[]> {
  const evs = await listPublicEvents();
  const seen: string[] = [];
  for (const ev of evs) {
    if (ev.city && !seen.includes(ev.city)) seen.push(ev.city);
  }
  return seen;
}

/** 刪除一團（含名單）；管理頁用。找不到回 false。 */
export async function deleteEvent(id: string): Promise<boolean> {
  await syncFromDb();
  const ev = memory.events.get(id);
  if (!ev) return false;
  memory.events.delete(id);
  memory.byCode.delete(ev.code);
  memory.joins.delete(id);
  memory.questions.delete(id);
  await dbDeleteEvent(id);
  return true;
}

export async function setEventStatus(
  id: string,
  status: PartyEventStatus,
): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(id);
  if (!ev) return null;
  ev.status = status;
  await dbUpdateStatus(id, status);
  return withJoins(ev);
}

/** v6：改時間（主揪在管理頁改 startsAt）。找不到回 null。 */
export async function updateEventStartsAt(
  id: string,
  startsAt: number,
): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(id);
  if (!ev) return null;
  ev.startsAt = startsAt;
  await dbUpdateStartsAt(id, startsAt);
  return withJoins(ev);
}

async function dbUpdateNeeds(
  id: string,
  seatsTaken: number,
  needMale: number,
  needFemale: number,
  needAny: number,
  needNote: string,
): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`UPDATE party_events SET seats_taken = ${seatsTaken}, need_male = ${needMale}, need_female = ${needFemale}, need_any = ${needAny}, note = ${needNote} WHERE id = ${id}`,
    );
  } catch (err) {
    partyLog({ msg: "needs update failed, memory only", err: String(err) });
  }
}

/**
 * v26：主揪在清單上直接調缺額（缺女/缺男/不限）。比照開團公式：
 * 缺額總數 > 0 時 seatsTaken = seatsTotal − 缺額總數（spotsLeft
 * 公式不變），needNote 自動組字同步；總數 = 0 時只更新三個欄位、
 * seatsTaken 不動（「沒分組資料」語意與開團一致）。找不到回 null。
 */
export async function updateEventNeeds(
  id: string,
  needs: { needFemale: number; needMale: number; needAny: number },
): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(id);
  if (!ev) return null;
  ev.needFemale = needs.needFemale;
  ev.needMale = needs.needMale;
  ev.needAny = needs.needAny;
  const sum = needs.needFemale + needs.needMale + needs.needAny;
  if (sum > 0) {
    ev.seatsTaken = Math.max(0, ev.seatsTotal - sum);
    ev.needNote = formatNeed({
      needFemale: needs.needFemale,
      needMale: needs.needMale,
      needAny: needs.needAny,
      canCrossdress: ev.canCrossdress,
    });
    ev.note = ev.needNote;
  }
  await dbUpdateNeeds(id, ev.seatsTaken, ev.needMale, ev.needFemale, ev.needAny, ev.needNote);
  return withJoins(ev);
}

/** v22：補填/更換群組邀請連結（主揪在管理頁改）。找不到回 null。 */
export async function updateEventGroupUrl(
  id: string,
  groupUrl: string,
): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(id);
  if (!ev) return null;
  ev.groupUrl = groupUrl;
  await dbUpdateGroupUrl(id, groupUrl);
  return withJoins(ev);
}

/**
 * v6→v26：取消整團——先取含名單的快照供通知用，再把狀態改為
 * cancelled 歸檔（不再刪除）：/g 頁改顯示「已取消」、管理頁移到
 * 「以前的團」分區、名單保留供主揪查閱。與「截止報名」（closed，
 * 團還在、只是停收）不同。已取消或找不到回 null（重複取消 → 404）。
 * 真的要徹底刪除走 deleteEvent（管理頁歸檔區的「刪除」）。
 */
export async function cancelEvent(id: string): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(id);
  if (!ev || ev.status === "cancelled") return null;
  const snapshot = withJoins(ev);
  ev.status = "cancelled";
  await dbUpdateStatus(id, "cancelled");
  return { ...snapshot, status: "cancelled" };
}

/**
 * v6：移除單筆報名（主揪在管理頁踢掉測試/誤報的名單）；人數是衍生值
 * （headcount/spotsLeft 由 joins 即時算），移除後自動重算。事件或該筆
 * 不存在回 null。
 */
export async function removeJoin(
  eventId: string,
  joinId: string,
): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(eventId);
  if (!ev) return null;
  const list = memory.joins.get(eventId) ?? [];
  const idx = list.findIndex((j) => j.id === joinId);
  if (idx < 0) return null;
  list.splice(idx, 1);
  memory.joins.set(eventId, list);
  await dbDeleteJoin(joinId);
  return withJoins(ev);
}

export type JoinResult =
  | { kind: "joined"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "already"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "waitlisted"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "full"; event: PartyEventWithJoins }
  | { kind: "closed"; event: PartyEventWithJoins }
  | { kind: "owner"; event: PartyEventWithJoins }
  | { kind: "notfound" };

/**
 * v14：申請加入（原 joinEvent 語意升級）。送出後狀態 pending、不佔位，
 * 等團主審核。回傳 kind 沿用舊名讓既有消費者少改：
 *   "joined" = 新申請已建立（pending）；被婉拒過的人重新申請也走這裡
 *              （同一列改回 pending 並更新聯絡/備註）。
 *   "already" = 已有 pending 或 accepted 的申請/名額，重複申請擋下。
 *   "full" = accepted 已額滿，不再收新申請。
 */
export async function joinEvent(
  code: string,
  input: {
    lineUserId: string;
    displayName: string;
    /** v22：LINE 頭像網址（web 路徑由 idToken 驗證帶入），"" = 無 */
    pictureUrl?: string;
    contact?: string;
    note?: string;
    segment?: PartyJoinSegment;
    /** v20：滿團候補模式（/g 頁「我要候補」）——額滿時不回 full，
     * 改以 waitlist 身分排隊；未滿時給了也照一般申請走 pending。 */
    waitlist?: boolean;
  },
): Promise<JoinResult> {
  const found = await getEventByCode(code);
  if (!found) return { kind: "notfound" };
  // v6：主揪本人（OWNER_LINE_USER_ID）不進報名名單——主揪本來就在團裡
  // （seatsTaken 的概念），自己按加入只會多占一個名額、還會收到自己
  // 的報名通知。bot 與 web 兩條加入路徑都走這裡，一處擋下即可；
  // env 未設定時不啟用此判斷。
  const ownerId = process.env.OWNER_LINE_USER_ID;
  if (ownerId && input.lineUserId === ownerId) {
    return { kind: "owner", event: found };
  }
  const existing = found.joins.find((j) => j.lineUserId === input.lineUserId);
  if (existing && existing.status !== "declined" && existing.status !== "waitlist") {
    return { kind: "already", join: existing, event: found };
  }
  if (found.status !== "open") return { kind: "closed", event: found };
  if (found.spotsLeft <= 0) {
    // 已在候補列的人重送（不論有沒有帶旗標）→ already，不要 409。
    if (existing && existing.status === "waitlist") {
      return { kind: "already", join: existing, event: found };
    }
    if (!input.waitlist) return { kind: "full", event: found };
    // v20 候補：滿團排隊。已有列（declined/waitlist）就地更新，否則新建。
    if (existing) {
      const wasWaitlist = existing.status === "waitlist";
      existing.status = "waitlist";
      existing.displayName = input.displayName;
      existing.pictureUrl = input.pictureUrl ?? existing.pictureUrl ?? "";
      existing.contact = input.contact ?? "";
      existing.note = input.note ?? "";
      existing.segment = input.segment ?? "";
      if (!wasWaitlist) existing.createdAt = Date.now();
      await dbUpdateJoin(existing);
      return {
        kind: "waitlisted",
        join: existing,
        event: withJoins(memory.events.get(found.id)!),
      };
    }
    const wjoin: PartyJoin = {
      id: randomUUID(),
      eventId: found.id,
      lineUserId: input.lineUserId,
      displayName: input.displayName,
      pictureUrl: input.pictureUrl ?? "",
      status: "waitlist",
      contact: input.contact ?? "",
      note: input.note ?? "",
      segment: input.segment ?? "",
      isTest: false,
      createdAt: Date.now(),
    };
    const wlist = memory.joins.get(found.id) ?? [];
    wlist.push(wjoin);
    memory.joins.set(found.id, wlist);
    await dbInsertJoin(wjoin);
    return {
      kind: "waitlisted",
      join: wjoin,
      event: withJoins(memory.events.get(found.id)!),
    };
  }
  if (existing) {
    // 被婉拒過 → 重新申請；候補中遇到名額空出 → 轉正式申請：
    // 同一列改回 pending，聯絡/備註以這次為準。
    existing.status = "pending";
    existing.displayName = input.displayName;
    existing.pictureUrl = input.pictureUrl ?? existing.pictureUrl ?? "";
    existing.contact = input.contact ?? "";
    existing.note = input.note ?? "";
    existing.segment = input.segment ?? "";
    existing.createdAt = Date.now();
    await dbUpdateJoin(existing);
    return {
      kind: "joined",
      join: existing,
      event: withJoins(memory.events.get(found.id)!),
    };
  }
  const join: PartyJoin = {
    id: randomUUID(),
    eventId: found.id,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    pictureUrl: input.pictureUrl ?? "",
    status: "pending",
    contact: input.contact ?? "",
    note: input.note ?? "",
    segment: input.segment ?? "",
    isTest: false,
    createdAt: Date.now(),
  };
  const list = memory.joins.get(found.id) ?? [];
  list.push(join);
  memory.joins.set(found.id, list);
  await dbInsertJoin(join);
  return { kind: "joined", join, event: withJoins(memory.events.get(found.id)!) };
}

/** v23：站主自測申請的固定假身分（頭像用 ui-avatars 產生的預設圖，
 * 不外連隨機圖；Flex 卡與名單頭像都吃這個網址）。 */
export const TEST_JOIN_DISPLAY_NAME = "測試小明（系統測試）";
export const TEST_JOIN_AVATAR_URL =
  "https://ui-avatars.com/api/?name=%E6%B8%AC%E8%A9%A6&background=cc2860&color=fff&size=256&bold=true";

/**
 * v23：站主自測申請——管理頁「送測試申請」專用（端點在 party-admin、
 * requireAuth 把關）。刻意不走 joinEvent：不驗 LIFF、不擋額滿/截止
 * （滿團正是站主最想練審核的情境）、不觸發 joinEvent 的 owner 擋人。
 * 建一筆 isTest 的 pending 申請；主揪推播由呼叫端比照真申請觸發
 * （notifyOwnerOfApplication），申請人向推播則在 party-bot 全面略過
 * isTest。每次按都新建一筆（userId 帶隨機尾碼，可重複練、可移除）。
 * 找不到團回 null。
 */
export async function createTestApplication(
  eventId: string,
): Promise<{ join: PartyJoin; event: PartyEventWithJoins } | null> {
  await syncFromDb();
  const ev = memory.events.get(eventId);
  if (!ev) return null;
  const join: PartyJoin = {
    id: randomUUID(),
    eventId: ev.id,
    lineUserId: `test_${randomUUID().slice(0, 8)}`,
    displayName: TEST_JOIN_DISPLAY_NAME,
    pictureUrl: TEST_JOIN_AVATAR_URL,
    status: "pending",
    contact: "test_line_id",
    note: "這是系統測試申請",
    segment: "",
    isTest: true,
    createdAt: Date.now(),
  };
  const list = memory.joins.get(ev.id) ?? [];
  list.push(join);
  memory.joins.set(ev.id, list);
  await dbInsertJoin(join);
  return { join, event: withJoins(ev) };
}

export type ReviewResult =
  | { kind: "ok"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "notfound" }
  | { kind: "notpending"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "full"; join: PartyJoin; event: PartyEventWithJoins };

/**
 * v14：團主按「收」——pending → accepted 開始佔位。
 * 額滿（accepted 已達總人數）擋下回 "full"，不硬塞。
 */
export async function acceptJoin(eventId: string, joinId: string): Promise<ReviewResult> {
  await syncFromDb();
  const ev = memory.events.get(eventId);
  if (!ev) return { kind: "notfound" };
  const join = (memory.joins.get(eventId) ?? []).find((j) => j.id === joinId);
  if (!join) return { kind: "notfound" };
  const cur = withJoins(ev);
  if (join.status !== "pending") return { kind: "notpending", join, event: cur };
  // v23：測試申請不佔名額，額滿也照收（站主在滿團時也要能練審核）。
  if (!join.isTest && cur.spotsLeft <= 0) return { kind: "full", join, event: cur };
  join.status = "accepted";
  await dbUpdateJoin(join);
  return { kind: "ok", join, event: withJoins(ev) };
}

/** v14：團主按「婉拒」——pending → declined（改狀態不刪列，留紀錄）。 */
export async function declineJoin(eventId: string, joinId: string): Promise<ReviewResult> {
  await syncFromDb();
  const ev = memory.events.get(eventId);
  if (!ev) return { kind: "notfound" };
  const join = (memory.joins.get(eventId) ?? []).find((j) => j.id === joinId);
  if (!join) return { kind: "notfound" };
  const cur = withJoins(ev);
  if (join.status !== "pending") return { kind: "notpending", join, event: cur };
  join.status = "declined";
  await dbUpdateJoin(join);
  return { kind: "ok", join, event: withJoins(ev) };
}

// ── v20：候補與問主揪 ─────────────────────────────────────────

/** 候補列（照排隊順序，第一位先）。 */
export function waitlistJoins(ev: PartyEventWithJoins): PartyJoin[] {
  return ev.joins
    .filter((j) => j.status === "waitlist")
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** 第一個候補者（名額空出通知用）；沒有回 null。 */
export function firstWaitlistJoin(ev: PartyEventWithJoins): PartyJoin | null {
  return waitlistJoins(ev)[0] ?? null;
}

export interface QuestionInput {
  lineUserId: string;
  displayName: string;
  text: string;
}

export function validateQuestionInput(
  raw: Record<string, unknown>,
): { ok: true; value: QuestionInput } | { ok: false; error: string } {
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  const displayName = typeof raw.displayName === "string" ? raw.displayName.trim() : "";
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!lineUserId) return { ok: false, error: "缺少 lineUserId" };
  if (!text) return { ok: false, error: "請先寫下想問主揪的問題" };
  if (text.length > 500) return { ok: false, error: "問題太長了（上限 500 字）" };
  return {
    ok: true,
    value: { lineUserId, displayName: displayName || "LINE 好友", text },
  };
}

/** 存一筆「問主揪」；事件不存在回 null。 */
export async function addQuestion(
  eventId: string,
  input: QuestionInput,
): Promise<PartyQuestion | null> {
  await syncFromDb();
  const ev = memory.events.get(eventId);
  if (!ev) return null;
  const q: PartyQuestion = {
    id: randomUUID(),
    eventId,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    text: input.text,
    createdAt: Date.now(),
  };
  const list = memory.questions.get(eventId) ?? [];
  list.push(q);
  memory.questions.set(eventId, list);
  await dbInsertQuestion(q);
  return q;
}

/** 某團的提問列表（照提問順序）；只有主揪視角的端點會呼叫。 */
export async function listQuestions(eventId: string): Promise<PartyQuestion[]> {
  ensureSyncedForRead();
  return [...(memory.questions.get(eventId) ?? [])].sort(
    (a, b) => a.createdAt - b.createdAt,
  );
}

// ── v21 劇本頁互動（對照範本 /s：想玩／玩過、評論、資料回報） ──────

export interface ScriptMarkInput {
  lineUserId: string;
  displayName: string;
  mark: "want" | "played";
}

export function validateScriptMarkInput(
  raw: Record<string, unknown>,
): { ok: true; value: ScriptMarkInput } | { ok: false; error: string } {
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  const displayName = typeof raw.displayName === "string" ? raw.displayName.trim() : "";
  if (!lineUserId) return { ok: false, error: "缺少 lineUserId" };
  if (raw.mark !== "want" && raw.mark !== "played") {
    return { ok: false, error: "mark 必須是 want / played" };
  }
  return {
    ok: true,
    value: { lineUserId, displayName: displayName || "LINE 好友", mark: raw.mark },
  };
}

export interface ScriptMarkState {
  want: number;
  played: number;
  mine: { want: boolean; played: boolean };
}

function scriptMarkState(scriptId: string, lineUserId: string): ScriptMarkState {
  const list = memory.marks.get(scriptId) ?? [];
  return {
    want: list.filter((m) => m.mark === "want").length,
    played: list.filter((m) => m.mark === "played").length,
    mine: {
      want: list.some((m) => m.mark === "want" && m.lineUserId === lineUserId),
      played: list.some((m) => m.mark === "played" && m.lineUserId === lineUserId),
    },
  };
}

/** 某人在某本的標記狀態＋全站計數（uid 空字串＝未登入，只回計數）。 */
export async function getScriptMarkState(
  scriptId: string,
  lineUserId: string,
): Promise<ScriptMarkState | null> {
  ensureSyncedForRead();
  if (!memory.scripts.has(scriptId)) return null;
  return scriptMarkState(scriptId, lineUserId);
}

/** 標記 toggle：已標過再按＝取消。劇本不存在回 null。 */
export async function toggleScriptMark(
  scriptId: string,
  input: ScriptMarkInput,
): Promise<ScriptMarkState | null> {
  await syncFromDb();
  if (!memory.scripts.has(scriptId)) return null;
  const list = memory.marks.get(scriptId) ?? [];
  const idx = list.findIndex(
    (m) => m.lineUserId === input.lineUserId && m.mark === input.mark,
  );
  if (idx >= 0) {
    list.splice(idx, 1);
    await dbDeleteScriptMark(scriptId, input.lineUserId, input.mark);
  } else {
    const mk: PartyScriptMark = {
      scriptId,
      lineUserId: input.lineUserId,
      displayName: input.displayName,
      mark: input.mark,
      createdAt: Date.now(),
    };
    list.push(mk);
    await dbUpsertScriptMark(mk);
  }
  memory.marks.set(scriptId, list);
  return scriptMarkState(scriptId, input.lineUserId);
}

export interface UserScriptMark {
  scriptId: string;
  scriptName: string;
  kind: PartyEventType;
  mark: "want" | "played";
  createdAt: number;
}

/** v31：某人的全部劇本標記（想玩／玩過），照標記時間新到舊，附劇本名。
 * /me 個人頁「我的玩過標記」用；劇本已刪的標記不列。 */
export async function listScriptMarksByUser(
  lineUserId: string,
): Promise<UserScriptMark[]> {
  ensureSyncedForRead();
  if (!lineUserId) return [];
  const out: UserScriptMark[] = [];
  for (const [scriptId, list] of memory.marks) {
    const sc = memory.scripts.get(scriptId);
    if (!sc) continue;
    for (const m of list) {
      if (m.lineUserId === lineUserId) {
        out.push({
          scriptId,
          scriptName: sc.name,
          kind: sc.kind,
          mark: m.mark,
          createdAt: m.createdAt,
        });
      }
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export interface ScriptCommentInput {
  lineUserId: string;
  displayName: string;
  text: string;
}

export function validateScriptCommentInput(
  raw: Record<string, unknown>,
): { ok: true; value: ScriptCommentInput } | { ok: false; error: string } {
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  const displayName = typeof raw.displayName === "string" ? raw.displayName.trim() : "";
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!lineUserId) return { ok: false, error: "缺少 lineUserId" };
  if (!text) return { ok: false, error: "請先寫下評論內容" };
  if (text.length > 500) return { ok: false, error: "評論太長了（上限 500 字）" };
  return {
    ok: true,
    value: { lineUserId, displayName: displayName || "LINE 好友", text },
  };
}

/** 某本的評論列表（照時間舊到新，公開顯示）。 */
export async function listScriptComments(scriptId: string): Promise<PartyScriptComment[]> {
  ensureSyncedForRead();
  return [...(memory.scriptComments.get(scriptId) ?? [])].sort(
    (a, b) => a.createdAt - b.createdAt,
  );
}

/** 新增評論；劇本不存在回 null。 */
export async function addScriptComment(
  scriptId: string,
  input: ScriptCommentInput,
): Promise<PartyScriptComment | null> {
  await syncFromDb();
  if (!memory.scripts.has(scriptId)) return null;
  const c: PartyScriptComment = {
    id: randomUUID(),
    scriptId,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    text: input.text,
    createdAt: Date.now(),
  };
  const list = memory.scriptComments.get(scriptId) ?? [];
  list.push(c);
  memory.scriptComments.set(scriptId, list);
  await dbInsertScriptComment(c);
  return c;
}

/** 站主刪評論（管理頁用）；刪到回 true。 */
export async function deleteScriptComment(id: string): Promise<boolean> {
  await syncFromDb();
  for (const [scriptId, list] of memory.scriptComments) {
    const idx = list.findIndex((c) => c.id === id);
    if (idx >= 0) {
      list.splice(idx, 1);
      memory.scriptComments.set(scriptId, list);
      await dbDeleteScriptComment(id);
      return true;
    }
  }
  return false;
}

// ── v26：團頁留言回覆串（比照 v21 評論信任模型：LIFF 身分由前端
// 帶入、管理頁可刪；回覆只串一層，parentId 必須是同團的頂層留言）──

export interface EventCommentInput {
  lineUserId: string;
  displayName: string;
  pictureUrl: string;
  text: string;
  parentId: string;
}

export function validateEventCommentInput(
  raw: Record<string, unknown>,
): { ok: true; value: EventCommentInput } | { ok: false; error: string } {
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  const displayName = typeof raw.displayName === "string" ? raw.displayName.trim() : "";
  const pictureUrl = typeof raw.pictureUrl === "string" ? raw.pictureUrl.trim() : "";
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  const parentId = typeof raw.parentId === "string" ? raw.parentId.trim() : "";
  if (!lineUserId) return { ok: false, error: "缺少 lineUserId" };
  if (!text) return { ok: false, error: "請先寫下留言內容" };
  if (text.length > 500) return { ok: false, error: "留言太長了（上限 500 字）" };
  if (pictureUrl.length > 500) return { ok: false, error: "pictureUrl 太長" };
  return {
    ok: true,
    value: {
      lineUserId,
      displayName: displayName || "LINE 好友",
      pictureUrl,
      text,
      parentId,
    },
  };
}

/** 某團的留言列表（照時間舊到新，含回覆，公開顯示）。 */
export async function listEventComments(eventId: string): Promise<PartyEventComment[]> {
  ensureSyncedForRead();
  return [...(memory.eventComments.get(eventId) ?? [])].sort(
    (a, b) => a.createdAt - b.createdAt,
  );
}

/** 新增留言/回覆；團不存在或 parentId 不合法（非同團頂層留言）回 null。 */
export async function addEventComment(
  eventId: string,
  input: EventCommentInput,
): Promise<PartyEventComment | null> {
  await syncFromDb();
  if (!memory.events.has(eventId)) return null;
  if (input.parentId) {
    const parent = (memory.eventComments.get(eventId) ?? []).find(
      (c) => c.id === input.parentId,
    );
    if (!parent || parent.parentId) return null;
  }
  const c: PartyEventComment = {
    id: randomUUID(),
    eventId,
    parentId: input.parentId,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    pictureUrl: input.pictureUrl,
    text: input.text,
    createdAt: Date.now(),
  };
  const list = memory.eventComments.get(eventId) ?? [];
  list.push(c);
  memory.eventComments.set(eventId, list);
  await dbInsertEventComment(c);
  return c;
}

/** 站主刪留言（管理頁用）：刪父留言連同其直接回覆一併刪；刪到回 true。 */
export async function deleteEventComment(id: string): Promise<boolean> {
  await syncFromDb();
  for (const [eventId, list] of memory.eventComments) {
    const target = list.find((c) => c.id === id);
    if (!target) continue;
    const doomed = new Set<string>([id]);
    if (!target.parentId) {
      for (const c of list) if (c.parentId === id) doomed.add(c.id);
    }
    memory.eventComments.set(
      eventId,
      list.filter((c) => !doomed.has(c.id)),
    );
    for (const d of doomed) await dbDeleteEventComment(d);
    return true;
  }
  return false;
}

// ── v66：團後評分＋通知頁資料 ──────────────────────────────────
// 通知頁（/notifications）五分頁：全部／待處理／報名／新團／公告。
// 不另建通知事件表：分類全部由現有資料（joins、events、ratings）
// 即時映射推導；公告是下方靜態清單。待處理的數字徽章 = todo 數。

/** 團是否已結束（含已取消）：日期待定團的 startsAt 是錨點（建立+90 天），
 * 錨點過了也視為結束。/g「再開一次」與評分待辦共用這個判斷。 */
export function isEventEnded(
  ev: Pick<PartyEvent, "status" | "startsAt">,
  now: number,
): boolean {
  return ev.status === "cancelled" || ev.startsAt <= now;
}

export async function listEventRatingsByUser(
  lineUserId: string,
): Promise<PartyEventRating[]> {
  ensureSyncedForRead();
  if (!lineUserId) return [];
  const out: PartyEventRating[] = [];
  for (const list of memory.eventRatings.values()) {
    for (const rt of list) if (rt.lineUserId === lineUserId) out.push(rt);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export type RateEventResult =
  | { ok: true; rating: PartyEventRating }
  | { ok: false; error: string };

/** 團後評分：只有被團主接受（accepted）的成員、團已結束且未取消、
 * 才能評；stars 1–5 整數。重評覆蓋舊分。 */
export async function rateEvent(
  eventId: string,
  input: { lineUserId: string; displayName: string; stars: number },
): Promise<RateEventResult> {
  await syncFromDb();
  const ev = memory.events.get(eventId);
  if (!ev) return { ok: false, error: "找不到這一團" };
  if (!input.lineUserId) return { ok: false, error: "缺少身分" };
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) {
    return { ok: false, error: "評分要是 1–5 星" };
  }
  if (ev.status === "cancelled") return { ok: false, error: "這一團已取消，不用評分" };
  if (ev.startsAt > Date.now()) return { ok: false, error: "這一團還沒結束，結束後再評分" };
  const joins = memory.joins.get(eventId) ?? [];
  const mine = joins.find(
    (j) => j.lineUserId === input.lineUserId && j.status === "accepted",
  );
  if (!mine) return { ok: false, error: "只有有參加這一團的人可以評分" };
  const list = memory.eventRatings.get(eventId) ?? [];
  const existing = list.find((r) => r.lineUserId === input.lineUserId);
  const rating: PartyEventRating = {
    id: existing?.id ?? randomUUID(),
    eventId,
    lineUserId: input.lineUserId,
    displayName: cleanText(input.displayName, 50) || mine.displayName,
    stars: input.stars,
    createdAt: Date.now(),
  };
  const next = list.filter((r) => r.lineUserId !== input.lineUserId);
  next.push(rating);
  memory.eventRatings.set(eventId, next);
  await dbUpsertEventRating(rating);
  return { ok: true, rating };
}

export type PartyNotificationCategory = "todo" | "application" | "new" | "announcement";

export interface PartyNotification {
  id: string;
  category: PartyNotificationCategory;
  title: string;
  body: string;
  href: string;
  /** epoch ms，排序用（新到舊） */
  at: number;
  /** category=todo 且是評分待辦時帶團 code，通知頁直接在卡上評分 */
  rateEventCode?: string;
}

/** 公告（靜態）：新功能上線時往上加一筆，at 用上線日 00:00（Asia/Taipei 約略即可）。 */
export const PARTY_ANNOUNCEMENTS: Array<{
  at: number;
  title: string;
  body: string;
  href: string;
}> = [
  {
    at: Date.UTC(2027, 0, 2, 0, 0),
    title: "通知頁上線",
    body: "通知改成五分頁：全部、待處理、報名、新團、公告。參加過的團結束後，可以在「待處理」幫那一團評分。",
    href: "/notifications",
  },
  {
    at: Date.UTC(2027, 0, 2, 0, 0),
    title: "開團多了「其他局」",
    body: "揪團不只劇本殺和密室了——桌遊、運動、聚餐等其他局也能開，標題和地點自己填。",
    href: "/party",
  },
  {
    at: Date.UTC(2026, 11, 29, 0, 0),
    title: "揪團系統上線",
    body: "找團、申請加入、主揪審核都在這裡；申請結果會用 LINE 通知你。",
    href: "/party",
  },
];

const NEW_EVENT_WINDOW_MS = 14 * 24 * 3600 * 1000;

/** 通知推導（純函數，可單測）：分類映射——
 * 待處理：站主的待審核申請＋我參加過、已結束、還沒評分的團；
 * 報名：我的申請狀態＋（站主）收到的申請；
 * 新團：14 天內新開、還在招募、不是我開的團；
 * 公告：PARTY_ANNOUNCEMENTS。 */
export function deriveNotifications(
  events: PartyEventWithJoins[],
  myRatings: PartyEventRating[],
  uid: string,
  isOwner: boolean,
  now: number,
): { items: PartyNotification[]; todoCount: number } {
  const items: PartyNotification[] = [];
  const ratedEventIds = new Set(myRatings.map((r) => r.eventId));
  for (const ev of events) {
    const href = `/g/${ev.code}`;
    const mine = uid ? ev.joins.find((j) => j.lineUserId === uid) : undefined;
    // 待處理（站主）：待審核申請
    if (isOwner && ev.pendingCount > 0) {
      const pendings = ev.joins.filter((j) => j.status === "pending");
      items.push({
        id: `todo-pending-${ev.id}`,
        category: "todo",
        title: `《${ev.title}》有 ${ev.pendingCount} 筆申請待審核`,
        body: "點進去看名單，按「收」或「婉拒」。",
        href,
        at: pendings.length ? Math.max(...pendings.map((j) => j.createdAt)) : ev.createdAt,
      });
    }
    // 待處理（成員）：參加過、已結束、未評分 → 評分卡
    if (
      mine &&
      mine.status === "accepted" &&
      ev.status !== "cancelled" &&
      ev.startsAt <= now &&
      !ratedEventIds.has(ev.id)
    ) {
      items.push({
        id: `todo-rate-${ev.id}`,
        category: "todo",
        title: `《${ev.title}》玩得怎麼樣？`,
        body: "幫這一團評個分，給主揪和其他人參考。",
        href,
        at: ev.startsAt,
        rateEventCode: ev.code,
      });
    }
    // 報名：我的申請動態
    if (mine) {
      const label =
        mine.status === "accepted"
          ? "你的申請被接受了"
          : mine.status === "declined"
            ? "你的申請被婉拒了"
            : mine.status === "waitlist"
              ? "你已加入候補名單"
              : "申請已送出，等主揪確認";
      items.push({
        id: `app-mine-${mine.id}`,
        category: "application",
        title: `《${ev.title}》${label}`,
        body: ev.dateText || "",
        href,
        at: mine.createdAt,
      });
    }
    // 報名（站主）：收到的申請（待審核的已在待處理，這裡列其餘狀態）
    if (isOwner) {
      for (const j of ev.joins) {
        if (j.status === "pending") continue;
        const label =
          j.status === "accepted"
            ? "已加入"
            : j.status === "declined"
              ? "已被婉拒"
              : "在候補名單";
        items.push({
          id: `app-host-${j.id}`,
          category: "application",
          title: `${j.displayName || "有人"}申請《${ev.title}》${label}`,
          body: "",
          href,
          at: j.createdAt,
        });
      }
    }
    // 新團：14 天內開的、招募中、不是我開的（站主開的團不列給站主自己）
    if (
      !isOwner &&
      ev.status === "open" &&
      ev.startsAt > now &&
      ev.createdAt >= now - NEW_EVENT_WINDOW_MS &&
      (!mine || mine.status === "declined")
    ) {
      items.push({
        id: `new-${ev.id}`,
        category: "new",
        title: `新團：《${ev.title}》`,
        body: [ev.dateText || "", ev.city, ev.venue].filter(Boolean).join("・"),
        href,
        at: ev.createdAt,
      });
    }
  }
  for (const a of PARTY_ANNOUNCEMENTS) {
    items.push({
      id: `ann-${a.at}-${a.title}`,
      category: "announcement",
      title: a.title,
      body: a.body,
      href: a.href,
      at: a.at,
    });
  }
  items.sort((a, b) => b.at - a.at);
  return { items, todoCount: items.filter((i) => i.category === "todo").length };
}

export interface EventCommentWithEvent extends PartyEventComment {
  eventTitle: string;
  eventCode: string;
}

/** 管理頁用：最近的團頁留言（新到舊，附團名與代碼），上限 100 筆。 */
export async function listRecentEventComments(
  limit = 100,
): Promise<EventCommentWithEvent[]> {
  ensureSyncedForRead();
  const all: EventCommentWithEvent[] = [];
  for (const list of memory.eventComments.values()) {
    for (const c of list) {
      const ev = memory.events.get(c.eventId);
      all.push({
        ...c,
        eventTitle: ev?.title ?? "（已刪除的團）",
        eventCode: ev?.code ?? "",
      });
    }
  }
  return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

export interface ScriptCommentWithScript extends PartyScriptComment {
  scriptName: string;
  scriptKind: PartyEventType;
}

/** 管理頁用：最近的評論（新到舊，附劇本名），上限 100 筆。 */
export async function listRecentScriptComments(limit = 100): Promise<ScriptCommentWithScript[]> {
  ensureSyncedForRead();
  const all: ScriptCommentWithScript[] = [];
  for (const list of memory.scriptComments.values()) {
    for (const c of list) {
      const sc = memory.scripts.get(c.scriptId);
      all.push({ ...c, scriptName: sc?.name ?? "（已刪除）", scriptKind: sc?.kind ?? "larp" });
    }
  }
  return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

export interface ScriptReportInput {
  lineUserId: string;
  displayName: string;
  text: string;
}

export function validateScriptReportInput(
  raw: Record<string, unknown>,
): { ok: true; value: ScriptReportInput } | { ok: false; error: string } {
  // 回報開放未登入訪客（範本頁尾鈕人人可按）：uid/顯示名可空。
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  const displayName = typeof raw.displayName === "string" ? raw.displayName.trim() : "";
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!text) return { ok: false, error: "請先寫下哪裡有錯" };
  if (text.length > 500) return { ok: false, error: "回報太長了（上限 500 字）" };
  return { ok: true, value: { lineUserId, displayName, text } };
}

/** 新增資料回報；劇本不存在回 null。 */
export async function addScriptReport(
  scriptId: string,
  input: ScriptReportInput,
): Promise<PartyScriptReport | null> {
  await syncFromDb();
  if (!memory.scripts.has(scriptId)) return null;
  const rp: PartyScriptReport = {
    id: randomUUID(),
    scriptId,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    text: input.text,
    createdAt: Date.now(),
  };
  memory.scriptReports.push(rp);
  await dbInsertScriptReport(rp);
  return rp;
}

export interface ScriptReportWithScript extends PartyScriptReport {
  scriptName: string;
  scriptKind: PartyEventType;
}

/** 管理頁用：全部資料回報（新到舊，附劇本名）。 */
export async function listScriptReports(): Promise<ScriptReportWithScript[]> {
  ensureSyncedForRead();
  return memory.scriptReports
    .map((rp) => {
      const sc = memory.scripts.get(rp.scriptId);
      return { ...rp, scriptName: sc?.name ?? "（已刪除）", scriptKind: sc?.kind ?? ("larp" as PartyEventType) };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** v64：新增許願（主題名 1–60 字；身分可空，訪客也能許）。 */
export async function addWish(input: {
  themeName: string;
  lineUserId?: string;
  displayName?: string;
}): Promise<PartyWish> {
  await syncFromDb();
  const w: PartyWish = {
    id: randomUUID(),
    themeName: input.themeName.trim().slice(0, 60),
    lineUserId: input.lineUserId ?? "",
    displayName: (input.displayName ?? "").slice(0, 40),
    createdAt: Date.now(),
  };
  memory.wishes.push(w);
  await dbInsertWish(w);
  return w;
}

/** v64：管理頁用：全部許願（新到舊）。 */
export async function listWishes(): Promise<PartyWish[]> {
  ensureSyncedForRead();
  return [...memory.wishes].sort((a, b) => b.createdAt - a.createdAt);
}

// ── 日期格式（Asia/Taipei）與 OG 文案 ───────────────────────────

const WEEKDAYS = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

/** "1/23 週六 19:00" 形式（台北時間）。 */
export function formatWhen(startsAt: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(new Date(startsAt));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const wd = WEEKDAYS[wdMap[get("weekday")] ?? 0];
  return `${get("month")}/${get("day")} ${wd} ${get("hour")}:${get("minute")}`;
}

/** v26：把 formatWhen 拆成日期段與時間段（待定文字組字共用）。 */
export function formatWhenParts(startsAt: number): { date: string; time: string } {
  const full = formatWhen(startsAt);
  const m = full.match(/^(\d+\/\d+ 週.)\s+(\d{2}:\d{2})$/);
  if (m) return { date: m[1], time: m[2] };
  return { date: full, time: "" };
}

/**
 * v26：事件時間顯示組字——有待定文字就用文字（日期待定用 dateText、
 * 時間待定用 timeText），沒有就照 startsAt 格式化。各顯示面
 * （OG/通知/票券/卡片）統一走這支，避免待定團露出錨點日期。
 */
export function formatEventWhen(ev: {
  startsAt: number;
  dateText?: string;
  timeText?: string;
}): string {
  const parts = formatWhenParts(ev.startsAt);
  // 日期待定：startsAt 只是錨點，連時間段都不可信——時間只認
  // timeText（沒填就不顯示時間）。日期確定時才用錨點的日期段。
  if (ev.dateText) {
    return ev.timeText ? `${ev.dateText} ${ev.timeText}` : ev.dateText;
  }
  const time = ev.timeText ? ev.timeText : parts.time;
  return time ? `${parts.date} ${time}` : parts.date;
}

/** OG 標題：仿 que1go 的組法。例：《無盡夏的謎言》缺 3 人｜1/23 週六 19:00 台北-優雅謀殺｜不說揪團 */
export function ogTitle(ev: PartyEventWithJoins): string {
  const state =
    ev.status === "cancelled"
      ? "已取消"
      : ev.status !== "open"
        ? "已截止"
        : ev.spotsLeft <= 0
          ? "已額滿"
          : `缺 ${ev.spotsLeft} 人`;
  return `《${ev.title}》${state}｜${formatEventWhen(ev)} ${ev.venue}｜不說揪團`;
}

export function ogDescription(ev: PartyEventWithJoins): string {
  // seatsTotal/headcount 是 v2 欄位；舊形狀的物件（v1 測試假物件）退回
  // capacity 與 joins 數計算，行為不變。
  const total = typeof ev.seatsTotal === "number" ? ev.seatsTotal : ev.capacity;
  const head =
    typeof ev.headcount === "number" ? ev.headcount : (ev.seatsTaken ?? 0) + ev.joins.length;
  const place = ev.city ? `${ev.city}・${ev.venue}` : ev.venue;
  const bits = [
    `${PARTY_TYPE_LABELS[ev.type ?? "larp"]}・${formatEventWhen(ev)}・${place}`,
    ev.fee > 0 ? `每人 ${ev.fee} 元` : "免費",
    subsidyBadgeText(ev.subsidy),
    formatNeed(ev),
    `主揪：${ev.hostName}`,
    `目前 ${head}/${total} 人`,
  ].filter(Boolean);
  return bits.join("｜");
}

/**
 * 測試用：清空 in-memory 狀態（含劇本目錄與場地目錄）。
 * 注意：種子旗標 scriptsSeedAttempted／venuesSeedAttempted 不重置——
 * reset 後目錄保持空，測試要目錄資料自己 create 建（種子行為由
 * party3／party4 測試專驗）。
 */
export function __resetPartyMemory(): void {
  memory.events.clear();
  memory.byCode.clear();
  memory.joins.clear();
  memory.scripts.clear();
  memory.venues.clear();
  memory.questions.clear();
  memory.marks.clear();
  memory.scriptComments.clear();
  memory.scriptReports = [];
  memory.eventComments.clear();
  // v32：sync 狀態一併重置（自癒鏈停掉、節流時間歸零），測試情境互不污染。
  syncStatus.ok = false;
  syncStatus.at = 0;
  syncStatus.lastSuccessAt = 0;
  syncStatus.counts = {};
  syncStatus.failedTables = [];
  lastSyncAttemptAt = 0;
  firstSyncSettled = false;
  lastSyncDbBacked = true;
  // v34：清鎖節流與 DDL 鎖訊號一併重置，測試情境互不污染。
  lastLockCleanupAt = 0;
  lastEnsureLockish = false;
  stopRecovery();
}

/**
 * 測試用：注入假的 DB module（null = 純 memory 模式），讓 sync 的
 * 逐表隔離/自癒行為可以在不連真 DB 的情況下驗。順手重置
 * ensureTables 旗標，讓假 DB 也完整走一遍 DDL 分支。
 */
export function __setPartyDbModuleForTest(mod: DbModule | null): void {
  rawDbModulePromise = Promise.resolve(mod);
  wrappedDbCache = null;
  ensurePromise = null;
}

/** 測試用：直接跑一次完整 sync 並等它結束（v34 起讀取路徑改為
 * 背景觸發、不再 await sync，需要驗 sync 結果的測試改走這裡）。 */
export async function __syncPartyFromDbForTest(): Promise<boolean> {
  return syncFromDb();
}
