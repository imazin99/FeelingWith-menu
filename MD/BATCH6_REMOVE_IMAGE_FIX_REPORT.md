# Batch 6 — Remove Image Fix

## Root cause
Both Hero and Background remove handlers awaited `confirmAction()` and then passed `e.currentTarget` to `withButtonLock()`. After the `await`, the DOM event's `currentTarget` is no longer available and evaluates to `null`. `withButtonLock()` then throws while reading `button.disabled`, so the DELETE API request is never sent.

## Changes
- Capture the clicked button synchronously before awaiting confirmation, then pass the captured element to `withButtonLock()`.
- Applied the same correction to Hero and Background remove handlers.
- Extended the dashboard browser harness to cover Background image upload and removal in addition to the existing Hero removal scenario.

## 404 image requests
The `/uploads/<uuid>.jpg` 404s are a separate issue from the click-handler exception. They mean the browser is trying to load image URLs whose files are not present in the currently running local server's configured upload directory (`LOCAL_UPLOAD_DIR`, default `uploads`). This commonly occurs if the MongoDB records were retained but the local `uploads/` files were not carried over when the project folder/ZIP was moved. The DELETE API can still clear the database references once the handler is fixed; missing local files are treated as already absent by the local storage provider's delete implementation.

Do not manually delete database records or change image URLs to hide the 404s. If the images are expected to remain, restore the corresponding files to the configured upload directory. If they are no longer needed, use Remove Image after applying this fix.

## Verification
- `node --check public/js/views/themes.js`: passed.
- `node --check tests/browser/themeDashboard.spec.js`: passed.
- Jest/Playwright were not run in this environment (Node 22 is installed; project engine requires Node 24 or 26). Run `npm run test:browser` and `npm test` on a supported Node version before accepting the fix.
