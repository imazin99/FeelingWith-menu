const express = require('express');
const ctrl = require('../controllers/adminThemeController');
const validate = require('../middleware/validate');
const { upload } = require('../middleware/upload');
const { createThemeRules, updateThemeRules, idParamRule, scheduleThemeRules } = require('../validators/themeValidators');

const router = express.Router();

router.get('/', ctrl.listThemes);
router.post('/', createThemeRules, validate, ctrl.createTheme);
router.get('/:id', idParamRule, validate, ctrl.getTheme);
router.put('/:id', updateThemeRules, validate, ctrl.updateTheme);
router.patch('/:id/schedule', scheduleThemeRules, validate, ctrl.scheduleTheme);
router.patch('/:id/activate', idParamRule, validate, ctrl.activateTheme);
router.patch('/:id/deactivate', idParamRule, validate, ctrl.deactivateTheme);
router.patch('/:id/archive', idParamRule, validate, ctrl.archiveTheme);
router.patch('/:id/unarchive', idParamRule, validate, ctrl.unarchiveTheme);
// Batch 2 review remediation, finding 2 — mirrors adminProductRoutes.js's
// own image-upload route exactly (idParamRule + validate first since
// neither needs the parsed file; upload.single('image') then parses the
// multipart body and runs the existing size-limit/MIME middleware before
// the controller ever runs).
router.post('/:id/logo-image', idParamRule, validate, upload.single('image'), ctrl.uploadLogoImage);
router.delete('/:id/logo-image', idParamRule, validate, ctrl.clearLogoImage);
router.post('/:id/hero-image', idParamRule, validate, upload.single('image'), ctrl.uploadHeroImage);
router.post('/:id/background-image', idParamRule, validate, upload.single('image'), ctrl.uploadBackgroundImage);
router.delete('/:id/hero-image', idParamRule, validate, ctrl.clearHeroImage);
router.delete('/:id/background-image', idParamRule, validate, ctrl.clearBackgroundImage);

module.exports = router;
