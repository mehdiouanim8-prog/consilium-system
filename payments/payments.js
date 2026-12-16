// Template purchases. Card details are entered in Stripe-hosted fields and never reach this server (PCI SAQ-A).
// The amount is fixed here on the server; the browser is never trusted for price, status or delivery.
export const AMOUNT_CENTS = 49900;
export const CURRENCY = 'usd';
const DOWNLOAD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DOWNLOADS = 5;
const SIGNATURE_TOLERANCE_SECONDS = 300;
const enc = (value) => new TextEncoder().encode(value);
const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

export async function verifyStripeSignature(rawBody, header, secret, now = Date.now()) {
  if (!header || !secret) return false;
  let timestamp = null;
  const candidates = [];
  for (const part of String(header).split(',')) {
    const [key, value] = part.trim().split('=');
    if (key === 't') timestamp = value;
    if (key === 'v1' && value) candidates.push(value);
  }
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || !candidates.length) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, enc(`${timestamp}.${rawBody}`)));
  return candidates.some((candidate) => candidate.length === expected.length && timingEqual(candidate, expected));
}

function timingEqual(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return diff === 0;
}

function formEncode(params) {
  const out = [];
  const walk = (value, prefix) => {
    if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, prefix ? `${prefix}[${k}]` : k);
    else if (value !== undefined && value !== null) out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  };
  walk(params, '');
  return out.join('&');
}

async function stripeApi(env, h, method, apiPath, params, idempotencyKey) {
  if (!env.STRIPE_SECRET_KEY) throw new h.HttpError(503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not available yet. Please contact Consilium.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://api.stripe.com${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        ...(method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
      },
      body: method === 'GET' ? undefined : formEncode(params),
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      console.error('Stripe request failed:', apiPath.split('/').slice(0, 3).join('/'), response.status, data && data.error && data.error.type);
      throw new h.HttpError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider could not process this request. Please try again.');
    }
    return data;
  } catch (error) {
    if (error && error.status) throw error;
    throw new h.HttpError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider could not be reached. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}

function randomHex(bytes) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

const REF_RE = /^ORD-\d{4}-[A-F0-9]{12}$/;
const PI_RE = /^pi_[A-Za-z0-9]{8,80}$/;
const SECRET_RE = /^pi_[A-Za-z0-9]{8,80}_secret_[A-Za-z0-9]{8,120}$/;

export async function handlePaymentRoutes(request, env, url, path, method, h) {
  if (path === '/api/checkout/config' && method === 'GET') {
    await h.enforceRateLimit(request, env, 'checkout-config', 60, 60);
    const configured = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_WEBHOOK_SECRET);
    return h.jsonResponse(request, env, {
      ok: true, configured, stripeConfigured: configured, paypalConfigured: Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET), amount: AMOUNT_CENTS, currency: CURRENCY,
      publishableKey: configured ? env.STRIPE_PUBLISHABLE_KEY : null, paypalClientId: env.PAYPAL_CLIENT_ID || null
    });
  }

  if (path === '/api/checkout/intent' && method === 'POST') {
    h.assertAllowedOrigin(request, env, true);
    await h.enforceRateLimit(request, env, 'checkout-intent', 12, 60 * 60);
    return createIntent(request, env, h);
  }

  if (path === '/api/paypal/create-order' && method === 'POST') {
    h.assertAllowedOrigin(request, env, true);
    await h.enforceRateLimit(request, env, 'paypal-create-order', 12, 60 * 60);
    return createPaypalOrder(request, env, h);
  }

  if (path === '/api/paypal/capture-order' && method === 'POST') {
    h.assertAllowedOrigin(request, env, true);
    await h.enforceRateLimit(request, env, 'paypal-capture-order', 20, 60 * 60);
    return capturePaypalOrder(request, env, h);
  }

  if (path === '/api/webhooks/paypal' && method === 'POST') return paypalWebhook(request, env, h);

  if (path === '/api/orders/claim' && method === 'POST') {
    h.assertAllowedOrigin(request, env, true);
    await h.enforceRateLimit(request, env, 'order-claim', 30, 60 * 60);
    return claimOrder(request, env, h);
  }

  if (path === '/api/orders/download' && method === 'GET') {
    await h.enforceRateLimit(request, env, 'order-download', 20, 60 * 60);
    return downloadOrder(request, env, url, h);
  }

  if (path === '/api/webhooks/stripe' && method === 'POST') return stripeWebhook(request, env, h);
  return null;
}

async function createIntent(request, env, h) {
  if (!(env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY)) throw new h.HttpError(503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not available yet. Please contact Consilium.');
  const body = await h.readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new h.HttpError(400, 'INVALID_BODY', 'The request data is invalid.');
  const templateId = h.cleanText(body.template, 40);
  const meta = env.TEMPLATE_META && env.TEMPLATE_META[templateId];
  if (!meta) throw new h.HttpError(400, 'INVALID_TEMPLATE', 'This website is not available.');
  const name = h.requiredText(body.name, 'Full name', 2, 120);
  const email = h.requiredText(body.email, 'Email address', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new h.HttpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  const company = h.optionalText(body.company, 120);
  const country = h.optionalText(body.country, 80);
  const nonce = h.cleanText(body.nonce, 100);
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(nonce)) throw new h.HttpError(400, 'INVALID_SUBMISSION_KEY', 'Refresh the page and try again.');

  let order = await env.DB.prepare('SELECT * FROM orders WHERE idempotency_key = ?').bind(nonce).first();
  if (order) {
    if (order.status !== 'pending' || order.template_id !== templateId || order.email !== email || order.full_name !== name) {
      throw new h.HttpError(409, 'ORDER_CONFLICT', 'This order has already been used. Refresh the page and try again.');
    }
  } else {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const reference = `ORD-${new Date().getUTCFullYear()}-${randomHex(6)}`;
    await env.DB.prepare(
      `INSERT INTO orders (id, reference, idempotency_key, template_id, amount_cents, currency, status, full_name, email, company, country, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`
    ).bind(id, reference, nonce, templateId, AMOUNT_CENTS, CURRENCY, name, email, company, country, now, now).run();
    order = { id, reference, template_id: templateId, amount_cents: AMOUNT_CENTS, currency: CURRENCY, stripe_payment_intent_id: null };
  }

  let intent;
  if (order.stripe_payment_intent_id) {
    intent = await stripeApi(env, h, 'GET', `/v1/payment_intents/${order.stripe_payment_intent_id}`);
  } else {
    intent = await stripeApi(env, h, 'POST', '/v1/payment_intents', {
      amount: order.amount_cents,
      currency: order.currency,
      automatic_payment_methods: { enabled: 'true' },
      receipt_email: email,
      description: `Consilium website: ${meta.title}`,
      metadata: { order_id: order.id, reference: order.reference, template: templateId }
    }, `consilium-order-${order.id}`);
    await env.DB.prepare('UPDATE orders SET stripe_payment_intent_id = ?, updated_at = ? WHERE id = ?')
      .bind(intent.id, new Date().toISOString(), order.id).run();
  }
  if (!intent.client_secret || intent.status === 'canceled') throw new h.HttpError(409, 'ORDER_CONFLICT', 'This order can no longer be paid. Refresh the page and try again.');
  return h.jsonResponse(request, env, { ok: true, clientSecret: intent.client_secret, reference: order.reference, amount: order.amount_cents, currency: order.currency });
}

// Marks an order paid only after checking the provider's own record against ours.
async function settleIfPaid(env, h, order, intent) {
  if (intent.status !== 'succeeded') return false;
  const matches = intent.id === order.stripe_payment_intent_id
    && Number(intent.amount_received) === Number(order.amount_cents)
    && String(intent.currency).toLowerCase() === order.currency
    && intent.metadata && intent.metadata.order_id === order.id;
  if (!matches) {
    console.error('Payment verification mismatch for order', order.reference);
    await env.DB.prepare("UPDATE orders SET status = 'review', updated_at = ? WHERE id = ? AND status = 'pending'").bind(new Date().toISOString(), order.id).run();
    return false;
  }
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'").bind(now, now, order.id).run();
  return true;
}

async function paypalApi(env, h, endpoint, options = {}) {
  if (!(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET)) throw new h.HttpError(503, 'PAYPAL_NOT_CONFIGURED', 'PayPal is not available yet.');
  const base = env.PAYPAL_ENV === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  const auth = Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64');
  const tokenResponse = await fetch(`${base}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  const tokenData = await tokenResponse.json().catch(() => null);
  if (!tokenResponse.ok || !tokenData?.access_token) throw new h.HttpError(502, 'PAYPAL_AUTH_ERROR', 'PayPal could not authenticate this payment.');
  const response = await fetch(`${base}${endpoint}`, {
    method: options.method || 'GET',
    headers: { Authorization: `Bearer ${tokenData.access_token}`, 'Content-Type': 'application/json', ...(options.idempotencyKey ? { 'PayPal-Request-Id': options.idempotencyKey } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    console.error('PayPal API failed:', endpoint, response.status, data?.name || 'unknown');
    throw new h.HttpError(502, 'PAYPAL_PROVIDER_ERROR', 'PayPal could not process this request. Please try again.');
  }
  return data;
}

async function createPaypalOrder(request, env, h) {
  if (!(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET)) throw new h.HttpError(503, 'PAYPAL_NOT_CONFIGURED', 'PayPal is not available yet.');
  const body = await h.readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new h.HttpError(400, 'INVALID_BODY', 'The request data is invalid.');
  const templateId = h.cleanText(body.template, 40);
  const meta = env.TEMPLATE_META && env.TEMPLATE_META[templateId];
  if (!meta) throw new h.HttpError(400, 'INVALID_TEMPLATE', 'This website is not available.');
  const name = h.requiredText(body.name, 'Full name', 2, 120);
  const email = h.requiredText(body.email, 'Email address', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new h.HttpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  const company = h.optionalText(body.company, 120);
  const country = h.optionalText(body.country, 80);
  const nonce = h.cleanText(body.nonce, 100);
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(nonce)) throw new h.HttpError(400, 'INVALID_SUBMISSION_KEY', 'Refresh the page and try again.');
  let order = await env.DB.prepare('SELECT * FROM orders WHERE idempotency_key = ?').bind(`paypal-${nonce}`).first();
  if (order) {
    if (order.status !== 'pending' || order.template_id !== templateId || order.email !== email || order.payment_provider !== 'paypal') throw new h.HttpError(409, 'ORDER_CONFLICT', 'This order has already been used. Refresh the page and try again.');
    if (order.paypal_order_id) return h.jsonResponse(request, env, { ok: true, id: order.paypal_order_id, reference: order.reference });
  } else {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const reference = `ORD-${new Date().getUTCFullYear()}-${randomHex(6)}`;
    await env.DB.prepare(`INSERT INTO orders (id, reference, idempotency_key, template_id, amount_cents, currency, status, full_name, email, company, country, payment_provider, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, 'paypal', ?, ?)`)
      .bind(id, reference, `paypal-${nonce}`, templateId, AMOUNT_CENTS, CURRENCY, name, email, company, country, now, now).run();
    order = { id, reference, template_id: templateId, amount_cents: AMOUNT_CENTS, currency: CURRENCY };
  }
  const created = await paypalApi(env, h, '/v2/checkout/orders', { method: 'POST', idempotencyKey: `consilium-${order.id}`, body: {
    intent: 'CAPTURE',
    purchase_units: [{ reference_id: order.reference, invoice_id: order.reference, custom_id: order.id, description: `Consilium website: ${meta.title}`, amount: { currency_code: order.currency.toUpperCase(), value: (order.amount_cents / 100).toFixed(2) } }],
    payment_source: { paypal: { experience_context: { brand_name: 'CONSILIUM', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING' } } }
  }});
  if (!created.id) throw new h.HttpError(502, 'PAYPAL_PROVIDER_ERROR', 'PayPal did not create the payment.');
  await env.DB.prepare('UPDATE orders SET paypal_order_id = ?, updated_at = ? WHERE id = ?').bind(created.id, new Date().toISOString(), order.id).run();
  return h.jsonResponse(request, env, { ok: true, id: created.id, reference: order.reference });
}

async function paypalWebhook(request, env, h) {
  if (!(env.PAYPAL_WEBHOOK_ID && env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET)) throw new h.HttpError(503, 'PAYPAL_WEBHOOK_NOT_CONFIGURED', 'PayPal webhook is not configured.');
  const event = await request.json().catch(() => null);
  if (!event || typeof event.id !== 'string' || typeof event.event_type !== 'string') throw new h.HttpError(400, 'INVALID_EVENT', 'Invalid PayPal event.');
  const headers = request.headers;
  const verification = await paypalApi(env, h, '/v1/notifications/verify-webhook-signature', { method:'POST', body: {
    auth_algo: headers.get('paypal-auth-algo'),
    cert_url: headers.get('paypal-cert-url'),
    transmission_id: headers.get('paypal-transmission-id'),
    transmission_sig: headers.get('paypal-transmission-sig'),
    transmission_time: headers.get('paypal-transmission-time'),
    webhook_id: env.PAYPAL_WEBHOOK_ID,
    webhook_event: event
  }});
  if (verification.verification_status !== 'SUCCESS') throw new h.HttpError(400, 'INVALID_SIGNATURE', 'Invalid PayPal webhook signature.');
  const seen = await env.DB.prepare('INSERT INTO paypal_events (id, event_type, received_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING')
    .bind(event.id, event.event_type, new Date().toISOString()).run();
  if (!seen.meta || seen.meta.changes === 0) return h.jsonResponse(request, env, { ok:true, duplicate:true });
  try {
    const resource = event.resource || {};
    if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED' && resource.id) {
      await env.DB.prepare("UPDATE orders SET status = 'refunded', download_token_hash = NULL, updated_at = ? WHERE paypal_capture_id = ? AND payment_provider = 'paypal'")
        .bind(new Date().toISOString(), resource.id).run();
    } else if (event.event_type === 'CUSTOMER.DISPUTE.CREATED') {
      const transactions = Array.isArray(resource.disputed_transactions) ? resource.disputed_transactions : [];
      const captureId = transactions[0] && transactions[0].seller_transaction_id;
      if (captureId) await env.DB.prepare("UPDATE orders SET status = 'disputed', download_token_hash = NULL, updated_at = ? WHERE paypal_capture_id = ? AND payment_provider = 'paypal'")
        .bind(new Date().toISOString(), captureId).run();
    }
  } catch (error) {
    await env.DB.prepare('DELETE FROM paypal_events WHERE id = ?').bind(event.id).run().catch(() => {});
    throw error;
  }
  return h.jsonResponse(request, env, { ok:true });
}

async function capturePaypalOrder(request, env, h) {
  const body = await h.readJson(request);
  const reference = h.cleanText(body && body.reference, 40);
  const paypalOrderId = h.cleanText(body && body.orderID, 100);
  if (!REF_RE.test(reference) || !/^[A-Z0-9-]{8,100}$/i.test(paypalOrderId)) throw new h.HttpError(400, 'INVALID_ORDER_LINK', 'This order link is not valid.');
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order || order.payment_provider !== 'paypal' || order.paypal_order_id !== paypalOrderId) throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
  if (order.status === 'refunded' || order.status === 'disputed') throw new h.HttpError(403, 'ORDER_NOT_AVAILABLE', 'This order is not available.');
  let captured;
  try {
    captured = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, { method: 'POST', idempotencyKey: `capture-${order.id}`, body: {} });
  } catch (error) {
    // A repeated browser callback can arrive after PayPal has already captured the order.
    if (error.status !== 502) throw error;
    captured = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`);
  }
  const unit = captured.purchase_units && captured.purchase_units[0];
  const capture = unit && unit.payments && unit.payments.captures && unit.payments.captures[0];
  const amount = capture && capture.amount;
  const verified = captured.status === 'COMPLETED' && capture && capture.status === 'COMPLETED'
    && unit.custom_id === order.id && unit.invoice_id === order.reference
    && amount && Number(amount.value) * 100 === Number(order.amount_cents)
    && String(amount.currency_code).toLowerCase() === order.currency;
  if (!verified) throw new h.HttpError(409, 'PAYMENT_NOT_COMPLETED', 'PayPal has not confirmed this payment. Please try again.');
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE orders SET status = 'paid', paypal_capture_id = ?, paid_at = COALESCE(paid_at, ?), updated_at = ? WHERE id = ? AND status IN ('pending','paid')")
    .bind(capture.id, now, now, order.id).run();
  const token = randomHex(32);
  const expires = new Date(Date.now() + DOWNLOAD_TTL_MS).toISOString();
  await env.DB.prepare("UPDATE orders SET download_token_hash = ?, download_expires_at = ?, download_count = 0, updated_at = ? WHERE id = ? AND status = 'paid'")
    .bind(await h.sha256Hex(token), expires, now, order.id).run();
  return h.jsonResponse(request, env, { ok: true, status: 'paid', reference, template: (env.TEMPLATE_META[order.template_id] || {}).title || order.template_id, downloadUrl: `/api/orders/download?ref=${encodeURIComponent(reference)}&token=${token}`, expiresAt: expires, maxDownloads: MAX_DOWNLOADS });
}

async function claimOrder(request, env, h) {
  const body = await h.readJson(request);
  const reference = h.cleanText(body && body.reference, 40);
  const piId = h.cleanText(body && body.payment_intent, 100);
  const secret = h.cleanText(body && body.payment_intent_client_secret, 200);
  if (!REF_RE.test(reference) || !PI_RE.test(piId) || !SECRET_RE.test(secret)) throw new h.HttpError(400, 'INVALID_ORDER_LINK', 'This order link is not valid.');
  const notFound = new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order || order.stripe_payment_intent_id !== piId) throw notFound;
  if (order.status === 'refunded' || order.status === 'disputed') throw new h.HttpError(403, 'ORDER_NOT_AVAILABLE', 'This order is not available for download. Please contact Consilium.');

  const intent = await stripeApi(env, h, 'GET', `/v1/payment_intents/${piId}`);
  // Possession of the payment's client secret proves this is the buyer, not someone guessing a reference.
  if (!h.constantTimeEqual(intent.client_secret || '', secret)) throw notFound;

  const meta = env.TEMPLATE_META[order.template_id] || { title: order.template_id };
  if (intent.status === 'processing') return h.jsonResponse(request, env, { ok: true, status: 'processing', reference });
  if (intent.status !== 'succeeded') return h.jsonResponse(request, env, { ok: true, status: intent.status, reference });
  if (order.status === 'pending') {
    const settled = await settleIfPaid(env, h, order, intent);
    if (!settled) throw new h.HttpError(409, 'PAYMENT_REVIEW', 'Your payment needs a quick manual check. Consilium will contact you shortly.');
  } else if (order.status !== 'paid') {
    throw new h.HttpError(409, 'PAYMENT_REVIEW', 'Your payment needs a quick manual check. Consilium will contact you shortly.');
  }

  const token = randomHex(32);
  const expires = new Date(Date.now() + DOWNLOAD_TTL_MS).toISOString();
  await env.DB.prepare("UPDATE orders SET download_token_hash = ?, download_expires_at = ?, download_count = 0, updated_at = ? WHERE id = ? AND status = 'paid'")
    .bind(await h.sha256Hex(token), expires, new Date().toISOString(), order.id).run();
  return h.jsonResponse(request, env, {
    ok: true, status: 'paid', reference, template: meta.title,
    downloadUrl: `/api/orders/download?ref=${encodeURIComponent(reference)}&token=${token}`,
    expiresAt: expires, maxDownloads: MAX_DOWNLOADS
  });
}

async function downloadOrder(request, env, url, h) {
  const reference = h.cleanText(url.searchParams.get('ref'), 40);
  const token = h.cleanText(url.searchParams.get('token'), 80);
  const denied = new h.HttpError(403, 'DOWNLOAD_NOT_AVAILABLE', 'This download link is not valid or has expired.');
  if (!REF_RE.test(reference) || !/^[A-F0-9]{64}$/.test(token)) throw denied;
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order || order.status !== 'paid' || !order.download_token_hash) throw denied;
  if (!h.constantTimeEqual(order.download_token_hash, await h.sha256Hex(token))) throw denied;
  if (new Date(order.download_expires_at).getTime() < Date.now() || Number(order.download_count) >= MAX_DOWNLOADS) throw denied;
  const file = env.readDeliverable ? await env.readDeliverable(order.template_id) : null;
  if (!file) throw new h.HttpError(500, 'DELIVERY_UNAVAILABLE', 'The download is temporarily unavailable. Please contact Consilium.');
  // Count the download atomically so parallel requests cannot exceed the limit.
  const counted = await env.DB.prepare('UPDATE orders SET download_count = download_count + 1, updated_at = ? WHERE id = ? AND download_count < ?')
    .bind(new Date().toISOString(), order.id, MAX_DOWNLOADS).run();
  if (!counted.meta || counted.meta.changes !== 1) throw denied;
  return new Response(file, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="consilium-${order.template_id}-website.zip"`,
      'Content-Length': String(file.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    }
  });
}

async function stripeWebhook(request, env, h) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new h.HttpError(503, 'PAYMENTS_NOT_CONFIGURED', 'Webhook is not configured.');
  const raw = await request.text();
  if (!(await verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET))) {
    throw new h.HttpError(400, 'INVALID_SIGNATURE', 'Invalid signature.');
  }
  let event;
  try { event = JSON.parse(raw); } catch (_e) { throw new h.HttpError(400, 'INVALID_JSON', 'Invalid payload.'); }
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') throw new h.HttpError(400, 'INVALID_EVENT', 'Invalid event.');

  const seen = await env.DB.prepare('INSERT INTO stripe_events (id, type, received_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING')
    .bind(event.id, event.type, new Date().toISOString()).run();
  if (!seen.meta || seen.meta.changes === 0) return h.jsonResponse(request, env, { ok: true, duplicate: true });

  try {
    const object = event.data && event.data.object ? event.data.object : {};
    if (event.type === 'payment_intent.succeeded') {
      const orderId = object.metadata && object.metadata.order_id;
      const order = orderId ? await env.DB.prepare("SELECT * FROM orders WHERE id = ? AND payment_provider = 'stripe'").bind(orderId).first() : null;
      if (order && order.status === 'pending') await settleIfPaid(env, h, order, object);
    } else if (event.type === 'charge.refunded' && object.payment_intent) {
      await env.DB.prepare("UPDATE orders SET status = 'refunded', download_token_hash = NULL, updated_at = ? WHERE stripe_payment_intent_id = ?")
        .bind(new Date().toISOString(), object.payment_intent).run();
    } else if (event.type === 'charge.dispute.created' && object.payment_intent) {
      await env.DB.prepare("UPDATE orders SET status = 'disputed', download_token_hash = NULL, updated_at = ? WHERE stripe_payment_intent_id = ?")
        .bind(new Date().toISOString(), object.payment_intent).run();
    }
  } catch (error) {
    // Let Stripe retry: forget this event so the retry is processed.
    await env.DB.prepare('DELETE FROM stripe_events WHERE id = ?').bind(event.id).run().catch(() => {});
    throw error;
  }
  return h.jsonResponse(request, env, { ok: true });
}

export async function listOrders(request, env, url, h) {
  const limit = h.clampInteger(url.searchParams.get('limit'), 1, 100, 50);
  const rows = await env.DB.prepare(
    `SELECT reference, template_id, status, amount_cents, currency, full_name, email, company, country, created_at, paid_at, download_count
     FROM orders ORDER BY created_at DESC LIMIT ?`
  ).bind(limit).all();
  const total = await env.DB.prepare('SELECT COUNT(*) AS total FROM orders').first();
  return h.jsonResponse(request, env, { ok: true, orders: rows.results || [], total: Number(total && total.total) || 0 });
}
