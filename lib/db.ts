import { neon } from "@neondatabase/serverless";
import { Pool, PoolClient } from "pg";

declare global {
  var __neonSql: ReturnType<typeof neon> | undefined;
  var __pgPool: Pool | undefined;
  var __neonReachable: boolean | undefined;
  var __neonInitAttempted: boolean | undefined;
}

function getValidDatabaseUrl(): string | null {
  const connectionString = process.env.DATABASE_URL;
  if (
    !connectionString ||
    connectionString.includes("placeholder") ||
    connectionString.includes("YOUR_DATABASE_PASSWORD")
  ) {
    if (!global.__neonInitAttempted) {
      console.warn("[db] DATABASE_URL is not configured.");
      global.__neonInitAttempted = true;
    }
    return null;
  }
  return connectionString;
}

/**
 * Returns the Neon HTTP sql tagged-template function, or null if unavailable.
 * Strictly uses process.env.DATABASE_URL.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getNeonSql(): any {
  if (!global.__neonSql) {
    const connectionString = getValidDatabaseUrl();
    if (!connectionString) return null;

    try {
      global.__neonSql = neon(connectionString);
      global.__neonReachable = true;
    } catch (err) {
      console.warn("[db] Failed to initialize neon sql client:", err instanceof Error ? err.message : err);
      global.__neonReachable = false;
      return null;
    }
  }
  return global.__neonSql;
}

/**
 * Returns a shared pg.Pool for interactive ACID transactions (e.g. atomic stock reservation).
 */
export function getPgPool(): Pool | null {
  if (!global.__pgPool) {
    const connectionString = getValidDatabaseUrl();
    if (!connectionString) return null;

    global.__pgPool = new Pool({
      connectionString,
      max: 5,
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
    throw new Error("DATABASE_URL belum dikonfigurasi.");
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
export async function ensureNeonTables(): Promise<void> {
  return;
}
