import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";

/**
 * Cross-device order ownership recovery endpoint.
 * Phone-only matching is intentionally NOT accepted as proof of ownership.
 * Until a real OTP delivery channel (e.g. WhatsApp Cloud API OTP template) is configured,
 * cross-device unlocking of sensitive order details is disabled (fail-closed).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { orderId } = await params;
    const clientIp = extractClientIp(req);

    const ipRate = await checkRateLimit(`verify-order-ip:${clientIp}`, 15, 5 * 60 * 1000);
    if (!ipRate.allowed) {
      return NextResponse.json(
        {
          error: ipRate.storeUnavailable
            ? "Layanan verifikasi sementara tidak tersedia."
            : "Terlalu banyak percobaan verifikasi. Coba lagi nanti.",
        },
        { status: ipRate.storeUnavailable ? 503 : 429 }
      );
    }

    const orderRate = await checkRateLimit(`verify-order:${orderId}:${clientIp}`, 5, 5 * 60 * 1000);
    if (!orderRate.allowed) {
      return NextResponse.json(
        {
          error: orderRate.storeUnavailable
            ? "Layanan verifikasi sementara tidak tersedia."
            : "Terlalu banyak percobaan untuk pesanan ini. Coba lagi nanti.",
        },
        { status: orderRate.storeUnavailable ? 503 : 429 }
      );
    }

    return NextResponse.json(
      {
        error:
          "Verifikasi kepemilikan lintas perangkat belum tersedia karena provider OTP belum dikonfigurasi. Gunakan browser yang sama saat checkout atau hubungi admin melalui WhatsApp.",
      },
      { status: 503 }
    );
  } catch {
    return NextResponse.json(
      { error: "Layanan verifikasi sementara tidak tersedia." },
      { status: 503 }
    );
  }
}
