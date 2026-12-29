import { randomUUID, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";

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

export type PartyEventStatus = "open" | "closed";

/** v2 分類：larp = 劇本殺、escape = 密室逃脫（仿 que1go 兩大分類）。 */
export type PartyEventType = "larp" | "escape";

export const PARTY_TYPE_LABELS: Record<PartyEventType, string> = {
  larp: "劇本殺",
  escape: "密室逃脫",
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
  /** v2 新名：需求備註，例如「缺 3 女」「男女不限」。與 note 同值（note 是 v1 相容別名，DB 存 note 欄位）。 */
  needNote: string;
  /** v1 相容別名（= needNote），勿單獨修改。 */
  note: string;
  /** v2：主揪聯絡備註，例如「加我 LINE：xxx」，可空。 */
  contactNote: string;
  hostName: string;
  status: PartyEventStatus;
  createdAt: number;
}

export interface PartyJoin {
  id: string;
  eventId: string;
  lineUserId: string;
  displayName: string;
  createdAt: number;
}

export interface PartyEventWithJoins extends PartyEvent {
  joins: PartyJoin[];
  /** 缺額 = seatsTotal − seatsTaken − joins 數（v2 公式）。 */
  spotsLeft: number;
  /** 目前總人數 = seatsTaken + joins 數。 */
  headcount: number;
}

function partyLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "party", ...fields }));
}

// ── 儲存層（DB + in-memory 雙軌，比照 mt5-quotes） ─────────────────

interface PartyStore {
  events: Map<string, PartyEvent>; // by id
  byCode: Map<string, string>; // code -> event id
  joins: Map<string, PartyJoin[]>; // event id -> joins（照加入順序）
}

const memory: PartyStore = {
  events: new Map(),
  byCode: new Map(),
  joins: new Map(),
};

type DbModule = typeof import("@workspace/db");
type Db = DbModule["db"];

let dbModulePromise: Promise<DbModule | null> | null = null;
function loadDbModule(): Promise<DbModule | null> {
  if (!dbModulePromise) {
    dbModulePromise = import("@workspace/db").catch(() => null);
  }
  return dbModulePromise;
}

let ensurePromise: Promise<void> | null = null;
async function ensureTables(db: Db): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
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
          contact_note text NOT NULL DEFAULT ''
        )`,
      );
      // v2 新欄位：既有 DB 用 ADD COLUMN IF NOT EXISTS 補上（向後相容）。
      // seats_total／need_note 語意與 v1 的 capacity／note 欄位相同，直接
      // 沿用舊欄位儲存，不另開重複欄位，避免雙欄位分歧。
      await db.execute(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS type text NOT NULL DEFAULT 'larp'`,
      );
      await db.execute(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT ''`,
      );
      await db.execute(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS seats_taken integer NOT NULL DEFAULT 0`,
      );
      await db.execute(
        sql`ALTER TABLE party_events ADD COLUMN IF NOT EXISTS contact_note text NOT NULL DEFAULT ''`,
      );
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS party_joins (
          id text PRIMARY KEY,
          event_id text NOT NULL,
          line_user_id text NOT NULL,
          display_name text NOT NULL,
          created_at bigint NOT NULL,
          UNIQUE (event_id, line_user_id)
        )`,
      );
    })().catch((err: unknown) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

/** DB 可用回傳 true 並把資料同步進 memory 快取；不可用回傳 false 走純 memory。 */
async function syncFromDb(): Promise<boolean> {
  const mod = await loadDbModule();
  if (!mod) return false;
  try {
    await ensureTables(mod.db);
    const evRows = await mod.db.execute(
      sql`SELECT id, code, title, starts_at, venue, fee, capacity, note, host_name, status, created_at, type, city, seats_taken, contact_note
          FROM party_events ORDER BY created_at DESC`,
    );
    const joinRows = await mod.db.execute(
      sql`SELECT id, event_id, line_user_id, display_name, created_at
          FROM party_joins ORDER BY created_at ASC`,
    );
    memory.events.clear();
    memory.byCode.clear();
    memory.joins.clear();
    for (const r of evRows.rows as Record<string, unknown>[]) {
      const ev = rowToEvent(r);
      memory.events.set(ev.id, ev);
      memory.byCode.set(ev.code, ev.id);
    }
    for (const r of joinRows.rows as Record<string, unknown>[]) {
      const j = rowToJoin(r);
      const list = memory.joins.get(j.eventId) ?? [];
      list.push(j);
      memory.joins.set(j.eventId, list);
    }
    return true;
  } catch (err) {
    partyLog({ msg: "db sync failed, memory fallback", err: String(err) });
    return false;
  }
}

function rowToEvent(r: Record<string, unknown>): PartyEvent {
  const seatsTotal = Number(r.capacity);
  const needNote = String(r.note ?? "");
  const seatsTakenRaw = Number(r.seats_taken ?? 0);
  return {
    id: String(r.id),
    code: String(r.code),
    type: r.type === "escape" ? "escape" : "larp",
    title: String(r.title),
    startsAt: Number(r.starts_at),
    city: String(r.city ?? ""),
    venue: String(r.venue),
    fee: Number(r.fee),
    seatsTotal,
    capacity: seatsTotal,
    seatsTaken: Number.isFinite(seatsTakenRaw) && seatsTakenRaw > 0 ? Math.floor(seatsTakenRaw) : 0,
    needNote,
    note: needNote,
    contactNote: String(r.contact_note ?? ""),
    hostName: String(r.host_name),
    status: r.status === "closed" ? "closed" : "open",
    createdAt: Number(r.created_at),
  };
}

function rowToJoin(r: Record<string, unknown>): PartyJoin {
  return {
    id: String(r.id),
    eventId: String(r.event_id),
    lineUserId: String(r.line_user_id),
    displayName: String(r.display_name),
    createdAt: Number(r.created_at),
  };
}

async function dbInsertEvent(ev: PartyEvent): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(
      sql`INSERT INTO party_events (id, code, title, starts_at, venue, fee, capacity, note, host_name, status, created_at, type, city, seats_taken, contact_note)
          VALUES (${ev.id}, ${ev.code}, ${ev.title}, ${ev.startsAt}, ${ev.venue}, ${ev.fee}, ${ev.seatsTotal}, ${ev.needNote}, ${ev.hostName}, ${ev.status}, ${ev.createdAt}, ${ev.type}, ${ev.city}, ${ev.seatsTaken}, ${ev.contactNote})`,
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
      sql`INSERT INTO party_joins (id, event_id, line_user_id, display_name, created_at)
          VALUES (${j.id}, ${j.eventId}, ${j.lineUserId}, ${j.displayName}, ${j.createdAt})
          ON CONFLICT (event_id, line_user_id) DO NOTHING`,
    );
  } catch (err) {
    partyLog({ msg: "join insert failed, memory only", err: String(err) });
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

async function dbDeleteEvent(id: string): Promise<void> {
  const mod = await loadDbModule();
  if (!mod) return;
  try {
    await ensureTables(mod.db);
    await mod.db.execute(sql`DELETE FROM party_joins WHERE event_id = ${id}`);
    await mod.db.execute(sql`DELETE FROM party_events WHERE id = ${id}`);
  } catch (err) {
    partyLog({ msg: "event delete failed, memory only", err: String(err) });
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
  contactNote: string;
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
  const city = cleanOptionalText(raw.city, 20);
  if (city === null) return { ok: false, error: "city 最多 20 字" };
  let type: PartyEventType = "larp";
  if (raw.type !== undefined && raw.type !== null && raw.type !== "") {
    if (raw.type !== "larp" && raw.type !== "escape") {
      return { ok: false, error: "type 必須是 larp（劇本殺）或 escape（密室）" };
    }
    type = raw.type;
  }
  const startsAt = Number(raw.startsAt);
  if (!Number.isFinite(startsAt) || startsAt <= 0) {
    return { ok: false, error: "startsAt 必須是 epoch ms" };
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
  const seatsTaken = Number(raw.seatsTaken ?? 0);
  if (!Number.isInteger(seatsTaken) || seatsTaken < 0 || seatsTaken > 99) {
    return { ok: false, error: "seatsTaken 必須是 0–99 的整數" };
  }
  if (seatsTaken > seatsTotal) {
    return { ok: false, error: "seatsTaken 不可大於總名額 seatsTotal" };
  }
  return {
    ok: true,
    value: {
      type,
      title,
      venue,
      hostName,
      city,
      needNote,
      contactNote,
      startsAt: Math.floor(startsAt),
      fee,
      seatsTotal,
      seatsTaken,
    },
  };
}

const LINE_USER_ID_RE = /^[A-Za-z0-9_-]{5,64}$/;

export function validateJoinInput(
  raw: Record<string, unknown>,
): { ok: true; value: { lineUserId: string; displayName: string } } | { ok: false; error: string } {
  const lineUserId = typeof raw.lineUserId === "string" ? raw.lineUserId.trim() : "";
  if (!LINE_USER_ID_RE.test(lineUserId)) {
    return { ok: false, error: "lineUserId 格式不正確" };
  }
  const displayName = cleanText(raw.displayName, 50);
  if (!displayName) return { ok: false, error: "displayName 必填（1–50 字）" };
  return { ok: true, value: { lineUserId, displayName } };
}

// ── 主要操作 ────────────────────────────────────────────────────

export async function createEvent(input: CreateEventInput): Promise<PartyEvent> {
  await syncFromDb();
  let code = generateCode();
  for (let i = 0; i < 5 && memory.byCode.has(code); i++) code = generateCode();
  const ev: PartyEvent = {
    id: randomUUID(),
    code,
    type: input.type,
    title: input.title,
    startsAt: input.startsAt,
    city: input.city,
    venue: input.venue,
    fee: input.fee,
    seatsTotal: input.seatsTotal,
    capacity: input.seatsTotal,
    seatsTaken: input.seatsTaken,
    needNote: input.needNote,
    note: input.needNote,
    contactNote: input.contactNote,
    hostName: input.hostName,
    status: "open",
    createdAt: Date.now(),
  };
  memory.events.set(ev.id, ev);
  memory.byCode.set(ev.code, ev.id);
  memory.joins.set(ev.id, []);
  await dbInsertEvent(ev);
  return ev;
}

function withJoins(ev: PartyEvent): PartyEventWithJoins {
  const joins = [...(memory.joins.get(ev.id) ?? [])].sort((a, b) => a.createdAt - b.createdAt);
  // v2 缺額公式：總名額 − 開團已卡位 − 線上加入數。
  const spotsLeft = Math.max(0, ev.seatsTotal - ev.seatsTaken - joins.length);
  return { ...ev, joins, spotsLeft, headcount: ev.seatsTaken + joins.length };
}

export async function getEventByCode(code: string): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const id = memory.byCode.get(code);
  if (!id) return null;
  const ev = memory.events.get(id);
  return ev ? withJoins(ev) : null;
}

export async function getEventById(id: string): Promise<PartyEventWithJoins | null> {
  await syncFromDb();
  const ev = memory.events.get(id);
  return ev ? withJoins(ev) : null;
}

export async function listEvents(): Promise<PartyEventWithJoins[]> {
  await syncFromDb();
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
  await syncFromDb();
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

export type JoinResult =
  | { kind: "joined"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "already"; join: PartyJoin; event: PartyEventWithJoins }
  | { kind: "full"; event: PartyEventWithJoins }
  | { kind: "closed"; event: PartyEventWithJoins }
  | { kind: "notfound" };

export async function joinEvent(
  code: string,
  input: { lineUserId: string; displayName: string },
): Promise<JoinResult> {
  const found = await getEventByCode(code);
  if (!found) return { kind: "notfound" };
  const existing = found.joins.find((j) => j.lineUserId === input.lineUserId);
  if (existing) return { kind: "already", join: existing, event: found };
  if (found.status !== "open") return { kind: "closed", event: found };
  if (found.spotsLeft <= 0) return { kind: "full", event: found };
  const join: PartyJoin = {
    id: randomUUID(),
    eventId: found.id,
    lineUserId: input.lineUserId,
    displayName: input.displayName,
    createdAt: Date.now(),
  };
  const list = memory.joins.get(found.id) ?? [];
  list.push(join);
  memory.joins.set(found.id, list);
  await dbInsertJoin(join);
  return { kind: "joined", join, event: withJoins(memory.events.get(found.id)!) };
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

/** OG 標題：仿 que1go 的組法。例：《無盡夏的謊言》缺 3 人｜1/23 週六 19:00 台北-優雅謀殺｜不說揪團 */
export function ogTitle(ev: PartyEventWithJoins): string {
  const state =
    ev.status !== "open" ? "已截止" : ev.spotsLeft <= 0 ? "已額滿" : `缺 ${ev.spotsLeft} 人`;
  return `《${ev.title}》${state}｜${formatWhen(ev.startsAt)} ${ev.venue}｜不說揪團`;
}

export function ogDescription(ev: PartyEventWithJoins): string {
  // seatsTotal/headcount 是 v2 欄位；舊形狀的物件（v1 測試假物件）退回
  // capacity 與 joins 數計算，行為不變。
  const total = typeof ev.seatsTotal === "number" ? ev.seatsTotal : ev.capacity;
  const head =
    typeof ev.headcount === "number" ? ev.headcount : (ev.seatsTaken ?? 0) + ev.joins.length;
  const place = ev.city ? `${ev.city}・${ev.venue}` : ev.venue;
  const bits = [
    `${PARTY_TYPE_LABELS[ev.type ?? "larp"]}・${formatWhen(ev.startsAt)}・${place}`,
    ev.fee > 0 ? `每人 ${ev.fee} 元` : "免費",
    ev.needNote ?? ev.note,
    `主揪：${ev.hostName}`,
    `目前 ${head}/${total} 人`,
  ].filter(Boolean);
  return bits.join("｜");
}

/** 測試用：清空 in-memory 狀態。 */
export function __resetPartyMemory(): void {
  memory.events.clear();
  memory.byCode.clear();
  memory.joins.clear();
}
