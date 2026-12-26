import { Pool, PoolClient } from "pg";

type SqlTag = <T = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<T[]>;

declare global {
  var __dbSql: SqlTag | undefined;
  var __pgPool: Pool | undefined;
  var __databaseReachable: boolean | undefined;
  var __dbInitAttempted: boolean | undefined;
  var __dbCircuitOpenUntil: number | undefined;
  var __dbCircuitErrorCode: string | undefined;
}

function getValidDatabaseUrl(): string | null {
  // Keep DATABASE_URL as a backwards-compatible fallback. Set
  // SUPABASE_DATABASE_URL locally or in Vercel to switch providers gradually.
  const connectionString = process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL;
  if (
    !connectionString ||
    connectionString.includes("placeholder") ||
    connectionString.includes("YOUR_DATABASE_PASSWORD")
  ) {
    if (!global.__dbInitAttempted) {
      console.warn("[db] SUPABASE_DATABASE_URL or DATABASE_URL is not configured.");
      global.__dbInitAttempted = true;
    }
    return null;
  }
  return connectionString;
}

/**
 * Returns a tagged-template SQL helper backed by node-postgres. This supports
 * PostgreSQL connection strings, including Supabase's transaction pooler for
 * serverless deployments.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getDatabaseSql(): SqlTag | null {
  if (global.__dbSql) return global.__dbSql;
  if (!getValidDatabaseUrl()) return null;

  global.__dbSql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0] || "";
    for (let index = 0; index < values.length; index += 1) {
      text += `$${index + 1}${strings[index + 1] || ""}`;
    }
    if (global.__dbCircuitOpenUntil && Date.now() < global.__dbCircuitOpenUntil) {
      const blocked = new Error("Database connection is paused after repeated authentication failures.") as Error & { code?: string };
      blocked.code = global.__dbCircuitErrorCode || "ECIRCUITBREAKER";
      throw blocked;
    }

    try {
      const result = await getPgPool()!.query(text, values);
      global.__databaseReachable = true;
      global.__dbCircuitOpenUntil = undefined;
      global.__dbCircuitErrorCode = undefined;
      return result.rows;
    } catch (error) {
      global.__databaseReachable = false;
      const details = error as { code?: unknown; message?: unknown };
      const code = String(details?.code || "");
      const message = String(details?.message || "");
      if (code === "28P01" || /ECIRCUITBREAKER|too many authentication failures/i.test(message)) {
        global.__dbCircuitOpenUntil = Date.now() + 5 * 60 * 1000;
        global.__dbCircuitErrorCode = code === "28P01" ? "28P01" : "ECIRCUITBREAKER";
      }
      throw error;
    }
  }) as unknown as SqlTag;
  return global.__dbSql;
}

/**
 * Returns a shared pg.Pool for interactive ACID transactions (e.g. atomic stock reservation).
 */
export function getPgPool(): Pool | null {
  if (!global.__pgPool) {
    const connectionString = getValidDatabaseUrl();
    if (!connectionString) return null;

    const configuredMax = Number(process.env.PG_POOL_MAX);
    const poolMax =
      Number.isFinite(configuredMax) && configuredMax >= 1
        ? Math.min(20, Math.floor(configuredMax))
        : process.env.NODE_ENV === "production"
        ? 6
        : 5;

    global.__pgPool = new Pool({
      connectionString,
      max: poolMax,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 6_000,
    });
  }
  return global.__pgPool;
}

/**
 * Runs a callback inside an interactive PostgreSQL transaction (BEGIN ... COMMIT / ROLLBACK).
 */
export async function withPgTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = getPgPool();
  if (!pool) {
    throw new Error("SUPABASE_DATABASE_URL atau DATABASE_URL belum dikonfigurasi.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Schema DDL is managed via versioned SQL migrations in `migrations/` (`npm run db:migrate`).
 * Retained as a no-op for backward compatibility with existing callers.
 */
export async function ensureDatabaseSchema(): Promise<void> {
  return;
}
