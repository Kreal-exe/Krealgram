// Общий обработчик ошибок Express (B-32): в production детали исключения не отдаём
const errorHandler = (err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  console.error('[SERVER] Unhandled error:', err);
  if (res.headersSent) return next(err);
  const body = { message: status >= 500 ? 'Server error.' : (err.message || 'Request error.') };
  if (status >= 500 && process.env.NODE_ENV !== 'production') body.error = err.message;
  res.status(status).json(body);
};

module.exports = errorHandler;
