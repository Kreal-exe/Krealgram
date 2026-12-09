// Простой лимитер запросов без внешних зависимостей: окно + счётчик по IP.
// Ключ — req.ip. За прокси (Render) без app.set('trust proxy', 1) это один адрес на всех;
// включение trust proxy — в истории KG3 (index.js).

function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 10, message } = {}) {
  const hits = new Map(); // ip -> { count, resetAt }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.min(windowMs, 60 * 1000));
  if (typeof timer.unref === 'function') timer.unref();

  return function rateLimiter(req, res, next) {
    const key = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      if (typeof res.set === 'function') res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        message: message || 'Too many requests. Please try again later.'
      });
    }
    return next();
  };
}

module.exports = { createRateLimiter };
