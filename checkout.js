(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search), sku = params.get('template') || '';
  var product = null, config = null, paypalReady = false, busy = false;
  var currencyFormat = function (minor, currency) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency }).format(minor / 100); };
  function error(message) { $('checkout-error').textContent = message; $('checkout-error').hidden = false; }
  function clearError() { $('checkout-error').hidden = true; $('checkout-error').textContent = ''; }
  function selectedProvider() { var selected = document.querySelector('input[name="provider"]:checked'); return selected ? selected.value : ''; }
  function customer() {
    var name = $('full-name').value.trim(), email = $('email').value.trim();
    if (!name || !email || !$('terms').checked) throw new Error('Enter your name and email address, and accept the terms to continue.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error('Enter a valid email address.');
    return { fullName: name, email: email, company: $('company').value.trim(), country: $('country').value.trim().toUpperCase().slice(0, 2) };
  }
  function checkoutPayload(provider) {
    var key = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'cns-' + Date.now() + '-' + Math.random().toString(16).slice(2);
    return Object.assign({ sku: sku, provider: provider, idempotencyKey: key }, customer());
  }
  async function createOrder(provider) {
    var payload = checkoutPayload(provider);
    var response = await fetch('/api/orders', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': payload.idempotencyKey }, body: JSON.stringify(payload) });
    var data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.message || 'The order could not be created.');
    return data;
  }
  function loadPayPal() {
    if (paypalReady || !config.paypal || !window.paypal) return;
    paypalReady = true;
    $('paypal-button-container').hidden = selectedProvider() !== 'paypal';
    window.paypal.Buttons({
      style: { layout: 'vertical', shape: 'rect', label: 'paypal', color: 'gold', height: 48 },
      onClick: function (data, actions) {
        clearError();
        try { customer(); } catch (e) { error(e.message); return actions.reject(); }
        return actions.resolve();
      },
      createOrder: async function () {
        try {
          if (busy) throw new Error('A checkout request is already running.');
          busy = true; clearError();
          var result = await createOrder('paypal');
          window.__consiliumPayPalOrder = result;
          return result.paypalOrderId;
        } catch (e) { error(e.message); throw e; }
        finally { busy = false; }
      },
      onApprove: async function (data) {
        try {
          busy = true;
          var response = await fetch('/api/payments/paypal/capture-order', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderID: data.orderID }) });
          var result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.message || 'PayPal could not confirm the payment.');
          var order = window.__consiliumPayPalOrder;
          if (!order || !order.claim || !order.reference) throw new Error('The secure order reference is unavailable. Contact Consilium before trying again.');
          location.assign('order.html?ref=' + encodeURIComponent(order.reference) + '&claim=' + encodeURIComponent(order.claim));
        } catch (e) { error(e.message); }
        finally { busy = false; }
      },
      onCancel: function () { error('Payment was cancelled. No order has been marked as paid.'); },
      onError: function () { error('PayPal could not complete this payment. Please try again or choose card checkout.'); }
    }).render('#paypal-button-container');
  }
  function loadPayPalSdk() {
    if (!config.paypal || !config.paypalClientId) return;
    var script = document.createElement('script');
    script.src = 'https://www.paypal.com/sdk/js?client-id=' + encodeURIComponent(config.paypalClientId) + '&currency=' + encodeURIComponent(product ? product.currency : 'USD') + '&intent=capture&components=buttons';
    script.async = true;
    script.onload = loadPayPal;
    script.onerror = function () { error('PayPal checkout could not be loaded.'); };
    document.head.appendChild(script);
  }
  $('pay-button').addEventListener('click', async function () {
    clearError();
    var provider = selectedProvider();
    if (provider !== 'stripe') { error('Choose card and wallet checkout to continue here, or use the PayPal button below.'); return; }
    if (busy) return;
    try {
      busy = true; $('pay-button').disabled = true; $('pay-button').textContent = 'Preparing secure checkout…';
      var order = await createOrder('stripe');
      if (!order.checkoutUrl) throw new Error('The secure payment page was not returned.');
      location.assign(order.checkoutUrl);
    } catch (e) { error(e.message); busy = false; $('pay-button').disabled = false; $('pay-button').textContent = 'Continue to secure payment'; }
  });
  document.querySelectorAll('input[name="provider"]').forEach(function (radio) { radio.addEventListener('change', function () { $('pay-button').hidden = radio.value !== 'stripe'; $('paypal-button-container').hidden = radio.value !== 'paypal' || !paypalReady; }); });
  async function init() {
    if (!sku || !/^[a-z0-9-]{2,30}$/.test(sku)) { location.replace('templates.html'); return; }
    try {
      var results = await Promise.all([fetch('/api/products', { cache: 'no-store' }).then(function (r) { return r.json(); }), fetch('/api/checkout/config', { cache: 'no-store' }).then(function (r) { return r.json(); }), fetch('templates-data.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })]);
      var productResult = results[0], cfg = results[1], templates = results[2];
      product = (productResult.products || []).find(function (p) { return p.sku === sku; }); config = cfg;
      if (!product || !templates[sku]) { error('This website is not currently available for purchase.'); $('pay-button').disabled = true; return; }
      var template = templates[sku];
      document.title = template.title + ' checkout — Consilium';
      $('product-title').textContent = template.title;
      $('product-description').textContent = template.cat + ' · Digital website template';
      $('product-image').src = 'previews/' + sku + '-t.webp'; $('product-image').alt = template.title + ' website preview';
      $('subtotal').textContent = currencyFormat(product.price_minor, product.currency); $('total').textContent = currencyFormat(product.price_minor, product.currency);
      $('pay-button').disabled = !config.stripe;
      $('stripe-choice').hidden = !config.stripe;
      $('paypal-choice').hidden = !config.paypal;
      if (config.stripe) { $('stripe-choice').querySelector('input').checked = true; $('pay-button').hidden = false; }
      else if (config.paypal) { $('paypal-choice').querySelector('input').checked = true; $('pay-button').hidden = true; }
      else $('pay-button').hidden = true;
      if (config.paypal) loadPayPalSdk();
      if (!config.stripe && !config.paypal) $('availability-note').textContent = 'Online payment is not available yet. Please contact Consilium.';
      else $('availability-note').textContent = 'Payment options shown here are enabled for this deployment. Apple Pay and Google Pay depend on Stripe account, domain, browser and device eligibility.';
      if (params.get('cancelled')) error('Checkout was cancelled. No payment has been taken.');
    } catch (_e) { error('The checkout could not be loaded. Please refresh or contact Consilium.'); }
  }
  init();
})();
