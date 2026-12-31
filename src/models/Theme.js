const mongoose = require('mongoose');
const { EFFECT_IDS } = require('../config/themeEffects');
const { isValidTokenKey, isValidColorLiteral } = require('../config/themeTokens');

// Phase 01 architecture report (Seasonal Theme Management System),
// Section 3 — "Proposed Database Schema and Relationships".
//
// This is Batch 1 (data layer) only: the model, its indexes, and the
// validation rules the schema itself can enforce. No routes/controllers
// exist yet (Batch 2) and nothing here is wired into the running
// application beyond what Batch 1's own roadmap entry covers.
//
// The Default Theme is deliberately NOT a document in this collection —
// it is simply "the app exactly as it exists today, untouched" (Section
// 2). A Theme document is always an explicit, admin-created seasonal
// override.

const configSchema = new mongoose.Schema(
  {
    // A Map so an admin can set only the tokens they actually want to
    // override — any key not present here leaves that CSS custom property
    // untouched at render time (Section 5). Keys are restricted to the
    // fixed allow-list in src/config/themeTokens.js; --radius and --shadow
    // are not in that list and can therefore never be set here, by
    // construction (owner decision 5).
    tokens: {
      type: Map,
      of: String,
      default: () => new Map(),
      validate: [
        {
          validator(tokens) {
            if (!tokens) return true;
            for (const key of tokens.keys()) {
              if (!isValidTokenKey(key)) return false;
            }
            return true;
          },
          message: 'config.tokens contains a key that is not on the themeable token allow-list.',
        },
        {
          validator(tokens) {
            if (!tokens) return true;
            for (const value of tokens.values()) {
              if (!isValidColorLiteral(value)) return false;
            }
            return true;
          },
          message: 'config.tokens contains a value that is not a valid color literal (hex / rgb() / rgba() / hsl() / hsla()).',
        },
      ],
    },

    logoImageUrl: { type: String, default: undefined },
    logoImageKey: { type: String, default: undefined },
    heroImageUrl: { type: String, default: undefined },
    heroImageKey: { type: String, default: undefined },
    backgroundImageUrl: { type: String, default: undefined },
    backgroundImageKey: { type: String, default: undefined },

    heroHeadline: { type: String, trim: true, maxlength: 80, default: undefined },
    heroSubtext: { type: String, trim: true, maxlength: 160, default: undefined },

    // Theme-safe presentation controls. Opacity affects only the hero photo layer;
    // the fixed readability overlay and foreground content remain independent.
    heroImageOpacity: { type: Number, min: 0, max: 100, default: 100 },
    pageFrame: { type: String, enum: ['none', 'christmas', 'elegant-ornaments', 'winter-wonderland'], default: 'none' },

    // EFFECT_IDS = ['none','snowfall','confetti','sparkle'] (Section 3) —
    // a single shared array also used by themeValidators.js, so the
    // Mongoose enum and the express-validator rule can never drift apart.
    effect: { type: String, enum: EFFECT_IDS, default: 'none' },

    cardStyle: { type: String, enum: ['default', 'festive-border'], default: 'default' },
    buttonStyle: { type: String, enum: ['default', 'festive'], default: 'default' },
    wheelTheme: { type: String, enum: ['default', 'christmas-wreath', 'golden-christmas', 'winter-wonderland', 'elegant-burgundy'], default: 'default' },
  },
  { _id: false }
);

const scheduleSchema = new mongoose.Schema(
  {
    // Stored per theme for display/audit clarity only (Section 10) — the
    // authoritative comparison value is always the UTC instant in
    // startAt/endAt below; this field is never itself compared against
    // `now`. Restricted to the one zone this entire architecture is built
    // around (review finding #8) — every other part of the report (the
    // resolver, the dashboard's labeled inputs, the DST handling) already
    // assumes exactly one supported zone; this just makes that explicit
    // and fails closed on a typo/garbage value instead of silently
    // accepting it, rather than introducing any new multi-timezone
    // capability.
    timezone: { type: String, enum: ['Africa/Cairo'], default: 'Africa/Cairo' },
    // Both are UTC instants (plain Mongoose/BSON Dates have no timezone of
    // their own). The half-open window these describe is [startAt, endAt)
    // — see src/services/themeScheduleWindow.js. endAt === null means
    // open-ended.
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
  },
  { _id: false }
);

// Defense-in-depth backstop for the endAt > startAt invariant (review
// finding #3). The primary owner of this rule is the validator layer
// (src/validators/themeValidators.js's scheduleRangeRule), which checks
// it against the raw Cairo wall-clock input at the moment it's converted.
// By the time a document reaches this hook, startAt/endAt are already
// resolved UTC Date objects (Section 10.5), so this is a plain Date
// comparison — no Cairo/DST conversion logic is repeated here. This
// mirrors src/models/Product.js's own pre('validate') hook, which
// likewise re-enforces the fixed-price-vs-variants invariant that
// src/validators/productValidators.js's pricingModeRule already checks at
// the HTTP boundary, as a safety net for any other code path that writes
// a document directly.
scheduleSchema.pre('validate', function enforceEndAfterStart() {
  if (this.startAt && this.endAt && this.endAt.getTime() <= this.startAt.getTime()) {
    this.invalidate('endAt', 'endAt must be strictly after startAt — an equal or earlier endAt is rejected.');
  }
});

const activationSchema = new mongoose.Schema(
  {
    mode: { type: String, enum: ['off', 'scheduled', 'manual'], required: true, default: 'off' },
    // Convenience/display field only (Section 3) — NOT an audit log, and
    // not required for v1 (owner decision 4).
    //
    // Note on scope (review finding #8): keeping `manuallyActivatedAt`
    // null whenever `mode !== 'manual'` is something the approved
    // architecture describes as a controller-owned behavior — Section
    // 7.6 states that Archive clears it in the same update that sets
    // `mode: 'off'`, and Section 7.4 states Activate Now sets it only as
    // part of setting `mode: 'manual'`. Those are Batch 2 (admin API)
    // responsibilities, not yet implemented. This schema deliberately
    // does NOT invent a new enforcement/auto-clearing rule for this at
    // the model layer — doing so here would be a model-level business
    // rule the architecture never assigned to this layer. See
    // tests/unit/themeModel.test.js for a test documenting this
    // boundary explicitly.
    manuallyActivatedAt: { type: Date, default: null },
  },
  { _id: false }
);

const themeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    slug: { type: String, required: true, trim: true, lowercase: true },

    // Soft-delete, parallel to Product/Category's own `isArchived`
    // convention (this project calls Theme's flag `archived` per the
    // approved schema in the architecture report, Section 3).
    archived: { type: Boolean, required: true, default: false },

    config: { type: configSchema, default: () => ({}) },
    schedule: { type: scheduleSchema, default: () => ({}) },
    activation: { type: activationSchema, default: () => ({}) },
  },
  { timestamps: true }
);

themeSchema.index({ slug: 1 }, { unique: true });
themeSchema.index({ archived: 1 });
themeSchema.index({ 'activation.mode': 1 });

// Database-layer defense-in-depth (Section 3/8.7): at most one theme may
// ever be in manual mode at a time. The application layer (Batch 2's
// Activate Now transaction) is the primary enforcement; this partial
// unique index is the backstop that makes a second, concurrently-
// committed manual activation fail with E11000 rather than silently
// succeed (Section 8.7 specifies exactly how that error is handled).
themeSchema.index(
  { 'activation.mode': 1 },
  {
    unique: true,
    partialFilterExpression: { 'activation.mode': 'manual' },
    name: 'uniq_single_manual_theme',
  }
);

// Review finding #1 — the previous ASCII-only slugify (`[^a-z0-9]+`)
// stripped non-Latin scripts entirely, so an Arabic-only name normalized
// to an empty string, which the unique `slug` index would then reject
// (or, worse, silently allow if ever relaxed) as soon as a second theme
// hit the same empty value.
//
// This version:
//  - Supports Unicode theme names, including Arabic: it keeps any
//    Unicode LETTER or NUMBER in any script (`\p{L}`/`\p{N}`, via the
//    regex `u` flag), not just ASCII — an Arabic name's letters pass
//    through unchanged and become the slug directly.
//  - NFKD-normalizes and strips Latin combining diacritics first, so
//    visually-equivalent Latin names (e.g. accented vs. unaccented)
//    collapse to the same slug. (This only affects the Latin combining-
//    diacritics block; it does not attempt to strip Arabic tashkeel
//    diacritics, which are a different, documented limitation — those
//    would still be treated as separate characters, which only matters
//    for names that differ solely by diacritical marks.)
//  - ALWAYS produces a non-empty slug: if everything is stripped (a
//    punctuation-only or symbol-only name), it falls back to
//    `theme-<this document's own _id>` — guaranteed unique and non-empty
//    without needing a database round-trip, since Mongoose assigns `_id`
//    to a new document immediately on construction, before any
//    validation hook runs.
//  - Handles a manually-supplied slug IDENTICALLY to an auto-generated
//    one (review finding #1, "manually supplied slugs consistently"):
//    the pre-validate hook below always re-normalizes whatever `slug` or
//    `name` it's given through this same function, rather than trusting
//    raw admin-supplied text — so a messy manual slug is cleaned up the
//    same way, and one that normalizes to empty gets the same `_id`
//    fallback.
//  - Does NOT attempt to resolve a collision between two DIFFERENT
//    themes that normalize to the same slug by auto-appending a suffix —
//    that is what the existing unique index on `slug` (above) is for:
//    two names that genuinely normalize to the same value should be
//    rejected (an E11000 duplicate-key error) at save time, exactly like
//    Category's own unique `name` index elsewhere in this codebase has
//    no auto-disambiguation either. This function's only job is to be
//    deterministic (the same input always normalizes to the same
//    output, which is what makes the unique index meaningful) and never
//    empty.
function slugify(input) {
  const raw = String(input || '').trim();
  const decomposed = raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return decomposed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/(^-+|-+$)/g, '');
}

// Zero-arity (synchronous) pre-validate hook — Mongoose/Kareem runs this
// style without expecting (or supplying) a `next` callback.
themeSchema.pre('validate', function assignSlug() {
  const source = (this.slug && String(this.slug).trim()) || this.name;
  const candidate = slugify(source);
  this.slug = candidate || `theme-${this._id.toString()}`;
});

function isValidDateValue(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

// Required correctness invariant (post-v2-review finding): a theme in
// `activation.mode: 'scheduled'` MUST have a real, valid `schedule.startAt`
// — `schedule.startAt` defaults to `null`, and nothing previously stopped
// a document from being saved as `{ activation: { mode: 'scheduled' },
// schedule: { startAt: null, endAt: null } }`. That combination is
// dangerous downstream: src/services/themeScheduleWindow.js's half-open
// comparison used to coerce a null startAt via `new Date(null)`, which
// resolves to the Unix Epoch (1970) rather than "no start" — meaning a
// malformed scheduled theme with an open-ended or future `endAt` could be
// read by the resolver (Section 9) as eligible *right now*, which is
// exactly backwards. This is checked here, at the top-level document (not
// inside scheduleSchema's own hook), because the relevant decision needs
// BOTH sibling subdocuments — `activation.mode` and `schedule.startAt` —
// which a subdocument's own hook cannot see.
//
// `activation.mode === 'off'` and `activation.mode === 'manual'` are
// deliberately left untouched by this check and remain valid with a null
// `schedule.startAt` — a manual activation does not require, and is not
// described anywhere in the approved architecture as requiring, a
// schedule at all (Section 7.4).
themeSchema.pre('validate', function enforceScheduledRequiresStartAt() {
  if (this.activation && this.activation.mode === 'scheduled') {
    if (!isValidDateValue(this.schedule && this.schedule.startAt)) {
      this.invalidate(
        'schedule.startAt',
        'schedule.startAt is required and must be a valid date when activation.mode is "scheduled".'
      );
    }
  }
});

module.exports = mongoose.model('Theme', themeSchema);
module.exports.slugify = slugify;
