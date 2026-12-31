// Batch 2 — the pure, Express/DB-independent field-whitelisting helper
// behind POST/PUT Theme (adminThemeController.js). This is what makes it
// structurally impossible for a client to set activation state, archived
// state, or arbitrary config keys through Create/Update: the controller
// never spreads req.body or req.body.config directly — it only ever
// copies the fields this function explicitly allows.
const { pickAllowedConfigFields } = require('../../src/controllers/adminThemeController');

describe('pickAllowedConfigFields', () => {
  test('passes through every allow-listed field when all are present', () => {
    const input = {
      tokens: { '--primary': '#8b1e3f' },
      effect: 'snowfall',
      cardStyle: 'festive-border',
      buttonStyle: 'festive',
      wheelTheme: 'christmas-wreath',
      heroHeadline: 'Happy Holidays',
      heroSubtext: 'Season specials inside',
    };
    expect(pickAllowedConfigFields(input)).toEqual(input);
  });

  test('drops any field not on the allow-list (never a raw spread)', () => {
    const result = pickAllowedConfigFields({
      effect: 'confetti',
      archived: true,
      activation: { mode: 'manual' },
      __proto__: { polluted: true },
    });
    expect(result).toEqual({ effect: 'confetti' });
    expect(result.archived).toBeUndefined();
    expect(result.activation).toBeUndefined();
  });

  test('returns an empty object for undefined/null/non-object input, never throwing', () => {
    expect(pickAllowedConfigFields(undefined)).toEqual({});
    expect(pickAllowedConfigFields(null)).toEqual({});
    expect(pickAllowedConfigFields('not an object')).toEqual({});
    expect(pickAllowedConfigFields(42)).toEqual({});
  });

  test('returns an empty object for an array (arrays are typeof "object" but not a valid config shape)', () => {
    expect(pickAllowedConfigFields(['effect', 'snowfall'])).toEqual({});
  });

  test('only copies fields that are actually present, never inventing defaults for omitted ones', () => {
    const result = pickAllowedConfigFields({ heroHeadline: 'Only this' });
    expect(result).toEqual({ heroHeadline: 'Only this' });
    expect(Object.prototype.hasOwnProperty.call(result, 'effect')).toBe(false);
  });
});
