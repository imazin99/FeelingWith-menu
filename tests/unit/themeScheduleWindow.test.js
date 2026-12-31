// Phase 01 architecture report, Section 7.1 — the shared half-open-
// interval ([startAt, endAt)) overlap test used at both write time (the
// Batch 2 schedule-create/edit route's overlap rejection) and read time
// (the resolver, src/services/themeResolver.js). Pure logic, no database
// required.
const { windowsOverlap, instantIsWithinWindow } = require('../../src/services/themeScheduleWindow');

function win(startAt, endAt) {
  return { startAt: new Date(startAt), endAt: endAt === null ? null : new Date(endAt) };
}

describe('windowsOverlap', () => {
  test('two clearly overlapping windows overlap', () => {
    const a = win('2027-12-01T00:00:00Z', '2028-01-10T00:00:00Z');
    const b = win('2027-12-20T00:00:00Z', '2028-01-05T00:00:00Z');
    expect(windowsOverlap(a, b)).toBe(true);
    expect(windowsOverlap(b, a)).toBe(true);
  });

  test('two clearly non-overlapping windows do not overlap', () => {
    const a = win('2027-12-01T00:00:00Z', '2027-12-10T00:00:00Z');
    const b = win('2028-01-01T00:00:00Z', '2028-01-10T00:00:00Z');
    expect(windowsOverlap(a, b)).toBe(false);
    expect(windowsOverlap(b, a)).toBe(false);
  });

  test('windows that touch exactly at a boundary are NOT overlapping (half-open, Section 7.1)', () => {
    const a = win('2027-12-01T00:00:00Z', '2027-12-25T00:00:00Z');
    const b = win('2027-12-25T00:00:00Z', '2028-01-05T00:00:00Z');
    expect(windowsOverlap(a, b)).toBe(false);
    expect(windowsOverlap(b, a)).toBe(false);
  });

  test('a one-millisecond overlap at a boundary IS detected', () => {
    const a = win('2027-12-01T00:00:00.000Z', '2027-12-25T00:00:00.001Z');
    const b = win('2027-12-25T00:00:00.000Z', '2028-01-05T00:00:00.000Z');
    expect(windowsOverlap(a, b)).toBe(true);
  });

  test('an open-ended window (endAt: null) overlaps anything starting before it ends (never)', () => {
    const a = win('2027-12-01T00:00:00Z', null);
    const b = win('2030-01-01T00:00:00Z', '2030-02-01T00:00:00Z');
    expect(windowsOverlap(a, b)).toBe(true);
  });

  test('two open-ended windows that both start in the past overlap', () => {
    const a = win('2027-01-01T00:00:00Z', null);
    const b = win('2027-06-01T00:00:00Z', null);
    expect(windowsOverlap(a, b)).toBe(true);
  });

  test('an open-ended window does not overlap a window that ends before the open-ended one starts', () => {
    const a = win('2028-01-01T00:00:00Z', null);
    const b = win('2027-01-01T00:00:00Z', '2027-06-01T00:00:00Z');
    expect(windowsOverlap(a, b)).toBe(false);
  });
});

describe('instantIsWithinWindow', () => {
  test('is true at the exact start instant', () => {
    const w = win('2027-12-24T00:00:00Z', '2028-01-06T00:00:00Z');
    expect(instantIsWithinWindow(new Date('2027-12-24T00:00:00Z'), w)).toBe(true);
  });

  test('is false at the exact end instant (half-open upper bound)', () => {
    const w = win('2027-12-24T00:00:00Z', '2028-01-06T00:00:00Z');
    expect(instantIsWithinWindow(new Date('2028-01-06T00:00:00Z'), w)).toBe(false);
  });

  test('is true one millisecond before the end instant', () => {
    const w = win('2027-12-24T00:00:00Z', '2028-01-06T00:00:00Z');
    expect(instantIsWithinWindow(new Date('2028-01-05T23:59:59.999Z'), w)).toBe(true);
  });

  test('is false before the start instant', () => {
    const w = win('2027-12-24T00:00:00Z', '2028-01-06T00:00:00Z');
    expect(instantIsWithinWindow(new Date('2027-12-23T23:59:59.999Z'), w)).toBe(false);
  });

  test('an open-ended window (endAt: null) is eligible indefinitely after startAt', () => {
    const w = win('2027-12-24T00:00:00Z', null);
    expect(instantIsWithinWindow(new Date('2099-01-01T00:00:00Z'), w)).toBe(true);
  });

  test('a null/missing startAt never resolves to the Unix Epoch — the window is never treated as "started at the beginning of time" (correctness finding: "Scheduled Theme Can Exist Without startAt")', () => {
    // Without the explicit NaN-for-null guard in toComparableStart,
    // new Date(null).getTime() === 0 (the Unix Epoch), which would make
    // this malformed window appear to have already started.
    const malformed = { startAt: null, endAt: null };
    expect(instantIsWithinWindow(new Date('1970-01-01T00:00:01Z'), malformed)).toBe(false);
    expect(instantIsWithinWindow(new Date(), malformed)).toBe(false);
  });
});
