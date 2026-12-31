'use strict';

const { DateTime } = require('luxon');

// Phase 01 architecture report, Section 10 — "Timezone and Boundary
// Handling". Converts an Africa/Cairo wall-clock date/time, as entered by
// an admin in the dashboard, into a UTC instant using real IANA
// timezone-rule resolution (never a fixed offset) — and explicitly
// REJECTS, rather than silently resolving, the two DST edge cases the
// owner flagged (Section 10.2/10.3):
//
//  - a nonexistent local time (the spring-forward gap: a wall-clock range
//    that is skipped entirely on the date the clocks move forward), and
//  - an ambiguous local time (the fall-back repeated hour: a wall-clock
//    range that occurs twice, at two different UTC instants, on the date
//    the clocks move back).
//
// Verified directly against this project's actual Luxon version (3.7.2)
// during implementation: Luxon does NOT flag either case as invalid on
// its own — for the spring-forward gap it silently SHIFTS the requested
// wall-clock time forward by the gap, and for the fall-back repeated hour
// it silently picks one of the two valid offsets. Neither behavior
// satisfies "avoid silently scheduling at an unintended UTC instant", so
// this module does its own, library-independent detection by round-
// tripping the conversion and comparing: this works correctly regardless
// of which specific resolution strategy the underlying date library uses.
const ZONE = 'Africa/Cairo';
const HOUR_MS = 60 * 60 * 1000;

function wallClocksMatch(a, b) {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute
  );
}

/**
 * Resolves a wall-clock date/time, understood as Africa/Cairo local time,
 * to a UTC instant.
 *
 * @param {{year:number, month:number, day:number, hour:number, minute:number}} parts
 * @returns {{ ok: true, utcDate: Date } | { ok: false, reason: 'nonexistent'|'ambiguous'|'invalid', message: string }}
 */
function resolveCairoLocalTime(parts) {
  // Robustness (review finding #7): verified directly against this
  // project's installed Luxon that `DateTime.fromObject` does NOT fail
  // safely on malformed input on its own — it silently coerces a string
  // like "30" to the number 30, and silently DEFAULTS an entirely missing
  // field (e.g. no `day` at all defaults to day 1) rather than rejecting
  // it. Both would otherwise let a malformed caller produce a plausible-
  // looking but wrong UTC instant. So the shape and type of every field
  // is checked explicitly, before Luxon ever sees it.
  if (!parts || typeof parts !== 'object' || Array.isArray(parts)) {
    return {
      ok: false,
      reason: 'invalid',
      message: 'Expected an object with integer year, month, day, hour, and minute.',
    };
  }

  const { year, month, day, hour, minute } = parts;
  for (const [key, value] of Object.entries({ year, month, day, hour, minute })) {
    if (!Number.isInteger(value)) {
      return {
        ok: false,
        reason: 'invalid',
        message: `"${key}" must be an integer (received ${value === undefined ? 'nothing' : JSON.stringify(value)}).`,
      };
    }
  }

  // Luxon DOES correctly flag an impossible calendar date/time (month 13,
  // day 32, hour 25, minute 60, Feb 30, etc.) as invalid once every field
  // is confirmed to actually be an integer — verified directly against
  // this project's installed Luxon version during implementation.
  const primary = DateTime.fromObject(
    { year, month, day, hour, minute, second: 0, millisecond: 0 },
    { zone: ZONE }
  );

  if (!primary.isValid) {
    return {
      ok: false,
      reason: 'invalid',
      message: `That date/time is not valid: ${primary.invalidExplanation || primary.invalidReason}.`,
    };
  }

  const candidateMs = primary.toMillis();

  // Round-trip: convert the resolved UTC instant back to Cairo wall-clock
  // and compare it to the original input. If Luxon had to silently shift
  // the input forward because it falls inside the spring-forward gap, the
  // round-tripped value will no longer match what was entered.
  const roundTrip = DateTime.fromMillis(candidateMs, { zone: ZONE });
  if (!wallClocksMatch(roundTrip, { year, month, day, hour, minute })) {
    return {
      ok: false,
      reason: 'nonexistent',
      message:
        'This local time does not exist in Africa/Cairo on this date, due to the DST (spring-forward) transition. Please choose a time outside the skipped range.',
    };
  }

  // Ambiguity check: look at Cairo's UTC offset a couple of hours either
  // side of the candidate instant. If they differ, a transition is nearby
  // — check whether the SAME wall-clock reading would also be produced
  // using the other (neighboring) offset. If so, two distinct UTC
  // instants share this exact local reading (the fall-back repeated
  // hour), and the input is ambiguous.
  //
  // Documented assumptions this relies on (review finding #7):
  //  1. Africa/Cairo's DST shift is a whole number of hours (it is: one
  //     hour, verified directly against this sandbox's bundled timezone
  //     data during implementation) — the `otherOffset - candidateOffset`
  //     arithmetic below assumes a whole-hour shift and would need
  //     adjusting (not just here, but in how `HOUR_MS` is chosen) for a
  //     zone with a fractional-hour DST shift, which does not apply here.
  //  2. At most one transition occurs within the +/-2 hour window checked
  //     around any candidate instant — true for every real-world IANA
  //     zone (transitions are always hours-to-months apart, never
  //     minutes), so a 2-hour window reliably lands on the "other side"
  //     of a nearby transition without ever spanning two transitions at
  //     once.
  //  3. This only needs to detect a transition BETWEEN this exact
  //     instant and its immediate neighbors — it does not need to locate
  //     the transition's exact moment, only to test whether the
  //     candidate's own wall-clock reading would recur under the
  //     neighboring offset.
  const before = DateTime.fromMillis(candidateMs - 2 * HOUR_MS, { zone: ZONE });
  const after = DateTime.fromMillis(candidateMs + 2 * HOUR_MS, { zone: ZONE });

  if (before.offset !== after.offset) {
    const candidateOffset = roundTrip.offset; // minutes east of UTC
    const otherOffset = candidateOffset === before.offset ? after.offset : before.offset;

    if (otherOffset !== candidateOffset) {
      const altMs = candidateMs - (otherOffset - candidateOffset) * 60 * 1000;
      const altWallClock = DateTime.fromMillis(altMs, { zone: ZONE });
      if (wallClocksMatch(altWallClock, { year, month, day, hour, minute })) {
        return {
          ok: false,
          reason: 'ambiguous',
          message:
            'This local time in Africa/Cairo occurs twice, due to the DST (fall-back) transition, and would be ambiguous. Please choose a time outside the repeated hour.',
        };
      }
    }
  }

  return { ok: true, utcDate: new Date(candidateMs) };
}

/**
 * The reverse conversion (Section 10, "Display"): a stored UTC instant
 * back to Africa/Cairo wall-clock parts, for showing e.g. "24 Dec 2027,
 * 6:00 PM Cairo time" in the dashboard.
 */
function toCairoWallClock(utcDate) {
  const dt = DateTime.fromJSDate(utcDate, { zone: ZONE });
  return {
    year: dt.year,
    month: dt.month,
    day: dt.day,
    hour: dt.hour,
    minute: dt.minute,
    offset: dt.offset,
    iso: dt.toISO(),
  };
}

module.exports = { resolveCairoLocalTime, toCairoWallClock, ZONE };
