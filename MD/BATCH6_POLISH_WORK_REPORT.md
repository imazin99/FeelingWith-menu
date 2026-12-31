# Batch 6 — Polish & Final Review (work in progress)

## Implemented in this pass

- Added authenticated admin API routes:
  - `DELETE /api/admin/themes/:id/hero-image`
  - `DELETE /api/admin/themes/:id/background-image`
- The controller clears the corresponding URL and storage-key fields and saves the theme first.
- After a successful database save, it best-effort deletes the previous stored image. A storage deletion failure is logged and does not falsely report that the already-saved database change failed.
- Added `Remove Image` controls to the Theme edit modal, shown only when the corresponding image exists.
- Added a confirmation step before removal; successful removal closes/reloads the editor and refreshes the theme library.
- Added integration coverage for hero/background removal, preservation of the other image, idempotent empty-slot removal, and missing-theme handling.
- Updated the dashboard browser harness mock and added a UI flow for removing a Hero image.

## Checks performed in this environment

- `node --check` passed for all 126 JavaScript files in the extracted project.
- Full Jest and Playwright suites were not run in this environment: the available runtime is Node 22.16.0, while `package.json` requires Node 24.x or 26.x, and dependencies are not installed in this runtime.

## Remaining verification before Batch 6 approval

- Run `npm test` and `npm run test:browser:all` under the supported Node version.
- Run `npm run test:integration` in an environment where the MongoDB replica-set binary can be downloaded or is already available.
- Manually verify removing both Hero and Background images in the Dashboard and confirm the Live Preview reflects the removal after reopening.
- Complete the final security/regression review and record actual test counts.

Batch 6 is not marked approved by this report.
