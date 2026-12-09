// KG10: POST /api/uploads/session — resumable-сессия Drive для прямой загрузки из браузера
const { KINDS, hasKind, createUploadSession, sendUploadError } = require('../utils/directUpload');
const { isAllowedOrigin } = require('../utils/allowedOrigins');

exports.createSession = async (req, res) => {
  try {
    const { kind, name, mimeType, size } = req.body || {};

    if (!hasKind(kind)) {
      return res.status(400).json({ message: 'Неизвестный вид загрузки.' });
    }
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ message: 'Не указано имя файла.' });
    }
    if (typeof mimeType !== 'string' || !KINDS[kind].mimes.includes(mimeType)) {
      return res.status(400).json({ message: 'Тип файла не разрешён для этого вида загрузки.' });
    }
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
      return res.status(400).json({ message: 'Некорректный размер файла.' });
    }
    if (size > KINDS[kind].maxBytes) {
      return res.status(413).json({ message: 'Файл слишком большой.', maxBytes: KINDS[kind].maxBytes });
    }

    // Сессию Drive привязываем к Origin фронта (иначе браузерный PUT упрётся в CORS); чужой origin — отказ
    const origin = req.get('Origin');
    if (!isAllowedOrigin(origin)) {
      return res.status(403).json({ message: 'Origin не разрешён.' });
    }

    const session = await createUploadSession({
      uid: req.user._id || req.user.id,
      kind,
      name,
      mimeType,
      size,
      origin
    });
    return res.status(200).json(session);
  } catch (error) {
    try {
      return sendUploadError(res, error);
    } catch (e) {
      console.error('[UPLOAD_SESSION] Ошибка:', e && e.message);
      return res.status(500).json({ message: 'Не удалось создать сессию загрузки.' });
    }
  }
};
