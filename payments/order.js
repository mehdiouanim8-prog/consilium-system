/* Order confirmation. The server checks the payment with the payment provider before it issues a download link. */
(function () {
  'use strict';
  var I = function () { return window.ConsiliumI18n; };
  var t = function (k, f) { return I() ? I().t(k, f) : f; };
  var $ = function (id) { return document.getElementById(id); };
  var q = new URLSearchParams(location.search);
  var body = { reference: q.get('ref') || '', payment_intent: q.get('payment_intent') || '', payment_intent_client_secret: q.get('payment_intent_client_secret') || '' };
  var paypalDownload = q.get('provider') === 'paypal' ? sessionStorage.getItem('consilium_paypal_download_' + body.reference) : null;
  /* Remove the payment secret from the address bar and history straight away. */
  history.replaceState(null, '', 'order.html?ref=' + encodeURIComponent(body.reference));

  var set = function (title, text) { $('o-title').textContent = title; $('o-label').textContent = ''; $('o-text').textContent = text || ''; };
  var tries = 0;
  function claim() {
    fetch('/api/orders/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (r) {
        var d = r.d || {};
        if (r.ok && d.ok && d.status === 'paid') {
          set(t('pay.thanks', 'Thank you. Your payment is confirmed.'), d.template || '');
          $('o-ref').hidden = false; $('o-refval').textContent = d.reference;
          var a = $('o-download'); a.href = d.downloadUrl; a.hidden = false; $('o-expires').hidden = false;
        } else if (r.ok && d.ok && d.status === 'processing' && tries++ < 40) {
          set(t('pay.stillProcessing', 'Your payment is still processing. This page will update automatically.'));
          setTimeout(claim, 3000);
        } else {
          set(t('pay.cannotConfirm', 'We could not confirm this payment. If you were charged, please contact Consilium with your reference.'), d.message || '');
          if (body.reference) { $('o-ref').hidden = false; $('o-refval').textContent = body.reference; }
        }
      }).catch(function () { set(t('pay.cannotConfirm', 'We could not confirm this payment. If you were charged, please contact Consilium with your reference.')); });
  }
  if (paypalDownload && paypalDownload.indexOf('/api/orders/download?') === 0) {
    sessionStorage.removeItem('consilium_paypal_download_' + body.reference);
    set(t('pay.thanks', 'Thank you. Your payment is confirmed.'), 'Your website files are ready.');
    $('o-ref').hidden = false; $('o-refval').textContent = body.reference;
    var pa = $('o-download'); pa.href = paypalDownload; pa.hidden = false; $('o-expires').hidden = false;
  } else if (!body.reference || !body.payment_intent || !body.payment_intent_client_secret) set(t('pay.cannotConfirm', 'We could not confirm this payment. If you were charged, please contact Consilium with your reference.'));
  else claim();
})();
