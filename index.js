import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app, { retryFailedNotifications, emailProvider } from './app.js';
import { createPool, wrapPool, runMigrations } from './db.js';

import fsSync from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const PUBLIC_DIR = path.dirname(fileURLToPath(import.meta.url));
// Only the files listed in public-files.json (plus the few asset folders below) are ever served.
// Server code, SQL, deliverables and everything else stay private.
const PUBLIC_FILES = new Set(JSON.parse(fsSync.readFileSync(path.join(PUBLIC_DIR, 'public-files.json'), 'utf8')));
const DIR_RULES = [
  /^previews\/[a-z0-9-]{2,30}-(d|m|t)\.webp$/,
  /^media\/[a-z0-9][a-z0-9._-]{0,60}\.(svg|jpg|jpeg|png|webp|mp4|webm)$/,
  /^fonts\/[a-z0-9][a-z0-9.-]{0,80}\.woff2$/
];
const TEMPLATES = JSON.parse(fsSync.readFileSync(path.join(PUBLIC_DIR, 'templates-data.json'), 'utf8'));
const TEMPLATE_META = Object.fromEntries(Object.entries(TEMPLATES).map(([id, t]) => [id, { title: t.title }]));
const COMMERCE_CATALOG = JSON.parse(fsSync.readFileSync(path.join(PUBLIC_DIR, 'payments', 'catalog.json'), 'utf8'));
const PRODUCT_CATALOG = Array.isArray(COMMERCE_CATALOG.products) ? COMMERCE_CATALOG.products : [];
let DELIVERY_MANIFEST = {};
try { DELIVERY_MANIFEST = JSON.parse(fsSync.readFileSync(path.join(PUBLIC_DIR, 'deliverables', 'manifest.json'), 'utf8')); } catch (_e) { /* no deliverables yet */ }
// ---- Delivery of purchased websites -----------------------------------------------------------
// A purchase delivers deliverables/<id>.zip when that file exists (checksum-verified against the manifest).
// If the website sits in deliverables/<id>/ as a plain folder instead (for example after being extracted on
// GitHub), the server builds the zip itself, deterministically, from that folder.
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buffer) { let c = 0xffffffff; for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const MAX_ZIP_FILES = 2000;
const MAX_ZIP_BYTES = 60 * 1024 * 1024;
async function zipDirectory(dir, rootName) {
  const files = [];
  const walk = async (current, rel) => {
    const items = (await fs.readdir(current, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const item of items) {
      if (item.isSymbolicLink() || item.name.startsWith('.')) continue;
      const full = path.join(current, item.name);
      const relative = rel ? `${rel}/${item.name}` : item.name;
      if (item.isDirectory()) await walk(full, relative);
      else if (item.isFile()) files.push({ full, name: `${rootName}/${relative}` });
      if (files.length > MAX_ZIP_FILES) throw new Error('too many files');
    }
  };
  await walk(dir, '');
  if (!files.length) return null;
  const dosTime = 0, dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed timestamp: identical bytes every time
  const locals = [], centrals = [];
  let offset = 0, total = 0;
  for (const file of files) {
    const data = await fs.readFile(file.full);
    total += data.length;
    if (total > MAX_ZIP_BYTES) throw new Error('too large');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = packed.length < data.length;
    const body = useDeflate ? packed : data;
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body); centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}
const FOLDER_ZIPS = new Map();
async function readDeliverable(id) {
  if (!/^[a-z0-9-]{2,30}$/.test(String(id)) || !Object.prototype.hasOwnProperty.call(DELIVERY_MANIFEST, id)) return null;
  try {
    const zipCandidate = path.join(PUBLIC_DIR, 'deliverables', `${id}.zip`);
    const zipPath = fsSync.existsSync(zipCandidate) ? zipCandidate : null;
    if (zipPath && DELIVERY_MANIFEST[id]) {
      const file = await fs.readFile(zipPath);
      // Refuse to deliver a file that no longer matches what was built and recorded.
      if (crypto.createHash('sha256').update(file).digest('hex') !== DELIVERY_MANIFEST[id].sha256) { console.error('Deliverable checksum mismatch:', id); return null; }
      return file;
    }
    const dir = path.join(PUBLIC_DIR, 'deliverables', id);
    if (fsSync.existsSync(dir) && fsSync.statSync(dir).isDirectory()) {
      if (!FOLDER_ZIPS.has(id)) FOLDER_ZIPS.set(id, await zipDirectory(dir, id));
      return FOLDER_ZIPS.get(id);
    }
  } catch (error) { console.error('Deliverable error:', id, error && error.message); }
  return null;
}
const MAX_BODY_BYTES = 64 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

// Replaces the Cloudflare static-assets binding: serves files from ./public only.
const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch (_error) { return new Response('Not found', { status: 404 }); }
    if (pathname.includes('\0')) return new Response('Not found', { status: 404 });
    if (pathname.endsWith('/')) pathname += 'index.html';

    const name = pathname.replace(/^\/+/, '');
    const allowed = PUBLIC_FILES.has(name) || DIR_RULES.some((rule) => rule.test(name));
    if (!allowed) {
      if (PUBLIC_FILES.has(name + '.html') && /^[a-z0-9-]+$/i.test(name)) {
        return new Response(null, { status: 308, headers: { Location: pathname + '.html' + url.search } });
      }
      return new Response('Not found', { status: 404 });
    }
    const resolved = path.join(PUBLIC_DIR, name);

    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile()) return new Response('Not found', { status: 404 });
      const ext = path.extname(resolved).toLowerCase();
      const type = CONTENT_TYPES[ext] || 'application/octet-stream';
      const longCache = /^(previews|media|fonts)\//.test(name);
      const base = { 'Content-Type': type, 'Cache-Control': longCache ? 'public, max-age=86400' : 'no-cache', 'Accept-Ranges': 'bytes' };
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
      if (range && (ext === '.mp4' || ext === '.webm')) {
        let start = range[1] === '' ? Math.max(0, stat.size - Number(range[2])) : Number(range[1]);
        let end = range[1] === '' || range[2] === '' ? stat.size - 1 : Math.min(Number(range[2]), stat.size - 1);
        if (!(start <= end) || start >= stat.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
        const handle = await fs.open(resolved, 'r');
        try {
          const chunk = Buffer.alloc(end - start + 1);
          await handle.read(chunk, 0, chunk.length, start);
          return new Response(request.method === 'HEAD' ? null : chunk, { status: 206, headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(chunk.length) } });
        } finally { await handle.close(); }
      }
      const body = request.method === 'HEAD' ? null : await fs.readFile(resolved);
      return new Response(body, { status: 200, headers: { ...base, 'Content-Length': String(stat.size) } });
    } catch (_error) {
      return new Response('Not found', { status: 404 });
    }
  }
};

function buildEnv(db) {
  return {
    DB: db,
    ASSETS,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
    APP_ORIGIN: process.env.APP_ORIGIN,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    CC_SECRET: process.env.CC_SECRET,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    STRIPE_MERCHANT_ELIGIBLE: String(process.env.STRIPE_MERCHANT_ELIGIBLE || '').toLowerCase(),
    PAYPAL_ENABLE_APPLE_PAY: String(process.env.PAYPAL_ENABLE_APPLE_PAY || '').toLowerCase(),
    PAYPAL_ENABLE_GOOGLE_PAY: String(process.env.PAYPAL_ENABLE_GOOGLE_PAY || '').toLowerCase(),
    PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
    PAYPAL_ENV: String(process.env.PAYPAL_ENV || 'sandbox').toLowerCase(),
    PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
    PAYPAL_MERCHANT_COUNTRY: String(process.env.PAYPAL_MERCHANT_COUNTRY || '').toUpperCase(),
    TEMPLATE_META,
    PRODUCT_CATALOG,
    readDeliverable,
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    BREVO_FROM_EMAIL: process.env.BREVO_FROM_EMAIL,
    BREVO_FROM_NAME: process.env.BREVO_FROM_NAME,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET,
    META_GRAPH_VERSION: process.env.META_GRAPH_VERSION || 'v27.0',
    LINKEDIN_VERSION: process.env.LINKEDIN_VERSION || '202611'
  };
}


async function syncCommerceCatalog(env) {
  if (!PRODUCT_CATALOG.length) throw new Error('The private payments/catalog.json contains no products.');
  for (const product of PRODUCT_CATALOG) {
    const valid = product && /^[a-z0-9-]{2,30}$/.test(product.sku)
      && TEMPLATES[product.sku] && DELIVERY_MANIFEST[product.deliverable_id]
      && Number.isSafeInteger(product.price_minor) && product.price_minor > 0
      && /^[A-Z]{3}$/.test(product.currency) && product.version;
    if (!valid) throw new Error(`Invalid or unfulfillable commerce catalogue record: ${product && product.sku}`);
    await env.DB.prepare(
      `INSERT INTO commerce_products (sku, title, active, price_minor, currency, deliverable_id, version, tax_category, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (sku) DO UPDATE SET title = EXCLUDED.title, active = EXCLUDED.active,
         price_minor = EXCLUDED.price_minor, currency = EXCLUDED.currency,
         deliverable_id = EXCLUDED.deliverable_id, version = EXCLUDED.version,
         tax_category = EXCLUDED.tax_category, updated_at = EXCLUDED.updated_at`
    ).bind(product.sku, String(product.title).slice(0, 160), product.active === true, product.price_minor,
      product.currency, product.deliverable_id, String(product.version).slice(0, 40),
      String(product.tax_category || 'digital_goods').slice(0, 40), new Date().toISOString()).run();
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function toRequest(req) {
  // Behind Railway's TLS-terminating proxy the browser origin is https even though Node sees http.
  let proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() || 'http';
  let host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  // When APP_ORIGIN is set it is the only origin this server will believe, whatever the headers say.
  if (process.env.APP_ORIGIN) {
    try { const canonical = new URL(process.env.APP_ORIGIN); proto = canonical.protocol.replace(':', ''); host = canonical.host; } catch (_e) { /* ignore a malformed value */ }
  }
  const url = `${proto}://${host}${req.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
    else if (value !== undefined) headers.set(key, value);
  }
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await readBody(req);
  return new Request(url, init);
}

async function sendResponse(res, response) {
  const headers = {};
  for (const [key, value] of response.headers) {
    if (key.toLowerCase() === 'set-cookie') continue;
    headers[key] = value;
  }
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body) { res.end(); return; }
  res.end(Buffer.from(await response.arrayBuffer()));
}

function securityHeaders(response) {
  // Railway terminates TLS; tell browsers to keep using HTTPS for this origin.
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  if (!response.headers.has('Permissions-Policy')) response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com" "https://www.paypal.com" "https://pay.google.com")');
  return response;
}

async function main() {
  const pool = createPool();
  pool.query('SELECT 1').catch(() => {});
  await runMigrations(pool);
  const env = buildEnv(wrapPool(pool));
  await syncCommerceCatalog(env);

  if (!(env.STRIPE_MERCHANT_ELIGIBLE === 'true' && env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_WEBHOOK_SECRET)) console.warn('NOTICE: Stripe is disabled until an eligible merchant confirms approval and all three Stripe keys are configured.');
  if (!(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID && ['sandbox', 'live'].includes(env.PAYPAL_ENV))) console.warn('NOTICE: PayPal checkout is disabled until its client credentials, environment and webhook ID are configured.');
  if (!process.env.APP_ORIGIN) console.warn('NOTICE: APP_ORIGIN is not set. Set it to your https site address (for example https://consilium.up.railway.app).');
  if (!env.ADMIN_PASSWORD) console.warn('WARNING: ADMIN_PASSWORD is not set; administrator sign-in is disabled.');
  const provider = emailProvider(env);
  if (!provider) console.warn('WARNING: no email provider configured (set BREVO_API_KEY and BREVO_FROM_EMAIL); emails will be recorded as FAILED.');
  console.log(`Applicant confirmation emails: ${provider ? `ENABLED (${provider === 'brevo' ? 'Brevo' : 'Resend'})` : 'DISABLED (set BREVO_API_KEY and BREVO_FROM_EMAIL)'}`);
  if (provider === 'resend' && !env.RESEND_WEBHOOK_SECRET) console.warn('WARNING: RESEND_WEBHOOK_SECRET is not set; delivery webhooks will be rejected.');

  const server = http.createServer(async (req, res) => {
    try {
      // Never serve the site over plain HTTP in production.
      const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      if (forwardedProto === 'http' && !/^(localhost|127\.0\.0\.1)(:|$)/.test(String(req.headers.host || ''))) {
        res.writeHead(308, { Location: `https://${req.headers.host}${req.url}` });
        res.end();
        return;
      }
      const request = await toRequest(req);
      const response = await app.fetch(request, env, { waitUntil() {} });
      await sendResponse(res, securityHeaders(response));
    } catch (error) {
      const status = error && error.status === 413 ? 413 : 500;
      if (status === 500) console.error('Unhandled server error:', error && error.name);
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      res.end(JSON.stringify({
        ok: false,
        code: status === 413 ? 'REQUEST_TOO_LARGE' : 'INTERNAL_ERROR',
        message: status === 413 ? 'The submitted data is too large.' : 'The service could not complete this request. Please try again.'
      }));
    }
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => console.log(`Consilium System listening on port ${port}`));

  // Housekeeping: expired sessions and old rate-limit windows.
  const cleanup = async () => {
    try {
      await env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(new Date().toISOString()).run();
      await env.DB.prepare('DELETE FROM api_rate_limits WHERE window_start < ?').bind(Math.floor(Date.now() / 1000) - 86400).run();
    } catch (error) {
      console.error('Cleanup failed:', error && error.code ? error.code : error && error.name);
    }
  };
  const timer = setInterval(cleanup, 60 * 60 * 1000);
  timer.unref();

  // Automatic retry of failed emails (every 2 minutes, up to 5 attempts per notification).
  let retrying = false;
  const retryEmails = async () => {
    if (retrying) return;
    retrying = true;
    try {
      const count = await retryFailedNotifications(env);
      if (count) console.log(`Email retry job: retried ${count} notification(s).`);
    } catch (error) {
      console.error('Email retry job failed:', error && error.code ? error.code : error && error.name);
    } finally {
      retrying = false;
    }
  };
  const retryTimer = setInterval(retryEmails, 2 * 60 * 1000);
  retryTimer.unref();

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down.`);
    clearInterval(timer);
    clearInterval(retryTimer);
    server.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('Failed to start:', error.message);
  process.exit(1);
});
