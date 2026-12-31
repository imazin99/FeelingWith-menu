// Phase 01 architecture report, Section 3/12 — the themeable token
// allow-list and its color-literal validator. Pure logic, no database.
const { THEMEABLE_TOKEN_KEYS, isValidTokenKey, isValidColorLiteral } = require('../../src/config/themeTokens');

describe('THEMEABLE_TOKEN_KEYS allow-list', () => {
  test('includes exactly the twelve approved design tokens', () => {
    // Sort a COPY — THEMEABLE_TOKEN_KEYS is the live, shared, exported
    // array (the same one src/models/Theme.js and themeValidators.js
    // import), and Array.prototype.sort mutates in place. Sorting it
    // directly here would silently reorder it for every other test file
    // that runs afterward in the same process.
    expect([...THEMEABLE_TOKEN_KEYS].sort()).toEqual(
      [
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
      ].sort()
    );
  });

  test('--radius is permanently excluded (owner decision 5)', () => {
    expect(isValidTokenKey('--radius')).toBe(false);
  });

  test('--shadow is permanently excluded (owner decision 5)', () => {
    expect(isValidTokenKey('--shadow')).toBe(false);
  });

  test('an arbitrary, unapproved custom property is rejected', () => {
    expect(isValidTokenKey('--not-a-real-token')).toBe(false);
  });

  test('every allow-listed key is accepted', () => {
    THEMEABLE_TOKEN_KEYS.forEach((key) => {
      expect(isValidTokenKey(key)).toBe(true);
    });
  });
});

describe('isValidColorLiteral', () => {
  test('accepts 3, 4, 6, and 8-digit hex colors', () => {
    expect(isValidColorLiteral('#fff')).toBe(true);
    expect(isValidColorLiteral('#fff0')).toBe(true);
    expect(isValidColorLiteral('#8b1e3f')).toBe(true);
    expect(isValidColorLiteral('#8b1e3fcc')).toBe(true);
  });

  test('accepts rgb()/rgba() with purely numeric arguments', () => {
    expect(isValidColorLiteral('rgb(139, 30, 63)')).toBe(true);
    expect(isValidColorLiteral('rgba(139, 30, 63, 0.5)')).toBe(true);
    expect(isValidColorLiteral('rgba(139, 30, 63, 1)')).toBe(true);
  });

  test('accepts hsl()/hsla() with purely numeric arguments', () => {
    expect(isValidColorLiteral('hsl(350, 60%, 33%)')).toBe(true);
    expect(isValidColorLiteral('hsla(350, 60%, 33%, 0.8)')).toBe(true);
  });

  test('rejects arbitrary CSS (the injection vector this guards against)', () => {
    expect(isValidColorLiteral('red')).toBe(false);
    expect(isValidColorLiteral('url(javascript:alert(1))')).toBe(false);
    expect(isValidColorLiteral('var(--something)')).toBe(false);
    expect(isValidColorLiteral('#8b1e3f; } body { display:none')).toBe(false);
    expect(isValidColorLiteral('expression(alert(1))')).toBe(false);
  });

  test('rejects non-string values', () => {
    expect(isValidColorLiteral(123)).toBe(false);
    expect(isValidColorLiteral(null)).toBe(false);
    expect(isValidColorLiteral(undefined)).toBe(false);
    expect(isValidColorLiteral({})).toBe(false);
  });

  test('rejects a malformed hex code', () => {
    expect(isValidColorLiteral('#gggggg')).toBe(false);
    expect(isValidColorLiteral('#12345')).toBe(false);
  });
});

describe('isValidColorLiteral — numeric range enforcement (review finding #5)', () => {
  test('accepts rgb()/rgba() at the exact minimum and maximum channel values', () => {
    expect(isValidColorLiteral('rgb(0, 0, 0)')).toBe(true);
    expect(isValidColorLiteral('rgb(255, 255, 255)')).toBe(true);
    expect(isValidColorLiteral('rgba(0, 0, 0, 0)')).toBe(true);
    expect(isValidColorLiteral('rgba(255, 255, 255, 1)')).toBe(true);
  });

  test('rejects rgb()/rgba() channel values above 255', () => {
    expect(isValidColorLiteral('rgb(256, 0, 0)')).toBe(false);
    expect(isValidColorLiteral('rgb(999, 0, 0)')).toBe(false);
    expect(isValidColorLiteral('rgba(0, 300, 0, 0.5)')).toBe(false);
  });

  test('rejects rgba() alpha values outside 0-1', () => {
    expect(isValidColorLiteral('rgba(0, 0, 0, 2)')).toBe(false);
    expect(isValidColorLiteral('rgba(0, 0, 0, 1.5)')).toBe(false);
    expect(isValidColorLiteral('rgba(0, 0, 0, -0.5)')).toBe(false);
  });

  test('accepts hsl()/hsla() at the exact minimum and maximum values', () => {
    expect(isValidColorLiteral('hsl(0, 0%, 0%)')).toBe(true);
    expect(isValidColorLiteral('hsl(360, 100%, 100%)')).toBe(true);
    expect(isValidColorLiteral('hsla(0, 0%, 0%, 0)')).toBe(true);
    expect(isValidColorLiteral('hsla(360, 100%, 100%, 1)')).toBe(true);
  });

  test('rejects an out-of-range hue', () => {
    expect(isValidColorLiteral('hsl(361, 50%, 50%)')).toBe(false);
    expect(isValidColorLiteral('hsl(400, 50%, 50%)')).toBe(false);
  });

  test('rejects out-of-range saturation/lightness', () => {
    expect(isValidColorLiteral('hsl(120, 150%, 50%)')).toBe(false);
    expect(isValidColorLiteral('hsl(120, 50%, 101%)')).toBe(false);
  });

  test('rejects hsla() alpha values outside 0-1', () => {
    expect(isValidColorLiteral('hsla(120, 50%, 50%, 1.2)')).toBe(false);
  });
});
