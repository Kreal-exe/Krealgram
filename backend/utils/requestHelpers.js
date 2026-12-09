// Общие хелперы запросов и ответов (KG3)

// Безопасный разбор limit: целое от 1 до max; мусор и 0 -> def; отрицательное -> 1
const parseLimit = (q, def = 20, max = 50) => {
  const n = parseInt(q, 10);
  if (!Number.isFinite(n) || n === 0) return def;
  if (n < 0) return 1;
  return Math.min(n, max);
};

// Безопасный разбор номера страницы: целое >= 1
const parsePage = (q, def = 1, max = 100000) => {
  const n = parseInt(q, 10);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
};

// Текст ошибки для ответа клиенту: в проде не отдаём
const safeError = (error) =>
  process.env.NODE_ENV === 'production' ? undefined : (error && error.message);

module.exports = { parseLimit, parsePage, safeError };
