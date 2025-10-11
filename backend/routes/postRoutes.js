const express = require('express');
const router = express.Router();
const postController = require('../controllers/postController');
const authMiddleware = require('../middlewares/authMiddleware');
const optionalAuth = authMiddleware.optionalAuth;
const { upload, uploadToGoogleDrive } = require('../middlewares/uploadMiddleware'); // Google Drive middleware

// Создаем гибкий middleware для опциональной загрузки файлов
const optionalUpload = (req, res, next) => {
  // Проверяем content-type
  const contentType = req.headers['content-type'] || '';
  
  // Если это multipart/form-data
  if (contentType.includes('multipart/form-data')) {
    // Используем multer middleware для Google Drive
    upload.single('image')(req, res, async (err) => {
      if (err) {
        console.error('Multer upload error:', err);
        
        // Обработка ошибок Multer
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ 
            message: 'File too large. Maximum size is 100MB.',
            error: err.message 
          });
        }
        
        if (err.message && err.message.includes('Unsupported file type')) {
          return res.status(400).json({ 
            message: 'Unsupported file type. Please upload images (JPEG, PNG, GIF, WebP, HEIC) or videos (MP4, WebM, MOV) only.', 
            error: err.message 
          });
        }
        
        // Если ошибка multer но есть videoUrl, игнорируем ошибку
        if (req.body && req.body.videoUrl) {
          return next();
        }
        
        console.error('Multer upload error:', err);
        return res.status(400).json({ 
          message: 'Error processing file. Please try again.',
          error: err.message 
        });
      }
      
      // Если файл есть, загружаем на Google Drive
      if (req.file) {
        try {
          await uploadToGoogleDrive(req, res, next);
        } catch (uploadError) {
          console.error('Google Drive upload error:', uploadError);
          return res.status(500).json({ 
            message: 'Failed to upload file to Google Drive',
            error: uploadError.message 
          });
        }
      } else {
        next();
      }
    });
  } else {
    // Для обычных JSON запросов просто переходим дальше
    next();
  }
};

// @route   POST api/posts
// @desc    Создать новый пост
// @access  Public (auth optional for personalized data)
router.post('/', 
  authMiddleware, 
  (req, res, next) => {
    // Проверяем content-type
    const contentType = req.headers['content-type'] || '';
    
    // Если это multipart/form-data
    if (contentType.includes('multipart/form-data')) {
      upload.single('image')(req, res, async (err) => {
        if (err) {
          console.error('Multer upload error:', err);
          
          // Обработка ошибок Multer
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ 
              message: 'File too large. Maximum size is 50MB.',
              error: err.message 
            });
          }
          
          if (err.message && err.message.includes('Поддерживаются только изображения и видео файлы')) {
            return res.status(400).json({ 
              message: 'Unsupported file type. Please upload images or videos only.', 
              error: err.message 
            });
          }
          
          // Если ошибка multer но есть videoUrl, игнорируем ошибку
          if (req.body && req.body.videoUrl) {
            return next();
          }
          
          return res.status(400).json({ 
            message: 'File upload error',
            error: err.message 
          });
        }
        
        // Если файл есть, загружаем на Google Drive
        if (req.file) {
          try {
            await uploadToGoogleDrive(req, res, next);
          } catch (uploadError) {
            console.error('Google Drive upload error:', uploadError);
            return res.status(500).json({ 
              message: 'Failed to upload file to Google Drive',
              error: uploadError.message 
            });
          }
        } else {
          next();
        }
      });
    } else {
      // Для обычных JSON запросов просто переходим дальше
      next();
    }
  },
  async (req, res) => {
    try {
      console.log('[POST_ROUTE_DEBUG] Incoming post creation request:', {
        user: req.user ? req.user.username : 'Unknown',
        file: req.file ? {
          originalname: req.file.originalname,
          filename: req.file.filename,
          path: req.file.path,
          mimetype: req.file.mimetype,
          size: req.file.size
        } : 'No file',
        body: req.body,
        uploadResult: req.uploadResult
      });

      const postController = require('../controllers/postController');
      await postController.createPost(req, res);
    } catch (error) {
      console.error('[POST_ROUTE_ERROR] Full error details:', error);
      
      // Очистка файла в случае ошибки
      if (req.file && req.file.path) {
        try {
          const fs = require('fs').promises;
          await fs.unlink(req.file.path);
          console.log('[POST_ROUTE_DEBUG] Temporary file deleted');
        } catch (cleanupError) {
          console.error('[POST_ROUTE_ERROR] Error deleting file:', cleanupError);
        }
      }

      res.status(500).json({ 
        message: 'Server error while creating post',
        error: error.message 
      });
    }
  }
);

// СПЕЦИФИЧНЫЕ ROUTES ДОЛЖНЫ БЫТЬ ПЕРЕД ОБЩИМИ!

// @route   GET api/posts/test-video-users
// @desc    Тестовый endpoint для проверки
// @access  Public (auth optional for personalized data)
router.get('/test-video-users', authMiddleware, postController.testVideoUsers);

// @route   GET api/posts/video-users
// @desc    Получить пользователей с видео для stories
// @access  Public (auth optional for personalized data)
router.get('/video-users', optionalAuth, postController.getVideoUsers);

// @route   POST api/posts/external-video/download
// @desc    Скачать и загрузить внешнее видео (TikTok, Instagram)
// @access  Private
router.post('/external-video/download', authMiddleware, postController.downloadExternalVideo);

// @route   DELETE api/posts/external-video/cancel
// @desc    Отменить загрузку внешнего видео и удалить файлы из Google Drive
// @access  Private
router.delete('/external-video/cancel', authMiddleware, postController.cancelExternalVideoUpload);

// @route   POST api/posts/external-video
// @desc    Создать пост с внешним видео (YouTube iframe, TikTok ссылки)
// @access  Private
router.post("/external-video", authMiddleware, postController.createExternalVideoPost);
// @route   GET api/posts/user/:userId/videos
// @desc    Получить все видео конкретного пользователя
// @access  Public (auth optional for personalized data)
router.get('/user/:userId/videos', optionalAuth, postController.getUserVideos);

// @route   GET api/posts/user/:userId
// @desc    Получение всех постов конкретного пользователя
// @access  Public (auth optional for personalized data)
router.get('/user/:userId', optionalAuth, postController.getUserPosts);

// @route   GET api/posts/:postId/likes
// @desc    Получение всех лайков для поста
// @access  Public (или authMiddleware, если нужна инфо о currentUser)
router.get('/:postId/likes', postController.getPostLikes);

// @route   GET api/posts
// @desc    Получить все посты
// @access  Public (auth optional for personalized data)
router.get('/', optionalAuth, postController.getAllPosts);

// @route   GET api/posts/:id
// @desc    Получить пост по ID
// @access  Public (auth optional for personalized data)
router.get('/:id', optionalAuth, postController.getPostById);

// @route   PUT api/posts/:id
// @desc    Обновление поста (caption)
// @access  Private (только автор)
router.put('/:id', authMiddleware, postController.updatePost);

// @route   DELETE /api/posts/:postId
// @desc    Удаление поста
// @access  Private
router.delete('/:postId', authMiddleware, async (req, res) => {
  try {
    const postController = require('../controllers/postController');
    await postController.deletePost(req, res);
  } catch (error) {
    console.error('[POST_DELETE_ROUTE] Error:', error);
    res.status(500).json({ 
      message: 'Server error while deleting post', 
      error: error.message 
    });
  }
});

module.exports = router; 
