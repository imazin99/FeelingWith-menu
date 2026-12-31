const mongoose = require('mongoose');

// Phase 01 architecture report, Section 8.6 — "Lock document
// initialization". A single, always-present singleton document used
// purely as a serialization point for concurrent schedule-create/edit
// writes (Section 8.2). It holds no business data; `version` only exists
// so there is a field to `$inc`, forcing a genuine write-write conflict
// between two concurrent transactions that both touch this one document.
//
// Archive and Unarchive deliberately do NOT use this lock — Section 8.8
// of the report proves why that is safe (they can only remove a theme
// from, or leave it out of, the scheduled-eligible set, never add a
// conflicting window to it).
const LOCK_ID = 'themeSchedulingLock';

const themeSchedulingLockSchema = new mongoose.Schema(
  {
    _id: { type: String, default: LOCK_ID },
    version: { type: Number, required: true, default: 0 },
  },
  { _id: false, timestamps: true }
);

const ThemeSchedulingLock = mongoose.model('ThemeSchedulingLock', themeSchedulingLockSchema);

// Idempotent "create if missing, otherwise leave untouched" — MongoDB's
// standard $setOnInsert + upsert pattern. Safe to call on every single
// boot, unconditionally: a boot that finds the document already present
// does nothing. Also safe under CONCURRENT callers for this one fixed
// _id (Section 8.6): MongoDB guarantees only one of several simultaneous
// upserts for the same key actually performs the insert. The others can,
// depending on timing, receive an E11000 duplicate-key error on their own
// insert attempt.
//
// Review finding #9: that E11000 must NOT be treated as success
// unconditionally — only the one specific, expected case (another
// concurrent caller inserted THIS exact singleton document first) is
// recoverable, and even then, this function verifies the document
// actually exists afterward before calling initialization successful,
// rather than assuming it based on the error alone.
async function ensureThemeSchedulingLock() {
  try {
    await ThemeSchedulingLock.findOneAndUpdate(
      { _id: LOCK_ID },
      { $setOnInsert: { version: 0 } },
      { upsert: true, new: true }
    );
    return;
  } catch (err) {
    const isDuplicateKeyError = Boolean(err) && err.code === 11000;
    // A duplicate-key error from THIS operation can only plausibly come
    // from the single unique key it writes to (_id). `keyValue`, when the
    // driver supplies it, is checked as an extra confirmation that the
    // conflict really is about this lock document's own _id and not some
    // other, unexpected constraint — if the driver ever reports a
    // different key, this is not the expected race and is not swallowed.
    const isExpectedRace = isDuplicateKeyError && (!err.keyValue || err.keyValue._id === LOCK_ID);

    if (!isExpectedRace) {
      throw err;
    }

    const existing = await ThemeSchedulingLock.findById(LOCK_ID);
    if (!existing) {
      throw new Error(
        `ThemeSchedulingLock initialization received a duplicate-key error for "${LOCK_ID}", but the document could not be found afterward — this is an unexpected inconsistent state, not the normal concurrent-creation race, and initialization cannot be considered successful.`
      );
    }
    // The document exists, which is all this function promises —
    // whichever concurrent caller actually created it, initialization is
    // now verified successful.
  }
}

module.exports = ThemeSchedulingLock;
module.exports.LOCK_ID = LOCK_ID;
module.exports.ensureThemeSchedulingLock = ensureThemeSchedulingLock;
