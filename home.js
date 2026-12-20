/* Homepage film controls and fixed-header state. */
(function () {
  'use strict';
  var header = document.getElementById('site-header');
  var video = document.getElementById('homeHeroVideo');
  var toggle = document.getElementById('heroFilmToggle');
  if (!header || !video || !toggle) return;

  var label = toggle.querySelector('.film-toggle-label');
  var icon = toggle.querySelector('.film-toggle-icon');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var manifest = video.getAttribute('data-dash-manifest');
  var player = null;

  function setPlaybackUI(playing) {
    toggle.setAttribute('aria-pressed', playing ? 'false' : 'true');
    toggle.setAttribute('aria-label', playing ? 'Pause background film' : 'Play background film');
    if (label) label.textContent = playing ? 'Pause film' : 'Play film';
    if (icon) icon.textContent = playing ? 'Ⅱ' : '▶';
  }

  toggle.addEventListener('click', function () {
    if (video.paused) {
      var playRequest = video.play();
      if (playRequest && typeof playRequest.catch === 'function') {
        playRequest.catch(function (error) {
          setPlaybackUI(false);
          console.error('Consilium hero film could not start:', error);
        });
      }
    } else {
      video.pause();
    }
  });

  video.addEventListener('play', function () { setPlaybackUI(true); });
  video.addEventListener('pause', function () { setPlaybackUI(false); });
  video.addEventListener('error', function () {
    toggle.disabled = true;
    toggle.setAttribute('aria-label', 'Background film unavailable');
    if (label) label.textContent = 'Film unavailable';
    console.error('Consilium hero film failed to load. Check the supplied video source and network access.');
  });

  if (!manifest) {
    toggle.disabled = true;
    if (label) label.textContent = 'Film unavailable';
    console.error('Consilium hero film manifest is missing.');
  } else if (!window.dashjs || !window.dashjs.MediaPlayer) {
    toggle.disabled = true;
    if (label) label.textContent = 'Film unavailable';
    console.error('Consilium hero film requires the DASH playback library.');
  } else {
    player = window.dashjs.MediaPlayer().create();
    player.on(window.dashjs.MediaPlayer.events.ERROR, function (event) {
      setPlaybackUI(false);
      toggle.disabled = true;
      toggle.setAttribute('aria-label', 'Background film unavailable');
      if (label) label.textContent = 'Film unavailable';
      console.error('Consilium hero film playback error:', event);
    });
    player.initialize(video, manifest, !reducedMotion);
    if (reducedMotion) {
      video.pause();
      setPlaybackUI(false);
    }
  }

  function updateHeader() {
    header.classList.toggle('is-scrolled', window.scrollY > 24);
  }
  updateHeader();
  window.addEventListener('scroll', updateHeader, { passive: true });
})();
