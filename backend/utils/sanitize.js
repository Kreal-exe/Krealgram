const crypto = require('crypto');

// Экранирует спецсимволы regex во вводе пользователя.
function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// sha256-хэш токена (в базе хранится хэш, пользователю уходит сырой токен).
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// true, если все значения — строки (защита от NoSQL-инъекции объектом в теле запроса).
function allStrings(...values) {
  return values.every((v) => typeof v === 'string');
}

module.exports = { escapeRegex, hashToken, allStrings };
