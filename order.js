/* Provider-neutral order confirmation. The browser return never marks an order paid by itself. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var q = new URLSearchParams(location.search);
  var body = {
    reference: q.get('ref') || '',
    claim: q.get('claim') || '',
    payment_intent: q.get('payment_intent') || '',
    payment_intent_client_secret: q.get('payment_intent_client_secret') || '',
    session_id: q.get('session_id') || '',
    paypal_order_id: q.get('token') || '',
    access: q.get('access') || ''
  };
  // Remove claim tokens and Stripe client secrets from browser history immediately.
  history.replaceState(null, '', 'order.html?ref=' + encodeURIComponent(body.reference));

  var set = function (title, text) { $('o-title').textContent = title; $('o-label').textContent = ''; $('o-text').textContent = text || ''; };
  var tries = 0;
  function claim() {
    fetch('/api/orders/claim', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().then(function (d) { return { ok: r.ok, d: d }; });
    }).then(function (r) {
      var d = r.d || {};
      if (r.ok && d.ok && d.status === 'paid' && d.downloadUrl) {
        set('Payment confirmed.', d.template || 'Your website files are ready.');
        $('o-ref').hidden = false; $('o-refval').textContent = d.reference;
        var link = $('o-download'); link.href = d.downloadUrl; link.hidden = false; $('o-expires').hidden = false;
      } else if (r.ok && d.ok && d.status === 'processing' && tries++ < 40) {
        set('Payment is being confirmed.', 'This page will update automatically. Please keep this page open.');
        setTimeout(claim, 3000);
      } else {
        set('We could not confirm this payment.', d.message || 'If you were charged, contact Consilium with your order reference. Do not purchase again until we have checked the transaction.');
        if (body.reference) { $('o-ref').hidden = false; $('o-refval').textContent = body.reference; }
      }
    }).catch(function () {
      if (tries++ < 5) { set('Checking payment status…', 'The connection was interrupted. We are retrying securely.'); setTimeout(claim, 3000); }
      else set('We could not confirm this payment.', 'If you were charged, contact Consilium with your order reference.');
    });
  }
  function showPaid(d) {
    set('Payment confirmed.', d.template || 'Your website files are ready.');
    $('o-ref').hidden = false; $('o-refval').textContent = d.reference;
    var link = $('o-download'); link.href = d.downloadUrl; link.hidden = false; $('o-expires').hidden = false;
  }
  function openWithAccess() {
    fetch('/api/orders/access', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ reference: body.reference, access: body.access }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (r) {
        if (r.ok && r.d && r.d.ok && r.d.downloadUrl) showPaid(r.d);
        else set('This link is not valid or has expired.', (r.d && r.d.message) || 'Use the form below to receive a new link.');
      }).catch(function () { set('We could not open this order.', 'Please try again in a moment.'); });
  }
  var form = $('resend-form');
  if (form) form.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = $('rs-email').value.trim(), box = $('rs-msg'), I = window.ConsiliumI18n;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { box.textContent = I ? I.t('pay.eMissing', 'Please enter a valid email address.') : 'Please enter a valid email address.'; box.hidden = false; return; }
    fetch('/api/orders/resend', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email: email, reference: body.reference }) })
      .finally(function () { box.textContent = I ? I.t('pay.resendSent', 'If a paid order exists for this email, a new link is on its way.') : 'If a paid order exists for this email, a new link is on its way.'; box.hidden = false; });
  });
  if (body.reference && body.access && !body.claim) openWithAccess();
  else if (!body.reference || !(body.claim || (body.payment_intent && body.payment_intent_client_secret))) {
    set('Order reference received.', 'We need a valid payment confirmation to release the download. If you completed payment, contact Consilium with your order reference.');
    if (body.reference) { $('o-ref').hidden = false; $('o-refval').textContent = body.reference; }
  } else claim();
})();
