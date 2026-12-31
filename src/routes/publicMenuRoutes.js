const express = require('express');
const { getCategories, getProducts, getTopSellers, getPublicSettings, getActiveTheme } = require('../controllers/publicMenuController');

// /api/menu/* — no auth, read-only (architecture doc, section 3). Nothing
// in this router ever calls a write method on a model.
const router = express.Router();

router.get('/categories', getCategories);
router.get('/products', getProducts);
router.get('/top-sellers', getTopSellers);
// Code review fix #5 — see publicMenuController.getPublicSettings for the
// exact field whitelist and why it's safe to expose unauthenticated.
router.get('/settings', getPublicSettings);
// Batch 4 — Section 3/4 of the Phase 01 architecture report: the one
// public theme endpoint, newly added (it did not exist before this
// batch — Batch 2/3 were explicitly scoped to exclude it). See
// publicMenuController.getActiveTheme for the full explanation.
router.get('/theme', getActiveTheme);

module.exports = router;
