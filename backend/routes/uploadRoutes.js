const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const uploadController = require('../controllers/uploadController');

// @route   POST /api/uploads/session
// @desc    Создать resumable-сессию Drive для прямой загрузки файла из браузера (KG10)
// @access  Private
router.post('/session', authMiddleware, uploadController.createSession);

module.exports = router;
