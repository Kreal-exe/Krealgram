export const DEFAULT_FRONTEND_URL =
  process.env.SHARE_FRONTEND_URL ||
  process.env.FRONTEND_PUBLIC_URL ||
  (process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : 'https://krealgram.com');

const pickBackend = (...vals) => vals.find((v) => v && !/onrender\.com/i.test(v)) || '';
export const DEFAULT_BACKEND_URL =
  pickBackend(
    process.env.SHARE_BACKEND_URL,
    process.env.BACKEND_PUBLIC_URL,
    process.env.BACKEND_API_URL,
    process.env.VITE_API_URL
  ) ||
  (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : 'https://krealgram-backend-production.up.railway.app');

const BOT_USER_AGENT_REGEX =
  /(facebookexternalhit|Twitterbot|LinkedInBot|Slackbot|TelegramBot|WhatsApp|Discordbot|vkShare|Pinterest|okhttp|W3C_Validator|Googlebot|bingbot|Applebot|YandexBot|DuckDuckBot|ia_archiver|Facebot|Embedly|Slack-ImgProxy)/i;

const escapeHtml = (value = '') =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const truncate = (value = '', maxLength = 140) => {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1)}…`;
};

const prepareText = (value, maxLength) => {
  if (!value || typeof value !== 'string') return '';
  const normalised = value.replace(/\s+/g, ' ').trim();
  return escapeHtml(truncate(normalised, maxLength));
};

// Относительные значения (fileId, пути) больше не клеим к адресу бэкенда: медиа он не отдаёт
const toAbsoluteUrl = (value) => {
  if (typeof value !== 'string' || !value) return null;
  return /^https?:\/\//i.test(value) ? value : null;
};

/**
 * Google Drive image -> direct CDN URL (lh3), 1200 px wide for link previews.
 * @param {string|null|undefined} value
 * @returns {string|null}
 */
const toDriveImageUrl = (value) => {
  if (typeof value !== 'string') return null;
  if (!/^https?:\/\/(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|lh3\.googleusercontent\.com)\//i.test(value)
    && !/\/api\/proxy-drive\//.test(value)) {
    return null;
  }
  const match =
    value.match(/[?&]id=([A-Za-z0-9_-]{20,64})/) ||
    value.match(/\/(?:file\/)?d\/([A-Za-z0-9_-]{20,64})/) ||
    value.match(/\/api\/proxy-drive\/([A-Za-z0-9_-]{20,64})/);
  return match ? `https://lh3.googleusercontent.com/d/${match[1]}=w1200` : null;
};

// Бот — только по User-Agent: обычный браузер тоже просит text/html и должен получить редирект
export const isBotRequest = (req) => {
  const userAgent = req.headers['user-agent'] || '';
  return BOT_USER_AGENT_REGEX.test(userAgent);
};

const BACKEND_TIMEOUT_MS = 3000;

const handler = async (req, res) => {
  const { id } = req.query;

  if (!id) {
    res.status(400).send('Missing required post id');
    return;
  }

  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
  const protocolHeader = req.headers['x-forwarded-proto'] || 'https';

  const frontendOrigin =
    process.env.SHARE_FRONTEND_URL ||
    (hostHeader
      ? `${protocolHeader}://${hostHeader}`
      : DEFAULT_FRONTEND_URL);

  const backendOrigin =
    process.env.SHARE_BACKEND_URL ||
    DEFAULT_BACKEND_URL;

  const canonicalUrl = `${frontendOrigin.replace(/\/$/, '')}/post/${encodeURIComponent(id)}`;
  const redirectUrl = `${frontendOrigin.replace(/\/$/, '')}/?share_redirect=${encodeURIComponent(`post/${id}`)}`;

  let postPayload = null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), BACKEND_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${backendOrigin.replace(/\/$/, '')}/api/posts/${encodeURIComponent(id)}`,
      { signal: controller.signal }
    );
    if (!response.ok) {
      throw new Error(`Backend responded with status ${response.status}`);
    }
    const data = await response.json();
    postPayload = data?.post || data;
  } catch (error) {
    // Бэкенд недоступен или спит: отдаём общую OG-заглушку (postPayload остаётся null)
    console.error('[og/post] Failed to fetch post data:', error.message);
  } finally {
    clearTimeout(timeoutId);
  }

  const authorName =
    postPayload?.author?.username ||
    postPayload?.author?.email ||
    'пользователь Krealgram';
  const safeAuthorName = escapeHtml(authorName);

  const captionText = prepareText(postPayload?.caption, 160);
  const youtubeTitle = prepareText(postPayload?.youtubeData?.title, 160);
  const externalTitle = prepareText(
    postPayload?.externalVideoData?.videoInfo?.title,
    160
  );

  const baseTitle = captionText || youtubeTitle || externalTitle;
  const title = baseTitle
    ? `${safeAuthorName}: ${baseTitle}`
    : `Пост пользователя ${safeAuthorName} в Krealgram`;

  const description =
    captionText ||
    prepareText(postPayload?.externalVideoData?.videoInfo?.description, 240) ||
    prepareText(postPayload?.youtubeData?.description, 240) ||
    'Откройте пост на Krealgram и посмотрите контент целиком.';

  const imageCandidates = [
    postPayload?.thumbnailUrl,
    postPayload?.imageUrl,
    postPayload?.gifPreview,
    postPayload?.youtubeData?.thumbnailUrl,
    postPayload?.externalVideoData?.videoInfo?.thumbnail,
    postPayload?.externalVideoData?.googleDriveData?.thumbnailUrl
  ];

  const imageUrl =
    imageCandidates
      .map((item) => toDriveImageUrl(item) || toAbsoluteUrl(item))
      .find(Boolean) || `${frontendOrigin.replace(/\/$/, '')}/logo.png`;

  const videoCandidates = [
    postPayload?.videoUrl,
    postPayload?.externalVideoData?.googleDriveData?.url,
    postPayload?.youtubeData?.embedUrl
  ];

  const videoUrl = videoCandidates
    .map((item) => toAbsoluteUrl(item))
    .find(Boolean);

  const ogType =
    (postPayload?.mediaType === 'video' || postPayload?.videoUrl || videoUrl)
      ? 'video.other'
      : 'article';

  let mimeType =
    postPayload?.mimeType ||
    postPayload?.externalVideoData?.googleDriveData?.format ||
    'video/mp4';

  if (mimeType && !String(mimeType).includes('/')) {
    mimeType = `video/${mimeType}`;
  } else if (!mimeType) {
    mimeType = 'video/mp4';
  }

  const safeCanonicalUrl = escapeHtml(canonicalUrl);
  const safeImageUrl = escapeHtml(imageUrl);
  const safeVideoUrl = videoUrl ? escapeHtml(videoUrl) : null;
  const safeMimeType = escapeHtml(mimeType);
  const linkHref = escapeHtml(redirectUrl);
  const redirectScriptValue = JSON.stringify(redirectUrl);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  // Ответ общий для ботов и людей (редирект на JS, боты JS не выполняют), но на всякий случай кэш CDN делим по UA.
  res.setHeader('Vary', 'User-Agent');

  const html = `<!DOCTYPE html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <meta property="og:site_name" content="Krealgram" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${safeCanonicalUrl}" />
    <meta property="og:type" content="${ogType}" />
    <meta property="og:image" content="${safeImageUrl}" />
    <meta property="og:image:secure_url" content="${safeImageUrl}" />
    <meta property="twitter:card" content="summary_large_image" />
    <meta property="twitter:title" content="${title}" />
    <meta property="twitter:description" content="${description}" />
    <meta property="twitter:image" content="${safeImageUrl}" />
    ${safeVideoUrl ? `<meta property="og:video" content="${safeVideoUrl}" />
    <meta property="og:video:secure_url" content="${safeVideoUrl}" />
    <meta property="og:video:type" content="${safeMimeType}" />` : ''}
    <meta name="robots" content="index,follow" />
    <link rel="canonical" href="${safeCanonicalUrl}" />
  </head>
  <body>
    <p>Переходим к посту… Если вас не перенаправило автоматически, <a href="${linkHref}">нажмите здесь</a>.</p>
    <script>
      (function() {
        // Редирект всегда: краулеры превью JS не выполняют, а кэш CDN не должен запирать человека на заглушке.
        {
          window.location.replace(${redirectScriptValue});
        }
      })();
    </script>
    <noscript>
      Автоматический переход недоступен. Откройте ссылку вручную:
      <a href="${linkHref}">${linkHref}</a>
    </noscript>
  </body>
</html>`;

  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }

  res.status(200).send(html);
};

export default handler;
