
CREATE TABLE IF NOT EXISTS payment_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}'
);

-- Webhook events are deduplicated by their primary key (id).
-- order_id is not used by the application.
CREATE INDEX IF NOT EXISTS idx_payment_events_received
  ON payment_events(received_at DESC);
