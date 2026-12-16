const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

async function main() {
  loadEnvLocal();
  const connectionString = process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("SUPABASE_DATABASE_URL or DATABASE_URL is not set.");
  }

  const products = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data/products.json"), "utf8"));
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    for (const product of products) {
      await client.query(
        `INSERT INTO products (
          id, name, "group", pack, price, description, image, source, note, is_available, stock_qty
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT (id) DO NOTHING`,
        [
          product.id,
          product.name,
          product.group,
          product.pack,
          product.price,
          product.description || "",
          product.image || "",
          product.source || "",
          product.note || "",
          product.is_available !== false,
          Number.isSafeInteger(product.stock_qty) ? product.stock_qty : 50,
        ]
      );
    }
    await client.query("COMMIT");
    console.log(`Seeded missing catalog products safely (${products.length} source records).`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Product seed failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
