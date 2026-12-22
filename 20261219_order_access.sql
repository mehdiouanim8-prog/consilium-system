-- Receipt e-mail with a re-usable download link ("access" link) for paid orders.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS access_token_hash TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS access_sent_at TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS receipt_sent_at TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_email_lower ON orders (lower(email));
