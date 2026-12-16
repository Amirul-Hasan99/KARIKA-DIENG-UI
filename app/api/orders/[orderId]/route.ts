import { NextRequest, NextResponse } from "next/server";
import { OrderStatus } from "@/types";
import {
  cancelOrder,
  CheckoutConflictError,
  deleteOrder,
  getOrderById,
  updateOrderDetailsWithStockAdjustment,
  updateOrderStatusAndDelivery,
} from "@/lib/order-store";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import {
  toAdminOrderDetail,
  toBuyerOrderDetail,
  toPublicOrderSummary,
  verifyOrderOwnershipFromRequest,
} from "@/lib/order-auth";
import {
  isValidDeliveryStatus,
  isValidOrderStatus,
} from "@/lib/order-state-machine";
import { parseJsonBodyWithLimit } from "@/lib/validation";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

const privateOrderHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
};

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await params;
    const isAdmin = await verifyAdminSessionFromRequest(req);
    if (!isAdmin) {
      const rate = await checkRateLimit(`order-lookup:${extractClientIp(req)}`, 1800, 5 * 60 * 1000);
      if (!rate.allowed) {
        return NextResponse.json(
          { error: rate.storeUnavailable ? "Layanan pelacakan sementara tidak tersedia." : "Terlalu banyak permintaan pelacakan. Coba lagi beberapa menit lagi." },
          { status: rate.storeUnavailable ? 503 : 429, headers: privateOrderHeaders }
        );
      }
    }

    const order = await getOrderById(orderId);

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404, headers: privateOrderHeaders });
    }

    if (isAdmin) {
      return NextResponse.json({ order: toAdminOrderDetail(order) }, { headers: privateOrderHeaders });
    }

    const isOwner = verifyOrderOwnershipFromRequest(req, order);
    if (isOwner) {
      return NextResponse.json({ order: toBuyerOrderDetail(order) }, { headers: privateOrderHeaders });
    }

    // Unverified public caller: return minimal non-PII status summary only
    return NextResponse.json({ order: toPublicOrderSummary(order) }, { headers: privateOrderHeaders });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500, headers: privateOrderHeaders }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await params;
    const existing = await getOrderById(orderId);
    if (!existing) {
      return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
    }

    const isAdmin = await verifyAdminSessionFromRequest(req);
    const isOwner = verifyOrderOwnershipFromRequest(req, existing);
    if (!isAdmin && !isOwner) {
      return NextResponse.json({ error: "Unauthorized. Akses admin atau pemilik pesanan diperlukan." }, { status: 401 });
    }

    const parsed = await parseJsonBodyWithLimit<{
      order_status?: OrderStatus;
      delivery_status?: string;
      courier_id?: string;
      courier_name?: string;
      courier_phone?: string;
      customer_name?: unknown;
      customer_phone?: unknown;
      delivery_address?: unknown;
      items?: unknown;
    }>(req, 16 * 1024);

    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const {
      order_status,
      delivery_status,
      courier_id,
      courier_name,
      courier_phone,
      customer_name,
      customer_phone,
      delivery_address,
      items,
    } = parsed.data;

    const hasStatusOrCourier =
      delivery_status !== undefined ||
      order_status !== undefined ||
      courier_id !== undefined ||
      courier_name !== undefined ||
      courier_phone !== undefined;

    if (hasStatusOrCourier && !isAdmin) {
      return NextResponse.json({ error: "Hanya admin yang dapat mengubah status pengiriman atau kurir." }, { status: 403 });
    }

    const hasDetailsUpdate =
      customer_name !== undefined ||
      customer_phone !== undefined ||
      delivery_address !== undefined ||
      items !== undefined;

    if (!hasStatusOrCourier && !hasDetailsUpdate) {
      return NextResponse.json(
        { error: "Tidak ada data pembaruan yang disertakan." },
        { status: 400 }
      );
    }

    let latestOrder = existing;

    if (hasDetailsUpdate) {
      const detailUpdates: {
        customer_name?: string;
        customer_phone?: string;
        delivery_address?: string;
        items?: Array<{ productId: string; qty: number }>;
      } = {};

      if (customer_name !== undefined) {
        if (typeof customer_name !== "string" || customer_name.trim().length < 2 || customer_name.trim().length > 120) {
          return NextResponse.json({ error: "Nama pemesan harus 2-120 karakter." }, { status: 400 });
        }
        detailUpdates.customer_name = customer_name.trim();
      }
      if (customer_phone !== undefined) {
        const digits = typeof customer_phone === "string" ? customer_phone.replace(/\D/g, "") : "";
        if (digits.length < 9 || digits.length > 15) {
          return NextResponse.json({ error: "Nomor telepon tidak valid." }, { status: 400 });
        }
        detailUpdates.customer_phone = (customer_phone as string).trim();
      }
      if (delivery_address !== undefined) {
        if (typeof delivery_address !== "string" || delivery_address.trim().length < 8 || delivery_address.trim().length > 500) {
          return NextResponse.json({ error: "Alamat pengantaran harus 8-500 karakter." }, { status: 400 });
        }
        detailUpdates.delivery_address = delivery_address.trim();
      }
      if (items !== undefined) {
        if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
          return NextResponse.json({ error: "Daftar item tidak valid." }, { status: 400 });
        }
        const normalized: Array<{ productId: string; qty: number }> = [];
        for (const it of items) {
          const item = it as { productId?: unknown; qty?: unknown };
          if (typeof item?.productId !== "string" || !item.productId.trim()) {
            return NextResponse.json({ error: "Identitas produk tidak valid." }, { status: 400 });
          }
          if (typeof item.qty !== "number" || !Number.isSafeInteger(item.qty) || item.qty <= 0 || item.qty > 99) {
            return NextResponse.json({ error: "Jumlah item tidak valid (1-99)." }, { status: 400 });
          }
          normalized.push({ productId: item.productId.trim(), qty: item.qty });
        }
        detailUpdates.items = normalized;
      }

      const updatedDetails = await updateOrderDetailsWithStockAdjustment(existing.id, detailUpdates, {
        requirePending: !isAdmin,
        minItems: isAdmin ? 1 : 5,
      });
      if (!updatedDetails) {
        return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
      }
      latestOrder = updatedDetails;
    }

    if (hasStatusOrCourier) {
      const courierInfo =
        courier_id !== undefined || courier_name !== undefined || courier_phone !== undefined
          ? {
              courier_id: typeof courier_id === "string" ? courier_id.trim() : undefined,
              courier_name: typeof courier_name === "string" ? courier_name.trim() : undefined,
              courier_phone: typeof courier_phone === "string" ? courier_phone.trim() : undefined,
            }
          : undefined;

      if (delivery_status !== undefined && !isValidDeliveryStatus(delivery_status)) {
        return NextResponse.json({ error: "Status pengiriman tidak valid." }, { status: 400 });
      }

      if (order_status !== undefined && !isValidOrderStatus(order_status)) {
        return NextResponse.json({ error: "Status pesanan tidak valid." }, { status: 400 });
      }

      const updatedStatus = await updateOrderStatusAndDelivery(existing.id, {
        delivery_status: delivery_status as import("@/lib/order-state-machine").DeliveryStatus | undefined,
        order_status,
        courierInfo,
      });
      if (!updatedStatus) {
        return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
      }
      latestOrder = updatedStatus;
    }

    return NextResponse.json({
      success: true,
      order: isAdmin ? toAdminOrderDetail(latestOrder) : toBuyerOrderDetail(latestOrder),
    });
  } catch (error: unknown) {
    if (error instanceof CheckoutConflictError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await params;
    const existing = await getOrderById(orderId);
    if (!existing) {
      return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
    }

    const isAdmin = await verifyAdminSessionFromRequest(req);
    const isOwner = verifyOrderOwnershipFromRequest(req, existing);
    if (!isAdmin && !isOwner) {
      return NextResponse.json({ error: "Unauthorized. Akses admin atau pemilik pesanan diperlukan." }, { status: 401 });
    }

    if (isAdmin) {
      await deleteOrder(existing.id);
      return NextResponse.json({ success: true, message: "Pesanan berhasil dihapus permanen." });
    }

    const cancelled = await cancelOrder(existing.id, "Dibatalkan oleh pembeli", {
      buyerInitiated: true,
    });
    return NextResponse.json({
      success: true,
      message: "Pesanan berhasil dibatalkan dan stok dikembalikan.",
      order: cancelled ? toBuyerOrderDetail(cancelled) : null,
    });
  } catch (error: unknown) {
    if (error instanceof CheckoutConflictError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
