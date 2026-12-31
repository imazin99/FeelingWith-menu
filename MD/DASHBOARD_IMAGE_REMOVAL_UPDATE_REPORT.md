# Dashboard Image Removal — Update Report

## Scope
Applied to the latest supplied project archive (the Batch 6 Remove Image Fix version).

## Changes

### Categories
- Fixed the existing Remove button handler by capturing its button element before awaiting the confirmation dialog. This prevents `event.currentTarget` from becoming null before `withButtonLock()` runs.
- Existing category DELETE API and storage cleanup behavior are retained.

### Products
- Added a conditional **Remove Image** button beside Upload / Replace in the product edit modal (shown only when an image exists).
- Added `Api.removeProductImage()` and `DELETE /api/admin/products/:id/image`.
- The backend clears `imageUrl` and `imageKey` and saves the product before attempting best-effort storage cleanup.
- Repeated removal is a safe no-op; missing product returns 404.
- Added an integration test for successful removal, storage cleanup, and repeated removal.

### Café Logo (Settings)
- Added a conditional **Remove Logo** button beside Upload / Replace Logo.
- Added `Api.removeLogo()` and `DELETE /api/admin/settings/logo`.
- The backend clears `logoUrl` and `logoKey` before best-effort storage cleanup.
- Added an integration test for removal and idempotency.

### Themes
- Existing Hero and Background image removal controls and APIs remain unchanged.

## Verification
- `node --check` passed for all 10 modified JavaScript files.
- Jest / Playwright were not run in this environment: available Node is v22.16.0, while `package.json` requires Node 24.x or 26.x.
- The integration tests were added but require execution in the project's supported Node environment.

## Manual verification still required
1. Edit a category, remove its image, confirm the dialog, and verify the image disappears.
2. Edit a product with an image, remove it, and verify the public menu falls back to its no-image appearance.
3. Remove the café logo from Settings and verify the public header uses its default branding behavior.
4. Confirm category/product/theme/logo uploads and replacements still work.

This update does not change Batch 6 approval status or claim full test-suite success. Re-run `npm test` and `npm run test:browser:all` on Node 24 or 26 before considering this follow-up fully verified.
