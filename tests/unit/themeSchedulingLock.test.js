// Phase 01 architecture report, Section 8.6 — "Lock document
// initialization". `ensureThemeSchedulingLock()` itself always needs a
// real database to meaningfully exercise end-to-end (genuine concurrent-
// initialization safety can only be proven against a live MongoDB — see
// Section 8.9's required integration tests, which are blocked in this
// specific sandbox by the pre-existing, unrelated mongodb-memory-server
// download restriction). This unit test instead verifies, with the
// model's own `findOneAndUpdate`/`findById` stubbed (no live database
// involved), the exact shape of the operation the function issues, and
// every one of its distinct outcomes (review finding #9): an expected
// concurrent-creation E11000 is only treated as success once the
// document's existence is independently verified; an unexpected
// duplicate-key error (a different key than this lock's own _id) is
// never swallowed; a duplicate-key error whose document still can't be
// found afterward is a hard failure, not a silent success; and any other
// error always propagates.
const ThemeSchedulingLock = require('../../src/models/ThemeSchedulingLock');
const { ensureThemeSchedulingLock, LOCK_ID } = ThemeSchedulingLock;

function duplicateKeyError(keyValue) {
  return Object.assign(new Error('E11000 duplicate key error'), { code: 11000, keyValue });
}

describe('ensureThemeSchedulingLock', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('issues an idempotent $setOnInsert + upsert against the fixed singleton _id', async () => {
    const spy = jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockResolvedValue({ _id: LOCK_ID, version: 0 });

    await ensureThemeSchedulingLock();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      { _id: LOCK_ID },
      { $setOnInsert: { version: 0 } },
      { upsert: true, new: true }
    );
  });

  test('the expected concurrent-creation race (duplicate key on this lock\'s own _id) is recoverable once existence is verified', async () => {
    jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockRejectedValue(duplicateKeyError({ _id: LOCK_ID }));
    const findByIdSpy = jest.spyOn(ThemeSchedulingLock, 'findById').mockResolvedValue({ _id: LOCK_ID, version: 0 });

    await expect(ensureThemeSchedulingLock()).resolves.toBeUndefined();
    expect(findByIdSpy).toHaveBeenCalledWith(LOCK_ID);
  });

  test('a duplicate-key error with no keyValue at all is still treated as the expected race (driver did not supply one)', async () => {
    jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockRejectedValue(duplicateKeyError(undefined));
    jest.spyOn(ThemeSchedulingLock, 'findById').mockResolvedValue({ _id: LOCK_ID, version: 0 });

    await expect(ensureThemeSchedulingLock()).resolves.toBeUndefined();
  });

  test('an UNEXPECTED duplicate-key error (a different key than this lock\'s own _id) is never swallowed', async () => {
    jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockRejectedValue(duplicateKeyError({ _id: 'something-else-entirely' }));
    const findByIdSpy = jest.spyOn(ThemeSchedulingLock, 'findById');

    await expect(ensureThemeSchedulingLock()).rejects.toThrow('E11000 duplicate key error');
    expect(findByIdSpy).not.toHaveBeenCalled();
  });

  test('a duplicate-key error on the expected key, but the document is still not found afterward, is a hard failure (not a silent success)', async () => {
    jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockRejectedValue(duplicateKeyError({ _id: LOCK_ID }));
    jest.spyOn(ThemeSchedulingLock, 'findById').mockResolvedValue(null);

    await expect(ensureThemeSchedulingLock()).rejects.toThrow(/unexpected inconsistent state/);
  });

  test('a non-duplicate-key database error propagates and is never swallowed', async () => {
    jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockRejectedValue(new Error('connection refused'));

    await expect(ensureThemeSchedulingLock()).rejects.toThrow('connection refused');
  });

  test('is safe to call many times concurrently when the underlying upsert always succeeds (normal, no-contention case)', async () => {
    jest.spyOn(ThemeSchedulingLock, 'findOneAndUpdate').mockResolvedValue({ _id: LOCK_ID, version: 0 });

    await expect(Promise.all(Array.from({ length: 10 }, () => ensureThemeSchedulingLock()))).resolves.toBeDefined();
  });
});
