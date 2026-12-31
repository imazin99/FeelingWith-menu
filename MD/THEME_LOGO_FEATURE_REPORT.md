# Theme-specific Logo — Implementation Report

## Scope
Added an optional logo image per seasonal theme. The feature is managed from the Theme editor and uses the existing secure theme-image storage pipeline.

## Changes
- Added `logoImageUrl` and `logoImageKey` to the Theme config schema.
- Added authenticated/CSRF-protected admin endpoints:
  - `POST /api/admin/themes/:id/logo-image`
  - `DELETE /api/admin/themes/:id/logo-image`
- Reused the existing upload/replace/clear helper, including image magic-byte validation, storage cleanup after successful persistence, and best-effort deletion of replaced/removed files.
- Added a Theme Logo control to the New Theme form. If a logo is selected, it uploads automatically after the Theme document is created.
- Added Upload / Replace Logo and Remove Logo controls to the existing Theme editor.
- Removing the theme logo restores the café's configured default logo.
- Added `logoImageUrl` to the public theme allow-listed serializer and frontend theme sanitizer.
- ThemeEngine applies the theme logo to the public hero brand logo and restores the café logo when the theme is cleared or has no custom logo.
- The theme preview receives the same `logoImageUrl` through the existing sanitized theme config.

## Tests added/updated
- Unit: accepts a valid `logoImageUrl` in sanitized theme config.
- Integration: uploads, replaces, and removes a theme logo; verifies storage cleanup.
- Integration: public theme serializer includes `logoImageUrl`.
- Browser dashboard: selects a logo during theme creation, verifies automatic upload, and tests edit-time upload/removal.
- Browser public theme: verifies a valid active theme logo replaces the café logo.

## Static validation
`node --check` passed for all 14 changed JavaScript files (including test files).

## Not run
Jest and Playwright were not run in this environment. Available Node.js is v22.16.0; this project expects Node.js 24 or 26, and dependencies are not installed in this workspace. No claim is made that runtime tests passed.

## Manual verification requested
1. Create a new theme and select a logo in the Theme Logo field before clicking Create Theme.
2. Confirm the theme is created and the logo upload completes.
3. Reopen Edit and confirm the logo preview and Remove Logo button are present.
4. Remove the logo and confirm the café default logo is restored on the public menu when this theme is active.
5. Re-upload/replace the logo and verify the new logo is applied.
