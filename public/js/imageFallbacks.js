'use strict';

// One shared fallback for every public-menu and dashboard image. Capture
// the error because image load events do not bubble. A data flag prevents
// a broken placeholder path from creating an infinite error loop.
(function installImageFallbacks() {
  const FALLBACK_URL = '/images/image-placeholder.svg';
  document.addEventListener('error', (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    if (image.dataset.fallbackApplied === 'true') return;
    if (image.getAttribute('src') === FALLBACK_URL) return;
    image.dataset.fallbackApplied = 'true';
    image.classList.add('image-load-fallback');
    image.src = FALLBACK_URL;
  }, true);
})();
