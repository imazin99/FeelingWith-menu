'use strict';

// Regression tests for public/js/themeValidation.js — the pure,
// dual-environment validation layer the public menu's frontend uses to
// re-validate theme data at the trust boundary (Batch 4 Section 11:
// "Treat all theme data returned by the API as untrusted input on the
// frontend"). Pure functions, no DOM/Express/DB needed — runs under the
// existing Jest unit-test config exactly like money.test.js / wheelMath.test.js.
const ThemeValidation = require('../../public/js/themeValidation');

describe('themeValidation: isValidTokenKey', () => {
  test('accepts every allow-listed token key', () => {
    ThemeValidation.THEMEABLE_TOKEN_KEYS.forEach((key) => {
      expect(ThemeValidation.isValidTokenKey(key)).toBe(true);
    });
  });

  test('rejects keys outside the allowlist, including --radius/--shadow', () => {
    expect(ThemeValidation.isValidTokenKey('--radius')).toBe(false);
    expect(ThemeValidation.isValidTokenKey('--shadow')).toBe(false);
    expect(ThemeValidation.isValidTokenKey('--made-up')).toBe(false);
    expect(ThemeValidation.isValidTokenKey('color')).toBe(false);
  });
});

describe('themeValidation: isValidColorLiteral', () => {
  test('accepts hex colors of every valid length', () => {
    expect(ThemeValidation.isValidColorLiteral('#abc')).toBe(true);
    expect(ThemeValidation.isValidColorLiteral('#abcd')).toBe(true);
    expect(ThemeValidation.isValidColorLiteral('#aabbcc')).toBe(true);
    expect(ThemeValidation.isValidColorLiteral('#aabbccdd')).toBe(true);
  });

  test('accepts rgb()/rgba()/hsl()/hsla() with in-range numeric args', () => {
    expect(ThemeValidation.isValidColorLiteral('rgb(10, 20, 30)')).toBe(true);
    expect(ThemeValidation.isValidColorLiteral('rgba(10, 20, 30, 0.5)')).toBe(true);
    expect(ThemeValidation.isValidColorLiteral('hsl(200, 50%, 50%)')).toBe(true);
    expect(ThemeValidation.isValidColorLiteral('hsla(200, 50%, 50%, 1)')).toBe(true);
  });

  test('rejects out-of-range numeric args', () => {
    expect(ThemeValidation.isValidColorLiteral('rgb(300, 0, 0)')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral('hsl(400, 50%, 50%)')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral('rgba(0, 0, 0, 2)')).toBe(false);
  });

  test('rejects anything that is not a plain color literal', () => {
    expect(ThemeValidation.isValidColorLiteral('var(--gold)')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral('url(javascript:alert(1))')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral('red; } body { display:none')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral('javascript:alert(1)')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral('')).toBe(false);
    expect(ThemeValidation.isValidColorLiteral(null)).toBe(false);
    expect(ThemeValidation.isValidColorLiteral(42)).toBe(false);
  });
});

describe('themeValidation: isValidEffectId / isValidCardStyle / isValidButtonStyle', () => {
  test('accepts exactly the documented enum values', () => {
    ['none', 'snowfall', 'confetti', 'sparkle'].forEach((id) => {
      expect(ThemeValidation.isValidEffectId(id)).toBe(true);
    });
    ['default', 'festive-border'].forEach((id) => {
      expect(ThemeValidation.isValidCardStyle(id)).toBe(true);
    });
    ['default', 'festive'].forEach((id) => {
      expect(ThemeValidation.isValidButtonStyle(id)).toBe(true);
    });
  });

  test('rejects anything outside those enums', () => {
    expect(ThemeValidation.isValidEffectId('fireworks')).toBe(false);
    expect(ThemeValidation.isValidEffectId(undefined)).toBe(false);
    expect(ThemeValidation.isValidCardStyle('neon')).toBe(false);
    expect(ThemeValidation.isValidButtonStyle('rainbow')).toBe(false);
  });
});

describe('themeValidation: isValidImageUrl', () => {
  test('accepts https/http, protocol-relative, site-relative and data:image URLs', () => {
    expect(ThemeValidation.isValidImageUrl('https://example.com/a.jpg')).toBe(true);
    expect(ThemeValidation.isValidImageUrl('http://example.com/a.jpg')).toBe(true);
    expect(ThemeValidation.isValidImageUrl('//example.com/a.jpg')).toBe(true);
    expect(ThemeValidation.isValidImageUrl('/uploads/theme/a.jpg')).toBe(true);
    expect(ThemeValidation.isValidImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
  });

  test('rejects javascript: and other non-image schemes', () => {
    expect(ThemeValidation.isValidImageUrl('javascript:alert(1)')).toBe(false);
    expect(ThemeValidation.isValidImageUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(ThemeValidation.isValidImageUrl('ftp://example.com/a.jpg')).toBe(false);
    expect(ThemeValidation.isValidImageUrl('not a url')).toBe(false);
    expect(ThemeValidation.isValidImageUrl('')).toBe(false);
    expect(ThemeValidation.isValidImageUrl(undefined)).toBe(false);
  });
});

describe('themeValidation: sanitizeText', () => {
  test('trims and length-bounds, returns undefined for empty/non-string', () => {
    expect(ThemeValidation.sanitizeText('  Hello  ', 80)).toBe('Hello');
    expect(ThemeValidation.sanitizeText('x'.repeat(200), 80).length).toBe(80);
    expect(ThemeValidation.sanitizeText('', 80)).toBeUndefined();
    expect(ThemeValidation.sanitizeText('   ', 80)).toBeUndefined();
    expect(ThemeValidation.sanitizeText(null, 80)).toBeUndefined();
    expect(ThemeValidation.sanitizeText(42, 80)).toBeUndefined();
  });

  test('does not strip markup characters itself — callers must use textContent, never innerHTML', () => {
    // sanitizeText is a length/type guard, not an HTML sanitizer: safety
    // against injection comes entirely from themeEngine.js assigning this
    // value via `.textContent`. This test documents that boundary so it
    // is never "fixed" here in a way that masks a real innerHTML misuse
    // elsewhere.
    expect(ThemeValidation.sanitizeText('<img src=x onerror=alert(1)>', 80)).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('themeValidation: sanitizeThemeConfig', () => {
  test('passes through a fully valid config untouched', () => {
    const result = ThemeValidation.sanitizeThemeConfig({
      tokens: { '--primary': '#111111', '--gold': 'rgb(10,20,30)' },
      effect: 'snowfall',
      cardStyle: 'festive-border',
      buttonStyle: 'festive',
      heroHeadline: 'Winter Specials',
      heroSubtext: 'Warm drinks for cold days',
      logoImageUrl: 'https://example.com/logo.png',
      heroImageUrl: 'https://example.com/hero.jpg',
      backgroundImageUrl: '/uploads/bg.jpg',
      heroImageOpacity: 63,
      pageFrame: 'christmas',
    });
    expect(result.tokens).toEqual({ '--primary': '#111111', '--gold': 'rgb(10,20,30)' });
    expect(result.effect).toBe('snowfall');
    expect(result.cardStyle).toBe('festive-border');
    expect(result.buttonStyle).toBe('festive');
    expect(result.heroHeadline).toBe('Winter Specials');
    expect(result.heroSubtext).toBe('Warm drinks for cold days');
    expect(result.logoImageUrl).toBe('https://example.com/logo.png');
    expect(result.heroImageUrl).toBe('https://example.com/hero.jpg');
    expect(result.backgroundImageUrl).toBe('/uploads/bg.jpg');
    expect(result.heroImageOpacity).toBe(63);
    expect(result.pageFrame).toBe('christmas');
  });

  test('silently drops invalid token keys/values, never throws', () => {
    const result = ThemeValidation.sanitizeThemeConfig({
      tokens: { '--primary': '#111111', '--radius': '99px', '--gold': 'url(evil)', '--made-up': '#000' },
    });
    expect(result.tokens).toEqual({ '--primary': '#111111' });
  });

  test('accepts only the allow-listed Spin Wheel theme presets', () => {
    ['default', 'christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy'].forEach((id) => {
      expect(ThemeValidation.WHEEL_THEME_IDS).toContain(id);
    });
    expect(ThemeValidation.sanitizeThemeConfig({ wheelTheme: 'winter-wonderland' }).wheelTheme).toBe('winter-wonderland');
    expect(ThemeValidation.sanitizeThemeConfig({ wheelTheme: 'inject-css' }).wheelTheme).toBe('default');
  });

  test('falls back to safe defaults for invalid enum values', () => {
    const result = ThemeValidation.sanitizeThemeConfig({
      effect: 'explosions',
      cardStyle: 'neon',
      buttonStyle: 'rainbow',
    });
    expect(result.effect).toBe('none');
    expect(result.cardStyle).toBe('default');
    expect(result.buttonStyle).toBe('default');
  });

  test('validates bounded hero opacity and the closed page-frame enum', () => {
    expect(ThemeValidation.sanitizeThemeConfig({ heroImageOpacity: 0, pageFrame: 'none' })).toMatchObject({ heroImageOpacity: 0, pageFrame: 'none' });
    expect(ThemeValidation.sanitizeThemeConfig({ heroImageOpacity: 101, pageFrame: 'custom-css' })).toMatchObject({ heroImageOpacity: 100, pageFrame: 'none' });
    expect(ThemeValidation.sanitizeThemeConfig({ heroImageOpacity: '50' })).toMatchObject({ heroImageOpacity: 100 });
  });

  test('Full-page Decorative Frame: accepts all three presets plus "none", rejects anything else', () => {
    expect(ThemeValidation.PAGE_FRAME_IDS).toEqual(['none', 'christmas', 'elegant-ornaments', 'winter-wonderland']);
    ['none', 'christmas', 'elegant-ornaments', 'winter-wonderland'].forEach((id) => {
      expect(ThemeValidation.sanitizeThemeConfig({ pageFrame: id }).pageFrame).toBe(id);
    });
    expect(ThemeValidation.sanitizeThemeConfig({ pageFrame: 'elegant-ornaments-hack' }).pageFrame).toBe('none');
    expect(ThemeValidation.sanitizeThemeConfig({}).pageFrame).toBe('none');
  });

  test('drops an unsafe image URL rather than passing it through', () => {
    const result = ThemeValidation.sanitizeThemeConfig({
      heroImageUrl: 'javascript:alert(1)',
      backgroundImageUrl: 'ftp://example.com/x.jpg',
    });
    expect(result.heroImageUrl).toBeUndefined();
    expect(result.backgroundImageUrl).toBeUndefined();
  });

  test('never throws on garbage input (null, array, primitives)', () => {
    expect(() => ThemeValidation.sanitizeThemeConfig(null)).not.toThrow();
    expect(() => ThemeValidation.sanitizeThemeConfig(undefined)).not.toThrow();
    expect(() => ThemeValidation.sanitizeThemeConfig('not an object')).not.toThrow();
    expect(() => ThemeValidation.sanitizeThemeConfig([1, 2, 3])).not.toThrow();
    const result = ThemeValidation.sanitizeThemeConfig(null);
    expect(result.tokens).toEqual({});
    expect(result.effect).toBe('none');
  });
});
