// Phase 01 architecture report, Section 3 — the fixed allow-list of
// existing design tokens (public/css/menu.css's `:root` block) that a
// seasonal theme is permitted to override. `--radius` and `--shadow` are
// deliberately and permanently excluded (owner decision 5): they are
// structural/layout tokens, not seasonal/decorative ones. A single shared
// array, used both by the Theme model's own key validation and by
// src/validators/themeValidators.js, so there is exactly one place that
// decides which tokens are themeable.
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

// Strict color-literal validation (Section 12, Security and Validation):
// a token value must be a hex color, or an rgb()/rgba()/hsl()/hsla()
// literal with purely numeric arguments that also fall within the value
// range each channel actually supports — never arbitrary CSS (a variable
// reference, a url(), an identifier like "red", or anything with trailing
// text/`;`), which would otherwise be an injection vector into every
// visitor's page.
//
// Chosen range policy (documented explicitly, per review): RGB channels
// 0-255; alpha 0-1 (inclusive, decimals allowed); HSL saturation/
// lightness 0-100 (%, inclusive); hue 0-360 (inclusive). CSS itself
// permits an out-of-range or negative hue to be interpreted via modulo
// wraparound in some engines, but an admin-facing color input has no
// legitimate reason to submit one — bounding it to the ordinary 0-360
// range is a deliberate, conservative choice to keep validation strict
// and predictable, not an incidental side effect of the regex shape.
const HEX_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_PATTERN = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
const RGBA_PATTERN = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(1|0|0?\.\d+)\s*\)$/;
const HSL_PATTERN = /^hsl\(\s*(\d{1,3})\s*,\s*(\d{1,3})%\s*,\s*(\d{1,3})%\s*\)$/;
const HSLA_PATTERN = /^hsla\(\s*(\d{1,3})\s*,\s*(\d{1,3})%\s*,\s*(\d{1,3})%\s*,\s*(1|0|0?\.\d+)\s*\)$/;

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

module.exports = {
  THEMEABLE_TOKEN_KEYS,
  isValidTokenKey,
  isValidColorLiteral,
};
