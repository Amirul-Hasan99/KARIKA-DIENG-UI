import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { CheckoutConflictError, getOrderById, updateOrderPaymentProof } from "@/lib/order-store";
import { verifyAdminSessionFromRequest } from "@/lib/auth";
import { toBuyerOrderDetail, verifyOrderOwnershipFromRequest } from "@/lib/order-auth";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";
import { parseDataUrlImage, parseJsonBodyWithLimit } from "@/lib/validation";

const MAX_PROOF_BYTES = 5 * 1024 * 1024; // 5 MB

export async function POST(req: NextRequest) {
  try {
    const clientIp = extractClientIp(req);
    const rate = await checkRateLimit(`upload-proof:${clientIp}`, 12, 5 * 60 * 1000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: rate.storeUnavailable
            ? "Layanan upload sementara tidak tersedia."
            : "Terlalu banyak percobaan upload bukti pembayaran. Coba lagi nanti.",
        },
        { status: rate.storeUnavailable ? 503 : 429 }
      );
    }

    const parsed = await parseJsonBodyWithLimit<{ orderId?: unknown; paymentProof?: unknown }>(
      req,
      7 * 1024 * 1024
    );
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const { orderId, paymentProof } = parsed.data;
    if (typeof orderId !== "string" || !orderId.trim() || typeof paymentProof !== "string" || !paymentProof) {
      return NextResponse.json(
        { error: "orderId dan paymentProof diperlukan" },
        { status: 400 }
      );
    }

    const order = await getOrderById(orderId.trim());
    if (!order) {
      return NextResponse.json(
        { error: "Pesanan tidak ditemukan" },
        { status: 404 }
      );
    }

    const isAdmin = await verifyAdminSessionFromRequest(req);
    const isOwner = verifyOrderOwnershipFromRequest(req, order);
    if (!isAdmin && !isOwner) {
      return NextResponse.json(
        { error: "Verifikasi kepemilikan pesanan diperlukan sebelum mengunggah bukti pembayaran." },
        { status: 403 }
      );
    }

    if (order.payment_type !== "qris") {
      return NextResponse.json(
        { error: "Unggah bukti pembayaran hanya tersedia untuk pesanan QRIS." },
        { status: 409 }
      );
    }

    if (order.payment_status !== "pending") {
      return NextResponse.json(
        { error: "Bukti pembayaran tidak dapat diubah karena status pembayaran sudah final." },
        { status: 409 }
      );
    }

    const img = parseDataUrlImage(paymentProof, MAX_PROOF_BYTES);
    if (!img.ok) {
      return NextResponse.json({ error: img.error }, { status: img.status });
    }

    let finalProofUrl = img.normalizedDataUrl;

    // Locally in dev, optionally mirror large files to disk; in production persist the Data URL in PostgreSQL.
    if (process.env.NODE_ENV !== "production" && !process.env.VERCEL && img.buffer.length >= 2500000) {
      try {
        const uploadsDir = path.join(process.cwd(), "public", "uploads", "payment-proof");
        if (!fs.existsSync(uploadsDir)) {
          fs.mkdirSync(uploadsDir, { recursive: true });
        }
        const safeId = String(order.order_number || order.id).replace(/[^a-zA-Z0-9_-]/g, "_");
        const fileName = `${safeId}-${Date.now()}.${img.ext}`;
        fs.writeFileSync(path.join(uploadsDir, fileName), img.buffer);
        finalProofUrl = `/uploads/payment-proof/${fileName}`;
      } catch (fsErr) {
        console.warn("[upload-payment-proof] Disk write warning (falling back to Data URL):", fsErr);
      }
    }

    const updated = await updateOrderPaymentProof(order.id, finalProofUrl);
    if (!updated) {
      return NextResponse.json(
        { error: "Status pesanan berubah. Muat ulang halaman lalu hubungi admin jika bukti belum tersimpan." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Bukti pembayaran berhasil disimpan ke sistem pesanan",
      proofUrl: finalProofUrl,
      order: toBuyerOrderDetail(updated),
    });
  } catch (err) {
    if (err instanceof CheckoutConflictError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[upload-payment-proof] Error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan bukti pembayaran" },
      { status: 500 }
    );
  }
}
