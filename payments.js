// Consilium commerce: trusted catalogue, Stripe (where merchant-eligible) and PayPal v2.
// Cardholder data stays inside provider-hosted fields / wallet sheets; this server never stores PAN or CVV.
import crypto from 'node:crypto';

export const AMOUNT_CENTS = 49900; // Legacy display/default only; actual checkout prices come from commerce_products.
export const CURRENCY = 'usd';
const DOWNLOAD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DOWNLOADS = 5;
const SIGNATURE_TOLERANCE_SECONDS = 300;
const REF_RE = /^ORD-\d{4}-[A-F0-9]{12}$/;
const PI_RE = /^pi_[A-Za-z0-9]{8,80}$/;
const SECRET_RE = /^pi_[A-Za-z0-9]{8,80}_secret_[A-Za-z0-9]{8,120}$/;
const PAYPAL_ID_RE = /^[A-Z0-9-]{8,100}$/i;
const NONCE_RE = /^[a-f0-9]{48,96}$/i;
const PURCHASE_ACK_VERSION = 'consilium-digital-purchase-ack-2026-12-17';
const enc = (value) => new TextEncoder().encode(value);
const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
const nowIso = () => new Date().toISOString();

function timingEqual(a, b) {
  const x = String(a || ''), y = String(b || '');
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x.charCodeAt(i % (x.length || 1)) || 0) ^ (y.charCodeAt(i % (y.length || 1)) || 0);
  return diff === 0;
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex').toUpperCase();
}

function amountString(minor) {
  return (Number(minor) / 100).toFixed(2);
}

function paypalRequestId(action, orderId) {
  // PayPal-Request-Id is kept within the provider's 38-character limit and is stable across retries.
  return crypto.createHash('sha256').update(`${action}:${orderId}`).digest('hex').slice(0, 36);
}

function paypalBase(env) {
  return env.PAYPAL_ENV === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
}

async function fetchJson(url, options, h, code = 'PAYMENT_PROVIDER_ERROR') {
  const { logLabel, ...requestOptions } = options || {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...requestOptions, signal: controller.signal });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      if (logLabel) console.error('Payment provider request failed:', logLabel, response.status, data && data.name ? String(data.name).slice(0, 60) : 'unknown');
      throw new h.HttpError(502, code, 'The payment provider could not process this request. Please try again.');
    }
    return data;
  } catch (error) {
    if (error && error.status) throw error;
    throw new h.HttpError(502, code, 'The payment provider could not be reached. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}

async function paypalApi(env, h, apiPath, { method = 'GET', body, requestId } = {}) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET || !['sandbox', 'live'].includes(env.PAYPAL_ENV)) {
    throw new h.HttpError(503, 'PAYPAL_NOT_CONFIGURED', 'Online card and PayPal payments are not available yet.');
  }
  const base = paypalBase(env);
  const credentials = Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64');
  const token = await fetchJson(`${base}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
    logLabel: 'oauth-token'
  }, h, 'PAYPAL_AUTH_ERROR');
  if (!token.access_token) throw new h.HttpError(502, 'PAYPAL_AUTH_ERROR', 'PayPal could not authenticate this payment.');
  return fetchJson(`${base}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      'Content-Type': 'application/json',
      ...(requestId ? { 'PayPal-Request-Id': requestId } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    logLabel: apiPath.split('?')[0]
  }, h, 'PAYPAL_PROVIDER_ERROR');
}

async function stripeApi(env, h, method, apiPath, params, idempotencyKey) {
  if (!env.STRIPE_SECRET_KEY) throw new h.HttpError(503, 'STRIPE_NOT_CONFIGURED', 'Card payments are not available through this processor.');
  const fields = [];
  const walk = (value, prefix) => {
    if (value && typeof value === 'object') for (const [key, nested] of Object.entries(value)) walk(nested, prefix ? `${prefix}[${key}]` : key);
    else if (value !== undefined && value !== null) fields.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  };
  walk(params || {}, '');
  return fetchJson(`https://api.stripe.com${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    ...(method === 'GET' ? {} : { body: fields.join('&') }),
    logLabel: apiPath.split('/').slice(0, 3).join('/')
  }, h, 'STRIPE_PROVIDER_ERROR');
}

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

async function readProduct(env, sku, h) {
  const product = await env.DB.prepare('SELECT * FROM commerce_products WHERE sku = ? AND active = TRUE').bind(sku).first();
  if (!product || !env.TEMPLATE_META[sku]) throw new h.HttpError(400, 'PRODUCT_UNAVAILABLE', 'This website is not available for purchase.');
  if (!env.readDeliverable || !(await env.readDeliverable(product.deliverable_id))) throw new h.HttpError(503, 'PRODUCT_DELIVERY_UNAVAILABLE', 'This website is temporarily unavailable. Please contact Consilium.');
  return product;
}

async function validateBuyer(body, h) {
  if (!body || body.acceptTerms !== true) throw new h.HttpError(400, 'TERMS_NOT_ACCEPTED', 'Accept the Terms of Use and digital purchase acknowledgement before payment.');
  const name = h.requiredText(body && body.name, 'Full name', 2, 120);
  const email = h.requiredText(body && body.email, 'Email address', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new h.HttpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  return {
    name, email,
    company: h.optionalText(body.company, 120),
    country: h.optionalText(body.country, 80),
    termsAcceptedAt: nowIso(),
    termsVersion: PURCHASE_ACK_VERSION
  };
}

async function createOrderRecord(env, product, buyer, nonce, provider, h) {
  const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
  const idempotencyKey = `${provider}:${nonceHash}`;
  let order = await env.DB.prepare('SELECT * FROM orders WHERE idempotency_key = ?').bind(idempotencyKey).first();
  // Upgrade pending sessions created by the earlier patch, which stored the raw browser nonce.
  if (!order) {
    const legacyKey = `${provider}:${nonce}`;
    order = await env.DB.prepare('SELECT * FROM orders WHERE idempotency_key = ?').bind(legacyKey).first();
    if (order && order.status === 'pending') {
      await env.DB.prepare('UPDATE orders SET idempotency_key = ? WHERE id = ? AND idempotency_key = ?')
        .bind(idempotencyKey, order.id, legacyKey).run();
      order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(order.id).first();
    }
  }
  if (order) {
    if (order.payment_provider !== provider || order.status !== 'pending' || order.template_id !== product.sku || order.email !== buyer.email || order.full_name !== buyer.name || Number(order.amount_cents) !== Number(product.price_minor) || String(order.currency).toUpperCase() !== product.currency) {
      throw new h.HttpError(409, 'ORDER_CONFLICT', 'This checkout session has already been used. Refresh the page and try again.');
    }
    await env.DB.prepare("UPDATE orders SET terms_accepted_at = COALESCE(terms_accepted_at, ?), terms_version = COALESCE(terms_version, ?), updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(buyer.termsAcceptedAt, buyer.termsVersion, nowIso(), order.id).run();
    return await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(order.id).first();
  }
  const now = nowIso();
  const id = crypto.randomUUID();
  const reference = `ORD-${new Date().getUTCFullYear()}-${randomHex(6)}`;
  await env.DB.prepare(
    `INSERT INTO orders (id, reference, idempotency_key, template_id, amount_cents, currency, status, full_name, email, company, country, payment_provider, price_version, claim_token_hash, created_at, updated_at, terms_accepted_at, terms_version)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, reference, idempotencyKey, product.sku, product.price_minor, product.currency.toLowerCase(), buyer.name, buyer.email, buyer.company, buyer.country, provider, product.version, provider === 'paypal' ? nonceHash : null, now, now, buyer.termsAcceptedAt, buyer.termsVersion).run();
  order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
  return order;
}

async function recordAttempt(env, order, provider, method, externalOrderId, status) {
  const idem = `${provider}:${order.id}:${externalOrderId || 'create'}`;
  await env.DB.prepare(
    `INSERT INTO payment_attempts (id, order_id, provider, provider_order_id, payment_method, amount_minor, currency, status, idempotency_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (idempotency_key) DO UPDATE SET provider_order_id = COALESCE(EXCLUDED.provider_order_id, payment_attempts.provider_order_id), payment_method = COALESCE(EXCLUDED.payment_method, payment_attempts.payment_method), status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`
  ).bind(crypto.randomUUID(), order.id, provider, externalOrderId || null, method || null, order.amount_cents, String(order.currency).toUpperCase(), status, idem, nowIso(), nowIso()).run();
}

async function createPaypalOrder(request, env, h) {
  if (!env.PAYPAL_WEBHOOK_ID) throw new h.HttpError(503, 'PAYPAL_WEBHOOK_NOT_CONFIGURED', 'Payments are not enabled until the PayPal webhook is registered.');
  const body = await h.readJson(request);
  const sku = h.cleanText(body && body.template, 40);
  const nonce = h.cleanText(body && body.nonce, 100);
  if (!NONCE_RE.test(nonce)) throw new h.HttpError(400, 'INVALID_SUBMISSION_KEY', 'Refresh the page and try again.');
  const method = ['paypal', 'card', 'applepay', 'googlepay'].includes(body && body.paymentMethod) ? body.paymentMethod : 'paypal';
  const product = await readProduct(env, sku, h);
  const buyer = await validateBuyer(body, h);
  const order = await createOrderRecord(env, product, buyer, nonce, 'paypal', h);
  if (order.paypal_order_id) {
    const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
    await env.DB.prepare("UPDATE orders SET payment_method = ?, claim_token_hash = COALESCE(claim_token_hash, ?), updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(method, nonceHash, nowIso(), order.id).run();
    await env.DB.prepare("UPDATE payment_attempts SET payment_method = ?, updated_at = ? WHERE order_id = ? AND provider = 'paypal'")
      .bind(method, nowIso(), order.id).run();
    return h.jsonResponse(request, env, { ok: true, orderID: order.paypal_order_id, reference: order.reference, claim: nonce });
  }
  const created = await paypalApi(env, h, '/v2/checkout/orders', {
    method: 'POST',
    requestId: paypalRequestId('create', order.id),
    body: {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: order.id,
        custom_id: order.id,
        invoice_id: order.reference,
        description: `Consilium website: ${product.title}`.slice(0, 127),
        amount: { currency_code: product.currency, value: amountString(product.price_minor) }
      }]
    }
  });
  if (!PAYPAL_ID_RE.test(String(created.id || '')) || created.status !== 'CREATED') throw new h.HttpError(502, 'PAYPAL_CREATE_FAILED', 'PayPal did not create the payment session. Please try again.');
  const claimHash = crypto.createHash('sha256').update(nonce).digest('hex');
  await env.DB.prepare("UPDATE orders SET paypal_order_id = ?, payment_method = ?, claim_token_hash = COALESCE(claim_token_hash, ?), updated_at = ? WHERE id = ? AND status = 'pending'")
    .bind(created.id, method, claimHash, nowIso(), order.id).run();
  await recordAttempt(env, order, 'paypal', method, created.id, 'created');
  return h.jsonResponse(request, env, { ok: true, orderID: created.id, reference: order.reference, claim: nonce });
}

function paypalCaptureFrom(orderData) {
  const unit = orderData && orderData.purchase_units && orderData.purchase_units[0];
  const capture = unit && unit.payments && unit.payments.captures && unit.payments.captures[0];
  return { unit, capture };
}

function matchesPaypalOrder(order, orderData) {
  const { unit, capture } = paypalCaptureFrom(orderData);
  const amount = capture && capture.amount;
  if (!unit || !capture || !amount) return false;
  const valueMinor = Math.round(Number(amount.value) * 100);
  return orderData.id === order.paypal_order_id
    && orderData.status === 'COMPLETED'
    && capture.status === 'COMPLETED'
    && unit.custom_id === order.id
    && unit.invoice_id === order.reference
    && valueMinor === Number(order.amount_cents)
    && String(amount.currency_code).toUpperCase() === String(order.currency).toUpperCase();
}

async function markPaypalPaid(env, h, order, providerOrder) {
  if (!matchesPaypalOrder(order, providerOrder)) {
    console.error('PayPal amount/order verification mismatch for', order.reference);
    await env.DB.prepare("UPDATE orders SET status = 'review', download_token_hash = NULL, updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(nowIso(), order.id).run();
    throw new h.HttpError(409, 'PAYMENT_REVIEW', 'Your payment needs a quick manual check. Consilium will contact you shortly.');
  }
  const { capture } = paypalCaptureFrom(providerOrder);
  const now = nowIso();
  await env.DB.prepare("UPDATE orders SET status = 'paid', paypal_capture_id = ?, paid_at = COALESCE(paid_at, ?), updated_at = ? WHERE id = ? AND status IN ('pending', 'paid')")
    .bind(capture.id, now, now, order.id).run();
  await env.DB.prepare("UPDATE payment_attempts SET provider_payment_id = ?, status = 'completed', updated_at = ? WHERE order_id = ? AND provider = 'paypal'")
    .bind(capture.id, now, order.id).run();
  return true;
}

async function capturePaypalOrder(request, env, h) {
  const body = await h.readJson(request);
  const reference = h.cleanText(body && body.reference, 40);
  const orderID = h.cleanText(body && body.orderID, 100);
  if (!REF_RE.test(reference) || !PAYPAL_ID_RE.test(orderID)) throw new h.HttpError(400, 'INVALID_ORDER_LINK', 'This order session is not valid.');
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order || order.payment_provider !== 'paypal' || order.paypal_order_id !== orderID) throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
  if (['refunded', 'refund_pending', 'disputed', 'review'].includes(order.status)) throw new h.HttpError(403, 'ORDER_NOT_AVAILABLE', 'This order is not available.');

  let providerOrder;
  if (order.status === 'paid') {
    providerOrder = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(orderID)}`);
  } else {
    try {
      providerOrder = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(orderID)}/capture`, {
        method: 'POST', body: {}, requestId: paypalRequestId('capture', order.id)
      });
    } catch (error) {
      // PayPal may already have captured the order if the browser retried after a network interruption.
      if (error.status !== 502) throw error;
      providerOrder = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(orderID)}`);
    }
  }
  await markPaypalPaid(env, h, order, providerOrder);
  return h.jsonResponse(request, env, { ok: true, status: 'paid', reference, provider: 'paypal' });
}

async function verifyPaypalWebhook(request, env, h, raw, event) {
  if (!env.PAYPAL_WEBHOOK_ID) throw new h.HttpError(503, 'PAYPAL_WEBHOOK_NOT_CONFIGURED', 'PayPal webhook is not configured.');
  const headers = request.headers;
  const verification = await paypalApi(env, h, '/v1/notifications/verify-webhook-signature', {
    method: 'POST',
    body: {
      auth_algo: headers.get('paypal-auth-algo'),
      cert_url: headers.get('paypal-cert-url'),
      transmission_id: headers.get('paypal-transmission-id'),
      transmission_sig: headers.get('paypal-transmission-sig'),
      transmission_time: headers.get('paypal-transmission-time'),
      webhook_id: env.PAYPAL_WEBHOOK_ID,
      webhook_event: event
    }
  });
  return verification && verification.verification_status === 'SUCCESS';
}

async function paypalWebhook(request, env, h) {
  const raw = await request.text();
  let event;
  try { event = JSON.parse(raw); } catch (_error) { throw new h.HttpError(400, 'INVALID_JSON', 'Invalid webhook payload.'); }
  if (!event || typeof event.id !== 'string' || typeof event.event_type !== 'string') throw new h.HttpError(400, 'INVALID_EVENT', 'Invalid webhook event.');
  if (!(await verifyPaypalWebhook(request, env, h, raw, event))) throw new h.HttpError(400, 'INVALID_SIGNATURE', 'Invalid PayPal webhook signature.');
  const seen = await env.DB.prepare(
    'INSERT INTO payment_events (provider, event_id, event_type, payload_sha256) VALUES (?, ?, ?, ?) ON CONFLICT (provider, event_id) DO NOTHING'
  ).bind('paypal', event.id, event.event_type, await h.sha256Hex(raw)).run();
  if (!seen.meta || seen.meta.changes === 0) return h.jsonResponse(request, env, { ok: true, duplicate: true });

  try {
    const resource = event.resource || {};
    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const related = resource.supplementary_data && resource.supplementary_data.related_ids || {};
      let order = related.order_id ? await env.DB.prepare("SELECT * FROM orders WHERE paypal_order_id = ? AND payment_provider = 'paypal'").bind(related.order_id).first() : null;
      if (!order && resource.invoice_id) order = await env.DB.prepare("SELECT * FROM orders WHERE reference = ? AND payment_provider = 'paypal'").bind(resource.invoice_id).first();
      if (order) {
        const providerOrder = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(order.paypal_order_id)}`);
        await markPaypalPaid(env, h, order, providerOrder);
      }
    } else if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED') {
      await env.DB.prepare("UPDATE orders SET status = 'refunded', download_token_hash = NULL, updated_at = ? WHERE paypal_capture_id = ? AND payment_provider = 'paypal'")
        .bind(nowIso(), resource.id).run();
      await env.DB.prepare("UPDATE payment_attempts SET status = 'refunded', updated_at = ? WHERE provider = 'paypal' AND provider_payment_id = ?")
        .bind(nowIso(), resource.id).run();
    } else if (event.event_type === 'PAYMENT.CAPTURE.REVERSED' || event.event_type === 'CUSTOMER.DISPUTE.CREATED') {
      // A dispute resource's own id is the dispute id, not the seller's capture id.
      // Only PAYMENT.CAPTURE.REVERSED uses resource.id as the capture transaction id.
      const disputed = resource.disputed_transactions && resource.disputed_transactions[0];
      const transactionId = event.event_type === 'PAYMENT.CAPTURE.REVERSED'
        ? resource.id
        : (disputed && (disputed.seller_transaction_id || disputed.transaction_id));
      if (transactionId) {
        await env.DB.prepare("UPDATE orders SET status = 'disputed', download_token_hash = NULL, updated_at = ? WHERE paypal_capture_id = ? AND payment_provider = 'paypal'")
          .bind(nowIso(), transactionId).run();
        await env.DB.prepare("UPDATE payment_attempts SET status = 'disputed', updated_at = ? WHERE provider = 'paypal' AND provider_payment_id = ?")
          .bind(nowIso(), transactionId).run();
      } else {
        console.error('PayPal dispute event did not include a seller transaction id; manual reconciliation required.');
      }
    }
  } catch (error) {
    await env.DB.prepare('DELETE FROM payment_events WHERE provider = ? AND event_id = ?').bind('paypal', event.id).run().catch(() => {});
    throw error;
  }
  return h.jsonResponse(request, env, { ok: true });
}

async function createStripeIntent(request, env, h) {
  if (!(env.STRIPE_MERCHANT_ELIGIBLE === 'true' && env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_WEBHOOK_SECRET)) throw new h.HttpError(503, 'STRIPE_NOT_CONFIGURED', 'Stripe checkout is disabled until the merchant is confirmed eligible and approved.');
  const body = await h.readJson(request);
  const templateId = h.cleanText(body && body.template, 40);
  const nonce = h.cleanText(body && body.nonce, 100);
  if (!NONCE_RE.test(nonce)) throw new h.HttpError(400, 'INVALID_SUBMISSION_KEY', 'Refresh the page and try again.');
  const product = await readProduct(env, templateId, h);
  const buyer = await validateBuyer(body, h);
  const order = await createOrderRecord(env, product, buyer, nonce, 'stripe', h);
  let intent;
  if (order.stripe_payment_intent_id) {
    intent = await stripeApi(env, h, 'GET', `/v1/payment_intents/${order.stripe_payment_intent_id}`);
  } else {
    intent = await stripeApi(env, h, 'POST', '/v1/payment_intents', {
      amount: order.amount_cents,
      currency: String(order.currency).toLowerCase(),
      automatic_payment_methods: { enabled: 'true' },
      receipt_email: buyer.email,
      description: `Consilium website: ${product.title}`,
      metadata: { order_id: order.id, reference: order.reference, template: templateId }
    }, `consilium-order-${order.id}`);
    await env.DB.prepare('UPDATE orders SET stripe_payment_intent_id = ?, payment_method = ?, updated_at = ? WHERE id = ?')
      .bind(intent.id, 'card_or_wallet', nowIso(), order.id).run();
  }
  if (!intent.client_secret || intent.status === 'canceled') throw new h.HttpError(409, 'ORDER_CONFLICT', 'This order can no longer be paid. Refresh the page and try again.');
  const claimHash = crypto.createHash('sha256').update(`stripe:${intent.id}:${intent.client_secret}`).digest('hex');
  await env.DB.prepare("UPDATE orders SET claim_token_hash = COALESCE(claim_token_hash, ?), updated_at = ? WHERE id = ? AND status = 'pending'")
    .bind(claimHash, nowIso(), order.id).run();
  await recordAttempt(env, order, 'stripe', 'card_or_wallet', intent.id, 'created');
  return h.jsonResponse(request, env, { ok: true, clientSecret: intent.client_secret, reference: order.reference, amount: order.amount_cents, currency: String(order.currency).toLowerCase() });
}

async function settleStripeIfPaid(env, h, order, intent) {
  if (intent.status !== 'succeeded') return false;
  const matches = intent.id === order.stripe_payment_intent_id
    && Number(intent.amount_received) === Number(order.amount_cents)
    && String(intent.currency).toLowerCase() === String(order.currency).toLowerCase()
    && intent.metadata && intent.metadata.order_id === order.id;
  if (!matches) {
    console.error('Stripe payment verification mismatch for', order.reference);
    await env.DB.prepare("UPDATE orders SET status = 'review', updated_at = ? WHERE id = ? AND status = 'pending'").bind(nowIso(), order.id).run();
    return false;
  }
  await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, ?), updated_at = ? WHERE id = ? AND status = 'pending'")
    .bind(nowIso(), nowIso(), order.id).run();
  await env.DB.prepare("UPDATE payment_attempts SET provider_payment_id = ?, status = 'completed', updated_at = ? WHERE order_id = ? AND provider = 'stripe'")
    .bind(intent.id, nowIso(), order.id).run();
  return true;
}

async function consumeClaimAndIssueDownload(request, env, order, claimHash, h) {
  const meta = env.TEMPLATE_META[order.template_id] || { title: order.template_id };
  const token = randomHex(32);
  const now = nowIso();
  const expires = new Date(Date.now() + DOWNLOAD_TTL_MS).toISOString();
  // Consume the claim and mint the download token in one atomic database update.
  const consumed = await env.DB.prepare(
    "UPDATE orders SET claim_consumed_at = ?, claim_token_hash = NULL, download_token_hash = ?, download_expires_at = ?, download_count = 0, updated_at = ? WHERE id = ? AND status = 'paid' AND claim_consumed_at IS NULL AND (claim_token_hash IS NULL OR claim_token_hash = ?)"
  ).bind(now, await h.sha256Hex(token), expires, now, order.id, claimHash).run();
  if (!consumed.meta || consumed.meta.changes !== 1) {
    throw new h.HttpError(409, 'CLAIM_ALREADY_USED', 'This secure download link has already been claimed. Contact Consilium if you need the delivery link reissued.');
  }
  return h.jsonResponse(request, env, {
    ok: true, status: 'paid', reference: order.reference, template: meta.title,
    downloadUrl: `/api/orders/download?ref=${encodeURIComponent(order.reference)}&token=${token}`,
    expiresAt: expires, maxDownloads: MAX_DOWNLOADS
  });
}

async function claimOrder(request, env, h) {
  const body = await h.readJson(request);
  const reference = h.cleanText(body && body.reference, 40);
  if (!REF_RE.test(reference)) throw new h.HttpError(400, 'INVALID_ORDER_LINK', 'This order link is not valid.');
  let order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order) throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
  if (['refunded', 'refund_pending', 'disputed', 'review'].includes(order.status)) throw new h.HttpError(403, 'ORDER_NOT_AVAILABLE', 'This order is not available for download. Please contact Consilium.');

  if (order.payment_provider === 'paypal') {
    const nonce = h.cleanText(body && body.claim, 100);
    if (!NONCE_RE.test(nonce)) throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
    const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
    const expectedKey = `paypal:${nonceHash}`;
    const legacyKey = `paypal:${nonce}`;
    if (order.idempotency_key === legacyKey && !order.claim_consumed_at) {
      await env.DB.prepare('UPDATE orders SET idempotency_key = ?, claim_token_hash = COALESCE(claim_token_hash, ?) WHERE id = ? AND idempotency_key = ? AND claim_consumed_at IS NULL')
        .bind(expectedKey, nonceHash, order.id, legacyKey).run();
      order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(order.id).first();
    }
    if (!timingEqual(order.idempotency_key, expectedKey) || (order.claim_token_hash && !timingEqual(order.claim_token_hash, nonceHash)) || order.claim_consumed_at) {
      throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
    }
    if (!order.paypal_order_id) throw new h.HttpError(409, 'PAYMENT_PROCESSING', 'Your payment is still being processed.');
    if (order.status !== 'paid') {
      const providerOrder = await paypalApi(env, h, `/v2/checkout/orders/${encodeURIComponent(order.paypal_order_id)}`);
      if (providerOrder.status !== 'COMPLETED') return h.jsonResponse(request, env, { ok: true, status: 'processing', reference });
      await markPaypalPaid(env, h, order, providerOrder);
    }
    return consumeClaimAndIssueDownload(request, env, order, nonceHash, h);
  }

  // Legacy Stripe return URLs carry a PaymentIntent client secret; validate it with Stripe.
  const piId = h.cleanText(body && body.payment_intent, 100);
  const secret = h.cleanText(body && body.payment_intent_client_secret, 200);
  if (!PI_RE.test(piId) || !SECRET_RE.test(secret) || order.stripe_payment_intent_id !== piId) throw new h.HttpError(400, 'INVALID_ORDER_LINK', 'This order link is not valid.');
  const intent = await stripeApi(env, h, 'GET', `/v1/payment_intents/${piId}`);
  if (!timingEqual(intent.client_secret || '', secret)) throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'We could not find this order.');
  if (intent.status === 'processing') return h.jsonResponse(request, env, { ok: true, status: 'processing', reference });
  if (intent.status !== 'succeeded') return h.jsonResponse(request, env, { ok: true, status: intent.status, reference });
  if (order.status === 'pending') {
    const settled = await settleStripeIfPaid(env, h, order, intent);
    if (!settled) throw new h.HttpError(409, 'PAYMENT_REVIEW', 'Your payment needs a quick manual check. Consilium will contact you shortly.');
  }
  const claimHash = crypto.createHash('sha256').update(`stripe:${piId}:${secret}`).digest('hex');
  return consumeClaimAndIssueDownload(request, env, order, claimHash, h);
}

async function downloadOrder(request, env, url, h) {
  const reference = h.cleanText(url.searchParams.get('ref'), 40);
  const token = h.cleanText(url.searchParams.get('token'), 80);
  const denied = new h.HttpError(403, 'DOWNLOAD_NOT_AVAILABLE', 'This download link is not valid or has expired.');
  if (!REF_RE.test(reference) || !/^[A-F0-9]{64}$/.test(token)) throw denied;
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order || order.status !== 'paid' || !order.download_token_hash) throw denied;
  if (!timingEqual(order.download_token_hash, await h.sha256Hex(token))) throw denied;
  if (new Date(order.download_expires_at).getTime() < Date.now() || Number(order.download_count) >= MAX_DOWNLOADS) throw denied;
  const file = env.readDeliverable ? await env.readDeliverable(order.template_id) : null;
  if (!file) throw new h.HttpError(500, 'DELIVERY_UNAVAILABLE', 'The download is temporarily unavailable. Please contact Consilium.');
  const counted = await env.DB.prepare('UPDATE orders SET download_count = download_count + 1, updated_at = ? WHERE id = ? AND download_count < ? AND status = \'paid\'')
    .bind(nowIso(), order.id, MAX_DOWNLOADS).run();
  if (!counted.meta || counted.meta.changes !== 1) throw denied;
  return new Response(file, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="consilium-${order.template_id}-website.zip"`,
      'Content-Length': String(file.length), 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
    }
  });
}

async function stripeWebhook(request, env, h) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new h.HttpError(503, 'STRIPE_WEBHOOK_NOT_CONFIGURED', 'Stripe webhook is not configured.');
  const raw = await request.text();
  if (!(await verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET))) throw new h.HttpError(400, 'INVALID_SIGNATURE', 'Invalid Stripe signature.');
  let event;
  try { event = JSON.parse(raw); } catch (_error) { throw new h.HttpError(400, 'INVALID_JSON', 'Invalid webhook payload.'); }
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') throw new h.HttpError(400, 'INVALID_EVENT', 'Invalid Stripe event.');
  const seen = await env.DB.prepare('INSERT INTO payment_events (provider, event_id, event_type, payload_sha256) VALUES (?, ?, ?, ?) ON CONFLICT (provider, event_id) DO NOTHING')
    .bind('stripe', event.id, event.type, await h.sha256Hex(raw)).run();
  if (!seen.meta || seen.meta.changes === 0) return h.jsonResponse(request, env, { ok: true, duplicate: true });
  try {
    const object = event.data && event.data.object || {};
    if (event.type === 'payment_intent.succeeded') {
      const orderId = object.metadata && object.metadata.order_id;
      const order = orderId ? await env.DB.prepare("SELECT * FROM orders WHERE id = ? AND payment_provider = 'stripe'").bind(orderId).first() : null;
      if (order && order.status === 'pending') await settleStripeIfPaid(env, h, order, object);
    } else if (event.type === 'charge.refunded' && object.payment_intent) {
      await env.DB.prepare("UPDATE orders SET status = 'refunded', download_token_hash = NULL, updated_at = ? WHERE stripe_payment_intent_id = ?")
        .bind(nowIso(), object.payment_intent).run();
    } else if (event.type === 'charge.dispute.created' && object.payment_intent) {
      await env.DB.prepare("UPDATE orders SET status = 'disputed', download_token_hash = NULL, updated_at = ? WHERE stripe_payment_intent_id = ?")
        .bind(nowIso(), object.payment_intent).run();
    }
  } catch (error) {
    await env.DB.prepare('DELETE FROM payment_events WHERE provider = ? AND event_id = ?').bind('stripe', event.id).run().catch(() => {});
    throw error;
  }
  return h.jsonResponse(request, env, { ok: true });
}

export async function refundOrder(request, env, reference, h) {
  if (!REF_RE.test(reference)) throw new h.HttpError(400, 'INVALID_ORDER_REFERENCE', 'The order reference is invalid.');
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
  if (!order) throw new h.HttpError(404, 'ORDER_NOT_FOUND', 'The order does not exist.');
  if (order.status !== 'paid') throw new h.HttpError(409, 'ORDER_NOT_REFUNDABLE', 'Only paid orders can be refunded.');
  let external;
  if (order.payment_provider === 'paypal') {
    if (!order.paypal_capture_id) throw new h.HttpError(409, 'PAYMENT_REFERENCE_MISSING', 'The PayPal capture reference is missing.');
    external = await paypalApi(env, h, `/v2/payments/captures/${encodeURIComponent(order.paypal_capture_id)}/refund`, {
      method: 'POST', body: {}, requestId: paypalRequestId('refund', order.id)
    });
    if (!['COMPLETED', 'PENDING'].includes(external.status)) throw new h.HttpError(502, 'REFUND_NOT_CONFIRMED', 'PayPal did not confirm the refund.');
  } else if (order.payment_provider === 'stripe') {
    if (!order.stripe_payment_intent_id) throw new h.HttpError(409, 'PAYMENT_REFERENCE_MISSING', 'The Stripe payment reference is missing.');
    external = await stripeApi(env, h, 'POST', '/v1/refunds', { payment_intent: order.stripe_payment_intent_id }, `consilium-refund-${order.id}`);
    if (!['succeeded', 'pending'].includes(external.status)) throw new h.HttpError(502, 'REFUND_NOT_CONFIRMED', 'Stripe did not confirm the refund.');
  } else throw new h.HttpError(409, 'UNKNOWN_PAYMENT_PROVIDER', 'The payment provider for this order is not supported.');

  const status = external.status === 'COMPLETED' || external.status === 'succeeded' ? 'refunded' : 'refund_pending';
  await env.DB.prepare('UPDATE orders SET status = ?, download_token_hash = NULL, updated_at = ? WHERE id = ? AND status = \'paid\'')
    .bind(status, nowIso(), order.id).run();
  await env.DB.prepare('UPDATE payment_attempts SET status = ?, updated_at = ? WHERE order_id = ?')
    .bind(status, nowIso(), order.id).run();
  return h.jsonResponse(request, env, { ok: true, status, reference });
}

export async function handlePaymentRoutes(request, env, url, path, method, h) {
  if (path === '/api/checkout/config' && method === 'GET') {
    await h.enforceRateLimit(request, env, 'checkout-config', 60, 60);
    const sku = h.cleanText(url.searchParams.get('template'), 40);
    const product = sku ? await env.DB.prepare('SELECT sku, title, price_minor, currency, active, version FROM commerce_products WHERE sku = ? AND active = TRUE').bind(sku).first() : null;
    const paypalConfigured = Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID && ['sandbox', 'live'].includes(env.PAYPAL_ENV));
    const stripeConfigured = Boolean(env.STRIPE_MERCHANT_ELIGIBLE === 'true' && env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_WEBHOOK_SECRET);
    return h.jsonResponse(request, env, {
      ok: true, configured: paypalConfigured || stripeConfigured,
      paypalConfigured, paypalClientId: paypalConfigured ? env.PAYPAL_CLIENT_ID : null,
      paypalSdkUrl: env.PAYPAL_ENV === 'sandbox' ? 'https://www.sandbox.paypal.com/web-sdk/v6/core' : 'https://www.paypal.com/web-sdk/v6/core',
      paypalEnvironment: env.PAYPAL_ENV, paypalMerchantCountry: env.PAYPAL_MERCHANT_COUNTRY || 'MA',
      paypalApplePayEnabled: env.PAYPAL_ENABLE_APPLE_PAY === 'true', paypalGooglePayEnabled: env.PAYPAL_ENABLE_GOOGLE_PAY === 'true',
      stripeConfigured, publishableKey: stripeConfigured ? env.STRIPE_PUBLISHABLE_KEY : null,
      product: product ? { sku: product.sku, title: product.title, amount: Number(product.price_minor), currency: String(product.currency).toLowerCase(), version: product.version } : null,
      amount: product ? Number(product.price_minor) : null,
      currency: product ? String(product.currency).toLowerCase() : null
    });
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
  if (path === '/api/checkout/intent' && method === 'POST') {
    h.assertAllowedOrigin(request, env, true);
    await h.enforceRateLimit(request, env, 'checkout-intent', 12, 60 * 60);
    return createStripeIntent(request, env, h);
  }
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
  if (path === '/api/webhooks/paypal' && method === 'POST') return paypalWebhook(request, env, h);
  return null;
}

export async function listOrders(request, env, url, h) {
  const limit = h.clampInteger(url.searchParams.get('limit'), 1, 100, 50);
  const rows = await env.DB.prepare(
    `SELECT reference, template_id, status, amount_cents, currency, full_name, email, company, country,
            payment_provider, payment_method, stripe_payment_intent_id, paypal_order_id, paypal_capture_id,
            created_at, paid_at, download_count
     FROM orders ORDER BY created_at DESC LIMIT ?`
  ).bind(limit).all();
  const total = await env.DB.prepare('SELECT COUNT(*) AS total FROM orders').first();
  return h.jsonResponse(request, env, { ok: true, orders: rows.results || [], total: Number(total && total.total) || 0 });
}
