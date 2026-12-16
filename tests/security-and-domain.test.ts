import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import {
  isValidEarthCoordinates,
  normalizeIndoPhone,
  parseDataUrlImage,
  validateImageMagicBytes,
} from "@/lib/validation";
import {
  generateOrderAccessToken,
  getOrderAccessCookieName,
  toAdminOrderDetail,
  toBuyerOrderDetail,
  toPublicOrderSummary,
  verifyOrderOwnershipFromRequest,
} from "@/lib/order-auth";
import { DEFAULT_SETTINGS, toPublicStoreSettings } from "@/lib/settings";
import {
  validateCancellation,
  validateDeliveryTransition,
  validatePaymentTransition,
} from "@/lib/order-state-machine";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  cancelOrder,
  CheckoutConflictError,
  createOrderWithStockReservation,
  deleteOrder,
  updateOrderPayment,
  updateOrderStatusAndDelivery,
} from "@/lib/order-store";
import {
  buildActiveOrderStoragePayload,
  buildCheckoutSuccessDisplay,
  CHECKOUT_IDEM_STORAGE_KEY,
  clearIdempotencyStateOnDefiniteOutcome,
  computeClientPayloadHash,
  handleCheckoutModalClose,
  markIdempotencyAttemptUncertain,
  readStoredIdempotencyState,
  resolveIdempotencyStateForPayload,
} from "@/lib/checkout-idempotency";
import { INITIAL_KARIKA_PRODUCTS } from "@/lib/karika-products-data";
import { GET as getOrderRoute } from "@/app/api/orders/[orderId]/route";
import { POST as checkoutRoute } from "@/app/api/orders/checkout/route";
import { POST as verifyOrderRoute } from "@/app/api/orders/[orderId]/verify/route";
import { POST as uploadProofRoute } from "@/app/api/orders/upload-payment-proof/route";
import { GET as getSettingsRoute } from "@/app/api/settings/route";
import { POST as cancelOrderRoute } from "@/app/api/orders/cancel/route";
import { GET as getAdminOrdersRoute } from "@/app/api/admin/orders/route";
import type { Order } from "@/types";

const sampleOrder: Order = {
  id: "ord_test_123",
  order_number: "GC-261207-DELIVERY-ABCD",
  table_id: "delivery",
  table_number: "delivery",
  customer_name: "Budi Santoso",
  customer_phone: "081234567890",
  delivery_address: "Jl. Raya Dieng Km 2, Kejajar",
  coordinates: { lat: -7.204176, lng: 109.911214 },
  delivery_distance_km: 1.2,
  items: [
    {
      menu_id: "carica-biasa",
      name: "Carica Manisan Asli",
      price: 22000,
      qty: 5,
      selected_modifiers: [],
      subtotal: 110000,
    },
  ],
  total_amount: 110000,
  payment_status: "pending",
  order_status: "received",
  delivery_status: "pending",
  payment_type: "qris",
  midtrans_transaction_id: "secret_tx_id",
  snap_token: "secret_snap_token",
  snap_redirect_url: "https://example.com/secret",
  payment_proof_url: "data:image/jpeg;base64,/9j/4AAQ",
  courier_id: "k1",
  courier_name: "Slamet Dieng",
  courier_phone: "083122046357",
  access_token_hash: "hashed_secret",
  stock_reserved: true,
  stock_restored: false,
  created_at: "2026-12-07T00:00:00.000Z",
  updated_at: "2026-12-07T00:00:00.000Z",
};

function setupTempDevStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "karika-test-"));
  const products = INITIAL_KARIKA_PRODUCTS.map((p) => ({ ...p, stock_qty: 50, is_available: true }));
  fs.writeFileSync(path.join(dir, "products.json"), JSON.stringify(products, null, 2), "utf-8");
  fs.writeFileSync(path.join(dir, "orders.json"), "[]", "utf-8");

  const prevDir = process.env.KARIKA_DEV_DATA_DIR;
  const prevDb = process.env.DATABASE_URL;
  const prevEnv = process.env.NODE_ENV;
  process.env.KARIKA_DEV_DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  (process.env as Record<string, string | undefined>).NODE_ENV = "development";

  const readStock = (productId: string): number => {
    const list = JSON.parse(fs.readFileSync(path.join(dir, "products.json"), "utf-8"));
    return Number(list.find((p: { id: string; stock_qty: number }) => p.id === productId)?.stock_qty ?? -1);
  };

  const cleanup = () => {
    process.env.KARIKA_DEV_DATA_DIR = prevDir;
    if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  };

  return { dir, readStock, cleanup };
}

function makeAdminCookie(): string {
  const secret = process.env.ADMIN_SESSION_SECRET || "test_super_secret_key_for_hmac_sha256_32chars";
  const username = process.env.ADMIN_USERNAME || "karikadieng";
  process.env.ADMIN_SESSION_SECRET = secret;
  process.env.ADMIN_USERNAME = username;
  const payload = Buffer.from(
    JSON.stringify({ sub: username, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `dioleh2_admin_session=${payload}.${sig}`;
}

test("validateImageMagicBytes accepts JPEG, PNG, WebP and rejects spoofed HTML/SVG", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(validateImageMagicBytes(jpeg).valid, true);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(validateImageMagicBytes(png).valid, true);

  const webp = Buffer.concat([
    Buffer.from("RIFF", "ascii"),
    Buffer.from([0, 0, 0, 0]),
    Buffer.from("WEBP", "ascii"),
  ]);
  assert.equal(validateImageMagicBytes(webp).valid, true);

  const html = Buffer.from("<html><script>alert(1)</script></html>", "utf8");
  assert.equal(validateImageMagicBytes(html).valid, false);

  const spoofedPng = `data:image/png;base64,${html.toString("base64")}`;
  const parsedSpoof = parseDataUrlImage(spoofedPng, 1024 * 1024);
  assert.equal(parsedSpoof.ok, false);
});

test("isValidEarthCoordinates validates Earth bounds and rejects (0,0) and NaN", () => {
  assert.equal(isValidEarthCoordinates({ lat: -7.204176, lng: 109.911214 }), true);
  assert.equal(isValidEarthCoordinates({ lat: 0, lng: 0 }), false);
  assert.equal(isValidEarthCoordinates({ lat: 91, lng: 109 }), false);
  assert.equal(isValidEarthCoordinates({ lat: -7.2, lng: 181 }), false);
  assert.equal(isValidEarthCoordinates({ lat: Number.NaN, lng: 109 }), false);
});

test("normalizeIndoPhone normalizes +62, 62, and 0 prefixes", () => {
  assert.equal(normalizeIndoPhone("+62 812-3456-7890"), "81234567890");
  assert.equal(normalizeIndoPhone("081234567890"), "81234567890");
  assert.equal(normalizeIndoPhone("6281234567890"), "81234567890");
});

test("Order ownership cookie verification and PII minimization DTOs", () => {
  const { rawToken, tokenHash } = generateOrderAccessToken();
  const orderWithHash: Order = { ...sampleOrder, access_token_hash: tokenHash };

  const unauthReq = new NextRequest("http://localhost:3000/api/orders/ord_test_123");
  assert.equal(verifyOrderOwnershipFromRequest(unauthReq, orderWithHash), false);

  const forgedReq = new NextRequest("http://localhost:3000/api/orders/ord_test_123", {
    headers: { cookie: `${getOrderAccessCookieName(orderWithHash.id)}=forged_token_value_12345` },
  });
  assert.equal(verifyOrderOwnershipFromRequest(forgedReq, orderWithHash), false);

  const validReq = new NextRequest("http://localhost:3000/api/orders/ord_test_123", {
    headers: { cookie: `${getOrderAccessCookieName(orderWithHash.id)}=${rawToken}` },
  });
  assert.equal(verifyOrderOwnershipFromRequest(validReq, orderWithHash), true);

  const pubDto = toPublicOrderSummary(orderWithHash) as unknown as Record<string, unknown>;
  assert.equal(pubDto.requires_verification, true);
  assert.equal(pubDto.customer_name, undefined);
  assert.equal(pubDto.customer_phone, undefined);
  assert.equal(pubDto.delivery_address, undefined);
  assert.equal(pubDto.coordinates, undefined);
  assert.equal(pubDto.payment_proof_url, undefined);
  assert.equal(pubDto.access_token_hash, undefined);
  assert.equal(pubDto.snap_token, undefined);

  const buyerDto = toBuyerOrderDetail(orderWithHash) as unknown as Record<string, unknown>;
  assert.equal(buyerDto.customer_name, "Budi Santoso");
  assert.equal(buyerDto.access_token_hash, undefined);
  assert.equal(buyerDto.snap_token, undefined);
  assert.equal(buyerDto.midtrans_transaction_id, undefined);

  const adminDto = toAdminOrderDetail(orderWithHash) as unknown as Record<string, unknown>;
  assert.equal(adminDto.access_token_hash, undefined);
  assert.equal(adminDto.courier_phone, "083122046357");
});

test("toPublicStoreSettings strips couriers list and phone numbers", () => {
  const pubSettings = toPublicStoreSettings(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;
  assert.equal(pubSettings.couriers, undefined);
  assert.equal(pubSettings.store_name, DEFAULT_SETTINGS.store_name);
});

test("Order/payment/delivery state machine enforces valid transitions", () => {
  assert.equal(validatePaymentTransition("pending", "settlement").ok, true);
  assert.equal(validatePaymentTransition("failed", "settlement").ok, false);
  assert.equal(validatePaymentTransition("settlement", "pending").ok, false);

  assert.equal(validateCancellation({ payment_status: "pending", delivery_status: "pending" }).ok, true);
  assert.equal(validateCancellation({ payment_status: "failed", delivery_status: "failed_attempt" }).ok, false);
  assert.equal(validateCancellation({ payment_status: "settlement", delivery_status: "delivered" }).ok, false);

  assert.equal(validateDeliveryTransition({ payment_status: "pending", delivery_status: "pending" }, "picked_up").ok, true);
  assert.equal(validateDeliveryTransition({ payment_status: "settlement", delivery_status: "delivered" }, "picked_up").ok, true);
  assert.equal(validateDeliveryTransition({ payment_status: "settlement", delivery_status: "delivered" }, "pending").ok, false);
  assert.equal(validateDeliveryTransition({ payment_status: "failed", delivery_status: "pending" }, "picked_up").ok, false);
});

test("Rate limiter fails closed in production when DATABASE_URL is missing", async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevDb = process.env.DATABASE_URL;
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.DATABASE_URL;
    const res = await checkRateLimit("test:127.0.0.1", 5, 60_000);
    assert.equal(res.allowed, false);
    assert.equal(res.storeUnavailable, true);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
    if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
  }
});

test("Checkout idempotency handles sequential retries and concurrent double-clicks without double stock decrement", async () => {
  const store = setupTempDevStore();
  try {
    const productId = INITIAL_KARIKA_PRODUCTS[0].id;
    const initialStock = store.readStock(productId);
    assert.equal(initialStock, 50);

    const idemKey = "idem_key_sequential_001";
    const first = await createOrderWithStockReservation({
      id: "ord_idem_1",
      orderNumber: "GC-261207-DELIVERY-0001",
      customerName: "Siti Aminah",
      customerPhone: "081234567890",
      address: "Jl. Dieng Raya No 10",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      deliveryDistanceKm: 1.0,
      paymentType: "qris",
      requestedItems: [{ productId, qty: 6 }],
      accessTokenHash: "hash_1",
      idempotencyKey: idemKey,
    });
    assert.equal(first.replayed, false);
    assert.equal(store.readStock(productId), 44);

    // Sequential retry with same idempotencyKey
    const retry = await createOrderWithStockReservation({
      id: "ord_idem_1_retry",
      orderNumber: "GC-261207-DELIVERY-0002",
      customerName: "Siti Aminah",
      customerPhone: "081234567890",
      address: "Jl. Dieng Raya No 10",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      deliveryDistanceKm: 1.0,
      paymentType: "qris",
      requestedItems: [{ productId, qty: 6 }],
      accessTokenHash: "hash_2",
      idempotencyKey: idemKey,
    });
    assert.equal(retry.replayed, true);
    assert.equal(retry.order.id, first.order.id);
    assert.equal(store.readStock(productId), 44);

    // Concurrent double-click with a new idempotencyKey
    const concurrentKey = "idem_key_concurrent_002";
    const [c1, c2] = await Promise.all([
      createOrderWithStockReservation({
        id: "ord_conc_1",
        orderNumber: "GC-261207-DELIVERY-0003",
        customerName: "Andi",
        customerPhone: "081299998888",
        address: "Jl. Dieng Raya No 12",
        coordinates: { lat: -7.204176, lng: 109.911214 },
        deliveryDistanceKm: 1.0,
        paymentType: "cod",
        requestedItems: [{ productId, qty: 5 }],
        accessTokenHash: "hash_c1",
        idempotencyKey: concurrentKey,
      }),
      createOrderWithStockReservation({
        id: "ord_conc_2",
        orderNumber: "GC-261207-DELIVERY-0004",
        customerName: "Andi",
        customerPhone: "081299998888",
        address: "Jl. Dieng Raya No 12",
        coordinates: { lat: -7.204176, lng: 109.911214 },
        deliveryDistanceKm: 1.0,
        paymentType: "cod",
        requestedItems: [{ productId, qty: 5 }],
        accessTokenHash: "hash_c2",
        idempotencyKey: concurrentKey,
      }),
    ]);

    assert.equal(c1.order.id, c2.order.id);
    assert.equal(c1.replayed !== c2.replayed, true);
    assert.equal(store.readStock(productId), 39);
  } finally {
    store.cleanup();
  }
});

test("Cancel and delete order restore stock once only for stock_reserved orders and never for legacy orders", async () => {
  const store = setupTempDevStore();
  try {
    const productId = INITIAL_KARIKA_PRODUCTS[0].id;

    // 1. Legacy order without stock_reserved must NOT inflate stock on cancel or delete
    const legacyOrder: Order = {
      ...sampleOrder,
      id: "ord_legacy_001",
      order_number: "GC-LEGACY-001",
      stock_reserved: false,
      stock_restored: false,
      items: [{ menu_id: productId, name: "Carica", price: 22000, qty: 5, selected_modifiers: [], subtotal: 110000 }],
    };
    fs.writeFileSync(path.join(store.dir, "orders.json"), JSON.stringify([legacyOrder], null, 2), "utf-8");
    const cancelledLegacy = await cancelOrder("ord_legacy_001");
    assert.equal(cancelledLegacy?.payment_status, "failed");
    assert.equal(cancelledLegacy?.stock_restored, false);
    assert.equal(store.readStock(productId), 50);

    // 2. New order with stock_reserved=true restores stock once on cancel, and rejects second cancel
    const created = await createOrderWithStockReservation({
      id: "ord_new_cancel_1",
      orderNumber: "GC-NEW-001",
      customerName: "Rina",
      customerPhone: "081234567890",
      address: "Jl. Dieng No 1",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      deliveryDistanceKm: 1.0,
      paymentType: "qris",
      requestedItems: [{ productId, qty: 7 }],
      accessTokenHash: "hash_r",
    });
    assert.equal(store.readStock(productId), 43);

    const cancelledNew = await cancelOrder(created.order.id);
    assert.equal(cancelledNew?.stock_restored, true);
    assert.equal(store.readStock(productId), 50);

    await assert.rejects(() => cancelOrder(created.order.id), CheckoutConflictError);
    assert.equal(store.readStock(productId), 50);

    // Deleting already-cancelled order does NOT double-restore stock; repeated delete returns false
    assert.equal(await deleteOrder(created.order.id), true);
    assert.equal(store.readStock(productId), 50);
    assert.equal(await deleteOrder(created.order.id), false);
    assert.equal(store.readStock(productId), 50);

    // 3. Deleting a pending order with stock_reserved=true restores stock once
    const pendingOrder = await createOrderWithStockReservation({
      id: "ord_pending_del_1",
      orderNumber: "GC-PEND-001",
      customerName: "Doni",
      customerPhone: "081234567891",
      address: "Jl. Dieng No 2",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      deliveryDistanceKm: 1.0,
      paymentType: "cod",
      requestedItems: [{ productId, qty: 8 }],
      accessTokenHash: "hash_d",
    });
    assert.equal(store.readStock(productId), 42);
    assert.equal(await deleteOrder(pendingOrder.order.id), true);
    assert.equal(store.readStock(productId), 50);
    assert.equal(await deleteOrder(pendingOrder.order.id), false);
    assert.equal(store.readStock(productId), 50);
  } finally {
    store.cleanup();
  }
});

test("Route handlers enforce auth, ownership, upload validation, and settings minimization", async () => {
  const store = setupTempDevStore();
  try {
    const productId = INITIAL_KARIKA_PRODUCTS[0].id;
    const { rawToken, tokenHash } = generateOrderAccessToken();
    const qrisOrder = await createOrderWithStockReservation({
      id: "ord_route_qris",
      orderNumber: "GC-ROUTE-QRIS",
      customerName: "Dewi Lestari",
      customerPhone: "081234567899",
      address: "Villa Dieng Indah Blok A",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      deliveryDistanceKm: 1.5,
      paymentType: "qris",
      requestedItems: [{ productId, qty: 5 }],
      accessTokenHash: tokenHash,
    });

    // 1. Public GET /api/orders/[orderId] without cookie -> minimal DTO only
    const resUnauth = await getOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${qrisOrder.order.id}`),
      { params: Promise.resolve({ orderId: qrisOrder.order.id }) }
    );
    assert.equal(resUnauth.status, 200);
    const bodyUnauth = await resUnauth.json();
    assert.equal(bodyUnauth.order.requires_verification, true);
    assert.equal(bodyUnauth.order.customer_name, undefined);
    assert.equal(bodyUnauth.order.delivery_address, undefined);
    assert.equal(bodyUnauth.order.coordinates, undefined);
    assert.equal(bodyUnauth.order.access_token_hash, undefined);

    // 2. Wrong cookie -> minimal DTO only
    const resWrong = await getOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${qrisOrder.order.id}`, {
        headers: { cookie: `${getOrderAccessCookieName(qrisOrder.order.id)}=wrong_token_123456` },
      }),
      { params: Promise.resolve({ orderId: qrisOrder.order.id }) }
    );
    const bodyWrong = await resWrong.json();
    assert.equal(bodyWrong.order.requires_verification, true);

    // 3. Valid ownership cookie -> buyer detail DTO (no access_token_hash)
    const resOwner = await getOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${qrisOrder.order.id}`, {
        headers: { cookie: `${getOrderAccessCookieName(qrisOrder.order.id)}=${rawToken}` },
      }),
      { params: Promise.resolve({ orderId: qrisOrder.order.id }) }
    );
    const bodyOwner = await resOwner.json();
    assert.equal(bodyOwner.order.customer_name, "Dewi Lestari");
    assert.equal(bodyOwner.order.delivery_address, "Villa Dieng Indah Blok A");
    assert.equal(bodyOwner.order.access_token_hash, undefined);

    // 4. Admin cookie -> full admin DTO (still without access_token_hash)
    const adminCookie = makeAdminCookie();
    const resAdmin = await getOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${qrisOrder.order.id}`, {
        headers: { cookie: adminCookie },
      }),
      { params: Promise.resolve({ orderId: qrisOrder.order.id }) }
    );
    const bodyAdmin = await resAdmin.json();
    assert.equal(bodyAdmin.order.customer_phone, "081234567899");
    assert.equal(bodyAdmin.order.access_token_hash, undefined);

    // 5. Verify endpoint fails closed (503) without OTP provider and rate-limits after 5 attempts
    for (let i = 0; i < 5; i++) {
      const r = await verifyOrderRoute(
        new NextRequest(`http://localhost:3000/api/orders/${qrisOrder.order.id}/verify`, {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.10" },
        }),
        { params: Promise.resolve({ orderId: qrisOrder.order.id }) }
      );
      assert.equal(r.status, 503);
    }
    const rRateLimited = await verifyOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${qrisOrder.order.id}/verify`, {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.10" },
      }),
      { params: Promise.resolve({ orderId: qrisOrder.order.id }) }
    );
    assert.equal(rRateLimited.status, 429);

    // 6. Upload proof: reject unauthenticated/non-owner (403), reject spoofed MIME (400)
    const validPngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64");
    const uploadNoAuth = await uploadProofRoute(
      new NextRequest("http://localhost:3000/api/orders/upload-payment-proof", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.11" },
        body: JSON.stringify({
          orderId: qrisOrder.order.id,
          paymentProof: `data:image/png;base64,${validPngB64}`,
        }),
      })
    );
    assert.equal(uploadNoAuth.status, 403);

    const fakeHtmlB64 = Buffer.from("<html>xss</html>", "utf8").toString("base64");
    const uploadSpoof = await uploadProofRoute(
      new NextRequest("http://localhost:3000/api/orders/upload-payment-proof", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.11",
          cookie: `${getOrderAccessCookieName(qrisOrder.order.id)}=${rawToken}`,
        },
        body: JSON.stringify({
          orderId: qrisOrder.order.id,
          paymentProof: `data:image/png;base64,${fakeHtmlB64}`,
        }),
      })
    );
    assert.equal(uploadSpoof.status, 400);

    // 7. Public settings omit couriers; unauth admin/cancel routes return 401
    const pubSettingsRes = await getSettingsRoute(new NextRequest("http://localhost:3000/api/settings"));
    const pubSettingsBody = await pubSettingsRes.json();
    assert.equal(pubSettingsBody.settings.couriers, undefined);

    const unauthCancel = await cancelOrderRoute(
      new NextRequest("http://localhost:3000/api/orders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: qrisOrder.order.id }),
      })
    );
    assert.equal(unauthCancel.status, 401);

    const unauthAdminOrders = await getAdminOrdersRoute(
      new NextRequest("http://localhost:3000/api/admin/orders")
    );
    assert.equal(unauthAdminOrders.status, 401);

    // 8. State machine rejects invalid transitions on order
    await cancelOrder(qrisOrder.order.id);
    await assert.rejects(
      () => updateOrderPayment(qrisOrder.order.id, "settlement"),
      CheckoutConflictError
    );
    await assert.rejects(
      () => updateOrderStatusAndDelivery(qrisOrder.order.id, { delivery_status: "picked_up" }),
      CheckoutConflictError
    );
  } finally {
    store.cleanup();
  }
});

test("Checkout idempotent replay recovers HttpOnly cookie when first response is lost and rejects payload mismatch", async () => {
  const store = setupTempDevStore();
  try {
    const productId = INITIAL_KARIKA_PRODUCTS[0].id;
    const idemKey = "idem_lost_response_recovery_001";
    const basePayload = {
      customerName: "Budi Santoso",
      customerPhone: "081234567890",
      address: "Jl. Raya Dieng Km 2, Kejajar",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      paymentType: "qris",
      items: [{ productId, qty: 5 }],
    };

    // 1. First checkout succeeds, but suppose network drops the response before browser receives cookie
    const res1 = await checkoutRoute(
      new NextRequest("http://localhost:3000/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
          "x-forwarded-for": "203.0.113.50",
        },
        body: JSON.stringify(basePayload),
      })
    );
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.idempotentReplay, false);
    assert.equal(body1.paymentType, "qris");
    assert.equal(body1.address, undefined);
    assert.equal(body1.coordinates, undefined);
    assert.equal(store.readStock(productId), 45);

    // 2. Browser retries with same Idempotency-Key & same payload, WITHOUT cookie
    const res2 = await checkoutRoute(
      new NextRequest("http://localhost:3000/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
          "x-forwarded-for": "203.0.113.50",
        },
        body: JSON.stringify(basePayload),
      })
    );
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.idempotentReplay, true);
    assert.equal(body2.orderId, body1.orderId);
    assert.equal(store.readStock(productId), 45);

    const cookieName = getOrderAccessCookieName(body1.orderId);
    const recoveredCookie = res2.cookies.get(cookieName)?.value;
    assert.ok(recoveredCookie && recoveredCookie.length >= 16, "Replay must issue valid HttpOnly cookie");

    // 3. Recovered cookie opens full buyer order details on GET /api/orders/[orderId]
    const getOrderRes = await getOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${body1.orderId}`, {
        headers: { cookie: `${cookieName}=${recoveredCookie}` },
      }),
      { params: Promise.resolve({ orderId: body1.orderId }) }
    );
    assert.equal(getOrderRes.status, 200);
    const orderData = await getOrderRes.json();
    assert.equal(orderData.order.requires_verification, undefined);
    assert.equal(orderData.order.customer_name, "Budi Santoso");
    assert.equal(orderData.order.payment_status, "pending");

    // 4. Retry WITH the valid cookie preserves existing cookie (does not rotate/invalidate)
    const res3 = await checkoutRoute(
      new NextRequest("http://localhost:3000/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
          "x-forwarded-for": "203.0.113.50",
          cookie: `${cookieName}=${recoveredCookie}`,
        },
        body: JSON.stringify(basePayload),
      })
    );
    assert.equal(res3.status, 200);
    assert.equal(res3.cookies.get(cookieName), undefined);

    // Existing cookie still works
    const getOrderAgain = await getOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${body1.orderId}`, {
        headers: { cookie: `${cookieName}=${recoveredCookie}` },
      }),
      { params: Promise.resolve({ orderId: body1.orderId }) }
    );
    const orderAgainData = await getOrderAgain.json();
    assert.equal(orderAgainData.order.customer_name, "Budi Santoso");

    // 5. Retry with same Idempotency-Key but DIFFERENT customerName or phone -> 409 Conflict, no cookie, no stock change
    const resNameConflict = await checkoutRoute(
      new NextRequest("http://localhost:3000/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
          "x-forwarded-for": "203.0.113.50",
        },
        body: JSON.stringify({
          ...basePayload,
          customerName: "Andi Wijaya",
        }),
      })
    );
    assert.equal(resNameConflict.status, 409);
    assert.equal(resNameConflict.cookies.get(cookieName), undefined);
    assert.equal(store.readStock(productId), 45);

    const resConflict = await checkoutRoute(
      new NextRequest("http://localhost:3000/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
          "x-forwarded-for": "203.0.113.50",
        },
        body: JSON.stringify({
          ...basePayload,
          customerPhone: "089999999999",
        }),
      })
    );
    assert.equal(resConflict.status, 409);
    assert.equal(resConflict.cookies.get(cookieName), undefined);
    assert.equal(store.readStock(productId), 45);
  } finally {
    store.cleanup();
  }
});

test("Checkout requires Idempotency-Key, preserves key across reload without PII, and handles parallel replays without invalidating cookies", async () => {
  const store = setupTempDevStore();
  try {
    const productId = INITIAL_KARIKA_PRODUCTS[0].id;
    const basePayload = {
      customerName: "Budi Santoso",
      customerPhone: "081234567890",
      address: "Jl. Raya Dieng Km 2, Kejajar",
      coordinates: { lat: -7.204176, lng: 109.911214 },
      paymentType: "cod",
      items: [{ productId, qty: 5 }],
    };

    // 1. Missing Idempotency-Key -> 400 before touching stock
    const missingKeyRes = await checkoutRoute(
      new NextRequest("http://localhost:3000/api/orders/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.60",
        },
        body: JSON.stringify(basePayload),
      })
    );
    assert.equal(missingKeyRes.status, 400);
    assert.equal(store.readStock(productId), 50);

    // 2. Client sessionStorage persists key as "uncertain" across modal close/reopen and page reload (no PII stored)
    const memStorage = new Map<string, string>();
    const mockStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
      getItem: (k) => memStorage.get(k) ?? null,
      setItem: (k, v) => { memStorage.set(k, v); },
      removeItem: (k) => { memStorage.delete(k); },
    };

    const payloadHash = computeClientPayloadHash({
      customerName: basePayload.customerName,
      customerPhone: basePayload.customerPhone,
      address: basePayload.address,
      coordinates: basePayload.coordinates,
      paymentType: "cod",
      items: basePayload.items,
    });

    const initialResolve = resolveIdempotencyStateForPayload(mockStorage, payloadHash);
    assert.equal(initialResolve.action, "ready");
    const keyBeforeAttempt = initialResolve.state.key;

    // Mark attempt uncertain before network call (simulating server saving order while browser gets network error)
    markIdempotencyAttemptUncertain(mockStorage, keyBeforeAttempt, payloadHash);
    const storedRaw = memStorage.get(CHECKOUT_IDEM_STORAGE_KEY) || "";
    assert.equal(storedRaw.includes("Budi"), false);
    assert.equal(storedRaw.includes("0812"), false);
    assert.equal(storedRaw.includes("Kejajar"), false);

    // Closing & reopening modal must NOT delete an uncertain key
    handleCheckoutModalClose(mockStorage);
    assert.equal(readStoredIdempotencyState(mockStorage)?.key, keyBeforeAttempt);
    assert.equal(readStoredIdempotencyState(mockStorage)?.status, "uncertain");

    // Changing name or address after uncertain failure must block silent reuse/new order
    const changedNameHash = computeClientPayloadHash({
      customerName: "Andi Wijaya",
      customerPhone: basePayload.customerPhone,
      address: basePayload.address,
      coordinates: basePayload.coordinates,
      paymentType: "cod",
      items: basePayload.items,
    });
    const changedAddressHash = computeClientPayloadHash({
      customerName: basePayload.customerName,
      customerPhone: basePayload.customerPhone,
      address: "Jl. Dieng Baru No 99",
      coordinates: basePayload.coordinates,
      paymentType: "cod",
      items: basePayload.items,
    });
    assert.equal(resolveIdempotencyStateForPayload(mockStorage, changedNameHash).action, "uncertain_payload_mismatch");
    assert.equal(resolveIdempotencyStateForPayload(mockStorage, changedAddressHash).action, "uncertain_payload_mismatch");

    // Reloading and retrying with SAME payload reuses exact same key
    const reloadResolve = resolveIdempotencyStateForPayload(mockStorage, payloadHash);
    assert.equal(reloadResolve.action, "ready");
    const keyAfterReload = reloadResolve.state.key;
    assert.equal(keyAfterReload, keyBeforeAttempt);

    // 3. Parallel replays without cookie: both succeed with same orderId, stock decremented once, AND both cookies remain valid!
    const [p1, p2] = await Promise.all([
      checkoutRoute(
        new NextRequest("http://localhost:3000/api/orders/checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": keyAfterReload,
            "x-forwarded-for": "203.0.113.61",
          },
          body: JSON.stringify(basePayload),
        })
      ),
      checkoutRoute(
        new NextRequest("http://localhost:3000/api/orders/checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": keyAfterReload,
            "x-forwarded-for": "203.0.113.61",
          },
          body: JSON.stringify(basePayload),
        })
      ),
    ]);

    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    const b1 = await p1.json();
    const b2 = await p2.json();
    assert.equal(b1.orderId, b2.orderId);
    assert.equal(store.readStock(productId), 45);

    const cookieName = getOrderAccessCookieName(b1.orderId);
    const c1 = p1.cookies.get(cookieName)?.value;
    const c2 = p2.cookies.get(cookieName)?.value;
    assert.ok(c1 && c2, "Both parallel responses must provide a valid cookie");
    assert.equal(c1, c2, "Parallel replays must derive the same non-invalidating token");

    // Verify both cookies open the order detail
    for (const token of [c1, c2]) {
      const checkRes = await getOrderRoute(
        new NextRequest(`http://localhost:3000/api/orders/${b1.orderId}`, {
          headers: { cookie: `${cookieName}=${token}` },
        }),
        { params: Promise.resolve({ orderId: b1.orderId }) }
      );
      const checkBody = await checkRes.json();
      assert.equal(checkBody.order.customer_name, "Budi Santoso");
    }

    // 4. Clear key on definite completion
    clearIdempotencyStateOnDefiniteOutcome(mockStorage);
    assert.equal(memStorage.has(CHECKOUT_IDEM_STORAGE_KEY), false);
  } finally {
    store.cleanup();
  }
});

test("Checkout success display shows customerName & customerPhone while localStorage payload stays PII-free", () => {
  const storagePayload = buildActiveOrderStoragePayload({
    orderId: "ord_success_001",
    orderNumber: "GC-261207-DELIVERY-7777",
    deliveryDistanceKm: 2.1,
    totalAmount: 110000,
    paymentType: "qris",
    paymentStatus: "pending",
    deliveryStatus: "pending",
    updatedAt: "2026-12-07T00:00:00.000Z",
    // Even if extra PII fields were passed at runtime, helper must strip them
    ...({ customerName: "Budi", customerPhone: "081234567890", address: "Dieng" } as Record<string, unknown>),
  });

  const serializedStorage = JSON.stringify(storagePayload);
  assert.equal(serializedStorage.includes("Budi"), false);
  assert.equal(serializedStorage.includes("081234567890"), false);
  assert.equal(serializedStorage.includes("Dieng"), false);
  assert.equal((storagePayload as unknown as Record<string, unknown>).customerName, undefined);
  assert.equal((storagePayload as unknown as Record<string, unknown>).customerPhone, undefined);

  const successDisplay = buildCheckoutSuccessDisplay(storagePayload, "  Budi Santoso ", " 081234567890 ");
  assert.equal(successDisplay.customerName, "Budi Santoso");
  assert.equal(successDisplay.customerPhone, "081234567890");
  assert.equal(successDisplay.orderNumber, "GC-261207-DELIVERY-7777");
});
