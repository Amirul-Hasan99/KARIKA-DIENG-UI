import crypto from "crypto";
import fs from "fs";
import path from "path";
import { revalidateTag } from "next/cache";
import { KarikaProduct, INITIAL_KARIKA_PRODUCTS, KARIKA_CATEGORIES } from "./karika-products-data";
import { getMenuStockMap, setMenuItemAvailability } from "./order-store";
import { ensureDatabaseSchema, getDatabaseSql } from "./db";

export * from "./karika-products-data";

const PRODUCTS_CACHE_TTL_MS = 10_000;
let cachedProductsSnapshot: { products: KarikaProduct[]; expiresAt: number } | null = null;
const rawImageCache = new Map<string, { value: string; expiresAt: number }>();

function toLightSsrProduct(prod: KarikaProduct): KarikaProduct {
  if (typeof prod.image === "string" && prod.image.startsWith("data:image/")) {
    const hash = crypto.createHash("sha256").update(prod.image).digest("hex").slice(0, 10);
    rawImageCache.set(prod.id, { value: prod.image, expiresAt: Date.now() + 60_000 });
    return {
      ...prod,
      image: `/api/products/${encodeURIComponent(prod.id)}/image?v=${hash}`,
    };
  }
  return prod;
}

/**
 * Invalidate both in-process SSR product cache and Next.js cache tag after
 * product CRUD or stock changes.
 */
export function invalidateProductsCache(): void {
  cachedProductsSnapshot = null;
  rawImageCache.clear();
  try {
    revalidateTag("products");
  } catch {
    // Ignore outside Next.js request/runtime context (e.g., CLI scripts or tests)
  }
}

export async function getProductRawImageById(id: string): Promise<string | null> {
  const cached = rawImageCache.get(id);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const sql = getDatabaseSql();
  if (sql) {
    const rows = await sql`SELECT image FROM products WHERE id = ${id} LIMIT 1`;
    if (Array.isArray(rows) && rows[0]) {
      const value = typeof rows[0].image === "string" ? rows[0].image : "/images/hero-dieng.jpg";
      rawImageCache.set(id, { value, expiresAt: Date.now() + 60_000 });
      return value;
    }
    return null;
  }

  if (process.env.NODE_ENV === "production") {
    return null;
  }

  const local = readLocalProducts().find((p) => p.id === id);
  return local?.image || null;
}

const PRODUCTS_FILE_PATH = path.join(process.cwd(), "data", "products.json");

function productDatabaseError(action: string, error: unknown): Error {
  const errorDetails: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    errorDetails.push(current);
    current = "cause" in current ? current.cause : undefined;
  }
  const codes = errorDetails.map((item) =>
    item !== null && typeof item === "object" && "code" in item
      ? String((item as { code?: unknown }).code || "")
      : ""
  );
  const messages = errorDetails.map((item) =>
    item !== null && typeof item === "object" && "message" in item
      ? String((item as { message?: unknown }).message || "")
      : ""
  );

  if (codes.includes("28P01") || messages.some((message) => /password authentication failed/i.test(message))) {
    return new Error(
      "Password database Supabase ditolak. Salin ulang connection string dari Supabase ke DATABASE_URL atau SUPABASE_DATABASE_URL di .env.local, lalu mulai ulang server."
    );
  }
  if (codes.includes("42P01") || messages.some((message) => /relation .* does not exist/i.test(message))) {
    return new Error("Tabel produk belum tersedia. Jalankan npm run db:migrate setelah URL database diperbaiki.");
  }
  return new Error(`Produk gagal ${action} di database. Periksa koneksi Supabase lalu coba lagi.`);
}

function readLocalProducts(): KarikaProduct[] {
  try {
    if (fs.existsSync(PRODUCTS_FILE_PATH)) {
      const raw = fs.readFileSync(PRODUCTS_FILE_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {}
  return [...INITIAL_KARIKA_PRODUCTS];
}

function saveLocalProducts(products: KarikaProduct[]) {
  try {
    const dir = path.dirname(PRODUCTS_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(PRODUCTS_FILE_PATH, JSON.stringify(products, null, 2), "utf-8");
  } catch (e) {
    // Vercel serverless filesystem is read-only at runtime
  }
}

export async function getAllKarikaProducts(): Promise<KarikaProduct[]> {
  const sql = getDatabaseSql();
  if (sql) {
    try {
      await ensureDatabaseSchema();
      const rows = await sql`
        SELECT id, name, "group", pack, price, description, image, source, note, is_available, stock_qty
        FROM products
        ORDER BY created_at ASC
      `;
      if (Array.isArray(rows)) {
        return rows.map((r: any) => {
          const stockQty = r.stock_qty !== undefined ? Number(r.stock_qty) : 50;
          return {
            id: r.id,
            name: r.name,
            group: r.group,
            pack: r.pack,
            price: Number(r.price),
            description: r.description || "",
            image: r.image || "/images/hero-dieng.jpg",
            source: r.source || undefined,
            note: r.note || undefined,
            is_available: r.is_available !== false && stockQty > 0,
            stock_qty: stockQty,
          };
        });
      }
    } catch (err) {
      console.error("[products] PostgreSQL read failed.", err);
      throw productDatabaseError("dimuat", err);
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Database produk belum dikonfigurasi.");
  }

  // Local fallback
  const products = readLocalProducts();
  return products.map((prod) => ({
    ...prod,
    is_available: prod.is_available !== false && Number(prod.stock_qty ?? 50) > 0,
  }));
}

/**
 * Short-lived cached product read for SSR pages (`/` and `/catalog`) so
 * navigating between landing page and catalog does not block on repeated DB queries.
 */
export async function getCachedKarikaProducts(): Promise<KarikaProduct[]> {
  if (
    process.env.NODE_ENV !== "test" &&
    cachedProductsSnapshot &&
    Date.now() < cachedProductsSnapshot.expiresAt
  ) {
    return cachedProductsSnapshot.products;
  }

  const products = (await getAllKarikaProducts()).map(toLightSsrProduct);
  cachedProductsSnapshot = {
    products,
    expiresAt: Date.now() + PRODUCTS_CACHE_TTL_MS,
  };
  return products;
}

export function getAllKarikaProductsSync(): KarikaProduct[] {
  const products = readLocalProducts();
  return products.map((prod) => ({
    ...prod,
    is_available: prod.is_available !== false && Number(prod.stock_qty ?? 50) > 0,
  }));
}

export async function createKarikaProduct(productData: {
  name: string;
  group: "Carica" | "Makanan" | "Camilan" | "Minuman";
  pack: string;
  price: number;
  description: string;
  image?: string;
  stock_qty?: number;
  is_available?: boolean;
}): Promise<KarikaProduct> {
  const idSlug = productData.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  const id = `${idSlug}-${Date.now().toString(36)}`;

  const resolvedStock = productData.stock_qty !== undefined ? Number(productData.stock_qty) : 50;
  const newProduct: KarikaProduct = {
    id,
    name: productData.name,
    group: productData.group,
    pack: productData.pack || "1 paket",
    price: Number(productData.price) || 0,
    description: productData.description || "",
    image: productData.image || "/images/hero-dieng.jpg",
    stock_qty: resolvedStock,
    is_available:
      resolvedStock <= 0
        ? false
        : productData.is_available !== undefined
        ? Boolean(productData.is_available)
        : true,
  };

  // Production writes must be confirmed by the persistent database.
  const sql = getDatabaseSql();
  if (sql) {
    try {
      await ensureDatabaseSchema();
      const rows = await sql`
        INSERT INTO products (id, name, "group", pack, price, description, image, source, note, is_available, stock_qty)
        VALUES (
          ${newProduct.id},
          ${newProduct.name},
          ${newProduct.group},
          ${newProduct.pack},
          ${newProduct.price},
          ${newProduct.description},
          ${newProduct.image},
          ${newProduct.source || ""},
          ${newProduct.note || ""},
          ${newProduct.is_available},
          ${newProduct.stock_qty}
        )
        RETURNING id;
      `;
      if (!rows.length) throw new Error("Database did not confirm product creation.");
    } catch (e) {
      console.error("[products] PostgreSQL create failed.", e);
      throw productDatabaseError("disimpan", e);
    }
  } else if (process.env.NODE_ENV === "production") {
    throw new Error("Database produk belum dikonfigurasi.");
  } else {
    const local = readLocalProducts();
    local.push(newProduct);
    saveLocalProducts(local);
  }

  setMenuItemAvailability(newProduct.id, newProduct.is_available);
  invalidateProductsCache();
  return newProduct;
}

export async function updateKarikaProduct(
  id: string,
  updates: Partial<KarikaProduct>
): Promise<KarikaProduct | null> {
  const normalizedUpdates: Partial<KarikaProduct> = { ...updates };
  if (normalizedUpdates.stock_qty !== undefined) {
    const qty = Number(normalizedUpdates.stock_qty);
    if (qty <= 0) {
      normalizedUpdates.is_available = false;
    } else if (normalizedUpdates.is_available === undefined) {
      normalizedUpdates.is_available = true;
    }
  }

  const sql = getDatabaseSql();
  if (sql) {
    try {
      await ensureDatabaseSchema();
      const rows = await sql`
        UPDATE products SET
          name = COALESCE(${normalizedUpdates.name !== undefined ? String(normalizedUpdates.name) : null}, name),
          "group" = COALESCE(${normalizedUpdates.group || null}, "group"),
          pack = COALESCE(${normalizedUpdates.pack !== undefined ? String(normalizedUpdates.pack) : null}, pack),
          price = COALESCE(${normalizedUpdates.price !== undefined ? Number(normalizedUpdates.price) : null}, price),
          description = COALESCE(${normalizedUpdates.description !== undefined ? String(normalizedUpdates.description) : null}, description),
          image = COALESCE(${normalizedUpdates.image !== undefined ? String(normalizedUpdates.image) : null}, image),
          is_available = COALESCE(${normalizedUpdates.is_available !== undefined ? Boolean(normalizedUpdates.is_available) : null}, is_available),
          stock_qty = COALESCE(${normalizedUpdates.stock_qty !== undefined ? Number(normalizedUpdates.stock_qty) : null}, stock_qty),
          updated_at = NOW()
        WHERE id = ${id}
        RETURNING id, name, "group", pack, price, description, image, source, note, is_available, stock_qty;
      `;
      if (!rows.length) return null;
      const row: any = rows[0];
      if (normalizedUpdates.is_available !== undefined) setMenuItemAvailability(id, normalizedUpdates.is_available);
      invalidateProductsCache();
      return {
        id: row.id,
        name: row.name,
        group: row.group,
        pack: row.pack,
        price: Number(row.price),
        description: row.description || "",
        image: row.image || "/images/hero-dieng.jpg",
        source: row.source || undefined,
        note: row.note || undefined,
        is_available: row.is_available !== false,
        stock_qty: Number(row.stock_qty ?? 50),
      };
    } catch (e) {
      console.error("[products] PostgreSQL update failed.", e);
      throw productDatabaseError("diperbarui", e);
    }
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Database produk belum dikonfigurasi.");
  }

  const local = readLocalProducts();
  const index = local.findIndex((p) => p.id === id);
  const current = index !== -1 ? local[index] : null;

  const merged: KarikaProduct = {
    id,
    name: normalizedUpdates.name !== undefined ? String(normalizedUpdates.name) : (current?.name || id),
    group: normalizedUpdates.group || current?.group || "Carica",
    pack: normalizedUpdates.pack !== undefined ? String(normalizedUpdates.pack) : (current?.pack || "1 paket"),
    description: normalizedUpdates.description !== undefined ? String(normalizedUpdates.description) : (current?.description || ""),
    image: normalizedUpdates.image !== undefined ? String(normalizedUpdates.image) : (current?.image || "/images/hero-dieng.jpg"),
    price: normalizedUpdates.price !== undefined ? Number(normalizedUpdates.price) : (current?.price || 0),
    stock_qty: normalizedUpdates.stock_qty !== undefined ? Number(normalizedUpdates.stock_qty) : (current?.stock_qty ?? 50),
    is_available: normalizedUpdates.is_available !== undefined ? Boolean(normalizedUpdates.is_available) : (current?.is_available !== false),
  };

  if (index !== -1) {
    local[index] = merged;
    saveLocalProducts(local);
  }

  if (normalizedUpdates.is_available !== undefined) {
    setMenuItemAvailability(id, normalizedUpdates.is_available);
  }

  invalidateProductsCache();
  return merged;
}

export async function deleteKarikaProduct(id: string): Promise<boolean> {
  const sql = getDatabaseSql();
  if (sql) {
    try {
      await ensureDatabaseSchema();
      const rows = await sql`DELETE FROM products WHERE id = ${id} RETURNING id;`;
      if (rows.length > 0) invalidateProductsCache();
      return rows.length > 0;
    } catch (e) {
      console.error("[products] PostgreSQL delete failed.", e);
      throw productDatabaseError("dihapus", e);
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Database produk belum dikonfigurasi.");
  }

  const local = readLocalProducts();
  const filtered = local.filter((p) => p.id !== id);
  const found = filtered.length !== local.length;
  saveLocalProducts(filtered);
  if (found) invalidateProductsCache();
  return found;
}
