-- Add PayPal as a second checkout provider while retaining the existing Stripe flow.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_provider TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paypal_order_id TEXT UNIQUE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paypal_capture_id TEXT UNIQUE;
CREATE INDEX IF NOT EXISTS idx_orders_provider ON orders(payment_provider, status);

CREATE TABLE IF NOT EXISTS paypal_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
