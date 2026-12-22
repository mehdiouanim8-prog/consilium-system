import crypto from 'node:crypto';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const now = () => new Date().toISOString();
const id = (bytes = 24) => crypto.randomBytes(bytes).toString('hex');
const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const safeEqual = (a, b) => { const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const money = (minor, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(minor / 100);

function requireValue(value, label, max = 180) {
  const result = String(value || '').trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
  if (!result) throw Object.assign(new Error(`${label} is required.`), { status: 400, code: 'MISSING_FIELD' });
  return result;
}
function validEmail(value) {
  const email = requireValue(value, 'Email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw Object.assign(new Error('Enter a valid email address.'), { status: 400, code: 'INVALID_EMAIL' });
  return email;
}
function appUrl(env, path) {
  const base = String(env.APP_ORIGIN || '').replace(/\/$/, '');
  if (!/^https:\/\//i.test(base)) throw Object.assign(new Error('APP_ORIGIN must be configured with the production HTTPS origin.'), { status: 503, code: 'APP_ORIGIN_MISSING' });
  return `${base}/${path.replace(/^\//, '')}`;
}
async function bodyJson(request, helpers) { return helpers.readJson(request); }
async function providerFetch(url, options, label) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { throw new Error(`${label} returned an unreadable response.`); }
  if (!response.ok) {
    const error = new Error(`${label} request failed (${response.status}).`);
    error.providerStatus = response.status;
    error.providerCode = data.code || data.name || data.error || 'PROVIDER_ERROR';
    throw error;
  }
  return data;
}

async function paypalToken(env) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw Object.assign(new Error('PayPal is not configured.'), { status: 503, code: 'PAYPAL_UNAVAILABLE' });
  const host = env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const auth = Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64');
  const result = await providerFetch(`${host}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' }, 'PayPal authentication');
  return { token: result.access_token, host };
}
async function paypalRequest(env, path, method, payload, requestId = id(16)) {
  const { token, host } = await paypalToken(env);
  return providerFetch(`${host}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'PayPal-Request-Id': requestId }, ...(payload ? { body: JSON.stringify(payload) } : {}) }, 'PayPal');
}
async function stripeRequest(env, path, method, params, requestId) {
  if (!env.STRIPE_SECRET_KEY || env.STRIPE_MERCHANT_ELIGIBLE !== 'true') throw Object.assign(new Error('Card and wallet payments are not enabled for this merchant account.'), { status: 503, code: 'STRIPE_UNAVAILABLE' });
  const body = params ? new URLSearchParams(params) : undefined;
  return providerFetch(`https://api.stripe.com${path}`, { method, headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(requestId ? { 'Idempotency-Key': requestId } : {}), ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(body ? { body } : {}) }, 'Stripe');
}

async function getProduct(env, sku) {
  return env.DB.prepare('SELECT sku, title, active, price_minor, currency, deliverable_id, version FROM commerce_products WHERE sku = ? AND active = TRUE').bind(sku).first();
}
async function getOrder(env, reference) {
  return env.DB.prepare('SELECT * FROM orders WHERE reference = ?').bind(reference).first();
}
async function createOrder(request, env, helpers) {
  const input = await bodyJson(request, helpers);
  const sku = requireValue(input.sku, 'Product', 30);
  const product = await getProduct(env, sku);
  if (!product) throw Object.assign(new Error('This website template is not available for purchase.'), { status: 404, code: 'PRODUCT_UNAVAILABLE' });
  const provider = String(input.provider || '').toLowerCase();
  if (!['stripe', 'paypal'].includes(provider)) throw Object.assign(new Error('Select a supported payment provider.'), { status: 400, code: 'INVALID_PROVIDER' });
  if (provider === 'stripe' && !(env.STRIPE_MERCHANT_ELIGIBLE === 'true' && env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_WEBHOOK_SECRET)) throw Object.assign(new Error('Card and wallet checkout is not currently available.'), { status: 503, code: 'STRIPE_UNAVAILABLE' });
  if (provider === 'paypal' && !(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID && ['sandbox', 'live'].includes(env.PAYPAL_ENV))) throw Object.assign(new Error('PayPal checkout is not currently available.'), { status: 503, code: 'PAYPAL_UNAVAILABLE' });
  const fullName = requireValue(input.fullName, 'Full name', 120);
  const email = validEmail(input.email);
  const company = String(input.company || '').trim().slice(0, 120);
  const country = String(input.country || '').trim().toUpperCase().slice(0, 2);
  const idem = requireValue(request.headers.get('Idempotency-Key') || input.idempotencyKey, 'Idempotency key', 100);
  if (!/^[A-Za-z0-9._:-]{12,100}$/.test(idem)) throw Object.assign(new Error('The checkout request key is invalid. Refresh and try again.'), { status: 400, code: 'INVALID_IDEMPOTENCY_KEY' });
  const prior = await env.DB.prepare('SELECT * FROM orders WHERE idempotency_key = ?').bind(idem).first();
  if (prior) {
    if (prior.email !== email || prior.template_id !== sku || prior.payment_provider !== provider) throw Object.assign(new Error('This checkout key has already been used for a different order.'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
    return json({ ok: true, reference: prior.reference, status: prior.status, reused: true, message: 'An order already exists for this checkout request. Refresh checkout to continue.' }, 200);
  }
  const orderId = crypto.randomUUID();
  const reference = `CNS-${new Date().getUTCFullYear()}-${id(5).toUpperCase()}`;
  const claim = id(32);
  const timestamp = now();
  await env.DB.prepare(`INSERT INTO orders
    (id, reference, idempotency_key, template_id, amount_cents, currency, status, full_name, email, company, country, created_at, updated_at, payment_provider, claim_token_hash, deliverable_id, product_title)
    VALUES (?, ?, ?, ?, ?, ?, 'awaiting_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(orderId, reference, idem, sku, product.price_minor, product.currency, fullName, email, company, country, timestamp, timestamp, provider, hash(claim), product.deliverable_id, product.title).run();
  try {
    if (provider === 'stripe') {
      const session = await stripeRequest(env, '/v1/checkout/sessions', 'POST', {
        mode: 'payment', success_url: `${appUrl(env, 'order.html')}?ref=${encodeURIComponent(reference)}&claim=${encodeURIComponent(claim)}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl(env, 'checkout.html')}?template=${encodeURIComponent(sku)}&cancelled=1`,
        customer_email: email, client_reference_id: orderId,
        'metadata[order_id]': orderId, 'metadata[reference]': reference, 'metadata[sku]': sku,
        'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': product.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(product.price_minor), 'line_items[0][price_data][product_data][name]': product.title,
        'line_items[0][price_data][product_data][description]': 'Digital website template licence and files'
      }, `consilium-${hash(idem).slice(0, 32)}`);
      await env.DB.prepare('UPDATE orders SET provider_session_id = ?, updated_at = ? WHERE id = ?').bind(session.id, now(), orderId).run();
      return json({ ok: true, provider, reference, claim, checkoutUrl: session.url, amount: product.price_minor, currency: product.currency });
    }
    const paypalOrder = await paypalRequest(env, '/v2/checkout/orders', 'POST', {
      intent: 'CAPTURE', purchase_units: [{ reference_id: orderId, custom_id: orderId, invoice_id: reference,
        description: product.title, amount: { currency_code: product.currency, value: (product.price_minor / 100).toFixed(2) } }],
      payment_source: { paypal: { experience_context: { brand_name: 'CONSILIUM', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', return_url: `${appUrl(env, 'order.html')}?ref=${encodeURIComponent(reference)}&claim=${encodeURIComponent(claim)}`, cancel_url: `${appUrl(env, 'checkout.html')}?template=${encodeURIComponent(sku)}&cancelled=1` } } }
    }, `consilium-${hash(idem).slice(0, 32)}`);
    await env.DB.prepare('UPDATE orders SET provider_order_id = ?, updated_at = ? WHERE id = ?').bind(paypalOrder.id, now(), orderId).run();
    return json({ ok: true, provider, reference, claim, paypalOrderId: paypalOrder.id, amount: product.price_minor, currency: product.currency });
  } catch (error) {
    await env.DB.prepare("UPDATE orders SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'awaiting_payment'").bind(now(), orderId).run().catch(() => {});
    throw error;
  }
}

// ---- Receipt e-mail and re-usable download ("access") link ------------------------------------
// Best effort: an e-mail problem never blocks or fails a payment. Uses the same providers as the application e-mails.
const OWNER_NOTIFY_DEFAULT = 'consilium.consultinghq@gmail.com';
const ACCESS_LINK_DAYS = 90;
const RESEND_COOLDOWN_MS = 10 * 60 * 1000;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function mailProvider(env) {
  if (env.BREVO_API_KEY && env.BREVO_FROM_EMAIL) return 'brevo';
  if (env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) return 'resend';
  return null;
}
async function sendMail(env, message) {
  const provider = mailProvider(env);
  if (!provider) return false;
  let response;
  if (provider === 'brevo') {
    response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: { email: env.BREVO_FROM_EMAIL, name: env.BREVO_FROM_NAME || 'Consilium' }, to: [{ email: message.to }], subject: message.subject, htmlContent: message.html, textContent: message.text }),
      signal: AbortSignal.timeout(12000)
    });
  } else {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.RESEND_FROM_EMAIL, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
      signal: AbortSignal.timeout(12000)
    });
  }
  if (!response.ok) throw new Error(`mail provider answered ${response.status}`);
  return true;
}
const moneyText = (order) => `${(Number(order.amount_cents) / 100).toFixed(2)} ${order.currency}`;
function receiptMessage(env, order, accessToken) {
  const link = `${appUrl(env, 'order.html')}?ref=${encodeURIComponent(order.reference)}&access=${encodeURIComponent(accessToken)}`;
  const title = order.product_title || order.template_id;
  const text = `Thank you for your purchase from Consilium.\n\nOrder: ${order.reference}\nWebsite: ${title}\nAmount: ${moneyText(order)}\n\nDownload your website files here:\n${link}\n\nKeep this email: the link lets you download again for ${ACCESS_LINK_DAYS} days. Do not share it.\nQuestions? Reply to this email or write to ${OWNER_NOTIFY_DEFAULT}.\n\nConsilium`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#020212"><h2 style="font-weight:500">Thank you for your purchase.</h2><p>Order <b>${escapeHtml(order.reference)}</b><br>${escapeHtml(title)}<br>${escapeHtml(moneyText(order))}</p><p><a href="${escapeHtml(link)}" style="display:inline-block;background:#020212;color:#fff;padding:14px 26px;text-decoration:none;border-radius:999px">Download your website</a></p><p style="font-size:13px;color:#555">Keep this email: the link lets you download again for ${ACCESS_LINK_DAYS} days. Do not share it.<br>Questions? Write to ${escapeHtml(OWNER_NOTIFY_DEFAULT)}.</p></div>`;
  return { to: order.email, subject: `Your Consilium website is ready (${order.reference})`, text, html };
}
async function newAccessLink(env, order) {
  const accessToken = id(32);
  await env.DB.prepare('UPDATE orders SET access_token_hash = ?, access_sent_at = ?, updated_at = ? WHERE id = ? AND status = \'paid\'').bind(hash(accessToken), now(), now(), order.id).run();
  return accessToken;
}
async function notifyPaid(env, order) {
  try {
    if (!mailProvider(env)) { console.warn('NOTICE: no e-mail provider configured; the buyer receives no receipt or download link by e-mail.'); return; }
    const claimed = await env.DB.prepare("UPDATE orders SET receipt_sent_at = ? WHERE id = ? AND receipt_sent_at IS NULL").bind(now(), order.id).run();
    if (!claimed.meta.changes) return; // already sent: exactly one receipt per order
    try {
      const fresh = (await getOrder(env, order.reference)) || order;
      const accessToken = await newAccessLink(env, fresh);
      await sendMail(env, receiptMessage(env, fresh, accessToken));
      await sendMail(env, { to: env.ORDER_NOTIFY_EMAIL || OWNER_NOTIFY_DEFAULT, subject: `New sale: ${fresh.product_title || fresh.template_id} (${moneyText(fresh)})`, text: `Order ${fresh.reference}\nBuyer: ${fresh.full_name} <${fresh.email}>\nCompany: ${fresh.company || '-'}\nCountry: ${fresh.country || '-'}\nProvider: ${fresh.payment_provider}\nAmount: ${moneyText(fresh)}`, html: `<p>Order <b>${escapeHtml(fresh.reference)}</b><br>Buyer: ${escapeHtml(fresh.full_name)} &lt;${escapeHtml(fresh.email)}&gt;<br>Company: ${escapeHtml(fresh.company || '-')}<br>Country: ${escapeHtml(fresh.country || '-')}<br>Provider: ${escapeHtml(fresh.payment_provider)}<br>Amount: ${escapeHtml(moneyText(fresh))}</p>` }).catch((e) => console.error('Owner sale notification failed:', e.message));
    } catch (error) {
      console.error('Receipt e-mail failed:', error.message);
      await env.DB.prepare('UPDATE orders SET receipt_sent_at = NULL WHERE id = ?').bind(order.id).run().catch(() => {}); // allow a later retry
    }
  } catch (error) { console.error('Receipt step failed:', error.message); }
}

async function markPaid(env, order, provider, providerRef, captureRef = null) {
  if (!order || order.status === 'refunded' || order.status === 'failed') return false;
  const field = provider === 'stripe' ? 'stripe_payment_intent_id' : 'provider_order_id';
  const result = await env.DB.prepare(`UPDATE orders SET status = 'paid', payment_provider = ?, ${field} = COALESCE(${field}, ?), provider_capture_id = COALESCE(provider_capture_id, ?), paid_at = COALESCE(paid_at, ?), updated_at = ? WHERE id = ? AND status NOT IN ('refunded', 'disputed', 'refund_pending')`)
    .bind(provider, providerRef || null, captureRef, now(), now(), order.id).run();
  if (result.meta.changes > 0) void notifyPaid(env, order);
  return result.meta.changes > 0;
}
async function capturePaypal(request, env, helpers) {
  const input = await bodyJson(request, helpers);
  const paypalOrderId = requireValue(input.orderID, 'PayPal order', 100);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE payment_provider = 'paypal' AND provider_order_id = ?").bind(paypalOrderId).first();
  if (!order) throw Object.assign(new Error('The PayPal order could not be found.'), { status: 404, code: 'ORDER_NOT_FOUND' });
  if (order.status === 'paid') return json({ ok: true, status: 'paid', reference: order.reference });
  if (order.status !== 'awaiting_payment') throw Object.assign(new Error('This order cannot be captured.'), { status: 409, code: 'ORDER_NOT_PAYABLE' });
  const result = await paypalRequest(env, `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, 'POST', {}, `consilium-capture-${hash(order.id).slice(0, 28)}`);
  const capture = result.purchase_units?.[0]?.payments?.captures?.[0];
  const amount = capture?.amount;
  if (result.status !== 'COMPLETED' || !capture || amount?.currency_code !== order.currency || Math.round(Number(amount.value) * 100) !== Number(order.amount_cents) || result.purchase_units?.[0]?.custom_id !== order.id || capture.status !== 'COMPLETED') {
    throw Object.assign(new Error('PayPal did not confirm the expected amount and order.'), { status: 409, code: 'PAYMENT_NOT_CONFIRMED' });
  }
  await markPaid(env, order, 'paypal', paypalOrderId, capture.id);
  return json({ ok: true, status: 'paid', reference: order.reference });
}

async function claimOrder(request, env, helpers) {
  const input = await bodyJson(request, helpers);
  const reference = requireValue(input.reference, 'Order reference', 40);
  const claim = requireValue(input.claim, 'Order claim', 100);
  const order = await getOrder(env, reference);
  if (!order || !order.claim_token_hash || !safeEqual(hash(claim), order.claim_token_hash)) throw Object.assign(new Error('The order claim could not be verified.'), { status: 403, code: 'INVALID_ORDER_CLAIM' });
  if (order.status !== 'paid' && order.payment_provider === 'stripe' && input.session_id && input.session_id === order.provider_session_id) {
    const session = await stripeRequest(env, `/v1/checkout/sessions/${encodeURIComponent(input.session_id)}`, 'GET');
    if (session.payment_status === 'paid' && session.status === 'complete' && session.metadata?.order_id === order.id && Number(session.amount_total) === Number(order.amount_cents) && String(session.currency).toUpperCase() === order.currency) {
      await markPaid(env, order, 'stripe', session.payment_intent || null);
      order.status = 'paid';
    }
  }
  if (order.status !== 'paid' && order.payment_provider === 'paypal' && input.paypal_order_id && input.paypal_order_id === order.provider_order_id) {
    const captured = await paypalRequest(env, `/v2/checkout/orders/${encodeURIComponent(input.paypal_order_id)}/capture`, 'POST', {}, `consilium-capture-${hash(order.id).slice(0, 28)}`);
    const capture = captured.purchase_units?.[0]?.payments?.captures?.[0];
    if (captured.status === 'COMPLETED' && capture?.status === 'COMPLETED' && captured.purchase_units?.[0]?.custom_id === order.id && capture.amount?.currency_code === order.currency && Math.round(Number(capture.amount.value) * 100) === Number(order.amount_cents)) {
      await markPaid(env, order, 'paypal', input.paypal_order_id, capture.id);
      order.status = 'paid';
    }
  }
  if (order.status !== 'paid') return json({ ok: true, status: order.status === 'awaiting_payment' ? 'processing' : order.status, message: 'Payment is still being confirmed.' });
  const downloadToken = id(32);
  const expiry = new Date(Date.now() + 7 * 86400000).toISOString();
  await env.DB.prepare('UPDATE orders SET download_token_hash = ?, download_expires_at = ?, updated_at = ? WHERE id = ?').bind(hash(downloadToken), expiry, now(), order.id).run();
  return json({ ok: true, status: 'paid', reference: order.reference, template: order.product_title || order.template_id, downloadUrl: `/api/orders/download?token=${encodeURIComponent(downloadToken)}` });
}
async function accessOrder(request, env, helpers) {
  const input = await bodyJson(request, helpers);
  const reference = requireValue(input.reference, 'Order reference', 40);
  const access = requireValue(input.access, 'Access link', 100);
  const denied = Object.assign(new Error('This link is not valid or has expired. You can request a new one below.'), { status: 403, code: 'INVALID_ACCESS_LINK' });
  const order = await getOrder(env, reference);
  if (!order || order.status !== 'paid' || !order.access_token_hash || !safeEqual(hash(access), order.access_token_hash)) throw denied;
  if (Date.now() - Date.parse(order.access_sent_at || 0) > ACCESS_LINK_DAYS * 86400000) throw denied;
  const downloadToken = id(32);
  const expiry = new Date(Date.now() + 7 * 86400000).toISOString();
  await env.DB.prepare("UPDATE orders SET download_token_hash = ?, download_expires_at = ?, download_count = 0, updated_at = ? WHERE id = ? AND status = 'paid'").bind(hash(downloadToken), expiry, now(), order.id).run();
  return json({ ok: true, status: 'paid', reference: order.reference, template: order.product_title || order.template_id, downloadUrl: `/api/orders/download?token=${encodeURIComponent(downloadToken)}` });
}
// "Lost your link?" The answer is always the same so nobody can discover which e-mails have bought something.
async function resendAccess(request, env, helpers) {
  const input = await bodyJson(request, helpers);
  const email = String(input.email || '').trim().toLowerCase().slice(0, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(new Error('Enter the email address used for the order.'), { status: 400, code: 'INVALID_EMAIL' });
  const reference = String(input.reference || '').trim().slice(0, 40);
  try {
    if (mailProvider(env)) {
      const rows = (await env.DB.prepare("SELECT * FROM orders WHERE lower(email) = ? AND status = 'paid' ORDER BY paid_at DESC LIMIT 3").bind(email).all()).results || [];
      for (const order of rows) {
        if (reference && order.reference !== reference) continue;
        if (order.access_sent_at && Date.now() - Date.parse(order.access_sent_at) < RESEND_COOLDOWN_MS) continue;
        const accessToken = await newAccessLink(env, order);
        await sendMail(env, receiptMessage(env, order, accessToken));
      }
    }
  } catch (error) { console.error('Resend failed:', error.message); }
  return json({ ok: true });
}
async function downloadOrder(request, env, url) {
  const token = url.searchParams.get('token') || '';
  if (!/^[a-f0-9]{64}$/.test(token)) throw Object.assign(new Error('The download link is invalid or expired.'), { status: 404, code: 'DOWNLOAD_NOT_FOUND' });
  const order = await env.DB.prepare("SELECT * FROM orders WHERE download_token_hash = ? AND status = 'paid'").bind(hash(token)).first();
  if (!order || !order.download_expires_at || new Date(order.download_expires_at).getTime() < Date.now() || Number(order.download_count) >= 5) throw Object.assign(new Error('The download link is invalid, expired or has reached its download limit.'), { status: 410, code: 'DOWNLOAD_EXPIRED' });
  const file = await env.readDeliverable(order.deliverable_id || order.template_id);
  if (!file) throw Object.assign(new Error('The purchased website file is temporarily unavailable. Contact Consilium with your order reference.'), { status: 503, code: 'DELIVERY_UNAVAILABLE' });
  const consumed = await env.DB.prepare("UPDATE orders SET download_count = download_count + 1, updated_at = ? WHERE id = ? AND download_count < 5 AND status = 'paid'").bind(now(), order.id).run();
  if (!consumed.meta.changes) throw Object.assign(new Error('The download link has reached its limit.'), { status: 410, code: 'DOWNLOAD_LIMIT_REACHED' });
  return new Response(file, { status: 200, headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="consilium-${order.template_id}.zip"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export function verifyStripeSignature(raw, header, secret) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((part) => part.split('=').map((v) => v.trim())).filter((p) => p.length === 2));
  const timestamp = Number(parts.t);
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300 || !parts.v1) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return safeEqual(expected, parts.v1);
}
async function stripeWebhook(request, env) {
  const raw = await request.text();
  if (raw.length > 1024 * 1024) return json({ ok: false }, 413);
  if (!verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET)) return json({ ok: false, error: 'Invalid signature' }, 400);
  const event = JSON.parse(raw);
  const inserted = await env.DB.prepare('INSERT INTO payment_events (id, provider, event_type, received_at, payload_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').bind(event.id, 'stripe', event.type, now(), JSON.stringify({ object_id: event.data?.object?.id || null })).run();
  if (!inserted.meta.changes) return json({ received: true, duplicate: true });
  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data?.object;
      if (session?.payment_status === 'paid' && session.metadata?.order_id) {
        const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(session.metadata.order_id).first();
        if (order && Number(session.amount_total) === Number(order.amount_cents) && String(session.currency).toUpperCase() === order.currency && session.id === order.provider_session_id) await markPaid(env, order, 'stripe', session.payment_intent || null);
      }
    }
    if (event.type === 'charge.refunded') {
      const charge = event.data?.object;
      const pi = charge?.payment_intent;
      if (pi) await env.DB.prepare("UPDATE orders SET status = 'refunded', refunded_at = ?, download_token_hash = NULL, updated_at = ? WHERE stripe_payment_intent_id = ?").bind(now(), now(), pi).run();
    }
    if (event.type === 'charge.dispute.created') {
      const charge = event.data?.object;
      if (charge?.payment_intent) await env.DB.prepare("UPDATE orders SET status = 'disputed', download_token_hash = NULL, updated_at = ? WHERE stripe_payment_intent_id = ?").bind(now(), charge.payment_intent).run();
    }
  } catch (error) {
    await env.DB.prepare('DELETE FROM payment_events WHERE id = ?').bind(event.id).run().catch(() => {});
    throw error;
  }
  return json({ received: true });
}
async function paypalWebhook(request, env) {
  const event = await request.json();
  if (!env.PAYPAL_WEBHOOK_ID) return json({ ok: false }, 503);
  const auth = await paypalToken(env);
  const verification = await providerFetch(`${auth.host}/v1/notifications/verify-webhook-signature`, { method: 'POST', headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ auth_algo: request.headers.get('paypal-auth-algo'), cert_url: request.headers.get('paypal-cert-url'), transmission_id: request.headers.get('paypal-transmission-id'), transmission_sig: request.headers.get('paypal-transmission-sig'), transmission_time: request.headers.get('paypal-transmission-time'), webhook_id: env.PAYPAL_WEBHOOK_ID, webhook_event: event }) }, 'PayPal webhook verification');
  if (verification.verification_status !== 'SUCCESS') return json({ ok: false, error: 'Invalid webhook signature' }, 400);
  const inserted = await env.DB.prepare('INSERT INTO payment_events (id, provider, event_type, received_at, payload_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').bind(event.id, 'paypal', event.event_type, now(), JSON.stringify({ resource_id: event.resource?.id || null })).run();
  if (!inserted.meta.changes) return json({ received: true, duplicate: true });
  try {
    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const capture = event.resource;
      const orderId = capture?.supplementary_data?.related_ids?.order_id;
      if (orderId) {
        const order = await env.DB.prepare("SELECT * FROM orders WHERE payment_provider = 'paypal' AND provider_order_id = ?").bind(orderId).first();
        if (order && capture.status === 'COMPLETED' && capture.amount?.currency_code === order.currency && Math.round(Number(capture.amount.value) * 100) === Number(order.amount_cents)) await markPaid(env, order, 'paypal', orderId, capture.id);
      }
    }
    if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED') {
      const captureId = event.resource?.id;
      if (captureId) await env.DB.prepare("UPDATE orders SET status = 'refunded', refunded_at = ?, updated_at = ?, download_token_hash = NULL WHERE provider_capture_id = ?").bind(now(), now(), captureId).run();
    }
  } catch (error) {
    await env.DB.prepare('DELETE FROM payment_events WHERE id = ?').bind(event.id).run().catch(() => {});
    throw error;
  }
  return json({ received: true });
}

export async function handlePaymentRoutes(request, env, url, path, method, helpers) {
  if (path === '/api/checkout/config' && method === 'GET') return json({ ok: true, stripe: Boolean(env.STRIPE_MERCHANT_ELIGIBLE === 'true' && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET), paypal: Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID), stripePublishableKey: env.STRIPE_PUBLISHABLE_KEY || '', paypalClientId: env.PAYPAL_CLIENT_ID || '', paypalEnvironment: env.PAYPAL_ENV || 'sandbox' });
  if (path === '/api/products' && method === 'GET') {
    const result = await env.DB.prepare('SELECT sku, title, price_minor, currency FROM commerce_products WHERE active = TRUE ORDER BY title').all();
    return json({ ok: true, products: result.results || [] });
  }
  if (path === '/api/orders' && method === 'POST') {
    await helpers.assertAllowedOrigin(request, env, true);
    await helpers.enforceRateLimit(request, env, 'checkout-create', 8, 60 * 60);
    return createOrder(request, env, helpers);
  }
  if (path === '/api/payments/paypal/capture-order' && method === 'POST') {
    await helpers.assertAllowedOrigin(request, env, true);
    await helpers.enforceRateLimit(request, env, 'paypal-capture', 10, 60 * 60);
    return capturePaypal(request, env, helpers);
  }
  if (path === '/api/orders/claim' && method === 'POST') {
    await helpers.assertAllowedOrigin(request, env, false);
    await helpers.enforceRateLimit(request, env, 'order-claim', 20, 60 * 60);
    return claimOrder(request, env, helpers);
  }
  if (path === '/api/orders/access' && method === 'POST') {
    await helpers.assertAllowedOrigin(request, env, false);
    await helpers.enforceRateLimit(request, env, 'order-access', 20, 60 * 60);
    return accessOrder(request, env, helpers);
  }
  if (path === '/api/orders/resend' && method === 'POST') {
    await helpers.assertAllowedOrigin(request, env, true);
    await helpers.enforceRateLimit(request, env, 'order-resend', 5, 60 * 60);
    return resendAccess(request, env, helpers);
  }
  if (path === '/api/orders/download' && method === 'GET') {
    await helpers.enforceRateLimit(request, env, 'order-download', 10, 60 * 60);
    return downloadOrder(request, env, url);
  }
  if (path === '/api/webhooks/stripe' && method === 'POST') return stripeWebhook(request, env);
  if (path === '/api/webhooks/paypal' && method === 'POST') return paypalWebhook(request, env);
  return null;
}


export async function reconcileOrder(env, reference, helpers) {
  const order = await getOrder(env, reference);
  if (!order) throw new helpers.HttpError(404, 'ORDER_NOT_FOUND', 'The order could not be found.');
  if (order.status === 'refunded' || order.status === 'disputed') return json({ ok: true, reference, status: order.status, changed: false });
  let verified = false;
  if (order.payment_provider === 'stripe' && order.provider_session_id) {
    const session = await stripeRequest(env, `/v1/checkout/sessions/${encodeURIComponent(order.provider_session_id)}`, 'GET');
    if (session.metadata?.order_id !== order.id || Number(session.amount_total) !== Number(order.amount_cents) || String(session.currency).toUpperCase() !== order.currency) {
      throw new helpers.HttpError(409, 'PROVIDER_MISMATCH', 'The Stripe session does not match the stored order.');
    }
    if (session.payment_status === 'paid' && session.status === 'complete') {
      verified = await markPaid(env, order, 'stripe', session.payment_intent || null);
    } else if (session.status === 'expired' && order.status === 'awaiting_payment') {
      await env.DB.prepare("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'awaiting_payment'").bind(now(), order.id).run();
    }
  } else if (order.payment_provider === 'paypal' && order.provider_order_id) {
    const details = await paypalRequest(env, `/v2/checkout/orders/${encodeURIComponent(order.provider_order_id)}`, 'GET');
    const unit = details.purchase_units?.[0];
    const capture = unit?.payments?.captures?.[0];
    if (unit?.custom_id !== order.id || unit?.amount?.currency_code !== order.currency || Math.round(Number(unit?.amount?.value) * 100) !== Number(order.amount_cents)) {
      throw new helpers.HttpError(409, 'PROVIDER_MISMATCH', 'The PayPal order does not match the stored order.');
    }
    if (details.status === 'COMPLETED' && capture?.status === 'COMPLETED' && capture.amount?.currency_code === order.currency && Math.round(Number(capture.amount.value) * 100) === Number(order.amount_cents)) {
      verified = await markPaid(env, order, 'paypal', order.provider_order_id, capture.id);
    }
  }
  const latest = await getOrder(env, reference);
  return json({ ok: true, reference, status: latest.status, changed: verified });
}

export async function listOrders(request, env, url, helpers) {
  const page = helpers.clampInteger(url.searchParams.get('page'), 1, 100000, 1);
  const limit = helpers.clampInteger(url.searchParams.get('limit'), 1, 100, 25);
  const offset = (page - 1) * limit;
  const rows = await env.DB.prepare(`SELECT id, reference, template_id, product_title, amount_cents, currency, status, payment_provider, payment_provider AS payment_method, provider_order_id, provider_order_id AS paypal_order_id, provider_session_id, provider_capture_id, provider_capture_id AS paypal_capture_id, stripe_payment_intent_id, full_name, email, company, country, created_at, paid_at, refunded_at, download_count FROM orders ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(limit, offset).all();
  const count = await env.DB.prepare('SELECT COUNT(*) AS total FROM orders').first();
  return new Response(JSON.stringify({ ok: true, orders: rows.results || [], total: Number(count?.total || 0), page, limit }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
export async function refundOrder(request, env, reference, helpers) {
  const order = await getOrder(env, reference);
  if (!order) throw new helpers.HttpError(404, 'ORDER_NOT_FOUND', 'The order could not be found.');
  if (order.status !== 'paid') throw new helpers.HttpError(409, 'ORDER_NOT_REFUNDABLE', 'Only paid orders can be refunded.');
  try {
    let refundStatus = 'refunded';
    if (order.payment_provider === 'stripe') {
      if (!order.stripe_payment_intent_id) throw new Error('Stripe payment reference is missing.');
      const result = await stripeRequest(env, '/v1/refunds', 'POST', { payment_intent: order.stripe_payment_intent_id, reason: 'requested_by_customer' }, `consilium-refund-${hash(order.id).slice(0, 28)}`);
      refundStatus = result.status === 'succeeded' ? 'refunded' : 'refund_pending';
      await env.DB.prepare("UPDATE orders SET status = ?, refund_id = ?, refunded_at = ?, download_token_hash = NULL, updated_at = ? WHERE id = ?").bind(refundStatus, result.id, refundStatus === 'refunded' ? now() : null, now(), order.id).run();
    } else {
      if (!order.provider_capture_id) throw new Error('PayPal capture reference is missing.');
      const result = await paypalRequest(env, `/v2/payments/captures/${encodeURIComponent(order.provider_capture_id)}/refund`, 'POST', {}, `consilium-refund-${hash(order.id).slice(0, 28)}`);
      if (!['COMPLETED', 'PENDING'].includes(result.status)) throw new Error('PayPal did not accept the refund.');
      refundStatus = result.status === 'COMPLETED' ? 'refunded' : 'refund_pending';
      await env.DB.prepare("UPDATE orders SET status = ?, refund_id = ?, refunded_at = ?, download_token_hash = NULL, updated_at = ? WHERE id = ?").bind(refundStatus, result.id, refundStatus === 'refunded' ? now() : null, now(), order.id).run();
    }
    return new Response(JSON.stringify({ ok: true, status: refundStatus, reference }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  } catch (error) { throw new helpers.HttpError(502, 'REFUND_FAILED', 'The provider could not complete the refund. Check the provider dashboard before retrying.'); }
}
