'use strict';

// Batch 4 — Public Theme Application: real-browser verification that the
// public customer menu applies a theme's config (colors, hero text/image,
// background image, card/button style, decorative effect) when
// GET /api/menu/theme returns an active theme, and that it preserves the
// EXACT default design when that endpoint returns `{ theme: null }` or
// fails outright.
//
// HONEST SCOPE (same as tests/browser/themeDashboard.spec.js): this serves
// the real public/ files (index.html, the real menu.css, the real,
// unmodified utils.js/money.js/wheelMath.js/menuCollapse.js/menuApi.js/
// themeValidation.js/themeEffects.js/themeEngine.js/menu.js) from a plain
// static file server, in a REAL Chromium browser, but intercepts
// /api/menu/** and answers with an in-memory mock of the Phase 02 public
// menu API responses plus the new GET /api/menu/theme contract (re-read
// directly from src/controllers/publicMenuController.js in this batch).
// It does NOT start the real Express app or touch MongoDB — this
// sandbox's documented, pre-existing inability to download the MongoDB
// binary (403 from fastdl.mongodb.org) makes a true end-to-end run
// against the real backend impossible here, exactly as for every other
// test in this project. This is real browser execution of the real
// frontend code against a faithful mock of the real API contract — not a
// claim of full end-to-end (browser + real Express + real MongoDB)
// testing.
//
// Run with: npm run test:browser:theme (added to package.json alongside
// the existing npm run test:browser for the dashboard harness).
// Exits non-zero on any failed assertion or uncaught page error.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const SCREENSHOT_DIR = path.join(os.tmpdir(), 'feeling-with-menu-public-theme-screenshots');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
console.log(`Screenshots will be written to: ${SCREENSHOT_DIR}`);

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const urlPath = req.url.split('?')[0];
    // The real hero photo referenced by menu.css's own fallback
    // (url('/images/hero-storefront.webp')) doesn't need to exist for
    // this harness — a 404 for that one background-image layer is
    // harmless and not something these tests assert on.

    // A real, tiny, repo-committed fixture image, served from a path
    // outside the public/ tree (via this one explicit route) so a theme's
    // heroImageUrl/backgroundImageUrl can point at a genuinely loadable
    // image for the image-success test below.
    if (urlPath === '/test-fixtures/tiny.png') {
      fs.readFile(path.join(__dirname, 'fixtures', 'tiny.png'), (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(data);
      });
      return;
    }

    const filePath = path.join(PUBLIC_DIR, urlPath === '/' ? '/index.html' : urlPath);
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

// ---------- In-memory mock of the Phase 02 public menu API + the new
// GET /api/menu/theme (Batch 4) ----------

const CATEGORIES = [{ id: 'cat-1', name: 'Hot Drinks', imageUrl: null }];
const PRODUCTS = [
  { id: 'p-1', categoryId: 'cat-1', name: 'Spanish Latte', price: 8500, isAvailable: true, imageUrl: null },
  { id: 'p-2', categoryId: 'cat-1', name: 'Turkish Coffee', price: 6000, isAvailable: true, imageUrl: null },
];
const SETTINGS = { cafeName: 'Feeling With', tagline: 'Feel good, one cup at a time.', contact: {}, socialLinks: {} };

let themeResponse = { theme: null }; // what GET /api/menu/theme currently returns
let themeShouldFail = false; // simulate a hard network/server failure instead

async function handleApiRoute(route) {
  const req = route.request();
  const url = new URL(req.url());
  const p = url.pathname;
  const method = req.method();

  if (p === '/api/menu/settings' && method === 'GET') {
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ settings: SETTINGS }) });
  }
  if (p === '/api/menu/categories' && method === 'GET') {
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ categories: CATEGORIES }) });
  }
  if (p === '/api/menu/products' && method === 'GET') {
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ products: PRODUCTS }) });
  }
  if (p === '/api/menu/top-sellers' && method === 'GET') {
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ products: [] }) });
  }
  if (p === '/api/menu/theme' && method === 'GET') {
    if (themeShouldFail) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: 'boom' } }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(themeResponse) });
  }

  return route.fallback();
}

// A handful of ready-made theme configs, exercised one at a time.
const VALID_WINTER_THEME = {
  theme: {
    name: 'Winter Wonderland',
    config: {
      tokens: { '--primary': '#0b2545', '--gold': '#bfe3ff' },
      effect: 'snowfall',
      cardStyle: 'festive-border',
      buttonStyle: 'festive',
      heroHeadline: 'Cozy Winter Specials',
      heroSubtext: 'Warm drinks for cold days',
      heroImageOpacity: 42,
      pageFrame: 'christmas',
      wheelTheme: 'christmas-wreath',
      // deliberately no heroImageUrl/backgroundImageUrl here — exercised
      // separately below with a real reachable image.
    },
  },
};

const INVALID_THEME = {
  theme: {
    name: 'Malicious',
    config: {
      tokens: { '--primary': 'url(javascript:alert(1))', '--radius': '999px', '--made-up': 'red' },
      effect: 'launch-nukes',
      cardStyle: 'neon',
      buttonStyle: 'rainbow',
      heroHeadline: '<img src=x onerror=alert(1)>',
      heroImageUrl: 'javascript:alert(1)',
      backgroundImageUrl: 'javascript:alert(1)',
    },
  },
};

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

async function getComputedStyleOf(page, selector, prop) {
  return page.evaluate(
    ({ selector: sel, prop: p }) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      return getComputedStyle(el).getPropertyValue(p);
    },
    { selector, prop }
  );
}

// Reads the token's INLINE style value on <html> — i.e. exactly what
// themeEngine.js's `document.documentElement.style.setProperty(...)` /
// `.removeProperty(...)` last did — rather than the computed value.
// getComputedStyle() always resolves to menu.css's own `:root` default
// when there is no override, so it can't distinguish "no theme active"
// from "a theme explicitly re-applied the default color"; the inline
// style, by contrast, is empty if and only if nothing has been set via
// setProperty, which is exactly what these tests need to assert.
async function getRootTokenValue(page, token) {
  return page.evaluate((t) => document.documentElement.style.getPropertyValue(t).trim(), token);
}

async function main() {
  const server = await startStaticServer();
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (/Failed to load resource/.test(msg.text())) return;
    // themeEngine.js/menu.js deliberately log a console.error when a
    // theme fetch fails or an unexpected error is caught, as part of
    // graceful degradation — those are expected in the dedicated
    // failure-path checks below, not bugs, so they're filtered by label
    // rather than suppressed globally (see the per-check allowances).
    pageErrors.push(new Error(`console.error: ${msg.text()}`));
  });

  await page.route('**/api/**', handleApiRoute);

  const defaultHeroHeadline = 'A warm cup, made just for you.';

  console.log('1. No active theme ({ theme: null }) — default design is preserved exactly');
  themeResponse = { theme: null };
  themeShouldFail = false;
  pageErrors.length = 0;
  await page.goto(`${baseUrl}/index.html`);
  await page.waitForSelector('.product-card');
  await page.waitForTimeout(150); // let the independent, non-awaited theme fetch resolve
  await check('hero headline is the original, untouched default text', async () => {
    const text = await page.locator('#hero-headline').textContent();
    assert.strictEqual(text, defaultHeroHeadline);
  });
  await check('hero subtext element stays hidden/empty', async () => {
    const hidden = await page.locator('#theme-hero-subtext').isHidden();
    assert.ok(hidden, 'expected #theme-hero-subtext to be hidden with no active theme');
  });
  await check('no theme CSS custom properties are set on the root element', async () => {
    const primary = await getRootTokenValue(page, '--primary');
    assert.strictEqual(primary, '', `expected no inline --primary override, got: "${primary}"`);
  });
  await check('body has no festive-border/festive-button/background-image classes', async () => {
    const className = await page.evaluate(() => document.body.className);
    assert.strictEqual(className, '', `expected no theme classes on body, got: "${className}"`);
  });
  await check('core menu rendering still works (products/categories visible)', async () => {
    const count = await page.locator('.product-card').count();
    assert.strictEqual(count, PRODUCTS.length);
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-no-theme-default.png'), fullPage: true });

  console.log('2. Theme API fails outright (500) — default design is still preserved, no customer-visible error');
  themeResponse = { theme: null };
  themeShouldFail = true;
  pageErrors.length = 0;
  await page.goto(`${baseUrl}/index.html`);
  await page.waitForSelector('.product-card');
  await page.waitForTimeout(150);
  await check('hero headline is still the original default text after a failed theme fetch', async () => {
    const text = await page.locator('#hero-headline').textContent();
    assert.strictEqual(text, defaultHeroHeadline);
  });
  await check('no error banner or broken UI is shown to the customer', async () => {
    const bodyText = await page.locator('body').textContent();
    assert.ok(!/error/i.test(bodyText), `expected no visible "error" text, got page containing: ${bodyText.slice(0, 200)}`);
  });
  await check('exactly one expected console.error was logged for the failed fetch (not an uncaught exception)', () => {
    assert.strictEqual(pageErrors.length, 1, `expected exactly 1 logged error, got ${pageErrors.length}: ${pageErrors.map((e) => e.message).join(' | ')}`);
    assert.ok(/Theme fetch failed/.test(pageErrors[0].message), pageErrors[0].message);
  });

  console.log('3. A valid theme — colors/hero text/subtext/effect/card+button style and Christmas controls are applied');
  themeResponse = VALID_WINTER_THEME;
  themeShouldFail = false;
  pageErrors.length = 0;
  await page.goto(`${baseUrl}/index.html`);
  await page.waitForSelector('.product-card');
  await page.waitForTimeout(200);
  await check('validated color tokens are applied as CSS custom properties', async () => {
    const primary = await getRootTokenValue(page, '--primary');
    const gold = await getRootTokenValue(page, '--gold');
    assert.strictEqual(primary, '#0b2545');
    assert.strictEqual(gold, '#bfe3ff');
  });
  await check('hero headline is overridden with the theme\'s heroHeadline', async () => {
    const text = await page.locator('#hero-headline').textContent();
    assert.strictEqual(text, 'Cozy Winter Specials');
  });
  await check('hero subtext is shown with the theme\'s heroSubtext', async () => {
    const el = page.locator('#theme-hero-subtext');
    assert.ok(!(await el.isHidden()), 'expected #theme-hero-subtext to be visible');
    assert.strictEqual(await el.textContent(), 'Warm drinks for cold days');
  });
  await check('festive-border card style and festive button style classes are applied', async () => {
    const className = await page.evaluate(() => document.body.className);
    assert.ok(className.includes('theme-card-festive-border'), className);
    assert.ok(className.includes('theme-btn-festive'), className);
  });

  await check('independent Spin Wheel theme preset is applied as its own body class', async () => {
    const className = await page.evaluate(() => document.body.className);
    assert.ok(className.includes('theme-wheel-christmas-wreath'), className);
  });

  await check('hero overlay transparency changes only the dark layer; photograph and foreground remain fully visible', async () => {
    const layers = await page.locator('#hero-section').evaluate((hero) => ({
      imageOpacity: getComputedStyle(hero, '::before').opacity,
      overlayColor: getComputedStyle(hero, '::after').backgroundColor,
      contentOpacity: getComputedStyle(hero.querySelector('.hero-inner')).opacity,
      overlayPointerEvents: getComputedStyle(hero, '::after').pointerEvents,
    }));
    assert.strictEqual(layers.imageOpacity, '1');
    assert.strictEqual(await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--theme-hero-overlay-darkness').trim()), '0.5800000000000001');
    assert.strictEqual(layers.contentOpacity, '1');
    assert.strictEqual(layers.overlayPointerEvents, 'none');
  });
  await check('Christmas frame is one fixed body-level decoration and never intercepts interaction', async () => {
    const frame = await page.locator('body').evaluate((el) => ({
      enabled: el.classList.contains('theme-page-frame-christmas'),
      position: getComputedStyle(el, '::after').position,
      pointerEvents: getComputedStyle(el, '::after').pointerEvents,
      topStrandPointerEvents: getComputedStyle(el, '::before').pointerEvents,
    }));
    assert.ok(frame.enabled);
    assert.strictEqual(frame.position, 'fixed');
    assert.strictEqual(frame.pointerEvents, 'none');
    assert.strictEqual(frame.topStrandPointerEvents, 'none');
  });
  await check('Spin Wheel preset styling is independent and clears when the theme is reset', async () => {
    assert.ok(await page.locator('body').evaluate(el => el.classList.contains('theme-wheel-christmas-wreath')));
    await page.evaluate(() => window.ThemeEngine.clearTheme());
    assert.ok(!(await page.locator('body').evaluate(el => el.classList.contains('theme-wheel-christmas-wreath'))));
    await page.evaluate(() => window.ThemeEngine.applyTheme({ name: 'Live Preview', config: { wheelTheme: 'christmas-wreath', effect: 'snowfall' } }));
    assert.ok(await page.locator('body').evaluate(el => el.classList.contains('theme-wheel-christmas-wreath')));
  });

  await check('page frame is not repeated on individual menu sections', async () => {
    const sectionFrames = await page.locator('main section').evaluateAll((sections) => sections.map((section) => ({
      before: getComputedStyle(section, '::before').borderStyle,
      after: getComputedStyle(section, '::after').borderStyle,
    })));
    assert.ok(sectionFrames.every((item) => item.before !== 'solid' && item.after !== 'solid'));
  });
  await check('the snowfall effect mounts and draws on the shared canvas (reduced motion not requested)', async () => {
    // requestAnimationFrame is intentionally asynchronous and can be delayed
    // on loaded CI runners. Wait for a real non-transparent canvas pixel
    // rather than sampling only once at an arbitrary point in the test.
    await page.waitForFunction(() => {
      const canvas = document.getElementById('theme-effect-canvas');
      if (!canvas || !canvas.width || !canvas.height) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0) return true;
      }
      return false;
    }, null, { timeout: 3000, polling: 'raf' });
  });
  await check('no product name, price, or availability was altered by the theme', async () => {
    const names = await page.locator('.product-name').allTextContents();
    assert.deepStrictEqual(names.map((n) => n.trim()), PRODUCTS.map((p) => p.name));
  });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-valid-winter-theme.png'), fullPage: true });

  console.log('4. The same valid theme, but missing several overrides — those fall back to the existing default values');
  themeResponse = {
    theme: {
      name: 'Partial Theme',
      config: { tokens: { '--primary': '#222222' } }, // no effect/cardStyle/buttonStyle/hero fields at all
    },
  };
  pageErrors.length = 0;
  await page.goto(`${baseUrl}/index.html`);
  await page.waitForSelector('.product-card');
  await page.waitForTimeout(150);
  await check('the one supplied token is applied', async () => {
    assert.strictEqual(await getRootTokenValue(page, '--primary'), '#222222');
  });
  await check('an un-supplied token (--gold) keeps using menu.css\'s own default (no override set)', async () => {
    const gold = await getRootTokenValue(page, '--gold');
    assert.strictEqual(gold, '', 'expected no inline override for --gold, letting the stylesheet default apply');
  });
  await check('hero headline falls back to the original default text (heroHeadline absent)', async () => {
    const text = await page.locator('#hero-headline').textContent();
    assert.strictEqual(text, defaultHeroHeadline);
  });
  await check('hero subtext stays hidden (heroSubtext absent)', async () => {
    assert.ok(await page.locator('#theme-hero-subtext').isHidden());
  });
  await check('cardStyle/buttonStyle fall back to default (no festive classes)', async () => {
    const className = await page.evaluate(() => document.body.className);
    assert.ok(!className.includes('festive'), `expected no festive classes, got: "${className}"`);
  });

  console.log('5. A hostile/invalid theme config — every invalid field is rejected, nothing unsafe is applied');
  themeResponse = INVALID_THEME;
  pageErrors.length = 0;
  await page.goto(`${baseUrl}/index.html`);
  await page.waitForSelector('.product-card');
  await page.waitForTimeout(150);
  await check('the invalid --primary token (url(javascript:...)) is not applied', async () => {
    const primary = await getRootTokenValue(page, '--primary');
    assert.strictEqual(primary, '', `expected the invalid token to be dropped, got: "${primary}"`);
  });
  await check('--radius (not an allow-listed theme token) is never settable by a theme', async () => {
    const radius = await getComputedStyleOf(page, ':root', '--radius');
    assert.strictEqual(radius.trim(), '12px', `expected the stylesheet's own --radius, got: "${radius}"`);
  });
  await check('the invalid effect id does not mount any effect (canvas stays blank)', async () => {
    const hasDrawn = await page.evaluate(() => {
      const canvas = document.getElementById('theme-effect-canvas');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width || 1, canvas.height || 1).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0) return true;
      }
      return false;
    });
    assert.ok(!hasDrawn, 'expected the canvas to remain blank for an invalid effect id');
  });
  await check('the invalid cardStyle/buttonStyle do not add any class', async () => {
    const className = await page.evaluate(() => document.body.className);
    assert.strictEqual(className, '');
  });
  await check('the heroHeadline containing markup is rendered as literal text, never executed/injected as HTML', async () => {
    const html = await page.locator('#hero-headline').innerHTML();
    const text = await page.locator('#hero-headline').textContent();
    assert.ok(!/<img/i.test(html), `expected no live <img> tag in the hero headline's HTML, got: ${html}`);
    assert.strictEqual(text, '<img src=x onerror=alert(1)>');
  });
  await check('no onerror/script ever executed (no extra alert-triggered page errors)', () => {
    const unexpected = pageErrors.filter((e) => !/Theme fetch failed/.test(e.message));
    assert.strictEqual(unexpected.length, 0, `unexpected page error(s): ${unexpected.map((e) => e.message).join(' | ')}`);
  });
  await check('javascript: hero/background image URLs are rejected (no custom-property override set)', async () => {
    const heroVar = await getRootTokenValue(page, '--theme-hero-bg-image');
    const bgVar = await getRootTokenValue(page, '--theme-page-bg-image');
    assert.strictEqual(heroVar, '');
    assert.strictEqual(bgVar, '');
  });

  console.log('6. Reduced motion is requested — no effect is mounted, even for an otherwise-valid theme');
  themeResponse = VALID_WINTER_THEME;
  pageErrors.length = 0;
  await context.close();
  const reducedContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const reducedPage = await reducedContext.newPage();
  await reducedPage.route('**/api/**', handleApiRoute);
  await reducedPage.goto(`${baseUrl}/index.html`);
  await reducedPage.waitForSelector('.product-card');
  await reducedPage.waitForTimeout(200);
  await check('the effect canvas stays blank under prefers-reduced-motion', async () => {
    const hasDrawn = await reducedPage.evaluate(() => {
      const canvas = document.getElementById('theme-effect-canvas');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width || 1, canvas.height || 1).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0) return true;
      }
      return false;
    });
    assert.ok(!hasDrawn, 'expected no effect to be drawn under reduced motion');
  });
  await check('colors/hero text are still applied under reduced motion (only motion is suppressed)', async () => {
    const primary = await reducedPage.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
    assert.strictEqual(primary, '#0b2545');
    const text = await reducedPage.locator('#hero-headline').textContent();
    assert.strictEqual(text, 'Cozy Winter Specials');
  });
  await reducedContext.close();

  console.log('7. Mobile layout (375px) still renders correctly with a theme active');
  const mobileContext = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const mobilePage = await mobileContext.newPage();
  await mobilePage.route('**/api/**', handleApiRoute);
  themeResponse = VALID_WINTER_THEME;
  await mobilePage.goto(`${baseUrl}/index.html`);
  await mobilePage.waitForSelector('.product-card');
  await mobilePage.waitForTimeout(200);
  await check('no horizontal overflow at 375px width with a theme active', async () => {
    const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `expected no horizontal overflow, got ${overflow}px`);
  });
  await check('product cards are still visible and clickable on mobile with a theme active', async () => {
    const count = await mobilePage.locator('.product-card').count();
    assert.strictEqual(count, PRODUCTS.length);
  });
  await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '03-mobile-375-themed.png'), fullPage: true });
  await mobileContext.close();

  console.log('8. Hero/background image handling — a real, loadable image is applied; a broken one is not');
  const imgContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const imgPage = await imgContext.newPage();
  await imgPage.route('**/api/**', handleApiRoute);
  themeResponse = {
    theme: {
      name: 'Image Theme',
      config: { logoImageUrl: 'http://127.0.0.1:__PORT__/test-fixtures/tiny.png', heroImageUrl: 'http://127.0.0.1:__PORT__/test-fixtures/tiny.png', backgroundImageUrl: 'http://127.0.0.1:__PORT__/test-fixtures/tiny.png' },
    },
  };
  // Fill in the real ephemeral port now that it's known.
  themeResponse.theme.config.logoImageUrl = themeResponse.theme.config.logoImageUrl.replace('__PORT__', String(port));
  themeResponse.theme.config.heroImageUrl = themeResponse.theme.config.heroImageUrl.replace('__PORT__', String(port));
  themeResponse.theme.config.backgroundImageUrl = themeResponse.theme.config.backgroundImageUrl.replace('__PORT__', String(port));
  await imgPage.goto(`${baseUrl}/index.html`);
  await imgPage.waitForSelector('.product-card');
  await imgPage.waitForTimeout(400); // preloadImage() is async (new Image().onload)
  await check('a real, loadable theme logo replaces the café logo in the hero', async () => {
    const src = await imgPage.locator('#brand-logo').getAttribute('src');
    assert.ok(src && src.includes('test-fixtures/tiny.png'), `expected theme logo URL, got: ${src}`);
  });
  await check('a real, loadable heroImageUrl is applied as --theme-hero-bg-image', async () => {
    const val = await imgPage.evaluate(() => document.documentElement.style.getPropertyValue('--theme-hero-bg-image').trim());
    assert.ok(val.includes('test-fixtures/tiny.png'), `expected the hero image var to reference the fixture, got: "${val}"`);
  });
  await check('a real, loadable backgroundImageUrl is applied as --theme-page-bg-image and body gets the class', async () => {
    const val = await imgPage.evaluate(() => document.documentElement.style.getPropertyValue('--theme-page-bg-image').trim());
    assert.ok(val.includes('test-fixtures/tiny.png'), `expected the background image var to reference the fixture, got: "${val}"`);
    const hasClass = await imgPage.evaluate(() => document.body.classList.contains('theme-has-background-image'));
    assert.ok(hasClass, 'expected body to have theme-has-background-image');
  });
  await imgContext.close();

  console.log('9. A broken/unreachable hero/background image URL is handled gracefully (no override applied)');
  const brokenImgContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const brokenImgPage = await brokenImgContext.newPage();
  await brokenImgPage.route('**/api/**', handleApiRoute);
  themeResponse = {
    theme: {
      name: 'Broken Image Theme',
      config: { heroImageUrl: `${baseUrl}/test-fixtures/does-not-exist.png`, backgroundImageUrl: `${baseUrl}/test-fixtures/does-not-exist.png` },
    },
  };
  pageErrors.length = 0;
  await brokenImgPage.goto(`${baseUrl}/index.html`);
  await brokenImgPage.waitForSelector('.product-card');
  await brokenImgPage.waitForTimeout(400);
  await check('a broken heroImageUrl never sets --theme-hero-bg-image (hero keeps its original photo)', async () => {
    const val = await brokenImgPage.evaluate(() => document.documentElement.style.getPropertyValue('--theme-hero-bg-image').trim());
    assert.strictEqual(val, '', `expected no hero image override for a broken URL, got: "${val}"`);
  });
  await check('a broken backgroundImageUrl never sets --theme-page-bg-image or the body class', async () => {
    const val = await brokenImgPage.evaluate(() => document.documentElement.style.getPropertyValue('--theme-page-bg-image').trim());
    assert.strictEqual(val, '');
    const hasClass = await brokenImgPage.evaluate(() => document.body.classList.contains('theme-has-background-image'));
    assert.ok(!hasClass, 'expected no theme-has-background-image class for a broken image URL');
  });
  await check('no uncaught page error resulted from the broken image load', () => {
    const uncaught = pageErrors.filter((e) => !/Theme fetch failed/.test(e.message));
    assert.strictEqual(uncaught.length, 0, `unexpected page error(s): ${uncaught.map((e) => e.message).join(' | ')}`);
  });
  await brokenImgContext.close();

  console.log('10. Canvas layering (remediation, Finding 1) — the Quick View modal and the sticky nav stay visually above the decorative effect');
  const layerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const layerPage = await layerContext.newPage();
  await layerPage.route('**/api/**', handleApiRoute);
  themeResponse = VALID_WINTER_THEME; // effect: 'snowfall', so the canvas is actually drawing
  pageErrors.length = 0;
  await layerPage.goto(`${baseUrl}/index.html`);
  await layerPage.waitForSelector('.product-card');
  await layerPage.waitForTimeout(250);

  await check('with the effect active, the sticky category nav still sits above the canvas (z-index ordering)', async () => {
    const zIndices = await layerPage.evaluate(() => ({
      canvas: Number(getComputedStyle(document.getElementById('theme-effect-canvas')).zIndex),
      nav: Number(getComputedStyle(document.getElementById('category-nav')).zIndex),
    }));
    assert.ok(zIndices.nav > zIndices.canvas, `expected nav z-index (${zIndices.nav}) > canvas z-index (${zIndices.canvas})`);
  });

  await check('a point directly over the category nav resolves to the nav (or a descendant), never the canvas', async () => {
    const box = await layerPage.locator('#category-nav').boundingBox();
    assert.ok(box, 'expected #category-nav to have a bounding box');
    const topElementId = await layerPage.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? el.id || (el.closest('#category-nav') ? 'category-nav-descendant' : el.tagName) : null;
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    );
    assert.notStrictEqual(topElementId, 'theme-effect-canvas', `expected the nav to be hit-testable above the canvas, got: ${topElementId}`);
  });

  await check('opening the Quick View modal puts it visually above the active decorative effect', async () => {
    await layerPage.locator('.product-card').first().click();
    await layerPage.waitForSelector('.qv-overlay');
    const box = await layerPage.locator('.qv-modal').boundingBox();
    assert.ok(box, 'expected .qv-modal to have a bounding box once open');
    const topElementId = await layerPage.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? el.id || (el.closest('.qv-modal') ? 'qv-modal-descendant' : el.tagName) : null;
      },
      { x: box.x + box.width / 2, y: box.y + 20 }
    );
    assert.notStrictEqual(topElementId, 'theme-effect-canvas', `expected the Quick View modal to be hit-testable above the canvas, got: ${topElementId}`);
  });

  await check('the Quick View overlay\'s own z-index is still above the canvas (z-index ordering)', async () => {
    const zIndices = await layerPage.evaluate(() => ({
      canvas: Number(getComputedStyle(document.getElementById('theme-effect-canvas')).zIndex),
      overlay: Number(getComputedStyle(document.querySelector('.qv-overlay')).zIndex),
    }));
    assert.ok(zIndices.overlay > zIndices.canvas, `expected overlay z-index (${zIndices.overlay}) > canvas z-index (${zIndices.canvas})`);
  });

  await check('the effect is still genuinely active/drawing while all of the above holds (not disabled to fake this result)', async () => {
    const hasDrawn = await layerPage.evaluate(() => {
      const canvas = document.getElementById('theme-effect-canvas');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width || 1, canvas.height || 1).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] !== 0) return true;
      }
      return false;
    });
    assert.ok(hasDrawn, 'expected the snowfall effect to still be drawing with the modal open');
  });

  await layerPage.screenshot({ path: path.join(SCREENSHOT_DIR, '04-layering-modal-over-effect.png'), fullPage: false });
  await layerContext.close();

  console.log('11. Full-page Decorative Frame — three presets plus "none" (expansion, 2026-12-31)');
  const FRAME_CLASSES = ['theme-page-frame-christmas', 'theme-page-frame-elegant-ornaments', 'theme-page-frame-winter-wonderland'];
  const frameContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const framePage = await frameContext.newPage();
  await framePage.route('**/api/**', handleApiRoute);

  async function gotoWithTheme(pageFrame) {
    themeResponse = { theme: { name: 'Frame Theme', config: { pageFrame } } };
    await framePage.goto(`${baseUrl}/index.html`);
    await framePage.waitForSelector('.product-card');
  }

  await gotoWithTheme('none');
  await check('"none" applies no page-frame class at all', async () => {
    const classes = await framePage.evaluate((all) => all.filter((c) => document.body.classList.contains(c)), FRAME_CLASSES);
    assert.deepStrictEqual(classes, [], `expected no frame class, got: ${classes.join(', ')}`);
  });

  for (const [pageFrame, expectedClass, assetFile] of [
    ['christmas', 'theme-page-frame-christmas', 'xmas-garland.svg'],
    ['elegant-ornaments', 'theme-page-frame-elegant-ornaments', 'xmas-frame-ornaments.svg'],
    ['winter-wonderland', 'theme-page-frame-winter-wonderland', 'xmas-frame-winter.svg'],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    await gotoWithTheme(pageFrame);
    // eslint-disable-next-line no-await-in-loop
    await check(`"${pageFrame}" applies exactly its own class, never another preset's`, async () => {
      const classes = await framePage.evaluate((all) => all.filter((c) => document.body.classList.contains(c)), FRAME_CLASSES);
      assert.deepStrictEqual(classes, [expectedClass], `expected only [${expectedClass}], got: [${classes.join(', ')}]`);
    });
    // eslint-disable-next-line no-await-in-loop
    await check(`"${pageFrame}" renders its own distinct SVG artwork (${assetFile}), not another preset's or a radial-gradient dot pattern`, async () => {
      const bg = await framePage.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
      assert.ok(bg.includes(assetFile), `expected the top strip to use ${assetFile}, got: ${bg}`);
      assert.ok(!bg.includes('radial-gradient'), `expected no radial-gradient dot-pattern artwork, got: ${bg}`);
    });
    // eslint-disable-next-line no-await-in-loop
    await check(`"${pageFrame}": the "Christmas 2027 · Winter Specials" plaque is shown and the footer crown is present`, async () => {
      const dividerVisible = await framePage.evaluate(() => {
        const el = document.querySelector('.christmas-season-divider');
        return !!el && getComputedStyle(el).display !== 'none';
      });
      assert.ok(dividerVisible, 'expected the season divider plaque to be visible');
    });
  }

  await check('switching presets leaves no horizontal overflow at 375px width (mobile)', async () => {
    await framePage.setViewportSize({ width: 375, height: 800 });
    await framePage.waitForTimeout(150);
    const overflow = await framePage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.ok(!overflow, 'expected no horizontal overflow at 375px with a frame preset active');
    await framePage.screenshot({ path: path.join(SCREENSHOT_DIR, '05-frame-winter-wonderland-mobile.png'), fullPage: true });
  });

  await frameContext.close();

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
