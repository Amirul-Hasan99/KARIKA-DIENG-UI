import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Order } from "@/types";

declare global {
  var __ephemeralOrderTokenSecret: string | undefined;
}

const ORDER_COOKIE_PREFIX = "dioleh2_ord_";
const ORDER_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

function getOrderTokenHmacSecret(): string {
  const configured = process.env.ADMIN_SESSION_SECRET;
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("ADMIN_SESSION_SECRET tidak terkonfigurasi.");
  }
  if (!global.__ephemeralOrderTokenSecret) {
    global.__ephemeralOrderTokenSecret = randomBytes(32).toString("hex");
  }
  return global.__ephemeralOrderTokenSecret;
}

export function getOrderAccessCookieName(orderId: string): string {
  const safeId = orderId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${ORDER_COOKIE_PREFIX}${safeId}`;
}

export function generateOrderAccessToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(24).toString("base64url");
  const tokenHash = hashOrderAccessToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashOrderAccessToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Derives a deterministic, unguessable access token for (orderId, idempotencyKey)
 * using the server-only HMAC secret. Only its SHA-256 hash is persisted in DB.
 * Parallel or sequential idempotent replays derive the exact same token without
 * rotating DB state or invalidating concurrent responses' cookies.
 */
export function deriveIdempotentOrderAccessToken(
  orderId: string,
  idempotencyKey: string
): { rawToken: string; tokenHash: string } {
  const secret = getOrderTokenHmacSecret();
  const rawToken = createHmac("sha256", secret)
    .update(`order-access:${orderId}:${idempotencyKey}`)
    .digest("base64url");
  return { rawToken, tokenHash: hashOrderAccessToken(rawToken) };
}

/**
 * Computes a deterministic SHA-256 fingerprint of a checkout request payload
 * to bind an Idempotency-Key strictly to all order-determining fields.
 */
export function computeCheckoutPayloadHash(params: {
  customerName: string;
  customerPhone: string;
  address: string;
  coordinates: { lat: number; lng: number };
  paymentType: string;
  items: Array<{ productId: string; qty: number }>;
}): string {
  const normName = params.customerName.trim().replace(/\s+/g, " ").toLowerCase();
  const digits = params.customerPhone.replace(/\D/g, "");
  const normPhone = digits.startsWith("62")
    ? digits.slice(2)
    : digits.startsWith("0")
    ? digits.slice(1)
    : digits;
  const normAddress = params.address.trim().replace(/\s+/g, " ");

  const merged = new Map<string, number>();
  for (const item of params.items) {
    const pid = item.productId.trim();
    merged.set(pid, (merged.get(pid) || 0) + item.qty);
  }
  const sortedItems = Array.from(merged.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([productId, qty]) => ({ productId, qty }));

  const canonical = JSON.stringify({
    customerName: normName,
    customerPhone: normPhone,
    address: normAddress,
    lat: Number(params.coordinates.lat.toFixed(6)),
    lng: Number(params.coordinates.lng.toFixed(6)),
    paymentType: params.paymentType,
    items: sortedItems,
  });

  return createHash("sha256").update(canonical).digest("hex");
}

export function setOrderAccessCookie(
  response: NextResponse,
  orderId: string,
  rawToken: string
): void {
  response.cookies.set(getOrderAccessCookieName(orderId), rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ORDER_COOKIE_MAX_AGE_SECONDS,
  });
}

export function verifyOrderOwnershipFromRequest(
  req: NextRequest,
  order: Pick<Order, "id" | "access_token_hash">
): boolean {
  if (!order.access_token_hash) {
    return false;
  }

  const cookieName = getOrderAccessCookieName(order.id);
  const rawToken = req.cookies.get(cookieName)?.value;
  if (!rawToken || rawToken.length < 16) {
    return false;
  }

  const suppliedHash = hashOrderAccessToken(rawToken);
  const expectedBuf = Buffer.from(order.access_token_hash, "utf8");
  const suppliedBuf = Buffer.from(suppliedHash, "utf8");

  if (expectedBuf.length !== suppliedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, suppliedBuf);
}

export interface PublicOrderSummaryDTO {
  id: string;
  order_number: string;
  payment_status: Order["payment_status"];
  order_status: Order["order_status"];
  delivery_status: Order["delivery_status"];
  payment_type: Order["payment_type"];
  total_amount: number;
  created_at: Order["created_at"];
  updated_at: Order["updated_at"];
  requires_verification: true;
}

export function toPublicOrderSummary(order: Order): PublicOrderSummaryDTO {
  return {
    id: order.id,
    order_number: order.order_number,
    payment_status: order.payment_status,
    order_status: order.order_status,
    delivery_status: order.delivery_status || "pending",
    payment_type: order.payment_type || "qris",
    total_amount: order.total_amount,
    created_at: order.created_at,
    updated_at: order.updated_at,
    requires_verification: true,
  };
}

export function toBuyerOrderDetail(order: Order): Omit<
  Order,
  "access_token_hash" | "midtrans_transaction_id" | "snap_token" | "snap_redirect_url"
> {
  return {
    id: order.id,
    order_number: order.order_number,
    customer_id: order.customer_id,
    table_id: order.table_id,
    table_number: order.table_number,
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    delivery_address: order.delivery_address,
    coordinates: order.coordinates,
    delivery_distance_km: order.delivery_distance_km,
    items: order.items,
    total_amount: order.total_amount,
    payment_status: order.payment_status,
    order_status: order.order_status,
    delivery_status: order.delivery_status,
    payment_type: order.payment_type,
    payment_proof_url: order.payment_proof_url,
    payment_proof_uploaded_at: order.payment_proof_uploaded_at,
    courier_name: order.courier_name,
    courier_phone: order.courier_phone,
    whatsapp_confirmation_sent_at: order.whatsapp_confirmation_sent_at,
    created_at: order.created_at,
    updated_at: order.updated_at,
  };
}

export function toAdminOrderDetail(order: Order): Omit<Order, "access_token_hash"> {
  const { access_token_hash: _stripped, ...rest } = order;
  return rest;
}
