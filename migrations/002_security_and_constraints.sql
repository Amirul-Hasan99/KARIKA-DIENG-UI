-- Migration 002: Security columns, constraints, and search indices

ALTER TABLE orders ADD COLUMN IF NOT EXISTS access_token_hash VARCHAR(128);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_restored BOOLEAN NOT NULL DEFAULT false;

-- Widen rate_limits.ip for prefixed keys (e.g. "checkout:<ip>", "login:<ip>")
ALTER TABLE rate_limits ALTER COLUMN ip TYPE VARCHAR(120);

-- Indices for order lookup, admin listing, and payment status filtering
CREATE INDEX IF NOT EXISTS idx_orders_customer_phone ON orders (customer_phone);
CREATE INDEX IF NOT EXISTS idx_orders_order_number ON orders (order_number);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders (payment_status);

-- Ensure non-negative stock and price constraints (NOT VALID first to preserve any legacy rows, then validate if clean)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_total_non_negative') THEN
    ALTER TABLE orders ADD CONSTRAINT chk_orders_total_non_negative CHECK (total_amount >= 0) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_payment_status') THEN
    ALTER TABLE orders ADD CONSTRAINT chk_orders_payment_status
      CHECK (payment_status IN ('pending', 'settlement', 'expire', 'failed')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_order_status') THEN
    ALTER TABLE orders ADD CONSTRAINT chk_orders_order_status
      CHECK (order_status IN ('received', 'cooking', 'ready', 'completed')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_orders_delivery_status') THEN
    ALTER TABLE orders ADD CONSTRAINT chk_orders_delivery_status
      CHECK (delivery_status IS NULL OR delivery_status IN ('pending', 'assigned', 'picked_up', 'delivered', 'failed_attempt')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_price_non_negative') THEN
    ALTER TABLE products ADD CONSTRAINT chk_products_price_non_negative CHECK (price >= 0) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_stock_non_negative') THEN
    ALTER TABLE products ADD CONSTRAINT chk_products_stock_non_negative CHECK (stock_qty >= 0) NOT VALID;
  END IF;
END $$;
