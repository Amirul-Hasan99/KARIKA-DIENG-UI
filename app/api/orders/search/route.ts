import { NextRequest, NextResponse } from "next/server";
import { getAllOrdersAdmin } from "@/lib/order-store";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";
import { maskName, maskPhone } from "@/lib/utils";
import { normalizeIndoPhone } from "@/lib/validation";
import { toAdminOrderDetail } from "@/lib/order-auth";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") || "").trim();
    const table = (searchParams.get("table") || "").trim();

    if (!q && !table) {
      return NextResponse.json(
        { error: "Parameter q (No. Pesanan / No. WhatsApp) harus diisi." },
        { status: 400 }
      );
    }

    const isAdmin = await verifyAdminSessionFromRequest(req);

    if (!isAdmin) {
      const clientIp = extractClientIp(req);
      const limitResult = await checkRateLimit(`search:${clientIp}`, 10, 60 * 1000);
      if (!limitResult.allowed) {
        return NextResponse.json(
          {
            error: limitResult.storeUnavailable
              ? "Layanan pencarian sementara tidak tersedia."
              : "Terlalu banyak permintaan pencarian status pesanan. Silakan tunggu 1 menit sebelum mencoba lagi.",
          },
          { status: limitResult.storeUnavailable ? 503 : 429 }
        );
      }

      // Public callers must supply an exact order code or full phone number (>= 10 digits);
      // table-based enumeration is restricted to admins.
      const digitsOnly = q.replace(/\D/g, "");
      const isExactOrderCode = /^((GC|ORD)-[a-zA-Z0-9_-]{4,}|[a-zA-Z0-9_-]{10,})$/i.test(q);
      const isCompletePhone = digitsOnly.length >= 10;

      if (!isExactOrderCode && !isCompletePhone) {
        return NextResponse.json(
          {
            error:
              "Untuk melindungi privasi pelanggan, masukkan Nomor Pesanan lengkap (contoh: GC-...) atau Nomor WhatsApp lengkap (minimal 10 digit) yang digunakan saat pemesanan.",
          },
          { status: 400 }
        );
      }
    }

    const allOrders = await getAllOrdersAdmin();
    const lowerQuery = q.toLowerCase();
    const cleanQueryDigits = q.replace(/\D/g, "");
    const normQueryPhone = normalizeIndoPhone(q);

    const matched = allOrders.filter((order) => {
      if (isAdmin && table && order.table_number && order.table_number.toLowerCase() === table.toLowerCase()) {
        return true;
      }

      if (!q) return false;

      if (order.id && order.id.toLowerCase() === lowerQuery) return true;
      if (order.order_number && order.order_number.toLowerCase() === lowerQuery) return true;

      if (order.customer_phone) {
        const cleanOrderDigits = order.customer_phone.replace(/\D/g, "");
        const normOrderPhone = normalizeIndoPhone(order.customer_phone);

        if (cleanQueryDigits.length >= 10) {
          if (cleanOrderDigits === cleanQueryDigits || normOrderPhone === normQueryPhone) {
            return true;
          }
          if (isAdmin && (cleanOrderDigits.includes(cleanQueryDigits) || normOrderPhone.includes(normQueryPhone))) {
            return true;
          }
        }
      }

      if (isAdmin) {
        if (order.customer_name && order.customer_name.toLowerCase().includes(lowerQuery)) return true;
        if (order.customer_id && order.customer_id.toLowerCase().includes(lowerQuery)) return true;
        if (order.order_number && order.order_number.toLowerCase().includes(lowerQuery)) return true;
      }

      return false;
    });

    if (isAdmin) {
      return NextResponse.json({
        success: true,
        count: matched.length,
        orders: matched.slice(0, 25).map(toAdminOrderDetail),
      });
    }

    // Public search: minimal masked DTO without address, coordinates, or payment proof
    const sanitizedOrders = matched.slice(0, 10).map((order) => ({
      id: order.id,
      order_number: order.order_number,
      customer_name: maskName(order.customer_name),
      customer_phone: maskPhone(order.customer_phone),
      total_amount: order.total_amount,
      payment_status: order.payment_status,
      order_status: order.order_status,
      delivery_status: order.delivery_status || "pending",
      payment_type: order.payment_type || "qris",
      created_at: order.created_at,
    }));

    return NextResponse.json({
      success: true,
      count: sanitizedOrders.length,
      orders: sanitizedOrders,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Terjadi kendala saat memproses pencarian pesanan." },
      { status: 500 }
    );
  }
}
