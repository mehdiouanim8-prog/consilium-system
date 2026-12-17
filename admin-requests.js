/* Website requests panel for the private dashboard. Loads once the administrator is signed in. */
(function () {
  'use strict';
  var dashboard = document.getElementById('dashboard-view');
  var list = document.getElementById('requests-list');
  var message = document.getElementById('requests-message');
  var count = document.getElementById('count-requests');
  if (!dashboard || !list) return;

  function field(label, value, href) {
    var wrap = document.createElement('div');
    var dt = document.createElement('dt'); dt.textContent = label;
    var dd = document.createElement('dd');
    if (href && value) { var a = document.createElement('a'); a.href = href; a.textContent = value; dd.appendChild(a); }
    else dd.textContent = value || '—';
    wrap.append(dt, dd);
    return wrap;
  }
  function fmt(iso) { var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString(); }

  function render(rows) {
    list.replaceChildren();
    if (!rows.length) {
      var p = document.createElement('p'); p.className = 'muted small'; p.textContent = 'No website requests yet.'; list.appendChild(p);
      return;
    }
    rows.forEach(function (r) {
      var card = document.createElement('article'); card.className = 'request-card';
      var head = document.createElement('header');
      var left = document.createElement('div');
      var ref = document.createElement('div'); ref.className = 'ref'; ref.textContent = r.reference;
      var name = document.createElement('h3'); name.textContent = r.full_name;
      left.append(ref, name);
      var when = document.createElement('span'); when.className = 'muted small'; when.textContent = fmt(r.created_at);
      head.append(left, when);
      var dl = document.createElement('dl');
      dl.append(
        field('Company', r.company),
        field('Email', r.email, 'mailto:' + r.email),
        field('Phone', r.phone, r.phone ? 'tel:' + r.phone.replace(/\s+/g, '') : ''),
        field('Service of interest', r.service),
        field('Template', r.template || 'No template — own idea'),
        field('Site language', String(r.site_language || '').toUpperCase())
      );
      var msg = document.createElement('div'); msg.className = 'msg'; msg.textContent = r.message;
      card.append(head, dl, msg);
      list.appendChild(card);
    });
  }

  /* ---- orders ---- */
  var oList = document.getElementById('orders-list'), oMsg = document.getElementById('orders-message'), oCount = document.getElementById('count-orders');
  function money(c, cur) { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: String(cur).toUpperCase() }).format(c / 100); } catch (e) { return (c / 100).toFixed(2); } }
  function renderOrders(rows) {
    oList.replaceChildren();
    if (!rows.length) { var p = document.createElement('p'); p.className = 'muted small'; p.textContent = 'No orders yet.'; oList.appendChild(p); return; }
    rows.forEach(function (r) {
      var card = document.createElement('article'); card.className = 'request-card';
      var head = document.createElement('header'), left = document.createElement('div');
      var ref = document.createElement('div'); ref.className = 'ref'; ref.textContent = r.reference + ' · ' + String(r.status).toUpperCase();
      var name = document.createElement('h3'); name.textContent = r.full_name; left.append(ref, name);
      var when = document.createElement('span'); when.className = 'muted small'; when.textContent = fmt(r.paid_at || r.created_at);
      head.append(left, when);
      var dl = document.createElement('dl');
      dl.append(field('Website', r.template_id), field('Amount', money(r.amount_cents, r.currency)), field('Payment provider', r.payment_provider || 'stripe'), field('Payment method', r.payment_method || '—'), field('Provider reference', r.paypal_capture_id || r.stripe_payment_intent_id || r.paypal_order_id || '—'), field('Email', r.email, 'mailto:' + r.email), field('Company', r.company), field('Country', r.country), field('Downloads', String(r.download_count)));
      var actions = document.createElement('div'); actions.className = 'order-admin-actions';
      if (r.status === 'awaiting_payment' || r.status === 'processing') {
        var reconcile = document.createElement('button'); reconcile.type = 'button'; reconcile.className = 'button button-outline'; reconcile.textContent = 'Reconcile payment';
        reconcile.addEventListener('click', function () {
          reconcile.disabled = true; reconcile.textContent = 'Checking…';
          fetch('/api/admin/orders/' + encodeURIComponent(r.reference) + '/reconcile', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
            .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
            .then(function (result) { if (!result.ok || !result.data || !result.data.ok) throw new Error((result.data && result.data.message) || 'Reconciliation failed.'); loadOrders(); })
            .catch(function (error) { reconcile.disabled = false; reconcile.textContent = 'Reconcile payment'; oMsg.textContent = error.message; });
        });
        actions.appendChild(reconcile);
      }
      if (r.status === 'paid') {
        var refund = document.createElement('button'); refund.type = 'button'; refund.className = 'button button-outline'; refund.textContent = 'Issue full refund';
        refund.addEventListener('click', function () {
          if (!window.confirm('Issue a full refund for ' + r.reference + '? This will revoke the download link.')) return;
          refund.disabled = true; refund.textContent = 'Submitting…';
          fetch('/api/admin/orders/' + encodeURIComponent(r.reference) + '/refund', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
            .then(function (res) { return res.json().then(function (d) { return { ok: res.ok, data: d }; }); })
            .then(function (result) { if (!result.ok || !result.data || !result.data.ok) throw new Error((result.data && result.data.message) || 'Refund was not confirmed.'); loadOrders(); })
            .catch(function (error) { refund.disabled = false; refund.textContent = 'Issue full refund'; oMsg.textContent = error.message; });
        });
        actions.appendChild(refund);
      }
      card.append(head, dl, actions); oList.appendChild(card);
    });
  }
  function loadOrders() {
    if (!oList) return;
    oMsg.textContent = 'Loading orders…';
    fetch('/api/admin/orders?limit=100', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (res) { return res.json().then(function (d) { return { res: res, d: d }; }); })
      .then(function (r) { if (!r.res.ok || !r.d || r.d.ok !== true) throw new Error((r.d && r.d.message) || 'Request failed.'); oCount.textContent = String(r.d.total || 0); renderOrders(r.d.orders || []); oMsg.textContent = ''; })
      .catch(function (e) { oMsg.textContent = e.message; });
  }

  var loaded = false;
  function load() {
    message.textContent = 'Loading requests…';
    fetch('/api/admin/website-requests?limit=100', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (res) { return res.json().then(function (d) { return { res: res, d: d }; }); })
      .then(function (r) {
        if (!r.res.ok || !r.d || r.d.ok !== true) throw new Error((r.d && r.d.message) || 'Request failed.');
        count.textContent = String(r.d.total || 0);
        render(r.d.requests || []);
        message.textContent = '';
        loaded = true;
        loadOrders();
      })
      .catch(function (e) { message.textContent = e.message; });
  }

  function maybeLoad() { if (!dashboard.hidden && !loaded) load(); }
  new MutationObserver(maybeLoad).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  maybeLoad();
  var refresh = document.getElementById('refresh-button');
  if (refresh) refresh.addEventListener('click', load);
})();
