# Feeling With Menu — Final Enhancements Report

Date: 2026-12-31
Source: `FeelingWith-Theme-Logo-Feature.zip`

## Implemented

### 1. Social link validation
- Added a shared server-side validator for Instagram, Facebook, TikTok and Website.
- Accepts only absolute HTTP/HTTPS URLs, rejects unsupported keys, malformed values, credentials in URLs and values longer than 500 characters.
- Blank values remain allowed so a link can be cleared.
- Public settings serialization independently filters legacy/invalid stored values before the public menu renders them as external links.
- Settings inputs now use URL types and show full-URL examples.

### 2. Security headers
- Added centralized response headers: CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` and production HSTS.
- CSP permits same-origin scripts only, existing inline style attributes, same-origin API calls, HTTPS/data images and same-origin framing.
- Important compatibility exception: CSP is omitted only for `/?themePreview=1`. That iframe deliberately has an opaque origin (`sandbox="allow-scripts"` without `allow-same-origin`), and a `'self'` script source can fail to match its own scripts in that context. The iframe remains sandboxed, receives no CORS relaxation, and the parent page's CSP limits frame sources to self. Other security headers still apply to the preview response.

### 3. Image fallbacks
- Added a shared image error handler to the public menu, dashboard and login page.
- Broken image URLs switch once to a local placeholder SVG; a data flag prevents error loops.
- This covers logos, product/category images, theme previews and other `<img>` elements without adding inline event handlers.

### 4. Backup & Export
- Added authenticated `GET /api/admin/backup/export?format=json` for all categories, products, add-ons, settings and themes, including archived records and their ordering/configuration data.
- Added `format=csv` for product spreadsheet export, with CSV quoting and formula-injection neutralization.
- Added both download actions to Dashboard → Settings.
- User records, password hashes, session data and environment secrets are excluded.
- Image binaries are not embedded; image URLs and storage keys are retained. This is a data export, not an automated restore/import feature. Downloaded backups should be stored securely.

## Files added
- `src/utils/socialUrl.js`
- `src/middleware/securityHeaders.js`
- `src/controllers/adminBackupController.js`
- `src/routes/adminBackupRoutes.js`
- `public/js/imageFallbacks.js`
- `public/images/image-placeholder.svg`
- `tests/unit/socialUrl.test.js`
- `tests/unit/adminBackupController.test.js`
- `tests/integration/adminBackup.test.js`

## Files updated
- `src/app.js`
- `src/routes/adminRoutes.js`
- `src/controllers/adminSettingsController.js`
- `src/controllers/publicMenuController.js`
- `public/js/views/settings.js`
- `public/index.html`
- `public/dashboard.html`
- `public/login.html`
- `public/css/menu.css`
- `public/css/main.css`
- `tests/integration/adminSettings.test.js`
- `README.md`

## Verification
- `node --check` passed for every JavaScript file under `src`, `public/js` and `tests`.
- Direct social URL smoke checks: 4/4 passed.
- Added Jest unit tests for URL validation/sanitization and CSV formula-injection handling.
- Added integration tests for authenticated backup exports, JSON collection coverage, CSV export, social URL rejection, response headers and the opaque-origin preview CSP exception.
- Full Jest/Playwright suites were **not run** in this environment. `npm ci --ignore-scripts --no-audit --no-fund` timed out after 120 seconds; only a partial `node_modules` directory was created. Runtime is Node v22.16.0 while the project declares Node 24.x or 26.x. No test pass is claimed for the new suites.

## Review notes / boundaries
- No import/restore endpoint was added; automatic restore would require conflict handling, schema-version migration and image asset reconciliation.
- No database schema changes were made.
- No CORS changes were made.
- No user/authentication records are part of the exported backup.
- Before production release, run `npm ci`, `npm test`, `npm run test:integration`, and `npm run test:browser:all` under Node 24 or 26, then manually test Dashboard downloads, public social links, broken-image fallback and Live Preview.
