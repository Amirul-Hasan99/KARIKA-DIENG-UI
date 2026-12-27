import { NextRequest, NextResponse } from "next/server";
import {
  CheckoutConflictError,
  createOrderWithStockReservation,
} from "@/lib/order-store";
import { generateOrderNumber } from "@/lib/utils";
import { invalidateProductsCache } from "@/lib/karika-products";
import { getDeliveryPoint } from "@/lib/delivery-points";
import { checkRateLimit, extractClientIp } from "@/lib/rate-limit";
import { isValidEarthCoordinates, parseJsonBodyWithLimit } from "@/lib/validation";
import {
  computeCheckoutPayloadHash,
  deriveIdempotentOrderAccessToken,
  setOrderAccessCookie,
  verifyOrderOwnershipFromRequest,
} from "@/lib/order-auth";

const MAX_RADIUS_KM = 8;
const MIN_ITEMS = 5;
const MAX_DISTINCT_ITEMS = 50;
const MAX_TOTAL_QTY = 200;

const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = (n: number) => (n * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

export async function POST(req: NextRequest) {
  try {
    const clientIp = extractClientIp(req);
    const rate = await checkRateLimit(`checkout:${clientIp}`, 12, 5 * 60 * 1000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: rate.storeUnavailable
            ? "Layanan checkout sementara tidak tersedia. Silakan coba beberapa saat lagi."
            : "Terlalu banyak permintaan checkout. Silakan tunggu beberapa menit.",
          orderCreated: false,
        },
        { status: rate.storeUnavailable ? 503 : 429 }
      );
    }

    const parsed = await parseJsonBodyWithLimit<{
      customerName?: unknown;
      customerPhone?: unknown;
      address?: unknown;
      coordinates?: unknown;
      deliveryPointId?: unknown;
      items?: unknown;
      paymentType?: unknown;
      idempotencyKey?: unknown;
    }>(req, 32 * 1024);

    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const { customerName, customerPhone, address, coordinates, deliveryPointId, items, paymentType, idempotencyKey: bodyIdemKey } = parsed.data;
    const rawIdemKey = req.headers.get("idempotency-key") || (typeof bodyIdemKey === "string" ? bodyIdemKey : undefined);
    const idempotencyKey = rawIdemKey ? rawIdemKey.trim() : "";
    if (!idempotencyKey || !/^[a-zA-Z0-9_-]{16,128}$/.test(idempotencyKey)) {
      return NextResponse.json(
        { error: "Idempotency-Key wajib disertakan (16-128 karakter alfanumerik, '-', atau '_')." },
        { status: 400 }
      );
    }

    const errors: string[] = [];
    if (typeof customerName !== "string" || customerName.trim().length < 2 || customerName.trim().length > 120) {
      errors.push("Nama harus 2-120 karakter");
    }
    const phoneDigits = typeof customerPhone === "string" ? customerPhone.replace(/\D/g, "") : "";
    if (phoneDigits.length < 9 || phoneDigits.length > 15) {
      errors.push("Nomor telepon tidak valid");
    }
    if (typeof address !== "string" || address.trim().length < 8 || address.trim().length > 500) {
      errors.push("Alamat harus 8-500 karakter");
    }
    const selectedPoint = deliveryPointId == null ? undefined : getDeliveryPoint(deliveryPointId);
    if (deliveryPointId != null && !selectedPoint) {
      errors.push("Titik pertemuan tidak dikenal");
    }
    if (!isValidEarthCoordinates(coordinates)) {
      errors.push("Koordinat lokasi tidak valid");
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_DISTINCT_ITEMS) {
      errors.push(`Daftar item harus 1-${MAX_DISTINCT_ITEMS} jenis produk`);
    }
    if (paymentType !== "qris" && paymentType !== "cod") {
      errors.push("Metode pembayaran harus 'qris' atau 'cod'");
    }

    if (errors.length > 0) {
      return NextResponse.json({ error: "Data pesanan tidak valid.", details: errors }, { status: 422 });
    }

    const validatedCoords = selectedPoint?.coordinates ?? coordinates as { lat: number; lng: number };
    const validatedItems = items as Array<{ productId?: unknown; qty?: unknown }>;

    for (const item of validatedItems) {
      if (typeof item?.productId !== "string" || !item.productId.trim() || item.productId.length > 120) {
        return NextResponse.json({ error: "Identitas produk tidak valid." }, { status: 400 });
      }
      if (typeof item.qty !== "number" || !Number.isSafeInteger(item.qty) || item.qty <= 0 || item.qty > 99) {
        return NextResponse.json({ error: "Jumlah item tidak valid (1-99)." }, { status: 400 });
      }
    }

    const normalizedItems = validatedItems.map((item) => ({
      productId: (item.productId as string).trim(),
      qty: item.qty as number,
    }));

    const totalQty = normalizedItems.reduce((sum, item) => sum + item.qty, 0);
    if (totalQty < MIN_ITEMS) {
      return NextResponse.json({ error: `Minimum pembelian ${MIN_ITEMS} item.` }, { status: 400 });
    }
    if (totalQty > MAX_TOTAL_QTY) {
      return NextResponse.json({ error: `Maksimum pembelian ${MAX_TOTAL_QTY} item per pesanan.` }, { status: 400 });
    }

    const originLat = Number(process.env.STORE_LAT || "-7.204176");
    const originLng = Number(process.env.STORE_LNG || "109.911214");
    const distance = distanceKm({ lat: originLat, lng: originLng }, validatedCoords);
    if (distance > MAX_RADIUS_KM) {
      return NextResponse.json(
        { error: "Alamat berada di luar radius pengiriman 8 km dari Titik Nol Dieng." },
        { status: 400 }
      );
    }

    const orderNumber = generateOrderNumber("DELIVERY");
    const orderId = `ord_${crypto.randomUUID()}`;
    const { rawToken, tokenHash } = deriveIdempotentOrderAccessToken(orderId, idempotencyKey);
    const idempotencyPayloadHash = computeCheckoutPayloadHash({
      customerName: (customerName as string).trim(),
      customerPhone: (customerPhone as string).trim(),
      address: (address as string).trim(),
      coordinates: validatedCoords,
      paymentType: paymentType as string,
      items: normalizedItems,
    });

    const { order, replayed } = await createOrderWithStockReservation({
      id: orderId,
      orderNumber,
      customerName: (customerName as string).trim(),
      customerPhone: (customerPhone as string).trim(),
      address: (address as string).trim(),
      coordinates: validatedCoords,
      deliveryDistanceKm: Number(distance.toFixed(2)),
      paymentType: paymentType as "qris" | "cod",
      requestedItems: normalizedItems,
      accessTokenHash: tokenHash,
      idempotencyKey,
      idempotencyPayloadHash,
    });

    const response = NextResponse.json({
      success: true,
      idempotentReplay: replayed,
      orderId: order.id,
      orderNumber: order.order_number,
      paymentType: order.payment_type,
      totalAmount: order.total_amount,
      deliveryDistanceKm: order.delivery_distance_km,
    });

    if (!replayed) {
      invalidateProductsCache();
      setOrderAccessCookie(response, order.id, rawToken);
    } else if (!verifyOrderOwnershipFromRequest(req, order)) {
      // First response/cookie was not received by the browser (or parallel retry without cookie):
      // Re-derive the deterministic HMAC token for (order.id, idempotencyKey) without rotating DB hash,
      // so concurrent retries never invalidate each other's cookies.
      const replayToken = deriveIdempotentOrderAccessToken(order.id, idempotencyKey);
      if (order.access_token_hash === replayToken.tokenHash) {
        setOrderAccessCookie(response, order.id, replayToken.rawToken);
      }
    }
    return response;
  } catch (error: unknown) {
    if (error instanceof CheckoutConflictError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[checkout-error]", error);
    // Order creation runs inside a database transaction. An error here means the
    // transaction rolled back, so the client can safely clear this attempt key.
    return NextResponse.json({ error: "Checkout gagal. Silakan coba lagi.", orderCreated: false }, { status: 500 });
  }
}
