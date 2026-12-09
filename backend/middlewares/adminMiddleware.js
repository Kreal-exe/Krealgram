// Доступ только для админов. Роли в userModel нет, поэтому список ID задаётся
// переменной окружения ADMIN_USER_IDS (через запятую). Без переменной — 403 всем.
// Использовать после authMiddleware.
const adminMiddleware = (req, res, next) => {
  const ids = (process.env.ADMIN_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const userId = req.user && (req.user._id || req.user.id);
  if (!userId || !ids.includes(String(userId))) {
    return res.status(403).json({ message: 'Доступ запрещён.' });
  }
  next();
};

module.exports = adminMiddleware;
