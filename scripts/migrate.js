/**
 * Versioned PostgreSQL Migration Runner
 * Usage: node scripts/migrate.js
 * Reads SUPABASE_DATABASE_URL (preferred) or DATABASE_URL from environment
 * (or .env.local in development).
 */

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function runMigrations() {
  loadEnvLocal();
  const databaseUrl = process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("[migrate] ERROR: SUPABASE_DATABASE_URL or DATABASE_URL is not set.");
    process.exit(1);
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const migrationsDir = path.join(process.cwd(), "migrations");

  try {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version VARCHAR(100) PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort();

      for (const file of files) {
        const { rows } = await client.query(
          "SELECT version FROM schema_migrations WHERE version = $1",
          [file]
        );
        if (rows.length > 0) {
          console.log(`[migrate] Skipping already applied: ${file}`);
          continue;
        }

        const sqlText = fs.readFileSync(path.join(migrationsDir, file), "utf-8");
        console.log(`[migrate] Applying ${file}...`);
        await client.query("BEGIN");
        try {
          await client.query(sqlText);
          await client.query(
            "INSERT INTO schema_migrations (version) VALUES ($1)",
            [file]
          );
          await client.query("COMMIT");
          console.log(`[migrate] Applied ${file} successfully.`);
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        }
      }

      console.log("[migrate] All migrations are up to date.");
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error("[migrate] Migration failed:", err);
  process.exit(1);
});
