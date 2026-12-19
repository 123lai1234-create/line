import { sql } from "drizzle-orm";

// ════════════════════════════════════════════════════════════════════════
// 使用者「最後位置」保存 — 問路功能(nav.ts)的起點來源
// ────────────────────────────────────────────────────────────────────────
// repo 既有的 DB 機制:@workspace/db(Postgres + Drizzle,連線靠
// DATABASE_URL;lib/db/src/index.ts 在未設 DATABASE_URL 時會直接
// throw)。位置比照 user-registry.ts 的模式存進 DB 的 user_locations
// 表(CREATE TABLE IF NOT EXISTS 懶建表、best-effort,失敗只吞掉,
// 不影響回覆主流程)。
//
// 為什麼用動態 import 而不是像 user-registry.ts 那樣靜態 import:
// @workspace/db 在 DATABASE_URL 未設定時會於模組載入期 throw,
// 靜態 import 會讓「沒有 DB 的環境」(測試、本機)連模組都載不進來。
// 動態 import 把爆炸點推遲到真的要存/讀的那一刻,再用 try/catch 接住。
//
// in-memory Map 是熱路徑與備援:DB 不可用時退回它(重啟會遺失,
// 這點已在 nav.ts 的回覆文案中誠實告知使用者)。
// ════════════════════════════════════════════════════════════════════════

export interface SavedLocation {
  lat: number;
  lng: number;
  address?: string;
  savedAt: number;
}

const memory = new Map<string, SavedLocation>();

type DbModule = typeof import("@workspace/db");

let dbModulePromise: Promise<DbModule | null> | null = null;
function loadDbModule(): Promise<DbModule | null> {
  if (!dbModulePromise) {
    dbModulePromise = import("@workspace/db").catch(() => null);
  }
  return dbModulePromise;
}

let ensurePromise: Promise<void> | null = null;
async function ensureTable(db: DbModule["db"]): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS user_locations (
          user_id text PRIMARY KEY,
          lat double precision NOT NULL,
          lng double precision NOT NULL,
          address text,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`,
      )
      .then(() => undefined)
      .catch((err: unknown) => {
        // 建表失敗不要永久快取,下次再試。
        ensurePromise = null;
        throw err;
      });
  }
  return ensurePromise;
}

/** 保存使用者的最後位置(先寫記憶體,再 best-effort 寫 DB)。 */
export async function saveUserLocation(
  userId: string,
  loc: { lat: number; lng: number; address?: string },
): Promise<void> {
  const saved: SavedLocation = { ...loc, savedAt: Date.now() };
  memory.set(userId, saved);
  try {
    const mod = await loadDbModule();
    if (!mod) return;
    await ensureTable(mod.db);
    await mod.db.execute(sql`
      INSERT INTO user_locations (user_id, lat, lng, address, updated_at)
      VALUES (${userId}, ${loc.lat}, ${loc.lng}, ${loc.address ?? null}, now())
      ON CONFLICT (user_id) DO UPDATE
        SET lat = EXCLUDED.lat, lng = EXCLUDED.lng,
            address = EXCLUDED.address, updated_at = now()
    `);
  } catch {
    // DB 存不進去就算了:記憶體裡還有,本次對話期間照常可用。
  }
}

/** 讀使用者的最後位置:先查記憶體,沒有再查 DB(查到順手回填記憶體)。 */
export async function getUserLocation(userId: string): Promise<SavedLocation | null> {
  const mem = memory.get(userId);
  if (mem) return mem;
  try {
    const mod = await loadDbModule();
    if (!mod) return null;
    await ensureTable(mod.db);
    const rows = (await mod.db.execute(sql`
      SELECT lat, lng, address, updated_at FROM user_locations
      WHERE user_id = ${userId} LIMIT 1
    `)) as unknown as {
      rows?: { lat: number; lng: number; address: string | null; updated_at: string | Date }[];
    };
    const row = rows.rows?.[0];
    if (!row) return null;
    const saved: SavedLocation = {
      lat: row.lat,
      lng: row.lng,
      address: row.address ?? undefined,
      savedAt: new Date(row.updated_at).getTime(),
    };
    memory.set(userId, saved);
    return saved;
  } catch {
    return null;
  }
}
