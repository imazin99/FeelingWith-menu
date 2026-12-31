const { body, param } = require('express-validator');
const mongoose = require('mongoose');
const { EFFECT_IDS } = require('../config/themeEffects');
const { isValidTokenKey, isValidColorLiteral } = require('../config/themeTokens');
const { resolveCairoLocalTime } = require('../services/cairoScheduleTime');

// Phase 01 architecture report, Section 3 ("Proposed Database Schema and
// Relationships") and Section 12 ("Security and Validation
// Considerations"). These rule arrays are not yet mounted on any route —
// that is Batch 2 — but are written now as part of Batch 1's data layer,
// since they share the same allow-lists as the Theme model itself and
// belong next to it conceptually.

const isObjectId = (value) => mongoose.Types.ObjectId.isValid(value);

// config.tokens arrives over the wire as a plain object (`{ "--primary":
// "#123456", ... }`), not a Map — validated here against the exact same
// allow-list/color-literal rules the Theme model itself enforces
// (src/models/Theme.js), as defense-in-depth at the HTTP boundary too.
const tokensRule = body('config.tokens')
  .optional()
  .custom((tokens) => {
    if (tokens === undefined || tokens === null) return true;
    if (typeof tokens !== 'object' || Array.isArray(tokens)) {
      throw new Error('config.tokens must be an object.');
    }
    for (const [key, value] of Object.entries(tokens)) {
      if (!isValidTokenKey(key)) {
        throw new Error(`config.tokens key "${key}" is not on the themeable token allow-list.`);
      }
      if (!isValidColorLiteral(value)) {
        throw new Error(`config.tokens["${key}"] is not a valid color literal.`);
      }
    }
    return true;
  });

const effectRule = body('config.effect')
  .optional()
  .isIn(EFFECT_IDS)
  .withMessage(`config.effect must be one of: ${EFFECT_IDS.join(', ')}.`);

const cardStyleRule = body('config.cardStyle')
  .optional()
  .isIn(['default', 'festive-border'])
  .withMessage('config.cardStyle must be "default" or "festive-border".');

const buttonStyleRule = body('config.buttonStyle')
  .optional()
  .isIn(['default', 'festive'])
  .withMessage('config.buttonStyle must be "default" or "festive".');

const wheelThemeRule = body('config.wheelTheme')
  .optional()
  .isIn(['default', 'christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy'])
  .withMessage('config.wheelTheme must be one of the supported Spin Wheel themes.');

const heroHeadlineRule = body('config.heroHeadline')
  .optional({ nullable: true })
  .trim()
  .isLength({ max: 80 })
  .withMessage('config.heroHeadline must be <= 80 characters.');

const heroSubtextRule = body('config.heroSubtext')
  .optional({ nullable: true })
  .trim()
  .isLength({ max: 160 })
  .withMessage('config.heroSubtext must be <= 160 characters.');

const heroImageOpacityRule = body('config.heroImageOpacity')
  .optional()
  .custom((value) => Number.isInteger(value) && value >= 0 && value <= 100)
  .withMessage('config.heroImageOpacity must be an integer from 0 to 100.');

const pageFrameRule = body('config.pageFrame')
  .optional()
  .isIn(['none', 'christmas', 'elegant-ornaments', 'winter-wonderland'])
  .withMessage('config.pageFrame must be one of "none", "christmas", "elegant-ornaments", "winter-wonderland".');

// Batch 2 review remediation, finding 1 ("Strict Theme Config
// Validation"): the rules above each validate one RECOGNIZED config
// field's own value, but none of them, individually or together, ever
// rejected the shape of `config` itself — an unrecognized key such as
// `{ config: { unknownField: 'anything' } }` previously passed every one
// of those `.optional()` rules untouched (none of them look at any key
// but their own) and reached the controller, where
// pickAllowedConfigFields() silently dropped it — "valid" request,
// meaningless write. This rule is the one place that looks at the whole
// `config` object's shape and key set, so an unrecognized field is now a
// 400 at the validation boundary instead of a silent no-op past it.
//
// The same allow-list as pickAllowedConfigFields()
// (src/controllers/adminThemeController.js) and THEMEABLE config
// semantics — duplicated deliberately rather than imported from the
// controller, since a validator must never depend on a controller.
const CONFIG_ALLOWED_FIELDS = ['tokens', 'effect', 'cardStyle', 'buttonStyle', 'wheelTheme', 'heroHeadline', 'heroSubtext', 'heroImageOpacity', 'pageFrame'];

// `requireNonEmpty` is true only for Update: a brand-new theme with an
// explicitly empty `config: {}` is harmless (there is nothing to
// overwrite), but an UPDATE request whose entire purpose is a `config`
// change must actually change something — `{ config: {} }` is a no-op
// that would otherwise pass every per-field rule (all optional) while
// doing nothing.
function configShapeRule({ requireNonEmpty }) {
  return body('config').custom((config) => {
    if (config === undefined) return true; // config is itself optional
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error('config must be a plain object.');
    }
    const keys = Object.keys(config);
    const unrecognized = keys.filter((key) => !CONFIG_ALLOWED_FIELDS.includes(key));
    if (unrecognized.length > 0) {
      throw new Error(`config contains unrecognized field(s): ${unrecognized.join(', ')}.`);
    }
    if (requireNonEmpty && keys.length === 0) {
      throw new Error('config must include at least one recognized field (tokens, effect, cardStyle, buttonStyle, heroHeadline, heroSubtext) when provided.');
    }
    return true;
  });
}

const createThemeRules = [
  body('name').trim().isLength({ min: 2, max: 60 }).withMessage('name must be 2-60 characters.'),
  configShapeRule({ requireNonEmpty: false }),
  tokensRule,
  effectRule,
  cardStyleRule,
  buttonStyleRule,
  wheelThemeRule,
  heroHeadlineRule,
  heroSubtextRule,
  heroImageOpacityRule,
  pageFrameRule,
];

// Batch 2 review (section 6, "genuine gap" check): createThemeRules
// requires `name`, so an empty create body is already rejected by that
// rule alone. updateThemeRules had no equivalent — every one of its
// fields is `.optional()` by design (a partial update), which also means
// an entirely empty body (`{}`) previously passed validation and would
// have reached the controller as a structurally-valid but meaningless
// no-op update. Required by the Batch 2 spec ("Reject empty or
// structurally invalid updates"); mirrors createCategoryRules' own
// `name`-is-required enforcement in spirit, applied here as an
// at-least-one-field rule since every individual field on this route is
// itself optional.
const requireAtLeastOneUpdateFieldRule = body().custom((_, { req }) => {
  if (req.body.name === undefined && req.body.config === undefined) {
    throw new Error('At least one of name or config must be provided.');
  }
  return true;
});

const updateThemeRules = [
  param('id').custom(isObjectId).withMessage('Invalid theme id.'),
  body('name').optional().trim().isLength({ min: 2, max: 60 }).withMessage('name must be 2-60 characters.'),
  configShapeRule({ requireNonEmpty: true }),
  tokensRule,
  effectRule,
  cardStyleRule,
  buttonStyleRule,
  heroHeadlineRule,
  heroSubtextRule,
  heroImageOpacityRule,
  pageFrameRule,
  requireAtLeastOneUpdateFieldRule,
];

const idParamRule = [param('id').custom(isObjectId).withMessage('Invalid theme id.')];

// Section 10 — the admin submits Africa/Cairo wall-clock parts (not a raw
// UTC ISO string), which is why this is a .custom() validator rather than
// a plain .isISO8601(): the conversion/rejection logic in
// cairoScheduleTime.js needs the individual Cairo-local components, not
// an already-ambiguous combined string a client might have assembled
// itself.
//
// `required` distinguishes startAt (must be present and non-null —
// review finding #2: `.exists()` alone does not reject `null`, since the
// key is still "present") from endAt (optional; `null`/absent means
// open-ended, Section 7.1). Both reject arrays, primitives, missing
// individual fields, and any unexpected extra field on the object — a
// strict, closed shape, not merely "looks like an object".
function wallClockPartsRule(fieldPrefix, { required }) {
  return body(fieldPrefix).custom((value) => {
    if (value === undefined || value === null) {
      if (required) {
        throw new Error(`${fieldPrefix} is required and must not be null.`);
      }
      return true; // endAt omitted/null -> open-ended (Section 7.1)
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`${fieldPrefix} must be a plain object with integer year, month, day, hour, and minute.`);
    }
    const { year, month, day, hour, minute, ...rest } = value;
    if (Object.keys(rest).length > 0) {
      throw new Error(`${fieldPrefix} contains unexpected field(s): ${Object.keys(rest).join(', ')}.`);
    }
    if (![year, month, day, hour, minute].every((n) => Number.isInteger(n))) {
      throw new Error(`${fieldPrefix} must have integer year, month, day, hour, and minute.`);
    }
    const result = resolveCairoLocalTime({ year, month, day, hour, minute });
    if (!result.ok) {
      throw new Error(`${fieldPrefix}: ${result.message}`);
    }
    return true;
  });
}

// Section 7.1/Section 10 cross-field invariant: endAt, once resolved to a
// UTC instant, must be strictly after startAt's resolved UTC instant — an
// equal or earlier endAt is rejected. This is deliberately computed from
// the RESOLVED UTC Date objects (via resolveCairoLocalTime), never by
// comparing the raw wall-clock parts or assuming Cairo's UTC offset is
// constant (it isn't — Section 10). This validator is the primary owner
// of this invariant, run before any database write; src/models/Theme.js
// additionally re-checks the already-resolved `schedule.startAt`/`endAt`
// Date objects as a defense-in-depth backstop for any other code path
// that writes a Theme document directly — mirroring exactly how
// src/validators/productValidators.js's pricing-mode rule and
// src/models/Product.js's own pre('validate') hook both independently
// enforce the same fixed-price-vs-variants invariant in this codebase.
const scheduleRangeRule = body().custom((_, { req }) => {
  const { startAt, endAt } = req.body;
  if (endAt === undefined || endAt === null) return true; // open-ended, always valid
  if (startAt === undefined || startAt === null) return true; // already reported by the required-startAt rule
  if (typeof startAt !== 'object' || Array.isArray(startAt) || typeof endAt !== 'object' || Array.isArray(endAt)) {
    return true; // already reported by wallClockPartsRule's own shape check
  }
  const startResult = resolveCairoLocalTime(startAt);
  const endResult = resolveCairoLocalTime(endAt);
  if (!startResult.ok || !endResult.ok) return true; // already reported elsewhere — avoid a confusing second error
  if (endResult.utcDate.getTime() <= startResult.utcDate.getTime()) {
    throw new Error('endAt must be strictly after startAt (compared as resolved UTC instants) — an equal or earlier endAt is rejected.');
  }
  return true;
});

const scheduleThemeRules = [
  param('id').custom(isObjectId).withMessage('Invalid theme id.'),
  wallClockPartsRule('startAt', { required: true }),
  wallClockPartsRule('endAt', { required: false }),
  scheduleRangeRule,
];

module.exports = {
  createThemeRules,
  updateThemeRules,
  idParamRule,
  scheduleThemeRules,
};
