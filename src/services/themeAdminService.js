'use strict';

const mongoose = require('mongoose');
const Theme = require('../models/Theme');
const ThemeSchedulingLock = require('../models/ThemeSchedulingLock');
const { ensureThemeSchedulingLock, LOCK_ID } = ThemeSchedulingLock;
const { windowsOverlap } = require('./themeScheduleWindow');
const ApiError = require('../utils/ApiError');

// Batch 2 — Theme Admin APIs. This module owns every state-transition and
// concurrency-sensitive operation on Themes (Schedule, Activate Now,
// Deactivate, Archive, Unarchive), so that transaction boundaries and
// retry policy live in exactly one place rather than being duplicated
// across controllers (Phase 01 architecture report, Sections 7-8).

// Section 8.9/8.7: bounded retry — never retried indefinitely. Applies
// uniformly to both the Schedule operation's TransientTransactionError
// retries and Activate Now's duplicate-key/transient retries. This bounds
// retries of the WHOLE transaction body (abort, re-read fresh state,
// redo every write) — distinct from MAX_COMMIT_RETRY_ATTEMPTS below,
// which bounds retries of commitTransaction() alone.
const MAX_TRANSACTION_ATTEMPTS = 3;

// Batch 2 review remediation, finding 5: MongoDB's own documented
// recommendation for `UnknownTransactionCommitResult` is to retry the
// COMMIT CALL ITSELF (not the whole transaction body) — the result is
// unknown precisely because the server may already have committed it
// successfully; redoing the reads/writes from scratch would then either
// double-apply the change or collide with its own, already-committed
// first attempt. Bounded independently from MAX_TRANSACTION_ATTEMPTS so
// the two retry policies are never conflated.
const MAX_COMMIT_RETRY_ATTEMPTS = 3;

function isTransientTransactionError(err) {
  return Boolean(err) && typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('TransientTransactionError');
}

// Section 8.7: an E11000 must never be assumed to be the expected
// manual-activation race just because it's a duplicate-key error — it is
// checked specifically against the one partial unique index
// ('uniq_single_manual_theme') this operation could plausibly collide
// with. Any other duplicate-key error (e.g. a concurrent slug collision,
// which this operation never writes to anyway) is left unrecognized here
// and allowed to propagate as a genuine, unexpected error rather than
// being silently retried.
function isManualActivationDuplicateKeyError(err) {
  if (!err || err.code !== 11000) return false;
  if (err.keyValue && Object.prototype.hasOwnProperty.call(err.keyValue, 'activation.mode')) {
    return err.keyValue['activation.mode'] === 'manual';
  }
  // Some driver/server versions don't populate keyValue for a partial
  // index violation — fall back to matching the index name itself, which
  // MongoDB always includes in the error message for an index-backed
  // duplicate-key error.
  return typeof err.message === 'string' && err.message.includes('uniq_single_manual_theme');
}

// Best-effort abort — if the transaction already auto-aborted on the
// driver side (common after certain errors), calling abortTransaction()
// again would itself throw a second, unrelated error that would only
// obscure the original one. Never thrown further; only logged.
async function abortSafely(session) {
  try {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
  } catch (abortErr) {
    // eslint-disable-next-line no-console
    console.error('themeAdminService: abortTransaction failed (non-fatal):', abortErr && abortErr.message);
  }
}

function isUnknownTransactionCommitResult(err) {
  return Boolean(err) && typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('UnknownTransactionCommitResult');
}

// Retries ONLY the commit call, per MongoDB's documented pattern for
// UnknownTransactionCommitResult (e.g. a network blip between the driver
// and the server after the server itself already applied the commit).
// Any other error — including a TransientTransactionError raised by the
// commit itself, which means the whole transaction is safe and expected
// to be retried from scratch — is NOT retried here; it propagates to the
// caller's own transaction-body retry loop instead, keeping the two
// retry policies distinct.
async function commitWithRetry(session) {
  for (let attempt = 1; attempt <= MAX_COMMIT_RETRY_ATTEMPTS; attempt++) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await session.commitTransaction();
      return;
    } catch (err) {
      if (isUnknownTransactionCommitResult(err) && attempt < MAX_COMMIT_RETRY_ATTEMPTS) {
        continue;
      }
      throw err;
    }
  }
}

// Ends the session without ever masking whatever the caller is already
// throwing or returning — a failure here is logged, never rethrown. Must
// be awaited (Batch 2 review remediation, finding 5): endSession() can
// itself fail or simply take time to complete, and firing it without
// awaiting risks it still being in flight when the next transaction
// attempt's mongoose.startSession() call runs, or when the process using
// this session (e.g. a test's own DB assertions right after this function
// returns) assumes the session is already fully closed.
async function endSessionSafely(session) {
  try {
    await session.endSession();
  } catch (endSessionErr) {
    // eslint-disable-next-line no-console
    console.error('themeAdminService: session.endSession() failed (non-fatal):', endSessionErr && endSessionErr.message);
  }
}

// Section 8.6: the schedule-write path is documented to fall back to
// calling this itself if the lock document is ever found missing at
// request time — this is that fallback, not a replacement for the
// deterministic boot-time initialization in src/server.js. Idempotent and
// safe to call unconditionally before every Schedule operation.
async function ensureLockExists() {
  await ensureThemeSchedulingLock();
}

/**
 * Schedule a theme — Phase 01 Sections 7.1-7.2/8.2/8.9.
 *
 * `startAt`/`endAt` must already be resolved UTC `Date` objects (the
 * controller is responsible for converting the submitted Africa/Cairo
 * wall-clock parts via `resolveCairoLocalTime()` — this service never
 * repeats timezone-specific logic, only the overlap/concurrency rules that
 * apply equally regardless of timezone).
 */
async function scheduleTheme(themeId, { startAt, endAt }) {
  await ensureLockExists();

  let lastTransientErr;
  for (let attempt = 1; attempt <= MAX_TRANSACTION_ATTEMPTS; attempt++) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();

      // Step 1 (Section 8.2): an actual write to the shared lock document,
      // inside the transaction — this is what forces a genuine
      // write-write conflict (and hence a TransientTransactionError)
      // between two concurrent schedule-writing transactions, rather than
      // relying on a read-only check that two transactions could both
      // pass under snapshot isolation.
      await ThemeSchedulingLock.updateOne({ _id: LOCK_ID }, { $inc: { version: 1 } }, { session });

      // Steps 2-3: re-read the target THEME INSIDE the transaction — never
      // reuse a copy read before the transaction opened.
      const target = await Theme.findById(themeId).session(session);
      if (!target) {
        throw ApiError.notFound('Theme not found.');
      }
      if (target.archived) {
        throw ApiError.conflict('Archived themes cannot be scheduled.');
      }

      // Step 4: re-read every OTHER non-archived scheduled theme INSIDE
      // the transaction too.
      const others = await Theme.find({
        _id: { $ne: target._id },
        archived: false,
        'activation.mode': 'scheduled',
      }).session(session);

      // Steps 5-6: the shared half-open-interval overlap test — the same
      // function the resolver itself uses (Section 7.1), so write-time
      // rejection and read-time eligibility can never disagree about
      // where a boundary falls.
      const candidateWindow = { startAt, endAt };
      const conflict = others.find((other) => windowsOverlap(candidateWindow, other.schedule));
      if (conflict) {
        throw ApiError.conflict('This schedule overlaps an existing scheduled theme.', {
          conflictingThemeId: conflict._id.toString(),
          conflictingThemeName: conflict.name,
        });
      }

      // Step 7: update the target. A successful Schedule sets mode to
      // 'scheduled' and clears any previous manual-activation timestamp
      // (a theme cannot be simultaneously "manually activated" and
      // "scheduled" — Section 7.4).
      target.schedule.startAt = startAt;
      target.schedule.endAt = endAt;
      target.activation.mode = 'scheduled';
      target.activation.manuallyActivatedAt = null;
      await target.save({ session });

      // Step 8: commit atomically. commitWithRetry handles only
      // UnknownTransactionCommitResult internally (retrying the commit
      // call itself, bounded); anything else — including a
      // TransientTransactionError from the commit — falls through to the
      // catch block below, which decides whether to retry the whole
      // transaction.
      await commitWithRetry(session);
      return target;
    } catch (err) {
      await abortSafely(session);

      // A business-rule rejection (not found, archived, overlap) is never
      // retried — retrying would just reproduce the exact same rejection,
      // since nothing about the request itself changed.
      if (err instanceof ApiError) {
        throw err;
      }

      if (isTransientTransactionError(err)) {
        lastTransientErr = err;
        if (attempt < MAX_TRANSACTION_ATTEMPTS) {
          continue;
        }
        throw ApiError.conflict(
          'Could not schedule this theme due to a repeated concurrent write conflict. Please try again.'
        );
      }

      // Anything else (including a standalone/non-replica-set MongoDB
      // deployment that doesn't support transactions at all, or a
      // commitWithRetry failure that exhausted ITS OWN bounded retries) is
      // a genuine, unexpected error — never silently converted into a
      // retry or a success.
      throw err;
    } finally {
      await endSessionSafely(session);
    }
  }
  // Unreachable in practice (the loop above always returns or throws),
  // kept only as a defensive fallback so this function always settles.
  throw lastTransientErr || new Error('scheduleTheme: exhausted retries without a classified error.');
}

/**
 * Activate Now — Phase 01 Sections 7.4/8.3/8.7.
 */
async function activateThemeNow(themeId) {
  for (let attempt = 1; attempt <= MAX_TRANSACTION_ATTEMPTS; attempt++) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();

      const target = await Theme.findById(themeId).session(session);
      if (!target) {
        throw ApiError.notFound('Theme not found.');
      }
      if (target.archived) {
        throw ApiError.conflict('Archived themes cannot be activated.');
      }

      // Re-read the CURRENT manual theme fresh, inside this transaction,
      // on every attempt (Section 8.7/8.8 — never reuse a read from a
      // previous attempt). Excludes the target itself in case it is
      // already the manual theme (a no-op re-activation).
      const previousManual = await Theme.findOne({
        'activation.mode': 'manual',
        _id: { $ne: target._id },
      }).session(session);

      if (previousManual) {
        previousManual.activation.mode = 'off';
        previousManual.activation.manuallyActivatedAt = null;
        // Preserve the previous manual theme's own schedule dates
        // untouched (Requirement F: "Preserve other themes' schedule
        // dates unless the architecture explicitly requires otherwise" —
        // it does not, for this operation).
        await previousManual.save({ session });
      }

      target.activation.mode = 'manual';
      target.activation.manuallyActivatedAt = new Date();
      // Requirement F: "Clear the target theme's previous schedule dates
      // as explicitly approved in Phase 01" — a manually-activated theme
      // is not also eligible to be independently read as "scheduled".
      target.schedule.startAt = null;
      target.schedule.endAt = null;
      await target.save({ session });

      await commitWithRetry(session);
      return target;
    } catch (err) {
      await abortSafely(session);

      if (err instanceof ApiError) {
        throw err;
      }

      const isExpectedManualRace = isManualActivationDuplicateKeyError(err);
      const isTransient = isTransientTransactionError(err);

      if (isExpectedManualRace || isTransient) {
        if (attempt < MAX_TRANSACTION_ATTEMPTS) {
          continue;
        }
        throw ApiError.conflict(
          'Could not complete Activate Now due to a repeated concurrent activation conflict. Please try again.'
        );
      }

      // Never treat an arbitrary/unrecognized duplicate-key error as this
      // retryable race (Section 8.7) — and never silently swallow any
      // other unexpected error.
      throw err;
    } finally {
      await endSessionSafely(session);
    }
  }
  throw new Error('activateThemeNow: exhausted retries without a classified error.');
}

/**
 * Deactivate — Phase 01 Section 7.4/8.8. A pure removal from the
 * scheduled/manual-eligible set (never adds a theme to it), so per the
 * Section 8.8 proof this needs neither the scheduling lock nor a
 * transaction — a single document update is already atomic.
 */
async function deactivateTheme(themeId) {
  const target = await Theme.findById(themeId);
  if (!target) {
    throw ApiError.notFound('Theme not found.');
  }
  if (target.archived) {
    // An archived theme is already forced to mode 'off' by Archive itself
    // (Section 7.6) — handled consistently (not silently ignored) by
    // rejecting, the same way Schedule/Activate Now reject an archived
    // target, rather than inventing a separate no-op behavior for this
    // one endpoint.
    throw ApiError.conflict('Archived themes cannot be deactivated — they are already off.');
  }

  target.activation.mode = 'off';
  target.activation.manuallyActivatedAt = null;
  // Schedule dates are deliberately left untouched (Requirement G:
  // "Preserve schedule dates").
  await target.save();
  return target;
}

/**
 * Archive — Phase 01 Section 7.6: a single atomic document update, never
 * the scheduling lock (Section 8.8's proof covers this explicitly).
 */
async function archiveTheme(themeId) {
  const target = await Theme.findByIdAndUpdate(
    themeId,
    {
      archived: true,
      'activation.mode': 'off',
      'activation.manuallyActivatedAt': null,
      // Schedule dates are deliberately NOT included here — Section 7.6:
      // "schedule dates preserved not cleared".
    },
    { new: true, runValidators: true }
  );
  if (!target) {
    throw ApiError.notFound('Theme not found.');
  }
  return target;
}

/**
 * Unarchive — Phase 01 Section 7.6: only `archived` changes. Activation
 * mode stays 'off' and `manuallyActivatedAt` stays null — this NEVER
 * auto-restores a previous schedule or manual activation (the owner's
 * Final Product Decision); the admin must explicitly Schedule or Activate
 * Now again afterward.
 */
async function unarchiveTheme(themeId) {
  // Batch 2 review remediation, finding 3: previously this only set
  // `archived: false` and relied on activation.mode/manuallyActivatedAt
  // already being 'off'/null from when Archive itself set them. That is
  // true for every theme archived through this service, but a single-
  // field update doesn't itself GUARANTEE the resulting document matches
  // the approved state — it just leaves whatever was already there
  // untouched. Explicitly setting all three fields here, atomically, in
  // the same update, means Unarchive enforces the approved state on its
  // own terms rather than trusting Archive's prior behavior, and is
  // self-correcting if a document's activation fields were ever anything
  // other than 'off'/null for any other reason.
  //
  // schedule.startAt/schedule.endAt are deliberately NOT included below —
  // Section 7.6: "preserve schedule dates", and this never auto-restores
  // eligibility — the admin must explicitly Schedule or Activate Now
  // again afterward.
  const target = await Theme.findByIdAndUpdate(
    themeId,
    {
      archived: false,
      'activation.mode': 'off',
      'activation.manuallyActivatedAt': null,
    },
    { new: true, runValidators: true }
  );
  if (!target) {
    throw ApiError.notFound('Theme not found.');
  }
  return target;
}

module.exports = {
  scheduleTheme,
  activateThemeNow,
  deactivateTheme,
  archiveTheme,
  unarchiveTheme,
  // Exported for unit testing the error-classification/retry logic
  // directly, without needing a live transaction-capable MongoDB.
  isTransientTransactionError,
  isManualActivationDuplicateKeyError,
  isUnknownTransactionCommitResult,
  commitWithRetry,
  endSessionSafely,
};
