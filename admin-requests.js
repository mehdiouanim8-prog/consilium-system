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
      })
      .catch(function (e) { message.textContent = e.message; });
  }

  function maybeLoad() { if (!dashboard.hidden && !loaded) load(); }
  new MutationObserver(maybeLoad).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  maybeLoad();
  var refresh = document.getElementById('refresh-button');
  if (refresh) refresh.addEventListener('click', load);
})();
