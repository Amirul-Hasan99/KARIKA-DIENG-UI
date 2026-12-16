import { NextRequest, NextResponse } from "next/server";
import {
  getAllKarikaProducts,
  updateKarikaProduct,
  createKarikaProduct,
  deleteKarikaProduct,
  KARIKA_CATEGORIES,
} from "@/lib/karika-products";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { parseJsonBodyWithLimit } from "@/lib/validation";

export const dynamic = "force-dynamic";

const ALLOWED_GROUPS = ["Carica", "Makanan", "Camilan", "Minuman"] as const;

export async function GET() {
  try {
    const products = await getAllKarikaProducts();
    return NextResponse.json(
      {
        success: true,
        products,
        categories: KARIKA_CATEGORIES,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        },
      }
    );
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to get products" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const isAdmin = await verifyAdminSessionFromRequest(req);
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: "Autentikasi admin diperlukan." },
        { status: 401 }
      );
    }

    // Allow up to 8MB for product image Data URL (matches 5MB binary upload converted to base64)
    const parsed = await parseJsonBodyWithLimit<Record<string, unknown>>(req, 8 * 1024 * 1024);
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: parsed.status });
    }

    const { action, id, name, group, pack, price, description, image, stock_qty, is_available } =
      parsed.data as {
        action?: string;
        id?: string;
        name?: string;
        group?: "Carica" | "Makanan" | "Camilan" | "Minuman";
        pack?: string;
        price?: number;
        description?: string;
        image?: string;
        stock_qty?: number;
        is_available?: boolean;
      };

    if (group !== undefined && !ALLOWED_GROUPS.includes(group)) {
      return NextResponse.json({ success: false, error: "Kategori produk tidak valid." }, { status: 400 });
    }

    if (price !== undefined && (!Number.isFinite(Number(price)) || Number(price) <= 0 || Number(price) > 100_000_000)) {
      return NextResponse.json({ success: false, error: "Harga produk tidak valid." }, { status: 400 });
    }

    if (stock_qty !== undefined && (!Number.isInteger(Number(stock_qty)) || Number(stock_qty) < 0 || Number(stock_qty) > 100_000)) {
      return NextResponse.json({ success: false, error: "Jumlah stok tidak valid." }, { status: 400 });
    }

    // 1. Action: CREATE
    if (action === "create") {
      if (!name || typeof name !== "string" || !name.trim() || price === undefined) {
        return NextResponse.json(
          { success: false, error: "Nama dan harga produk wajib diisi" },
          { status: 400 }
        );
      }
      const newProduct = await createKarikaProduct({
        name: name.trim(),
        group: group || "Carica",
        pack: pack ? String(pack).trim() : "1 paket",
        price: Number(price),
        description: description ? String(description).trim() : "",
        image: image ? String(image).trim() : "/images/hero-dieng.jpg",
        stock_qty: stock_qty !== undefined ? Number(stock_qty) : 50,
        is_available: is_available !== undefined ? Boolean(is_available) : true,
      });

      return NextResponse.json({
        success: true,
        product: newProduct,
        message: `Produk ${newProduct.name} berhasil ditambahkan ke katalog`,
      });
    }

    // 2. Action: UPDATE
    if (!id || typeof id !== "string" || !id.trim()) {
      return NextResponse.json({ success: false, error: "Missing product id" }, { status: 400 });
    }

    const updated = await updateKarikaProduct(id.trim(), {
      ...(name !== undefined ? { name: String(name).trim() } : {}),
      ...(group !== undefined ? { group } : {}),
      ...(pack !== undefined ? { pack: String(pack).trim() } : {}),
      ...(description !== undefined ? { description: String(description).trim() } : {}),
      ...(image !== undefined ? { image: String(image).trim() } : {}),
      ...(is_available !== undefined ? { is_available: Boolean(is_available) } : {}),
      ...(price !== undefined ? { price: Number(price) } : {}),
      ...(stock_qty !== undefined ? { stock_qty: Number(stock_qty) } : {}),
    });

    if (!updated) {
      return NextResponse.json({ success: false, error: "Product not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      product: updated,
      message: `Produk ${updated.name} berhasil diperbarui`,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to save product" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const isAdmin = await verifyAdminSessionFromRequest(req);
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: "Autentikasi admin diperlukan." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id")?.trim();

    if (!id) {
      return NextResponse.json({ success: false, error: "Missing product id" }, { status: 400 });
    }

    const deleted = await deleteKarikaProduct(id);
    if (!deleted) {
      return NextResponse.json({ success: false, error: "Product not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Produk berhasil dihapus dari katalog",
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to delete product" },
      { status: 500 }
    );
  }
}
