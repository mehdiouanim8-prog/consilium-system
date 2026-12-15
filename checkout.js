/* Checkout: card details are typed into Stripe-hosted fields. This script never sees them. */
(function () {
  'use strict';
  var I = function () { return window.ConsiliumI18n; };
  var t = function (k, f) { return I() ? I().t(k, f) : f; };
  var $ = function (id) { return document.getElementById(id); };
  var templateId = new URLSearchParams(location.search).get('template') || '';
  var form = $('pay-form'), btn = $('pay-btn'), errBox = $('pay-error');
  var stripe, elements, cfg, lastKey = '', nonce = '';
  var money = function (cents, cur) { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: String(cur).toUpperCase() }).format(cents / 100); } catch (_e) { return '$' + (cents / 100).toFixed(2); } };
  var showError = function (m) { errBox.textContent = m; errBox.hidden = false; };
  var newNonce = function () { var a = new Uint8Array(24); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return b.toString(16).padStart(2, '0'); }).join(''); };

  function loadStripe() {
    return new Promise(function (resolve, reject) {
      if (window.Stripe) return resolve();
      var s = document.createElement('script'); s.src = 'https://js.stripe.com/v3/'; s.async = true;
      s.onload = resolve; s.onerror = reject; document.head.appendChild(s);
    });
  }

  Promise.all([fetch('templates-data.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }), fetch('/api/checkout/config', { cache: 'no-store' }).then(function (r) { return r.json(); })]).then(function (res) {
    var data = res[0]; cfg = res[1];
    if (!Object.prototype.hasOwnProperty.call(data, templateId)) { location.replace('templates.html'); return; }
    var tpl = data[templateId];
    $('back').href = 'template.html?id=' + encodeURIComponent(templateId);
    $('inv-title').textContent = tpl.title; $('inv-img').src = 'previews/' + encodeURIComponent(templateId) + '-t.webp';
    var amount = cfg && cfg.amount ? cfg.amount : 49900, cur = cfg && cfg.currency ? cfg.currency : 'usd';
    $('inv-price').textContent = money(amount, cur); $('inv-total').textContent = money(amount, cur);
    if (!cfg || !cfg.ok || !cfg.configured) { $('offline').hidden = false; $('payment-element').hidden = true; return; }
    return loadStripe().then(function () {
      var dark = document.documentElement.dataset.theme === 'dark';
      stripe = window.Stripe(cfg.publishableKey);
      elements = stripe.elements({
        mode: 'payment', amount: cfg.amount, currency: cfg.currency,
        appearance: { theme: dark ? 'night' : 'stripe', variables: { colorPrimary: dark ? '#ffffff' : '#020212', colorBackground: dark ? '#0A0A14' : '#ffffff', colorText: dark ? '#ffffff' : '#020212', fontFamily: '"IBM Plex Sans Condensed", Arial, sans-serif', borderRadius: '0px' } }
      });
      elements.create('payment', { layout: 'tabs' }).mount('#payment-element');
      btn.disabled = false;
    });
  }).catch(function () { $('offline').hidden = false; });

  form.addEventListener('submit', function (e) {
    e.preventDefault(); errBox.hidden = true;
    if (!stripe || !elements) return;
    var name = $('f-name').value.trim(), email = $('f-email').value.trim();
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showError(t('pay.eMissing', 'Please enter your full name and a valid email address.')); return; }
    var label = btn.textContent; btn.disabled = true; btn.textContent = t('pay.processing', 'Processing…');
    var key = [templateId, name, email].join('|'); if (key !== lastKey || !nonce) { nonce = newNonce(); lastKey = key; }
    var restore = function (msg) { if (msg) showError(msg); btn.disabled = false; btn.textContent = label; };

    elements.submit().then(function (r) {
      if (r.error) { restore(r.error.message); return null; }
      return fetch('/api/checkout/intent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ template: templateId, name: name, email: email, company: $('f-company').value.trim(), country: $('f-country').value.trim(), nonce: nonce })
      }).then(function (res) { return res.json().then(function (d) { return { ok: res.ok, d: d }; }); }).then(function (r2) {
        if (!r2.ok || !r2.d || !r2.d.ok) { nonce = ''; restore((r2.d && r2.d.message) || t('pay.eFail', 'The payment could not be completed. Please check your details and try again.')); return null; }
        return stripe.confirmPayment({
          elements: elements, clientSecret: r2.d.clientSecret,
          confirmParams: { return_url: location.origin + '/order.html?ref=' + encodeURIComponent(r2.d.reference), receipt_email: email, payment_method_data: { billing_details: { name: name, email: email } } }
        }).then(function (c) { if (c && c.error) { restore(c.error.message || t('pay.eFail', 'The payment could not be completed. Please check your details and try again.')); } });
      });
    }).catch(function () { restore(t('pay.eFail', 'The payment could not be completed. Please check your details and try again.')); });
  });
})();
