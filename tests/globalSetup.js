const { MongoMemoryReplSet } = require('mongodb-memory-server');
const singleton = require('./mongoMemoryServerSingleton');

// Batch 2 (Theme Admin APIs) switched this from a standalone
// MongoMemoryServer to a single-member MongoMemoryReplSet. The reason is
// Mongo's own, not a project choice: `mongoose.startSession()` +
// multi-document transactions (required for the Schedule and Activate Now
// operations — Phase 01 Sections 7.2/8.2/8.3) only work against a replica
// set (or mongos); a standalone mongod rejects them outright with
// "Transaction numbers are only allowed on a replica set member or
// mongos." A single-member replica set is otherwise a drop-in
// replacement for plain CRUD — every existing (non-transactional)
// integration test continues to run against it completely unchanged, via
// the exact same `getUri()`/`stop()` interface the old MongoMemoryServer
// exposed (confirmed directly against this project's installed
// mongodb-memory-server version before making this change), so nothing
// else in tests/helpers/testApp.js or any existing *.test.js needed to
// change.
const singleMemberReplSetOptions = { replSet: { count: 1, storageEngine: 'wiredTiger' } };

// Integration-suite diagnosability fix. Previously this called
// `MongoMemoryServer.create()` with no try/catch and no explicit timeout.
// Two failure modes were both effectively invisible:
//
//   1. If `create()` rejects (binary download blocked, 403, DNS failure —
//      the sandbox's own known limitation, documented in README.md), the
//      *original* error (status code, URL, message) was not logged
//      anywhere before propagating, so whatever Jest prints for a failed
//      globalSetup is the only information available — often terse.
//   2. If the spawned `mongod` process hangs instead of cleanly rejecting
//      (observed on Windows — e.g. antivirus quarantining/scanning-locking
//      the extracted mongod.exe, a missing Visual C++ Redistributable
//      causing the process to spawn but never reach "waiting for
//      connections", or a local firewall silently dropping the loopback
//      bind), `create()` never resolves OR rejects at all. globalSetup has
//      no default timeout of its own, so Jest proceeds to run every test
//      file regardless, each of which then hangs in connectTestDb() until
//      ITS OWN timeout fires — the exact "30s timeout in beforeAll, then a
//      10s buffering timeout on the first query" pattern this is fixing.
//
// Fix: a hard, short-ish startup deadline via Promise.race (so a hang
// fails fast and deterministically, instead of masquerading as N separate
// per-suite timeouts with no shared cause), and the original error is
// always printed to stderr in full before this function rethrows —
// nothing is ever silently swallowed.
//
// Raised from 45s to 60s when this switched to MongoMemoryReplSet: a
// single-member replica set does genuinely take a little longer to
// become ready than a standalone mongod (it still has to initiate the
// replica set and wait for it to elect itself primary after the process
// starts), so the old 45s margin was tighter than it needs to be for a
// mechanism this is not trying to fail fast on in the first place — the
// normal case. This is purely an adjusted safety margin, not a sign that
// startup is now expected to be slow.
const STARTUP_TIMEOUT_MS = 60_000;

module.exports = async function globalSetup() {
  let mongod;
  // Batch 2 review remediation, finding 4: `setTimeout`'s handle MUST be
  // captured and cleared once the race settles, on BOTH the success and
  // the failure path. Previously, when MongoMemoryReplSet.create() won the
  // race (the normal case), the losing timer was simply left running —
  // Node doesn't cancel the other Promise.race() branch for you — holding
  // the process open for up to STARTUP_TIMEOUT_MS after a perfectly
  // successful startup (globalSetup's own process stays alive only for as
  // long as it takes to export, but any REUSE of this same pattern, or a
  // runner that inspects open handles between globalSetup and the test
  // run, would otherwise see a stray 60s timer that serves no purpose
  // once startup has already succeeded).
  let timeoutHandle;
  try {
    mongod = await Promise.race([
      MongoMemoryReplSet.create(singleMemberReplSetOptions),
      new Promise((_, reject) => {
        timeoutHandle = setTimeout(
          () =>
            reject(
              new Error(
                `MongoMemoryReplSet did not start within ${STARTUP_TIMEOUT_MS / 1000}s. ` +
                  'The mongod process likely spawned but never became ready (common on ' +
                  'Windows: antivirus quarantining/locking the extracted mongod.exe, or a ' +
                  'missing Visual C++ Redistributable). It did not reject with its own ' +
                  'error, so there is nothing further to report from mongodb-memory-server ' +
                  'itself — see README.md, "Troubleshooting the integration suite on ' +
                  'Windows" for how to get a verbose log of the actual spawn failure.'
              )
            ),
          STARTUP_TIMEOUT_MS
        );
      }),
    ]);
  } catch (err) {
    // Always print the REAL error — download failures (DownloadError,
    // HTTP status, URL), spawn failures, or the timeout above — before it
    // propagates and fails the whole integration run. This is printed
    // with console.error (not thrown-and-hope) specifically so it is
    // visible even if the test runner's own globalSetup-failure reporting
    // truncates or reformats the thrown error.
    // eslint-disable-next-line no-console
    console.error('\n[globalSetup] MongoMemoryReplSet failed to start. Original error:\n');
    // eslint-disable-next-line no-console
    console.error(err && err.stack ? err.stack : err);
    // eslint-disable-next-line no-console
    console.error(
      '\n[globalSetup] The integration suite cannot run without a working MongoDB instance. ' +
        'See README.md, "Troubleshooting the integration suite on Windows", for diagnosis ' +
        'steps and a reliable workaround (MONGOMS_SYSTEM_BINARY pointing at a manually ' +
        'installed mongod).\n'
    );
    throw err;
  } finally {
    // Cleared unconditionally, exactly once, regardless of which branch of
    // the race settled first: if create() won, this cancels the timer that
    // would otherwise still fire later for no reason; if the timeout
    // itself is what rejected, clearTimeout on an already-fired timer is
    // simply a no-op. Never skipped on the error path either — the
    // `throw err` above still runs this `finally` before propagating.
    clearTimeout(timeoutHandle);
  }

  singleton.set(mongod);
  process.env.MONGODB_URI_TEST = mongod.getUri();
};
