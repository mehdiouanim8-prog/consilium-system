/* Consilium intro: four blades are thrown in one by one, the star locks, the name fades in,
   then the logo flies onto the real header logo and the black screen lifts. */
(function () {
  'use strict';
  var root = document.documentElement;
  var intro = document.getElementById('intro');
  if (!intro || !root.classList.contains('intro-on')) return;

  function finish() {
    root.classList.remove('intro-on');
    if (intro.parentNode) intro.parentNode.removeChild(intro);
  }

  try {
    var NS = 'http://www.w3.org/2000/svg';
    var S = Math.SQRT1_2;
    var svg = document.getElementById('i-star');
    var pieces = document.getElementById('i-pieces');
    var shake = document.getElementById('i-shake');
    var finalStar = document.getElementById('i-final');
    var word = document.getElementById('i-word');

    /* Four solid blades. Together they are exactly the header star. Each flies tip-first
       along its own axis, like a thrown knife, from a different side of the screen. */
    var BLADES = [
      { dir: [0, 1],  tip: 50, pts: '50,0 59,39 59,61 50,100 41,61 41,39' },         /* 1 foundation: from below */
      { dir: [-1, 0], tip: 50, pts: '0,50 34,43 66,43 100,50 66,57 34,57' },         /* 2 from the left */
      { dir: [S, -S], tip: 49, pts: '84,16 66,43 41,61 16,84 34,57 59,39' },         /* 3 from the top-right */
      { dir: [S, S],  tip: 49, pts: '16,16 34,43 59,61 84,84 66,57 41,39' }          /* 4 from the bottom-right */
    ];

    var START = 450;   /* pure black before the first throw */
    var GAP = 560;     /* time between throws */
    var FLY = 240;     /* one throw: a little faster */
    var HIT = 0.86;    /* share of the throw at which the blade bites in */

    var px = svg.getBoundingClientRect().width / 100;                 /* screen px per SVG unit */
    var D = (Math.max(innerWidth, innerHeight) / 2) / px + 130;        /* just beyond the screen edge */

    function el(name, attrs, parent) {
      var n = document.createElementNS(NS, name);
      for (var k in attrs) n.setAttribute(k, attrs[k]);
      if (parent) parent.appendChild(n);
      return n;
    }
    var defs = el('defs', {}, svg);

    var lastLand = 0;
    BLADES.forEach(function (b, i) {
      var dx = b.dir[0], dy = b.dir[1];
      var launch = START + i * GAP;
      var land = launch + FLY * HIT;
      lastLand = land;
      var from = 'translate(' + (dx * D) + 'px,' + (dy * D) + 'px)';
      var bite = 'translate(' + (-dx * 6) + 'px,' + (-dy * 6) + 'px)';

      /* speed line behind the blade, fading to nothing */
      var gid = 'sg' + i;
      var rot = Math.atan2(-dx, dy) * 180 / Math.PI;
      var grad = el('linearGradient', { id: gid, gradientUnits: 'userSpaceOnUse', x1: 50, y1: 50 + b.tip, x2: 50, y2: 50 + b.tip + 230 }, defs);
      el('stop', { offset: 0, 'stop-color': '#fff', 'stop-opacity': .55 }, grad);
      el('stop', { offset: 1, 'stop-color': '#fff', 'stop-opacity': 0 }, grad);
      var streakWrap = el('g', {}, pieces);
      var streakRot = el('g', { transform: 'rotate(' + rot + ' 50 50)' }, streakWrap);
      el('polygon', { points: (50 - 3.2) + ',' + (50 + b.tip) + ' ' + (50 + 3.2) + ',' + (50 + b.tip) + ' 50,' + (50 + b.tip + 230), fill: 'url(#' + gid + ')' }, streakRot);
      streakWrap.style.opacity = 0;
      streakWrap.animate([
        { transform: from, opacity: 1, offset: 0 },
        { transform: bite, opacity: 1, offset: HIT },
        { transform: 'none', opacity: 0, offset: 1 }
      ], { duration: FLY, delay: launch, fill: 'both', easing: 'linear' });

      /* the blade itself: flat out, then a hard stop */
      var g = el('g', { 'class': 'blade' }, pieces);
      el('polygon', { points: b.pts }, g);
      g.style.opacity = 0;
      g.animate([
        { transform: from, opacity: 1, offset: 0, easing: 'linear' },
        { transform: bite, opacity: 1, offset: HIT, easing: 'cubic-bezier(.2,.9,.3,1)' },
        { transform: 'none', opacity: 1, offset: 1 }
      ], { duration: FLY, delay: launch, fill: 'both' });

      /* the whole mark recoils along the blade's axis */
      var m = i === BLADES.length - 1 ? 5 : 3;
      shake.animate([
        { transform: 'none' },
        { transform: 'translate(' + (-dx * m) + 'px,' + (-dy * m) + 'px)', offset: .3 },
        { transform: 'none' }
      ], { duration: 200, delay: land, easing: 'ease-out' });
    });

    /* the last blade lands: the pieces become the one exact header star, with one flash */
    var done = lastLand + 40;
    finalStar.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: done, fill: 'forwards' });
    pieces.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: done + 1, fill: 'forwards' });
    svg.animate([
      { filter: 'drop-shadow(0 0 0 rgba(255,255,255,0))' },
      { filter: 'drop-shadow(0 0 20px rgba(255,255,255,.85))', offset: .25 },
      { filter: 'drop-shadow(0 0 0 rgba(255,255,255,0))' }
    ], { duration: 900, delay: lastLand, easing: 'ease-out' });

    /* the name: each letter rises out of soft focus, one after another, with a faint glow */
    var nameAt = lastLand + 300;
    var LET = 70, LDUR = 800;
    var letters = word.textContent.split('');
    word.textContent = '';
    var spans = letters.map(function (ch) {
      var sp = document.createElement('span');
      sp.className = 'i-l'; sp.textContent = ch; word.appendChild(sp); return sp;
    });
    var fontReady = (document.fonts && document.fonts.load)
      ? Promise.race([document.fonts.load('600 46px "IBM Plex Sans Condensed"'), new Promise(function (r) { setTimeout(r, 1500); })])
      : Promise.resolve();
    setTimeout(function () {
      fontReady.then(function () {
        spans.forEach(function (sp, k) {
          sp.animate([
            { opacity: 0, transform: 'translateY(16px)', filter: 'blur(8px)' },
            { opacity: 1, transform: 'none', filter: 'blur(0px)' }
          ], { duration: LDUR, delay: k * LET, fill: 'forwards', easing: 'cubic-bezier(.16,1,.3,1)' });
        });
        word.animate([
          { textShadow: '0 0 0 rgba(255,255,255,0)' },
          { textShadow: '0 0 26px rgba(255,255,255,.5)', offset: .55 },
          { textShadow: '0 0 0 rgba(255,255,255,0)' }
        ], { duration: spans.length * LET + LDUR + 300 });
      });
    }, nameAt);

    /* then everything settles onto the real logo in the header */
    var handoffAt = nameAt + spans.length * LET + LDUR + 600;
    var HAND = 1000;
    setTimeout(function () {
      (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () {
        word.textContent = 'Consilium'; word.style.textShadow = 'none';
        var hStar = document.querySelector('.sb-brand .sb-star');
        var hWord = document.querySelector('.sb-brand span');
        if (!hStar || !hWord) { fadeOut(); return; }

        function move(node, target, targetColor) {
          var a = node.getBoundingClientRect(), t = target.getBoundingClientRect();
          var s = t.width / a.width;
          var tx = (t.left + t.width / 2) - (a.left + a.width / 2);
          var ty = (t.top + t.height / 2) - (a.top + a.height / 2);
          return node.animate([
            { transform: 'none', color: '#fff' },
            { transform: 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')', color: targetColor }
          ], { duration: HAND, fill: 'forwards', easing: 'cubic-bezier(.65,0,.3,1)' });
        }
        var starAnim = move(svg, hStar, getComputedStyle(hStar).color);
        move(word, hWord, getComputedStyle(hWord).color);
        intro.animate([{ backgroundColor: '#000' }, { backgroundColor: 'rgba(0,0,0,0)' }],
          { duration: 480, delay: HAND - 520, fill: 'forwards', easing: 'ease-in' });
        starAnim.onfinish = finish;
      });
    }, handoffAt);

    function fadeOut() {
      intro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: 'forwards' }).onfinish = finish;
    }
  } catch (e) {
    finish();
  }
})();
