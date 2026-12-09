// Единственный модуль построения медиа-URL (KG1).
// Файлы лежат на Google Drive (публичные), в БД — https://drive.google.com/uc?id=<id>.
// Картинки браузер берёт напрямую с CDN Google (lh3), ролики — через Cloudflare Worker
// (VITE_MEDIA_URL) или прямой ссылкой drive.usercontent. Бэкенд байты медиа не отдаёт.

const ID_BODY = '[A-Za-z0-9_-]{20,64}';
const BARE_ID_RE = new RegExp(`^${ID_BODY}$`);
const PROXY_RE = new RegExp(`/api/proxy-drive/(${ID_BODY})(?:[?#/]|$)`); // старые прокси-URL в данных
const QUERY_ID_RE = new RegExp(`[?&]id=(${ID_BODY})(?:[&#]|$)`);
const FILE_D_RE = new RegExp(`/file/d/(${ID_BODY})(?:[/?#=]|$)`);
const D_RE = new RegExp(`/d/(${ID_BODY})(?:[/?#=]|$)`);
const GOOGLE_HOST_RE = /^https?:\/\/(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|lh3\.googleusercontent\.com)\//i;
const ANY_PROXY_RE = /\/api\/proxy-drive\//;

// Worker на Cloudflare (media.krealgram.com): прямые ссылки Drive браузер получает с 403, а Google режет частые запросы к расшаренным файлам
const MEDIA_URL = (import.meta.env.VITE_MEDIA_URL || (import.meta.env.DEV ? '' : 'https://media.krealgram.com')).replace(/\/+$/, '');

export const IMAGE_WIDTHS = { avatar: 150, avatarLarge: 400, feed: 1080, grid: 400 };

const asString = (value) => (typeof value === 'string' ? value.trim() : '');

/** fileId Google Drive из любого формата значения; null, если это не Drive-файл. */
export const driveFileId = (value) => {
  const s = asString(value);
  if (!s) return null;
  const proxy = s.match(PROXY_RE);
  if (proxy) return proxy[1];
  if (BARE_ID_RE.test(s)) return s;
  if (!GOOGLE_HOST_RE.test(s)) return null;
  const m = s.match(QUERY_ID_RE) || s.match(FILE_D_RE) || s.match(D_RE);
  return m ? m[1] : null;
};

const isExternalUrl = (s) => /^https?:\/\//i.test(s) && !ANY_PROXY_RE.test(s);
const isStaticPath = (s) => s.startsWith('/') && !s.startsWith('//') && !ANY_PROXY_RE.test(s) && !s.startsWith('/uploads/');

/** URL картинки: Drive -> lh3 `=w<width>`, внешний https (YouTube, Cloudinary) как есть, иначе ''. */
export const imageSrc = (value, width = IMAGE_WIDTHS.feed) => {
  const s = asString(value);
  if (!s) return '';
  const id = driveFileId(s);
  // -rw: CDN отдаёт WebP; без него анимированный WebP-превью перекодируется в тяжёлый GIF (2 МБ вместо 0,3)
  if (id) return `https://lh3.googleusercontent.com/d/${id}=w${Math.round(width) || IMAGE_WIDTHS.feed}-rw`;
  if (isExternalUrl(s)) return s;
  if (isStaticPath(s)) return s; // статика фронта (/default-avatar.png)
  return '';
};

/** URL ролика: Drive -> Worker (`VITE_MEDIA_URL/<id>.mp4`) или drive.usercontent, внешний https как есть. */
export const videoSrc = (value) => {
  const s = asString(value);
  if (!s) return '';
  const id = driveFileId(s);
  if (id) {
    return MEDIA_URL
      ? `${MEDIA_URL}/${id}.mp4`
      : `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  if (isExternalUrl(s)) return s;
  if (isStaticPath(s)) return s;
  return '';
};

/** Один запасной адрес для <img onError>: Worker, если он задан и файл с Drive; иначе ''. */
export const imageFallbackSrc = (value) => {
  const id = driveFileId(value);
  return id && MEDIA_URL ? `${MEDIA_URL}/${id}` : '';
};

/** onError для <img>: один повтор через Worker, дальше placeholder (если передан). Без кэш-бастера. */
export const handleImageError = (event, value, placeholder = '') => {
  const img = event.currentTarget || event.target;
  if (!img) return;
  const fallback = imageFallbackSrc(value);
  // Флаг хранит адрес, на который уже уходили: при смене src на другой пост повтор снова доступен
  if (fallback && img.src !== fallback && img.dataset.mediaRetry !== fallback) {
    img.dataset.mediaRetry = fallback;
    img.src = fallback;
    return;
  }
  if (placeholder && !img.src.endsWith(placeholder)) img.src = placeholder;
};
