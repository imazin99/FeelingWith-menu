'use strict';
const express = require('express');
const { exportBackup } = require('../controllers/adminBackupController');
const router = express.Router();
router.get('/export', exportBackup);
module.exports = router;
