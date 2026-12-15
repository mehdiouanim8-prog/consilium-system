/* If a real film exists at the path in data-video, it fades in over the generated cinema. Missing files change nothing. */
(function () {
  'use strict';
  document.querySelectorAll('.cine-video[data-video]').forEach(function (video) {
    var src = document.createElement('source');
    src.src = video.getAttribute('data-video'); src.type = 'video/mp4';
    src.addEventListener('error', function () { video.remove(); });
    video.appendChild(src);
    video.addEventListener('loadeddata', function () { video.classList.add('ready'); var p = video.play(); if (p && p.catch) p.catch(function () {}); });
  });
})();
