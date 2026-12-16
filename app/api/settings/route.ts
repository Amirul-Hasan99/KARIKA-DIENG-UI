import { NextRequest, NextResponse } from "next/server";
import {
  getStoreSettings,
  toPublicStoreSettings,
  updateStoreSettings,
  saveStoreCourier,
  deleteStoreCourier,
} from "@/lib/settings";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { parseJsonBodyWithLimit } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const isAdmin = await verifyAdminSessionFromRequest(req);
    const settings = await getStoreSettings();
    return NextResponse.json(
      {
        success: true,
        settings: isAdmin ? settings : toPublicStoreSettings(settings),
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Gagal memuat pengaturan" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const isAdmin = await verifyAdminSessionFromRequest(req);
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: "Akses ditolak: Hanya admin terautentikasi yang dapat mengubah pengaturan" },
        { status: 401 }
      );
    }

    // Uploaded image URLs may be base64 data URLs in serverless deployments.
    const parsed = await parseJsonBodyWithLimit<Record<string, unknown>>(req, 8 * 1024 * 1024);
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: parsed.status });
    }

    const {
      admin_whatsapp,
      qris_image_url,
      catalog_background_url,
      qris_merchant_name,
      store_name,
      store_address,
      store_hours,
      couriers,
      action,
      courier,
      courierId,
    } = parsed.data as {
      admin_whatsapp?: string;
      qris_image_url?: string;
      catalog_background_url?: string;
      qris_merchant_name?: string;
      store_name?: string;
      store_address?: string;
      store_hours?: string;
      couriers?: unknown[];
      action?: string;
      courier?: { id?: string; name?: string; phone?: string; zone?: string; vehicle?: string; is_active?: boolean };
      courierId?: string;
    };

    if (action === "save_courier" && courier) {
      if (!courier.name || !courier.phone) {
        return NextResponse.json(
          { success: false, error: "Nama dan nomor WhatsApp kurir wajib diisi" },
          { status: 400 }
        );
      }
      const cleanPhone = String(courier.phone).replace(/[^0-9]/g, "");
      if (cleanPhone.length < 9 || cleanPhone.length > 15) {
        return NextResponse.json(
          { success: false, error: "Nomor WhatsApp kurir tidak valid" },
          { status: 400 }
        );
      }
      const res = await saveStoreCourier({
        id: courier.id,
        name: String(courier.name),
        phone: String(courier.phone),
        zone: courier.zone,
        vehicle: courier.vehicle,
        is_active: courier.is_active,
      });
      return NextResponse.json({
        success: true,
        message: "Data kurir berhasil disimpan",
        courier: res.saved,
        couriers: res.couriers,
        settings: res.settings,
      });
    }

    if (action === "delete_courier" && typeof courierId === "string" && courierId.trim()) {
      const res = await deleteStoreCourier(courierId.trim());
      return NextResponse.json({
        success: true,
        message: "Kurir berhasil dihapus",
        couriers: res.couriers,
        settings: res.settings,
      });
    }

    if (admin_whatsapp !== undefined) {
      const cleanWa = String(admin_whatsapp).replace(/[^0-9]/g, "");
      if (cleanWa.length < 9 || cleanWa.length > 15) {
        return NextResponse.json(
          { success: false, error: "Nomor WhatsApp tidak valid. Masukkan 10-14 digit nomor telepon Indonesia." },
          { status: 400 }
        );
      }
    }

    const updated = await updateStoreSettings({
      ...(admin_whatsapp !== undefined ? { admin_whatsapp: String(admin_whatsapp).trim() } : {}),
      ...(qris_image_url !== undefined ? { qris_image_url: String(qris_image_url).trim() } : {}),
      ...(catalog_background_url !== undefined ? { catalog_background_url: String(catalog_background_url).trim() } : {}),
      ...(qris_merchant_name !== undefined ? { qris_merchant_name: String(qris_merchant_name).trim() } : {}),
      ...(store_name !== undefined ? { store_name: String(store_name).trim() } : {}),
      ...(store_address !== undefined ? { store_address: String(store_address).trim() } : {}),
      ...(store_hours !== undefined ? { store_hours: String(store_hours).trim() } : {}),
      ...(Array.isArray(couriers) ? { couriers: couriers as import("@/types").Courier[] } : {}),
    });

    return NextResponse.json({
      success: true,
      message: "Pengaturan admin & pembayaran berhasil disimpan",
      settings: updated,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Gagal menyimpan pengaturan" },
      { status: 500 }
    );
  }
}
