-- Provider-neutral commerce catalogue, payment references and idempotent webhook ledger.
CREATE TABLE IF NOT EXISTS commerce_products (
  sku TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  deliverable_id TEXT NOT NULL,
  version TEXT NOT NULL,
  tax_category TEXT NOT NULL DEFAULT 'digital_goods',
  updated_at TEXT NOT NULL
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_provider TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_order_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_session_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_capture_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS claim_token_hash TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS deliverable_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS product_title TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_metadata_json TEXT NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_provider_order ON orders(payment_provider, provider_order_id) WHERE provider_order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_provider_session ON orders(payment_provider, provider_session_id) WHERE provider_session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id TEXT,
  received_at TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_payment_events_order ON payment_events(order_id, received_at DESC);
