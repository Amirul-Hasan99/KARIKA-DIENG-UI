import { NextRequest, NextResponse } from "next/server";
import { getAllOrdersAdmin, cancelOrder, deleteOrder, restoreCancelledOrder, CheckoutConflictError } from "@/lib/order-store";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { parseJsonBodyWithLimit } from "@/lib/validation";
import { toAdminOrderDetail } from "@/lib/order-auth";

export async function GET(request: NextRequest) {
  const isAuthorized = await verifyAdminSessionFromRequest(request);
  if (!isAuthorized) {
    return NextResponse.json({ error: "Autentikasi admin diperlukan." }, { status: 401 });
  }
  return NextResponse.json({ orders: await getAllOrdersAdmin() });
}

export async function POST(request: NextRequest) {
  const isAuthorized = await verifyAdminSessionFromRequest(request);
  if (!isAuthorized) {
    return NextResponse.json({ error: "Autentikasi admin diperlukan." }, { status: 401 });
  }

  const parsed = await parseJsonBodyWithLimit<{ action?: string; id?: string; reason?: string }>(
    request,
    8192
  );
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  const { action, id, reason } = parsed.data;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "ID diperlukan" }, { status: 400 });
  }

  if (action === "delete") {
    await deleteOrder(id);
    return NextResponse.json({ success: true });
  }

  if (action === "restore") {
    try {
      const restored = await restoreCancelledOrder(id);
      if (!restored) {
        return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
      }
      return NextResponse.json({ success: true, order: toAdminOrderDetail(restored) });
    } catch (error: unknown) {
      if (error instanceof CheckoutConflictError) {
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Gagal memulihkan pesanan." },
        { status: 500 }
      );
    }
  }

  const cancelled = await cancelOrder(id, typeof reason === "string" ? reason : "Dibatalkan admin");
  if (!cancelled) {
    return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
  }
  return NextResponse.json({ success: true, order: cancelled });
}
