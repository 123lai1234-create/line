import { randomUUID, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";

// ════════════════════════════════════════════════════════════════════════
// LINE 媒體收件匣 — 版主在 LINE 傳的影片/照片先存起來,等他下「處理」
// 指令時,連同檔案一起交辦桌機執行橋(services/agent-bridge.ts)。
// ────────────────────────────────────────────────────────────────────────
// 為什麼需要:執行橋的任務只有文字,檔案過不去。版主的使用情境是
// 「先傳一支影片、再傳一句『幫我去浮水印』」——以前影片事件被 webhook
// 直接丟掉,文字又被問路(nav)誤攔,任務根本到不了桌機(2026-12-30
// 版主實測)。修法:
//   1. webhook 收到版主的 video/image 訊息 → stashLineMedia() 用
//      LINE content API 下載原始檔,存進 DB(line_media_inbox)。
//   2. router 的媒體處理指令(見 agent-bridge.ts parseMediaTaskCommand)
//      命中時,getLatestUserMedia() 取最近一筆,任務文字附上一次性
//      下載連結(mediaDownloadUrl),桌機智能體自己 curl 下載來處理。
//   3. 下載端點 GET /api/agent-bridge/media/:id?t=<token>(routes/
//      agent-bridge.ts):token 是每筆媒體隨機產生的能力金鑰,不需
//      bridge secret——智能體只拿到這一筆的連結,拿不到別的東西。
//
// 儲存比照 agent-bridge.ts:DB 優先(懶建表),DB 不可用退回
// in-memory(best-effort,重啟遺失)。媒體只留 24 小時(stash 時順手
// 清),單檔上限 50MB(超過不收,LINE 影片再大桌機端也難處理)。
// services 層不 import pino logger,用 console.warn 打一行 JSON。
// ════════════════════════════════════════════════════════════════════════

export type LineMediaKind = "video" | "image";

export interface StashedMedia {
  id: string;
  userId: string;
  kind: LineMediaKind;
  contentType: string;
  token: string;
  createdAt: number;
  size: number;
}

const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const MEDIA_RETENTION_MS = 24 * 60 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const LINE_CONTENT_BASE = "https://api-data.line.me/v2/bot/message";

function mediaLog(fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ scope: "media-inbox", ...fields }));
}

// ────────────────────────────────────────────────────────────────────
// LINE 內容下載(比照 voice.ts:自己讀 env、自己打 HTTP,不依賴
// lib/line,免得把 route 層依賴拉進 service 層)
// ────────────────────────────────────────────────────────────────────

async function downloadLineContent(
  messageId: string,
): Promise<{ bytes: Buffer; contentType: string } | null> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      const res = await fetch(`${LINE_CONTENT_BASE}/${messageId}/content`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const bytes = Buffer.from(await res.arrayBuffer());
      return { bytes, contentType: res.headers.get("content-type") || "application/octet-stream" };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

// ────────────────────────────────────────────────────────────────────
// DB 層(比照 agent-bridge.ts:動態 import + 懶建表)
// ────────────────────────────────────────────────────────────────────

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
async function ensureTable(db: Db): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS line_media_inbox (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          message_id text NOT NULL,
          kind text NOT NULL,
          content_type text NOT NULL,
          bytes bytea NOT NULL,
          token text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
      );
      await db.execute(
        sql`CREATE INDEX IF NOT EXISTS line_media_inbox_user_created_idx
            ON line_media_inbox (user_id, created_at DESC)`,
      );
    })().catch((err: unknown) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

async function withDb<T>(op: string, fn: (db: Db) => Promise<T>): Promise<T | undefined> {
  const mod = await loadDbModule();
  if (!mod) return undefined;
  try {
    await ensureTable(mod.db);
    return await fn(mod.db);
  } catch (err) {
    mediaLog({ event: "db_op_failed", op, err: String(err).slice(0, 200) });
    return undefined;
  }
}

// ────────────────────────────────────────────────────────────────────
// in-memory 備援(DB 不可用時;重啟遺失,語意相同)
// ────────────────────────────────────────────────────────────────────

interface MemoryMedia extends StashedMedia {
  bytes: Buffer;
}
const memoryStore = new Map<string, MemoryMedia>();

function pruneMemory(now: number): void {
  for (const [id, m] of memoryStore) {
    if (now - m.createdAt > MEDIA_RETENTION_MS) memoryStore.delete(id);
  }
}

// ────────────────────────────────────────────────────────────────────
// 對外 API
// ────────────────────────────────────────────────────────────────────

/**
 * 下載並收下版主傳來的一筆媒體。成功回 true;下載失敗/超過上限/
 * 儲存失敗回 false(呼叫端不需區分原因,記 log 即可)。
 */
export async function stashLineMedia(
  userId: string,
  messageId: string,
  kind: LineMediaKind,
): Promise<boolean> {
  const got = await downloadLineContent(messageId);
  if (!got) {
    mediaLog({ event: "download_failed", messageId, kind });
    return false;
  }
  if (got.bytes.length > MAX_MEDIA_BYTES) {
    mediaLog({ event: "too_large", messageId, kind, size: got.bytes.length });
    return false;
  }
  const media: MemoryMedia = {
    id: randomUUID(),
    userId,
    kind,
    contentType: got.contentType,
    token: randomBytes(24).toString("hex"),
    createdAt: Date.now(),
    size: got.bytes.length,
    bytes: got.bytes,
  };
  const fromDb = await withDb("stash", async (db) => {
    await db.execute(
      sql`DELETE FROM line_media_inbox WHERE created_at < now() - interval '24 hours'`,
    );
    await db.execute(
      sql`INSERT INTO line_media_inbox (id, user_id, message_id, kind, content_type, bytes, token)
          VALUES (${media.id}, ${userId}, ${messageId}, ${kind}, ${media.contentType}, ${got.bytes}, ${media.token})`,
    );
    return true;
  });
  if (fromDb === undefined) {
    pruneMemory(media.createdAt);
    memoryStore.set(media.id, media);
  }
  mediaLog({
    event: "stashed",
    id: media.id,
    kind,
    size: media.size,
    store: fromDb === undefined ? "memory" : "db",
  });
  return true;
}

/** 取使用者最近一筆未過期的媒體(不含內容本體);沒有回 null。 */
export async function getLatestUserMedia(
  userId: string,
  maxAgeMs: number,
): Promise<StashedMedia | null> {
  const fromDb = await withDb("latest", async (db) => {
    const result = await db.execute(
      sql`SELECT id, kind, content_type, token, created_at, octet_length(bytes) AS size
          FROM line_media_inbox
          WHERE user_id = ${userId} AND created_at > now() - (${Math.floor(maxAgeMs / 1000)} * interval '1 second')
          ORDER BY created_at DESC
          LIMIT 1`,
    );
    const rows = (result as { rows?: Record<string, unknown>[] }).rows ?? [];
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      userId,
      kind: row.kind as LineMediaKind,
      contentType: String(row.content_type),
      token: String(row.token),
      createdAt: new Date(row.created_at as string).getTime(),
      size: Number(row.size ?? 0),
    } satisfies StashedMedia;
  });
  if (fromDb !== undefined) return fromDb;
  pruneMemory(Date.now());
  let best: MemoryMedia | null = null;
  for (const m of memoryStore.values()) {
    if (m.userId !== userId) continue;
    if (Date.now() - m.createdAt > maxAgeMs) continue;
    if (!best || m.createdAt > best.createdAt) best = m;
  }
  if (!best) return null;
  const { bytes: _bytes, ...rest } = best;
  return rest;
}

/** 用 id + 能力 token 取回媒體內容;對不上回 null。 */
export async function getUserMediaFile(
  id: string,
  token: string,
): Promise<{ bytes: Buffer; contentType: string; kind: LineMediaKind } | null> {
  if (!id || !token) return null;
  const fromDb = await withDb("fetch", async (db) => {
    const result = await db.execute(
      sql`SELECT kind, content_type, bytes FROM line_media_inbox WHERE id = ${id} AND token = ${token} LIMIT 1`,
    );
    const rows = (result as { rows?: Record<string, unknown>[] }).rows ?? [];
    const row = rows[0];
    if (!row) return null;
    const raw = row.bytes as Buffer | Uint8Array;
    return {
      bytes: Buffer.isBuffer(raw) ? raw : Buffer.from(raw),
      contentType: String(row.content_type),
      kind: row.kind as LineMediaKind,
    };
  });
  if (fromDb !== undefined) return fromDb;
  const m = memoryStore.get(id);
  if (!m || m.token !== token) return null;
  return { bytes: m.bytes, contentType: m.contentType, kind: m.kind };
}

/** 媒體的一次性下載連結(給桌機智能體寫進任務文字用)。 */
export function mediaDownloadUrl(media: StashedMedia): string {
  const origin =
    process.env.RENDER_EXTERNAL_URL?.replace(/\/$/, "") ||
    "https://line-bot-api-sxhz.onrender.com";
  return `${origin}/api/agent-bridge/media/${media.id}?t=${media.token}`;
}
