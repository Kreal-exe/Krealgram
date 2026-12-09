// KG10: прямая загрузка браузера в Google Drive (resumable-сессия, создаётся сервером)
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const googleDrive = require('../config/googleDrive');

const MB = 1024 * 1024;
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'];
const VIDEO_MIMES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];

// Допустимые типы и лимиты по виду загрузки (контракт KG-E4)
const KINDS = {
  post: { maxBytes: 100 * MB, mimes: [...IMAGE_MIMES, ...VIDEO_MIMES] },
  avatar: { maxBytes: 10 * MB, mimes: IMAGE_MIMES },
  message: { maxBytes: 100 * MB, mimes: [...IMAGE_MIMES, ...VIDEO_MIMES] },
  preview: { maxBytes: 5 * MB, mimes: ['image/webp', 'image/gif'] }
};

const TOKEN_AUDIENCE = 'krealgram-direct-upload';
const TOKEN_TTL = '1h';
const FILE_ID_RE = /^[A-Za-z0-9_-]{5,100}$/;

class UploadError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Папки как у uploadMiddleware: пост — POSTS (видео — VIDEOS), аватар, сообщение, превью — GIFS
const foldersFor = (kind, mimeType) => {
  const env = process.env;
  switch (kind) {
    case 'post':
      return String(mimeType || '').startsWith('video/')
        ? [env.GOOGLE_DRIVE_VIDEOS_FOLDER_ID || env.GOOGLE_DRIVE_POSTS_FOLDER_ID]
        : [env.GOOGLE_DRIVE_POSTS_FOLDER_ID];
    case 'avatar':
      return [env.GOOGLE_DRIVE_AVATARS_FOLDER_ID];
    case 'message':
      return [env.GOOGLE_DRIVE_MESSAGES_FOLDER_ID];
    case 'preview':
      return [env.GOOGLE_DRIVE_GIFS_FOLDER_ID || env.GOOGLE_DRIVE_PREVIEWS_FOLDER_ID];
    default:
      return [];
  }
};

const hasKind = (kind) => typeof kind === 'string' && Object.prototype.hasOwnProperty.call(KINDS, kind);

const signUploadToken = ({ uid, kind, sid }) =>
  jwt.sign({ uid: String(uid), kind, sid }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_TTL,
    audience: TOKEN_AUDIENCE
  });

const verifyUploadToken = (token) => {
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { audience: TOKEN_AUDIENCE });
  } catch (e) {
    throw new UploadError(403, 'Недействительный или просроченный uploadToken.');
  }
};

// access token OAuth-клиента Drive (OAuth2Client отдаёт {token}, GoogleAuth — строку)
const getAccessToken = async () => {
  if (!googleDrive.isInitialized || !googleDrive.auth) {
    throw new UploadError(503, 'Google Drive недоступен.');
  }
  const res = await googleDrive.auth.getAccessToken();
  const token = res && typeof res === 'object' ? res.token : res;
  if (!token) throw new UploadError(503, 'Не удалось получить доступ к Google Drive.');
  return token;
};

const safeName = (name) =>
  String(name).replace(/[\\/\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';

// Создаёт resumable-сессию Drive. Origin обязателен: Drive выставит CORS для браузерного PUT на этот origin
const createUploadSession = async ({ uid, kind, name, mimeType, size, origin }) => {
  const sid = crypto.randomBytes(8).toString('hex');
  const folder = foldersFor(kind, mimeType)[0];
  if (!folder) throw new UploadError(503, 'Папка Google Drive для этого вида не настроена.');

  const accessToken = await getAccessToken();
  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size),
        Origin: origin
      },
      body: JSON.stringify({ name: `${sid}_${safeName(name)}`, parents: [folder] })
    }
  );
  const uploadUrl = response && response.headers && response.headers.get('location');
  if (!response || !response.ok || !uploadUrl) {
    throw new UploadError(502, 'Google Drive не создал сессию загрузки.');
  }
  return {
    uploadUrl,
    uploadToken: signUploadToken({ uid, kind, sid }),
    maxBytes: KINDS[kind].maxBytes
  };
};

// {fileId, uploadToken} из JSON-тела; всё остальное (строка multipart, пусто) — не прямая загрузка
const parseDirectMedia = (media) =>
  media && typeof media === 'object' && !Array.isArray(media) &&
  typeof media.fileId === 'string' && typeof media.uploadToken === 'string'
    ? { fileId: media.fileId, uploadToken: media.uploadToken }
    : null;

// Проверяет, что файл создан сессией этого пользователя и вида, делает публичным, отдаёт URL
const finalizeDriveFile = async (fileId, uploadToken, user, kind) => {
  if (!hasKind(kind)) throw new UploadError(400, 'Неизвестный вид загрузки.');
  const payload = verifyUploadToken(uploadToken);
  const userId = String((user && (user._id || user.id)) || '');
  if (!userId || payload.uid !== userId) throw new UploadError(403, 'uploadToken выдан другому пользователю.');
  if (payload.kind !== kind) throw new UploadError(403, 'uploadToken выдан для другого вида загрузки.');
  if (typeof fileId !== 'string' || !FILE_ID_RE.test(fileId)) throw new UploadError(400, 'Некорректный fileId.');
  if (!googleDrive.isInitialized || !googleDrive.drive) throw new UploadError(503, 'Google Drive недоступен.');

  let file;
  try {
    const res = await googleDrive.drive.files.get({
      fileId,
      fields: 'id,name,mimeType,size,parents,trashed'
    });
    file = res.data;
  } catch (e) {
    const code = e && (e.code || e.status);
    if (code === 404 || code === 400) {
      throw new UploadError(400, 'Файл не найден в Google Drive (загрузка не завершена?).');
    }
    throw new UploadError(502, 'Google Drive не ответил при проверке файла.');
  }

  const cfg = KINDS[kind];
  const folders = foldersFor(kind, file.mimeType).filter(Boolean);
  if (!file || file.trashed || file.id !== fileId) throw new UploadError(403, 'Файл недоступен.');
  if (typeof file.name !== 'string' || !file.name.startsWith(`${payload.sid}_`)) {
    throw new UploadError(403, 'Файл не относится к этой сессии загрузки.');
  }
  // Дальше файл точно из нашей сессии: если проверка не прошла — убираем его в корзину, чтобы не копить мусор.
  const reject = async (status, message) => {
    try {
      await googleDrive.drive.files.update({ fileId, requestBody: { trashed: true } });
    } catch (_) { /* не мешаем ответу */ }
    throw new UploadError(status, message);
  };
  if (!Array.isArray(file.parents) || !file.parents.some((p) => folders.includes(p))) {
    await reject(403, 'Файл лежит не в ожидаемой папке.');
  }
  const bytes = Number(file.size);
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > cfg.maxBytes) {
    await reject(413, 'Размер файла вне допустимого.');
  }
  if (!cfg.mimes.includes(file.mimeType)) await reject(400, 'Тип файла не разрешён.');

  await googleDrive.drive.permissions.create({
    fileId,
    requestBody: { role: 'reader', type: 'anyone' }
  });

  return {
    fileId,
    url: `https://drive.google.com/uc?id=${fileId}`,
    mimeType: file.mimeType,
    size: bytes,
    name: file.name.slice(payload.sid.length + 1)
  };
};

// Единый ответ на UploadError; чужие ошибки пробрасываются
const sendUploadError = (res, error) => {
  if (error instanceof UploadError) return res.status(error.status).json({ message: error.message });
  throw error;
};

module.exports = {
  KINDS,
  UploadError,
  hasKind,
  foldersFor,
  createUploadSession,
  parseDirectMedia,
  finalizeDriveFile,
  signUploadToken,
  verifyUploadToken,
  sendUploadError
};
