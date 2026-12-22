-- The commerce code needs a product table and extra order columns that no earlier migration created.
-- Idempotent: safe to run on a new database and on the production database.
CREATE TABLE IF NOT EXISTS commerce_products (
  sku TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  deliverable_id TEXT NOT NULL,
  version TEXT NOT NULL,
  tax_category TEXT NOT NULL DEFAULT 'digital_goods',
  updated_at TEXT NOT NULL
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_provider TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS claim_token_hash TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_session_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_order_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_capture_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS deliverable_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS product_title TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_provider_order ON orders(provider_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_provider_session ON orders(provider_session_id);
CREATE INDEX IF NOT EXISTS idx_orders_provider_capture ON orders(provider_capture_id);
