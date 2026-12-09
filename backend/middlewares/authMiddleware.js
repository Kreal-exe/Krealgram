const jwt = require('jsonwebtoken');
const User = require('../models/userModel');

// B-17: lastActive пишем не чаще раза в 5 минут на пользователя, а не на каждый запрос.
// Пользователя грузим узким select (контроллерам нужны только _id, username, avatar).
const LAST_ACTIVE_INTERVAL_MS = 60 * 1000; // меньше порога userStatusUpdater (5 мин), иначе активный пользователь «мигает» offline
const USER_SELECT = '_id username avatar';
const lastActiveWrites = new Map(); // userId -> время последней записи

const touchLastActive = (userId) => {
  const key = String(userId);
  const now = Date.now();
  const prev = lastActiveWrites.get(key);
  if (prev && now - prev < LAST_ACTIVE_INTERVAL_MS) return;
  lastActiveWrites.set(key, now);
  if (lastActiveWrites.size > 10000) {
    for (const [k, t] of lastActiveWrites) {
      if (now - t >= LAST_ACTIVE_INTERVAL_MS) lastActiveWrites.delete(k);
    }
  }
  // Без await: запись не задерживает ответ; updateOne не гоняет валидацию схемы
  Promise.resolve(User.updateOne({ _id: userId }, { $set: { lastActive: new Date(now) } }))
    .catch((e) => console.error('lastActive update failed:', e && e.message));
};

const authMiddleware = async (req, res, next) => {
  try {
    // Получаем токен из заголовка
    const token = req.header('Authorization')?.replace('Bearer ', '');
    
    if (!token) {
      return res.status(401).json({ message: 'Требуется авторизация.' });
    }

    // Проверяем токен
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Находим пользователя
    const user = await User.findById(decoded.id).select(USER_SELECT);
    
    if (!user) {
      return res.status(401).json({ message: 'Пользователь не найден.' });
    }

    // Обновляем только lastActive, но не isOnline
    // isOnline управляется только через WebSocket подключения и logout
    touchLastActive(user._id);

    // Добавляем пользователя в объект запроса
    req.user = user;
    req.token = token;
    
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ message: 'Неверный токен.' });
    }
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Токен истек.' });
    }
    console.error('Ошибка аутентификации:', error);
    res.status(500).json({ message: 'На сервере произошла ошибка при аутентификации.', error: error.message });
  }
};

// Опциональный middleware - не блокирует запрос, если нет токена
const optionalAuthMiddleware = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    
    if (!token) {
      // Если токена нет, просто продолжаем без установки req.user
      return next();
    }

    // Проверяем токен
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Находим пользователя
    const user = await User.findById(decoded.id).select(USER_SELECT);
    
    if (!user) {
      // Если пользователь не найден, просто продолжаем без установки req.user
      return next();
    }

    // Обновляем lastActive (не чаще раза в 5 минут)
    touchLastActive(user._id);

    // Добавляем пользователя в объект запроса
    req.user = user;
    req.token = token;
    
    next();
  } catch (error) {
    // При любых ошибках с токеном просто продолжаем без авторизации
    next();
  }
};

module.exports = authMiddleware;
module.exports.optionalAuth = optionalAuthMiddleware;
module.exports._lastActiveWrites = lastActiveWrites; // для тестов 