// Phase 01 architecture report, Section 9 — "Request-Time Resolver
// Behavior". Pure function, fabricated theme arrays and arbitrary `now`
// values, no database or HTTP layer involved.
const { resolveActiveTheme } = require('../../src/services/themeResolver');

function theme(overrides = {}) {
  return {
    _id: overrides.id || 'theme-id',
    archived: false,
    activation: { mode: 'off', manuallyActivatedAt: null },
    schedule: { timezone: 'Africa/Cairo', startAt: null, endAt: null },
    updatedAt: new Date('2027-01-01T00:00:00Z'),
    ...overrides,
  };
}

const NOW = new Date('2027-12-25T12:00:00Z');

describe('resolveActiveTheme', () => {
  test('no themes at all -> Default Theme (null)', () => {
    expect(resolveActiveTheme({ themes: [], now: NOW })).toBeNull();
  });

  test('a single manual theme is returned', () => {
    const manual = theme({ id: 'manual-1', activation: { mode: 'manual' } });
    expect(resolveActiveTheme({ themes: [manual], now: NOW })).toBe(manual);
  });

  test('manual wins over a concurrently-current scheduled theme (Alternative A, Section 7.4)', () => {
    const manual = theme({ id: 'manual-1', activation: { mode: 'manual' } });
    const scheduled = theme({
      id: 'scheduled-1',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [scheduled, manual], now: NOW })).toBe(manual);
  });

  test('a currently-eligible scheduled theme is returned when no manual theme exists', () => {
    const scheduled = theme({
      id: 'scheduled-1',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [scheduled], now: NOW })).toBe(scheduled);
  });

  test('a scheduled theme whose window has not yet started -> Default Theme', () => {
    const notYet = theme({
      id: 'future',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2028-01-01T00:00:00Z'), endAt: new Date('2028-02-01T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [notYet], now: NOW })).toBeNull();
  });

  test('a scheduled theme whose window has already ended -> Default Theme', () => {
    const expired = theme({
      id: 'past',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-01-01T00:00:00Z'), endAt: new Date('2027-02-01T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [expired], now: NOW })).toBeNull();
  });

  test('exactly at the window start instant, the scheduled theme is eligible', () => {
    const atStart = theme({
      id: 'at-start',
      activation: { mode: 'scheduled' },
      schedule: { startAt: NOW, endAt: new Date('2028-01-01T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [atStart], now: NOW })).toBe(atStart);
  });

  test('exactly at the window end instant, the scheduled theme is NOT eligible (half-open upper bound)', () => {
    const atEnd = theme({
      id: 'at-end',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: NOW },
    });
    expect(resolveActiveTheme({ themes: [atEnd], now: NOW })).toBeNull();
  });

  test('an archived theme is excluded even if it would otherwise be eligible as manual', () => {
    const archivedManual = theme({ id: 'archived-manual', archived: true, activation: { mode: 'manual' } });
    expect(resolveActiveTheme({ themes: [archivedManual], now: NOW })).toBeNull();
  });

  test('an archived theme is excluded even if it would otherwise be eligible as scheduled, falling through to the next eligible theme', () => {
    const archivedScheduled = theme({
      id: 'archived-scheduled',
      archived: true,
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
    });
    const nonArchivedScheduled = theme({
      id: 'non-archived-scheduled',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [archivedScheduled, nonArchivedScheduled], now: NOW })).toBe(nonArchivedScheduled);
  });

  test('a theme with activation.mode "off" is never returned even if its leftover schedule would otherwise match', () => {
    const offTheme = theme({
      id: 'off-with-dates',
      activation: { mode: 'off' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
    });
    expect(resolveActiveTheme({ themes: [offTheme], now: NOW })).toBeNull();
  });

  test('defensive tie-break (Section 9, step 3): if more than one scheduled theme is somehow eligible at once, the most recently updated one wins', () => {
    const older = theme({
      id: 'older',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
      updatedAt: new Date('2027-11-01T00:00:00Z'),
    });
    const newer = theme({
      id: 'newer',
      activation: { mode: 'scheduled' },
      schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
      updatedAt: new Date('2027-12-10T00:00:00Z'),
    });
    expect(resolveActiveTheme({ themes: [older, newer], now: NOW })).toBe(newer);
    expect(resolveActiveTheme({ themes: [newer, older], now: NOW })).toBe(newer);
  });

  describe('defensive filtering of malformed scheduled themes (correctness finding: "Scheduled Theme Can Exist Without startAt")', () => {
    // The resolver is a standalone pure function (see its own header
    // comment) and must not assume every caller validated via the Mongoose
    // schema — this is a second, independent backstop beyond the
    // schema-level invariant in src/models/Theme.js. Without it,
    // new Date(null)/new Date(undefined) resolving to the Unix Epoch could
    // make a malformed scheduled theme look eligible whenever its endAt is
    // open-ended or in the future.

    test('a scheduled theme with schedule.startAt null is ignored, falling through to Default Theme', () => {
      const malformed = theme({
        id: 'malformed-null-start',
        activation: { mode: 'scheduled' },
        schedule: { startAt: null, endAt: null },
      });
      expect(resolveActiveTheme({ themes: [malformed], now: NOW })).toBeNull();
    });

    test('a scheduled theme with schedule.startAt missing entirely (no schedule object) is ignored, falling through to Default Theme', () => {
      const malformed = theme({ id: 'malformed-no-schedule', activation: { mode: 'scheduled' } });
      delete malformed.schedule;
      expect(resolveActiveTheme({ themes: [malformed], now: NOW })).toBeNull();
    });

    test('a scheduled theme with an invalid (unparseable) startAt is ignored, falling through to Default Theme', () => {
      const malformed = theme({
        id: 'malformed-invalid-start',
        activation: { mode: 'scheduled' },
        schedule: { startAt: new Date('not-a-real-date'), endAt: null },
      });
      expect(resolveActiveTheme({ themes: [malformed], now: NOW })).toBeNull();
    });

    test('a scheduled theme with an invalid endAt is ignored even when startAt is valid', () => {
      const malformed = theme({
        id: 'malformed-invalid-end',
        activation: { mode: 'scheduled' },
        schedule: { startAt: new Date('2027-01-01T00:00:00Z'), endAt: new Date('not-a-real-date') },
      });
      expect(resolveActiveTheme({ themes: [malformed], now: NOW })).toBeNull();
    });

    test('a well-formed scheduled theme is still correctly selected (the defensive filtering does not reject valid data)', () => {
      const valid = theme({
        id: 'valid-scheduled',
        activation: { mode: 'scheduled' },
        schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
      });
      expect(resolveActiveTheme({ themes: [valid], now: NOW })).toBe(valid);
    });

    test('Manual > Scheduled > Default priority is unchanged when a malformed scheduled theme is also present', () => {
      const manual = theme({ id: 'manual-1', activation: { mode: 'manual' } });
      const malformedScheduled = theme({
        id: 'malformed-scheduled',
        activation: { mode: 'scheduled' },
        schedule: { startAt: null, endAt: null },
      });
      const validScheduled = theme({
        id: 'valid-scheduled',
        activation: { mode: 'scheduled' },
        schedule: { startAt: new Date('2027-12-01T00:00:00Z'), endAt: new Date('2028-01-10T00:00:00Z') },
      });
      expect(resolveActiveTheme({ themes: [malformedScheduled, manual, validScheduled], now: NOW })).toBe(manual);
      expect(resolveActiveTheme({ themes: [malformedScheduled, validScheduled], now: NOW })).toBe(validScheduled);
    });
  });

  test('is a pure function — does not mutate its input array or its theme objects', () => {
    const themes = [
      theme({ id: 'a', activation: { mode: 'scheduled' }, schedule: { startAt: new Date('2027-01-01Z'), endAt: new Date('2027-02-01Z') } }),
      theme({ id: 'b', activation: { mode: 'manual' } }),
    ];
    const snapshot = JSON.parse(JSON.stringify(themes));
    resolveActiveTheme({ themes, now: NOW });
    expect(JSON.parse(JSON.stringify(themes))).toEqual(snapshot);
  });
});
