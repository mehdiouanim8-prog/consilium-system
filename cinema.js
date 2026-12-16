/* Consilium cinema: generated, film-style visuals for page headers (no external media needed).
   Slow scenes, soft cross-fades, a thin light sweep between scenes, film grain and letterbox bars (CSS).
   If a real video exists at media/<name>.mp4 it plays on top (see media.js). */
(function () {
  'use strict';
  var PAL = {
    trust:{a:'#05070d',b:'#0d1627',fg:'235,240,250',ac:'201,179,126'},
    steel:{a:'#04080a',b:'#0b1517',fg:'207,227,230',ac:'111,211,200',hud:'232,176,74'},
    defense:{a:'#050806',b:'#0d1510',fg:'220,235,224',ac:'143,179,154',hud:'200,220,150'},
    energy:{a:'#0a0704',b:'#1a1008',fg:'250,235,215',ac:'240,162,58'},
    industrial:{a:'#06090e',b:'#0e1622',fg:'225,236,248',ac:'127,178,229'},
    finance:{a:'#050907',b:'#0c1712',fg:'240,236,220',ac:'217,196,138'},
    health:{a:'#060a11',b:'#0e1a2a',fg:'232,244,250',ac:'143,208,232'},
    tech:{a:'#060612',b:'#12123a',fg:'232,232,255',ac:'138,140,255'},
    consumer:{a:'#0b0608',b:'#1d0e14',fg:'252,236,232',ac:'240,138,122'},
    logistics:{a:'#04090b',b:'#0a1a20',fg:'224,244,244',ac:'90,208,208'},
    sand:{a:'#0b0906',b:'#1c150d',fg:'250,242,230',ac:'226,196,150'},
    green:{a:'#050a07',b:'#0c1a12',fg:'228,244,234',ac:'120,200,150'}
  };
  var rgba = function (c, a) { return 'rgba(' + c + ',' + Math.max(0, Math.min(1, a)).toFixed(3) + ')'; };
  var TAU = Math.PI * 2;
  var sn = function (x) { return Math.sin(x) * 0.5 + 0.5; };
  var hash = function (n) { var x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

  var SCENES = {
    /* light converging on a point: brand, trust, momentum */
    lines: function (c, w, h, t, p) {
      var cx = w * 0.5, cy = h * 0.54, n = 96, R = Math.max(w, h);
      var g = c.createRadialGradient(cx, cy, 0, cx, cy, h * 0.5);
      g.addColorStop(0, rgba(p.ac, 0.16 + 0.05 * Math.sin(t * 0.8))); g.addColorStop(1, rgba(p.ac, 0));
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      for (var i = 0; i < n; i++) {
        var a = (i / n) * TAU + t * 0.035, k = hash(i + 1);
        var r0 = h * (0.05 + 0.05 * sn(t * 0.5 + i)), r1 = R * (0.5 + 0.4 * hash(i + 9));
        c.strokeStyle = rgba(i % 12 === 0 ? p.ac : p.fg, 0.03 + 0.17 * k * (i % 12 === 0 ? 1.4 : 1));
        c.lineWidth = i % 12 === 0 ? 1.4 : 1;
        c.beginPath(); c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.6); c.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.6); c.stroke();
      }
    },
    /* flowing terrain lines: continuity, depth */
    contours: function (c, w, h, t, p) {
      var rows = 30;
      for (var j = 0; j < rows; j++) {
        var f = j / rows, y0 = h * (0.2 + 0.78 * f);
        c.strokeStyle = rgba(j % 7 === 0 ? p.ac : p.fg, 0.05 + 0.13 * f + (j % 7 === 0 ? 0.1 : 0)); c.lineWidth = 1;
        c.beginPath();
        for (var x = -10; x <= w + 10; x += 12) {
          var y = y0 + Math.sin(x * 0.006 + t * 0.22 + j * 0.34) * (14 + 26 * f) + Math.sin(x * 0.015 - t * 0.17 + j) * 6;
          if (x < 0) c.moveTo(x, y); else c.lineTo(x, y);
        }
        c.stroke();
      }
    },
    /* perspective grid rolling toward the viewer: precision, forward motion */
    grid: function (c, w, h, t, p) {
      var hy = h * 0.46, vx = w * 0.5, N = 22;
      var g = c.createLinearGradient(0, hy - 60, 0, hy + 60); g.addColorStop(0, rgba(p.ac, 0)); g.addColorStop(0.5, rgba(p.ac, 0.14)); g.addColorStop(1, rgba(p.ac, 0));
      c.fillStyle = g; c.fillRect(0, hy - 60, w, 120);
      for (var k = 0; k < N; k++) {
        var z = ((k + t * 0.42) % N) / N, y = hy + (h - hy) * Math.pow(z, 2.3);
        c.strokeStyle = rgba(p.fg, 0.03 + 0.2 * z); c.lineWidth = 1; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      }
      for (var i = -16; i <= 16; i++) {
        c.strokeStyle = rgba(i % 4 === 0 ? p.ac : p.fg, i % 4 === 0 ? 0.2 : 0.08); c.beginPath(); c.moveTo(vx + i * 6, hy); c.lineTo(vx + i * w * 0.14, h); c.stroke();
      }
    },
    /* radar sweep: vigilance, security */
    radar: function (c, w, h, t, p) {
      var cx = w * 0.5, cy = h * 0.56, R = Math.min(w, h) * 0.46, a0 = (t * 0.7) % TAU;
      c.lineWidth = 1;
      for (var r = 1; r <= 4; r++) { c.strokeStyle = rgba(p.fg, 0.12); c.beginPath(); c.arc(cx, cy, R * r / 4, 0, TAU); c.stroke(); }
      c.strokeStyle = rgba(p.fg, 0.1); c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
      for (var i = 0; i < 120; i++) { var a = i / 120 * TAU, l = i % 10 === 0 ? 14 : 6; c.strokeStyle = rgba(p.fg, i % 10 === 0 ? 0.35 : 0.16); c.beginPath(); c.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); c.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l)); c.stroke(); }
      for (var s = 0; s < 46; s++) { c.fillStyle = rgba(p.ac, 0.20 * (1 - s / 46)); c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R, a0 - s * 0.018 - 0.018, a0 - s * 0.018); c.closePath(); c.fill(); }
      c.strokeStyle = rgba(p.ac, 0.8); c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R); c.stroke();
      for (var b = 0; b < 7; b++) {
        var ba = hash(b + 3) * TAU, br = R * (0.25 + 0.65 * hash(b + 11)), d = ((a0 - ba) % TAU + TAU) % TAU, v = Math.max(0, 1 - d / 2.2);
        c.fillStyle = rgba(p.hud || p.ac, 0.9 * v); c.beginPath(); c.arc(cx + Math.cos(ba) * br, cy + Math.sin(ba) * br, 3, 0, TAU); c.fill();
      }
    },
    /* precision dials and rotating rings: mechanical excellence */
    dial: function (c, w, h, t, p) {
      var cx = w * 0.5, cy = h * 0.54, R = Math.min(w, h) * 0.46;
      var rings = [[0.30, 60, 0.20], [0.46, 120, -0.12], [0.62, 36, 0.09], [0.78, 90, -0.06], [0.94, 24, 0.04]];
      rings.forEach(function (rg, idx) {
        var r = R * rg[0], n = rg[1], rot = t * rg[2];
        c.strokeStyle = rgba(p.fg, 0.14); c.lineWidth = 1; c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.stroke();
        for (var i = 0; i < n; i++) {
          var a = rot + i / n * TAU, l = i % 5 === 0 ? 11 : 5;
          c.strokeStyle = rgba(i % 5 === 0 ? p.ac : p.fg, i % 5 === 0 ? 0.55 : 0.2);
          c.beginPath(); c.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); c.lineTo(cx + Math.cos(a) * (r - l), cy + Math.sin(a) * (r - l)); c.stroke();
        }
        c.strokeStyle = rgba(p.hud || p.ac, 0.7); c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, r, rot * 2 + idx, rot * 2 + idx + 0.5); c.stroke(); c.lineWidth = 1;
      });
      c.strokeStyle = rgba(p.fg, 0.3); c.beginPath(); c.moveTo(cx - 14, cy); c.lineTo(cx + 14, cy); c.moveTo(cx, cy - 14); c.lineTo(cx, cy + 14); c.stroke();
    },
    /* drifting network: connection, systems */
    network: function (c, w, h, t, p) {
      var n = 48, pts = [];
      for (var i = 0; i < n; i++) pts.push([w * (0.06 + 0.88 * sn(hash(i) * 20 + t * 0.07 * (0.5 + hash(i + 5)))), h * (0.1 + 0.8 * sn(hash(i + 50) * 20 + t * 0.06 * (0.5 + hash(i + 8))))]);
      var lim = Math.min(w, h) * 0.26;
      for (var a = 0; a < n; a++) for (var b = a + 1; b < n; b++) {
        var d = Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
        if (d < lim) { c.strokeStyle = rgba(p.fg, 0.16 * (1 - d / lim)); c.beginPath(); c.moveTo(pts[a][0], pts[a][1]); c.lineTo(pts[b][0], pts[b][1]); c.stroke(); }
      }
      for (var i2 = 0; i2 < n; i2++) { c.fillStyle = rgba(i2 % 9 === 0 ? p.ac : p.fg, i2 % 9 === 0 ? 0.9 : 0.45); c.beginPath(); c.arc(pts[i2][0], pts[i2][1], i2 % 9 === 0 ? 3 : 1.6, 0, TAU); c.fill(); }
    },
    /* routes and arcs: movement across distance */
    routes: function (c, w, h, t, p) {
      var P = [[.12,.62],[.3,.38],[.46,.66],[.62,.34],[.78,.58],[.9,.4],[.5,.2]].map(function (q) { return [q[0] * w, q[1] * h]; });
      var E = [[0,1],[1,2],[2,3],[3,4],[4,5],[1,3],[2,4],[6,3],[6,1]];
      E.forEach(function (e, i) {
        var a = P[e[0]], b = P[e[1]], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 - Math.abs(b[0] - a[0]) * 0.28;
        c.strokeStyle = rgba(p.fg, 0.16); c.setLineDash([2, 6]); c.lineDashOffset = -t * 6; c.beginPath(); c.moveTo(a[0], a[1]); c.quadraticCurveTo(mx, my, b[0], b[1]); c.stroke(); c.setLineDash([]);
        var u = (t * 0.13 + i * 0.17) % 1, x = (1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * mx + u * u * b[0], y = (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * my + u * u * b[1];
        c.fillStyle = rgba(p.ac, 0.95); c.beginPath(); c.arc(x, y, 2.6, 0, TAU); c.fill();
      });
      P.forEach(function (q) { c.strokeStyle = rgba(p.ac, 0.7); c.beginPath(); c.arc(q[0], q[1], 6, 0, TAU); c.stroke(); c.fillStyle = rgba(p.fg, 0.8); c.beginPath(); c.arc(q[0], q[1], 2, 0, TAU); c.fill(); });
    },
    /* concentric pulses: care, presence, calm */
    pulse: function (c, w, h, t, p) {
      var cx = w * 0.5, cy = h * 0.54, R = Math.max(w, h) * 0.6;
      for (var i = 0; i < 6; i++) {
        var u = ((t * 0.14 + i / 6) % 1), r = R * Math.pow(u, 0.8);
        c.strokeStyle = rgba(i % 2 ? p.fg : p.ac, 0.3 * (1 - u)); c.lineWidth = 1.2; c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.stroke();
      }
      var g = c.createRadialGradient(cx, cy, 0, cx, cy, h * 0.3); g.addColorStop(0, rgba(p.ac, 0.22)); g.addColorStop(1, rgba(p.ac, 0)); c.fillStyle = g; c.fillRect(0, 0, w, h);
    },
    /* rising lines: growth, capital, momentum */
    rise: function (c, w, h, t, p) {
      for (var g = 1; g < 6; g++) { c.strokeStyle = rgba(p.fg, 0.06); c.beginPath(); c.moveTo(0, h * g / 6); c.lineTo(w, h * g / 6); c.stroke(); }
      var prog = Math.min(1, ((t * 0.12) % 1.25) / 1);
      for (var L = 0; L < 5; L++) {
        c.strokeStyle = rgba(L === 0 ? p.ac : p.fg, L === 0 ? 0.9 : 0.12 + 0.05 * L); c.lineWidth = L === 0 ? 2 : 1; c.beginPath();
        var steps = 80, last = 0;
        for (var i = 0; i <= steps * prog; i++) {
          var x = w * i / steps, base = h * (0.82 - 0.5 * Math.pow(i / steps, 1.15)) - L * h * 0.035;
          var y = base + Math.sin(i * 0.5 + L * 2 + t * 0.3) * h * 0.02 * (L + 1) + (hash(i + L * 13) - 0.5) * h * 0.02;
          if (i === 0) c.moveTo(x, y); else c.lineTo(x, y); last = [x, y];
        }
        c.stroke();
        if (L === 0 && last) { c.fillStyle = rgba(p.ac, 1); c.beginPath(); c.arc(last[0], last[1], 4, 0, TAU); c.fill(); }
      }
    },
    /* soft drifting light: warmth, consumer, human */
    particles: function (c, w, h, t, p) {
      for (var i = 0; i < 90; i++) {
        var s = 0.3 + hash(i) * 1.4, x = (hash(i + 3) * w + Math.sin(t * 0.1 * s + i) * 40 + t * 8 * s) % (w + 40) - 20, y = (hash(i + 7) * h + Math.cos(t * 0.12 * s + i) * 30) % h, r = 1 + hash(i + 11) * (i % 6 === 0 ? 9 : 3);
        var g = c.createRadialGradient(x, y, 0, x, y, r * 2.4); g.addColorStop(0, rgba(i % 5 === 0 ? p.ac : p.fg, 0.35 * s / 1.7)); g.addColorStop(1, rgba(p.fg, 0));
        c.fillStyle = g; c.beginPath(); c.arc(x, y, r * 2.4, 0, TAU); c.fill();
      }
    }
  };

  function init(root) {
    var canvas = root.querySelector('.cine-canvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var names = (root.getAttribute('data-scenes') || 'lines,contours').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return SCENES[s]; });
    var pal = PAL[root.getAttribute('data-pal')] || PAL.trust;
    var caps = root.querySelectorAll('.cine-captions p');
    var DUR = 7.5, FADE = 1.4;
    var w = 0, h = 0, dpr = 1, running = false, start = 0, raf = 0, shown = -1;
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

    function resize() {
      var r = root.getBoundingClientRect(); dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = Math.max(320, Math.round(r.width)); h = Math.max(240, Math.round(r.height));
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function draw(sec) {
      var g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, pal.a); g.addColorStop(1, pal.b);
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      var cycle = names.length * DUR, tt = sec % cycle, idx = Math.floor(tt / DUR), local = tt - idx * DUR;
      var next = (idx + 1) % names.length, fadeStart = DUR - FADE;
      var mix = local > fadeStart ? (local - fadeStart) / FADE : 0, e = mix * mix * (3 - 2 * mix);
      function scene(n, a, loc) {
        if (a <= 0.002) return;
        ctx.save(); ctx.globalAlpha = a;
        var s = 1 + 0.05 * (loc / DUR); ctx.translate(w / 2, h / 2); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2);
        SCENES[names[n]](ctx, w, h, sec + n * 11, pal); ctx.restore();
      }
      scene(idx, 1 - e, local);
      if (names.length > 1) scene(next, e, 0);
      if (mix > 0 && mix < 1) { /* a thin, slow sweep of light as one scene gives way to the next */
        var x = w * (-0.1 + 1.2 * mix), sg = ctx.createLinearGradient(x - 120, 0, x + 120, 0);
        sg.addColorStop(0, rgba(pal.ac, 0)); sg.addColorStop(0.5, rgba(pal.fg, 0.10)); sg.addColorStop(1, rgba(pal.ac, 0));
        ctx.globalAlpha = 1; ctx.fillStyle = sg; ctx.fillRect(x - 120, 0, 240, h);
      }
      if (idx !== shown && caps.length) { shown = idx; caps.forEach(function (p, i) { p.classList.toggle('on', i === idx % caps.length); }); }
    }
    function frame(now) { if (!running) return; draw((now - start) / 1000); raf = requestAnimationFrame(frame); }
    function play() { if (running || reduce) return; running = true; start = performance.now() - (start ? 0 : 0); raf = requestAnimationFrame(frame); }
    function pause() { running = false; cancelAnimationFrame(raf); }

    resize(); window.addEventListener('resize', function () { resize(); if (!running) draw(3); });
    if (reduce) { draw(3); caps.forEach(function (p, i) { p.classList.toggle('on', i === 0); }); return; }
    if ('IntersectionObserver' in window) new IntersectionObserver(function (en) { en[0].isIntersecting ? play() : pause(); }, { threshold: 0.05 }).observe(root); else play();
    document.addEventListener('visibilitychange', function () { document.hidden ? pause() : play(); });
  }
  document.querySelectorAll('.cine').forEach(init);
})();
