import fs from "fs";
import path from "path";
import { timingSafeEqual } from "node:crypto";
import { Order, OrderItem, OrderStatus, PaymentStatus } from "@/types";
import { getDatabaseSql, withPgTransaction } from "@/lib/db";
import {
  DeliveryStatus,
  mapDeliveryToOrderStatus,
  mapOrderToDeliveryStatus,
  getBuyerModificationBlockedReason,
  validateCancellation,
  validateDeliveryTransition,
  validatePaymentTransition,
} from "@/lib/order-state-machine";
import { INITIAL_KARIKA_PRODUCTS, KarikaProduct } from "@/lib/karika-products-data";

declare global {
  var __globalMenuStock: Map<string, boolean> | undefined;
}

if (!global.__globalMenuStock) {
  global.__globalMenuStock = new Map<string, boolean>();
}

function getDevDataDir(): string {
  if (process.env.NODE_ENV !== "production" && process.env.KARIKA_DEV_DATA_DIR) {
    return process.env.KARIKA_DEV_DATA_DIR;
  }
  return path.join(process.cwd(), "data");
}

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function loadOrdersFromFile(): Order[] {
  if (isProduction()) return [];
  try {
    const ordersFile = path.join(getDevDataDir(), "orders.json");
    if (fs.existsSync(ordersFile)) {
      const content = fs.readFileSync(ordersFile, "utf-8");
      const parsed = JSON.parse(content || "[]");
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (err) {
    console.warn("[order-store] Failed to load dev orders file:", err);
  }
  return [];
}

function saveOrdersToFile(orders: Order[]): void {
  if (isProduction()) return;
  try {
    const dataDir = getDevDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(path.join(dataDir, "orders.json"), JSON.stringify(orders, null, 2), "utf-8");
  } catch (err) {
    console.warn("[order-store] Failed to save dev orders file:", err);
  }
}

function loadDevProductsFromFile(): KarikaProduct[] {
  try {
    const productsFile = path.join(getDevDataDir(), "products.json");
    if (fs.existsSync(productsFile)) {
      const parsed = JSON.parse(fs.readFileSync(productsFile, "utf-8"));
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return getAllKarikaProductsSyncFallback();
}

function getAllKarikaProductsSyncFallback(): KarikaProduct[] {
  return INITIAL_KARIKA_PRODUCTS.map((p) => ({ ...p }));
}

function saveDevProductsToFile(products: KarikaProduct[]): void {
  if (isProduction()) return;
  try {
    const dataDir = getDevDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(path.join(dataDir, "products.json"), JSON.stringify(products, null, 2), "utf-8");
  } catch {}
}

function persistDevOrderToDisk(order: Order): void {
  const list = loadOrdersFromFile();
  const idx = list.findIndex((o) => o.id === order.id || o.order_number === order.order_number);
  if (idx >= 0) {
    list[idx] = order;
  } else {
    list.unshift(order);
  }
  saveOrdersToFile(list);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDatabaseRowToOrder(row: any): Order {
  return {
    id: row.id,
    order_number: row.order_number,
    customer_id: row.customer_id || undefined,
    table_id: row.table_id || "delivery",
    table_number: row.table_number || "delivery",
    customer_name: row.customer_name || undefined,
    customer_phone: row.customer_phone || undefined,
    delivery_address: row.delivery_address || undefined,
    coordinates: typeof row.coordinates === "string" ? JSON.parse(row.coordinates) : row.coordinates,
    delivery_distance_km: Number(row.delivery_distance_km || 0),
    total_amount: Number(row.total_amount || 0),
    payment_status: row.payment_status as PaymentStatus,
    order_status: row.order_status as OrderStatus,
    delivery_status: row.delivery_status || "pending",
    payment_type: row.payment_type || "qris",
    midtrans_transaction_id: row.midtrans_transaction_id || undefined,
    snap_token: row.snap_token || undefined,
    snap_redirect_url: row.snap_redirect_url || undefined,
    payment_proof_url: row.payment_proof_url || undefined,
    payment_proof_uploaded_at: row.payment_proof_uploaded_at || undefined,
    courier_id: row.courier_id || undefined,
    courier_name: row.courier_name || undefined,
    courier_phone: row.courier_phone || undefined,
    whatsapp_confirmation_sent_at: row.whatsapp_confirmation_sent_at || undefined,
    access_token_hash: row.access_token_hash || undefined,
    stock_reserved: Boolean(row.stock_reserved),
    stock_restored: Boolean(row.stock_restored),
    idempotency_key: row.idempotency_key || undefined,
    idempotency_payload_hash: row.idempotency_payload_hash || undefined,
    items: typeof row.items === "string" ? JSON.parse(row.items) : row.items || [],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class CheckoutConflictError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

export interface CreateOrderWithStockParams {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  address: string;
  coordinates: { lat: number; lng: number };
  deliveryDistanceKm: number;
  paymentType: "qris" | "cod";
  requestedItems: Array<{ productId: string; qty: number }>;
  accessTokenHash: string;
  idempotencyKey?: string;
  idempotencyPayloadHash?: string;
}

function assertIdempotencyPayloadMatches(
  existing: Order,
  incomingHash?: string
): void {
  if (!existing.idempotency_payload_hash || !incomingHash) return;
  const a = Buffer.from(existing.idempotency_payload_hash, "utf8");
  const b = Buffer.from(incomingHash, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new CheckoutConflictError(
      "Idempotency-Key sudah digunakan untuk data pesanan yang berbeda.",
      409
    );
  }
}

const devIdempotencyLocks = new Map<string, Promise<{ order: Order; replayed: boolean }>>();

/**
 * Atomically verifies product availability & stock, reserves stock with row locks,
 * recalculates prices from the authoritative catalog, and inserts the order.
 * Supports idempotencyKey so retries / double-clicks return the same order without double-charging stock.
 */
export async function createOrderWithStockReservation(
  params: CreateOrderWithStockParams
): Promise<{ order: Order; replayed: boolean }> {
  const {
    id,
    orderNumber,
    customerName,
    customerPhone,
    address,
    coordinates,
    deliveryDistanceKm,
    paymentType,
    requestedItems,
    accessTokenHash,
    idempotencyKey,
    idempotencyPayloadHash,
  } = params;

  const mergedQty = new Map<string, number>();
  for (const item of requestedItems) {
    mergedQty.set(item.productId, (mergedQty.get(item.productId) || 0) + item.qty);
  }
  const sortedProductIds = Array.from(mergedQty.keys()).sort();

  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }

    const executeDevCreate = async (): Promise<{ order: Order; replayed: boolean }> => {
      if (idempotencyKey) {
        const existingOrders = loadOrdersFromFile();
        const replay = existingOrders.find((o) => o.idempotency_key === idempotencyKey);
        if (replay) {
          assertIdempotencyPayloadMatches(replay, idempotencyPayloadHash);
          return { order: replay, replayed: true };
        }
      }

      const products = loadDevProductsFromFile();
      const productMap = new Map(products.map((p) => [p.id, { ...p }]));
      const orderItems: OrderItem[] = [];

      for (const pid of sortedProductIds) {
        const prod = productMap.get(pid);
        const qty = mergedQty.get(pid)!;
        if (!prod || prod.is_available === false || !Number.isFinite(prod.price) || prod.price <= 0) {
          throw new CheckoutConflictError(`Produk '${pid}' tidak tersedia.`);
        }
        const stock = Number(prod.stock_qty ?? 0);
        if (stock < qty) {
          throw new CheckoutConflictError(`Stok '${prod.name}' tidak mencukupi (tersisa ${stock}).`);
        }
        prod.stock_qty = stock - qty;
        if (prod.stock_qty <= 0) prod.is_available = false;
        productMap.set(pid, prod);

        orderItems.push({
          menu_id: prod.id,
          name: prod.name,
          price: Number(prod.price),
          qty,
          selected_modifiers: [],
          subtotal: Number(prod.price) * qty,
        });
      }

      saveDevProductsToFile(Array.from(productMap.values()));

      const totalAmount = orderItems.reduce((sum, i) => sum + i.subtotal, 0);
      const now = new Date().toISOString();
      const order: Order = {
        id,
        order_number: orderNumber,
        table_id: "delivery",
        table_number: "delivery",
        customer_name: customerName,
        customer_phone: customerPhone,
        delivery_address: address,
        coordinates,
        delivery_distance_km: deliveryDistanceKm,
        items: orderItems,
        total_amount: totalAmount,
        payment_status: "pending",
        order_status: "received",
        delivery_status: "pending",
        payment_type: paymentType,
        access_token_hash: accessTokenHash,
        stock_reserved: true,
        stock_restored: false,
        idempotency_key: idempotencyKey,
        idempotency_payload_hash: idempotencyPayloadHash,
        created_at: now,
        updated_at: now,
      };
      persistDevOrderToDisk(order);
      return { order, replayed: false };
    };

    if (idempotencyKey) {
      const inflight = devIdempotencyLocks.get(idempotencyKey);
      if (inflight) {
        const res = await inflight;
        return { order: res.order, replayed: true };
      }
      const promise = executeDevCreate().finally(() => {
        devIdempotencyLocks.delete(idempotencyKey);
      });
      devIdempotencyLocks.set(idempotencyKey, promise);
      return promise;
    }

    return executeDevCreate();
  }

  return withPgTransaction(async (client) => {
    if (idempotencyKey) {
      // Serialize concurrent requests sharing the same idempotencyKey
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [idempotencyKey]);
      const existingRes = await client.query(
        `SELECT * FROM orders WHERE idempotency_key = $1 LIMIT 1`,
        [idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        const existingOrder = mapDatabaseRowToOrder(existingRes.rows[0]);
        assertIdempotencyPayloadMatches(existingOrder, idempotencyPayloadHash);
        return { order: existingOrder, replayed: true };
      }
    }

    const productRes = await client.query<{
      id: string;
      name: string;
      price: string | number;
      is_available: boolean;
      stock_qty: number | null;
    }>(
      `SELECT id, name, price, is_available, stock_qty
       FROM products
       WHERE id = ANY($1::varchar[])
       ORDER BY id
       FOR UPDATE`,
      [sortedProductIds]
    );

    const productMap = new Map(productRes.rows.map((r) => [r.id, r]));
    const orderItems: OrderItem[] = [];

    for (const pid of sortedProductIds) {
      const prod = productMap.get(pid);
      const qty = mergedQty.get(pid)!;
      if (!prod || prod.is_available === false) {
        throw new CheckoutConflictError(`Produk '${pid}' tidak tersedia.`);
      }
      const unitPrice = Number(prod.price);
      if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
        throw new CheckoutConflictError(`Harga produk '${prod.name}' tidak valid.`);
      }
      const currentStock = Number(prod.stock_qty ?? 0);
      if (currentStock < qty) {
        throw new CheckoutConflictError(
          `Stok '${prod.name}' tidak mencukupi (tersisa ${currentStock}, diminta ${qty}).`
        );
      }

      await client.query(
        `UPDATE products
         SET stock_qty = stock_qty - $1,
             is_available = CASE WHEN stock_qty - $1 <= 0 THEN false ELSE is_available END,
             updated_at = NOW()
         WHERE id = $2`,
        [qty, pid]
      );

      orderItems.push({
        menu_id: prod.id,
        name: prod.name,
        price: unitPrice,
        qty,
        selected_modifiers: [],
        subtotal: unitPrice * qty,
      });
    }

    const totalAmount = orderItems.reduce((sum, item) => sum + item.subtotal, 0);
    const now = new Date().toISOString();

    const insertRes = await client.query(
      `INSERT INTO orders (
        id, order_number, table_id, table_number,
        customer_name, customer_phone, delivery_address, coordinates,
        delivery_distance_km, total_amount, payment_status, order_status,
        delivery_status, payment_type, items, access_token_hash,
        stock_reserved, stock_restored, idempotency_key, idempotency_payload_hash,
        created_at, updated_at
      ) VALUES (
        $1, $2, 'delivery', 'delivery',
        $3, $4, $5, $6::jsonb,
        $7, $8, 'pending', 'received',
        'pending', $9, $10::jsonb, $11,
        true, false, $12, $13,
        $14, $14
      )
      RETURNING *`,
      [
        id,
        orderNumber,
        customerName,
        customerPhone,
        address,
        JSON.stringify(coordinates),
        deliveryDistanceKm,
        totalAmount,
        paymentType,
        JSON.stringify(orderItems),
        accessTokenHash,
        idempotencyKey || null,
        idempotencyPayloadHash || null,
        now,
      ]
    );

    return { order: mapDatabaseRowToOrder(insertRes.rows[0]), replayed: false };
  });
}

export async function getOrderById(orderId: string): Promise<Order | null> {
  const sql = getDatabaseSql();
  if (sql) {
    const rows = (await sql`
      SELECT * FROM orders
      WHERE id = ${orderId} OR order_number = ${orderId}
      LIMIT 1
    `) as unknown[];
    if (rows && rows.length > 0) {
      return mapDatabaseRowToOrder(rows[0]);
    }
    return null;
  }

  if (isProduction()) {
    throw new Error("Database tidak tersedia di lingkungan produksi.");
  }

  const diskOrders = loadOrdersFromFile();
  return diskOrders.find((o) => o.id === orderId || o.order_number === orderId) || null;
}

export async function getAllOrdersAdmin(): Promise<Order[]> {
  const sql = getDatabaseSql();
  if (sql) {
    const rows = (await sql`
      SELECT * FROM orders
      ORDER BY created_at DESC
      LIMIT 500
    `) as unknown[];
    return Array.isArray(rows) ? rows.map(mapDatabaseRowToOrder) : [];
  }

  if (isProduction()) {
    throw new Error("Database tidak tersedia di lingkungan produksi.");
  }

  const diskOrders = loadOrdersFromFile();
  diskOrders.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  return diskOrders;
}

export async function getAllKitchenOrders(): Promise<Order[]> {
  const all = await getAllOrdersAdmin();
  return all.filter((o) => o.payment_status === "settlement");
}

export async function updateOrderAccessTokenHash(
  orderId: string,
  tokenHash: string
): Promise<void> {
  const sql = getDatabaseSql();
  if (sql) {
    await sql`
      UPDATE orders
      SET access_token_hash = ${tokenHash}, updated_at = NOW()
      WHERE id = ${orderId} OR order_number = ${orderId}
    `;
    return;
  }

  if (!isProduction()) {
    const order = await getOrderById(orderId);
    if (order) {
      persistDevOrderToDisk({ ...order, access_token_hash: tokenHash, updated_at: new Date().toISOString() });
    }
  }
}

export async function updateOrderPayment(
  orderNumberOrId: string,
  paymentStatus: PaymentStatus,
  paymentType?: string,
  transactionId?: string
): Promise<Order | null> {
  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }
    const existing = await getOrderById(orderNumberOrId);
    if (!existing) return null;
    const existingPaymentType = String(existing.payment_type || paymentType || "qris").toLowerCase();
    if (
      paymentStatus === "settlement" &&
      existingPaymentType === "qris" &&
      !existing.payment_proof_url &&
      !existing.payment_proof_uploaded_at
    ) {
      throw new CheckoutConflictError(
        "Tunggu pembeli mengirim bukti transfer QRIS sebelum menandai pesanan lunas.",
        409
      );
    }
    const check = validatePaymentTransition(existing.payment_status, paymentStatus);
    if (!check.ok) throw new CheckoutConflictError(check.error, 409);

    const now = new Date().toISOString();
    const updated: Order = {
      ...existing,
      payment_status: paymentStatus,
      order_status: paymentStatus === "settlement" ? existing.order_status || "received" : existing.order_status,
      payment_type: paymentType || existing.payment_type || "qris",
      midtrans_transaction_id: transactionId || existing.midtrans_transaction_id,
      updated_at: now,
    };
    persistDevOrderToDisk(updated);
    return updated;
  }

  return withPgTransaction(async (client) => {
    const res = await client.query(
      `SELECT * FROM orders WHERE id = $1 OR order_number = $1 FOR UPDATE`,
      [orderNumberOrId]
    );
    if (res.rows.length === 0) return null;

    const existing = mapDatabaseRowToOrder(res.rows[0]);
    const existingPaymentType = String(existing.payment_type || paymentType || "qris").toLowerCase();
    if (
      paymentStatus === "settlement" &&
      existingPaymentType === "qris" &&
      !existing.payment_proof_url &&
      !existing.payment_proof_uploaded_at
    ) {
      throw new CheckoutConflictError(
        "Tunggu pembeli mengirim bukti transfer QRIS sebelum menandai pesanan lunas.",
        409
      );
    }
    const check = validatePaymentTransition(existing.payment_status, paymentStatus);
    if (!check.ok) {
      throw new CheckoutConflictError(check.error, 409);
    }

    const now = new Date().toISOString();
    const resolvedType = paymentType || existing.payment_type || "qris";
    const nextOrderStatus: OrderStatus =
      paymentStatus === "settlement" ? existing.order_status || "received" : existing.order_status;

    const updateRes = await client.query(
      `UPDATE orders
       SET payment_status = $1,
           order_status = $2,
           payment_type = $3,
           midtrans_transaction_id = $4,
           updated_at = $5
       WHERE id = $6
       RETURNING *`,
      [
        paymentStatus,
        nextOrderStatus,
        resolvedType,
        transactionId || existing.midtrans_transaction_id || null,
        now,
        existing.id,
      ]
    );
    return mapDatabaseRowToOrder(updateRes.rows[0]);
  });
}

export async function updateOrderStatusAndDelivery(
  orderId: string,
  opts: {
    delivery_status?: DeliveryStatus;
    order_status?: OrderStatus;
    courierInfo?: { courier_id?: string; courier_name?: string; courier_phone?: string };
  }
): Promise<Order | null> {
  const applyStatusUpdate = (existing: Order) => {
    let nextDelivery: DeliveryStatus = existing.delivery_status || "pending";
    let nextOrder: OrderStatus = existing.order_status || "received";

    if (opts.delivery_status) {
      const check = validateDeliveryTransition(existing, opts.delivery_status);
      if (!check.ok) throw new CheckoutConflictError(check.error, 409);
      nextDelivery = opts.delivery_status;
      nextOrder = mapDeliveryToOrderStatus(opts.delivery_status) || nextOrder;
    } else if (opts.order_status) {
      const mappedDelivery = mapOrderToDeliveryStatus(opts.order_status);
      const check = validateDeliveryTransition(existing, mappedDelivery);
      if (!check.ok) throw new CheckoutConflictError(check.error, 409);
      nextOrder = opts.order_status;
      nextDelivery = mappedDelivery;
    }

    const courierId =
      opts.courierInfo?.courier_id !== undefined ? opts.courierInfo.courier_id : existing.courier_id;
    const courierName =
      opts.courierInfo?.courier_name !== undefined ? opts.courierInfo.courier_name : existing.courier_name;
    const courierPhone =
      opts.courierInfo?.courier_phone !== undefined ? opts.courierInfo.courier_phone : existing.courier_phone;

    return { nextDelivery, nextOrder, courierId, courierName, courierPhone };
  };

  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }
    const existing = await getOrderById(orderId);
    if (!existing) return null;
    const next = applyStatusUpdate(existing);
    const updated: Order = {
      ...existing,
      delivery_status: next.nextDelivery,
      order_status: next.nextOrder,
      courier_id: next.courierId,
      courier_name: next.courierName,
      courier_phone: next.courierPhone,
      updated_at: new Date().toISOString(),
    };
    persistDevOrderToDisk(updated);
    return updated;
  }

  return withPgTransaction(async (client) => {
    const res = await client.query(
      `SELECT * FROM orders WHERE id = $1 OR order_number = $1 FOR UPDATE`,
      [orderId]
    );
    if (res.rows.length === 0) return null;

    const existing = mapDatabaseRowToOrder(res.rows[0]);
    const next = applyStatusUpdate(existing);
    const now = new Date().toISOString();

    const updateRes = await client.query(
      `UPDATE orders
       SET delivery_status = $1,
           order_status = $2,
           courier_id = $3,
           courier_name = $4,
           courier_phone = $5,
           updated_at = $6
       WHERE id = $7
       RETURNING *`,
      [
        next.nextDelivery,
        next.nextOrder,
        next.courierId || null,
        next.courierName || null,
        next.courierPhone || null,
        now,
        existing.id,
      ]
    );
    return mapDatabaseRowToOrder(updateRes.rows[0]);
  });
}

function restoreDevOrderStock(order: Order): boolean {
  if (!order.stock_reserved || order.stock_restored || !Array.isArray(order.items)) {
    return false;
  }
  const products = loadDevProductsFromFile();
  const productMap = new Map(products.map((p) => [p.id, { ...p }]));
  for (const item of order.items) {
    if (item.menu_id && Number.isInteger(item.qty) && item.qty > 0) {
      const prod = productMap.get(item.menu_id);
      if (prod) {
        prod.stock_qty = Number(prod.stock_qty ?? 0) + item.qty;
        prod.is_available = true;
        productMap.set(item.menu_id, prod);
      }
    }
  }
  saveDevProductsToFile(Array.from(productMap.values()));
  return true;
}

export async function cancelOrder(
  orderId: string,
  _reason = "Dibatalkan",
  opts?: { buyerInitiated?: boolean }
): Promise<Order | null> {
  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }
    const existing = await getOrderById(orderId);
    if (!existing) return null;
    if (opts?.buyerInitiated) {
      const blockedReason = getBuyerModificationBlockedReason(existing);
      if (blockedReason) throw new CheckoutConflictError(blockedReason, 409);
    }
    const check = validateCancellation(existing);
    if (!check.ok) {
      throw new CheckoutConflictError(check.error, 409);
    }
    const restored = restoreDevOrderStock(existing);
    const updated: Order = {
      ...existing,
      payment_status: "failed",
      delivery_status: "failed_attempt",
      order_status: "completed",
      stock_restored: existing.stock_restored || restored,
      updated_at: new Date().toISOString(),
    };
    persistDevOrderToDisk(updated);
    return updated;
  }

  return withPgTransaction(async (client) => {
    const orderRes = await client.query(
      `SELECT * FROM orders WHERE id = $1 OR order_number = $1 FOR UPDATE`,
      [orderId]
    );
    if (orderRes.rows.length === 0) return null;

    const existing = mapDatabaseRowToOrder(orderRes.rows[0]);
    if (opts?.buyerInitiated) {
      const blockedReason = getBuyerModificationBlockedReason(existing);
      if (blockedReason) throw new CheckoutConflictError(blockedReason, 409);
    }
    const check = validateCancellation(existing);
    if (!check.ok) {
      throw new CheckoutConflictError(check.error, 409);
    }

    let didRestore = false;
    // Restore stock ONLY for orders that actually reserved stock and have not yet restored it
    if (existing.stock_reserved === true && !existing.stock_restored && Array.isArray(existing.items)) {
      const qtyByProduct = new Map<string, number>();
      for (const item of existing.items) {
        if (item.menu_id && Number.isInteger(item.qty) && item.qty > 0) {
          qtyByProduct.set(item.menu_id, (qtyByProduct.get(item.menu_id) || 0) + item.qty);
        }
      }
      const sortedIds = Array.from(qtyByProduct.keys()).sort();
      for (const pid of sortedIds) {
        await client.query(
          `UPDATE products
           SET stock_qty = stock_qty + $1,
               is_available = true,
               updated_at = NOW()
           WHERE id = $2`,
          [qtyByProduct.get(pid)!, pid]
        );
      }
      didRestore = true;
    }

    const updateRes = await client.query(
      `UPDATE orders
       SET payment_status = 'failed',
           delivery_status = 'failed_attempt',
           stock_restored = $1,
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [Boolean(existing.stock_restored || didRestore), existing.id]
    );

    return mapDatabaseRowToOrder(updateRes.rows[0]);
  });
}

export async function deleteOrder(orderId: string): Promise<boolean> {
  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }
    const diskOrders = loadOrdersFromFile();
    const target = diskOrders.find((o) => o.id === orderId || o.order_number === orderId);
    if (!target) return false;
    if (target.payment_status !== "failed") {
      restoreDevOrderStock(target);
    }
    saveOrdersToFile(diskOrders.filter((o) => o.id !== target.id));
    return true;
  }

  return withPgTransaction(async (client) => {
    const orderRes = await client.query(
      `SELECT * FROM orders WHERE id = $1 OR order_number = $1 FOR UPDATE`,
      [orderId]
    );
    if (orderRes.rows.length === 0) return false;

    const existing = mapDatabaseRowToOrder(orderRes.rows[0]);

    // If order reserved stock and has not been cancelled/restored yet, restore stock once atomically
    if (
      existing.stock_reserved === true &&
      !existing.stock_restored &&
      existing.payment_status !== "failed" &&
      Array.isArray(existing.items)
    ) {
      const qtyByProduct = new Map<string, number>();
      for (const item of existing.items) {
        if (item.menu_id && Number.isInteger(item.qty) && item.qty > 0) {
          qtyByProduct.set(item.menu_id, (qtyByProduct.get(item.menu_id) || 0) + item.qty);
        }
      }
      const sortedIds = Array.from(qtyByProduct.keys()).sort();
      for (const pid of sortedIds) {
        await client.query(
          `UPDATE products
           SET stock_qty = stock_qty + $1,
               is_available = true,
               updated_at = NOW()
           WHERE id = $2`,
          [qtyByProduct.get(pid)!, pid]
        );
      }
    }

    await client.query(`DELETE FROM orders WHERE id = $1`, [existing.id]);
    return true;
  });
}

export async function restoreCancelledOrder(orderId: string): Promise<Order | null> {
  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }
    const existing = await getOrderById(orderId);
    if (!existing) return null;
    if (existing.payment_status !== "failed") {
      throw new CheckoutConflictError("Hanya pesanan yang dibatalkan yang dapat dipulihkan.", 409);
    }

    if ((!existing.stock_reserved || existing.stock_restored) && Array.isArray(existing.items)) {
      const products = loadDevProductsFromFile();
      const productMap = new Map(products.map((p) => [p.id, { ...p }]));
      for (const item of existing.items) {
        if (!item.menu_id || !Number.isInteger(item.qty) || item.qty <= 0) continue;
        const prod = productMap.get(item.menu_id);
        const currentStock = Number(prod?.stock_qty ?? 0);
        if (!prod || prod.is_available === false || currentStock < item.qty) {
          throw new CheckoutConflictError(
            `Stok '${prod?.name || item.name || item.menu_id}' tidak mencukupi untuk memulihkan pesanan.`,
            409
          );
        }
        prod.stock_qty = currentStock - item.qty;
        if (prod.stock_qty <= 0) prod.is_available = false;
        productMap.set(item.menu_id, prod);
      }
      saveDevProductsToFile(Array.from(productMap.values()));
    }

    const updated: Order = {
      ...existing,
      payment_status: "pending",
      delivery_status: "pending",
      order_status: "received",
      stock_reserved: true,
      stock_restored: false,
      updated_at: new Date().toISOString(),
    };
    persistDevOrderToDisk(updated);
    return updated;
  }

  return withPgTransaction(async (client) => {
    const orderRes = await client.query(
      `SELECT * FROM orders WHERE id = $1 OR order_number = $1 FOR UPDATE`,
      [orderId]
    );
    if (orderRes.rows.length === 0) return null;

    const existing = mapDatabaseRowToOrder(orderRes.rows[0]);
    if (existing.payment_status !== "failed") {
      throw new CheckoutConflictError("Hanya pesanan yang dibatalkan yang dapat dipulihkan.", 409);
    }

    if ((!existing.stock_reserved || existing.stock_restored) && Array.isArray(existing.items)) {
      const qtyByProduct = new Map<string, number>();
      for (const item of existing.items) {
        if (item.menu_id && Number.isInteger(item.qty) && item.qty > 0) {
          qtyByProduct.set(item.menu_id, (qtyByProduct.get(item.menu_id) || 0) + item.qty);
        }
      }
      const sortedIds = Array.from(qtyByProduct.keys()).sort();
      if (sortedIds.length > 0) {
        const prodRes = await client.query<{
          id: string;
          name: string;
          is_available: boolean;
          stock_qty: number | null;
        }>(
          `SELECT id, name, is_available, stock_qty
           FROM products
           WHERE id = ANY($1::varchar[])
           ORDER BY id
           FOR UPDATE`,
          [sortedIds]
        );
        const prodMap = new Map(prodRes.rows.map((r) => [r.id, r]));
        for (const pid of sortedIds) {
          const qty = qtyByProduct.get(pid)!;
          const prod = prodMap.get(pid);
          const currentStock = Number(prod?.stock_qty ?? 0);
          if (!prod || prod.is_available === false || currentStock < qty) {
            throw new CheckoutConflictError(
              `Stok '${prod?.name || pid}' tidak mencukupi untuk memulihkan pesanan (tersisa ${currentStock}, butuh ${qty}).`,
              409
            );
          }
          await client.query(
            `UPDATE products
             SET stock_qty = stock_qty - $1,
                 is_available = CASE WHEN stock_qty - $1 <= 0 THEN false ELSE is_available END,
                 updated_at = NOW()
             WHERE id = $2`,
            [qty, pid]
          );
        }
      }
    }

    const updateRes = await client.query(
      `UPDATE orders
       SET payment_status = 'pending',
           delivery_status = 'pending',
           order_status = 'received',
           stock_reserved = true,
           stock_restored = false,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [existing.id]
    );
    return mapDatabaseRowToOrder(updateRes.rows[0]);
  });
}

export async function updateOrderDetailsWithStockAdjustment(
  orderId: string,
  updates: {
    customer_name?: string;
    customer_phone?: string;
    delivery_address?: string;
    items?: Array<{ productId: string; qty: number }>;
  },
  opts?: { requirePending?: boolean; minItems?: number }
): Promise<Order | null> {
  const minItems = opts?.minItems ?? 1;

  const validateEditableOrder = (existing: Order) => {
    if (existing.payment_status === "failed" || existing.payment_status === "expire") {
      throw new CheckoutConflictError("Pesanan yang dibatalkan atau kedaluwarsa tidak dapat diubah.", 409);
    }
    if (existing.delivery_status === "delivered") {
      throw new CheckoutConflictError("Pesanan yang sudah terkirim tidak dapat diubah.", 409);
    }
    if (opts?.requirePending) {
      const blockedReason = getBuyerModificationBlockedReason(existing);
      if (blockedReason) throw new CheckoutConflictError(blockedReason, 409);
    }
  };

  let mergedNewQty: Map<string, number> | null = null;
  if (updates.items !== undefined) {
    mergedNewQty = new Map<string, number>();
    for (const item of updates.items) {
      if (!item.productId || !Number.isSafeInteger(item.qty) || item.qty <= 0 || item.qty > 99) {
        throw new CheckoutConflictError("Jumlah item tidak valid (1-99).", 400);
      }
      mergedNewQty.set(item.productId, (mergedNewQty.get(item.productId) || 0) + item.qty);
    }
    const totalQty = Array.from(mergedNewQty.values()).reduce((a, b) => a + b, 0);
    if (totalQty < minItems) {
      throw new CheckoutConflictError(`Minimum pembelian ${minItems} item.`, 400);
    }
    if (totalQty > 200) {
      throw new CheckoutConflictError("Maksimum pembelian 200 item per pesanan.", 400);
    }
  }

  const sql = getDatabaseSql();
  if (!sql) {
    if (isProduction()) {
      throw new Error("Database tidak tersedia di lingkungan produksi.");
    }
    const existing = await getOrderById(orderId);
    if (!existing) return null;
    validateEditableOrder(existing);

    let nextItems = existing.items;
    let nextTotal = existing.total_amount;

    if (mergedNewQty) {
      const oldQtyByProduct = new Map<string, number>();
      for (const item of existing.items || []) {
        if (item.menu_id && Number.isInteger(item.qty) && item.qty > 0) {
          oldQtyByProduct.set(item.menu_id, (oldQtyByProduct.get(item.menu_id) || 0) + item.qty);
        }
      }
      const allIds = Array.from(new Set([...oldQtyByProduct.keys(), ...mergedNewQty.keys()])).sort();
      const products = loadDevProductsFromFile();
      const productMap = new Map(products.map((p) => [p.id, { ...p }]));
      const rebuiltItems: OrderItem[] = [];

      for (const pid of allIds) {
        const oldQty = oldQtyByProduct.get(pid) || 0;
        const newQty = mergedNewQty.get(pid) || 0;
        const delta = newQty - oldQty;
        const prod = productMap.get(pid);

        if (newQty > 0 && (!prod || !Number.isFinite(prod.price) || prod.price <= 0)) {
          throw new CheckoutConflictError(`Produk '${pid}' tidak tersedia.`, 409);
        }
        if (prod) {
          const currentStock = Number(prod.stock_qty ?? 0);
          if (delta > 0 && (prod.is_available === false || currentStock < delta)) {
            throw new CheckoutConflictError(
              `Stok '${prod.name}' tidak mencukupi (tersisa ${currentStock}, tambahan diminta ${delta}).`,
              409
            );
          }
          prod.stock_qty = Math.max(0, currentStock - delta);
          if (prod.stock_qty <= 0) prod.is_available = false;
          else if (delta < 0) prod.is_available = true;
          productMap.set(pid, prod);

          if (newQty > 0) {
            rebuiltItems.push({
              menu_id: prod.id,
              name: prod.name,
              price: Number(prod.price),
              qty: newQty,
              selected_modifiers: [],
              subtotal: Number(prod.price) * newQty,
            });
          }
        }
      }
      saveDevProductsToFile(Array.from(productMap.values()));
      nextItems = rebuiltItems;
      nextTotal = rebuiltItems.reduce((sum, i) => sum + i.subtotal, 0);
    }

    const updated: Order = {
      ...existing,
      customer_name: updates.customer_name !== undefined ? updates.customer_name : existing.customer_name,
      customer_phone: updates.customer_phone !== undefined ? updates.customer_phone : existing.customer_phone,
      delivery_address: updates.delivery_address !== undefined ? updates.delivery_address : existing.delivery_address,
      items: nextItems,
      total_amount: nextTotal,
      updated_at: new Date().toISOString(),
    };
    persistDevOrderToDisk(updated);
    return updated;
  }

  return withPgTransaction(async (client) => {
    const orderRes = await client.query(
      `SELECT * FROM orders WHERE id = $1 OR order_number = $1 FOR UPDATE`,
      [orderId]
    );
    if (orderRes.rows.length === 0) return null;

    const existing = mapDatabaseRowToOrder(orderRes.rows[0]);
    validateEditableOrder(existing);

    let nextItems = existing.items;
    let nextTotal = existing.total_amount;

    if (mergedNewQty) {
      const oldQtyByProduct = new Map<string, number>();
      for (const item of existing.items || []) {
        if (item.menu_id && Number.isInteger(item.qty) && item.qty > 0) {
          oldQtyByProduct.set(item.menu_id, (oldQtyByProduct.get(item.menu_id) || 0) + item.qty);
        }
      }
      const allIds = Array.from(new Set([...oldQtyByProduct.keys(), ...mergedNewQty.keys()])).sort();

      const prodRes = await client.query<{
        id: string;
        name: string;
        price: string | number;
        is_available: boolean;
        stock_qty: number | null;
      }>(
        `SELECT id, name, price, is_available, stock_qty
         FROM products
         WHERE id = ANY($1::varchar[])
         ORDER BY id
         FOR UPDATE`,
        [allIds]
      );
      const prodMap = new Map(prodRes.rows.map((r) => [r.id, r]));
      const rebuiltItems: OrderItem[] = [];

      for (const pid of allIds) {
        const oldQty = oldQtyByProduct.get(pid) || 0;
        const newQty = mergedNewQty.get(pid) || 0;
        const delta = newQty - oldQty;
        const prod = prodMap.get(pid);

        if (newQty > 0 && !prod) {
          throw new CheckoutConflictError(`Produk '${pid}' tidak ditemukan.`, 409);
        }
        if (prod) {
          const unitPrice = Number(prod.price);
          if (newQty > 0 && (!Number.isSafeInteger(unitPrice) || unitPrice <= 0)) {
            throw new CheckoutConflictError(`Harga produk '${prod.name}' tidak valid.`, 409);
          }
          const currentStock = Number(prod.stock_qty ?? 0);
          if (delta > 0 && (prod.is_available === false || currentStock < delta)) {
            throw new CheckoutConflictError(
              `Stok '${prod.name}' tidak mencukupi (tersisa ${currentStock}, tambahan diminta ${delta}).`,
              409
            );
          }
          if (delta !== 0) {
            await client.query(
              `UPDATE products
               SET stock_qty = GREATEST(0, stock_qty - $1),
                   is_available = CASE
                     WHEN stock_qty - $1 <= 0 THEN false
                     WHEN $1 < 0 THEN true
                     ELSE is_available
                   END,
                   updated_at = NOW()
               WHERE id = $2`,
              [delta, pid]
            );
          }
          if (newQty > 0) {
            rebuiltItems.push({
              menu_id: prod.id,
              name: prod.name,
              price: unitPrice,
              qty: newQty,
              selected_modifiers: [],
              subtotal: unitPrice * newQty,
            });
          }
        }
      }
      nextItems = rebuiltItems;
      nextTotal = rebuiltItems.reduce((sum, i) => sum + i.subtotal, 0);
    }

    const now = new Date().toISOString();
    const updateRes = await client.query(
      `UPDATE orders
       SET customer_name = $1,
           customer_phone = $2,
           delivery_address = $3,
           items = $4::jsonb,
           total_amount = $5,
           updated_at = $6
       WHERE id = $7
       RETURNING *`,
      [
        updates.customer_name !== undefined ? updates.customer_name : existing.customer_name || null,
        updates.customer_phone !== undefined ? updates.customer_phone : existing.customer_phone || null,
        updates.delivery_address !== undefined ? updates.delivery_address : existing.delivery_address || null,
        JSON.stringify(nextItems),
        nextTotal,
        now,
        existing.id,
      ]
    );
    return mapDatabaseRowToOrder(updateRes.rows[0]);
  });
}

export async function updateOrderPaymentProof(
  orderIdOrNumber: string,
  proofUrl: string
): Promise<Order | null> {
  const existing = await getOrderById(orderIdOrNumber);
  if (!existing) return null;
  if (existing.payment_status !== "pending") {
    throw new CheckoutConflictError("Bukti pembayaran tidak dapat diubah karena status pembayaran sudah final.", 409);
  }

  const now = new Date().toISOString();
  const sql = getDatabaseSql();
  if (sql) {
    const rows = (await sql`
      UPDATE orders
      SET payment_proof_url = ${proofUrl},
          payment_proof_uploaded_at = ${now},
          updated_at = ${now}
      WHERE id = ${existing.id} AND payment_status = 'pending'
      RETURNING *
    `) as unknown[];
    return rows.length > 0 ? mapDatabaseRowToOrder(rows[0]) : null;
  }

  if (isProduction()) {
    throw new Error("Database tidak tersedia di lingkungan produksi.");
  }

  const updated: Order = {
    ...existing,
    payment_proof_url: proofUrl,
    payment_proof_uploaded_at: now,
    updated_at: now,
  };
  persistDevOrderToDisk(updated);
  return updated;
}

export async function markWhatsAppConfirmationSent(
  orderId: string,
  sentAt: string
): Promise<void> {
  const sql = getDatabaseSql();
  if (sql) {
    await sql`
      UPDATE orders
      SET whatsapp_confirmation_sent_at = ${sentAt}, updated_at = NOW()
      WHERE id = ${orderId} OR order_number = ${orderId}
    `;
    return;
  }

  if (!isProduction()) {
    const order = await getOrderById(orderId);
    if (order) {
      persistDevOrderToDisk({
        ...order,
        whatsapp_confirmation_sent_at: sentAt,
        updated_at: new Date().toISOString(),
      });
    }
  }
}

export function getMenuStockMap(): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  if (global.__globalMenuStock) {
    for (const [id, avail] of global.__globalMenuStock.entries()) {
      result[id] = avail;
    }
  }
  return result;
}

export function setMenuItemAvailability(menuId: string, isAvailable: boolean) {
  if (!global.__globalMenuStock) {
    global.__globalMenuStock = new Map();
  }
  global.__globalMenuStock.set(menuId, isAvailable);
}
