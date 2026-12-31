import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const db = drizzle(pool, { schema });

// ── 揪團專用 DB（v34） ────────────────────────────────────────
// PARTY_DATABASE_URL 有設時，party 資料層改用這組獨立 pool
// （獨立 Neon 專案），party 的 DDL／同步／讀寫不再與主站共用
// 連線與鎖；沒設時 partyDb = null，party 沿用共用 db，行為與
// 以前完全相同（向後相容）。pool 上限壓小（5），並把逾時釘齊：
// statement_timeout／query_timeout 15 秒（任何一句 SQL 最慢
// 15 秒必回錯誤）、連線 10 秒、閒置 30 秒回收——2026-12-31
// party 卡死事故的根因之一就是共用 pool 完全沒逾時。
const partyDatabaseUrl = process.env.PARTY_DATABASE_URL?.trim();
export const partyPool: InstanceType<typeof Pool> | null = partyDatabaseUrl
  ? new Pool({
      connectionString: partyDatabaseUrl,
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      query_timeout: 15_000,
    })
  : null;
if (partyPool) {
  // idle client 的連線錯誤若沒人接，pg Pool 會把它丟成未處理
  // 'error' 事件弄崩 process；這裡接住只記 log。
  partyPool.on("error", (err: Error) => {
    console.warn(
      JSON.stringify({ scope: "party-db", msg: "pool error", err: String(err) }),
    );
  });
}
export const partyDb = partyPool ? drizzle(partyPool, { schema }) : null;

export * from "./schema";
