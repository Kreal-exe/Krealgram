const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const uploadController = require('../controllers/uploadController');

// @route   POST /api/uploads/session
// @desc    Создать resumable-сессию Drive для прямой загрузки файла из браузера (KG10)
// @access  Private
const { createRateLimiter } = require('../middlewares/rateLimit');
const sessionLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, message: 'Слишком много загрузок, попробуйте позже.' });
router.post('/session', sessionLimiter, authMiddleware, uploadController.createSession);

module.exports = router;
