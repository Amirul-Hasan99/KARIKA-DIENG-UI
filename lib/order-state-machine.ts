import { Order, OrderStatus, PaymentStatus } from "@/types";

export type DeliveryStatus = NonNullable<Order["delivery_status"]>;

const VALID_PAYMENT_STATUSES: PaymentStatus[] = ["pending", "settlement", "expire", "failed"];
const VALID_ORDER_STATUSES: OrderStatus[] = ["received", "cooking", "ready", "completed"];
const VALID_DELIVERY_STATUSES: DeliveryStatus[] = [
  "pending",
  "assigned",
  "picked_up",
  "delivered",
  "failed_attempt",
];

export function isValidPaymentStatus(val: unknown): val is PaymentStatus {
  return typeof val === "string" && VALID_PAYMENT_STATUSES.includes(val as PaymentStatus);
}

export function isValidOrderStatus(val: unknown): val is OrderStatus {
  return typeof val === "string" && VALID_ORDER_STATUSES.includes(val as OrderStatus);
}

export function isValidDeliveryStatus(val: unknown): val is DeliveryStatus {
  return typeof val === "string" && VALID_DELIVERY_STATUSES.includes(val as DeliveryStatus);
}

const DELIVERY_TO_ORDER_STATUS: Partial<Record<DeliveryStatus, OrderStatus>> = {
  pending: "received",
  assigned: "cooking",
  picked_up: "ready",
  delivered: "completed",
};

const ORDER_TO_DELIVERY_STATUS: Record<OrderStatus, DeliveryStatus> = {
  received: "pending",
  cooking: "assigned",
  ready: "picked_up",
  completed: "delivered",
};

export function mapDeliveryToOrderStatus(deliveryStatus: DeliveryStatus): OrderStatus | undefined {
  return DELIVERY_TO_ORDER_STATUS[deliveryStatus];
}

export function mapOrderToDeliveryStatus(orderStatus: OrderStatus): DeliveryStatus {
  return ORDER_TO_DELIVERY_STATUS[orderStatus];
}

export function validatePaymentTransition(
  current: PaymentStatus,
  next: PaymentStatus
): { ok: true } | { ok: false; error: string } {
  if (current === next) {
    return { ok: true };
  }
  if (current === "failed" || current === "expire") {
    return {
      ok: false,
      error: `Status pembayaran '${current}' bersifat final dan tidak dapat diubah ke '${next}'.`,
    };
  }
  if (current === "settlement" && next === "pending") {
    return {
      ok: false,
      error: "Pembayaran yang sudah lunas tidak dapat dikembalikan ke status pending.",
    };
  }
  return { ok: true };
}

export function validateCancellation(
  order: Pick<Order, "payment_status" | "delivery_status">
): { ok: true } | { ok: false; error: string } {
  if (order.payment_status === "failed") {
    return { ok: false, error: "Pesanan sudah dibatalkan sebelumnya." };
  }
  if (order.delivery_status === "delivered") {
    return { ok: false, error: "Pesanan yang sudah terkirim tidak dapat dibatalkan." };
  }
  return { ok: true };
}

export function validateDeliveryTransition(
  order: Pick<Order, "payment_status" | "delivery_status">,
  nextDeliveryStatus: DeliveryStatus
): { ok: true } | { ok: false; error: string } {
  if (order.payment_status === "failed" || order.payment_status === "expire") {
    return {
      ok: false,
      error: `Pesanan dengan status pembayaran '${order.payment_status}' tidak dapat diubah status pengirimannya.`,
    };
  }

  const current = order.delivery_status || "pending";
  if (current === nextDeliveryStatus) {
    return { ok: true };
  }

  // Allow operational flow: pending <-> assigned <-> picked_up <-> delivered (including revert delivered -> picked_up)
  const allowedTransitions: Record<DeliveryStatus, DeliveryStatus[]> = {
    pending: ["assigned", "picked_up", "delivered", "failed_attempt"],
    assigned: ["pending", "picked_up", "delivered", "failed_attempt"],
    picked_up: ["assigned", "delivered", "failed_attempt"],
    delivered: ["picked_up"], // Revert only one step back if marked delivered by mistake
    failed_attempt: ["pending", "assigned", "picked_up"],
  };

  if (!allowedTransitions[current]?.includes(nextDeliveryStatus)) {
    return {
      ok: false,
      error: `Transisi status pengiriman dari '${current}' ke '${nextDeliveryStatus}' tidak diizinkan.`,
    };
  }

  return { ok: true };
}
