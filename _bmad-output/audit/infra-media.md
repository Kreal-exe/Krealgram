# Аудит: инфраструктура и хранение медиа (Mary, bmad-analyst)

Дата: 2026-12-09. Код проекта не менялся. Секреты не печатались (только пути и имена ключей).
Что прочитал: `camoufox-browser/SKILL.md` (веб только `cf --tab audit-infra`, вкладка закрыта, `cf done` не вызывался), `RULES-agent.md` (ровно свой блок, ресерч с источниками, отчёт с честным статусом), `_bmad-output/agent-rules.md` (не коммитить, историю/epics не трогать).

Итог: 20 находок — Critical 2, High 2, Medium 9, Low 7.

## 1. Как устроено хранение (факты)

**Какой драйвер реально работает.** `backend/config/googleDrive.js` (одиночка, экспортируется как `new GoogleDriveManager()`): его `require` есть в `index.js:48,279,318,360,399`, `middlewares/uploadMiddleware.js:6`, `controllers/postController.js:10`, `userController.js:6`, `conversationController.js:5`, `services/videoDownloader.js:8`, `utils/tokenAutoRefresher.js:156`. Остальные три не подключены ни одним `require`: `config/googleDriveOAuth.js` (0 вхождений), `config/googleDrive_old.js` (0), `config/gdrive.js` (0; сам оборачивает googleDrive.js). Доказательство: `grep -rn "require(.*(googleDrive|gdrive)" backend` — никто не подключает OAuth/old/gdrive.

**Авторизация к Drive.** OAuth2 (`GOOGLE_CLIENT_ID/SECRET` + `GOOGLE_DRIVE_REFRESH_TOKEN`) через `utils/tokenAutoRefresher.js` (`googleDrive.js:17-29`); запасной путь — сервис-аккаунт `GOOGLE_DRIVE_CREDENTIALS` (`:31-62`, скоуп `drive.file`).

**Загрузка.** Маршруты `postRoutes`, `userRoutes:28,33`, `conversationRoutes:20` → `multer` на диск (`temp/input`, лимит 100 МБ, `uploadMiddleware.js:39-43`) → `uploadToGoogleDrive` (`:59`):
- Контекст по URL: пост / аватар / сообщение, папки из env `GOOGLE_DRIVE_POSTS/AVATARS/MESSAGES/VIDEOS/PREVIEWS/GIFS_FOLDER_ID` (`:71-83,121,184,216`).
- Изображение: `imageCompressor.compressImage` (≤5 МБ — отдаётся как есть; >5 МБ — sharp quality 85, формат не меняется, EXIF оставляется `.withMetadata()`, `imageCompressor.js:25-70`); `MAX_DIMENSION=1600` объявлен, нигде не применяется (`grep` — одно вхождение). Превью: `createThumbnail` 300×300 webp q75 (`imageCompressor.js:133-134`) в папку PREVIEWS (для аватара — в AVATARS как `thumb_<username>.<ext>`).
- Видео: сжатие только на клиенте (ffmpeg.wasm, `frontend/src/utils/videoCompressor.js`), сервер кладёт файл как есть (`uploadMiddleware.js:178` читает весь файл в RAM); GIF-превью 3 с, 300 px (`videoDownloader.js` ffmpeg `fps=20,scale=300:-1 -t 3`).
- Внешние видео (TikTok/Instagram/…): `services/videoDownloader.js:192,296` → `googleDrive.uploadFile` в VIDEOS; в пост пишется `externalVideoData.googleDriveData`.

**Публичность.** Единственная живая точка записи — `googleDrive.uploadFile` (`googleDrive.js:99-142`): `files.create` → сразу `permissions.create {role:'reader', type:'anyone'}` (`:120-126`). Все живые пути идут через неё (`uploadFile` вызывается из uploadMiddleware, userController, videoDownloader). Пути БЕЗ permissions есть, но мёртвые: `utils/universalThumbnailGenerator.js:76,162` и `services/simpleVideoDownloader.js:61` зовут `drive.files.create` напрямую (никто их не использует: `postController.js:11` импортирует генератор, но не вызывает). Ответ `uploadFile`: `{fileId, publicUrl: /file/d/<id>/view, directUrl, secure_url: https://drive.google.com/uc?id=<id>}`.

**Что хранится в БД (формат ссылок).**

| Модель.поле | Формат |
|---|---|
| `Post.image` (`postModel.js:9`) | `https://drive.google.com/uc?id=<fileId>` (`postController.js:113`, это `secure_url`); для YouTube — URL превью YouTube |
| `Post.videoUrl`, `Post.thumbnailUrl`, `Post.gifPreview` | `uc?id=` либо внешний URL; `thumbnailUrl` для HEIC-фолбэка — **абсолютный URL бэкенда** `…/api/proxy-drive/<id>?type=thumbnail` (`uploadMiddleware.js:149`) |
| `Post.externalVideoData.googleDriveData` (`postModel.js:80`) | `{fileId, url, thumbnailUrl, …}` — единственное место, где `fileId` лежит отдельным полем |
| `User.avatar` (`userModel.js:28`) | `uc?id=…` (валидатор требует `http…` или `/default-avatar.png`); превью аватара **не хранится**, ищется по имени файла в Drive при каждом запросе |
| `Conversation.messages.media` (`conversationModel.js:23-33`) | `{type, url, filename, youtubeId, thumbnail}` |
| `Video` (`videoModel.js`) | `image`, `videoUrl`, `thumbnailUrl`, `gifPreview` |
| Исторические | Cloudinary (в истории git — `USE_CLOUDINARY`), `/uploads/…`, `/opt/render/…` (`mediaUrlResolver.js:76`) — файлы на эфемерном диске Render, скорее всего потеряны |

Фронт при каждом показе переписывает `drive.google.com/…` → `${API_URL}/api/proxy-drive/<id>?type=…` (`mediaUrlResolver.js:104-113`).

## 2. Таблица находок

Серьёзность: Critical / High / Medium / Low.

| ID | Сер. | Файл:строка | Суть | Доказательство | Починка |
|---|---|---|---|---|---|
| I-01 | Critical | `backend/index.js:395-729` | `/api/proxy-drive/:id` гонит ВСЕ медиа через Render. Видео целиком грузится в память (`:574-595`: `files.get alt=media → arraybuffer → res.end`), заголовок `Range` в этой ветке игнорируется — каждая перемотка/повторный запрос = полный файл (до 100 МБ) в исходящий трафик. Перед этим ещё один запрос `Range 0-15` для «сигнатуры» (`:549`). Это и есть 4,62 ГБ HTTP-ответов | чтение кода; фронт везде ставит прокси (`mediaUrlResolver.js:98-127`, `imageUtils.js:189`, `urlUtils.js:51`, `videoUtils.js:113,175`, `CreatePost.jsx:375`) | Раздел 4: фото напрямую с CDN Google, видео через Worker; `GET /api/proxy-drive/:id` оставить только как 302-редирект на Worker, остальное удалить |
| I-02 | Critical | `index.js:471-488`; `frontend/src/utils/mediaUrlResolver.js:119-128` | Открытый прокси: если `:id` начинается с `http`, бэкенд без авторизации скачивает любой URL (`axios.get arraybuffer`, без лимита размера, без allowlist) и отдаёт клиенту. Это SSRF + дыра по трафику. Фронт сам гонит через него любой внешний URL не из `ALLOWED_DOMAINS` (миниатюры YouTube/TikTok и т. п.) | код; нет `authMiddleware` на маршруте (`:395`) | Удалить ветку целиком; внешние картинки грузить напрямую (`referrerPolicy="no-referrer"`), при ошибке — плейсхолдер |
| I-03 | High | история git: `.env 2` (коммит 18c456e), `backend/.env 2`, `backend/.env 3`, `frontend/.env 3` (5637a1f, 2d8cc8c), удалены позже | В истории (remote `github.com/Blunt0FF/Krealgram`) лежали файлы `.env`-копий с ключами: `MONGO_URI`, `JWT_SECRET`, `CLOUDINARY_API_SECRET/KEY`, `EMAIL_PASSWORD`, `GOOGLE_DRIVE_CREDENTIALS` (в «.env 2» плейсхолдер «нужно заполнить»). Значения не читал и не печатал. В HEAD и `ls-files` их нет; рабочие `.env` в `.gitignore` | `git log --all --diff-filter=A -- "backend/.env 2"`; имена ключей смотрел с `sed 's/=.*/=<redacted>/'` | Считать скомпрометированными: сменить пароль Mongo, `JWT_SECRET`, Cloudinary, пароль почты; затем (по желанию) очистить историю (`git filter-repo`) — force push только с «да» владельца |
| I-04 | High | `index.js:419-455` | Превью аватара (`?type=thumbnail`): на каждый показ — `files.get(name)` + до 4 × `files.list` по имени `thumb_<user>.<ext>` + `files.get` (meta) + `files.get alt=media`. 3–7 запросов в Drive и ответ через Render на каждую аватарку в ленте; ссылка на превью в БД не хранится | код; `getAvatarThumbnailUrl` (`imageUtils.js:181-190`) всегда ходит в прокси | Хранить `User.avatarThumb` (URL/ID превью, пишется при загрузке, `userController.js:397-406`); разовый скрипт заполнит старых по имени |
| I-05 | Medium | `googleDrive.js:120-126`; `uploadMiddleware.js:81-84` | Вложения личных сообщений (контекст `message`) тоже получают `anyone/reader`: любой, у кого есть ссылка, читает их без авторизации навсегда. После перехода на CDN/Worker Render больше не проверяет права | код | Принять как осознанный риск (ID непредсказуем) и записать; либо для `message` не делать public и отдавать через Worker с подписанным токеном (HMAC, срок) |
| I-06 | Medium | `backend/render.yaml:47-60`; `backend/package.json:6-10` | Cron `token-refresh-cron` (`*/30 * * * *`) запускает `npm run check-token`, а такого скрипта в `package.json` нет (есть только `start/dev/test`) → каждые 30 мин падает впустую (48 запусков/сут, плюс сборка `npm install`). Даже будь скрипт: отдельный процесс cron не может поменять env веб-сервиса, `tokenAutoRefresher` пишет только в `process.env` своего процесса (`:55-66`); `index.js:14-15` авто-рефрешер отключён; `OAuth2Client` сам обновляет access-токен по refresh-токену при вызове API. Платных часов/трафика Render не проверял по документации Render (вне области) — не утверждаю цифр | чтение; `grep check-token` — только yaml | Удалить cron-блок и `tokenAutoRefresher`-интервал. Заметить: корневой `render.yaml` (его Render читает по умолчанию) крона не содержит, так что `backend/render.yaml`, вероятно, вообще не используется — проверить в панели Render (Blueprint path) |
| I-07 | Medium | `vercel.json` (корень), `frontend/vercel.json`, `.vercel/project.json` (корень) | Два конфига Vercel, они взаимно несовместимы. Корневой: legacy `builds` (`@vercel/static-build` на `frontend/package.json`, `@vercel/node` на `api/**/*.js`), а в `routes` первый catch-all `"/(.*)" → /index.html` стоит раньше правил манифеста/favicon/dist — они недостижимы. `frontend/vercel.json`: `outputDirectory dist`, `buildCommand`, `functions.api/**` с `runtime: nodejs18.x`, блок `env` (устаревший способ). Какой используется — по репо судить нельзя: `.vercel/project.json` в корне (проект `krealgram`) говорит, что `vercel link` делали из корня, значит Root Directory в панели либо `.`, либо `frontend` (в репо не видно). Признак переезда: в `git status` свежий `frontend/api/og/post.js`, а `api/og/post.js` в корне стал 4-строчной обёрткой `import('../../frontend/api/og/post.js')` | чтение; `git diff --stat` | Выбрать один: Root Directory = `frontend`, удалить корневые `vercel.json` и `api/`; проверить, что `runtime: nodejs18.x` допустим (мой ресерч Vercel не покрывал — не утверждаю) и вынести `VITE_*` в настройки проекта |
| I-08 | Medium | `backend/render.yaml` (все 4 `*_FOLDER_ID`), `uploadMiddleware.js:71,83,184`, `googleDrive.js:111` | В обоих `render.yaml` нет `GOOGLE_DRIVE_POSTS_FOLDER_ID`, `…MESSAGES…`, `…VIDEOS…`, а код их читает. Если в панели Render их тоже нет — `folderId=undefined` → `uploadFile` падает на `this.folderId` (корневая папка) → посты, видео и сообщения в одной папке. Подтвердить на Render нельзя (нет доступа) | сравнение списка env в yaml и `process.env.*` в коде | Задать три переменные либо удалить мёртвые ветки; для плана «Worker» папки не важны, но важна чистота |
| I-09 | Medium | `imageCompressor.js:25,39-48,67`; `uploadMiddleware.js:92-99` | Фото ≤5 МБ хранятся оригиналом без ресайза (`MAX_DIMENSION` не применяется), EXIF (включая GPS) не удаляется. Ленте нужно 1–2 размера, а Drive хранит один оригинал: приходится гонять до 5 МБ на карточку (трафик CDN/Worker, не Render) | код | Ресайз до 1600 px по длинной стороне + `.rotate()` без `withMetadata()` при загрузке; превью 300 px уже есть |
| I-10 | Medium | `uploadMiddleware.js:178`; `index.js:574-595`; `backend/render.yaml`/корневой `NODE_OPTIONS=--max_old_space_size=460` | Видео до 100 МБ читается целиком в `Buffer` при загрузке (`readFile`) и при отдаче (`arraybuffer`) при куче 460 МБ → риск OOM; две параллельные отдачи 100 МБ положат процесс | код | Отдача уходит в Worker (I-01); для загрузки — `fs.createReadStream` в `files.create({media:{body}})` вместо Buffer |
| I-11 | Medium | `frontend/src/utils/videoUtils.js:113,175` | Превью видео собирается как `window.location.origin + /api/proxy-drive/…` — это домен Vercel, а не `API_URL` бэкенда; на Vercel маршрут `/api/proxy-drive` не существует (корневой роутинг отдаёт `index.html`/404) → превью видео из Drive не грузятся этим путём | сравнить с `mediaUrlResolver.js:98` (`API_URL`) | Заменить единым `driveUrl(id,kind)` (раздел 4) |
| I-12 | Medium | `uploadMiddleware.js:146-151`; `emailTemplateManager.js:247-257` | Прокси-URL «зашит» в данные и письма: для HEIC в БД пишется абсолютный `https://<backend>/api/proxy-drive/<id>?type=thumbnail`; письма переписывают картинки на `…/api/proxy-drive/<id>?type=image`. После удаления прокси эти ссылки в старых постах/письмах сломаются | код | Оставить 302-редирект на Worker для `/api/proxy-drive/:id`; новые письма — сразу прямой URL |
| I-13 | Medium | `backend/DockerFile`, `frontend/DockerFile`, `Aptfile`, `install.sh` | Render собирается нативным `env: node` (`render.yaml`), поэтому: Dockerfile (имя `DockerFile` — на Linux Docker по умолчанию ищет `Dockerfile`) не используется и запускает `npm run dev` (nodemon) без ffmpeg/libvips; `Aptfile` (ffmpeg, libvips) — соглашение Heroku buildpack, в документации Render я его не проверял; `install.sh` требует `apt-get`/root. Сам бэкенд зависит от ffmpeg (`fluent-ffmpeg`, GIF-превью) — откуда он на Render, из репо не видно | чтение | Определить способ доставки ffmpeg (проверить на Render: `ffmpeg -version` в shell); мёртвое удалить. Если ffmpeg там нет — GIF-превью тихо не создаётся (`uploadMiddleware.js:225-227` глотает ошибку) |
| I-14 | Low | `backend/config/googleDrive_old.js`, `googleDriveOAuth.js`, `gdrive.js`, `backend/userController_working.js`, `backend/services/simpleVideoDownloader.js`, `utils/universalThumbnailGenerator.js`, `package.json.backup`, `force-deploy.md`, `force-update.md`, `QUICK_START.md`, `PROXY_SETUP.md` (устареет), `scripts/check-youtube-thumbnails.js`, `start-all.sh`, `start-dev.sh`, `install.sh`, пустой корневой `src/` | Мёртвые файлы (ни одного `require`) и устаревшая документация. `PROXY_SETUP.md` описывает именно схему «Клиент → /api/proxy-drive → Render», которую убираем | `grep require`, `find src -type f` (пусто) | Удалить после решения владельца |
| I-15 | Low | `index.js:316-356,358-393` | Публичные отладочные эндпоинты `/api/test-video/:fileId` и `/api/file-metadata/:fileId` без авторизации: дергают Drive API и возвращают тексты ошибок | код | Удалить |
| I-16 | Low | `universalThumbnailGenerator.js:76,162`; `simpleVideoDownloader.js:61` | Эти пути создают файлы в Drive без `permissions.create` и сохраняют `webContentLink` (приватный). Сейчас мертвы; при оживлении дадут «картинки не открываются» | код | Удалить файлы целиком |
| I-17 | Low | `googleDrive.js:108-126` | Если `files.create` прошёл, а `permissions.create` упал — выбрасывается ошибка, но созданный приватный файл остаётся сиротой в Drive | код | В `catch` — `files.update trashed:true` |
| I-18 | Low | `googleDrive.js:52,83` | В лог пишутся `client_email` сервис-аккаунта и e-mail аккаунта Drive; в `render.yaml` ключи `sync:false` (ок) | код | Убрать из логов |
| I-19 | Low | `package.json` (корень) | Корневой `workspaces` + зависимости (`imagemin`, `yt-dlp-wrap`, `heic2any`, `cheerio`) дублируют бэкенд/фронт; `start-*.sh` — для локалки | чтение | Прибрать после выбора схемы деплоя |
| I-20 | Low | `frontend/api/og/post.js:122-132` | OG-обработчик берёт картинку из `thumbnailUrl`/`imageUrl` и делает её абсолютной от `backendOrigin`; для Drive-ссылок это будет прокси или `uc?id=` (ненадёжен для краулеров) | чтение | Для `og:image` использовать Worker-URL (стабильный, кэшируется) |

Что с «ходят ли cron/хранение в трафик Render»: cron исходящий трафик Render почти не тратит (вызов `about.get` в Google — байты); его цена — вычислительные минуты и ложные сбои (I-06), цифру не утверждаю.

## 3. Ресерч (первоисточники, `cf`)

Статус каждого вывода: **ДОКУМЕНТИРОВАНО** (есть в первоисточнике), **НЕОФИЦИАЛЬНО** (нет в документации Google/Cloudflare, взято из опыта/обсуждений, нужно проверить `curl`), **НЕ ПОДТВЕРЖДЕНО**.

### 3.1 Прямая ссылка на публичную картинку Drive для `<img>`

| Вариант | Статус | Вывод |
|---|---|---|
| `lh3.googleusercontent.com/d/<id>` (с суффиксом `=s800`) | НЕОФИЦИАЛЬНО | В прочитанных страницах Drive-документации (`manage-downloads`, `files`, `files.get`, `quotas`) такого формата нет. Использовать можно как «оптимизацию без гарантий» с обязательным фолбэком на Worker (`onError`) |
| `drive.google.com/thumbnail?id=&sz=` | НЕОФИЦИАЛЬНО | Нет в документации; поведение может меняться |
| `drive.google.com/uc?export=view&id=` / `uc?id=` (то, что хранит БД) | НЕОФИЦИАЛЬНО | Официальный «в браузере» путь — поле `webContentLink`. `uc?…` в документации не описан |
| `files.thumbnailLink` (API) | ДОКУМЕНТИРОВАНО, но не подходит | Источник: https://developers.google.com/workspace/drive/api/reference/rest/v3/files — «Not intended for direct usage on web applications due to Cross-Origin Resource Sharing (CORS) policies» и «A short-lived link to the file's thumbnail» (живёт «порядка часов») — хранить в БД нельзя |
| `webContentLink` | ДОКУМЕНТИРОВАНО | Источник: https://developers.google.com/workspace/drive/api/guides/manage-downloads — «Blob file content in a browser using the webContentLink field». Это скачивание, а не гарантия для `<img>`; для больших файлов у Drive есть страница-предупреждение о вирусах |

Предупреждение Drive о вирусах для больших файлов и лимит «Too many users have viewed or downloaded this file recently» — в первоисточниках Google API-документации я их не нашёл; источник только обсуждения/справочные ветки, например https://support.google.com/drive/thread/393605675/too-many-users-have-viewed-or-downloaded-this-file-recently-please-try-accessing-the-file-again-lat — «Too many users have viewed or downloaded this file recently.» Порог 100 МБ для вирус-страницы нашёл только в сторонних статьях (windowsreport.com) — НЕОФИЦИАЛЬНО. Наш предел загрузки совпадает с ним (100 МБ, `uploadMiddleware.js:42`) — держать ролики заметно меньше.

**Вывод:** для фото схема «lh3 напрямую + фолбэк на Worker» разумна, но это неофициальный приём; единственный документированный стабильный путь — через API (`alt=media`) = Worker.

### 3.2 Cloudflare Workers Free

Источник лимитов: https://developers.cloudflare.com/workers/platform/limits/
- Запросы: «Workers Free plan have a daily request limit of 100,000 requests» (сброс 00:00 UTC; при превышении — ошибка 1027).
- CPU: таблица Free — «CPU time 10 ms» на запрос (Paid — 5 мин). Ожидание сети (`fetch`) в CPU не считается («Waiting on network requests… does not count»).
- Субзапросы: Free 50 на запрос (Paid 10 000).
- Размер ответа: «Cloudflare does not enforce response body size limits.» Кэш CDN: «512 MB for Free, Pro, and Business plans»; Cache API: Free «Maximum object size 512 MB», 50 вызовов на запрос.
- Free vs Paid: https://developers.cloudflare.com/workers/platform/pricing/ — Free «100,000 per day», «10 milliseconds of CPU time per invocation»; Paid ($5/мес) — «There are no additional charges for data transfer (egress) or throughput (bandwidth).»

Следствия (расчёт — мой, не из документации): 1 запрос Worker = 1 выдача, **каждый Range-чанк видео — отдельный запрос**; ролик 10 МБ ≈ 2–10 запросов. Ёмкость Free ≈ 100 000 запросов/сут: при ~10 запросах на просмотр видео это ≈ 10 тыс. просмотров; если фото тоже идут через Worker — хватит на несколько тысяч просмотров ленты. Поэтому фото лучше отдавать напрямую (решение владельца) и держать Worker только для видео.

**Кэш и workers.dev (проверка требовалась).**
Источник: https://developers.cloudflare.com/workers/runtime-apis/cache/ — «Workers deployed to custom domains have access to functional cache operations.» Далее: «So do Pages functions, whether attached to custom domains or *.pages.dev domains.» Домен `*.workers.dev` в списке функциональных **не назван**. Однако на той же странице есть оговорка про `.workers.dev` в абзаце о редиректах (query string в ключе кэша по умолчанию) — этот абзац двусмысленный. **Вывод: Cache API на workers.dev — НЕ ПОДТВЕРЖДЕНО (по документации — функционален только на custom domain). Не считать, что workers.dev кэширует как свой домен.** Проверка делается одним деплоем: два запроса к одному `id`, смотреть заголовок `X-Media-Cache` (в наброске ниже: HIT/MISS).
Для `fetch()` с `cf: { cacheEverything: true, cacheTtl }` источник https://developers.cloudflare.com/workers/runtime-apis/request/ — «Treats all content as static and caches all file types beyond the Cloudflare default cached content.»; о работе этой опции именно на workers.dev в документации ничего нет — НЕ ПОДТВЕРЖДЕНО. Также важно: https://developers.cloudflare.com/cache/concepts/default-cache-behavior/ — «Cloudflare only caches based on file extension and not by MIME type.» (MP4 в списке расширений по умолчанию) → URL Worker'а для видео должен оканчиваться `.mp4`, иначе без `cacheEverything` не закэшируется.
Ещё: https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ — «All requests to a workers.dev hostname are evaluated by Browser Integrity Check (BIC)» и отключить её для workers.dev-зоны нельзя; запросы без обычного User-Agent (боты, краулеры OG) могут отбиваться. Для стабильной работы нужен свой поддомен (например `media.krealgram.com`): домен сайта уже есть, но DNS зоны должен быть на Cloudflare (бесплатный план достаточен) — это изменение у регистратора/Vercel DNS, решение владельца.

**Range через Worker.**
- Кэш отдаёт Range: https://developers.cloudflare.com/workers/runtime-apis/cache/ — «Your Cloudflare cache always respects range requests» (Cache API `match()` вернёт 206 при наличии в кэше ответа с `Content-Length`).
- Но `cache.put` ломается на частичных ответах: тот же URL — «The response passed has a status of 206 Partial Content» (ошибка). Значит в кэш кладём только полный `200`.
- https://developers.cloudflare.com/cache/reference/range-requests/ — «Cloudflare aligns origin range requests to 1 MiB cache boundaries.» и холодный промах: «On a cold cache miss, the first origin request also omits Range.» Документ описывает кэшируемый CDN-запрос (не Cache API) — применимость к subrequest из Worker на workers.dev НЕ ПОДТВЕРЖДЕНА.
- Safari/iOS требует корректных 206 для MP4 (в Cloudflare есть отдельная статья «Issues with MP4 videos on iOS and Safari», её содержимое я не читал — НЕ ПОДТВЕРЖДЕНО). Схема ниже на промахе пробрасывает `Range` в Drive и возвращает 206, а не полный 200.

### 3.3 Как Worker ходит в Drive

| Путь | Статус | Для роликов с перемоткой |
|---|---|---|
| Drive API v3 `GET /drive/v3/files/{id}?alt=media&key=API_KEY` | `Range` — ДОКУМЕНТИРОВАНО: https://developers.google.com/workspace/drive/api/guides/manage-downloads — «byte range with the Range header» (пример `Range: bytes=500-999`). Ключ для публичных файлов — ДОКУМЕНТИРОВАНО в общем гайде: https://developers.google.com/workspace/guides/create-credentials — «used to anonymously access publicly available data» (пример — файлы «Anyone on the Internet with this link») и «Check that the API you want to use supports API keys». Страница `files.get` в справочнике перечисляет только OAuth-скоупы (https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get — «Requires one of the following OAuth scopes») — прямого подтверждения «ключ работает на `alt=media`» на ней нет | **Надёжнее**: документированный Range, нет HTML-страниц-предупреждений (ответ — байты или JSON-ошибка). Нужен тест `curl -H "Range: bytes=0-1023" "…?alt=media&key=…"` на одном публичном файле до раскатки |
| `drive.usercontent.google.com/download?id=&export=download&confirm=t` | НЕОФИЦИАЛЬНО (нет в документации; `confirm=t` — обход вирус-страницы по обсуждениям) | Хуже: может отдавать HTML-страницу, формат менялся (старый `drive.google.com/uc` уже перенаправляется), Range нигде не гарантирован |

Квоты Drive API (https://developers.google.com/workspace/drive/api/guides/quotas, страница обновлена под 1 мая 2026): «Per minute per project 1,000,000 quota units», «Per minute per user per project 325,000», а суточная квота байт исходящего трафика проекта «1 TiB (not yet enforced)» — «the 1 TiB daily limit applies» после начала применения; ошибки превышения — `403 User rate limit exceeded` / `429`. Стандартный уровень «never produces charges», но с 1 апреля 2027 проекты без перехода на Scaled Tier «revert to Standard Tier limits» — следить за тарифной политикой Google. Для нашего масштаба (десятки ГБ в месяц) лимиты не критичны. Фактического лимита скачиваний одного файла у публичной ссылки (неофициальный «download quota exceeded») для API-пути нет в документации — НЕ ПОДТВЕРЖДЕНО; кэш Worker'а как раз снижает число обращений к одному файлу.

## 4. Архитектура «Render отдаёт 0 байт медиа»

**Рекомендуемая схема.**
1. Хранение не меняем: Drive, файлы `anyone/reader`, в БД остаётся `https://drive.google.com/uc?id=<id>` (из него всегда извлекается `fileId`: `/[?&]id=([^&]+)/` или `/\/d\/([^/?]+)/`) — миграция данных не нужна.
2. Фото и превью: `https://lh3.googleusercontent.com/d/<id>=s<размер>` (неофициально) с `onError` → `https://media.<домен>/<id>.jpg`.
3. Видео и GIF-превью: Worker `https://media.<домен>/<id>.mp4` → Drive API (ключ, `Range`) + Cache API; Render отдаёт медиа 0 байт, `/api/proxy-drive/:id` остаётся только 302-редиректом.

**Набросок Worker'а (≈50 строк; не развёрнут, не проверен; нужно: секрет `DRIVE_KEY`, привязка к custom domain, проверка Cache API).**

```js
// krealgram-media/worker.js — wrangler secret put DRIVE_KEY (ключ ограничен Drive API)
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
};
const ID_RE = /^\/([A-Za-z0-9_-]{20,64})(?:\.[a-z0-9]{2,4})?$/;
const MAX_CACHE = 100 * 1024 * 1024; // = лимит загрузки бэкенда

const drive = (id, key, range) =>
  fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${key}`,
        { headers: range ? { Range: range } : {} });

function out(resp, state) {
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(CORS)) r.headers.set(k, v);
  r.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  r.headers.set('Accept-Ranges', 'bytes');
  r.headers.set('X-Media-Cache', state);
  r.headers.delete('Set-Cookie');
  return r;
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return new Response('Method not allowed', { status: 405 });
    const m = new URL(req.url).pathname.match(ID_RE);
    if (!m) return new Response('Not found', { status: 404, headers: CORS });
    const id = m[1], cache = caches.default;
    const key = `https://media-cache.internal/${id}`;     // ключ без Range и расширения

    // 1) кэш: Cache API сам отдаёт 206 на Range, если лежит целый 200 с Content-Length
    const hit = await cache.match(new Request(key, { headers: req.headers }));
    if (hit) return out(hit, 'HIT');

    // 2) промах: Drive API с пробросом Range (Safari требует корректный 206)
    const range = req.headers.get('Range');
    const up = await drive(id, env.DRIVE_KEY, range);
    if (!up.ok) return new Response(`Drive ${up.status}`, { status: up.status, headers: CORS });

    // 3) наполняем кэш целым файлом в фоне (206 в cache.put нельзя)
    const total = Number((up.headers.get('Content-Range') || '').split('/')[1]
                         || up.headers.get('Content-Length'));
    if (total && total <= MAX_CACHE) {
      if (up.status === 200) {
        ctx.waitUntil(cache.put(new Request(key), out(up.clone(), 'FILL')));
      } else {
        ctx.waitUntil(drive(id, env.DRIVE_KEY, null).then(
          (full) => full.ok && cache.put(new Request(key), out(full, 'FILL'))));
      }
    }
    return out(up, 'MISS');
  },
};
```

Известные ограничения наброска: (а) без custom domain `cache.put/match` может быть no-op (см. 3.2) — тогда Worker просто пропускает трафик (0 байт через Render, но каждый запрос идёт в Drive и считается в 100 000/сут); (б) параллельные промахи на один файл запустят несколько полных загрузок (смягчить проверкой `cache.match` внутри `waitUntil`); (в) `Content-Type` берётся из ответа Drive — проверить, что для `.mp4` приходит `video/mp4`, иначе выставлять по расширению в `out()`; (г) CORS `*` оправдан только для публичных медиа.

**Что менять в бэкенде.**
- `index.js:268-729`: оставить `GET /api/proxy-drive/:id` как `res.redirect(302, MEDIA_BASE + '/' + id)` для старых ссылок/писем (валидировать `id` regex; ветку «внешний URL» `:471-488` убрать, `400`); удалить `HEAD`, `OPTIONS`, `/api/test-video`, `/api/file-metadata` (I-01, I-02, I-15).
- `uploadMiddleware.js:149`: HEIC-фолбэк — не прокси-URL, а `uc?id=` (или Worker-URL).
- `googleDrive.js`: `uploadFile` возвращает ещё и `fileId` отдельно (уже есть) — писать его в новые поля (ниже); `uploadMiddleware.js` — ресайз/без EXIF (I-09), стрим вместо Buffer (I-10), `trashed` при сбое прав (I-17).
- `userController.js:397-406`: сохранять `User.avatarThumb` (I-04).
- `emailTemplateManager.js:247-257`, `frontend/api/og/post.js`: прямые URL (I-12, I-20).
- Удалить cron и мёртвое (I-06, I-13, I-14, I-16).

**Что менять во фронте.** Одна функция `driveUrl(id, kind)` в `mediaUrlResolver.js`: `image`/`thumb` → `lh3…/d/<id>=s<N>`, `video`/`gif` → `${VITE_MEDIA_URL}/<id>.mp4`; `extractGoogleDriveFileId` уже есть (`:13`), его же использовать в `imageUtils.js:181-190`, `urlUtils.js:51`, `videoUtils.js:113,175`, `CreatePost.jsx:375`. `<img onError>` → Worker-URL; внешние URL не через прокси (`mediaUrlResolver.js:119-128`). Новая переменная `VITE_MEDIA_URL`. `<video preload="metadata">` в `ModalMedia.jsx:108`, `VideoPreview.jsx:188`, `Messages.jsx` — иначе браузер тянет лишнее.

**Старые посты в БД.** Конвертации данных не требуется: `Post.image/videoUrl/thumbnailUrl/gifPreview`, `User.avatar`, `Conversation…media.url` хранят `uc?id=` — резолвер на фронте превращает их в CDN/Worker-ссылки на лету. Оставляем 302-редирект для случаев, когда прокси-URL уже записан (HEIC-превью, письма). Остаётся три вида «мертвых» данных — перед релизом прогнать read-only скрипт-подсчёт по коллекциям (не запускался): (1) `/uploads/…` и `/opt/render/…` (эфемерный диск Render, файлов, скорее всего, нет — показывать плейсхолдер), (2) старые Cloudinary-ссылки (живы, пока жив аккаунт; I-03 велит сменить ключи), (3) аватарки без `avatarThumb` — разовый скрипт `files.list` по папке AVATARS (pageSize 1000) заполнит поле. Порядок катки: Worker (+тест Range/кэша на custom domain) → фронт `driveUrl` → бэкенд 302 → удаление прокси/cron.

## 5. Просмотренные файлы

Корень: `vercel.json`, `render.yaml`, `package.json`, `package.json.backup` (имя), `Aptfile`, `install.sh`, `start-all.sh`, `start-dev.sh`, `force-deploy.md`, `PROXY_SETUP.md`, `.gitignore`, `.vercel/project.json` (без значений id), `api/og/post.js`, `scripts/check-youtube-thumbnails.js`, `src/` (пусто).
Frontend: `frontend/vercel.json`, `frontend/api/og/post.js`, `frontend/DockerFile`, `frontend/package.json`, `src/utils/mediaUrlResolver.js`, `imageUtils.js`, `urlUtils.js`, `videoUtils.js`, `components/CreatePost/CreatePost.jsx` (grep).
Backend: `render.yaml`, `DockerFile`, `start.sh`, `package.json`, `index.js` (:1-60, :262-729), `config/googleDrive.js`, `googleDrive_old.js` (grep), `googleDriveOAuth.js` (grep), `gdrive.js`, `middlewares/uploadMiddleware.js`, `utils/googleDriveFileManager.js`, `imageCompressor.js`, `mediaHelper.js`, `tokenAutoRefresher.js`, `universalThumbnailGenerator.js`, `emailTemplateManager.js` (grep), `services/videoDownloader.js`, `simpleVideoDownloader.js` (grep), `scripts/refreshtoken-updater.js`, `models/postModel.js`, `userModel.js`, `conversationModel.js`, `videoModel.js`, `controllers/postController.js`, `userController.js` (grep), `routes/*` (grep upload).
Git: `git ls-files`, `git log --all` по именам `.env*` (ключи только именами).
Ресерч (вкладка `audit-infra`, закрыта): developers.cloudflare.com — `/workers/platform/limits/`, `/workers/platform/pricing/`, `/workers/runtime-apis/cache/`, `/workers/runtime-apis/request/`, `/workers/configuration/routing/workers-dev/`, `/cache/concepts/default-cache-behavior/`, `/cache/reference/range-requests/`; developers.google.com/workspace — `drive/api/guides/manage-downloads`, `drive/api/reference/rest/v3/files`, `…/files/get`, `drive/api/guides/quotas` (редирект с `/limits`), `drive/api/guides/api-specific-auth`, `guides/create-credentials`; support.google.com/drive/thread/393605675 (через поиск).

## 6. Не проверено (честно)
- Реальное поведение `lh3…/d/<id>`, `uc?export=view`, API-ключа на `alt=media`, Cache API на workers.dev — нужны `curl`-тесты на одном публичном файле и один тестовый деплой Worker'а; документация этого не гарантирует.
- Какой `vercel.json`/Root Directory/Blueprint реально настроены — в панелях Vercel и Render (доступа нет).
- Цена/минуты cron на Render, поддержка `Aptfile` на Render, допустимость `runtime: nodejs18.x` на Vercel — по документациям Render/Vercel не исследовал (вне заданных источников).
- Содержимое `.env`-копий в истории по значениям — не читал (только имена ключей).
