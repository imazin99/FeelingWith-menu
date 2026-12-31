const Category = require('../models/Category');
const Product = require('../models/Product');
const Settings = require('../models/Settings');
const Theme = require('../models/Theme');
const { resolveActiveTheme } = require('../services/themeResolver');
const { isValidTokenKey, isValidColorLiteral } = require('../config/themeTokens');
const asyncHandler = require('../utils/asyncHandler');
const { sanitizeSocialLinks } = require('../utils/socialUrl');

// Architecture doc, section 1 & 7: public API rules.
// - Hidden (isVisible:false) or archived (isArchived:true) categories and
//   products are excluded entirely.
// - A visible, available-or-not product IS returned; isAvailable:false just
//   gets flagged for a "Sold Out" badge, never hidden.
// - A hidden/archived category cascades to exclude all of its products,
//   regardless of each product's own flags.
// - Add-ons follow the identical rule to products (confirmed): hidden
//   add-ons are left out of the populated list entirely; unavailable-but-
//   visible ones are included and flagged.

const PUBLIC_CATEGORY_FILTER = { isVisible: true, isArchived: false };
const PUBLIC_PRODUCT_FILTER = { isVisible: true, isArchived: false };
const PUBLIC_ADDON_FILTER = { isVisible: true, isArchived: false };

function serializeCategory(category) {
  return {
    id: category._id,
    name: category.name,
    displayOrder: category.displayOrder,
    // imageUrl only — imageKey is an internal storage reference (local
    // filename or Cloudinary public_id), never exposed publicly, same
    // rule as Product.imageKey and Settings.logoKey.
    imageUrl: category.imageUrl,
  };
}

function serializeAddOn(addOn) {
  return {
    id: addOn._id,
    name: addOn.name,
    price: addOn.price,
    isAvailable: addOn.isAvailable,
  };
}

function serializeProduct(product) {
  return {
    id: product._id,
    name: product.name,
    description: product.description,
    imageUrl: product.imageUrl,
    price: product.price,
    categoryId: product.categoryId,
    isAvailable: product.isAvailable, // never filtered out — only flagged
    displayOrder: product.displayOrder,
    // Pricing decision (approved, code review round 2 — fix #6): each
    // variant carries its own independent `price`, not a modifier added to
    // the product's (in this case absent) base price.
    variants: product.variants.map((v) => ({
      id: v._id,
      name: v.name,
      price: v.price,
      isAvailable: v.isAvailable,
    })),
    addOns: (product.addOnIds || [])
      // addOnIds is populated with full AddOn docs by the route handler;
      // a hidden/archived one was already excluded by the populate match,
      // so nothing further to filter here besides a defensive null-check
      // (an add-on deleted outright — never done in this API, but possible
      // via direct DB access — would populate as null).
      .filter(Boolean)
      .map(serializeAddOn),
  };
}

// GET /api/menu/categories
const getCategories = asyncHandler(async (req, res) => {
  const categories = await Category.find(PUBLIC_CATEGORY_FILTER).sort({ displayOrder: 1 });
  res.json({ categories: categories.map(serializeCategory) });
});

// GET /api/menu/products?category=<id>
const getProducts = asyncHandler(async (req, res) => {
  const { category } = req.query;

  // Category-visibility cascade: find the set of publicly-visible category
  // ids first, then only return products in that set — this is what keeps
  // a hidden/archived category's products out regardless of their own
  // flags (architecture doc, section 7).
  const visibleCategoryFilter = category
    ? { ...PUBLIC_CATEGORY_FILTER, _id: category }
    : PUBLIC_CATEGORY_FILTER;
  const visibleCategories = await Category.find(visibleCategoryFilter).select('_id');
  const visibleCategoryIds = visibleCategories.map((c) => c._id);

  if (visibleCategoryIds.length === 0) {
    return res.json({ products: [] });
  }

  const products = await Product.find({
    ...PUBLIC_PRODUCT_FILTER,
    categoryId: { $in: visibleCategoryIds },
  })
    .sort({ displayOrder: 1 })
    .populate({ path: 'addOnIds', match: PUBLIC_ADDON_FILTER });

  res.json({ products: products.map(serializeProduct) });
});

// GET /api/menu/top-sellers
//
// Manually-curated "Top Sellers" (owner-approved enhancement): purely a
// reflection of each product's admin-set `isTopSeller`/`topSellerOrder`
// fields — nothing here is computed from sales/order history (this app
// has no ordering system). Same visibility rules as getProducts: the
// category-visibility cascade (a hidden/archived category excludes its
// products regardless of their own flags) and the "unavailable is
// flagged, not hidden" rule both apply identically, since this reuses the
// exact same PUBLIC_PRODUCT_FILTER/PUBLIC_CATEGORY_FILTER constants.
const getTopSellers = asyncHandler(async (req, res) => {
  const visibleCategories = await Category.find(PUBLIC_CATEGORY_FILTER).select('_id');
  const visibleCategoryIds = visibleCategories.map((c) => c._id);

  if (visibleCategoryIds.length === 0) {
    return res.json({ products: [] });
  }

  const products = await Product.find({
    ...PUBLIC_PRODUCT_FILTER,
    isTopSeller: true,
    categoryId: { $in: visibleCategoryIds },
  })
    .sort({ topSellerOrder: 1 })
    .populate({ path: 'addOnIds', match: PUBLIC_ADDON_FILTER });

  res.json({ products: products.map(serializeProduct) });
});

// Code review fix #5: the approved Phase 01 document lists café name,
// tagline, logo, contact information, social links, language and RTL
// setting as public-facing (the public website needs them to render its
// header/footer/chrome), but no public route for them existed — only the
// admin-authenticated GET /api/admin/settings did. This is a read-only
// public endpoint exposing exactly that whitelist and nothing else:
// explicitly NOT `logoKey` (an internal storage reference, not a URL —
// architecture doc, section 5, "never exposed"), not `_id`/timestamps, and
// not any deferred/future field, even if one is ever added to the Settings
// schema without this list being revisited.
function serializePublicSettings(settings) {
  return {
    cafeName: settings.cafeName,
    tagline: settings.tagline,
    logoUrl: settings.logoUrl,
    contact: {
      phone: settings.contact?.phone,
      email: settings.contact?.email,
      address: settings.contact?.address,
    },
    // Re-validate legacy/tampered persisted values at the public boundary;
    // only absolute HTTP(S) links are ever rendered as external anchors.
    socialLinks: sanitizeSocialLinks(settings.socialLinks),
    language: settings.language,
    isRtl: settings.isRtl,
  };
}

// GET /api/menu/settings
//
// Final review fix #1: strictly read-only. `Settings.getPublicSingleton()`
// never creates or persists a document — if the singleton doesn't exist
// yet, it returns safe, in-memory schema defaults instead (see
// src/models/Settings.js). Admin-side initialization-on-first-access
// (Settings.getSingleton(), used by the authenticated admin routes) is a
// deliberately separate code path from this one.
const getPublicSettings = asyncHandler(async (req, res) => {
  const settings = await Settings.getPublicSingleton();
  res.json({ settings: serializePublicSettings(settings) });
});

// Batch 4 — Public Theme Application.
//
// GET /api/menu/theme did not previously exist anywhere in this codebase
// (confirmed by reading this file and src/routes/publicMenuRoutes.js
// before writing this — Batch 2 and Batch 3 were both explicitly scoped
// to exclude it). The Phase 01 architecture report, Section 4, specifies
// it as "Public: GET /api/menu/theme — runs resolveActiveTheme, returns a
// whitelist-serialized theme config or { theme: null }", so this is that
// endpoint, built to the already-approved contract rather than an
// invented addition — not a new admin endpoint, not a schema change, and
// not a deviation from the approved architecture.
//
// Whitelist mirrors serializePublicSettings()'s approach above: only the
// fields the public menu actually needs to render are exposed. Explicitly
// EXCLUDED, same as every other public serializer in this file excludes
// internal storage keys: `_id`, `slug`, `archived`, `activation` (mode /
// manuallyActivatedAt), `schedule` (startAt / endAt / timezone),
// `heroImageKey`, `backgroundImageKey`, and all Mongoose timestamps/__v —
// none of this is needed by, or safe to expose to, an unauthenticated
// customer.
function serializePublicThemeConfig(config) {
  const cfg = config || {};
  // `tokens` is a Mongoose Map on a full (non-lean) document; normalize to
  // a plain object defensively regardless of which form it arrives in.
  const rawTokens = cfg.tokens instanceof Map ? Object.fromEntries(cfg.tokens) : cfg.tokens && typeof cfg.tokens === 'object' ? { ...cfg.tokens } : {};
  // Batch 4 remediation (Finding 2): defense-in-depth, server-side. The
  // Theme model's own schema-level validation already constrains what can
  // be SAVED into `config.tokens`, but this serializer is the public,
  // unauthenticated boundary — it must not simply trust and forward
  // whatever is in the stored document. Re-validate every entry here
  // against the exact same allow-list and color-literal rules the admin
  // side already enforces (`src/config/themeTokens.js` — reused, not
  // reimplemented, so there is exactly one definition of "a valid theme
  // token" in this codebase), and silently drop anything that doesn't
  // pass rather than exposing it. The frontend (public/js/themeValidation.js)
  // re-validates again independently — this is a second, independent
  // layer, not a replacement for it.
  const tokens = {};
  Object.keys(rawTokens).forEach((key) => {
    if (isValidTokenKey(key) && isValidColorLiteral(rawTokens[key])) {
      tokens[key] = rawTokens[key];
    }
  });
  return {
    tokens,
    effect: cfg.effect || 'none',
    cardStyle: cfg.cardStyle || 'default',
    buttonStyle: cfg.buttonStyle || 'default',
    // Public menu must receive the independently selected wheel preset.
    // Keep the same strict allow-list as the model and browser sanitizer;
    // never forward an unknown value from persisted data.
    wheelTheme: ['default', 'christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy'].includes(cfg.wheelTheme)
      ? cfg.wheelTheme
      : 'default',
    heroHeadline: cfg.heroHeadline || undefined,
    heroSubtext: cfg.heroSubtext || undefined,
    heroImageOpacity: Number.isInteger(cfg.heroImageOpacity) && cfg.heroImageOpacity >= 0 && cfg.heroImageOpacity <= 100 ? cfg.heroImageOpacity : 100,
    pageFrame: ['christmas', 'elegant-ornaments', 'winter-wonderland'].includes(cfg.pageFrame)
      ? cfg.pageFrame
      : 'none',
    logoImageUrl: cfg.logoImageUrl || undefined,
    heroImageUrl: cfg.heroImageUrl || undefined,
    backgroundImageUrl: cfg.backgroundImageUrl || undefined,
  };
}

// GET /api/menu/theme
//
// No authentication required (architecture doc, Section 4/12). Failure
// handling (Section 13 / this batch's Section 9): ANY unexpected error
// here — a database hiccup, a malformed document, anything — degrades to
// `{ theme: null }` exactly like the existing Top Sellers
// non-critical-enhancement convention (menu.js already wraps that call in
// `.catch(() => ({ products: [] }))`), rather than surfacing a 500 that
// could make the frontend's own fetch reject. The public menu must always
// keep rendering its default design even if this lookup fails outright.
const getActiveTheme = asyncHandler(async (req, res) => {
  let active = null;
  try {
    // Only themes that COULD possibly be eligible — mirrors the exact
    // query shape the architecture report describes the resolver's caller
    // as supplying; resolveActiveTheme (Batch 1) defensively re-filters on
    // its own terms regardless, so this is an optimization, not a
    // correctness dependency.
    const candidates = await Theme.find({
      archived: false,
      'activation.mode': { $in: ['manual', 'scheduled'] },
    });
    active = resolveActiveTheme({ themes: candidates, now: new Date() });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('getActiveTheme: failed to resolve the active theme, falling back to the default design:', err && err.message);
    active = null;
  }

  if (!active) {
    return res.json({ theme: null });
  }

  return res.json({
    theme: {
      name: active.name,
      config: serializePublicThemeConfig(active.config),
    },
  });
});

module.exports = { getCategories, getProducts, getTopSellers, getPublicSettings, getActiveTheme };
