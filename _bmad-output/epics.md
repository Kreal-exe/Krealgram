# Krealgram — эпики и истории

## Эпик KG-E1 — Render не отдаёт медиа

Повод: 09.12.2026 Render приостановил workspace за 5 ГБ исходящего трафика (5,04 ГБ за 1–9 декабря, 4,62 ГБ — HTTP-ответы). Причина — `/api/proxy-drive` гонит все медиа с Google Drive через бэкенд.

Кирилл 09.12: «А не легче вообще чтобы рендер не участвовал в отдаче файлов? … отдавать видео напрямую». Выбор Кирилла: «Фото напрямую, видео через Worker».

### KG1 — фото напрямую с CDN Google, видео через Cloudflare Worker
- Статус: done (561bf92, слияние 4c0f94d; ревью _bmad-output/reviews/KG1.md HIGH: 0). Остатки ревью (Worker: фоновая полная закачка без кэша, нет проверки Origin) — в KG8.
- Понял так: браузер берёт картинки, аватары и превью прямо с CDN Google по fileId (файлы на Drive публичные), ролики — через бесплатный Cloudflare Worker с Range и кэшем; бэкенд на Render отдаёт только JSON.
- Критерий: на ленте, в профиле и в открытом посте 0 запросов к `*/api/proxy-drive/*` и `/uploads/*` (проверка в браузере по списку запросов); картинки грузятся (0 битых <img>); ролик играет и перематывается (ответ 206 на Range через Worker).
- Исполнитель: Amelia (код), ревьюер; Worker разворачивает Кирилл в своём аккаунте Cloudflare по инструкции.
- Находки: B-04, B-05, B-22 (частично), B-23, B-24, B-30, I-01, I-02, I-04, I-11, I-12, I-20, F-02, F-03, F-04, F-08, F-09, F-10, F-11, F-12, F-13, F-19, F-20, F-28, F-30.

## Эпик KG-E2 — ревизия проекта

Кирилл 09.12: «сделай тогда уже полную ревизию проекта»; выбор: «Аудит и починка всего».
Отчёты аудита: `_bmad-output/audit/backend.md` (B-01…B-47), `frontend.md` (F-01…F-36), `infra-media.md` (I-01…I-20). Дизайн не меняется (design/DIRECTION.md, Кирилл: «Оставь конечно»).

### KG0 — зафиксировать незакоммиченную правку OG и файлы проекта
- Статус: done
- Понял так: правка Кирилла (OG-обработчик перенесён в frontend/api, корневой api/og/post.js — прослойка, frontend/vercel.json) и файлы стека/BMAD — одним коммитом, чтобы worktree агентов их видели. Код не меняю.

### KG2 — безопасность входа и профиля (бэкенд)
- Статус: done (bc4f4d2, слияние f5034ff; ревью reviews/KG2.md HIGH: 1 — лимитер за прокси, закрыт trust proxy из KG3). Остатки ревью #2–#5 — в KG4.
- Находки: B-02, B-03, B-08 (вход, регистрация, сброс, повтор письма), B-09, B-14, B-27, B-33.
- Файлы: controllers/authController.js, userController.js, searchController.js, routes/authRoutes.js, routes/userRoutes.js, models/userModel.js, postController (только select полей автора).
- Критерий: в ответах публичных роутов нет полей password, email, resetPassword*, emailVerification*; объект вместо строки в email/token даёт 400; regex из ввода экранирован; лимит запросов на auth-роуты; проверка — скрипт с запросами к локальному серверу, вывод в отчёте.

### KG3 — права доступа, лимиты и обвязка сервера (бэкенд)
- Статус: done (226073c, слияние 158badf). Нужен env ADMIN_USER_IDS на новом хостинге.
- Находки: B-06, B-07, B-10, B-12, B-13, B-21, B-29, B-31, B-32, B-34, B-44.
- Файлы: postController (cancel upload, limit), conversationController (media.url), commentController, notificationController (limit), routes/adminRoutes.js, index.js (обвязка до роутов и отладочные роуты — НЕ /api/proxy-drive).
- Критерий: чужой файл/пост удалить нельзя (403); limit ≤ 50; админ-роуты требуют токен и роль; отладочные роуты удалены; compression и trust proxy включены; 500 без error.message.

### KG4 — баги и скорость бэкенда
- Статус: done (22fbe91; ревью reviews/KG4.md HIGH: 0, правки MEDIUM — bb9690e)
- Плюс из ревью KG2: #2 postId из тела в commentController без проверки типа, #3 email участников в conversationController, #4 массивы followers/following в поиске, #5 resendVerification 500 при ошибке письма. Плюс из KG3: служебный роут `app.get('')` с памятью и путями — удалить.
- Находки: B-11, B-17, B-19, B-20, B-25, B-26, B-35, B-36, B-45, B-46, B-47. B-18 (сообщения массивом в диалоге) — архитектурная переделка с миграцией данных, отдельным решением Кирилла.

### KG5 — фронт: безопасность, баги, бандл
- Статус: done (d66d20d; ревью reviews/KG5.md HIGH: 2 — OG-кэш 50560d7, перезагрузка при пропавшем чанке — коммит после KG6)
- Плюс: Profile.jsx:182 getProfilePath внутри Profile используется в FollowersModal (ReferenceError); из ревью KG1 — dataset.mediaRetry при смене src, мёртвые getAvatarUrlWithCacheBuster и videoImageSources.
- Находки: F-01, F-05, F-07, F-15, F-16, F-17, F-18, F-21, F-22, F-23, F-24, F-25, F-26, F-27, F-29, F-31, F-32, F-35, F-36.

### KG6 — мусор
- Статус: done (коммит в ветке worktree, ждёт слияния)
- Находки: B-38, B-39, B-40, B-41, B-43, F-33, F-34, мёртвые файлы из трёх отчётов, I-14, I-16, I-19. Конфиги деплоя (render.yaml, Docker, vercel.json, cron) — в KG8.

### KG7 — утёкшие секреты
- Статус: история вычищена 09.12 (Кирилл: «вычисти это с ГХ просто»); ключи не сменены
- Сделано: git filter-repo — удалены `.env 2`, `backend/.env 2/3`, `frontend/.env 3`; 18 значений секретов (Mongo, JWT, Cloudinary, Google OAuth, Render API, пароль почты) заменены на `***REMOVED***` во всех коммитах; проверка: 0 совпадений в 5869 объектах; force push main. Резервная копия старой истории: ~/Backups/Krealgram-before-purge-2026-12-09.bundle (содержит секреты).
- Осталось: старые коммиты открываются на GitHub по хэшу (кэш) — заявка в GitHub Support на удаление cached views; смена ключей (ключи были публичны с 2025 г.).
- Находки: B-01, I-03. Репозиторий публичный, в истории `.env 2`, `backend/.env 2/3`, `frontend/.env 3` с MONGO_URI, JWT_SECRET, Cloudinary, паролем почты. Сменить ключи — Кирилл; чистка истории — force push только с «да».

## Эпик KG-E3 — бэкенд без Render

Кирилл 09.12: «рендер сейчас нихера не отдаст аж до января»; выбор: «Перенести бэкенд на другой хостинг».

### KG8 — выбор хостинга и переезд бэкенда
- Статус: код готов (e8c340d, ревью reviews/KG8.md HIGH: 0, правки 55c7c88); выкатка — Кирилл по DEPLOY.md
- Выбор Кирилла: «Railway Free, без карты»; Кирилл 09.12: «Реилвей поставим на адрес бэкенда аптайм монитор бота чтобы он не засыпал - уже делал так с рендером».
- Ресерч: `_bmad-output/research/hosting-2026-12-09.md`; проверено 09.12 по docs.railway.com/pricing/free-plan: $5/мес на CPU+RAM+egress (500 МБ RAM круглосуточно = $5, egress $0,05/ГБ), сон через 5–10 мин без ИСХОДЯЩЕГО трафика (открытое соединение с БД держит сервис бодрым), без своего домена, регион не выбирается.
- Код: Dockerfile бэкенда с ffmpeg (или railway.json + nixpacks), `PORT` из окружения, `/health` для монитора, адрес API во фронте только из `VITE_API_URL` (сейчас зашит onrender.com в frontend/vercel.json и src/config.js).
- Понял так: бэкенд (Express, Mongoose, sharp, ffmpeg, googleapis, nodemailer) переезжает с Render на бесплатный хостинг, где не платят за исходящий JSON; фронт на Vercel переключается на новый адрес API.
- Критерий: выбран хостинг с подтверждёнными по источникам лимитами (бесплатно, Node + sharp + ffmpeg, регион Европа); инструкция переезда; после выката `GET /health` = 200 с нового адреса, лента открывается на krealgram.com.

### KG9 — сокет только с JWT
- Статус: done
- Понял так: после KG4 socket.io заработал, а комната выбиралась по `handshake.query.userId` без проверки — любой читал чужие `newMessage`. Фронт сокеты не использует (клиент удалён в KG5), поэтому сервер просто требует JWT в `handshake.auth.token`, комната — id из токена.
- Критерий: подключение без токена или с чужим/битым токеном отклоняется (`unauthorized`); проверка — запуск сервера на подставной БД и клиент socket.io.

## Эпик KG-E4 — всё, что можно, на клиенте

Кирилл 09.12: «ты сделал сжатие на стороне клиента? и вообще все что можно сгрузить с бэка на клиента надо». Выбор Кирилла: превью — «Анимированное легкое но чтобы попадало в файлы гдрайв как раньше, и если легче можно перекодировать все прочие гифки в вебп и переписать путя к файлам в базе»; видео — «все что выше 100мб пусть пережимаются на клиенте».

Контракт API (общий для KG10, KG11, KG12):
- `POST /api/uploads/session` (auth), JSON `{kind: 'post'|'avatar'|'message'|'preview', name, mimeType, size}` → 200 `{uploadUrl, uploadToken, maxBytes}`; 400 — тип/вид не разрешён, 413 — size > maxBytes (100 МБ; preview 5 МБ; avatar 10 МБ). Сервер создаёт resumable-сессию Drive в нужной папке с именем `<sessionId>_<name>` и заголовком Origin запроса (CORS для браузера); uploadToken — JWT `{uid, kind, sid}` на 1 ч.
- Браузер: `PUT uploadUrl` с телом файла и `Content-Type` → Drive отвечает JSON `{id, …}`.
- Завершение — существующие роуты принимают JSON вместо multipart: `POST /api/posts` `{caption, media: {fileId, uploadToken}, preview?: {fileId, uploadToken}}`; `PUT /api/users/profile/avatar` `{media: {fileId, uploadToken}}`; `POST /api/conversations/:recipientId/messages` `{text, media?: {fileId, uploadToken}}`. Сервер проверяет токен (uid = текущий пользователь, kind), файл в Drive (`files.get`: имя начинается с sid, родитель — ожидаемая папка, размер ≤ maxBytes, mimeType из разрешённых), ставит `anyone/reader`, пишет `https://drive.google.com/uc?id=<id>`. Старый multipart-путь остаётся запасным.

### KG10 — бэкенд: прямая загрузка в Drive
- Статус: в работе
- Критерий: тест без БД и без Drive (stub googleapis/fetch): сессия — 200 с uploadUrl, неверный kind → 400, size > max → 413; завершение поста с чужим uploadToken → 403, с файлом не своей сессии (имя без sid) → 403, корректное → пост с uc?id и вызван permissions.create; старый multipart-роут не сломан (test-kg2..4 PASS).

### KG11 — фронт: сжатие, превью и загрузка в браузере
- Статус: в работе
- Критерий: фото — HEIC → JPEG, ресайз до 1600 (аватар 400), WebP или JPEG 0.85, без EXIF; видео > 100 МБ пережимается в браузере до ≤ 100 МБ (WebCodecs, запасной — ffmpeg.wasm), ≤ 100 МБ — как есть; превью видео — анимированный WebP (≈3 с, 10 к/с, ширина 300) загружается в Drive как kind=preview; загрузка напрямую в Drive с прогрессом; CreatePost, аватар, вложения сообщений идут новым путём; при ошибке нового пути — старый multipart. Сборка зелёная, тяжёлые библиотеки — динамический import.

### KG12 — перекодировать старые GIF-превью в WebP
- Статус: в работе
- Критерий: скрипт `backend/scripts/migrate-gif-previews.js` с `--dry-run` (по умолчанию) и `--apply`: находит в posts/messages поля превью, указывающие на GIF в Drive, скачивает, ffmpeg → анимированный WebP, загружает в папку превью с `anyone/reader`, переписывает пути в БД, пишет журнал отката (JSON: _id, поле, старое, новое); старые GIF не удаляет. Запуск на проде — оркестратор после ревью: сначала dry-run, затем apply.
