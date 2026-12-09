// krealgram-media: отдаёт файлы Google Drive по fileId с Range и кэшем Cloudflare.
// GET https://<worker>/<fileId>[.mp4|.jpg|...]
// Источник: Drive API (files/<id>?alt=media&key=), если задан секрет DRIVE_KEY,
// иначе публичная ссылка drive.usercontent.google.com.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
};
// Разрешённые сайты: ALLOWED_ORIGINS="https://krealgram.com,https://www.krealgram.com" (через запятую).
// Пусто или не задано: проверки нет. Запрос без Origin и Referer пропускается
// (прямое открытие ролика и <video> без Referer).
function allowed(req, env) {
  const list = String(env.ALLOWED_ORIGINS || '').split(',')
    .map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  if (!list.length) return true;
  const raw = req.headers.get('Origin') || req.headers.get('Referer');
  if (!raw) return true;
  try {
    return list.includes(new URL(raw).origin);
  } catch {
    return false;
  }
}

const ID_RE = /^\/([A-Za-z0-9_-]{20,64})(?:\.([a-z0-9]{2,4}))?$/;
const MAX_CACHE = 100 * 1024 * 1024; // = лимит загрузки бэкенда

const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
};

const source = (id, env, range) => {
  const url = env.DRIVE_KEY
    ? `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${env.DRIVE_KEY}`
    : `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  return fetch(url, { headers: range ? { Range: range } : {} });
};

function out(resp, state, ext) {
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(CORS)) r.headers.set(k, v);
  const ct = r.headers.get('Content-Type') || '';
  if ((!ct || ct.startsWith('application/octet-stream')) && TYPES[ext]) {
    r.headers.set('Content-Type', TYPES[ext]);
  }
  r.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  r.headers.set('Accept-Ranges', 'bytes');
  r.headers.set('X-Media-Cache', state);
  r.headers.delete('Set-Cookie');
  return r;
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: CORS });
    }
    if (!allowed(req, env)) return new Response('Forbidden', { status: 403, headers: CORS });
    const m = new URL(req.url).pathname.match(ID_RE);
    if (!m) return new Response('Not found', { status: 404, headers: CORS });
    const id = m[1];
    const ext = (m[2] || '').toLowerCase();
    const cache = caches.default;
    const key = `https://media-cache.internal/${id}`; // ключ без Range и расширения

    // 1) кэш: Cache API сам отдаёт 206 на Range, если лежит целый 200 с Content-Length
    const hit = await cache.match(new Request(key, { headers: req.headers }));
    if (hit) return out(hit, 'HIT', ext);

    // 2) промах: источник с пробросом Range (Safari требует корректный 206)
    const range = req.headers.get('Range');
    const up = await source(id, env, range);
    if (!up.ok && up.status !== 206) {
      return new Response(`Source ${up.status}`, { status: up.status, headers: CORS });
    }

    // 3) наполняем кэш целым файлом в фоне (206 в cache.put нельзя); только при CACHE_FULL=1
    //    (на workers.dev Cache API не сохраняет, фоновая закачка только жжёт квоту Drive)
    if (env.CACHE_FULL !== '1') return out(up, 'MISS', ext);
    const total = Number((up.headers.get('Content-Range') || '').split('/')[1]
      || up.headers.get('Content-Length'));
    if (total && total <= MAX_CACHE) {
      if (up.status === 200) {
        ctx.waitUntil(cache.put(new Request(key), out(up.clone(), 'FILL', ext)));
      } else {
        ctx.waitUntil(source(id, env, null).then(
          (full) => full.ok && cache.put(new Request(key), out(full, 'FILL', ext))));
      }
    }
    return out(up, 'MISS', ext);
  },
};
