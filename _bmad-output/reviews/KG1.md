HIGH: 0

# Ревью KG1 — медиа мимо бэкенда

Дифф: `git diff dc00927 561bf92` + правка слияния `4c0f94d` (frontend/api/og/post.js). Рабочее дерево к моменту ревью уже на KG3 (158badf); frontend/worker/api после 4c0f94d не менялись, бэкенд смотрел по `git show 561bf92:`.

MEDIUM: 3 · LOW: 6

## Что проверено и чисто
- Недоопределённые идентификаторы: все .js/.jsx из frontend/src, frontend/api, backend/index.js, worker, api/og прогнаны через @babel/traverse (глобалы без привязки). Единственная находка — Profile.jsx:182 (M3, до KG1).
- Импорты: каждый именованный импорт из относительных модулей сверен с экспортами файла (скрипт) — 0 «NO EXPORT», 0 «MISSING FILE».
- `grep -rn "urlUtils|FeedVideoPreloader|VideoStoriesPreloader|useVideoPreloader|videoCache|VideoPreloader|VideoPlayer" frontend/src` — 0 совпадений (кроме самих удалённых файлов).
- 302 в `/api/proxy-drive/:id` (561bf92:backend/index.js:348-364): id проверен `^[A-Za-z0-9_-]{20,64}$`, цель — фиксированные хосты (lh3, drive.usercontent) или env `MEDIA_URL`; параметр `type` только выбирает ветку. Open redirect нет.
- mediaUrl.js на 10 входах (uc?id, proxy-drive?type=thumbnail, file/d, Cloudinary, `/uploads/..`, `//evil`, `javascript:`, чужой хост с `?id=`) — результаты верные: Drive -> lh3 / Worker, внешний https как есть, остальное ''. Чужой хост с `?id=` Drive-ссылкой не считается.
- Worker: путь жёстко `^/<id 20-64>(.ext)?$`, обхода через путь/query нет; Range пробрасывается; CORS и Expose-Headers для Content-Range есть; Set-Cookie снимается.
- HEIC: превью при падении sharp = `drive.google.com/uc?id=` (uploadMiddleware.js), фронт превращает в lh3; на клиенте HEIC конвертирует heic2any (CreatePost, imageUtils) — загрузка не сломана.
- Слушатели onError: `handleImageError` и `refreshAvatarOnError` не вешают слушателей, только ставят `src` один раз по флагу `dataset.mediaRetry`; бесконечного цикла нет (проверка `endsWith(placeholder)`).
- Уведомления: бэкенд отдаёт `mediaType`, `thumbnailUrl`, `youtubeData` в populate (notificationController.js:38-41), значит `isVideoPost` в getPostPreviewSrc работает.

## Находки

| # | Серьёзность | Файл:строка | Суть | Доказательство | Починка |
|---|---|---|---|---|---|
| 1 | MEDIUM | worker/src/index.js:68-73 | Промах кэша на Range-запросе: параллельно с ответом Worker качает с Drive ВЕСЬ файл (до 100 МБ) ради `cache.put`. Дедупликации нет: браузер шлёт 2-3 Range подряд, каждый запускает свою полную закачку. На `workers.dev` (workers_dev = true в wrangler.toml, README п.4 сам пишет, что надёжный Cache API только на custom domain) put не сохраняется, и каждый просмотр ролика даёт 1+N лишних скачиваний с Drive (квота «Too many users» -> 403 у зрителей) | `ctx.waitUntil(source(id, env, null).then((full) => full.ok && cache.put(...)))` в ветке `else` (up.status 206) | Наполнять кэш только когда это Range с началом 0 и один раз (флаг в кэше/KV) или вообще не наполнять на 206; до привязки custom domain не делать фоновой закачки |
| 2 | MEDIUM | worker/src/index.js:6-10, 41-47 | Worker — открытый прокси к любому публичному файлу Drive: `ACAO: *`, проверки Referer/Origin нет, любой 28-символьный fileId отдаётся с кэшем на год. Чужой может гонять трафик и квоту Drive/Cloudflare через ваш адрес | `'Access-Control-Allow-Origin': '*'` + ID_RE принимает любой id | Проверять `Origin`/`Referer` на домены Krealgram для GET из браузера (или принять риск и записать в README); лимит по размеру уже есть |
| 3 | MEDIUM | frontend/src/components/User/Profile.jsx:182 (до KG1, замечено, не относится к KG1) | `FollowersModal` — отдельный компонент, `getProfilePath` определена внутри `Profile` (строка 271), в модалке не видна: открытие списка подписчиков/подписок с пользователем, у которого есть username, падает `ReferenceError` и сносит дерево | `grep` на 561bf92: объявление только на :271, использование на :182 в `const FollowersModal` (:135); та же ошибка была в dc00927:197 | Вынести `getProfilePath` на уровень модуля или передать пропсом. Отдельной историей, KG1 не трогать |
| 4 | LOW | frontend/.env, frontend/vercel.json | `VITE_MEDIA_URL` нигде не задана в репозитории. Пока не задана в Vercel, ролики идут напрямую `drive.usercontent...&confirm=t` (mediaUrl.js:53-55): на крупных файлах Google может отдать страницу-заглушку, и критерий «206 через Worker» не выполним. Бэкенд-редирект так же зависит от `MEDIA_URL` на Render | mediaUrl.js:15 `import.meta.env.VITE_MEDIA_URL \|\| ''`; в репозитории переменная упомянута только в mediaUrl.js, imageUtils.js, README | Шаг выкатки: после деплоя Worker задать `VITE_MEDIA_URL` (Vercel) и `MEDIA_URL` (Railway/Render), пересобрать фронт; проверить `curl -sI -H "Range: bytes=0-1023"` на 206 |
| 5 | LOW | frontend/src/utils/mediaUrl.js:70-79 + imageUtils.js:229 | Флаг `img.dataset.mediaRetry` живёт на DOM-узле. Если React переиспользует тот же `<img>` под другой пост/аватар (смена `src` без пересоздания), у нового адреса первый сбой сразу уйдёт в placeholder, повтор через Worker потерян | `if (!img.dataset.mediaRetry) { img.dataset.mediaRetry = '1'; ...` — флаг не сбрасывается при смене src | Хранить в флаге сам адрес (`dataset.mediaRetry = value`) и сравнивать |
| 6 | LOW | frontend/src/utils/imageUtils.js:236-243 | `getAvatarUrlWithCacheBuster(..., true)` дописывает `?t=` к lh3-адресу вида `.../d/<id>=w150`, получается `=w150?t=...` — Google не разберёт размер. Сейчас функция нигде не вызывается (grep), `initializeAvatarCache` закомментирован в App.jsx:135 | `return \`${baseUrl}${separator}t=...\`` | Удалить мёртвые функции кэш-бастера или не трогать lh3-адреса |
| 7 | LOW | backend/controllers/searchController.js:121 (без правок KG1) | Для видео-поста без превью `thumbnailUrl = imageUrl` (сам ролик). SearchPage берёт его первым источником в getPostPreviewSrc (videoUtils.js:55), получается lh3-адрес файла-ролика: картинки нет, срабатывает onError -> placeholder. Тихо, но в поиске у таких постов вместо видео-заглушки общий placeholder | `if (!thumbnailUrl && imageUrl) { thumbnailUrl = imageUrl; }` | В getPostPreviewSrc для видео игнорировать `thumbnailUrl`, равный `image`; либо поправить контроллер |
| 8 | LOW | frontend/api/og/post.js:164-171 | OG-картинка берёт `imageUrl` третьим кандидатом; у видео-поста без `thumbnailUrl` это ролик -> lh3 отдаёт не картинку, превью в мессенджерах пустое (раньше было так же через прокси). Не регрессия, но KG1 переписал этот участок | `imageCandidates = [thumbnailUrl, imageUrl, gifPreview, ...]` | Для `mediaType === 'video'` пропускать `imageUrl` |
| 9 | LOW | frontend/src/components/Messages/SharedPost.jsx:28-34 | После правки массив `videoImageSources` остался неиспользуемым (мёртвый код) | `const videoImageSources = [...]` — дальше нигде не читается | Удалить |

## Не нашёл
- Остатков вызовов удалённых функций, потерянных импортов `getImageUrl`/`getVideoUrl` в изменённых jsx — нет.
- YouTube-посты: ветки Post.jsx/PostModal не менялись, внешние https проходят `imageSrc/videoSrc` как есть.
- Аватары: везде `getAvatarThumbnailUrl/getAvatarUrl` -> lh3 `=w150/=w400`, у `<img>` есть onError на `/default-avatar.png` (кроме Search.jsx и Messages поиска — там и раньше placeholder не ставился, не регрессия).

## deslop-please
`.deslop-please.allow` в проекте нет, прогон не выполнялся.

## Паритет
паритет: интерфейс 1440 и 390 не менялся по коду — да. CSS не тронут (удалён только VideoPlayer.css, импортов нет), разметка и порядок блоков те же; добавлены `loading="lazy"`, `decoding="async"`, `preload="metadata"`, `poster` у ролика в ленте и выбор превью (видео без отдельного превью теперь показывает заглушку вместо кадра ролика) — одинаково на обоих ширинах, различий по `window.innerWidth` не добавлено. Браузерную проверку 1440/390 и список запросов (критерий 0 запросов к proxy-drive) я не запускал: ревью только код и git.

LOOP-RESULT: KG1-review done — HIGH 0, MEDIUM 3 (Worker: фоновая закачка и открытый прокси; Profile.jsx:182 до KG1), LOW 6
