// Разрешённые origin для CORS и для создания сессий прямой загрузки в Drive (KG10)
const isProd = process.env.NODE_ENV === 'production';
// Дополнительные домены без правки кода: CORS_ORIGINS=https://a.example,https://b.example
const extraOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const prodOrigins = [
  'https://krealgram.vercel.app',
  'https://krealgram.com',
  'https://www.krealgram.com',
  ...extraOrigins
];
const devOrigins = [
  'http://localhost:4000',
  'https://localhost:4000',
  'http://127.0.0.1:4000'
];
const allowedOrigins = isProd ? prodOrigins : [...prodOrigins, ...devOrigins];
const subdomainPattern = /\.krealgram\.com$/; // поддомены, как в corsOptions

const isAllowedOrigin = (origin) =>
  typeof origin === 'string' && origin !== '' &&
  (allowedOrigins.includes(origin) || subdomainPattern.test(origin));

module.exports = { allowedOrigins, subdomainPattern, isAllowedOrigin };
