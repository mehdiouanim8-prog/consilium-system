/* Runs first (blocking, tiny): sets the colour theme before paint and decides whether the entry intro plays. */
(function () {
  var root = document.documentElement;
  try { var t = localStorage.getItem('consilium.theme'); root.dataset.theme = t === 'dark' ? 'dark' : 'light'; }
  catch (e) { root.dataset.theme = 'light'; }
  try { var l = localStorage.getItem('consilium.language'); if (l === 'en' || l === 'fr' || l === 'ar') { root.classList.add('has-language'); root.lang = l; root.dir = l === 'ar' ? 'rtl' : 'ltr'; } } catch (e) {}
  /* The intro belongs to the site entry only: the home address, once per visit (new tab session). Add ?intro to replay it. */
  try {
    if (root.hasAttribute('data-intro-page') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      var entry = location.pathname === '/' || location.pathname === '/index.html';
      var forced = /[?&]intro(=|&|$)/.test(location.search);
      if (entry && (forced || !sessionStorage.getItem('consilium.intro'))) {
        sessionStorage.setItem('consilium.intro', '1');
        root.classList.add('intro-on');
      }
    }
  } catch (e) { /* storage blocked: skip the intro rather than loop it */ }
})();
