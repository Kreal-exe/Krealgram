# Переезд и выкладка Krealgram: Railway + Vercel + Cloudflare Worker

Бэкенд переезжает с Render на Railway (Free, без карты, лимиты — `_bmad-output/research/hosting-2026-12-09.md`). Фронт остаётся на Vercel, ролики отдаёт Cloudflare Worker. Секреты в этот файл не пишем, только имена переменных.

> **Порядок выкатки:** Railway поднят и `/health` отвечает → переменные в Vercel → Redeploy фронта. Без `VITE_API_URL` новая сборка фронта не знает адреса API (лента пустая, вход не работает).

## 0. Сделать первым: сменить утёкшие ключи

Прежние ключи считать скомпрометированными (они лежали в репозитории или логах). До выкладки создать новые и использовать только их:

1. **MongoDB (`MONGO_URI`)**: в Atlas, Database Access, у пользователя базы сменить пароль (или создать нового пользователя и удалить старого), собрать новую строку подключения. В Network Access разрешить `0.0.0.0/0` (у Railway Free нет фиксированного IP).
2. **`JWT_SECRET`**: сгенерировать новую случайную строку от 64 символов (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). После смены все пользователи выйдут из аккаунтов, это нормально.
3. **Почта (`EMAIL_USER`, `EMAIL_PASSWORD`)**: в настройках почтового аккаунта (для Gmail: «Пароли приложений») отозвать старый пароль приложения и создать новый.
4. **Google Drive (`GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` и `GOOGLE_DRIVE_*`)**: в Google Cloud Console, Credentials, сбросить Client secret OAuth-клиента и заново получить refresh token.
5. **Cloudinary**: если ключи Cloudinary где-то ещё остались (бэкенд их больше не читает), в консоли Cloudinary сгенерировать новый API Secret и отозвать старый.
6. Старые значения удалить из панели Render, когда сервис там будет остановлен (шаг 5).

## 1. Railway (бэкенд)

1. Зайти на https://railway.com, Login, **через GitHub**.
2. **New Project**, **Deploy from GitHub repo**, выбрать репозиторий Krealgram. Лучше сразу открыть сервис и до первого деплоя выставить настройки ниже.
3. Settings сервиса:
   - **Root Directory**: `backend`.
   - Сборка: Railway сам находит `backend/Dockerfile` (Node 20 + ffmpeg + python3). Config as Code у Railway для новых сервисов отключён, поэтому `backend/railway.json` — справка: в Settings сервиса руками задать **Healthcheck Path** `/health` и **Restart Policy** On Failure.
   - **Networking**, Generate Domain: получится адрес `https://<имя>.up.railway.app`. Свой домен на Free недоступен.
4. Variables (значения не в репозитории, задать вручную). Полный список того, что читает бэкенд (`grep -rhoE "process\.env\.[A-Z_]+" backend --include=*.js`):

   | Переменная | Для чего |
   |---|---|
   | `MONGO_URI` | строка подключения к MongoDB (обязательна) |
   | `JWT_SECRET` | подпись токенов (обязательна) |
   | `NODE_ENV` | `production` |
   | `PORT` | не задавать: Railway подставляет сам |
   | `FRONTEND_URL` | адрес сайта, `https://krealgram.com` (ссылки в письмах) |
   | `CORS_ORIGINS` | дополнительные домены через запятую, без правки кода; `krealgram.com`, `www.krealgram.com`, `krealgram.vercel.app` уже в коде |
   | `ADMIN_USER_IDS` | id администраторов через запятую |
   | `MEDIA_URL` | адрес Cloudflare Worker без слэша на конце (редиректы на ролики) |
   | `EMAIL_USER`, `EMAIL_PASSWORD` | почта для писем |
   | `USE_GOOGLE_DRIVE` | `true` |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth-клиент Google |
   | `GOOGLE_REFRESH_TOKEN`, `GOOGLE_DRIVE_REFRESH_TOKEN`, `GOOGLE_DRIVE_ACCESS_TOKEN`, `GOOGLE_DRIVE_CREDENTIALS` | доступ к Drive (нужны те, что использовались на Render) |
   | `GOOGLE_DRIVE_FOLDER_ID` | корневая папка Drive |
   | `GOOGLE_DRIVE_AVATARS_FOLDER_ID`, `GOOGLE_DRIVE_POSTS_FOLDER_ID`, `GOOGLE_DRIVE_VIDEOS_FOLDER_ID`, `GOOGLE_DRIVE_GIFS_FOLDER_ID`, `GOOGLE_DRIVE_MESSAGES_FOLDER_ID`, `GOOGLE_DRIVE_PREVIEWS_FOLDER_ID` | папки по типам файлов (в старых `render.yaml` трёх из них не было) |
   | `RENDER_API_KEY`, `RENDER_SERVICE_ID` | остаток Render (скрипт `scripts/refreshtoken-updater.js`), на Railway не нужны, не задавать |
   | `NODE_OPTIONS` | в коде не читается; советую `--max_old_space_size=460` для лимита 500 МБ |

   Вывод `grep`, с которым сверен список: `ADMIN_USER_IDS CORS_ORIGINS EMAIL_PASSWORD EMAIL_USER FRONTEND_URL GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_DRIVE_ACCESS_TOKEN GOOGLE_DRIVE_AVATARS_FOLDER_ID GOOGLE_DRIVE_CREDENTIALS GOOGLE_DRIVE_FOLDER_ID GOOGLE_DRIVE_GIFS_FOLDER_ID GOOGLE_DRIVE_MESSAGES_FOLDER_ID GOOGLE_DRIVE_POSTS_FOLDER_ID GOOGLE_DRIVE_PREVIEWS_FOLDER_ID GOOGLE_DRIVE_REFRESH_TOKEN GOOGLE_DRIVE_VIDEOS_FOLDER_ID GOOGLE_REFRESH_TOKEN JWT_SECRET MEDIA_URL MONGO_URI NODE_ENV PORT RENDER_API_KEY RENDER_SERVICE_ID USE_GOOGLE_DRIVE`.
5. Дождаться деплоя (healthcheck `/health` должен стать зелёным) и проверить: `curl https://<имя>.up.railway.app/health` отвечает `{"status":"ok"}`.
6. **Монитор аптайма** (UptimeRobot или аналог, `https://<имя>.up.railway.app/health` раз в 5 минут) — для уведомлений о падении. Сон на Free считается по ИСХОДЯЩЕМУ трафику сервиса, а открытое соединение с MongoDB само его держит, так что сервис, скорее всего, не уснёт и без монитора — память и CPU тратятся круглосуточно (оценка $2–3 из $5). Лимит Free: $5 использования в месяц (CPU, RAM, исходящий трафик), после него сервис останавливается до следующего цикла; следить в Railway, Usage.

## 2. Vercel (фронт)

В проекте Vercel, Settings, Environment Variables (Production и Preview), затем **Redeploy** (переменные `VITE_*` вшиваются при сборке):

- `VITE_API_URL` = `https://<имя>.up.railway.app`
- `VITE_SOCKET_URL` = `wss://<имя>.up.railway.app`
- `VITE_MEDIA_URL` = адрес Cloudflare Worker (без слэша на конце)
- для страниц предпросмотра ссылок (`api/og/post.js`) при необходимости: `SHARE_BACKEND_URL` = тот же адрес Railway (иначе берётся `VITE_API_URL`)

В репозитории адрес бэкенда больше не зашит: без `VITE_API_URL` production-сборка не знает, куда ходить. В `npm run dev` фронт ходит на `http://localhost:3000`. Root Directory проекта Vercel не менялся; оба `vercel.json` (корневой и `frontend/`) оставлены рабочими.

## 3. Cloudflare Worker (ролики)

Развёртывание и настройки (`ALLOWED_ORIGINS`, `CACHE_FULL`, `DRIVE_KEY`) — в [worker/README.md](worker/README.md). Рекомендуемо задать `ALLOWED_ORIGINS=https://krealgram.com,https://www.krealgram.com`.

## 4. Проверка после выкладки

1. `https://<имя>.up.railway.app/health` отвечает 200.
2. На https://krealgram.com открывается лента, в консоли браузера нет ошибок CORS (если есть, добавить домен в `CORS_ORIGINS` на Railway).
3. Загрузка поста с картинкой и роликом проходит, ролик играет с адреса Worker.
4. Письмо подтверждения приходит.

## 5. Выключить Render

Только после шага 4: в панели Render остановить и удалить сервис `krealgram-backend` и cron `token-refresh-cron` (конфиги `render.yaml` из репозитория удалены).
