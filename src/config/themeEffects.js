// Phase 01 architecture report, Section 3 — a single, shared source of
// truth for the supported decorative effects, used identically by the
// Theme model's Mongoose enum (src/models/Theme.js) and the
// express-validator rule (src/validators/themeValidators.js), so adding a
// future predefined effect is a one-line array edit here plus one new
// front-end renderer module — never a schema migration, and never
// arbitrary admin-supplied JS/CSS (Section 12, Security and Validation).
const EFFECT_IDS = ['none', 'snowfall', 'confetti', 'sparkle'];

module.exports = { EFFECT_IDS };
