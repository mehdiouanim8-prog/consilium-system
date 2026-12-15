(function () {
  'use strict';
  var id = new URLSearchParams(location.search).get('id') || '';
  var shot = document.getElementById('shot'), frame = document.getElementById('frame');
  function setMode(mobile) {
    shot.src = 'previews/' + encodeURIComponent(id) + (mobile ? '-m' : '-d') + '.webp';
    frame.classList.toggle('mobile', mobile);
    document.getElementById('b-desktop').setAttribute('aria-pressed', mobile ? 'false' : 'true');
    document.getElementById('b-mobile').setAttribute('aria-pressed', mobile ? 'true' : 'false');
    frame.querySelector('.scroller').scrollTop = 0;
  }
  fetch('templates-data.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (data) {
    var t = Object.prototype.hasOwnProperty.call(data, id) ? data[id] : null;
    if (!t) { location.replace('templates.html'); return; }
    document.title = t.title + ' — Consilium';
    document.getElementById('t-title').textContent = t.title;
    document.getElementById('t-cat').textContent = t.cat;
    document.getElementById('t-desc').textContent = t.desc;
    var ul = document.getElementById('t-feat');
    t.feat.forEach(function (f) { var li = document.createElement('li'); li.textContent = f; ul.appendChild(li); });
    document.getElementById('buy').href = 'checkout.html?template=' + encodeURIComponent(id);
    shot.alt = t.title + ' website preview';
    setMode(false);
    document.getElementById('b-desktop').addEventListener('click', function () { setMode(false); });
    document.getElementById('b-mobile').addEventListener('click', function () { setMode(true); });
  }).catch(function () { location.replace('templates.html'); });
})();
