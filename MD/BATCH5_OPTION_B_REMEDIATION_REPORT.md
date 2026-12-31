# Batch 5 — Option B Remediation Report

## Scope

Implemented the parent-relayed public menu snapshot approach. The preview iframe remains `sandbox="allow-scripts"` without `allow-same-origin`. No server CORS policy or public API route was changed.

## Implementation

1. `public/js/views/themes.js`
   - Added `fetchLivePreviewMenuSnapshot()`.
   - Dashboard fetches the existing public read-only endpoints: settings, categories, products, and top sellers.
   - Top Sellers remains a non-blocking enhancement and falls back to an empty list if that endpoint fails.
   - The snapshot contains only `{ settings, categories, products, topSellers }`.

2. `public/js/themeLivePreview.js`
   - Waits for the iframe READY handshake and transferred private MessagePort.
   - Fetches the snapshot in the parent and sends it as `preview:menu-data` over the MessagePort.
   - Validates the snapshot before transfer.
   - Applies a 10-second snapshot timeout and ignores stale responses after reload/destroy using generation/session checks.
   - Sends theme updates only after the snapshot has been transferred.

3. `public/js/themePreviewProtocol.js`
   - Added the `preview:menu-data` message type and parent-to-iframe direction.
   - Added strict snapshot shape checks, collection count limits, and a 5 MB serialized size limit.
   - Retains strict session ID and message-envelope validation.

4. `public/js/themePreviewReceiver.js`
   - Receives and validates the menu snapshot over the private MessagePort.
   - Exposes a promise for `menu.js` to await before rendering.
   - Rejects the pending snapshot promise during teardown if the session ends before data arrives.

5. `public/js/menu.js`
   - In preview mode, waits for the transferred snapshot and does not call any `/api/menu/*` endpoint.
   - Normal public menu behavior remains unchanged outside preview mode.

6. Tests and documentation
   - Updated `tests/unit/themePreviewProtocol.test.js` for session IDs, snapshot validation, message direction, and opaque-origin trust checks.
   - Updated `tests/browser/themeLivePreview.spec.js` to verify parent-side public API fetches, rendering from the relayed snapshot, and zero public menu API requests from the iframe.
   - Updated README instructions and architecture description.

## Verification performed

- `node --check` passed for every JavaScript file in the extracted project.
- Protocol smoke checks: 7/7 passed.
- Confirmed no server CORS changes were made.

## Verification not performed

- Jest and Playwright browser suites were not run. `npm ci` timed out in this environment; the Playwright package was consequently unavailable. The available runtime is Node v22.16.0, while this project declares Node 24.x or 26.x. Therefore this report does not claim the full test suites passed.
- A real browser run on the supported Node version is still required before Batch 5 can be approved.

## Changed files

- `public/js/views/themes.js`
- `public/js/themeLivePreview.js`
- `public/js/themePreviewProtocol.js`
- `public/js/themePreviewReceiver.js`
- `public/js/menu.js`
- `tests/unit/themePreviewProtocol.test.js`
- `tests/browser/themeLivePreview.spec.js`
- `README.md`

No deployment, GitHub push, or Batch 6 work was performed.
