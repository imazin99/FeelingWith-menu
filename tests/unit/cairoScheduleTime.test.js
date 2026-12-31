// Phase 01 architecture report, Section 10.2/10.3 — Africa/Cairo DST edge
// cases. The exact transition dates/hours used as fixtures below were
// verified directly against this sandbox's own bundled ICU/timezone data
// (via Node's Intl API) during implementation, not assumed from memory:
// Africa/Cairo's offset in 2026 moves from +02:00 to +03:00 at
// 2026-04-23T22:00:00Z (= 2026-04-24T00:00 local, jumping to 01:00 local
// — the 00:00-00:59 local range on 2026-04-24 does not exist), and back
// from +03:00 to +02:00 at 2026-10-29T21:00:00Z (= 2026-10-29T23:00 local
// occurring twice — once under +03:00, once under +02:00).
const { resolveCairoLocalTime, toCairoWallClock } = require('../../src/services/cairoScheduleTime');

describe('resolveCairoLocalTime — normal cases', () => {
  test('an ordinary wall-clock time in winter (+02:00) resolves correctly', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, day: 15, hour: 12, minute: 0 });
    expect(result.ok).toBe(true);
    expect(result.utcDate.toISOString()).toBe('2027-01-15T10:00:00.000Z');
  });

  test('an ordinary wall-clock time in summer (+03:00) resolves correctly', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 7, day: 15, hour: 12, minute: 0 });
    expect(result.ok).toBe(true);
    expect(result.utcDate.toISOString()).toBe('2026-07-15T09:00:00.000Z');
  });

  test('a time exactly on the correct side of the spring-forward transition (01:00, first valid instant after the gap) resolves correctly', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 4, day: 24, hour: 1, minute: 0 });
    expect(result.ok).toBe(true);
    expect(result.utcDate.toISOString()).toBe('2026-04-23T22:00:00.000Z');
  });

  test('the last valid instant before the spring-forward transition (23:59 the day before) resolves correctly', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 4, day: 23, hour: 23, minute: 59 });
    expect(result.ok).toBe(true);
    expect(result.utcDate.toISOString()).toBe('2026-04-23T21:59:00.000Z');
  });

  test('a time exactly on the correct side of the fall-back transition (00:00 the next day, after the repeated hour) resolves correctly', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 10, day: 30, hour: 0, minute: 0 });
    expect(result.ok).toBe(true);
    expect(result.utcDate.toISOString()).toBe('2026-10-29T22:00:00.000Z');
  });

  test('a time safely before the fall-back repeated hour (22:30) resolves unambiguously', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 10, day: 29, hour: 22, minute: 30 });
    expect(result.ok).toBe(true);
    expect(result.utcDate.toISOString()).toBe('2026-10-29T19:30:00.000Z');
  });
});

describe('resolveCairoLocalTime — nonexistent local times (spring-forward gap, Section 10.2)', () => {
  test('a wall-clock time inside the skipped range is rejected, not silently shifted', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 4, day: 24, hour: 0, minute: 30 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('nonexistent');
    expect(result.message).toMatch(/does not exist/i);
  });

  test('the very first instant of the skipped range (00:00) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 4, day: 24, hour: 0, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('nonexistent');
  });

  test('the very last minute of the skipped range (00:59) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 4, day: 24, hour: 0, minute: 59 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('nonexistent');
  });
});

describe('resolveCairoLocalTime — ambiguous local times (fall-back repeated hour, Section 10.3)', () => {
  test('a wall-clock time inside the repeated hour is rejected, not silently resolved to one of its two instants', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 10, day: 29, hour: 23, minute: 30 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('ambiguous');
    expect(result.message).toMatch(/twice/i);
  });

  test('the first minute of the repeated hour (23:00) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 10, day: 29, hour: 23, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('ambiguous');
  });

  test('the last minute of the repeated hour (23:59) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2026, month: 10, day: 29, hour: 23, minute: 59 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('ambiguous');
  });
});

describe('resolveCairoLocalTime — malformed input robustness (review finding #7)', () => {
  test('null input is rejected, not thrown', () => {
    const result = resolveCairoLocalTime(null);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('undefined input is rejected, not thrown', () => {
    const result = resolveCairoLocalTime(undefined);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('an array is rejected, not silently accepted as an object', () => {
    const result = resolveCairoLocalTime([2027, 1, 1, 10, 0]);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('a missing field is rejected — Luxon would otherwise silently default it (verified: a missing "day" defaults to day 1)', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, hour: 10, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
    expect(result.message).toMatch(/"day"/);
  });

  test('a string value instead of an integer is rejected — Luxon would otherwise silently coerce it', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, day: 1, hour: 10, minute: '30' });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
    expect(result.message).toMatch(/"minute"/);
  });

  test('a non-integer number (e.g. a fractional hour) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, day: 1, hour: 10.5, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('month 13 is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 13, day: 1, hour: 10, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('day 32 is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, day: 32, hour: 10, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('hour 25 is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, day: 1, hour: 25, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('minute 60 is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 1, day: 1, hour: 10, minute: 60 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('a calendar date that does not exist in any timezone (Feb 30) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 2, day: 30, hour: 10, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });

  test('a calendar date that does not exist in any timezone (Apr 31) is rejected', () => {
    const result = resolveCairoLocalTime({ year: 2027, month: 4, day: 31, hour: 10, minute: 0 });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
  });
});

describe('toCairoWallClock — display conversion (Section 10, "Display")', () => {
  test('round-trips a known UTC instant back to the expected Cairo wall-clock reading (winter, +02:00)', () => {
    const wallClock = toCairoWallClock(new Date('2027-01-15T10:00:00.000Z'));
    expect(wallClock).toMatchObject({ year: 2027, month: 1, day: 15, hour: 12, minute: 0, offset: 120 });
  });

  test('round-trips a known UTC instant back to the expected Cairo wall-clock reading (summer, +03:00)', () => {
    const wallClock = toCairoWallClock(new Date('2026-07-15T09:00:00.000Z'));
    expect(wallClock).toMatchObject({ year: 2026, month: 7, day: 15, hour: 12, minute: 0, offset: 180 });
  });
});
