# Restore Button Fix Report

## Issue
Restore buttons were visible in the Archived filters, but clicking them did not restore Products, Categories, or Add-ons.

## Root cause
All three dashboard view handlers called `withButtonLock(btn, ...)` without defining `btn` in the Restore click handler. This raised a `ReferenceError` before the API request could run.

## Changes
Updated:
- `public/js/views/products.js`
- `public/js/views/categories.js`
- `public/js/views/addons.js`

Each Restore handler now captures the clicked button synchronously using `const btn = e.currentTarget` before calling `withButtonLock`. The existing API calls, success messages, and reload behavior are unchanged.

## Validation
- `node --check public/js/views/products.js` — passed
- `node --check public/js/views/categories.js` — passed
- `node --check public/js/views/addons.js` — passed
- Full Jest / Playwright suites were not run as part of this focused patch.

## Manual verification requested
For each Products, Categories, and Add-ons:
1. Open the Archived filter.
2. Click Restore.
3. Confirm the item disappears from Archived and appears under Active.
4. Confirm it is visible/available to the public menu as appropriate to its other visibility settings.
