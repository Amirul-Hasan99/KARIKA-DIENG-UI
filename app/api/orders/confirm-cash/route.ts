import { NextRequest, NextResponse } from "next/server";
import { CheckoutConflictError, getOrderById, updateOrderPayment } from "@/lib/order-store";
import { notifyPaymentOnWhatsApp } from "@/lib/whatsapp";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { parseJsonBodyWithLimit } from "@/lib/validation";
import { toAdminOrderDetail } from "@/lib/order-auth";

const ALLOWED_SETTLEMENT_TYPES = ["qris", "cod", "cash"] as const;

export async function POST(req: NextRequest) {
  try {
    const isAuthorized = await verifyAdminSessionFromRequest(req);
    if (!isAuthorized) {
      return NextResponse.json({ error: "Autentikasi admin diperlukan." }, { status: 401 });
    }

    const parsed = await parseJsonBodyWithLimit<{ orderId?: unknown; paymentType?: unknown }>(
      req,
      4096
    );
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const { orderId, paymentType } = parsed.data;
    if (typeof orderId !== "string" || !orderId.trim()) {
      return NextResponse.json({ error: "orderId is required" }, { status: 400 });
    }

    if (
      paymentType !== undefined &&
      (typeof paymentType !== "string" ||
        !ALLOWED_SETTLEMENT_TYPES.includes(paymentType as (typeof ALLOWED_SETTLEMENT_TYPES)[number]))
    ) {
      return NextResponse.json({ error: "Metode pembayaran tidak valid." }, { status: 400 });
    }

    const existing = await getOrderById(orderId.trim());
    if (!existing) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const resolvedType = (typeof paymentType === "string" ? paymentType : undefined) || existing.payment_type || "cod";
    const txPrefix = resolvedType === "qris" ? "qris_manual" : "cash";

    const updated = await updateOrderPayment(
      existing.id,
      "settlement",
      resolvedType,
      `${txPrefix}_${Date.now()}`
    );

    if (!updated) {
      return NextResponse.json({ error: "Order not found or update failed" }, { status: 404 });
    }

    await notifyPaymentOnWhatsApp(updated);

    return NextResponse.json({
      success: true,
      message:
        resolvedType === "qris"
          ? "Pembayaran QRIS berhasil dikonfirmasi lunas!"
          : "Pembayaran tunai (COD) berhasil dikonfirmasi lunas!",
      order: toAdminOrderDetail(updated),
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
