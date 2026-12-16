-- Website requests: submitted from the public template/contact form and shown on the private dashboard.
CREATE TABLE IF NOT EXISTS website_requests (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT 'Website',
  template TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  site_language TEXT NOT NULL DEFAULT 'en',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_requests_created ON website_requests(created_at DESC);
