import fs from "fs";
import path from "path";
import { KarikaProduct, INITIAL_KARIKA_PRODUCTS, KARIKA_CATEGORIES } from "./karika-products-data";
import { getMenuStockMap, setMenuItemAvailability } from "./order-store";
import { ensureNeonTables, getNeonSql } from "./db";

export * from "./karika-products-data";

const PRODUCTS_FILE_PATH = path.join(process.cwd(), "data", "products.json");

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
  const sql = getNeonSql();
  if (sql) {
    try {
      await ensureNeonTables();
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
      console.error("[products] Neon read failed.", err);
      if (process.env.NODE_ENV === "production") {
        throw new Error("Katalog produk tidak dapat dimuat dari database.");
      }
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
  const sql = getNeonSql();
  if (sql) {
    try {
      await ensureNeonTables();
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
      console.error("[products] Neon create failed.", e);
      throw new Error("Produk gagal disimpan ke database.");
    }
  } else if (process.env.NODE_ENV === "production") {
    throw new Error("Database produk belum dikonfigurasi.");
  } else {
    const local = readLocalProducts();
    local.push(newProduct);
    saveLocalProducts(local);
  }

  setMenuItemAvailability(newProduct.id, newProduct.is_available);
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

  const sql = getNeonSql();
  if (sql) {
    try {
      await ensureNeonTables();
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
      console.error("[products] Neon update failed.", e);
      throw new Error("Produk gagal diperbarui di database.");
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

  return merged;
}

export async function deleteKarikaProduct(id: string): Promise<boolean> {
  const sql = getNeonSql();
  if (sql) {
    try {
      await ensureNeonTables();
      const rows = await sql`DELETE FROM products WHERE id = ${id} RETURNING id;`;
      return rows.length > 0;
    } catch (e) {
      console.error("[products] Neon delete failed.", e);
      throw new Error("Produk gagal dihapus dari database.");
    }
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Database produk belum dikonfigurasi.");
  }

  const local = readLocalProducts();
  const filtered = local.filter((p) => p.id !== id);
  const found = filtered.length !== local.length;
  saveLocalProducts(filtered);
  return found;
}
