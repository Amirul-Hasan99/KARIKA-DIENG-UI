import { NextRequest, NextResponse } from "next/server";
import { cancelOrder, CheckoutConflictError, getOrderById } from "@/lib/order-store";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { parseJsonBodyWithLimit } from "@/lib/validation";
import { toAdminOrderDetail, toBuyerOrderDetail, verifyOrderOwnershipFromRequest } from "@/lib/order-auth";

export async function POST(req: NextRequest) {
  try {
    const parsed = await parseJsonBodyWithLimit<{ orderId?: unknown; reason?: unknown }>(req, 4096);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const { orderId, reason } = parsed.data;
    if (typeof orderId !== "string" || !orderId.trim()) {
      return NextResponse.json({ error: "orderId is required" }, { status: 400 });
    }

    const existing = await getOrderById(orderId.trim());
    if (!existing) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const isAdmin = await verifyAdminSessionFromRequest(req);
    const isOwner = verifyOrderOwnershipFromRequest(req, existing);
    if (!isAdmin && !isOwner) {
      return NextResponse.json(
        { error: "Autentikasi admin atau verifikasi kepemilikan pesanan diperlukan." },
        { status: 401 }
      );
    }

    if (!isAdmin) {
      if (existing.payment_status !== "pending" || (existing.delivery_status || "pending") !== "pending") {
        return NextResponse.json(
          { error: "Pesanan hanya dapat dibatalkan sebelum pembayaran lunas dan sebelum diproses kurir." },
          { status: 409 }
        );
      }
    }

    const updated = await cancelOrder(
      existing.id,
      typeof reason === "string" && reason.trim()
        ? reason.trim()
        : isAdmin
        ? "Dibatalkan oleh kasir"
        : "Dibatalkan oleh pembeli"
    );

    if (!updated) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Pesanan berhasil dibatalkan dan stok dikembalikan.",
      order: isAdmin ? toAdminOrderDetail(updated) : toBuyerOrderDetail(updated),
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
