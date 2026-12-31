// Phase 01 architecture report, Section 3 — the Theme model's own
// schema-level validation. Mongoose's `.validate()` runs entirely in
// memory against the schema (no live database connection required — see
// tests/unit/productPricing.test.js for the same, already-established
// technique in this codebase), so this is a genuine, executable unit
// test. Index-backed guarantees (the slug uniqueness and the partial
// unique manual-activation index) cannot be exercised this way — those
// require a real database and belong in the integration suite (Section
// 14/8.5/8.9 of the report), which is blocked in this specific sandbox by
// the pre-existing, unrelated mongodb-memory-server download restriction.
const mongoose = require('mongoose');
const Theme = require('../../src/models/Theme');

async function validationErrors(doc) {
  try {
    await doc.validate();
    return null;
  } catch (err) {
    if (!(err instanceof mongoose.Error.ValidationError)) throw err;
    return err;
  }
}

describe('Theme — basic required fields and defaults', () => {
  test('a minimal theme with just a name is valid and gets sensible defaults', async () => {
    const t = new Theme({ name: 'Christmas 2027' });
    const err = await validationErrors(t);
    expect(err).toBeNull();
    expect(t.archived).toBe(false);
    expect(t.activation.mode).toBe('off');
    expect(t.config.effect).toBe('none');
    expect(t.config.cardStyle).toBe('default');
    expect(t.config.buttonStyle).toBe('default');
    expect(t.schedule.timezone).toBe('Africa/Cairo');
  });

  test('a name shorter than 2 characters is rejected', async () => {
    const t = new Theme({ name: 'X' });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors.name).toBeDefined();
  });

  test('the slug is auto-generated from the name when not supplied', async () => {
    const t = new Theme({ name: 'Christmas 2027!' });
    await t.validate();
    expect(t.slug).toBe('christmas-2027');
  });
});

describe('Theme.config.tokens — allow-list and color-literal enforcement (Section 3/12)', () => {
  test('an allow-listed token key with a valid hex color is accepted', async () => {
    const t = new Theme({ name: 'Christmas 2027', config: { tokens: new Map([['--primary', '#8b1e3f']]) } });
    const err = await validationErrors(t);
    expect(err).toBeNull();
  });

  test('--radius is rejected even though it is a real existing design token (owner decision 5)', async () => {
    const t = new Theme({ name: 'Christmas 2027', config: { tokens: new Map([['--radius', '12px']]) } });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors['config.tokens']).toBeDefined();
  });

  test('--shadow is rejected even though it is a real existing design token (owner decision 5)', async () => {
    const t = new Theme({ name: 'Christmas 2027', config: { tokens: new Map([['--shadow', '0 2px 4px #000']]) } });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
  });

  test('a non-color-literal value is rejected even on an allow-listed key', async () => {
    const t = new Theme({ name: 'Christmas 2027', config: { tokens: new Map([['--primary', 'url(javascript:alert(1))']]) } });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
  });
});

describe('Theme.config.effect/cardStyle/buttonStyle — enum enforcement (Section 3)', () => {
  test('all four EFFECT_IDS values are accepted', async () => {
    for (const effect of ['none', 'snowfall', 'confetti', 'sparkle']) {
      const t = new Theme({ name: 'Christmas 2027', config: { effect } });
      const err = await validationErrors(t);
      expect(err).toBeNull();
    }
  });

  test('an arbitrary effect id is rejected — never arbitrary admin-supplied code (Section 12)', async () => {
    const t = new Theme({ name: 'Christmas 2027', config: { effect: 'confetti-with-custom-js' } });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
  });

  test('supported Spin Wheel theme presets are accepted and unknown presets are rejected', async () => {
    for (const wheelTheme of ['default', 'christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy']) {
      const valid = new Theme({ name: 'Christmas 2027', config: { wheelTheme } });
      expect(await validationErrors(valid)).toBeNull();
    }
    const invalid = new Theme({ name: 'Christmas 2027', config: { wheelTheme: 'custom-script' } });
    expect(await validationErrors(invalid)).not.toBeNull();
  });

  test('an invalid cardStyle/buttonStyle is rejected', async () => {
    const t1 = new Theme({ name: 'Christmas 2027', config: { cardStyle: 'rainbow' } });
    expect(await validationErrors(t1)).not.toBeNull();
    const t2 = new Theme({ name: 'Christmas 2027', config: { buttonStyle: 'rainbow' } });
    expect(await validationErrors(t2)).not.toBeNull();
  });
});

describe('Theme.activation.mode — enum enforcement', () => {
  test('all three modes are accepted (scheduled requires a valid startAt — see the dedicated describe block below)', async () => {
    for (const mode of ['off', 'manual']) {
      const t = new Theme({ name: 'Christmas 2027', activation: { mode } });
      expect(await validationErrors(t)).toBeNull();
    }
    const scheduled = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z') },
    });
    expect(await validationErrors(scheduled)).toBeNull();
  });

  test('an invalid mode is rejected', async () => {
    const t = new Theme({ name: 'Christmas 2027', activation: { mode: 'super-active' } });
    expect(await validationErrors(t)).not.toBeNull();
  });

  // Review finding #8: documented (not enforced) at this layer — see the
  // comment on `manuallyActivatedAt` in src/models/Theme.js. Keeping
  // `manuallyActivatedAt` null outside manual mode is a Batch 2 (Archive/
  // Deactivate/Activate Now controller) responsibility per Sections 7.4/
  // 7.6, not a schema-level rule. This test exists to make that boundary
  // explicit and keep it from silently changing later: if a future edit
  // adds model-level enforcement here, this test will start failing and
  // should be treated as a deliberate, documented decision, not a
  // silent behavior change.
  test('the schema itself does NOT enforce manuallyActivatedAt being null outside manual mode — that is a Batch 2 controller responsibility (Sections 7.4/7.6), not a schema rule', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'off', manuallyActivatedAt: new Date('2027-01-01T00:00:00Z') },
    });
    expect(await validationErrors(t)).toBeNull();
  });
});

describe('Theme — scheduled activation requires a valid schedule.startAt (correctness finding: "Scheduled Theme Can Exist Without startAt")', () => {
  // Danger being closed: new Date(null) resolves to the Unix Epoch, so a
  // scheduled theme with no real startAt could otherwise be silently
  // treated by themeScheduleWindow.js/themeResolver.js as "started at the
  // beginning of time" and incorrectly considered eligible whenever its
  // endAt is open-ended or in the future. This block tests the schema-level
  // invariant only; defensive filtering in the resolver itself is tested
  // separately in tests/unit/themeResolver.test.js.

  test('mode "scheduled" with schedule.startAt explicitly null is rejected', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'scheduled' },
      schedule: { startAt: null },
    });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors['schedule.startAt']).toBeDefined();
  });

  test('mode "scheduled" with schedule.startAt entirely missing (no schedule object at all) is rejected', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'scheduled' },
    });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors['schedule.startAt']).toBeDefined();
  });

  test('mode "scheduled" with an invalid (unparseable) startAt is rejected', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'scheduled' },
      schedule: { startAt: 'not-a-real-date' },
    });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors['schedule.startAt']).toBeDefined();
  });

  test('mode "scheduled" with a valid startAt passes', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z') },
    });
    expect(await validationErrors(t)).toBeNull();
  });

  test('mode "off" with schedule.startAt null remains valid (manual/off themes never require a schedule)', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'off' },
      schedule: { startAt: null },
    });
    expect(await validationErrors(t)).toBeNull();
  });

  test('mode "manual" with schedule.startAt null remains valid (manual/off themes never require a schedule)', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      activation: { mode: 'manual' },
      schedule: { startAt: null },
    });
    expect(await validationErrors(t)).toBeNull();
  });
});

describe('Theme.slug — Unicode support and non-empty guarantee (review finding #1)', () => {
  test('an Arabic-only name produces a non-empty, meaningful slug instead of stripping to nothing', async () => {
    const t = new Theme({ name: 'كريسماس ٢٠٢٧' });
    await t.validate();
    expect(t.slug).not.toBe('');
    expect(t.slug).toMatch(/[\u0600-\u06FF]/); // contains Arabic script
  });

  test('a punctuation-only name falls back to a theme-<id>-based slug rather than an empty one', async () => {
    const t = new Theme({ name: '!!! --- !!!' });
    await t.validate();
    expect(t.slug).not.toBe('');
    expect(t.slug).toBe(`theme-${t._id.toString()}`);
  });

  test('a symbol/emoji-only name also falls back safely, never producing an empty slug', async () => {
    const t = new Theme({ name: '🎄🎅❄️' });
    await t.validate();
    expect(t.slug).not.toBe('');
    expect(t.slug).toBe(`theme-${t._id.toString()}`);
  });

  test('two differently-formatted names that normalize to the same slug produce IDENTICAL slugs (so the unique index can correctly catch the collision)', () => {
    expect(Theme.slugify('Christmas 2027')).toBe(Theme.slugify('CHRISTMAS   2027!!!'));
    expect(Theme.slugify('Summer Sale')).toBe(Theme.slugify('summer-sale'));
  });

  test('a manually-supplied slug is normalized exactly the same way an auto-generated one would be', async () => {
    const t = new Theme({ name: 'Christmas 2027', slug: '  My Custom SLUG!!  ' });
    await t.validate();
    expect(t.slug).toBe('my-custom-slug');
  });

  test('a manually-supplied slug that normalizes to empty still falls back to the theme-<id> form, never an empty string', async () => {
    const t = new Theme({ name: 'Christmas 2027', slug: '!!!' });
    await t.validate();
    expect(t.slug).toBe(`theme-${t._id.toString()}`);
  });

  test('a manually-supplied slug that is already clean is left stable', async () => {
    const t = new Theme({ name: 'Christmas 2027', slug: 'christmas-2027' });
    await t.validate();
    expect(t.slug).toBe('christmas-2027');
  });
});

describe('Theme.schedule — timezone restriction and endAt > startAt (review findings #3/#8)', () => {
  test('a non-Africa/Cairo timezone value is rejected (the whole architecture assumes exactly one supported zone)', async () => {
    const t = new Theme({ name: 'Christmas 2027', schedule: { timezone: 'America/New_York' } });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors['schedule.timezone']).toBeDefined();
  });

  test('endAt strictly after startAt is valid', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
    });
    expect(await validationErrors(t)).toBeNull();
  });

  test('endAt equal to startAt is rejected at the model layer too (defense-in-depth, mirroring Product.js)', async () => {
    const sameInstant = new Date('2027-12-01T00:00:00Z');
    const t = new Theme({ name: 'Christmas 2027', schedule: { startAt: sameInstant, endAt: sameInstant } });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
    expect(err.errors['schedule.endAt']).toBeDefined();
  });

  test('endAt before startAt is rejected at the model layer too', async () => {
    const t = new Theme({
      name: 'Christmas 2027',
      schedule: { startAt: new Date('2027-12-10T00:00:00Z'), endAt: new Date('2027-12-01T00:00:00Z') },
    });
    const err = await validationErrors(t);
    expect(err).not.toBeNull();
  });

  test('an open-ended schedule (endAt: null) remains valid', async () => {
    const t = new Theme({ name: 'Christmas 2027', schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: null } });
    expect(await validationErrors(t)).toBeNull();
  });
});
