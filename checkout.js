/* Consilium checkout. All prices and capture decisions are read/verified server-side. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var templateId = new URLSearchParams(location.search).get('template') || '';
  var cfg = null, paypalSdk = null, stripe = null, stripeElements = null;
  var nonce = '', buyerKey = '', orderContexts = Object.create(null), lastContext = null;
  var methodsVisible = 0;
  var form = $('pay-form'), errorBox = $('pay-error');

  function money(minor, currency) {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: String(currency).toUpperCase() }).format(Number(minor) / 100); }
    catch (_error) { return String(currency).toUpperCase() + ' ' + (Number(minor) / 100).toFixed(2); }
  }
  function showError(message) { errorBox.textContent = message || 'The payment could not be completed. Please try again.'; errorBox.hidden = false; }
  function clearError() { errorBox.textContent = ''; errorBox.hidden = true; }
  function randomNonce() {
    var bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-payment-sdk="' + src + '"]');
      if (existing) { if (existing.dataset.loaded === 'yes') resolve(); else { existing.addEventListener('load', resolve, { once: true }); existing.addEventListener('error', reject, { once: true }); } return; }
      var script = document.createElement('script'); script.src = src; script.async = true; script.dataset.paymentSdk = src;
      script.onload = function () { script.dataset.loaded = 'yes'; resolve(); };
      script.onerror = function () { reject(new Error('A payment service could not be loaded.')); };
      document.head.appendChild(script);
    });
  }
  function buyer() {
    var name = $('f-name').value.trim(), email = $('f-email').value.trim(), country = $('f-country').value.trim(), company = $('f-company').value.trim();
    if (name.length < 2) throw new Error('Enter your full name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    if (country.length < 2) throw new Error('Enter your country.');
    if (!$('f-terms').checked) throw new Error('Please accept the Terms of Use and acknowledge the Privacy Policy before payment.');
    return { name: name, email: email.toLowerCase(), country: country, company: company };
  }
  function nonceForBuyer(details) {
    var key = [templateId, details.name, details.email, details.country, details.company].join('|');
    if (!nonce || buyerKey !== key) { nonce = randomNonce(); buyerKey = key; orderContexts = Object.create(null); lastContext = null; }
    return nonce;
  }
  function revealMethod(id) {
    var el = $(id); if (el) { el.hidden = false; methodsVisible += 1; }
    $('payment-options').hidden = methodsVisible === 0;
  }
  async function postJson(url, body) {
    var response = await fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok || !data || data.ok !== true) throw new Error(data.message || 'The payment could not be completed. Please try again.');
    return data;
  }
  async function createPayPalOrder(paymentMethod) {
    clearError();
    var details = buyer();
    var key = nonceForBuyer(details);
    var result = await postJson('/api/paypal/create-order', {
      template: templateId, name: details.name, email: details.email, company: details.company,
      country: details.country, nonce: key, paymentMethod: paymentMethod, acceptTerms: true
    });
    var context = { reference: result.reference, claim: result.claim, orderID: result.orderID };
    orderContexts[result.orderID] = context; lastContext = context;
    return { orderId: result.orderID };
  }
  function contextFor(providerOrderId) { return orderContexts[providerOrderId] || lastContext; }
  async function capturePayPal(providerOrderId) {
    var context = contextFor(providerOrderId);
    if (!context) throw new Error('The payment session could not be matched to your order. Contact Consilium before retrying.');
    await postJson('/api/paypal/capture-order', { reference: context.reference, orderID: providerOrderId });
    location.assign('order.html?ref=' + encodeURIComponent(context.reference) + '&claim=' + encodeURIComponent(context.claim));
  }
  function paymentError(error) {
    showError(error && error.message ? error.message : 'The payment could not be completed. Please try another method.');
  }

  async function setupPayPal() {
    if (!cfg.paypalConfigured) return;
    try {
      await loadScript(cfg.paypalSdkUrl);
      if (!window.paypal || typeof window.paypal.createInstance !== 'function') throw new Error('PayPal Checkout could not be initialized.');
      paypalSdk = await window.paypal.createInstance({
        clientId: cfg.paypalClientId,
        components: ['paypal-payments', 'paypal-guest-payments', 'googlepay-payments', 'applepay-payments'],
        pageType: 'checkout', locale: 'en-US'
      });
      var eligible = await paypalSdk.findEligibleMethods({ currencyCode: cfg.currency.toUpperCase(), amount: (Number(cfg.amount) / 100).toFixed(2) });

      if (eligible.isEligible('paypal')) {
        revealMethod('paypal-method-panel');
        var paypalSession = paypalSdk.createPayPalOneTimePaymentSession({
          onApprove: async function (data) { try { await capturePayPal(data.orderId); } catch (error) { paymentError(error); } },
          onCancel: function () { showError('Payment cancelled. You can choose another payment method.'); },
          onError: paymentError
        });
        $('paypal-button').addEventListener('click', async function () {
          clearError(); $('paypal-button').disabled = true;
          try { await paypalSession.start({ presentationMode: 'auto' }, createPayPalOrder('paypal')); }
          catch (error) { paymentError(error); }
          finally { $('paypal-button').disabled = false; }
        });
      }

      if (eligible.isEligible('card') && !cfg.stripeConfigured) {
        revealMethod('card-method-panel');
        var guestSession = await paypalSdk.createPayPalGuestOneTimePaymentSession({
          onApprove: async function (data) { await capturePayPal(data.orderId); },
          onComplete: function () {},
          onCancel: function () { $('guest-card-button').disabled = false; },
          onError: paymentError,
          onWarn: function (warning) { showError(warning && warning.message ? warning.message : 'Please check your card details and try again.'); }
        });
        $('guest-card-button').hidden = false;
        $('guest-card-button').addEventListener('click', async function () {
          clearError(); $('guest-card-button').disabled = true;
          try { await guestSession.start({ presentationMode: 'auto', targetElement: $('guest-card-button') }, createPayPalOrder('card')); }
          catch (error) { paymentError(error); $('guest-card-button').disabled = false; }
        });
      }

      if (cfg.paypalGooglePayEnabled && eligible.isEligible('googlepay')) await setupGooglePay(eligible);
      if (cfg.paypalApplePayEnabled && eligible.isEligible('applepay')) await setupApplePay();
    } catch (error) {
      console.error('PayPal checkout initialization failed:', error && error.name ? error.name : 'Error');
      if (!cfg.stripeConfigured && methodsVisible === 0) $('offline').hidden = false;
    }
  }

  async function setupGooglePay(eligible) {
    try {
      await loadScript('https://pay.google.com/gp/p/js/pay.js');
      if (!window.google || !google.payments || !google.payments.api) return;
      var session = paypalSdk.createGooglePayOneTimePaymentSession();
      var details = eligible.getDetails('googlepay');
      var googleConfig = session.formatConfigForPaymentRequest(details.config);
      var client = new google.payments.api.PaymentsClient({
        environment: cfg.paypalEnvironment === 'live' ? 'PRODUCTION' : 'TEST',
        paymentDataCallbacks: {
          onPaymentAuthorized: async function (paymentData) {
            try {
              var created = await createPayPalOrder('googlepay');
              var confirmed = await session.confirmOrder({ orderId: created.orderId, paymentMethodData: paymentData.paymentMethodData });
              if (confirmed && confirmed.status === 'PAYER_ACTION_REQUIRED') {
                var pendingContext = contextFor(created.orderId);
                location.assign('order.html?ref=' + encodeURIComponent(pendingContext.reference) + '&claim=' + encodeURIComponent(pendingContext.claim));
                return { transactionState: 'SUCCESS' };
              }
              if (!confirmed || confirmed.status !== 'APPROVED') throw new Error('Google Pay could not confirm this payment. Please use another method.');
              await capturePayPal(created.orderId);
              return { transactionState: 'SUCCESS' };
            } catch (error) {
              paymentError(error);
              return { transactionState: 'ERROR', error: { message: error.message || 'Payment failed.' } };
            }
          }
        }
      });
      var ready = await client.isReadyToPay({ allowedPaymentMethods: googleConfig.allowedPaymentMethods, apiVersion: googleConfig.apiVersion, apiVersionMinor: googleConfig.apiVersionMinor });
      if (!ready || !ready.result) return;
      revealMethod('googlepay-method-panel');
      var button = client.createButton({ onClick: function () {
        clearError();
        client.loadPaymentData({
          ...googleConfig,
          transactionInfo: { countryCode: googleConfig.countryCode, currencyCode: cfg.currency.toUpperCase(), totalPriceStatus: 'FINAL', totalPrice: (Number(cfg.amount) / 100).toFixed(2) },
          callbackIntents: ['PAYMENT_AUTHORIZATION']
        }).catch(paymentError);
      } });
      $('google-pay-container').appendChild(button);
    } catch (error) { console.error('Google Pay unavailable:', error && error.name ? error.name : 'Error'); }
  }

  async function setupApplePay() {
    try {
      await loadScript('https://applepay.cdn-apple.com/jsapi/1.latest/apple-pay-sdk.js');
      if (!window.ApplePaySession || !ApplePaySession.canMakePayments()) return;
      var paypalApplePay = await paypalSdk.createApplePayOneTimePaymentSession();
      var merchantConfig = await paypalApplePay.config();
      if (!merchantConfig || !merchantConfig.supportedNetworks || !merchantConfig.supportedNetworks.length) return;
      revealMethod('applepay-method-panel');
      $('apple-pay-button').addEventListener('click', function () {
        clearError();
        try {
          var appleRequest = {
            countryCode: cfg.paypalMerchantCountry || 'MA', currencyCode: cfg.currency.toUpperCase(),
            merchantCapabilities: merchantConfig.merchantCapabilities, supportedNetworks: merchantConfig.supportedNetworks,
            requiredBillingContactFields: ['name', 'email', 'postalAddress'], requiredShippingContactFields: [],
            total: { label: 'CONSILIUM', amount: (Number(cfg.amount) / 100).toFixed(2), type: 'final' }
          };
          var appleSession = new ApplePaySession(4, appleRequest);
          appleSession.onvalidatemerchant = async function (event) {
            try { var validation = await paypalApplePay.validateMerchant({ validationUrl: event.validationURL }); appleSession.completeMerchantValidation(validation.merchantSession); }
            catch (_error) { appleSession.abort(); paymentError(new Error('Apple Pay merchant validation failed. Please use another payment method.')); }
          };
          appleSession.onpaymentauthorized = async function (event) {
            try {
              var created = await createPayPalOrder('applepay');
              await paypalApplePay.confirmOrder({ orderId: created.orderId, token: event.payment.token, billingContact: event.payment.billingContact, shippingContact: event.payment.shippingContact });
              await postJson('/api/paypal/capture-order', { reference: lastContext.reference, orderID: created.orderId });
              appleSession.completePayment(ApplePaySession.STATUS_SUCCESS);
              location.assign('order.html?ref=' + encodeURIComponent(lastContext.reference) + '&claim=' + encodeURIComponent(lastContext.claim));
            } catch (error) {
              appleSession.completePayment(ApplePaySession.STATUS_FAILURE); paymentError(error);
            }
          };
          appleSession.oncancel = function () {};
          appleSession.begin();
        } catch (error) { paymentError(error); }
      });
    } catch (error) { console.error('Apple Pay unavailable:', error && error.name ? error.name : 'Error'); }
  }

  async function setupStripe() {
    if (!cfg.stripeConfigured) return;
    try {
      await loadScript('https://js.stripe.com/v3/');
      if (!window.Stripe) throw new Error('Card processor unavailable.');
      stripe = window.Stripe(cfg.publishableKey);
      stripeElements = stripe.elements({
        mode: 'payment', amount: Number(cfg.amount), currency: cfg.currency.toLowerCase(),
        appearance: { theme: document.documentElement.dataset.theme === 'dark' ? 'night' : 'stripe', variables: {
          colorPrimary: document.documentElement.dataset.theme === 'dark' ? '#ffffff' : '#020212',
          colorBackground: document.documentElement.dataset.theme === 'dark' ? '#0A0A14' : '#ffffff',
          colorText: document.documentElement.dataset.theme === 'dark' ? '#ffffff' : '#020212',
          fontFamily: '"IBM Plex Sans Condensed", Arial, sans-serif', borderRadius: '0px'
        } }
      });
      stripeElements.create('payment', { layout: 'tabs' }).mount('#stripe-payment-element');
      revealMethod('card-method-panel');
      $('stripe-payment-element').hidden = false;
      $('stripe-pay-btn').hidden = false;
      $('stripe-pay-btn').addEventListener('click', async function () {
        clearError();
        var button = $('stripe-pay-btn'); button.disabled = true; button.textContent = 'Processing…';
        try {
          var details = buyer();
          var key = nonceForBuyer(details);
          var submitted = await stripeElements.submit();
          if (submitted.error) throw new Error(submitted.error.message);
          var intent = await postJson('/api/checkout/intent', {
            template: templateId, name: details.name, email: details.email, company: details.company, country: details.country, nonce: key, acceptTerms: true
          });
          var returnUrl = location.origin + '/order.html?ref=' + encodeURIComponent(intent.reference);
          var result = await stripe.confirmPayment({ elements: stripeElements, clientSecret: intent.clientSecret, confirmParams: {
            return_url: returnUrl, receipt_email: details.email,
            payment_method_data: { billing_details: { name: details.name, email: details.email, address: { country: countryCode(details.country) || undefined } } }
          } });
          if (result && result.error) throw new Error(result.error.message || 'The card payment could not be completed.');
        } catch (error) { paymentError(error); button.disabled = false; button.textContent = 'Pay by card'; }
      });
    } catch (error) { console.error('Stripe checkout unavailable:', error && error.name ? error.name : 'Error'); }
  }
  function countryCode(value) {
    var match = { 'morocco': 'MA', 'united states': 'US', 'united states of america': 'US', 'united kingdom': 'GB', 'canada': 'CA', 'france': 'FR', 'spain': 'ES', 'germany': 'DE', 'united arab emirates': 'AE' };
    return match[String(value || '').toLowerCase()] || '';
  }

  async function initialize() {
    try {
      var params = '?template=' + encodeURIComponent(templateId);
      var responses = await Promise.all([
        fetch('templates-data.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('Catalogue unavailable.'); return r.json(); }),
        fetch('/api/checkout/config' + params, { cache: 'no-store', credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error('Checkout configuration unavailable.'); return r.json(); })
      ]);
      var templates = responses[0]; cfg = responses[1];
      if (!Object.prototype.hasOwnProperty.call(templates, templateId) || !cfg.product || cfg.product.sku !== templateId) { location.replace('templates.html'); return; }
      var template = templates[templateId];
      $('back').href = 'template.html?id=' + encodeURIComponent(templateId);
      $('inv-title').textContent = cfg.product.title || template.title;
      $('inv-img').src = 'previews/' + encodeURIComponent(templateId) + '-t.webp';
      $('inv-total').textContent = money(cfg.product.amount, cfg.product.currency);
      cfg.amount = cfg.product.amount; cfg.currency = cfg.product.currency;
      $('offline').hidden = true;
      await Promise.all([setupStripe(), setupPayPal()]);
      if (methodsVisible === 0) $('offline').hidden = false;
      else $('payment-options').hidden = false;
    } catch (error) {
      console.error('Checkout initialization failed:', error && error.name ? error.name : 'Error');
      $('offline').hidden = false;
    }
  }

  form.addEventListener('submit', function (event) { event.preventDefault(); });
  initialize();
})();
