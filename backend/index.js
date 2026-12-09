require('dotenv').config(); // Загружаем переменные окружения в самом начале

const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const bodyParser = require('body-parser');
const connectDB = require('./config/db');
const { startUserStatusUpdater } = require('./utils/userStatusUpdater');
const { resetAllUsersToOffline } = require('./utils/resetUserStatuses');
// Отключаем авто-рефрешер: оставляем только ручной скрипт refreshtoken-updater.js
// const tokenAutoRefresher = require('./utils/tokenAutoRefresher');
require('./utils/tempCleanup'); // Автоматическая очистка temp папок

// Уменьшаем количество логов
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const logLevel = process.env.NODE_ENV === 'production' ? 'error' : 'info';

// Подключение к базе данных с обработкой переподключений
const initializeDatabase = async () => {
  try {
    await connectDB();
    
    // Обработчик переподключения при разрывах соединения
    mongoose.connection.on('disconnected', () => {
      console.log('MongoDB disconnected, attempting to reconnect...');
      setTimeout(async () => {
        try {
          await connectDB();
        } catch (error) {
          console.error('Failed to reconnect to MongoDB:', error.message);
        }
      }, 5000); // Ждем 5 секунд перед попыткой переподключения
    });
    
  } catch (error) {
    console.error('Failed to initialize database:', error.message);
    process.exit(1);
  }
};

initializeDatabase();

const googleDrive = require('./config/googleDrive');

// Инициализируем Google Drive
googleDrive.initialize().catch((error) => {
  console.error('[SERVER] ❌ Google Drive initialization failed:', error.message);
});

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: [
      "http://localhost:4000",
      "http://127.0.0.1:4000",
      "https://krealgram.vercel.app",
      "https://krealgram.com",
      "https://www.krealgram.com",
      "https://krealgram-backend.onrender.com"
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    credentials: true
  }
});

app.set('io', io);

const whitelist = [
  "http://localhost:4000",
  "http://127.0.0.1:4000",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://krealgram.vercel.app",
  "http://krealgram.vercel.app",
  "https://krealgram.com",
  "http://krealgram.com",
  "https://www.krealgram.com",
  "http://www.krealgram.com",
  "https://krealgram-backend.onrender.com",
  "krealgram.vercel.app",
  "krealgram.com",
  "www.krealgram.com"
];

// Настройки CORS
const corsOptions = {
  origin: [
    'http://localhost:4000', 
    'https://localhost:4000', 
    'https://krealgram.com',
    'https://www.krealgram.com',
    'https://krealgram-backend.onrender.com',
    /\.krealgram\.com$/  // Поддержка поддоменов
  ],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
  optionsSuccessStatus: 200
};

app.use(cors(corsOptions));

app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ limit: '50mb', extended: true }));

app.get('/', (req, res) => {
  res.send('Krealgram API is working!');
});

// Убраны API `/api/token-status` и `/api/refresh-token` — токены обновляются вручную скриптом

// Роут для обработки Google OAuth callback
app.get('/auth/google/callback', (req, res) => {
  const { code } = req.query;
  
  if (code) {
    res.send(`
      <html>
        <head><title>Google Drive Authorization</title></head>
        <body>
          <h2>✅ Код авторизации получен!</h2>
          <p>Код: <code>${code}</code></p>
          <p>Теперь запустите в терминале:</p>
          <pre>node simple-token.js "${code}"</pre>
        </body>
      </html>
    `);
  } else {
    res.send(`
      <html>
        <head><title>Google Drive Authorization</title></head>
        <body>
          <h2>❌ Ошибка авторизации</h2>
          <p>Код авторизации не получен.</p>
        </body>
      </html>
    `);
  }
});

const authRoutes = require('./routes/authRoutes');
const postRoutes = require('./routes/postRoutes');
const userRoutes = require('./routes/userRoutes');
const commentRoutes = require('./routes/commentRoutes');
const searchRoutes = require('./routes/searchRoutes');
const likeRoutes = require('./routes/likeRoutes');
const conversationRoutes = require('./routes/conversationRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const adminRoutes = require('./routes/adminRoutes');

app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/users', userRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/likes', likeRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/notifications', notificationRoutes);

// Health check route
app.get('/health', (req, res) => {
  const memoryUsage = process.memoryUsage();
  const formatMemory = (bytes) => (bytes / 1024 / 1024).toFixed(2) + ' MB';

  res.status(200).json({
    status: 'healthy',
    uptime: process.uptime(),
    memoryUsage: {
      rss: formatMemory(memoryUsage.rss),
      heapTotal: formatMemory(memoryUsage.heapTotal),
      heapUsed: formatMemory(memoryUsage.heapUsed),
      external: formatMemory(memoryUsage.external),
      arrayBuffers: formatMemory(memoryUsage.arrayBuffers)
    },
    timestamp: new Date().toISOString()
  });
});

// System status route for monitoring
app.get('', (req, res) => {
  try {
    const memoryUsage = process.memoryUsage();
    const os = require('os');
    const fs = require('fs');
    const path = require('path');
    
    const formatMemory = (bytes) => (bytes / 1024 / 1024).toFixed(2) + ' MB';
    const formatBytes = (bytes) => (bytes / 1024 / 1024).toFixed(2) + ' MB';
    
    // Получаем размер temp папки
    const tempPath = path.join(__dirname, 'temp');
    let tempSize = 0;
    let tempFileCount = 0;
    
    if (fs.existsSync(tempPath)) {
      const getDirSize = (dir) => {
        let size = 0;
        let count = 0;
        try {
          const files = fs.readdirSync(dir);
          for (const file of files) {
            const filePath = path.join(dir, file);
            const stats = fs.statSync(filePath);
            if (stats.isDirectory()) {
              const subResult = getDirSize(filePath);
              size += subResult.size;
              count += subResult.count;
            } else {
              size += stats.size;
              count++;
            }
          }
        } catch (error) {
          console.error('Error calculating directory size:', error.message);
        }
        return { size, count };
      };
      
      const tempResult = getDirSize(tempPath);
      tempSize = tempResult.size;
      tempFileCount = tempResult.count;
    }
    
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      memory: {
        rss: formatMemory(memoryUsage.rss),
        heapTotal: formatMemory(memoryUsage.heapTotal),
        heapUsed: formatMemory(memoryUsage.heapUsed),
        external: formatMemory(memoryUsage.external),
        arrayBuffers: formatMemory(memoryUsage.arrayBuffers)
      },
      system: {
        totalMemory: formatMemory(os.totalmem()),
        freeMemory: formatMemory(os.freemem()),
        cpuUsage: os.loadavg(),
        platform: os.platform(),
        arch: os.arch(),
        nodeVersion: process.version
      },
      storage: {
        tempDirectorySize: formatBytes(tempSize),
        tempFileCount: tempFileCount,
        tempDirectoryPath: tempPath
      }
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

app.use('/api/admin', adminRoutes);

// Тестовый endpoint для проверки видео
app.get('/api/test-video/:fileId', async (req, res) => {
  const fileId = req.params.fileId;
  const drive = require('./config/googleDrive');
  
  try {
    console.log(`[TEST-VIDEO] Тестируем видео файл ${fileId}`);
    
    // Получаем метаданные
    const meta = await drive.drive.files.get({
      fileId,
      fields: 'name, mimeType, size'
    });
    
    console.log(`[TEST-VIDEO] Метаданные:`, meta.data);
    
    // Загружаем первые 1024 байта для проверки
    const testBuffer = await drive.drive.files.get({
      fileId,
      alt: 'media'
    }, { 
      responseType: 'arraybuffer',
      headers: {
        'Range': 'bytes=0-1023'
      }
    });
    
    console.log(`[TEST-VIDEO] Первые 1024 байта:`, testBuffer.data.byteLength);
    console.log(`[TEST-VIDEO] Первые 16 байт:`, Buffer.from(testBuffer.data.slice(0, 16)).toString('hex'));
    
    res.json({
      success: true,
      metadata: meta.data,
      testBytes: testBuffer.data.byteLength,
      firstBytes: Buffer.from(testBuffer.data.slice(0, 16)).toString('hex')
    });
  } catch (error) {
    console.error(`[TEST-VIDEO] Ошибка:`, error.message);
    res.status(500).json({ error: error.message });
  }
});

// Endpoint для получения метаданных файла
app.get('/api/file-metadata/:fileId', async (req, res) => {
  const fileId = req.params.fileId;
  const drive = require('./config/googleDrive');
  
  try {
    if (!drive.isInitialized) {
      return res.status(500).json({ error: 'Google Drive not initialized' });
    }

    const meta = await drive.drive.files.get({
      fileId,
      fields: 'name, mimeType, size'
    });
    
    // Исправляем кодировку имени файла
    let fileName = meta.data.name || 'file';
    try {
      // Пытаемся исправить кодировку для кириллицы
      if (fileName.includes('Ð')) {
        fileName = decodeURIComponent(escape(fileName));
      }
    } catch (e) {
      console.log(`[FILE-METADATA] Не удалось исправить кодировку для ${fileId}:`, e.message);
    }
    
    res.json({
      success: true,
      fileName: fileName,
      mimeType: meta.data.mimeType || 'application/octet-stream',
      size: meta.data.size || 0
    });
  } catch (error) {
    console.error(`[FILE-METADATA] Ошибка получения метаданных для ${fileId}:`, error.message);
    res.status(404).json({ error: 'File not found' });
  }
});

// Старые ссылки и письма: байты медиа Render не отдаёт (KG1), только редирект на CDN Google / Worker.
// Редирект строго по fileId из regex — произвольный URL принять нельзя (open redirect).
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;
app.get('/api/proxy-drive/:id', (req, res) => {
  const fileId = req.params.id;
  if (!DRIVE_ID_RE.test(fileId)) {
    return res.status(400).send('Invalid file id');
  }
  const mediaBase = (process.env.MEDIA_URL || '').replace(/\/+$/, '');
  let target;
  if (req.query.type === 'video') {
    target = mediaBase
      ? `${mediaBase}/${fileId}.mp4`
      : `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
  } else {
    target = `https://lh3.googleusercontent.com/d/${fileId}=w1080`;
  }
  res.set('Cache-Control', 'public, max-age=86400');
  res.redirect(302, target);
});

io.on('connection', async (socket) => {
  const userId = socket.handshake.query.userId;
  if (userId) {
    socket.join(userId);
    try {
      const User = require('./models/userModel');
      
      // Проверяем состояние подключения к базе данных
      if (User.db.readyState === 1) {
        await User.findByIdAndUpdate(userId, {
          isOnline: true,
          lastActive: new Date()
        });
      } else {
        console.log('Database not ready, skipping user online status update');
      }
    } catch (error) {
      // Проверяем тип ошибки
      if (error.name === 'PoolClearedOnNetworkError' || 
          error.name === 'MongoNetworkError' || 
          error.name === 'MongoServerSelectionError') {
        console.log('Network error during user online status update');
      } else {
        console.error('Error updating user online status:', error);
      }
    }
  }

  socket.on('disconnect', async () => {
    if (userId) {
      try {
        const User = require('./models/userModel');
        
        // Проверяем состояние подключения к базе данных
        if (User.db.readyState === 1) {
          await User.findByIdAndUpdate(userId, {
            isOnline: false,
            lastActive: new Date()
          });
        } else {
          console.log('Database not ready, skipping user offline status update');
        }
      } catch (error) {
        // Проверяем тип ошибки
        if (error.name === 'PoolClearedOnNetworkError' || 
            error.name === 'MongoNetworkError' || 
            error.name === 'MongoServerSelectionError') {
          console.log('Network error during user offline status update');
        } else {
          console.error('Error updating user offline status:', error);
        }
      }
    }
  });
});

const PORT = process.env.PORT || 3000;

// Запуск сервера с обработкой ошибок
const startServer = () => {
  const httpServer = app.listen(PORT, () => {
    console.log(`[SERVER] 🚀 Server running on port ${PORT}`);
    startUserStatusUpdater();
    resetAllUsersToOffline();
  });

  httpServer.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[SERVER] ❌ Port ${PORT} is already in use`);
      console.log('[SERVER] 🔄 Trying to kill existing process...');
      
      // Пытаемся найти и убить процесс на порту 3000
      const { exec } = require('child_process');
      exec(`lsof -ti:${PORT} | xargs kill -9`, (err) => {
        if (err) {
          console.error('[SERVER] ❌ Failed to kill existing process:', err);
          process.exit(1);
        } else {
          console.log('[SERVER] ✅ Existing process killed, restarting...');
          setTimeout(startServer, 1000);
        }
      });
    } else {
      console.error('[SERVER] ❌ Server error:', error);
      process.exit(1);
    }
  });

  return httpServer;
};

// Мониторинг памяти
const monitorMemory = () => {
  const memoryUsage = process.memoryUsage();
  const formatMemory = (bytes) => (bytes / 1024 / 1024).toFixed(2) + ' MB';

  console.log('[MEMORY_MONITOR] Memory Usage:', {
    rss: formatMemory(memoryUsage.rss),
    heapTotal: formatMemory(memoryUsage.heapTotal),
    heapUsed: formatMemory(memoryUsage.heapUsed),
    external: formatMemory(memoryUsage.external),
    arrayBuffers: formatMemory(memoryUsage.arrayBuffers)
  });

  // Если используется более 80% памяти, логируем предупреждение
  const memoryThreshold = 0.8;
  const totalMemory = require('os').totalmem();
  const usedMemory = memoryUsage.rss;
  const memoryUsagePercentage = usedMemory / totalMemory;

  if (memoryUsagePercentage > memoryThreshold) {
    console.warn(`[MEMORY_ALERT] High memory usage: ${(memoryUsagePercentage * 100).toFixed(2)}%`);
    
    // Принудительный запуск сборщика мусора
    if (global.gc) {
      console.log('[MEMORY_MONITOR] Forcing garbage collection');
      global.gc();
    }
  }
};

const server = startServer();

// Мониторинг памяти (только в development)
if (process.env.NODE_ENV !== 'production') {
  // Запускаем мониторинг памяти каждые 15 минут (вместо 5)
  setInterval(monitorMemory, 15 * 60 * 1000);
  
  // Первый запуск сразу после старта
  monitorMemory();
}