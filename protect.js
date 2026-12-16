/* Deterrents for the template previews: no context menu, no dragging, no selection, no printing.
   These raise the effort needed to copy a preview; they cannot stop a determined screenshot. The real protection is that
   previews are low-resolution, watermarked images and the working source code is never sent to the browser before purchase. */
(function () {
  'use strict';
  var block = function (e) { if (e.target.closest && e.target.closest('.protect')) e.preventDefault(); };
  document.addEventListener('contextmenu', block);
  document.addEventListener('dragstart', block);
  document.addEventListener('copy', block);
  document.addEventListener('cut', block);
  document.addEventListener('keydown', function (e) {
    var k = String(e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'p' || k === 'u')) e.preventDefault();
  });
})();
