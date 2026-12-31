# Product Image Remove Button Fix

## Root cause
The product edit modal already had a `#pf-image-remove-btn` event handler and the API client already exposed `Api.removeProductImage()`, but the product image form markup did not render the button. As a result, `querySelector()` returned `null` and no Remove control was visible.

## Change
- Added a `Remove Image` button beside `Upload / Replace` in the product edit modal.
- The button is rendered only when the product currently has an `imageUrl`.
- Reused the existing confirmation, button-lock, DELETE API request, success toast, and product-list refresh handler. No duplicate deletion logic or backend changes were introduced.

## Validation
- `node --check public/js/views/products.js`: passed.
- Full Jest/Playwright suites were not run as part of this focused markup fix.
- Manual Dashboard verification is still required: edit a product that has an image, confirm the button appears, remove the image, and confirm the product returns to the no-image placeholder.
