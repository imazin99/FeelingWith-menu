# Archive Filter Visibility Fix

## Problem
Archived products disappeared from the Products dashboard because the admin products list endpoint excluded archived records by default. Categories and Add-ons were returned by their admin endpoints, but their dashboard pages did not provide archive-status filters, so archived records were not discoverable through a dedicated view.

## Changes
- Admin `GET /api/admin/products` now returns active and archived products by default; explicit `?isArchived=true|false` filtering remains supported. Public menu endpoints are unchanged and continue to exclude archived records.
- Added Active / Archived / All filters to Categories and Add-ons dashboard pages.
- Products keeps its existing Active / Archived / All filter and now receives archived records from the admin API, allowing the existing client-side filter to work.
- Fixed restore handlers in Products, Categories, and Add-ons to capture `event.currentTarget` before passing it to `withButtonLock`, avoiding a null/undefined button reference.
- Added an integration regression test proving the products admin list includes archived items and the explicit archived filter returns only archived products.

## Validation performed
- `node --check` passed for all four modified JavaScript files and the modified integration test.
- Jest / integration / Playwright were not run in this environment. Run `npm test` and `npm run test:integration` on the project's supported Node.js version, then `npm run test:browser:all`.

## Expected behavior
- Archive remains a soft-archive (`isArchived: true`), not a delete.
- Archived items disappear from the public menu but remain stored and visible under the dashboard's Archived filter.
- Restore sets `isArchived: false` and returns the item to the Active filter.
