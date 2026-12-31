'use strict';

// Phase 01 architecture report, Section 7.1 — "Schedule boundaries".
//
// A theme's scheduled window is the half-open interval [startAt, endAt).
// This single function is the one shared comparison used both at write
// time (the overlap-rejection check a future Batch 2 schedule-create/edit
// route will run) and at read time (src/services/themeResolver.js's
// eligibility test) — so validation and resolution can never disagree
// about where a boundary falls (Section 9's determinism guarantee).
//
// A theme's own eligibility test — "is `now` inside this one window?" —
// is a RELATED but DISTINCT comparison, not a special case of
// windowsOverlap (review finding #10: an earlier version of this comment
// incorrectly described it as "the overlap test applied to a single
// instant treated as a zero-width window" — that framing is wrong. A
// true zero-width window [t, t) can never satisfy windowsOverlap's own
// `s1 < e2` test against anything, by construction, so testing
// eligibility that way would always report "not eligible". The two
// functions instead share only the half-open-interval CONVENTION
// (inclusive start, exclusive end) and the same `null`-end-means-
// open-ended handling — each is its own direct comparison below, not one
// derived from the other.

const POSITIVE_INFINITY_MS = Infinity;

function toComparableEnd(endAt) {
  // `null`/`undefined` means open-ended. Treated as +Infinity ONLY for
  // this comparison — never stored or returned as an actual value.
  if (endAt === null || endAt === undefined) return POSITIVE_INFINITY_MS;
  const ms = endAt instanceof Date ? endAt.getTime() : new Date(endAt).getTime();
  return ms;
}

function toComparableStart(startAt) {
  // Unlike toComparableEnd, a null/undefined start is NEVER treated as a
  // stand-in value here (post-v2-review finding): `new Date(null)`
  // resolves to the Unix Epoch (1970-01-01), and silently comparing
  // against that would make a window with no real start look like it
  // began at the dawn of time — eligible right now, and forever, for any
  // window whose end is open-ended or still in the future. A start is
  // never meant to be "open" the way an end can be (Section 7.1 only
  // ever describes endAt as optionally open-ended), so this returns NaN
  // instead, which safely makes every comparison against it (`<`, `<=`)
  // evaluate to false — "not eligible" rather than "eligible since the
  // beginning of time". src/models/Theme.js's own schema-level invariant
  // is the primary defense (a scheduled theme cannot be saved without a
  // valid startAt at all); this is a second, independent backstop in the
  // comparison utility itself, for any caller that hands it already-
  // malformed data despite that.
  if (startAt === null || startAt === undefined) return NaN;
  const ms = startAt instanceof Date ? startAt.getTime() : new Date(startAt).getTime();
  return ms;
}

/**
 * Half-open-interval overlap test for two windows A = [s1, e1) and
 * B = [s2, e2). A `null`/`undefined` end on either window means
 * open-ended. Returns true iff the two windows overlap.
 *
 * Windows that only touch at a boundary (one window's end equals the
 * other's start) are NOT overlapping, by design (Section 7.1) — this is
 * the direct, intended consequence of the strict `<` comparisons below.
 */
function windowsOverlap(windowA, windowB) {
  const s1 = toComparableStart(windowA.startAt);
  const e1 = toComparableEnd(windowA.endAt);
  const s2 = toComparableStart(windowB.startAt);
  const e2 = toComparableEnd(windowB.endAt);

  return s1 < e2 && s2 < e1;
}

/**
 * Is `now` inside the half-open window [startAt, endAt)? Used by the
 * resolver (Section 9) to test scheduled-theme eligibility — identical in
 * spirit to windowsOverlap, just against a single instant rather than a
 * second window.
 */
function instantIsWithinWindow(now, window) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const startMs = toComparableStart(window.startAt);
  const endMs = toComparableEnd(window.endAt);
  return startMs <= nowMs && nowMs < endMs;
}

module.exports = { windowsOverlap, instantIsWithinWindow };
