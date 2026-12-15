(function () {
  'use strict';
  var grid = document.getElementById('grid'), chips = document.getElementById('chips'), search = document.getElementById('search');
  var data = {}, group = 'All';
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function render() {
    var q = search.value.trim().toLowerCase(), shown = 0;
    grid.replaceChildren();
    Object.keys(data).forEach(function (id) {
      var t = data[id];
      if (group !== 'All' && t.group !== group) return;
      if (q && (t.title + ' ' + t.cat + ' ' + t.desc).toLowerCase().indexOf(q) === -1) return;
      var a = el('a', 'card'); a.href = 'template.html?id=' + encodeURIComponent(id);
      var shot = el('div', 'shot'), img = document.createElement('img');
      img.src = 'previews/' + id + '-t.webp'; img.alt = t.title + ' website preview'; img.width = 640; img.height = 400; img.loading = 'lazy'; img.draggable = false;
      shot.appendChild(img);
      var meta = el('div', 'meta'); meta.append(el('h3', '', t.title), el('div', 'cat', t.cat));
      var row = el('div', 'row'); row.append(el('b', '', '$499'), el('span', '', 'View website →')); meta.appendChild(row);
      a.append(shot, meta); grid.appendChild(a); shown++;
    });
    if (!shown) grid.appendChild(el('p', 'empty', 'No websites match your search.'));
  }
  fetch('templates-data.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (d) {
    data = d;
    var groups = ['All'];
    Object.keys(d).forEach(function (k) { if (groups.indexOf(d[k].group) === -1) groups.push(d[k].group); });
    groups.forEach(function (g) {
      var b = el('button', 'chip', g); b.type = 'button'; b.setAttribute('aria-pressed', g === 'All' ? 'true' : 'false');
      b.addEventListener('click', function () { group = g; chips.querySelectorAll('.chip').forEach(function (c) { c.setAttribute('aria-pressed', c === b ? 'true' : 'false'); }); render(); });
      chips.appendChild(b);
    });
    render();
  }).catch(function () { grid.appendChild(el('p', 'empty', 'The catalogue could not be loaded. Please refresh the page.')); });
  search.addEventListener('input', render);
})();
