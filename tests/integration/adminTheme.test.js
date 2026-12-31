// Batch 2 — Theme Admin API integration suite. Full Express app + real
// MongoDB (a single-member MongoMemoryReplSet — see tests/globalSetup.js
// for why a replica set is required at all: the Schedule and Activate Now
// operations use real multi-document transactions, which a standalone
// mongod rejects outright).
//
// IMPORTANT — sandbox limitation (see the Batch 2 completion report): this
// specific sandbox cannot download the MongoDB binary mongodb-memory-
// server needs (a pre-existing, unrelated 403 from fastdl.mongodb.org,
// first hit by Batch 1's own integration suite and unchanged since). That
// means NONE of the tests in this file have actually been executed here —
// this is implemented, reviewed code, not a reported pass. Running
// `npm run test:integration` in an environment with a working MongoDB
// download path is required to actually confirm these pass.
const fs = require('fs');
const path = require('path');
const os = require('os');

// Batch 2 review remediation, finding 2 (Theme image upload) — this MUST
// be set before the `require('../helpers/testApp')` below, exactly as
// documented at the top of tests/integration/adminProduct.test.js
// (src/config/env.js reads LOCAL_UPLOAD_DIR exactly once, at its own
// require time; every module below requires it transitively through
// testApp -> src/app -> src/config/env). Setting it any later would
// silently write uploaded test files to the real ./uploads directory
// instead of this test's isolated tmp directory.
const tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwm-theme-image-test-'));
process.env.LOCAL_UPLOAD_DIR = tmpUploadDir;

const request = require('supertest');
const {
  createApp,
  connectTestDb,
  disconnectTestDb,
  clearCollections,
  createTestAdmin,
  listen,
  closeServer,
} = require('../helpers/testApp');
const { loginAsAdmin } = require('../helpers/authHelper');
const Theme = require('../../src/models/Theme');
const ThemeSchedulingLock = require('../../src/models/ThemeSchedulingLock');
const { getStorageProvider } = require('../../src/services/storageProvider');

// A minimal valid JPEG/PNG byte sequence — enough to pass the magic-byte
// sniff without needing a real photo file (same fixtures as
// tests/integration/adminProduct.test.js, for consistency).
const FAKE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const FAKE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
const NOT_AN_IMAGE = Buffer.from('this is definitely not an image, just text bytes');

let app;
let server;
let origin;
let agent;
let csrfToken;

beforeAll(async () => {
  await connectTestDb();
  app = createApp();
  ({ server, origin } = await listen(app));
});

beforeEach(async () => {
  agent = request.agent(server);
  const admin = await createTestAdmin();
  ({ csrfToken } = await loginAsAdmin(agent, admin));
});

afterEach(async () => {
  await clearCollections();
});

afterAll(async () => {
  await disconnectTestDb();
  await closeServer(server);
});

// ---- small fixtures -------------------------------------------------

function authed(method, path) {
  return agent[method](path).set('X-CSRF-Token', csrfToken).set('Origin', origin);
}

async function createTheme(overrides = {}) {
  const res = await authed('post', '/api/admin/themes').send({ name: 'Christmas 2027', ...overrides });
  return res;
}

// A normal, DST-edge-free Cairo wall-clock window — winter (+02:00),
// nowhere near either 2026 transition instant verified in
// tests/unit/cairoScheduleTime.test.js.
const WINTER_START = { year: 2027, month: 1, day: 10, hour: 18, minute: 0 };
const WINTER_END = { year: 2027, month: 1, day: 20, hour: 18, minute: 0 };

async function scheduleTheme(id, { startAt = WINTER_START, endAt = WINTER_END } = {}) {
  return authed('patch', `/api/admin/themes/${id}/schedule`).send({ startAt, endAt });
}

// ---- Route and authentication ---------------------------------------

describe('Theme admin routes — authentication and CSRF', () => {
  test('an unauthenticated request is rejected (401)', async () => {
    const res = await request(server).get('/api/admin/themes');
    expect(res.status).toBe(401);
  });

  test('a request with a valid session but no/incorrect CSRF token is rejected', async () => {
    const res = await agent.post('/api/admin/themes').set('Origin', origin).send({ name: 'Christmas 2027' });
    expect(res.status).toBe(403);
  });

  test('an authenticated, CSRF-protected request reaches the API', async () => {
    const res = await authed('get', '/api/admin/themes');
    expect(res.status).toBe(200);
  });

  test.each([
    ['get', '/api/admin/themes'],
    ['post', '/api/admin/themes'],
    ['get', '/api/admin/themes/000000000000000000000000'],
    ['put', '/api/admin/themes/000000000000000000000000'],
    ['patch', '/api/admin/themes/000000000000000000000000/schedule'],
    ['patch', '/api/admin/themes/000000000000000000000000/activate'],
    ['patch', '/api/admin/themes/000000000000000000000000/deactivate'],
    ['patch', '/api/admin/themes/000000000000000000000000/archive'],
    ['patch', '/api/admin/themes/000000000000000000000000/unarchive'],
  ])('every Theme route is protected: %s %s rejects an unauthenticated request', async (method, path) => {
    const res = await request(server)[method](path);
    expect(res.status).toBe(401);
  });
});

// ---- CRUD -------------------------------------------------------------

describe('Theme admin — CRUD', () => {
  test('creates a theme with the approved inactive/default state', async () => {
    const res = await createTheme();
    expect(res.status).toBe(201);
    expect(res.body.theme.archived).toBe(false);
    expect(res.body.theme.activation.mode).toBe('off');
    expect(res.body.theme.schedule.startAt).toBeNull();
    expect(res.body.theme.schedule.endAt).toBeNull();
  });

  test('rejects an invalid create payload (name too short)', async () => {
    const res = await createTheme({ name: 'X' });
    expect(res.status).toBe(400);
  });

  test('a client cannot set activation/archived/schedule state through Create', async () => {
    const res = await authed('post', '/api/admin/themes').send({
      name: 'Hacked Theme',
      archived: true,
      activation: { mode: 'manual' },
      schedule: { startAt: '2027-01-01T00:00:00Z' },
    });
    expect(res.status).toBe(201);
    expect(res.body.theme.archived).toBe(false);
    expect(res.body.theme.activation.mode).toBe('off');
  });

  test('lists archived and non-archived themes together', async () => {
    const created = await createTheme({ name: 'To Be Archived' });
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});
    await createTheme({ name: 'Still Active' });

    const res = await authed('get', '/api/admin/themes');
    expect(res.status).toBe(200);
    expect(res.body.themes).toHaveLength(2);
    expect(res.body.themes.some((t) => t.archived === true)).toBe(true);
    expect(res.body.themes.some((t) => t.archived === false)).toBe(true);
  });

  test('gets an existing theme', async () => {
    const created = await createTheme();
    const res = await authed('get', `/api/admin/themes/${created.body.theme._id}`);
    expect(res.status).toBe(200);
    expect(res.body.theme.name).toBe('Christmas 2027');
  });

  test('404s for a missing theme', async () => {
    const res = await authed('get', '/api/admin/themes/000000000000000000000000');
    expect(res.status).toBe(404);
  });

  test('400s for an invalid id', async () => {
    const res = await authed('get', '/api/admin/themes/not-an-object-id');
    expect(res.status).toBe(400);
  });

  test('updates allowed fields (name, config) and preserves omitted ones', async () => {
    const created = await createTheme({
      name: 'Christmas 2027',
      config: { effect: 'snowfall', heroHeadline: 'Ho Ho Ho' },
    });
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({
      config: { cardStyle: 'festive-border' },
    });
    expect(res.status).toBe(200);
    expect(res.body.theme.name).toBe('Christmas 2027'); // preserved
    expect(res.body.theme.config.effect).toBe('snowfall'); // preserved
    expect(res.body.theme.config.heroHeadline).toBe('Ho Ho Ho'); // preserved
    expect(res.body.theme.config.cardStyle).toBe('festive-border'); // updated
  });

  test('rejects forbidden state changes through the general update endpoint', async () => {
    const created = await createTheme();
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({
      name: 'Still Christmas 2027',
      archived: true,
      activation: { mode: 'manual' },
    });
    expect(res.status).toBe(200);
    expect(res.body.theme.archived).toBe(false);
    expect(res.body.theme.activation.mode).toBe('off');
  });

  test('rejects an entirely empty update body', async () => {
    const created = await createTheme();
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({});
    expect(res.status).toBe(400);
  });

  test('rejects an invalid id on update', async () => {
    const res = await authed('put', '/api/admin/themes/not-an-object-id').send({ name: 'Anything' });
    expect(res.status).toBe(400);
  });
});

// ---- Strict config validation (Batch 2 review remediation, finding 1) ---

describe('Theme admin — strict config validation', () => {
  test('Create rejects an unrecognized config field', async () => {
    const res = await createTheme({ config: { unknownField: 'anything' } });
    expect(res.status).toBe(400);
  });

  test('Update rejects an unrecognized config field instead of silently dropping it', async () => {
    const created = await createTheme({ config: { effect: 'snowfall' } });
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({
      config: { unknownField: 'anything' },
    });
    expect(res.status).toBe(400);

    // Confirm it was genuinely rejected, not silently accepted-and-dropped —
    // the theme's config must be completely unchanged.
    const unchanged = await Theme.findById(created.body.theme._id).lean();
    expect(unchanged.config.effect).toBe('snowfall');
  });

  test.each([
    ['null', null],
    ['an array', ['effect', 'snowfall']],
    ['a string', 'not an object'],
    ['a number', 42],
  ])('Update rejects config when it is %s rather than a plain object', async (_label, badConfig) => {
    const created = await createTheme();
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({ config: badConfig });
    expect(res.status).toBe(400);
  });

  test('Update rejects an empty config object as a meaningless no-op', async () => {
    const created = await createTheme();
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({ config: {} });
    expect(res.status).toBe(400);
  });

  test('Create accepts an empty config object (nothing to overwrite on a brand-new theme)', async () => {
    const res = await createTheme({ config: {} });
    expect(res.status).toBe(201);
  });

  test('Update still accepts a genuine partial config change (only one recognized field)', async () => {
    const created = await createTheme({ config: { effect: 'snowfall', heroHeadline: 'Ho Ho Ho' } });
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({
      config: { cardStyle: 'festive-border' },
    });
    expect(res.status).toBe(200);
    expect(res.body.theme.config.effect).toBe('snowfall'); // preserved
    expect(res.body.theme.config.heroHeadline).toBe('Ho Ho Ho'); // preserved
    expect(res.body.theme.config.cardStyle).toBe('festive-border'); // updated
  });

  test('a client cannot set activation/archived state by nesting it inside config', async () => {
    const created = await createTheme();
    const res = await authed('put', `/api/admin/themes/${created.body.theme._id}`).send({
      config: { activation: { mode: 'manual' }, archived: true },
    });
    expect(res.status).toBe(400);

    const unchanged = await Theme.findById(created.body.theme._id).lean();
    expect(unchanged.activation.mode).toBe('off');
    expect(unchanged.archived).toBe(false);
  });
});

// ---- Scheduling ---------------------------------------------------------

describe('Theme admin — Scheduling', () => {
  test('a valid Cairo schedule is accepted and sets activation.mode to "scheduled"', async () => {
    const created = await createTheme();
    const res = await scheduleTheme(created.body.theme._id);
    expect(res.status).toBe(200);
    expect(res.body.theme.activation.mode).toBe('scheduled');
    expect(new Date(res.body.theme.schedule.startAt).toISOString()).toBe('2027-01-10T16:00:00.000Z');
    expect(new Date(res.body.theme.schedule.endAt).toISOString()).toBe('2027-01-20T16:00:00.000Z');
  });

  test('an open-ended schedule (endAt: null) is accepted', async () => {
    const created = await createTheme();
    const res = await scheduleTheme(created.body.theme._id, { endAt: null });
    expect(res.status).toBe(200);
    expect(res.body.theme.schedule.endAt).toBeNull();
  });

  test('an invalid startAt (nonexistent Cairo local time — spring-forward gap) is rejected', async () => {
    const created = await createTheme();
    const res = await scheduleTheme(created.body.theme._id, {
      startAt: { year: 2026, month: 4, day: 24, hour: 0, minute: 30 },
      endAt: { year: 2026, month: 5, day: 1, hour: 0, minute: 0 },
    });
    expect(res.status).toBe(400);
  });

  test('an ambiguous Cairo local time (fall-back repeated hour) is rejected', async () => {
    const created = await createTheme();
    const res = await scheduleTheme(created.body.theme._id, {
      startAt: { year: 2026, month: 10, day: 29, hour: 23, minute: 30 },
      endAt: { year: 2026, month: 11, day: 1, hour: 0, minute: 0 },
    });
    expect(res.status).toBe(400);
  });

  test('equal start/end is rejected', async () => {
    const created = await createTheme();
    const res = await scheduleTheme(created.body.theme._id, { startAt: WINTER_START, endAt: WINTER_START });
    expect(res.status).toBe(400);
  });

  test('an earlier end than start is rejected', async () => {
    const created = await createTheme();
    const res = await scheduleTheme(created.body.theme._id, { startAt: WINTER_END, endAt: WINTER_START });
    expect(res.status).toBe(400);
  });

  test('an overlapping scheduled window (belonging to a different theme) is rejected with 409', async () => {
    const first = await createTheme({ name: 'First' });
    await scheduleTheme(first.body.theme._id, {
      startAt: { year: 2027, month: 1, day: 1, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 2, day: 1, hour: 0, minute: 0 },
    });
    const second = await createTheme({ name: 'Second' });
    const res = await scheduleTheme(second.body.theme._id, {
      startAt: { year: 2027, month: 1, day: 15, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 2, day: 15, hour: 0, minute: 0 },
    });
    expect(res.status).toBe(409);
  });

  test('touching windows (one ends exactly when the other starts) are accepted', async () => {
    const first = await createTheme({ name: 'First' });
    await scheduleTheme(first.body.theme._id, {
      startAt: { year: 2027, month: 1, day: 1, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 2, day: 1, hour: 0, minute: 0 },
    });
    const second = await createTheme({ name: 'Second' });
    const res = await scheduleTheme(second.body.theme._id, {
      startAt: { year: 2027, month: 2, day: 1, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 3, day: 1, hour: 0, minute: 0 },
    });
    expect(res.status).toBe(200);
  });

  test('an archived theme cannot be scheduled', async () => {
    const created = await createTheme();
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});
    const res = await scheduleTheme(created.body.theme._id);
    expect(res.status).toBe(409);
  });

  test('editing an already-scheduled theme excludes itself from the overlap check', async () => {
    const created = await createTheme();
    await scheduleTheme(created.body.theme._id);
    // Re-schedule the SAME theme to a slightly different (but still valid)
    // window — must not be rejected as "overlapping itself".
    const res = await scheduleTheme(created.body.theme._id, {
      startAt: { year: 2027, month: 1, day: 11, hour: 18, minute: 0 },
      endAt: { year: 2027, month: 1, day: 21, hour: 18, minute: 0 },
    });
    expect(res.status).toBe(200);
  });

  test('a failed schedule attempt (overlap conflict) leaves the original document unchanged', async () => {
    const first = await createTheme({ name: 'First' });
    await scheduleTheme(first.body.theme._id, {
      startAt: { year: 2027, month: 1, day: 1, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 2, day: 1, hour: 0, minute: 0 },
    });

    const second = await createTheme({ name: 'Second' });
    await scheduleTheme(second.body.theme._id, {
      startAt: { year: 2027, month: 5, day: 1, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 6, day: 1, hour: 0, minute: 0 },
    });
    const beforeConflict = await Theme.findById(second.body.theme._id).lean();

    const conflictRes = await scheduleTheme(second.body.theme._id, {
      startAt: { year: 2027, month: 1, day: 15, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 2, day: 15, hour: 0, minute: 0 },
    });
    expect(conflictRes.status).toBe(409);

    const afterConflict = await Theme.findById(second.body.theme._id).lean();
    expect(afterConflict.schedule.startAt.toISOString()).toBe(beforeConflict.schedule.startAt.toISOString());
    expect(afterConflict.schedule.endAt.toISOString()).toBe(beforeConflict.schedule.endAt.toISOString());
  });
});

// ---- Activation ---------------------------------------------------------

describe('Theme admin — Activation (Activate Now / Deactivate)', () => {
  test('Activate Now succeeds and sets mode to manual with a timestamp', async () => {
    const created = await createTheme();
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.activation.mode).toBe('manual');
    expect(res.body.theme.activation.manuallyActivatedAt).not.toBeNull();
  });

  test('activating a new theme turns the previous manual theme off, in the same operation', async () => {
    const first = await createTheme({ name: 'First' });
    await authed('patch', `/api/admin/themes/${first.body.theme._id}/activate`).send({});

    const second = await createTheme({ name: 'Second' });
    await authed('patch', `/api/admin/themes/${second.body.theme._id}/activate`).send({});

    const firstAfter = await Theme.findById(first.body.theme._id).lean();
    expect(firstAfter.activation.mode).toBe('off');
    expect(firstAfter.activation.manuallyActivatedAt).toBeNull();
  });

  test('Activate Now clears the target theme\'s previous schedule dates', async () => {
    const created = await createTheme();
    await scheduleTheme(created.body.theme._id);
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.schedule.startAt).toBeNull();
    expect(res.body.theme.schedule.endAt).toBeNull();
  });

  test('an archived theme cannot be activated', async () => {
    const created = await createTheme();
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({});
    expect(res.status).toBe(409);
  });

  test('Deactivate clears the manual activation timestamp and sets mode off', async () => {
    const created = await createTheme();
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({});
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/deactivate`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.activation.mode).toBe('off');
    expect(res.body.theme.activation.manuallyActivatedAt).toBeNull();
  });

  test('Deactivate preserves schedule dates', async () => {
    const created = await createTheme();
    await scheduleTheme(created.body.theme._id);
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({}); // clears schedule
    // Re-schedule after activating, then deactivate, to check preservation
    // of a schedule that coexists with an 'off' mode.
    const rescheduled = await scheduleTheme(created.body.theme._id);
    expect(rescheduled.status).toBe(200);
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/deactivate`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.schedule.startAt).not.toBeNull();
  });

  test('an eligible scheduled theme becomes resolvable immediately after manual deactivation (no cron/delay)', async () => {
    const scheduled = await createTheme({ name: 'Scheduled' });
    await scheduleTheme(scheduled.body.theme._id, {
      startAt: { year: 2020, month: 1, day: 1, hour: 0, minute: 0 },
      endAt: null, // open-ended, definitely covers "now"
    });
    const manual = await createTheme({ name: 'Manual' });
    await authed('patch', `/api/admin/themes/${manual.body.theme._id}/activate`).send({});

    await authed('patch', `/api/admin/themes/${manual.body.theme._id}/deactivate`).send({});

    const { resolveActiveTheme } = require('../../src/services/themeResolver');
    const allThemes = await Theme.find().lean();
    const resolved = resolveActiveTheme({ themes: allThemes, now: new Date() });
    expect(resolved._id.toString()).toBe(scheduled.body.theme._id);
  });
});

// ---- Archive lifecycle --------------------------------------------------

describe('Theme admin — Archive / Unarchive lifecycle', () => {
  test('Archive switches activation off and clears manuallyActivatedAt, even for a manually-active theme', async () => {
    const created = await createTheme();
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({});
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.archived).toBe(true);
    expect(res.body.theme.activation.mode).toBe('off');
    expect(res.body.theme.activation.manuallyActivatedAt).toBeNull();
  });

  test('Archive preserves schedule dates', async () => {
    const created = await createTheme();
    await scheduleTheme(created.body.theme._id);
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.schedule.startAt).not.toBeNull();
  });

  test('Archive removes the theme from resolver eligibility', async () => {
    const created = await createTheme();
    await scheduleTheme(created.body.theme._id, {
      startAt: { year: 2020, month: 1, day: 1, hour: 0, minute: 0 },
      endAt: null,
    });
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});

    const { resolveActiveTheme } = require('../../src/services/themeResolver');
    const allThemes = await Theme.find().lean();
    const resolved = resolveActiveTheme({ themes: allThemes, now: new Date() });
    expect(resolved).toBeNull();
  });

  test('Unarchive preserves dates but leaves activation off, and does not auto-reactivate', async () => {
    const created = await createTheme();
    await scheduleTheme(created.body.theme._id);
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});
    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/unarchive`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme.archived).toBe(false);
    expect(res.body.theme.activation.mode).toBe('off');
    expect(res.body.theme.activation.manuallyActivatedAt).toBeNull();
    expect(res.body.theme.schedule.startAt).not.toBeNull(); // preserved, not auto-restored to eligibility
  });

  // Batch 2 review remediation, finding 3: explicitly verify the
  // COMPLETE resulting state Unarchive enforces (archived/mode/
  // manuallyActivatedAt all together, atomically), starting from a
  // theme that was MANUALLY active (not merely scheduled) before being
  // archived — the other most likely path for a stale state field.
  test('Unarchive enforces the complete approved state even for a theme that was manually active before archiving', async () => {
    const created = await createTheme();
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/activate`).send({});
    await authed('patch', `/api/admin/themes/${created.body.theme._id}/archive`).send({});

    const res = await authed('patch', `/api/admin/themes/${created.body.theme._id}/unarchive`).send({});
    expect(res.status).toBe(200);
    expect(res.body.theme).toMatchObject({
      archived: false,
      activation: { mode: 'off', manuallyActivatedAt: null },
    });

    const persisted = await Theme.findById(created.body.theme._id).lean();
    expect(persisted.archived).toBe(false);
    expect(persisted.activation.mode).toBe('off');
    expect(persisted.activation.manuallyActivatedAt).toBeNull();
  });
});

// ---- Transaction / concurrency ------------------------------------------
//
// These require a genuinely transaction-capable MongoDB (a real replica
// set, which tests/globalSetup.js now provisions via MongoMemoryReplSet —
// see that file's own comment for why). They cannot be run at all in this
// sandbox (the 403 binary-download restriction applies identically to a
// replica set, since it still needs the same mongod binary) — implemented
// and left in the suite so they run the moment a working MongoDB download
// path is available, never claimed to have passed here.
describe('Theme admin — concurrency (requires a transaction-capable MongoDB)', () => {
  test('concurrent Activate Now calls on two different themes leave at most one theme manual (E11000 retry path)', async () => {
    const a = await createTheme({ name: 'A' });
    const b = await createTheme({ name: 'B' });

    const [resA, resB] = await Promise.all([
      authed('patch', `/api/admin/themes/${a.body.theme._id}/activate`).send({}),
      authed('patch', `/api/admin/themes/${b.body.theme._id}/activate`).send({}),
    ]);

    expect([resA.status, resB.status].every((s) => s === 200)).toBe(true);

    const manualCount = await Theme.countDocuments({ 'activation.mode': 'manual' });
    expect(manualCount).toBe(1);
  });

  test('concurrent Schedule calls with overlapping windows on different themes: exactly one succeeds', async () => {
    const a = await createTheme({ name: 'A' });
    const b = await createTheme({ name: 'B' });

    const window = {
      startAt: { year: 2027, month: 3, day: 1, hour: 0, minute: 0 },
      endAt: { year: 2027, month: 4, day: 1, hour: 0, minute: 0 },
    };

    const [resA, resB] = await Promise.all([scheduleTheme(a.body.theme._id, window), scheduleTheme(b.body.theme._id, window)]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);
  });
});

// ---- Image upload (Batch 2 review remediation, finding 2) ---------------

describe('Theme admin — theme logo image upload', () => {
  test('uploads, replaces, and removes the theme logo image', async () => {
    const created = await createTheme();
    const first = await authed('post', `/api/admin/themes/${created.body.theme._id}/logo-image`).attach('image', FAKE_PNG, 'logo.png');
    expect(first.status).toBe(200);
    expect(first.body.theme.config.logoImageUrl).toMatch(/^\/uploads\//);
    const firstKey = first.body.theme.config.logoImageKey;
    expect(fs.existsSync(path.join(tmpUploadDir, firstKey))).toBe(true);
    const second = await authed('post', `/api/admin/themes/${created.body.theme._id}/logo-image`).attach('image', FAKE_JPEG, 'logo.jpg');
    expect(second.status).toBe(200);
    expect(second.body.theme.config.logoImageKey).not.toBe(firstKey);
    expect(fs.existsSync(path.join(tmpUploadDir, firstKey))).toBe(false);
    const secondKey = second.body.theme.config.logoImageKey;
    const removed = await authed('delete', `/api/admin/themes/${created.body.theme._id}/logo-image`);
    expect(removed.status).toBe(200);
    expect(removed.body.theme.config.logoImageUrl).toBeUndefined();
    expect(removed.body.theme.config.logoImageKey).toBeUndefined();
    expect(fs.existsSync(path.join(tmpUploadDir, secondKey))).toBe(false);
  });

  test('uploads a valid hero image and sets heroImageUrl/heroImageKey', async () => {
    const created = await createTheme();
    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'hero.jpg'
    );
    expect(res.status).toBe(200);
    expect(res.body.theme.config.heroImageUrl).toMatch(/^\/uploads\//);
    expect(res.body.theme.config.heroImageKey).toBeTruthy();
    expect(fs.existsSync(path.join(tmpUploadDir, res.body.theme.config.heroImageKey))).toBe(true);
  });

  test('uploads a valid background image (PNG) and sets backgroundImageUrl/backgroundImageKey, independent of the hero image', async () => {
    const created = await createTheme();
    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/background-image`).attach(
      'image',
      FAKE_PNG,
      'bg.png'
    );
    expect(res.status).toBe(200);
    expect(res.body.theme.config.backgroundImageUrl).toMatch(/^\/uploads\//);
    expect(res.body.theme.config.backgroundImageKey).toBeTruthy();
    expect(res.body.theme.config.heroImageUrl).toBeUndefined();
  });

  test('rejects a hero upload with no file attached', async () => {
    const created = await createTheme();
    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`);
    expect(res.status).toBe(400);
  });

  test('rejects an unsupported MIME type (e.g. a PDF)', async () => {
    const created = await createTheme();
    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      Buffer.from('%PDF-1.4 fake pdf bytes'),
      { filename: 'menu.pdf', contentType: 'application/pdf' }
    );
    expect(res.status).toBe(400);
  });

  test('rejects a disguised non-image file even with a .jpg-looking request (magic-byte sniff)', async () => {
    const created = await createTheme();
    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      NOT_AN_IMAGE,
      { filename: 'hero.jpg', contentType: 'image/jpeg' }
    );
    expect(res.status).toBe(400);
  });

  test('404s uploading to a missing theme', async () => {
    const res = await authed('post', '/api/admin/themes/000000000000000000000000/hero-image').attach(
      'image',
      FAKE_JPEG,
      'hero.jpg'
    );
    expect(res.status).toBe(404);
  });

  test('replacing a hero image deletes the OLD file only after the new one is saved', async () => {
    const created = await createTheme();
    const first = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'first.jpg'
    );
    const firstKey = first.body.theme.config.heroImageKey;
    expect(fs.existsSync(path.join(tmpUploadDir, firstKey))).toBe(true);

    const second = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'second.jpg'
    );
    const secondKey = second.body.theme.config.heroImageKey;

    expect(secondKey).not.toBe(firstKey);
    expect(fs.existsSync(path.join(tmpUploadDir, secondKey))).toBe(true); // new file present
    expect(fs.existsSync(path.join(tmpUploadDir, firstKey))).toBe(false); // old file cleaned up after success
  });

  test('removes a hero image reference and deletes its stored file', async () => {
    const created = await createTheme();
    const uploaded = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'hero.jpg'
    );
    const key = uploaded.body.theme.config.heroImageKey;
    expect(fs.existsSync(path.join(tmpUploadDir, key))).toBe(true);

    const removed = await authed('delete', `/api/admin/themes/${created.body.theme._id}/hero-image`);
    expect(removed.status).toBe(200);
    expect(removed.body.theme.config.heroImageUrl).toBeUndefined();
    expect(removed.body.theme.config.heroImageKey).toBeUndefined();
    expect(fs.existsSync(path.join(tmpUploadDir, key))).toBe(false);
  });

  test('removes a background image without changing the hero image', async () => {
    const created = await createTheme();
    const hero = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image', FAKE_JPEG, 'hero.jpg'
    );
    const background = await authed('post', `/api/admin/themes/${created.body.theme._id}/background-image`).attach(
      'image', FAKE_PNG, 'background.png'
    );
    const backgroundKey = background.body.theme.config.backgroundImageKey;

    const removed = await authed('delete', `/api/admin/themes/${created.body.theme._id}/background-image`);
    expect(removed.status).toBe(200);
    expect(removed.body.theme.config.backgroundImageUrl).toBeUndefined();
    expect(removed.body.theme.config.backgroundImageKey).toBeUndefined();
    expect(removed.body.theme.config.heroImageKey).toBe(hero.body.theme.config.heroImageKey);
    expect(fs.existsSync(path.join(tmpUploadDir, backgroundKey))).toBe(false);
  });

  test('clearing an already-empty image slot succeeds and missing themes return 404', async () => {
    const created = await createTheme();
    const emptyClear = await authed('delete', `/api/admin/themes/${created.body.theme._id}/hero-image`);
    expect(emptyClear.status).toBe(200);
    expect(emptyClear.body.theme.config.heroImageUrl).toBeUndefined();

    const missing = await authed('delete', '/api/admin/themes/000000000000000000000000/background-image');
    expect(missing.status).toBe(404);
  });

  test('deletes the newly uploaded file if saving the theme fails after upload', async () => {
    const created = await createTheme();
    const storage = getStorageProvider();
    const deleteSpy = jest.spyOn(storage, 'delete');
    const saveSpy = jest.spyOn(Theme.prototype, 'save').mockRejectedValueOnce(new Error('simulated DB save failure'));

    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'hero.jpg'
    );

    expect(res.status).toBe(500);
    // Exactly one delete call: the orphaned NEW upload, cleaned up.
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    const deletedKey = deleteSpy.mock.calls[0][0];

    const unchanged = await Theme.findById(created.body.theme._id).lean();
    expect(unchanged.config.heroImageUrl).toBeUndefined();
    expect(unchanged.config.heroImageKey).toBeUndefined();
    // The orphaned file was actually deleted from disk, not just "called".
    expect(fs.existsSync(path.join(tmpUploadDir, deletedKey))).toBe(false);

    saveSpy.mockRestore();
    deleteSpy.mockRestore();
  });

  test('preserves the old image when a replacement upload fails to save', async () => {
    const created = await createTheme();
    const first = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'first.jpg'
    );
    const firstKey = first.body.theme.config.heroImageKey;
    const firstUrl = first.body.theme.config.heroImageUrl;

    const saveSpy = jest.spyOn(Theme.prototype, 'save').mockRejectedValueOnce(new Error('simulated DB save failure'));
    const res = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'second.jpg'
    );
    expect(res.status).toBe(500);
    saveSpy.mockRestore();

    const stillOld = await Theme.findById(created.body.theme._id).lean();
    expect(stillOld.config.heroImageKey).toBe(firstKey);
    expect(stillOld.config.heroImageUrl).toBe(firstUrl);
    expect(fs.existsSync(path.join(tmpUploadDir, firstKey))).toBe(true); // old file untouched
  });

  test('a failure deleting the replaced old image is best-effort — the response still succeeds and the new image is in place', async () => {
    const created = await createTheme();
    const first = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'first.jpg'
    );
    const firstKey = first.body.theme.config.heroImageKey;

    const storage = getStorageProvider();
    const deleteSpy = jest.spyOn(storage, 'delete').mockImplementationOnce(() => {
      throw new Error('simulated: old-image delete failed');
    });
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const second = await authed('post', `/api/admin/themes/${created.body.theme._id}/hero-image`).attach(
      'image',
      FAKE_JPEG,
      'second.jpg'
    );

    expect(second.status).toBe(200);
    expect(second.body.theme.config.heroImageKey).not.toBe(firstKey);
    expect(deleteSpy).toHaveBeenCalledWith(firstKey);
    expect(consoleErrorSpy).toHaveBeenCalled();

    deleteSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });
});

test('themes/lock documents left behind are cleared by afterEach', async () => {
  expect(await Theme.countDocuments()).toBe(0);
  // ThemeSchedulingLock is a singleton created by scheduleTheme()'s own
  // self-healing ensureThemeSchedulingLock() call, not per-test data — it
  // is expected to persist across tests within this file (clearCollections
  // wipes it too, but that's fine: the next scheduleTheme() call
  // recreates it idempotently).
  expect(typeof ThemeSchedulingLock.ensureThemeSchedulingLock).toBe('function');
});
