// Phase 01 architecture report, Section 3/10/12 — the Theme express-
// validator rule arrays (review finding #4: this file did not exist
// before). These rule arrays are not yet mounted on any route (that is
// Batch 2); the existing codebase convention is that a mounted
// validator's wiring into an actual route is exercised by the
// integration suite (see tests/unit/updateProductDisplayOrder.test.js's
// own comment: "express-validator needs a real request/route to run
// against"). That is still true here for route-level behavior — but the
// rule arrays' own validation LOGIC can be, and is, exercised directly
// against a fabricated request object via express-validator's own
// `ValidationChain.run(req)` + `validationResult(req)`, which needs no
// Express app, no route, and no database. This is the standard,
// documented way to unit-test an express-validator rule array in
// isolation.
const mongoose = require('mongoose');
const { validationResult } = require('express-validator');
const {
  createThemeRules,
  updateThemeRules,
  idParamRule,
  scheduleThemeRules,
} = require('../../src/validators/themeValidators');

async function runRules(rules, req) {
  for (const rule of rules) {
    // eslint-disable-next-line no-await-in-loop
    await rule.run(req);
  }
  return validationResult(req);
}

function fakeReq({ body = {}, params = {} } = {}) {
  return { body, params };
}

const validObjectId = () => new mongoose.Types.ObjectId().toString();

describe('createThemeRules', () => {
  test('a minimal valid payload (just a name) passes', async () => {
    const result = await runRules(createThemeRules, fakeReq({ body: { name: 'Christmas 2027' } }));
    expect(result.isEmpty()).toBe(true);
  });

  test('a full valid payload passes', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({
        body: {
          name: 'Christmas 2027',
          config: {
            tokens: { '--primary': '#8b1e3f', '--gold': 'rgb(212, 175, 55)' },
            effect: 'snowfall',
            cardStyle: 'festive-border',
            buttonStyle: 'festive',
            heroHeadline: 'Merry & Bright',
            heroSubtext: 'Celebrate the season with us.',
          },
        },
      })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('a name shorter than 2 characters fails', async () => {
    const result = await runRules(createThemeRules, fakeReq({ body: { name: 'X' } }));
    expect(result.isEmpty()).toBe(false);
  });

  test('a missing name fails', async () => {
    const result = await runRules(createThemeRules, fakeReq({ body: {} }));
    expect(result.isEmpty()).toBe(false);
  });
});

describe('createThemeRules / updateThemeRules — config.tokens allow-list and color validation', () => {
  test('an unapproved token key is rejected', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { tokens: { '--radius': '12px' } } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('an invalid color value on an approved key is rejected', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { tokens: { '--primary': 'url(evil.css)' } } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('config.tokens must be an object, not an array', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { tokens: ['--primary', '#fff'] } } })
    );
    expect(result.isEmpty()).toBe(false);
  });
});

describe('createThemeRules / updateThemeRules — effect/cardStyle/buttonStyle enums', () => {
  test('an invalid effect id is rejected', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { effect: 'custom-js-effect' } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('an invalid cardStyle is rejected', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { cardStyle: 'rainbow' } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('a supported Spin Wheel theme preset is accepted and an unknown preset is rejected', async () => {
    const valid = await runRules(createThemeRules, fakeReq({ body: { name: 'Christmas 2027', config: { wheelTheme: 'winter-wonderland' } } }));
    expect(valid.isEmpty()).toBe(true);
    const invalid = await runRules(createThemeRules, fakeReq({ body: { name: 'Christmas 2027', config: { wheelTheme: 'arbitrary-css' } } }));
    expect(invalid.isEmpty()).toBe(false);
  });

  test('an invalid buttonStyle is rejected', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { buttonStyle: 'rainbow' } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('Full-page Decorative Frame: all three presets plus "none" are accepted, anything else is rejected', async () => {
    const valid = await Promise.all(
      ['none', 'christmas', 'elegant-ornaments', 'winter-wonderland'].map((pageFrame) =>
        runRules(createThemeRules, fakeReq({ body: { name: 'Christmas 2027', config: { pageFrame } } }))
      )
    );
    valid.forEach((result) => expect(result.isEmpty()).toBe(true));

    const invalid = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { pageFrame: 'custom-css-injection' } } })
    );
    expect(invalid.isEmpty()).toBe(false);
  });
});

describe('createThemeRules / updateThemeRules — heroHeadline/heroSubtext length boundaries', () => {
  test('a headline of exactly 80 characters passes', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { heroHeadline: 'A'.repeat(80) } } })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('a headline of 81 characters fails', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { heroHeadline: 'A'.repeat(81) } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('a subtext of exactly 160 characters passes', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { heroSubtext: 'A'.repeat(160) } } })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('a subtext of 161 characters fails', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { heroSubtext: 'A'.repeat(161) } } })
    );
    expect(result.isEmpty()).toBe(false);
  });
});

describe('updateThemeRules / idParamRule — ObjectId validation', () => {
  test('a valid ObjectId param passes', async () => {
    const result = await runRules(idParamRule, fakeReq({ params: { id: validObjectId() } }));
    expect(result.isEmpty()).toBe(true);
  });

  test('an invalid ObjectId param is rejected', async () => {
    const result = await runRules(idParamRule, fakeReq({ params: { id: 'not-an-object-id' } }));
    expect(result.isEmpty()).toBe(false);
  });

  test('updateThemeRules accepts a partial payload (a single field is enough, not every field)', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { name: 'Christmas 2027' } })
    );
    expect(result.isEmpty()).toBe(true);
  });

  // Batch 2 review (section 6): an entirely empty update body is
  // structurally valid but meaningless — every individual field on this
  // route is `.optional()`, so without a dedicated check `{}` would
  // otherwise pass and reach the controller as a no-op write.
  test('updateThemeRules rejects a completely empty body (no name and no config)', async () => {
    const result = await runRules(updateThemeRules, fakeReq({ params: { id: validObjectId() }, body: {} }));
    expect(result.isEmpty()).toBe(false);
  });

  test('updateThemeRules accepts a config-only payload with no name', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { config: { effect: 'snowfall' } } })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('updateThemeRules rejects an invalid id even with an otherwise-valid body', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: 'bad-id' }, body: { name: 'Christmas 2027' } })
    );
    expect(result.isEmpty()).toBe(false);
  });
});

describe('createThemeRules / updateThemeRules — config shape and unknown-key rejection (Batch 2 review remediation, finding 1)', () => {
  test('createThemeRules rejects an unrecognized config key instead of silently ignoring it', async () => {
    const result = await runRules(
      createThemeRules,
      fakeReq({ body: { name: 'Christmas 2027', config: { unknownField: 'anything' } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('updateThemeRules rejects an unrecognized config key instead of silently ignoring it', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { config: { unknownField: 'anything' } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('updateThemeRules rejects an unrecognized key even alongside otherwise-valid recognized fields', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { config: { effect: 'snowfall', sneaky: true } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test.each([
    ['null', null],
    ['an array', ['effect', 'snowfall']],
    ['a string', 'not an object'],
    ['a number', 42],
  ])('rejects config when it is %s rather than a plain object', async (_label, badConfig) => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { config: badConfig } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('createThemeRules accepts an entirely empty config object (a brand-new theme has nothing to overwrite)', async () => {
    const result = await runRules(createThemeRules, fakeReq({ body: { name: 'Christmas 2027', config: {} } }));
    expect(result.isEmpty()).toBe(true);
  });

  test('updateThemeRules rejects an empty config object as a meaningless no-op update', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { config: {} } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('updateThemeRules still accepts a partial config update touching only one recognized field', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { config: { cardStyle: 'festive-border' } } })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('updateThemeRules still allows a name-only update with no config at all', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { name: 'Renamed Theme' } })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('a client still cannot set activation/archived/schedule through config — those keys are themselves unrecognized config fields', async () => {
    const result = await runRules(
      updateThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { config: { activation: { mode: 'manual' }, archived: true } },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });
});

describe('scheduleThemeRules — startAt required and non-null (review finding #2)', () => {
  test('a missing startAt is rejected', async () => {
    const result = await runRules(scheduleThemeRules, fakeReq({ params: { id: validObjectId() }, body: {} }));
    expect(result.isEmpty()).toBe(false);
  });

  test('startAt: null is explicitly rejected, not silently accepted', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { startAt: null } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('a valid startAt alone (open-ended schedule) passes', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2027, month: 12, day: 1, hour: 0, minute: 0 } },
      })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('startAt as an array is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { startAt: [2027, 12, 1, 0, 0] } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('startAt as a primitive (string) is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { startAt: '2027-12-01T00:00:00Z' } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('startAt missing an individual field is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { startAt: { year: 2027, month: 12, day: 1, hour: 0 } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('startAt with an unexpected extra field is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2027, month: 12, day: 1, hour: 0, minute: 0, timezone: 'UTC' } },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });
});

describe('scheduleThemeRules — endAt optional, and cross-field endAt > startAt (review finding #3)', () => {
  test('endAt: null is valid (open-ended)', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2027, month: 12, day: 1, hour: 0, minute: 0 }, endAt: null },
      })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('a valid endAt strictly after startAt passes', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: {
          startAt: { year: 2027, month: 12, day: 1, hour: 0, minute: 0 },
          endAt: { year: 2028, month: 1, day: 10, hour: 0, minute: 0 },
        },
      })
    );
    expect(result.isEmpty()).toBe(true);
  });

  test('endAt equal to startAt is rejected', async () => {
    const sameParts = { year: 2027, month: 12, day: 1, hour: 0, minute: 0 };
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({ params: { id: validObjectId() }, body: { startAt: sameParts, endAt: { ...sameParts } } })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('endAt earlier than startAt is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: {
          startAt: { year: 2027, month: 12, day: 10, hour: 0, minute: 0 },
          endAt: { year: 2027, month: 12, day: 1, hour: 0, minute: 0 },
        },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('endAt as a malformed structure is rejected on its own, independent of the cross-field rule', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2027, month: 12, day: 1, hour: 0, minute: 0 }, endAt: 'not-an-object' },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });
});

describe('scheduleThemeRules — Cairo DST rejection (Section 10.2/10.3)', () => {
  test('a nonexistent local time (spring-forward gap) is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2026, month: 4, day: 24, hour: 0, minute: 30 } },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('an ambiguous local time (fall-back repeated hour) is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2026, month: 10, day: 29, hour: 23, minute: 30 } },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });

  test('an invalid calendar date (month 13) is rejected', async () => {
    const result = await runRules(
      scheduleThemeRules,
      fakeReq({
        params: { id: validObjectId() },
        body: { startAt: { year: 2027, month: 13, day: 1, hour: 0, minute: 0 } },
      })
    );
    expect(result.isEmpty()).toBe(false);
  });
});
