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

export interface PartyEvent {
  id: string;
  code: string;
  /** 劇本名／活動標題 */
  title: string;
  /** epoch ms */
  startsAt: number;
  venue: string;
  /** 新台幣元，0 = 免費 */
  fee: number;
  capacity: number;
  /** 需求備註，例如「缺 3 女」「男女不限」 */
  note: string;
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
  spotsLeft: number;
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
          created_at bigint NOT NULL
        )`,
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
      sql`SELECT id, code, title, starts_at, venue, fee, capacity, note, host_name, status, created_at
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
  return {
    id: String(r.id),
    code: String(r.code),
    title: String(r.title),
    startsAt: Number(r.starts_at),
    venue: String(r.venue),
    fee: Number(r.fee),
    capacity: Number(r.capacity),
    note: String(r.note ?? ""),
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
      sql`INSERT INTO party_events (id, code, title, starts_at, venue, fee, capacity, note, host_name, status, created_at)
          VALUES (${ev.id}, ${ev.code}, ${ev.title}, ${ev.startsAt}, ${ev.venue}, ${ev.fee}, ${ev.capacity}, ${ev.note}, ${ev.hostName}, ${ev.status}, ${ev.createdAt})`,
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
  title: string;
  startsAt: number;
  venue: string;
  fee: number;
  capacity: number;
  note?: string;
  hostName: string;
}

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (t.length === 0 || t.length > max) return null;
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
  const noteRaw = raw.note === undefined || raw.note === null ? "" : raw.note;
  if (typeof noteRaw !== "string" || noteRaw.trim().length > 100) {
    return { ok: false, error: "note 最多 100 字" };
  }
  const startsAt = Number(raw.startsAt);
  if (!Number.isFinite(startsAt) || startsAt <= 0) {
    return { ok: false, error: "startsAt 必須是 epoch ms" };
  }
  const fee = Number(raw.fee ?? 0);
  if (!Number.isInteger(fee) || fee < 0 || fee > 100000) {
    return { ok: false, error: "fee 必須是 0–100000 的整數" };
  }
  const capacity = Number(raw.capacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 99) {
    return { ok: false, error: "capacity 必須是 1–99 的整數" };
  }
  return {
    ok: true,
    value: {
      title,
      venue,
      hostName,
      note: noteRaw.trim(),
      startsAt: Math.floor(startsAt),
      fee,
      capacity,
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
    title: input.title,
    startsAt: input.startsAt,
    venue: input.venue,
    fee: input.fee,
    capacity: input.capacity,
    note: input.note ?? "",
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
  return { ...ev, joins, spotsLeft: Math.max(0, ev.capacity - joins.length) };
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
  const bits = [
    `${formatWhen(ev.startsAt)}・${ev.venue}`,
    ev.fee > 0 ? `每人 ${ev.fee} 元` : "免費",
    ev.note,
    `主揪：${ev.hostName}`,
    `目前 ${ev.joins.length}/${ev.capacity} 人`,
  ].filter(Boolean);
  return bits.join("｜");
}

/** 測試用：清空 in-memory 狀態。 */
export function __resetPartyMemory(): void {
  memory.events.clear();
  memory.byCode.clear();
  memory.joins.clear();
}
