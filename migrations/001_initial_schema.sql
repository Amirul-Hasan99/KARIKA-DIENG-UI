-- Migration 001: Initial schema for D'Oleh-Oleh Dieng
-- Safe to run on fresh or existing databases (uses IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(120) PRIMARY KEY,
  order_number VARCHAR(120) NOT NULL UNIQUE,
  customer_id VARCHAR(100),
  table_id VARCHAR(50) DEFAULT 'delivery',
  table_number VARCHAR(50) DEFAULT 'delivery',
  customer_name VARCHAR(200),
  customer_phone VARCHAR(60),
  delivery_address TEXT,
  coordinates JSONB,
  delivery_distance_km NUMERIC,
  total_amount NUMERIC NOT NULL DEFAULT 0,
  payment_status VARCHAR(50) NOT NULL DEFAULT 'pending',
  order_status VARCHAR(50) NOT NULL DEFAULT 'received',
  delivery_status VARCHAR(50) DEFAULT 'pending',
  payment_type VARCHAR(50) DEFAULT 'qris',
  midtrans_transaction_id VARCHAR(150),
  snap_token TEXT,
  snap_redirect_url TEXT,
  whatsapp_confirmation_sent_at TIMESTAMPTZ,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  payment_proof_url TEXT,
  payment_proof_uploaded_at TIMESTAMPTZ,
  courier_id VARCHAR(100),
  courier_name VARCHAR(100),
  courier_phone VARCHAR(60),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(120) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  "group" VARCHAR(100) NOT NULL,
  pack VARCHAR(100) NOT NULL,
  price NUMERIC NOT NULL,
  description TEXT,
  image TEXT,
  source TEXT,
  note TEXT,
  is_available BOOLEAN DEFAULT true,
  stock_qty INTEGER DEFAULT 50,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS store_settings (
  id VARCHAR(50) PRIMARY KEY DEFAULT 'default',
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  ip VARCHAR(120) PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  reset_at BIGINT NOT NULL
);
