'use strict';

const { instantIsWithinWindow } = require('./themeScheduleWindow');

// Phase 01 architecture report, Section 9 — "Request-Time Resolver
// Behavior". A pure function: plain data in, plain data out, no database
// access inside it — so it is directly unit-testable with fabricated
// theme arrays and arbitrary `now` values, independent of any real
// database or HTTP layer (as required by the report).
//
// No scheduled background job, Vercel Cron, external scheduler, or
// database mutation of any kind is involved in, or required for,
// automatic activation/deactivation (owner decision 7) — this function is
// simply called fresh on every public request that needs the active
// theme.
//
// `themes` is the full array of candidate Theme documents/plain objects
// (already fetched by the caller — Batch 2's public controller will query
// only non-off, non-archived themes, but this function defensively
// re-filters on its own terms below regardless of what it's handed, so it
// behaves correctly even given a broader array).
function isValidDateValue(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function resolveActiveTheme({ themes, now }) {
  const resolvedNow = now instanceof Date ? now : new Date(now);
  const candidates = Array.isArray(themes) ? themes : [];

  // Step 1 — archived themes are never eligible, regardless of their
  // stored activation.mode or schedule (owner decision 9).
  const eligible = candidates.filter((theme) => theme && theme.archived !== true);

  // Step 2 — manual always takes precedence (owner-approved Alternative A,
  // Section 7.4). By construction (the partial unique index, Section 3,
  // plus the same-transaction flip-to-off in Activate Now, Section 8.3),
  // at most one theme can ever be in manual mode at a time.
  const manualTheme = eligible.find((theme) => theme.activation && theme.activation.mode === 'manual');
  if (manualTheme) {
    return manualTheme;
  }

  // Step 3 — otherwise, the scheduled theme (if any) whose half-open
  // window currently contains `now` (Section 7.1). By construction (the
  // race-safe overlap rejection at write time, Section 7.2/8.2), at most
  // one such theme can exist at any given instant in normal operation.
  //
  // Defensive filtering (post-v2-review finding): src/models/Theme.js now
  // rejects, at the schema level, a `'scheduled'` theme with no valid
  // `startAt` — but this resolver is a standalone pure function that
  // takes whatever array it's handed (per this file's own header comment)
  // and must not trust that every caller, in every path, always goes
  // through that schema validation. A malformed scheduled theme (missing,
  // null, or invalid `startAt`, or an invalid — as opposed to simply
  // absent/open-ended — `endAt`) is therefore explicitly excluded here,
  // before the half-open window test even runs, rather than relying
  // solely on src/services/themeScheduleWindow.js's own NaN-propagation
  // safety net. Excluding it here means it simply falls through to the
  // next eligible theme, or to the Default Theme (step 4) — never to a
  // false "eligible" result.
  const currentlyScheduled = eligible.filter((theme) => {
    if (!theme.activation || theme.activation.mode !== 'scheduled') return false;
    if (!theme.schedule || !isValidDateValue(theme.schedule.startAt)) return false;
    const { endAt } = theme.schedule;
    if (endAt !== null && endAt !== undefined && !isValidDateValue(endAt)) return false;
    return instantIsWithinWindow(resolvedNow, theme.schedule);
  });

  if (currentlyScheduled.length === 1) {
    return currentlyScheduled[0];
  }

  if (currentlyScheduled.length > 1) {
    // Reachable only via a direct database edit bypassing the admin API
    // entirely — never through normal use. A defensive tie-break only,
    // not a designed feature (Section 9, step 3): the most recently
    // updated one wins.
    return currentlyScheduled.reduce((latest, theme) => {
      const latestUpdatedAt = latest.updatedAt instanceof Date ? latest.updatedAt.getTime() : new Date(latest.updatedAt || 0).getTime();
      const thisUpdatedAt = theme.updatedAt instanceof Date ? theme.updatedAt.getTime() : new Date(theme.updatedAt || 0).getTime();
      return thisUpdatedAt > latestUpdatedAt ? theme : latest;
    });
  }

  // Step 4 — nothing eligible: the Default Theme (represented here as
  // `null` — it is not a database record, Section 2).
  return null;
}

module.exports = { resolveActiveTheme };
