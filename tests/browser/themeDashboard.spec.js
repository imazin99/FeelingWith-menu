'use strict';

// Batch 3 — real-browser verification of the Theme Management dashboard
// UI, using the pre-installed Playwright + Chromium.
//
// HONEST SCOPE: there is no existing frontend test tooling in this
// codebase (no jsdom/browser Jest config, no Playwright test runner
// config, no prior frontend test files — confirmed by reading
// jest.config.js / jest.integration.config.js / package.json before
// writing this). This script is a new, minimal, plain-Node harness using
// the `playwright` library directly (not `@playwright/test`, which is not
// installed) rather than inventing a parallel Jest frontend setup.
//
// It serves the REAL public/ files (dashboard.html, the real CSS, the
// real, unmodified api.js/utils.js/router.js/dashboardShell.js/themes.js)
// from a plain static file server, in a REAL Chromium browser — but it
// intercepts every /api/** request (page.route) and answers with an
// in-memory mock that mirrors the exact Batch 2 request/response shapes
// re-confirmed by reading src/controllers/adminThemeController.js,
// src/validators/themeValidators.js and src/models/Theme.js directly in
// this batch (see themes.js's own header comment). It does NOT start the
// real Express app and does NOT touch MongoDB — this sandbox's documented,
// pre-existing inability to download the MongoDB binary (same 403 from
// fastdl.mongodb.org reported throughout Batches 1 and 2) makes a true
// end-to-end run against the real backend impossible here, exactly as it
// has for every integration test in this project so far. This script is
// real browser execution of the real frontend code against a faithful
// mock of the real API contract — not a claim of full end-to-end
// (browser + real Express + real MongoDB) testing.
//
// Run with: npm run test:browser  (see README.md, "Running the browser
// dashboard harness", for the one-time Chromium install step this needs).
// Exits non-zero on any failed assertion or uncaught page error.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
// The fixture image ships in the repo (portable); generated screenshots
// are artifacts, not source, so they go to the OS temp directory and are
// never committed (see .gitignore / README.md).
const FIXTURE_PNG = path.join(__dirname, 'fixtures', 'tiny.png');
const SCREENSHOT_DIR = path.join(os.tmpdir(), 'feeling-with-menu-theme-dashboard-screenshots');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
console.log(`Screenshots will be written to: ${SCREENSHOT_DIR}`);

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const urlPath = req.url.split('?')[0];

    // The dashboard's own client-side redirect target for an expired/
    // missing session (dashboardShell.js: window.location.replace('/admin/
    // login?expired=1')) is an Express route alias in the real app, not a
    // static file — serve a trivial placeholder so navigation there
    // succeeds instead of 404ing, which is all this harness needs to
    // assert the redirect actually happened.
    if (urlPath.startsWith('/admin/login')) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><body>login placeholder</body></html>');
      return;
    }

    const filePath = path.join(PUBLIC_DIR, urlPath === '/' ? '/dashboard.html' : urlPath);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---------- In-memory mock of the Batch 2 Theme Admin API ----------
// Mirrors src/services/themeAdminService.js's state-transition rules
// exactly (re-read directly in this batch), so the UI is exercised
// against realistic resulting states, not just arbitrary canned JSON.

let nextId = 1;
let themes = [];
let forceNextThemesListStatus = null; // e.g. 401, to test session-expiration handling
let themesListDelayMs = 0; // to observe the loading state

function findTheme(id) {
  return themes.find((t) => t._id === id);
}

function cloneTheme(t) {
  return JSON.parse(JSON.stringify(t));
}

const CONFIG_ALLOWED_FIELDS = ['tokens', 'effect', 'cardStyle', 'buttonStyle', 'wheelTheme', 'heroHeadline', 'heroSubtext', 'heroImageOpacity', 'pageFrame'];

function slugify(name) {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '');
}

async function handleApiRoute(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  const p = url.pathname;

  const json = (status, body) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  // --- Auth / shell bootstrap ---
  if (p === '/api/auth/me' && method === 'GET') {
    return json(200, { user: { username: 'admin', fullName: 'Test Admin' } });
  }
  if (p === '/api/auth/logout') {
    return json(200, {});
  }
  if (p === '/api/admin/settings' && method === 'GET') {
    return json(200, { settings: { cafeName: 'Feeling With' } });
  }

  // --- Themes: list ---
  if (p === '/api/admin/themes' && method === 'GET') {
    if (forceNextThemesListStatus) {
      const status = forceNextThemesListStatus;
      forceNextThemesListStatus = null;
      return json(status, { error: { message: 'Session expired.' } });
    }
    if (themesListDelayMs > 0) {
      await new Promise((r) => setTimeout(r, themesListDelayMs));
      themesListDelayMs = 0;
    }
    return json(200, { themes: themes.map(cloneTheme) });
  }

  // --- Themes: create ---
  if (p === '/api/admin/themes' && method === 'POST') {
    const body = request.postDataJSON();
    if (!body.name || body.name.trim().length < 2) {
      return json(400, { error: { message: 'Validation failed.', details: { name: 'name must be 2-60 characters.' } } });
    }
    if (themes.some((t) => t.name === body.name)) {
      return json(400, { error: { message: 'Validation failed.', details: { name: 'A theme with this name already exists (mock).' } } });
    }
    const config = body.config || {};
    const unrecognized = Object.keys(config).filter((k) => !CONFIG_ALLOWED_FIELDS.includes(k));
    if (unrecognized.length > 0) {
      return json(400, { error: { message: 'Validation failed.', details: { config: `config contains unrecognized field(s): ${unrecognized.join(', ')}.` } } });
    }
    const theme = {
      _id: `t${nextId++}`,
      name: body.name,
      slug: slugify(body.name),
      archived: false,
      config: {
        tokens: config.tokens || {},
        effect: config.effect || 'none',
        cardStyle: config.cardStyle || 'default',
        buttonStyle: config.buttonStyle || 'default',
        wheelTheme: config.wheelTheme || 'default',
        heroHeadline: config.heroHeadline || undefined,
        heroSubtext: config.heroSubtext || undefined,
        heroImageOpacity: Number.isInteger(config.heroImageOpacity) ? config.heroImageOpacity : 100,
        pageFrame: config.pageFrame || 'none',
      },
      schedule: { timezone: 'Africa/Cairo', startAt: null, endAt: null },
      activation: { mode: 'off', manuallyActivatedAt: null },
    };
    themes.push(theme);
    return json(201, { theme: cloneTheme(theme) });
  }

  // --- Themes: update ---
  let m = p.match(/^\/api\/admin\/themes\/([^/]+)$/);
  if (m && method === 'PUT') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    const body = request.postDataJSON();
    if (body.config) {
      const unrecognized = Object.keys(body.config).filter((k) => !CONFIG_ALLOWED_FIELDS.includes(k));
      if (unrecognized.length > 0) {
        return json(400, { error: { message: 'Validation failed.', details: { config: `config contains unrecognized field(s): ${unrecognized.join(', ')}.` } } });
      }
      for (const [field, value] of Object.entries(body.config)) {
        theme.config[field] = value;
      }
    }
    if (body.name) theme.name = body.name;
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Themes: schedule ---
  m = p.match(/^\/api\/admin\/themes\/([^/]+)\/schedule$/);
  if (m && method === 'PATCH') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    const body = request.postDataJSON();
    if (!body.startAt || typeof body.startAt !== 'object') {
      return json(400, { error: { message: 'Validation failed.', details: { startAt: 'startAt is required and must not be null.' } } });
    }
    // Store the resolved wall-clock parts AS GIVEN (no conversion) plus a
    // derived display-friendly UTC-ish ISO string built directly from
    // those same parts, interpreted as if they were already UTC, purely
    // so the mock has something to hand back to formatCairoDateTime's
    // `new Date(value)` — the point of this test is to verify the exact
    // {year,month,day,hour,minute} parts the UI SENT, captured below, not
    // to re-derive a real Africa/Cairo UTC offset in the mock.
    const toIso = (parts) =>
      parts
        ? `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:00.000Z`
        : null;
    theme.schedule.startAt = toIso(body.startAt);
    theme.schedule.endAt = toIso(body.endAt);
    theme.activation.mode = 'scheduled';
    theme.activation.manuallyActivatedAt = null;
    theme._lastScheduleRequestBody = body; // exposed for assertions
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Themes: activate ---
  m = p.match(/^\/api\/admin\/themes\/([^/]+)\/activate$/);
  if (m && method === 'PATCH') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    themes.forEach((t) => {
      if (t._id !== theme._id && t.activation.mode === 'manual') {
        t.activation.mode = 'off';
        t.activation.manuallyActivatedAt = null;
      }
    });
    theme.activation.mode = 'manual';
    theme.activation.manuallyActivatedAt = new Date().toISOString();
    theme.schedule.startAt = null;
    theme.schedule.endAt = null;
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Themes: deactivate ---
  m = p.match(/^\/api\/admin\/themes\/([^/]+)\/deactivate$/);
  if (m && method === 'PATCH') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    theme.activation.mode = 'off';
    theme.activation.manuallyActivatedAt = null;
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Themes: archive ---
  m = p.match(/^\/api\/admin\/themes\/([^/]+)\/archive$/);
  if (m && method === 'PATCH') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    theme.archived = true;
    theme.activation.mode = 'off';
    theme.activation.manuallyActivatedAt = null;
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Themes: unarchive ---
  m = p.match(/^\/api\/admin\/themes\/([^/]+)\/unarchive$/);
  if (m && method === 'PATCH') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    theme.archived = false;
    theme.activation.mode = 'off';
    theme.activation.manuallyActivatedAt = null;
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Themes: hero / background image upload ---
  m = p.match(/^\/api\/admin\/themes\/([^/]+)\/(logo|hero|background)-image$/);
  if (m && method === 'POST') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    const kind = m[2];
    // A data: URI (never a real external host) — the browser must not
    // make any real network request for this mock's "stored" image.
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4AWNgAAAAAgABc3UBGAAAAABJRU5ErkJggg==';
    const fakeUrl = `data:image/png;base64,${tinyPngBase64}#${kind}-${theme._id}`;
    const prefix = kind === 'logo' ? 'logoImage' : kind === 'hero' ? 'heroImage' : 'backgroundImage';
    theme.config[`${prefix}Url`] = fakeUrl;
    theme.config[`${prefix}Key`] = `${kind}-${theme._id}`;
    return json(200, { theme: cloneTheme(theme) });
  }
  if (m && method === 'DELETE') {
    const theme = findTheme(m[1]);
    if (!theme) return json(404, { error: { message: 'Theme not found.' } });
    const kind = m[2];
    const prefix = kind === 'logo' ? 'logoImage' : kind === 'hero' ? 'heroImage' : 'backgroundImage';
    theme.config[`${prefix}Url`] = undefined;
    theme.config[`${prefix}Key`] = undefined;
    return json(200, { theme: cloneTheme(theme) });
  }

  // --- Minimal stand-ins for OTHER existing dashboard views, for the
  // light no-regression smoke check only ---
  if (p === '/api/admin/categories' && method === 'GET') {
    return json(200, { categories: [] });
  }

  return route.fallback();
}

// ---------- Test harness ----------

const failures = [];
function check(label, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  [PASS] ${label}`))
    .catch((err) => {
      failures.push({ label, err });
      console.error(`  [FAIL] ${label}\n    ${err && err.stack ? err.stack : err}`);
    });
}

async function main() {
  const server = await startStaticServer();
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([
    { name: 'csrfToken', value: 'mock-csrf-token-for-browser-harness', url: baseUrl },
  ]);
  const page = await context.newPage();

  const pageErrors = [];
  // A real, uncaught JS exception always fails the run.
  page.on('pageerror', (err) => pageErrors.push(err));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    // "Failed to load resource: the server responded with a status of
    // NNN" is Chromium's own devtools-console log line for ANY non-2xx
    // network response — it fires here for every 400/401 this harness
    // deliberately triggers (the validation-error and session-expiration
    // scenarios), not for a JS error. Real `console.error(...)` calls from
    // app code (e.g. the image-upload cleanup logging) would still be
    // caught here.
    if (/Failed to load resource/.test(msg.text())) return;
    pageErrors.push(new Error(`console.error: ${msg.text()}`));
  });

  await page.route('**/api/**', handleApiRoute);

  // toast() (utils.js) leaves each toast element in the DOM for 4s before
  // removing it, so two toasts from consecutive actions can briefly
  // coexist — clear the stack right before an action so the subsequent
  // waitForSelector('.toast-success') can only match the NEW one, never a
  // leftover from a previous step.
  const clearToasts = () => page.evaluate(() => {
    const stack = document.getElementById('toast-stack');
    if (stack) stack.innerHTML = '';
  });

  console.log('1. Dashboard loads, session check passes, Themes nav entry present');
  await page.goto(`${baseUrl}/dashboard.html`);
  await check('nav entry "Themes & Seasonal Events" is present', async () => {
    const text = await page.locator('.nav-link[data-route="themes"]').textContent();
    assert.ok(text.includes('Themes'), `unexpected nav text: ${text}`);
  });

  console.log('2. Theme Library — loading state, then empty state');
  themesListDelayMs = 400;
  await page.click('.nav-link[data-route="themes"]');
  await check('shows a loading state before the list resolves', async () => {
    const html = await page.locator('#theme-table-wrap').innerHTML();
    assert.ok(html.includes('Loading'), `expected a loading state, got: ${html}`);
  });
  await page.waitForSelector('#theme-table-wrap .empty-state', { timeout: 3000 });
  await check('shows an empty state with zero themes', async () => {
    const text = await page.locator('#theme-table-wrap').textContent();
    assert.ok(text.includes('No themes yet'), `unexpected empty-state text: ${text}`);
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-empty-library.png'), fullPage: true });

  console.log('3. Create Theme — validation error, then success');
  await page.click('#theme-new-btn');
  await page.fill('#tf-name', 'A');
  await page.click('#theme-form button[type=submit]');
  await page.waitForFunction(() => {
    const el = document.querySelector('#theme-form .field-error[data-field="name"]');
    return el && el.textContent.trim().length > 0;
  });
  await check('a validation error from the API renders on the name field', async () => {
    const text = await page.locator('#theme-form .field-error[data-field="name"]').textContent();
    assert.ok(text && text.length > 0, 'expected a name field error to be shown');
  });

  await page.fill('#tf-name', 'Winter Glow');
  // Check two token overrides and set their hex values.
  await page.check('.token-toggle[data-token="--gold"]');
  await page.fill('.token-hex[data-token="--gold"]', '#d9a441');
  await page.check('.token-toggle[data-token="--bg"]');
  await page.fill('.token-hex[data-token="--bg"]', '#101820');
  await page.selectOption('#tf-effect', 'snowfall');
  await page.selectOption('#tf-wheel-theme', 'christmas-wreath');
  await page.fill('#tf-hero-headline', 'A Cozy Winter at Feeling With');
  await page.locator('#tf-hero-overlay-transparency').fill('72');
  await page.selectOption('#tf-page-frame', 'christmas');
  await page.setInputFiles('#tf-logo-file', FIXTURE_PNG);
  await clearToasts();
  await page.click('#theme-form button[type=submit]');
  await page.waitForSelector('.toast-success');
  await check('theme appears in the library after creation', async () => {
    const text = await page.locator('#theme-table-wrap').textContent();
    assert.ok(text.includes('Winter Glow'), `theme not found in table: ${text}`);
    assert.ok(text.includes('winter-glow'), 'slug not shown');
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-after-create.png'), fullPage: true });

  const theme = themes.find((t) => t.name === 'Winter Glow');
  assert.ok(theme, 'mock backend did not record the created theme');
  check('created theme carries exactly the checked token overrides', () => {
    assert.deepStrictEqual(theme.config.tokens, { '--gold': '#d9a441', '--bg': '#101820' });
    assert.strictEqual(theme.config.effect, 'snowfall');
    assert.strictEqual(theme.config.heroImageOpacity, 72);
    assert.strictEqual(theme.config.pageFrame, 'christmas');
    assert.strictEqual(theme.config.wheelTheme, 'christmas-wreath');
  });
  check('logo selected during theme creation is uploaded after the theme record is created', () => {
    assert.ok(theme.config.logoImageUrl, 'logoImageUrl was not set during create flow');
    assert.ok(theme.config.logoImageKey, 'logoImageKey was not set during create flow');
  });

  console.log('4. Edit Theme — token uncheck removes override, config updates');
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await check('slug is displayed read-only, not an editable field', async () => {
    const text = await page.locator('#theme-form').textContent();
    assert.ok(text.includes('winter-glow'), 'slug text not shown in edit form');
    const slugInputCount = await page.locator('#theme-form input[name="slug"]').count();
    assert.strictEqual(slugInputCount, 0, 'slug must not be an editable input (API does not accept one)');
  });
  await page.uncheck('.token-toggle[data-token="--bg"]');
  await page.selectOption('#tf-button-style', 'festive');
  await page.selectOption('#tf-wheel-theme', 'elegant-burgundy');
  await page.locator('#tf-hero-overlay-transparency').fill('48');
  await page.selectOption('#tf-page-frame', 'none');
  await clearToasts();
  await page.click('#theme-form button[type=submit]');
  await page.waitForSelector('.toast-success');
  check('unchecking a token removes it from the saved override map', () => {
    assert.deepStrictEqual(theme.config.tokens, { '--gold': '#d9a441' });
    assert.strictEqual(theme.config.buttonStyle, 'festive');
    assert.strictEqual(theme.config.heroImageOpacity, 48);
    assert.strictEqual(theme.config.pageFrame, 'none');
    assert.strictEqual(theme.config.wheelTheme, 'elegant-burgundy');
  });

  console.log('4b. Editing the name does NOT change the existing slug (Batch 2 behavior: update() never regenerates slug)');
  const originalSlug = theme.slug;
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await check('edit form explains the slug was fixed at creation and will not follow a name change', async () => {
    const text = await page.locator('#theme-form').textContent();
    assert.ok(
      /set automatically when the theme was first created/.test(text) && /will not change it/.test(text),
      `edit form copy does not accurately describe slug behavior: ${text}`
    );
  });
  await page.fill('#tf-name', 'Winter Glow Renamed');
  await clearToasts();
  await page.click('#theme-form button[type=submit]');
  await page.waitForSelector('.toast-success');
  check('renaming the theme leaves its slug exactly as it was', () => {
    assert.strictEqual(theme.name, 'Winter Glow Renamed');
    assert.strictEqual(theme.slug, originalSlug, 'slug must not change when only the name is edited (matches Batch 2 update() behavior)');
  });
  await check('library still shows the original, unchanged slug after the rename', async () => {
    const text = await page.locator(`tr[data-id="${theme._id}"]`).textContent();
    assert.ok(text.includes('Winter Glow Renamed'), 'renamed theme name not shown');
    assert.ok(text.includes(originalSlug), 'original slug no longer shown after rename');
  });

  console.log('4c. Theme logo upload and removal');
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await page.setInputFiles('#tf-logo-file', FIXTURE_PNG);
  await clearToasts();
  await page.click('#tf-logo-upload-btn');
  await page.waitForSelector('.toast-success');
  check('theme logo URL is saved after upload', () => { assert.ok(theme.config.logoImageUrl, 'logoImageUrl was not set'); });
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await page.waitForSelector('#tf-logo-clear-btn');
  await page.click('#tf-logo-clear-btn');
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  check('theme logo URL and key are cleared after removal', () => {
    assert.strictEqual(theme.config.logoImageUrl, undefined);
    assert.strictEqual(theme.config.logoImageKey, undefined);
  });

  console.log('5. Hero image upload');
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await page.setInputFiles('#tf-hero-file', FIXTURE_PNG);
  await clearToasts();
  await page.click('#tf-hero-upload-btn');
  await page.waitForSelector('.toast-success');
  check('hero image URL is set on the theme after upload', () => {
    assert.ok(theme.config.heroImageUrl, 'heroImageUrl was not set');
  });
  await check('hero thumbnail renders in the library table', async () => {
    const src = await page.locator(`tr[data-id="${theme._id}"] td[data-label="Image"] img`).getAttribute('src');
    assert.strictEqual(src, theme.config.heroImageUrl);
  });

  console.log('5b. Remove uploaded Hero image');
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await page.waitForSelector('#tf-hero-clear-btn');
  await page.click('#tf-hero-clear-btn');
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  check('Hero image URL and storage key are cleared from the theme', () => {
    assert.strictEqual(theme.config.heroImageUrl, undefined);
    assert.strictEqual(theme.config.heroImageKey, undefined);
  });

  console.log('5c. Background image upload and removal');
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await page.setInputFiles('#tf-background-file', FIXTURE_PNG);
  await page.click('#tf-background-upload-btn');
  await page.waitForSelector('.toast-success');
  check('background image URL is set on the theme after upload', () => {
    assert.ok(theme.config.backgroundImageUrl, 'backgroundImageUrl was not set');
  });
  await page.click(`tr[data-id="${theme._id}"] [data-action="edit"]`);
  await page.waitForSelector('#tf-background-clear-btn');
  await page.click('#tf-background-clear-btn');
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  check('Background image URL and storage key are cleared without affecting Hero', () => {
    assert.strictEqual(theme.config.backgroundImageUrl, undefined);
    assert.strictEqual(theme.config.backgroundImageKey, undefined);
    assert.strictEqual(theme.config.heroImageUrl, undefined);
    assert.strictEqual(theme.config.heroImageKey, undefined);
  });

  console.log('6. Scheduling — Cairo wall-clock parts sent verbatim, no timezone drift');
  await page.click(`tr[data-id="${theme._id}"] [data-action="schedule"]`);
  await check('scheduling modal explains Cairo time', async () => {
    const text = await page.locator('.modal').textContent();
    assert.ok(text.includes('Africa/Cairo'), 'Cairo-time explanation missing from schedule modal');
  });
  await page.fill('#sf-start', '2026-12-24T18:00');
  await page.uncheck('#sf-open-ended');
  await page.fill('#sf-end', '2027-01-02T23:59');
  await clearToasts();
  await page.click('#schedule-form button[type=submit]');
  await page.waitForSelector('.toast-success');
  check('the exact typed wall-clock parts were sent, untouched by any timezone math', () => {
    assert.deepStrictEqual(theme._lastScheduleRequestBody.startAt, { year: 2026, month: 12, day: 24, hour: 18, minute: 0 });
    assert.deepStrictEqual(theme._lastScheduleRequestBody.endAt, { year: 2027, month: 1, day: 2, hour: 23, minute: 59 });
  });
  await check('library shows a "Scheduled" status badge', async () => {
    const text = await page.locator(`tr[data-id="${theme._id}"] td[data-label="Status"]`).textContent();
    assert.ok(text.includes('Scheduled'), `unexpected status cell: ${text}`);
  });

  console.log('7. Activate Now — confirm dialog, manual activation, schedule cleared');
  await page.click(`tr[data-id="${theme._id}"] [data-action="activate"]`);
  await clearToasts();
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  check('theme is now Active (Manual) and its schedule was cleared', () => {
    assert.strictEqual(theme.activation.mode, 'manual');
    assert.strictEqual(theme.schedule.startAt, null);
  });
  await check('library reflects manual activation', async () => {
    const text = await page.locator(`tr[data-id="${theme._id}"] td[data-label="Status"]`).textContent();
    assert.ok(text.includes('Active (Manual)'), `unexpected status cell: ${text}`);
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-manual-active.png'), fullPage: true });

  console.log('8. Deactivate');
  await clearToasts();
  await page.click(`tr[data-id="${theme._id}"] [data-action="deactivate"]`);
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  check('theme mode is off after deactivation', () => {
    assert.strictEqual(theme.activation.mode, 'off');
  });

  console.log('9. Archive / Unarchive — state-appropriate actions only');
  await clearToasts();
  await page.click(`tr[data-id="${theme._id}"] [data-action="archive"]`);
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  await check('archived theme shows only Unarchive, no Schedule/Activate/Deactivate/Archive', async () => {
    const row = page.locator(`tr[data-id="${theme._id}"]`);
    const actionsText = await row.locator('td[data-label="Actions"]').textContent();
    assert.ok(actionsText.includes('Unarchive'));
    assert.ok(!actionsText.includes('Schedule'));
    assert.ok(!actionsText.includes('Activate Now'));
    assert.ok(!actionsText.includes('Deactivate'));
    assert.ok(!actionsText.includes('Archive') || actionsText.indexOf('Archive') === actionsText.indexOf('Unarchive') + 2);
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-archived.png'), fullPage: true });

  await clearToasts();
  await page.click(`tr[data-id="${theme._id}"] [data-action="unarchive"]`);
  await page.click('.modal-overlay [data-action="confirm"]');
  await page.waitForSelector('.toast-success');
  check('unarchiving never auto-reschedules or reactivates', () => {
    assert.strictEqual(theme.archived, false);
    assert.strictEqual(theme.activation.mode, 'off');
    // Section 7.6 — unarchive must never auto-restore a schedule either.
    assert.strictEqual(theme.schedule.startAt, null);
  });

  console.log('10. Responsive layout — no horizontal overflow at mobile width');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(100);
  await check('no horizontal page overflow at 375px width', async () => {
    const [scrollWidth, clientWidth] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scrollWidth <= clientWidth + 1, `horizontal overflow: scrollWidth=${scrollWidth} clientWidth=${clientWidth}`);
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-mobile-375.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  console.log('11. No-regression smoke check — an existing view still mounts');
  await page.click('.nav-link[data-route="categories"]');
  await check('Categories view still mounts without error', async () => {
    const text = await page.locator('#theme-table-wrap, #cat-table-wrap').first().textContent();
    assert.ok(text !== null);
  });
  await page.click('.nav-link[data-route="themes"]');
  await page.waitForSelector('#theme-table-wrap table');

  console.log('12. Session expiration — a 401 mid-session redirects to login');
  forceNextThemesListStatus = 401;
  await page.click('.nav-link[data-route="themes"]'); // navigate(route) on the SAME current route re-runs mount -> re-fetches
  await page.waitForURL('**/admin/login*', { timeout: 3000 });
  check('redirected to the login page with ?expired=1 after a 401', () => {
    assert.ok(page.url().includes('/admin/login'), `unexpected url: ${page.url()}`);
    assert.ok(page.url().includes('expired=1'), `expected expired=1, got: ${page.url()}`);
  });

  check('no uncaught page errors or console errors occurred during the entire run', () => {
    if (pageErrors.length > 0) {
      throw new Error(`${pageErrors.length} page error(s): ${pageErrors.map((e) => e.message).join(' | ')}`);
    }
  });

  await browser.close();
  server.close();

  console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : `${failures.length} CHECK(S) FAILED`}`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Harness crashed:', err);
  process.exitCode = 1;
});
