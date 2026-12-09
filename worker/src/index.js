// krealgram-media: отдаёт файлы Google Drive по fileId с Range и кэшем Cloudflare.
// GET https://<worker>/<fileId>[.mp4|.jpg|...]
// Источник: Drive API от имени владельца (OAuth: секреты GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
// GOOGLE_REFRESH_TOKEN) — так Google не режет доступ к популярным расшаренным файлам, как это было
// с публичными ссылками (для этого раньше и был прокси на бэкенде). Без секретов — DRIVE_KEY или
// публичная ссылка drive.usercontent.google.com.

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

// access token владельца живёт ~1 ч; держим в памяти изолята и обновляем заранее
let tokenCache = { value: '', exp: 0 };
async function ownerToken(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN) return '';
  if (tokenCache.value && Date.now() < tokenCache.exp - 120000) return tokenCache.value;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  if (!r.ok) return '';
  const j = await r.json();
  tokenCache = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return tokenCache.value;
}

// С токеном владельца отдаём только файлы из папок Krealgram (ALLOWED_FOLDERS через запятую),
// иначе по ID можно было бы достать любой личный файл с Drive.
const folderOk = new Map(); // id -> true/false, на время жизни изолята
async function inKrealgramFolder(id, env, token) {
  if (folderOk.has(id)) return folderOk.get(id);
  const allowed = String(env.ALLOWED_FOLDERS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.length) return false;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=parents,trashed&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  let ok = false;
  if (r.ok) {
    const j = await r.json();
    ok = !j.trashed && Array.isArray(j.parents) && j.parents.some((p) => allowed.includes(p));
  }
  if (folderOk.size > 5000) folderOk.clear();
  folderOk.set(id, ok);
  return ok;
}

const source = async (id, env, range) => {
  const headers = range ? { Range: range } : {};
  const token = await ownerToken(env);
  if (token) {
    if (await inKrealgramFolder(id, env, token)) {
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, {
        headers: { ...headers, Authorization: `Bearer ${token}` },
      });
      const o = new Response(r.body, r); o.headers.set('X-Media-Source', 'owner'); return o;
    }
    // вне папок Krealgram: только публичная ссылка (личные файлы владельца так не достать)
  }
  const url = env.DRIVE_KEY
    ? `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${env.DRIVE_KEY}`
    : `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  const r = await fetch(url, { headers });
  const o = new Response(r.body, r); o.headers.set('X-Media-Source', 'public'); return o;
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
