import { sql } from "drizzle-orm";

// ════════════════════════════════════════════════════════════════════════
// 垃圾車「種子資料」中繼存儲 — 桌機同步 → 本服務 → 網站 /api/garbage
// ────────────────────────────────────────────────────────────────────────
// 為什麼需要中繼:台南/台中/高雄/宜蘭的政府開放資料 API 擋
// Cloudflare 的國外出口 IP,網站後端(Pages Function)抓不到;改由
// 使用者桌機(台灣 IP)抓取、正規化後寫進來,網站再公開讀取。
// 種子資料本質是政府公開資料的轉載,所以讀取端公開、寫入端驗密鑰
// (路由層 routes/garbage-seed.ts 處理)。
//
// 存法比照 rail 快照式「一列 JSON」:garbage_seed_points /
// garbage_seed_live 各一張表、固定 id=1 一列,payload 存整批陣列的
// JSON,覆蓋寫入。DB 機制比照 user-locations.ts:@workspace/db 在
// DATABASE_URL 未設定時會於載入期 throw,所以用動態 import 把爆炸點
// 推遲到真的存/讀時,再用 try/catch 接住;DB 不可用時退回 in-memory
// (重啟遺失,但桌機同步會週期性重送,可接受)。懶建表
// (CREATE TABLE IF NOT EXISTS),不走 drizzle schema/migration。
// ════════════════════════════════════════════════════════════════════════

export interface SeedPoint {
  c?: string;
  d?: string;
  v?: string;
  n?: string;
  la: number;
  lo: number;
  r?: string;
  t?: string;
  t2?: string;
  g?: number;
  rc?: number;
  fs?: number;
  [key: string]: unknown;
}

export interface SeedTruck {
  line?: string;
  city?: string;
  la: number;
  lo: number;
  time?: string;
  [key: string]: unknown;
}

export interface SeedData {
  points: SeedPoint[];
  pointsAt: number | null;
  trucks: SeedTruck[];
  liveAt: number | null;
}

const memory: { points: SeedPoint[]; pointsAt: number | null; trucks: SeedTruck[]; liveAt: number | null } = {
  points: [],
  pointsAt: null,
  trucks: [],
  liveAt: null,
};

type DbModule = typeof import("@workspace/db");

let dbModulePromise: Promise<DbModule | null> | null = null;
function loadDbModule(): Promise<DbModule | null> {
  if (!dbModulePromise) {
    dbModulePromise = import("@workspace/db").catch(() => null);
  }
  return dbModulePromise;
}

let ensurePromise: Promise<void> | null = null;
async function ensureTables(db: DbModule["db"]): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS garbage_seed_points (
          id smallint PRIMARY KEY,
          payload jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`,
      );
      await db.execute(
        sql`CREATE TABLE IF NOT EXISTS garbage_seed_live (
          id smallint PRIMARY KEY,
          payload jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`,
      );
    })().catch((err: unknown) => {
      // 建表失敗不要永久快取,下次再試。
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

async function saveRow(table: "garbage_seed_points" | "garbage_seed_live", items: unknown[]): Promise<boolean> {
  const mod = await loadDbModule();
  if (!mod) return false;
  try {
    await ensureTables(mod.db);
    const payload = JSON.stringify(items);
    if (table === "garbage_seed_points") {
      await mod.db.execute(
        sql`INSERT INTO garbage_seed_points (id, payload, updated_at)
            VALUES (1, ${payload}::jsonb, now())
            ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
      );
    } else {
      await mod.db.execute(
        sql`INSERT INTO garbage_seed_live (id, payload, updated_at)
            VALUES (1, ${payload}::jsonb, now())
            ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
      );
    }
    return true;
  } catch (err) {
    console.warn(JSON.stringify({ msg: "garbage-seed save failed, memory only", table, err: String(err) }));
    return false;
  }
}

async function readRow<T>(table: "garbage_seed_points" | "garbage_seed_live"): Promise<{ items: T[]; at: number } | null> {
  const mod = await loadDbModule();
  if (!mod) return null;
  try {
    await ensureTables(mod.db);
    const rows =
      table === "garbage_seed_points"
        ? await mod.db.execute(
            sql`SELECT payload, (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS at
                FROM garbage_seed_points WHERE id = 1`,
          )
        : await mod.db.execute(
            sql`SELECT payload, (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS at
                FROM garbage_seed_live WHERE id = 1`,
          );
    const row = (rows as unknown as { rows?: Array<Record<string, unknown>> }).rows?.[0];
    if (!row) return null;
    const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    if (!Array.isArray(payload)) return null;
    return { items: payload as T[], at: Number(row.at) };
  } catch (err) {
    console.warn(JSON.stringify({ msg: "garbage-seed read failed, memory fallback", table, err: String(err) }));
    return null;
  }
}

export async function saveSeedPoints(points: SeedPoint[]): Promise<void> {
  memory.points = points;
  memory.pointsAt = Date.now();
  await saveRow("garbage_seed_points", points);
}

export async function saveSeedLive(trucks: SeedTruck[]): Promise<void> {
  memory.trucks = trucks;
  memory.liveAt = Date.now();
  await saveRow("garbage_seed_live", trucks);
}

export async function getSeedData(): Promise<SeedData> {
  const [pointsRow, liveRow] = await Promise.all([
    readRow<SeedPoint>("garbage_seed_points"),
    readRow<SeedTruck>("garbage_seed_live"),
  ]);
  return {
    points: pointsRow ? pointsRow.items : memory.points,
    pointsAt: pointsRow ? pointsRow.at : memory.pointsAt,
    trucks: liveRow ? liveRow.items : memory.trucks,
    liveAt: liveRow ? liveRow.at : memory.liveAt,
  };
}
