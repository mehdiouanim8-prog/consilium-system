-- Provider-neutral commerce foundation. Existing orders and legacy Stripe/PayPal event
-- tables are intentionally preserved; this migration only adds compatible columns/tables.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_provider TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paypal_order_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paypal_capture_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS price_version TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS claim_token_hash TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS claim_consumed_at TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS terms_accepted_at TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS terms_version TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_paypal_order_unique
  ON orders(paypal_order_id) WHERE paypal_order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_paypal_capture_unique
  ON orders(paypal_capture_id) WHERE paypal_capture_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_provider_status
  ON orders(payment_provider, status, created_at DESC);

CREATE TABLE IF NOT EXISTS commerce_products (
  sku TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency CHAR(3) NOT NULL,
  deliverable_id TEXT NOT NULL,
  version TEXT NOT NULL,
  tax_category TEXT NOT NULL DEFAULT 'digital_goods',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_attempts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_order_id TEXT,
  provider_payment_id TEXT,
  payment_method TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency CHAR(3) NOT NULL,
  status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_order
  ON payment_attempts(order_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_attempts_provider_payment
  ON payment_attempts(provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_payment_events_received
  ON payment_events(received_at DESC);
