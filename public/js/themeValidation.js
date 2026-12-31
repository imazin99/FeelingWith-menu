'use strict';

// Batch 4 — Public Theme Application: pure validation/sanitization logic,
// deliberately separated from the DOM-applying code in themeEngine.js so
// it can be unit-tested directly under Node (tests/unit/
// themeValidation.test.js), with no browser required — same dual-
// environment pattern as public/js/wheelMath.js and public/js/money.js
// (works both in the browser, attached to `window`, and under Node via
// `require`).
//
// Security (Batch 4 spec, Section 11): "Treat all returned theme data as
// untrusted at the frontend boundary." The public /api/menu/theme
// endpoint already validates and whitelists on the server (Batch 1/2), but
// this module re-validates independently on the client rather than
// trusting the network response blindly.
//
// The allow-lists below are deliberately duplicated from, rather than
// imported from, src/config/themeTokens.js and src/config/
// themeEffects.js — this is a browser script with no bundler/module
// system (same reason public/js/views/themes.js, Batch 3, duplicates the
// same two lists). Keep all three copies (here, themes.js, and the
// server-side originals) in sync if the allow-lists ever change.

const THEMEABLE_TOKEN_KEYS = [
  '--primary',
  '--secondary',
  '--gold',
  '--gold-light',
  '--bg',
  '--card-dark',
  '--rose',
  '--text-on-dark',
  '--text-on-light',
  '--text-muted',
  '--border',
  '--danger',
];

const EFFECT_IDS = ['none', 'snowfall', 'confetti', 'sparkle'];
const CARD_STYLE_IDS = ['default', 'festive-border'];
const BUTTON_STYLE_IDS = ['default', 'festive'];
const WHEEL_THEME_IDS = ['default', 'christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy'];
const PAGE_FRAME_IDS = ['none', 'christmas', 'elegant-ornaments', 'winter-wonderland'];

// Byte-identical logic to src/config/themeTokens.js's isValidColorLiteral.
const HEX_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_PATTERN = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
const RGBA_PATTERN = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(1|0|0?\.\d+)\s*\)$/;
const HSL_PATTERN = /^hsl\(\s*(\d{1,3})\s*,\s*(\d{1,3})%\s*,\s*(\d{1,3})%\s*\)$/;
const HSLA_PATTERN = /^hsla\(\s*(\d{1,3})\s*,\s*(\d{1,3})%\s*,\s*(\d{1,3})%\s*,\s*(1|0|0?\.\d+)\s*\)$/;

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const DISALLOWED_URL_CHAR_PATTERN = /[\s"'\\<>]/;
const ALLOWED_DATA_IMAGE_PATTERN = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i;
const VALID_BASE64_BODY_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/;

function inRange(numericString, min, max) {
  const n = Number(numericString);
  return Number.isFinite(n) && n >= min && n <= max;
}

function isValidTokenKey(key) {
  return THEMEABLE_TOKEN_KEYS.includes(key);
}

function isValidColorLiteral(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();

  if (HEX_PATTERN.test(v)) return true;

  let m = RGB_PATTERN.exec(v);
  if (m) {
    const [, r, g, b] = m;
    return [r, g, b].every((c) => inRange(c, 0, 255));
  }

  m = RGBA_PATTERN.exec(v);
  if (m) {
    const [, r, g, b, a] = m;
    return [r, g, b].every((c) => inRange(c, 0, 255)) && inRange(a, 0, 1);
  }

  m = HSL_PATTERN.exec(v);
  if (m) {
    const [, h, s, l] = m;
    return inRange(h, 0, 360) && inRange(s, 0, 100) && inRange(l, 0, 100);
  }

  m = HSLA_PATTERN.exec(v);
  if (m) {
    const [, h, s, l, a] = m;
    return inRange(h, 0, 360) && inRange(s, 0, 100) && inRange(l, 0, 100) && inRange(a, 0, 1);
  }

  return false;
}

function isValidEffectId(id) {
  return EFFECT_IDS.includes(id);
}

function isValidCardStyle(id) {
  return CARD_STYLE_IDS.includes(id);
}

function isValidButtonStyle(id) {
  return BUTTON_STYLE_IDS.includes(id);
}

function isValidBase64Body(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.length % 4 !== 0) return false;
  return VALID_BASE64_BODY_PATTERN.test(value);
}

// Allows only:
//   - Base64 data URLs for image/jpeg, image/png, or image/webp with a
//     non-empty, properly padded base64 body (rejects image/svg+xml,
//     non-base64 data URLs, data:text/html, and all other data schemes)
//   - Valid http:// or https:// URLs
//   - Valid protocol-relative //host/... URLs
//   - Root-relative /path URLs (rejects /\ bypasses)
// Rejects javascript:, vbscript:, blob:, file:, control chars,
// whitespace, quotes, backslashes, and angle brackets.
function isValidImageUrl(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (v.length === 0) return false;
  if (CONTROL_CHAR_PATTERN.test(v)) return false;

  if (/^data:/i.test(v)) {
    const match = ALLOWED_DATA_IMAGE_PATTERN.exec(v);
    if (!match) return false;
    return isValidBase64Body(match[2]);
  }

  if (DISALLOWED_URL_CHAR_PATTERN.test(v)) return false;

  if (/^https?:\/\//i.test(v)) {
    try {
      const parsed = new URL(v);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  if (v.startsWith('//')) {
    try {
      const parsed = new URL(`https:${v}`);
      return Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  if (v.startsWith('/')) {
    return true;
  }

  return false;
}

// Plain text fields (heroHeadline/heroSubtext) are length-bounded here
// and assigned exclusively via `.textContent` in themeEngine.js.
function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

// Returns a new object containing only validated, allow-listed theme data.
function sanitizeThemeConfig(rawConfig) {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const result = {
    tokens: {},
    effect: 'none',
    cardStyle: 'default',
    buttonStyle: 'default',
    wheelTheme: 'default',
    heroHeadline: undefined,
    heroSubtext: undefined,
    logoImageUrl: undefined,
    heroImageUrl: undefined,
    backgroundImageUrl: undefined,
    heroImageOpacity: 100,
    pageFrame: 'none',
  };

  const rawTokens = cfg.tokens && typeof cfg.tokens === 'object' ? cfg.tokens : {};
  Object.keys(rawTokens).forEach((key) => {
    if (isValidTokenKey(key) && isValidColorLiteral(rawTokens[key])) {
      result.tokens[key] = rawTokens[key].trim();
    }
  });

  if (isValidEffectId(cfg.effect)) result.effect = cfg.effect;
  if (isValidCardStyle(cfg.cardStyle)) result.cardStyle = cfg.cardStyle;
  if (isValidButtonStyle(cfg.buttonStyle)) result.buttonStyle = cfg.buttonStyle;
  if (WHEEL_THEME_IDS.includes(cfg.wheelTheme)) result.wheelTheme = cfg.wheelTheme;
  if (Number.isInteger(cfg.heroImageOpacity) && cfg.heroImageOpacity >= 0 && cfg.heroImageOpacity <= 100) {
    result.heroImageOpacity = cfg.heroImageOpacity;
  }
  if (PAGE_FRAME_IDS.includes(cfg.pageFrame)) result.pageFrame = cfg.pageFrame;

  result.heroHeadline = sanitizeText(cfg.heroHeadline, 80);
  result.heroSubtext = sanitizeText(cfg.heroSubtext, 160);

  if (isValidImageUrl(cfg.logoImageUrl)) result.logoImageUrl = cfg.logoImageUrl.trim();
  if (isValidImageUrl(cfg.heroImageUrl)) result.heroImageUrl = cfg.heroImageUrl.trim();
  if (isValidImageUrl(cfg.backgroundImageUrl)) result.backgroundImageUrl = cfg.backgroundImageUrl.trim();

  return result;
}

const ThemeValidation = {
  THEMEABLE_TOKEN_KEYS,
  EFFECT_IDS,
  CARD_STYLE_IDS,
  BUTTON_STYLE_IDS,
  WHEEL_THEME_IDS,
  PAGE_FRAME_IDS,
  isValidTokenKey,
  isValidColorLiteral,
  isValidEffectId,
  isValidCardStyle,
  isValidButtonStyle,
  isValidImageUrl,
  sanitizeText,
  sanitizeThemeConfig,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ThemeValidation;
} else {
  window.ThemeValidation = ThemeValidation;
}