export const CHECKOUT_IDEM_STORAGE_KEY = "karika_checkout_idem_state";

export type IdempotencyAttemptStatus = "draft" | "uncertain";

export interface StoredIdempotencyState {
  key: string;
  payloadHash: string;
  status: IdempotencyAttemptStatus;
}

export interface CheckoutPayloadInput {
  customerName: string;
  customerPhone: string;
  address: string;
  coordinates: { lat: number; lng: number };
  paymentType: "qris" | "cod";
  items: Array<{ productId: string; qty: number }>;
}

/**
 * Compact, synchronous pure-JS SHA-256 returning lowercase hex.
 * Used in browser & Node so full-payload fingerprints never store PII in sessionStorage.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, "0"))
    .join("");
}

export function buildCanonicalCheckoutPayloadString(params: CheckoutPayloadInput): string {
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
    if (Number.isFinite(item.qty) && item.qty > 0) {
      merged.set(pid, (merged.get(pid) || 0) + item.qty);
    }
  }
  const sortedItems = Array.from(merged.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([productId, qty]) => ({ productId, qty }));

  return JSON.stringify({
    customerName: normName,
    customerPhone: normPhone,
    address: normAddress,
    lat: Number((Number.isFinite(params.coordinates.lat) ? params.coordinates.lat : 0).toFixed(6)),
    lng: Number((Number.isFinite(params.coordinates.lng) ? params.coordinates.lng : 0).toFixed(6)),
    paymentType: params.paymentType,
    items: sortedItems,
  });
}

export function computeClientPayloadHash(params: CheckoutPayloadInput): string {
  return sha256Hex(buildCanonicalCheckoutPayloadString(params));
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 14)}`;
}

export function readStoredIdempotencyState(
  storage: Pick<Storage, "getItem"> | null | undefined
): StoredIdempotencyState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CHECKOUT_IDEM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredIdempotencyState>;
    if (
      typeof parsed.key === "string" &&
      /^[a-zA-Z0-9_-]{16,128}$/.test(parsed.key) &&
      typeof parsed.payloadHash === "string" &&
      /^[a-f0-9]{64}$/.test(parsed.payloadHash) &&
      (parsed.status === "draft" || parsed.status === "uncertain")
    ) {
      return parsed as StoredIdempotencyState;
    }
  } catch {
    // Ignore corrupted storage
  }
  return null;
}

function writeStoredIdempotencyState(
  storage: Pick<Storage, "setItem"> | null | undefined,
  state: StoredIdempotencyState
): void {
  if (!storage) return;
  try {
    storage.setItem(CHECKOUT_IDEM_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export type ResolveIdempotencyResult =
  | { action: "ready"; state: StoredIdempotencyState }
  | { action: "uncertain_payload_mismatch"; existingState: StoredIdempotencyState };

/**
 * Resolves the idempotency key for the current checkout payload:
 * - If an "uncertain" attempt exists with the SAME payloadHash, reuses that key for safe retry.
 * - If an "uncertain" attempt exists with a DIFFERENT payloadHash, refuses to silently reuse or
 *   discard the key so the UI can ask the user to retry original data or explicitly start fresh.
 * - If only a "draft" exists with a different payloadHash, replaces it with a fresh draft key.
 */
export function resolveIdempotencyStateForPayload(
  storage: Pick<Storage, "getItem" | "setItem"> | null | undefined,
  payloadHash: string
): ResolveIdempotencyResult {
  const existing = readStoredIdempotencyState(storage);
  if (existing) {
    if (existing.payloadHash === payloadHash) {
      return { action: "ready", state: existing };
    }
    if (existing.status === "uncertain") {
      return { action: "uncertain_payload_mismatch", existingState: existing };
    }
  }

  const fresh: StoredIdempotencyState = {
    key: generateIdempotencyKey(),
    payloadHash,
    status: "draft",
  };
  writeStoredIdempotencyState(storage, fresh);
  return { action: "ready", state: fresh };
}

/**
 * Marks the current idempotency key as "uncertain" right before sending the checkout request,
 * so network drops, timeouts, or page reloads mid-request preserve it.
 */
export function markIdempotencyAttemptUncertain(
  storage: Pick<Storage, "setItem"> | null | undefined,
  key: string,
  payloadHash: string
): StoredIdempotencyState {
  const next: StoredIdempotencyState = { key, payloadHash, status: "uncertain" };
  writeStoredIdempotencyState(storage, next);
  return next;
}

/**
 * Clears the idempotency key ONLY on a definite outcome (checkout succeeded or definite 4xx rejection
 * where no order was created), or when closing a "draft" modal that has no uncertain attempt.
 */
export function clearIdempotencyStateOnDefiniteOutcome(
  storage: Pick<Storage, "removeItem"> | null | undefined
): void {
  if (!storage) return;
  try {
    storage.removeItem(CHECKOUT_IDEM_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * When closing the checkout modal, preserve "uncertain" keys so a subsequent reopen or retry
 * does not create a duplicate order; only clear unused "draft" keys.
 */
export function handleCheckoutModalClose(
  storage: Pick<Storage, "getItem" | "removeItem"> | null | undefined
): void {
  const existing = readStoredIdempotencyState(storage);
  if (existing?.status === "uncertain") {
    return;
  }
  clearIdempotencyStateOnDefiniteOutcome(storage);
}

export interface MinimalActiveOrderStorage {
  orderId: string;
  orderNumber: string;
  deliveryDistanceKm?: number;
  totalAmount?: number;
  paymentType?: string;
  paymentStatus?: string;
  orderStatus?: string;
  deliveryStatus?: string;
  statusNotice?: "restored";
  dismissedForStatus?: string;
  updatedAt?: string;
}

export interface CheckoutSuccessDisplayState extends MinimalActiveOrderStorage {
  customerName: string;
  customerPhone: string;
}

/**
 * Builds the non-PII tracking payload safe for localStorage ("karika_active_order").
 * Never includes customerName, customerPhone, address, or coordinates.
 */
export function buildActiveOrderStoragePayload(
  input: MinimalActiveOrderStorage
): MinimalActiveOrderStorage {
  return {
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    deliveryDistanceKm: input.deliveryDistanceKm,
    totalAmount: input.totalAmount,
    paymentType: input.paymentType,
    paymentStatus: input.paymentStatus,
    orderStatus: input.orderStatus,
    deliveryStatus: input.deliveryStatus,
    statusNotice: input.statusNotice,
    dismissedForStatus: input.dismissedForStatus,
    updatedAt: input.updatedAt,
  };
}

/**
 * Builds the in-memory-only success modal state so customerName and customerPhone
 * render on the confirmation screen without ever being written to browser storage.
 */
export function buildCheckoutSuccessDisplay(
  storagePayload: MinimalActiveOrderStorage,
  customerName: string,
  customerPhone: string
): CheckoutSuccessDisplayState {
  return {
    ...buildActiveOrderStoragePayload(storagePayload),
    customerName: customerName.trim(),
    customerPhone: customerPhone.trim(),
  };
}
