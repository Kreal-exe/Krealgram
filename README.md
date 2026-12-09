# Krealgram

Социальная сеть для фото и видео: лента, профили, лайки, комментарии, сообщения, уведомления, гостевой просмотр.

**Сайт:** https://krealgram.com

## Как устроено

| Часть | Где | Что |
|---|---|---|
| `frontend/` | Vercel | React + Vite; превью ссылок для соцсетей — `frontend/api/og` |
| `backend/` | Railway | Node.js + Express, MongoDB Atlas, Docker с ffmpeg |
| `worker/` | Cloudflare | Worker `media.krealgram.com`: отдаёт ролики с Google Drive с кэшем |
| медиа | Google Drive | фото — напрямую с CDN Google, ролики — через Worker |

Файлы загружаются из браузера прямо в Google Drive: сжатие фото, пережатие роликов больше 100 МБ и анимированное превью делаются на стороне клиента. Бэкенд хранит только данные и байты медиа не отдаёт.

## Запуск

Локально — [QUICK_START.md](QUICK_START.md), выкладка и переменные окружения — [DEPLOY.md](DEPLOY.md).
