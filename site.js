/* Consilium public site: light/dark theme, horizontal menu, language dropdown, first-visit language gate. */
(function () {
  'use strict';

  var THEME_KEY = 'consilium.theme';
  var root = document.documentElement;

  /* ---------- theme (light by default) ---------- */
  function getTheme() {
    try { var t = localStorage.getItem(THEME_KEY); if (t === 'dark' || t === 'light') return t; } catch (_e) {}
    return 'light';
  }
  function applyTheme(theme) {
    root.dataset.theme = theme;
    var meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0A0A14' : '#ffffff');
    var btn = document.getElementById('sb-theme');
    if (btn) {
      var i18n = window.ConsiliumI18n;
      var key = theme === 'dark' ? 'menu.toLight' : 'menu.toDark';
      var label = i18n ? i18n.t(key, theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode') : '';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }
  applyTheme(root.dataset.theme === 'dark' ? 'dark' : getTheme());

  /* ---------- header markup ---------- */
  var STAR = '<svg class="sb-star" viewBox="0 0 100 100" role="img" aria-label="Eight-point star"><path d="M50 0 L59 39 L84 16 L66 43 L100 50 L66 57 L84 84 L59 61 L50 100 L41 61 L16 84 L34 57 L0 50 L34 43 L16 16 L41 39 Z" fill="currentColor"/></svg>';
  var CHEV = '<svg class="sb-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 8l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function slug(name) { return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }

  /* grouped lists: each category links to its own page, with its topics listed beneath */
  function groups(kind, cats, topics, catKey, topicKey, page) {
    var map = window.ConsiliumMenuMap[kind], out = '';
    map.forEach(function (g, n) {
      var href = page + g.slug + '.html';
      out += '<div class="sb-group"><a class="sb-gt" href="' + href + '" data-i18n="menu.' + catKey + '.' + n + '">' + cats[n] + '</a><ul>';
      g.idx.forEach(function (i) {
        out += '<li><a href="' + href + '#' + slug(topics[i]) + '" data-i18n="menu.' + topicKey + '.' + i + '">' + topics[i] + '</a></li>';
      });
      out += '</ul></div>';
    });
    return out;
  }

  function buildHeader(host) {
    var d = window.ConsiliumI18n && window.ConsiliumI18n.dict.en.menu;
    if (!d) return;
    host.innerHTML =
      '<div class="sb-in">' +
        '<a class="sb-brand" href="index.html" aria-label="Consilium home">' + STAR + '<span>Consilium</span></a>' +
        '<nav class="sb-menu" id="sb-menu" aria-label="Main"><ul>' +
          '<li><a class="sb-link" href="index.html#who-we-are" data-i18n="menu.whoWeAre">' + d.whoWeAre + '</a></li>' +
          '<li><a class="sb-link" href="index.html#what-we-do" data-i18n="menu.whatWeDo">' + d.whatWeDo + '</a></li>' +
          '<li><button type="button" class="sb-link sb-drop" aria-expanded="false" aria-controls="sb-mega-services"><span data-i18n="menu.services">' + d.services + '</span>' + CHEV + '</button>' +
            '<div class="sb-mega" id="sb-mega-services" hidden><div class="sb-mega-in">' +
              '<h2 class="sb-mega-title" data-i18n="menu.industriesTitle">' + d.industriesTitle + '</h2>' +
              '<div class="sb-groups g4">' + groups('industries', d.indCats, d.industries, 'indCats', 'industries', 'industries-') + '</div>' +
            '</div></div></li>' +
          '<li><button type="button" class="sb-link sb-drop" aria-expanded="false" aria-controls="sb-mega-capabilities"><span data-i18n="menu.capabilities">' + d.capabilities + '</span>' + CHEV + '</button>' +
            '<div class="sb-mega" id="sb-mega-capabilities" hidden><div class="sb-mega-in"><div class="sb-split">' +
              '<div><h2 class="sb-mega-title" data-i18n="menu.capabilitiesTitle">' + d.capabilitiesTitle + '</h2>' +
              '<p class="sb-lead" data-i18n="menu.capabilitiesLead">' + d.capabilitiesLead + '</p>' +
              '<div class="sb-groups g3">' + groups('capabilities', d.capCats, d.caps, 'capCats', 'caps', 'capabilities-') + '</div></div>' +
              '<div class="sb-soft"><h3 data-i18n="menu.softwareTitle">' + d.softwareTitle + '</h3><ul>' +
                '<li><a href="templates.html" data-i18n="menu.website">' + d.website + '</a></li>' +
                '<li><a href="website-request.html?service=app" data-i18n="menu.app">' + d.app + '</a></li>' +
                '<li><a href="website-request.html?service=custom" data-i18n="menu.software">' + d.software + '</a></li>' +
              '</ul></div>' +
            '</div></div></div></li>' +
          '<li class="sb-cta-m"><a class="sb-link" href="apply.html" data-i18n="nav.apply">Apply to Consilium</a></li>' +
        '</ul></nav>' +
        '<div class="sb-tools">' +
          '<a class="sb-cta" href="apply.html" data-i18n="nav.apply">Apply to Consilium</a>' +
          '<div class="sb-lang">' +
            '<button type="button" class="sb-btn sb-lang-btn" id="sb-lang-btn" aria-expanded="false" aria-controls="sb-lang-list" aria-haspopup="listbox" data-i18n-aria="menu.language"><span id="sb-lang-current">EN</span>' + CHEV + '</button>' +
            '<div class="sb-lang-list" id="sb-lang-list" role="listbox" hidden>' +
              '<button type="button" role="option" data-language="en">EN</button>' +
              '<button type="button" role="option" data-language="fr">FR</button>' +
              '<button type="button" role="option" data-language="ar">AR</button>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="sb-theme" id="sb-theme"><svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 13A9 9 0 1111 3a7 7 0 0010 10z"/></svg><svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/></svg></button>' +
          '<button type="button" class="sb-burger" id="sb-burger" aria-expanded="false" aria-controls="sb-menu" data-i18n-aria="menu.menu"><span></span><span></span><span></span></button>' +
        '</div>' +
      '</div>';
  }

  /* ---------- dropdown behaviour ---------- */
  function setOpen(btn, open) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    var panel = document.getElementById(btn.getAttribute('aria-controls'));
    if (panel) panel.hidden = !open;
  }
  function closeAll(except) {
    document.querySelectorAll('.sitebar .sb-drop[aria-expanded=true], .sitebar .sb-lang-btn[aria-expanded=true]').forEach(function (b) {
      if (b !== except) setOpen(b, false);
    });
  }

  function init() {
    var i18n = window.ConsiliumI18n;
    if (!i18n) return;

    var header = document.getElementById('site-header');
    if (header) {
      header.classList.add('sitebar');
      buildHeader(header);
    }

    var gate = document.getElementById('language-gate');
    var isHome = !!gate;

    function syncLangLabel() {
      var cur = document.getElementById('sb-lang-current');
      if (cur) cur.textContent = i18n.getLanguage().toUpperCase();
    }

    function chooseLanguage(lang) {
      i18n.setLanguage(lang);
      root.classList.add('has-language');
      if (gate) gate.hidden = true;
      root.lang = lang;
      root.dir = lang === 'ar' ? 'rtl' : 'ltr';
      syncLangLabel();
      applyTheme(root.dataset.theme);
    }

    document.addEventListener('click', function (event) {
      var t = event.target;
      if (!t || !t.closest) return;

      var langBtn = t.closest('[data-language]');
      if (langBtn) { chooseLanguage(langBtn.dataset.language); closeAll(null); return; }

      var drop = t.closest('.sitebar .sb-drop, .sitebar .sb-lang-btn');
      if (drop) {
        var open = drop.getAttribute('aria-expanded') !== 'true';
        closeAll(drop);
        setOpen(drop, open);
        return;
      }

      if (t.closest('#sb-burger')) {
        var bar = document.getElementById('site-header');
        var isOpen = bar.classList.toggle('nav-open');
        document.getElementById('sb-burger').setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        return;
      }

      if (t.closest('#sb-theme')) {
        var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(THEME_KEY, next); } catch (_e) {}
        applyTheme(next);
        return;
      }

      if (!t.closest('.sitebar')) closeAll(null);
      else if (t.closest('.sb-mega a')) closeAll(null);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      var open = document.querySelector('.sitebar [aria-expanded=true]');
      closeAll(null);
      if (open) open.focus();
    });

    document.addEventListener('consilium:language', function () { syncLangLabel(); applyTheme(root.dataset.theme); });

    /* first visit on the home page: ask for a language once */
    if (isHome && !i18n.hasPreference()) gate.hidden = false;
    if (isHome && i18n.hasPreference()) { gate.hidden = true; root.classList.add('has-language'); }

    /* the header was inserted after i18n's first pass, so translate it now */
    i18n.apply(i18n.getLanguage());
    syncLangLabel();
    applyTheme(root.dataset.theme);
  }

  window.addEventListener('DOMContentLoaded', init);
})();
