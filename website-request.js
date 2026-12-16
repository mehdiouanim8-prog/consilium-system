/* Website request form: sends the request to the Consilium dashboard. */
(function () {
  'use strict';
  var form = document.getElementById('request-form');
  if (!form) return;
  var I = function () { return window.ConsiliumI18n; };
  var t = function (k, f) { return I() ? I().t(k, f) : f; };
  var params = new URLSearchParams(location.search);

  /* template list (from the catalogue) */
  var select = document.getElementById('r-template');
  (window.ConsiliumTemplates || []).forEach(function (tpl) {
    var o = document.createElement('option');
    o.value = tpl.title;
    o.textContent = tpl.title + ' — ' + tpl.cat;
    o.dataset.id = tpl.id;
    select.appendChild(o);
  });
  var wanted = params.get('template');
  if (wanted) {
    var match = Array.prototype.find.call(select.options, function (o) { return o.dataset.id === wanted; });
    if (match) select.value = match.value;
  }

  /* arriving from a menu item: pick the service, retitle the page, or note the industry / capability */
  var MODES = { website: 'Website', app: 'App', custom: 'Custom software', design: 'Custom design', general: 'General enquiry' };
  var mode = params.get('service');
  if (!Object.prototype.hasOwnProperty.call(MODES, mode)) mode = '';
  if (mode) document.getElementById('r-service').value = MODES[mode];
  var topic = params.get('industry') ? 'Industry: ' + params.get('industry').slice(0, 120) : (params.get('capability') ? 'Capability: ' + params.get('capability').slice(0, 120) : '');
  if (topic) {
    document.getElementById('r-service').value = 'General enquiry';
    document.getElementById('r-message').value = topic + '\n\n';
  }
  /* the heading follows the interest: website, app, custom software or custom design */
  var HEAD = { website: 'website', app: 'app', custom: 'custom', design: 'design' };
  function retitle() {
    var key = HEAD[mode] || null;
    if (!key || !I()) return;
    ['label', 'title', 'intro'].forEach(function (f) {
      var node = document.getElementById('r-' + f);
      if (node) { node.setAttribute('data-i18n', 'request.modes.' + key + '.' + f); node.textContent = t('request.modes.' + key + '.' + f, node.textContent); }
    });
    document.title = t('request.modes.' + key + '.label', 'Request') + ' — Consilium';
  }
  retitle();
  document.addEventListener('consilium:language', retitle);

  var nonce = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, '') + '0000000000000000';
  nonce = nonce.slice(0, 64);

  var errorEl = document.getElementById('r-error');
  function showError(msg) { errorEl.textContent = msg; errorEl.hidden = false; }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    errorEl.hidden = true;
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var name = v('r-name'), email = v('r-email'), message = v('r-message');
    if (!name || !email || !message) { showError(t('request.eMissing', 'Please complete the required fields.')); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showError(t('request.eEmail', 'Enter a valid email address.')); return; }

    var btn = document.getElementById('r-submit');
    var label = btn.textContent;
    btn.disabled = true; btn.textContent = t('request.sending', 'Sending…');

    fetch('/api/website-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        name: name, company: v('r-company'), email: email, phone: v('r-phone'),
        service: document.getElementById('r-service').value,
        template: select.value, message: message,
        website: document.getElementById('r-hp').value,
        site_language: I() ? I().getLanguage() : 'en',
        submission_nonce: nonce
      })
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) { return { res: res, data: data }; });
    }).then(function (r) {
      if (r.res.ok && r.data && r.data.ok) {
        document.getElementById('r-ref').textContent = r.data.reference || '';
        form.style.display = 'none';
        document.getElementById('r-ok').style.display = 'block';
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      var code = r.data && r.data.code;
      if (r.res.status === 429 || code === 'RATE_LIMITED') showError(t('request.eRate', 'Too many attempts. Please wait a moment and try again.'));
      else if (code === 'INVALID_EMAIL') showError(t('request.eEmail', 'Enter a valid email address.'));
      else if (code === 'MISSING_FIELD') showError(t('request.eMissing', 'Please complete the required fields.'));
      else showError(t('request.eInternal', 'Your request could not be sent. Please try again.'));
    }).catch(function () {
      showError(t('request.eInternal', 'Your request could not be sent. Please try again.'));
    }).then(function () { btn.disabled = false; btn.textContent = label; });
  });
})();
