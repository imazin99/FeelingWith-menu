// Phase 01 architecture report, Sections 8.6/8.7 — the error-classification
// helpers themeAdminService.js uses to decide whether a caught error is
// (a) an expected, retryable manual-activation duplicate-key race, (b) an
// expected, retryable TransientTransactionError, or (c) neither (an
// unexpected error that must never be silently retried or swallowed).
//
// These two helpers are pure, synchronous, dependency-free functions on
// plain error-shaped objects — directly unit-testable without a live,
// transaction-capable MongoDB (which this sandbox cannot provision at
// all; see the Batch 2 completion report for the integration-suite
// status). The actual transaction/retry control flow built around these
// helpers is exercised by the (currently non-executable here) integration
// suite in tests/integration/adminTheme.test.js.
const {
  isTransientTransactionError,
  isManualActivationDuplicateKeyError,
  isUnknownTransactionCommitResult,
  commitWithRetry,
  endSessionSafely,
} = require('../../src/services/themeAdminService');

describe('isTransientTransactionError', () => {
  test('true for an error carrying the TransientTransactionError label', () => {
    const err = { hasErrorLabel: (label) => label === 'TransientTransactionError' };
    expect(isTransientTransactionError(err)).toBe(true);
  });

  test('false for an error carrying only an unrelated label', () => {
    const err = { hasErrorLabel: (label) => label === 'SomeOtherLabel' };
    expect(isTransientTransactionError(err)).toBe(false);
  });

  test('false for a plain duplicate-key error (no hasErrorLabel at all) — the two are never treated as equivalent', () => {
    const err = { code: 11000, keyValue: { 'activation.mode': 'manual' } };
    expect(isTransientTransactionError(err)).toBe(false);
  });

  test('false for null/undefined', () => {
    expect(isTransientTransactionError(null)).toBe(false);
    expect(isTransientTransactionError(undefined)).toBe(false);
  });

  test('false for an error whose hasErrorLabel is not a function', () => {
    expect(isTransientTransactionError({ hasErrorLabel: true })).toBe(false);
  });
});

describe('isManualActivationDuplicateKeyError', () => {
  test('true for an E11000 whose keyValue names activation.mode: "manual"', () => {
    const err = { code: 11000, keyValue: { 'activation.mode': 'manual' } };
    expect(isManualActivationDuplicateKeyError(err)).toBe(true);
  });

  test('false for an E11000 on a different key (e.g. the slug unique index) — never assumed equivalent', () => {
    const err = { code: 11000, keyValue: { slug: 'christmas-2027' } };
    expect(isManualActivationDuplicateKeyError(err)).toBe(false);
  });

  test('false for an E11000 whose keyValue names activation.mode with a different value', () => {
    const err = { code: 11000, keyValue: { 'activation.mode': 'scheduled' } };
    expect(isManualActivationDuplicateKeyError(err)).toBe(false);
  });

  test('false for a non-duplicate-key error entirely (e.g. a TransientTransactionError) — the two are never conflated', () => {
    const err = { hasErrorLabel: () => true };
    expect(isManualActivationDuplicateKeyError(err)).toBe(false);
  });

  test('falls back to matching the index name in the error message when keyValue is not populated by the driver', () => {
    const err = { code: 11000, message: 'E11000 duplicate key error collection: ... index: uniq_single_manual_theme dup key: { : "manual" }' };
    expect(isManualActivationDuplicateKeyError(err)).toBe(true);
  });

  test('false when keyValue is absent and the message does not mention the index name', () => {
    const err = { code: 11000, message: 'E11000 duplicate key error collection: ... index: slug_1 dup key: { : "christmas-2027" }' };
    expect(isManualActivationDuplicateKeyError(err)).toBe(false);
  });

  test('false for null/undefined', () => {
    expect(isManualActivationDuplicateKeyError(null)).toBe(false);
    expect(isManualActivationDuplicateKeyError(undefined)).toBe(false);
  });
});

describe('isUnknownTransactionCommitResult', () => {
  test('true for an error carrying the UnknownTransactionCommitResult label', () => {
    const err = { hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult' };
    expect(isUnknownTransactionCommitResult(err)).toBe(true);
  });

  test('false for a TransientTransactionError — the two commit-retry policies are never conflated', () => {
    const err = { hasErrorLabel: (label) => label === 'TransientTransactionError' };
    expect(isUnknownTransactionCommitResult(err)).toBe(false);
  });

  test('false for null/undefined or an error with no hasErrorLabel', () => {
    expect(isUnknownTransactionCommitResult(null)).toBe(false);
    expect(isUnknownTransactionCommitResult(undefined)).toBe(false);
    expect(isUnknownTransactionCommitResult({})).toBe(false);
  });
});

// Batch 2 review remediation, finding 5 — these exercise the retry/
// cleanup CONTROL FLOW itself against a fake, minimal "session" object
// (only the methods commitWithRetry/endSessionSafely actually call), so
// the logic is verified without needing a live transaction-capable
// MongoDB — the "focused tests where practical" the finding asked for.
describe('commitWithRetry — retries ONLY commitTransaction(), and only for UnknownTransactionCommitResult', () => {
  function fakeSession(commitImpl) {
    return { commitTransaction: jest.fn(commitImpl) };
  }

  test('succeeds on the first attempt with no retry when commit succeeds outright', async () => {
    const session = fakeSession(() => Promise.resolve());
    await expect(commitWithRetry(session)).resolves.toBeUndefined();
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
  });

  test('retries the commit call itself (not the whole transaction) when it fails with UnknownTransactionCommitResult, then succeeds', async () => {
    const unknownResultErr = { hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult' };
    let calls = 0;
    const session = fakeSession(() => {
      calls += 1;
      if (calls < 3) return Promise.reject(unknownResultErr);
      return Promise.resolve();
    });

    await expect(commitWithRetry(session)).resolves.toBeUndefined();
    expect(session.commitTransaction).toHaveBeenCalledTimes(3);
  });

  test('gives up after exhausting its bounded retry limit for a persistent UnknownTransactionCommitResult', async () => {
    const unknownResultErr = { hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult' };
    const session = fakeSession(() => Promise.reject(unknownResultErr));

    await expect(commitWithRetry(session)).rejects.toBe(unknownResultErr);
    // Bounded — not retried indefinitely.
    expect(session.commitTransaction.mock.calls.length).toBeLessThanOrEqual(3);
  });

  test('does NOT retry a TransientTransactionError from the commit itself — that belongs to the whole-transaction retry policy, not this one', async () => {
    const transientErr = { hasErrorLabel: (label) => label === 'TransientTransactionError' };
    const session = fakeSession(() => Promise.reject(transientErr));

    await expect(commitWithRetry(session)).rejects.toBe(transientErr);
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
  });

  test('does not retry an unrelated, unrecognized commit error at all', async () => {
    const plainErr = new Error('some unrelated database error');
    const session = fakeSession(() => Promise.reject(plainErr));

    await expect(commitWithRetry(session)).rejects.toBe(plainErr);
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
  });
});

describe('endSessionSafely — never masks the caller\'s original error/result', () => {
  test('awaits a successful endSession()', async () => {
    const session = { endSession: jest.fn().mockResolvedValue(undefined) };
    await endSessionSafely(session);
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  test('swallows an endSession() failure rather than throwing it', async () => {
    const session = { endSession: jest.fn().mockRejectedValue(new Error('endSession exploded')) };
    await expect(endSessionSafely(session)).resolves.toBeUndefined();
  });

  test('logs (does not silently drop) an endSession() failure', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const session = { endSession: jest.fn().mockRejectedValue(new Error('endSession exploded')) };
    await endSessionSafely(session);
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
