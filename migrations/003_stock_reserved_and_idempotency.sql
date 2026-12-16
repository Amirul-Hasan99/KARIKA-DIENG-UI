-- Migration 003: Explicit stock_reserved flag and checkout idempotency_key
-- Legacy orders created before stock reservation default to stock_reserved = false,
-- preventing accidental stock inflation when legacy orders are cancelled or deleted.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_reserved BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_payload_hash VARCHAR(128);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key
  ON orders (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
