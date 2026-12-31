'use strict';

// Batch 4 — Public Theme Application: DOM-applying orchestrator.
// Never throws out of applyTheme()/clearTheme(); any unexpected error is
// caught and falls back to the unmodified default design.
(function () {
  const TOKEN_KEYS = (window.ThemeValidation && window.ThemeValidation.THEMEABLE_TOKEN_KEYS) || [];
  const IMAGE_PRELOAD_TIMEOUT_MS = 8000;

  let originalsCaptured = false;
  let originalHeroHeadlineText = '';
  let originalBrandLogoSrc = '';
  let originalBrandLogoHidden = true;
  let brandLogoEl = null;
  let stopEffect = null;

  let heroHeadlineEl = null;
  let heroSubtextEl = null;
  let effectCanvasEl = null;

  // Independent sequence counters and cancel hooks for hero and
  // background image preloads so stale loads are discarded cleanly on
  // update, reset, or teardown without interfering with each other.
  let heroImageSeq = 0;
  let backgroundImageSeq = 0;
  let activeHeroPreloadCancel = null;
  let activeBackgroundPreloadCancel = null;

  function captureOriginalsOnce() {
    if (originalsCaptured) return;
    heroHeadlineEl = document.getElementById('hero-headline');
    brandLogoEl = document.getElementById('brand-logo');
    if (brandLogoEl) {
      originalBrandLogoSrc = brandLogoEl.getAttribute('src') || '';
      originalBrandLogoHidden = brandLogoEl.hidden;
    }
    heroSubtextEl = document.getElementById('theme-hero-subtext');
    effectCanvasEl = document.getElementById('theme-effect-canvas');
    originalHeroHeadlineText = heroHeadlineEl ? heroHeadlineEl.textContent : '';
    originalsCaptured = true;
  }

  function applyTokens(tokens) {
    const root = document.documentElement;
    TOKEN_KEYS.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(tokens, key)) {
        root.style.setProperty(key, tokens[key]);
      } else {
        root.style.removeProperty(key);
      }
    });
  }

  function clearTokens() {
    const root = document.documentElement;
    TOKEN_KEYS.forEach((key) => root.style.removeProperty(key));
  }

  // Hero headline and subtext use `.textContent` exclusively.
  function applyHeroText(heroHeadline, heroSubtext) {
    if (heroHeadlineEl) {
      heroHeadlineEl.textContent = heroHeadline || originalHeroHeadlineText;
    }
    if (heroSubtextEl) {
      if (heroSubtext) {
        heroSubtextEl.textContent = heroSubtext;
        heroSubtextEl.hidden = false;
      } else {
        heroSubtextEl.textContent = '';
        heroSubtextEl.hidden = true;
      }
    }
  }

  function applyLogoImage(logoImageUrl) {
    const logoUrl = logoImageUrl || originalBrandLogoSrc;
    if (brandLogoEl) {
      if (logoUrl) {
        brandLogoEl.src = logoUrl;
        brandLogoEl.hidden = false;
      } else {
        brandLogoEl.removeAttribute('src');
        brandLogoEl.hidden = originalBrandLogoHidden;
      }
    }
    document.querySelectorAll('.wheel-hub-logo').forEach((img) => {
      if (logoUrl) img.src = logoUrl;
      else img.removeAttribute('src');
    });
  }

  function clearHeroText() {
    if (heroHeadlineEl) heroHeadlineEl.textContent = originalHeroHeadlineText;
    if (heroSubtextEl) {
      heroSubtextEl.textContent = '';
      heroSubtextEl.hidden = true;
    }
  }

  function preloadImage(url) {
    if (!url) {
      return {
        promise: Promise.resolve(false),
        cancel: () => {},
      };
    }

    let img = new Image();
    let timeoutHandle = null;
    let settled = false;
    let resolveFn = null;

    const cleanup = () => {
      if (timeoutHandle !== null) {
        window.clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      if (img) {
        img.onload = null;
        img.onerror = null;
        img = null;
      }
    };

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (resolveFn) {
        resolveFn(ok);
        resolveFn = null;
      }
    };

    const promise = new Promise((resolve) => {
      resolveFn = resolve;
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      timeoutHandle = window.setTimeout(() => finish(false), IMAGE_PRELOAD_TIMEOUT_MS);
      img.src = url;
    });

    const cancel = () => {
      finish(false);
    };

    return { promise, cancel };
  }

  function cancelHeroImagePreload() {
    heroImageSeq += 1;
    if (typeof activeHeroPreloadCancel === 'function') {
      const cancelFn = activeHeroPreloadCancel;
      activeHeroPreloadCancel = null;
      cancelFn();
    }
    return heroImageSeq;
  }

  function cancelBackgroundImagePreload() {
    backgroundImageSeq += 1;
    if (typeof activeBackgroundPreloadCancel === 'function') {
      const cancelFn = activeBackgroundPreloadCancel;
      activeBackgroundPreloadCancel = null;
      cancelFn();
    }
    return backgroundImageSeq;
  }

  function cancelPendingImageLoads() {
    cancelHeroImagePreload();
    cancelBackgroundImagePreload();
  }

  function cssUrl(value) {
    return `url("${String(value).replace(/["\\]/g, '\\$&')}")`;
  }

  async function applyHeroImage(heroImageUrl) {
    const requestSeq = cancelHeroImagePreload();
    const root = document.documentElement;
    if (!heroImageUrl) {
      root.style.removeProperty('--theme-hero-bg-image');
      return;
    }

    const handle = preloadImage(heroImageUrl);
    activeHeroPreloadCancel = handle.cancel;
    const ok = await handle.promise;
    if (requestSeq !== heroImageSeq) {
      return;
    }
    activeHeroPreloadCancel = null;

    try {
      if (ok) {
        root.style.setProperty('--theme-hero-bg-image', cssUrl(heroImageUrl));
      } else {
        root.style.removeProperty('--theme-hero-bg-image');
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('ThemeEngine.applyHeroImage: unexpected error while updating hero image:', err);
    }
  }

  async function applyBackgroundImage(backgroundImageUrl) {
    const requestSeq = cancelBackgroundImagePreload();
    const root = document.documentElement;
    if (!backgroundImageUrl) {
      root.style.removeProperty('--theme-page-bg-image');
      document.body.classList.remove('theme-has-background-image');
      return;
    }

    const handle = preloadImage(backgroundImageUrl);
    activeBackgroundPreloadCancel = handle.cancel;
    const ok = await handle.promise;
    if (requestSeq !== backgroundImageSeq) {
      return;
    }
    activeBackgroundPreloadCancel = null;

    try {
      if (ok) {
        root.style.setProperty('--theme-page-bg-image', cssUrl(backgroundImageUrl));
        document.body.classList.add('theme-has-background-image');
      } else {
        root.style.removeProperty('--theme-page-bg-image');
        document.body.classList.remove('theme-has-background-image');
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('ThemeEngine.applyBackgroundImage: unexpected error while updating background image:', err);
    }
  }

  function applyCardAndButtonStyle(cardStyle, buttonStyle, wheelTheme) {
    document.body.classList.toggle('theme-card-festive-border', cardStyle === 'festive-border');
    document.body.classList.toggle('theme-btn-festive', buttonStyle === 'festive');
    const wheelThemes = ['christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy'];
    document.body.classList.remove(...wheelThemes.map((id) => `theme-wheel-${id}`));
    if (wheelThemes.includes(wheelTheme)) document.body.classList.add(`theme-wheel-${wheelTheme}`);
  }

  // Full-page Decorative Frame (expanded): exactly one of three mutually
  // exclusive preset classes, or none at all. Always removes all three
  // first — never additive — so switching presets (including rapidly, via
  // Live Preview) can never leave two different frames' decorations
  // overlapping, and so a value that fails validation (sanitizeThemeConfig
  // already defaults an unrecognized id back to 'none') cleanly reverts to
  // no frame rather than leaving a stale one applied.
  const PAGE_FRAME_PRESET_IDS = ['christmas', 'elegant-ornaments', 'winter-wonderland'];

  function applyPageFrame(pageFrame) {
    document.body.classList.remove(...PAGE_FRAME_PRESET_IDS.map((id) => `theme-page-frame-${id}`));
    if (PAGE_FRAME_PRESET_IDS.includes(pageFrame)) {
      document.body.classList.add(`theme-page-frame-${pageFrame}`);
    }
  }

  function stopCurrentEffect() {
    if (typeof stopEffect === 'function') {
      const stopFn = stopEffect;
      stopEffect = null;
      try {
        stopFn();
      } catch {
        // Cleanup must never throw into the caller.
      }
    } else {
      stopEffect = null;
    }
  }

  function applyEffect(effectId) {
    stopCurrentEffect();
    if (!window.ThemeEffects || !effectCanvasEl) return;
    stopEffect = window.ThemeEffects.mountEffect(effectId, effectCanvasEl);
  }

  function clearTheme() {
    captureOriginalsOnce();
    try {
      cancelPendingImageLoads();
      clearTokens();
      clearHeroText();
      applyLogoImage(undefined);
      document.documentElement.style.removeProperty('--theme-hero-bg-image');
      document.documentElement.style.removeProperty('--theme-hero-overlay-darkness');
      document.documentElement.style.removeProperty('--theme-page-bg-image');
      document.body.classList.remove('theme-has-background-image', 'theme-card-festive-border', 'theme-btn-festive', 'theme-wheel-christmas-wreath', 'theme-wheel-golden-christmas', 'theme-wheel-winter-wonderland', 'theme-wheel-elegant-burgundy');
      applyPageFrame('none');
      stopCurrentEffect();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('ThemeEngine.clearTheme: unexpected error while restoring the default design (continuing regardless):', err);
    }
  }

  function applyTheme(rawTheme) {
    captureOriginalsOnce();
    try {
      if (!rawTheme || typeof rawTheme !== 'object' || !window.ThemeValidation) {
        clearTheme();
        return;
      }
      const config = window.ThemeValidation.sanitizeThemeConfig(rawTheme.config);

      applyTokens(config.tokens);
      applyHeroText(config.heroHeadline, config.heroSubtext);
      applyLogoImage(config.logoImageUrl);
      applyCardAndButtonStyle(config.cardStyle, config.buttonStyle, config.wheelTheme);
      document.documentElement.style.setProperty('--theme-hero-overlay-darkness', String(1 - (config.heroImageOpacity / 100)));
      applyPageFrame(config.pageFrame);
      applyEffect(config.effect);
      applyHeroImage(config.heroImageUrl);
      applyBackgroundImage(config.backgroundImageUrl);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('ThemeEngine.applyTheme: unexpected error, falling back to the default design:', err);
      clearTheme();
    }
  }

  window.ThemeEngine = { applyTheme, clearTheme, cancelPendingImageLoads };
})();