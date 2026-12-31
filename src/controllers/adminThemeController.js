const Theme = require('../models/Theme');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { resolveCairoLocalTime } = require('../services/cairoScheduleTime');
const themeAdminService = require('../services/themeAdminService');
const { getStorageProvider } = require('../services/storageProvider');
const { sniffImage } = require('../utils/imageSniff');

// Phase 01 architecture report — Batch 2 ("Theme Admin APIs"). Every
// handler here sits beneath the whole /api/admin router's requireAuth/
// requireCsrf (src/routes/adminRoutes.js), exactly like every other admin
// resource — no redundant or separate auth mechanism is added here.

// Only these config sub-fields are ever accepted from a client request —
// never a raw spread of req.body.config — so a client can never smuggle
// in an unapproved field (and, together with never reading
// req.body.archived/activation/schedule here, this is what makes it
// structurally impossible for Create/Update to set activation mode,
// archived state, manuallyActivatedAt, or arbitrary schedule fields).
//
// Batch 2 review remediation, finding 1: an unrecognized config field is
// now actually REJECTED (400) by themeValidators.js's configShapeRule
// before a request ever reaches this controller — this whitelist is kept
// here too as a second, independent backstop (the same dual-layer pattern
// used throughout this codebase, e.g. Product.js's pricing-mode
// invariant), not the only thing standing between a client and an
// unapproved field.
const ALLOWED_CONFIG_FIELDS = ['tokens', 'effect', 'cardStyle', 'buttonStyle', 'wheelTheme', 'heroHeadline', 'heroSubtext', 'heroImageOpacity', 'pageFrame'];

function pickAllowedConfigFields(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return {};
  const picked = {};
  for (const field of ALLOWED_CONFIG_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(rawConfig, field)) {
      picked[field] = rawConfig[field];
    }
  }
  return picked;
}

// GET /api/admin/themes — the full roster, including archived themes
// (unlike any future public-facing endpoint, which is explicitly out of
// scope for this batch). Sorted predictably (newest-created first) so
// the dashboard's listing order never depends on incidental MongoDB
// natural order.
const listThemes = asyncHandler(async (req, res) => {
  const themes = await Theme.find().sort({ createdAt: -1 });
  res.json({ themes });
});

// GET /api/admin/themes/:id
const getTheme = asyncHandler(async (req, res) => {
  const theme = await Theme.findById(req.params.id);
  if (!theme) throw ApiError.notFound('Theme not found.');
  res.json({ theme });
});

// POST /api/admin/themes — a brand-new theme always starts in the
// approved inactive/default state (archived: false, activation.mode:
// 'off', schedule: { startAt: null, endAt: null } — all schema defaults,
// never settable here).
const createTheme = asyncHandler(async (req, res) => {
  const { name, config } = req.body;
  const theme = await Theme.create({
    name,
    config: pickAllowedConfigFields(config),
  });
  res.status(201).json({ theme });
});

// PUT /api/admin/themes/:id — updates only the name and/or whichever
// config sub-fields are actually present in the request body; anything
// omitted (including the rest of config, and always activation/archived/
// schedule, which this endpoint never reads at all) is left exactly as
// it was. Fetch-then-save (not findByIdAndUpdate) so the model's own
// validation hooks run against the full resulting document, mirroring
// adminProductController.updateProduct's documented reasoning.
const updateTheme = asyncHandler(async (req, res) => {
  const { name, config } = req.body;

  if (name === undefined && config === undefined) {
    throw ApiError.badRequest('At least one of name or config must be provided.');
  }

  const theme = await Theme.findById(req.params.id);
  if (!theme) throw ApiError.notFound('Theme not found.');

  if (name !== undefined) {
    theme.name = name;
  }

  if (config !== undefined) {
    const picked = pickAllowedConfigFields(config);
    for (const [field, value] of Object.entries(picked)) {
      theme.config[field] = value;
    }
  }

  await theme.save();
  res.json({ theme });
});

// PATCH /api/admin/themes/:id/schedule — body carries Africa/Cairo
// wall-clock parts (already validated by scheduleThemeRules, including
// the cross-field endAt > startAt check against resolved UTC instants).
// This controller is the one place that converts those wall-clock parts
// into UTC Date objects; themeAdminService.scheduleTheme never repeats
// any timezone-specific logic of its own.
const scheduleTheme = asyncHandler(async (req, res) => {
  const { startAt, endAt } = req.body;

  // Re-resolved here (not just validated) because express-validator rules
  // only report pass/fail — they don't hand their computed result back to
  // the controller. Already checked upstream by scheduleThemeRules, so
  // these are expected to succeed; failing loudly instead of assuming so
  // guards against the two layers ever silently drifting apart.
  const startResult = resolveCairoLocalTime(startAt);
  if (!startResult.ok) {
    throw ApiError.badRequest(`startAt: ${startResult.message}`);
  }

  let endDate = null;
  if (endAt !== undefined && endAt !== null) {
    const endResult = resolveCairoLocalTime(endAt);
    if (!endResult.ok) {
      throw ApiError.badRequest(`endAt: ${endResult.message}`);
    }
    endDate = endResult.utcDate;
  }

  const theme = await themeAdminService.scheduleTheme(req.params.id, {
    startAt: startResult.utcDate,
    endAt: endDate,
  });
  res.json({ theme });
});

// PATCH /api/admin/themes/:id/activate
const activateTheme = asyncHandler(async (req, res) => {
  const theme = await themeAdminService.activateThemeNow(req.params.id);
  res.json({ theme });
});

// PATCH /api/admin/themes/:id/deactivate
const deactivateTheme = asyncHandler(async (req, res) => {
  const theme = await themeAdminService.deactivateTheme(req.params.id);
  res.json({ theme });
});

// PATCH /api/admin/themes/:id/archive
const archiveTheme = asyncHandler(async (req, res) => {
  const theme = await themeAdminService.archiveTheme(req.params.id);
  res.json({ theme });
});

// Batch 2 review remediation, finding 2 ("Theme Image Upload APIs").
// Shared by both POST /:id/hero-image and POST /:id/background-image —
// this is deliberately the EXACT same shape as
// adminProductController.uploadImage (req.file presence check -> magic-
// byte sniff -> load target doc -> storage.upload() -> set url/key ->
// save, deleting the NEW upload if save() fails -> best-effort delete of
// the OLD image only after the new one is confirmed persisted), just
// parameterized by which pair of config fields (hero vs background) it
// writes to, so the two endpoints can never drift apart in behavior.
async function uploadThemeConfigImage(req, res, { urlField, keyField }) {
  if (!req.file) throw ApiError.badRequest('No image file provided.');

  const sniffed = sniffImage(req.file.buffer);
  if (!sniffed) {
    throw ApiError.badRequest('File content is not a supported image (JPEG, PNG, WebP).');
  }

  const theme = await Theme.findById(req.params.id);
  if (!theme) throw ApiError.notFound('Theme not found.');

  const storage = getStorageProvider();
  const { url, key } = await storage.upload(req.file, sniffed.ext);

  const oldKey = theme.config[keyField];
  theme.config[urlField] = url;
  theme.config[keyField] = key;

  // If persisting the theme fails (validation error, transient DB error,
  // …), the file storage.upload() just wrote is now an orphan pointing at
  // nothing — delete exactly the NEW key and re-throw, leaving the
  // theme's existing (old) image completely untouched.
  try {
    await theme.save();
  } catch (err) {
    await storage.delete(key);
    throw err;
  }

  // Delete the OLD image only after the new one is confirmed persisted —
  // never before, so a failed upload can never leave the theme imageless.
  // Best-effort: the theme document already points at the new image at
  // this point, so a failure deleting the now-obsolete old file (e.g. a
  // transient Cloudinary API error) must never turn this already-
  // successful request into an error response — it is logged (message
  // only, never the storage key or any credential) and left as an orphan
  // to be cleaned up later.
  if (oldKey) {
    try {
      await storage.delete(oldKey);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        'uploadThemeConfigImage: failed to delete replaced old image (non-fatal, response still succeeds):',
        err && err.message ? err.message : err
      );
    }
  }

  res.json({ theme });
}

// POST /api/admin/themes/:id/hero-image — multipart/form-data, field "image"
const uploadLogoImage = asyncHandler((req, res) =>
  uploadThemeConfigImage(req, res, { urlField: 'logoImageUrl', keyField: 'logoImageKey' })
);

const clearLogoImage = asyncHandler((req, res) =>
  clearThemeConfigImage(req, res, { urlField: 'logoImageUrl', keyField: 'logoImageKey' })
);

const uploadHeroImage = asyncHandler((req, res) =>
  uploadThemeConfigImage(req, res, { urlField: 'heroImageUrl', keyField: 'heroImageKey' })
);

// POST /api/admin/themes/:id/background-image — multipart/form-data, field "image"
const uploadBackgroundImage = asyncHandler((req, res) =>
  uploadThemeConfigImage(req, res, { urlField: 'backgroundImageUrl', keyField: 'backgroundImageKey' })
);


// DELETE /api/admin/themes/:id/{hero-image|background-image}
// Clear the persisted image reference first, then best-effort delete the
// old storage object. A storage failure must not restore a stale URL.
async function clearThemeConfigImage(req, res, { urlField, keyField }) {
  const theme = await Theme.findById(req.params.id);
  if (!theme) throw ApiError.notFound('Theme not found.');

  const oldKey = theme.config[keyField];
  theme.config[urlField] = undefined;
  theme.config[keyField] = undefined;
  await theme.save();

  if (oldKey) {
    try {
      await getStorageProvider().delete(oldKey);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        'clearThemeConfigImage: failed to delete removed image (non-fatal):',
        err && err.message ? err.message : err
      );
    }
  }

  res.json({ theme });
}

const clearHeroImage = asyncHandler((req, res) =>
  clearThemeConfigImage(req, res, { urlField: 'heroImageUrl', keyField: 'heroImageKey' })
);

const clearBackgroundImage = asyncHandler((req, res) =>
  clearThemeConfigImage(req, res, { urlField: 'backgroundImageUrl', keyField: 'backgroundImageKey' })
);

// PATCH /api/admin/themes/:id/unarchive
const unarchiveTheme = asyncHandler(async (req, res) => {
  const theme = await themeAdminService.unarchiveTheme(req.params.id);
  res.json({ theme });
});

module.exports = {
  listThemes,
  getTheme,
  createTheme,
  updateTheme,
  scheduleTheme,
  activateTheme,
  deactivateTheme,
  archiveTheme,
  unarchiveTheme,
  uploadLogoImage,
  clearLogoImage,
  uploadHeroImage,
  uploadBackgroundImage,
  clearHeroImage,
  clearBackgroundImage,
  // Exported for direct unit testing of the field-whitelisting logic
  // itself, independent of Express/DB wiring.
  pickAllowedConfigFields,
};
