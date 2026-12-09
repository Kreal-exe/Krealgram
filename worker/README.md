# krealgram-media — Cloudflare Worker для роликов

Отдаёт файлы Google Drive по `fileId` с `Range` (206) и кэшем Cloudflare. Бэкенд на Render байты роликов не отдаёт. Картинки Worker не нужны: их браузер берёт с `lh3.googleusercontent.com`.

Адрес: `https://<worker>/<fileId>.mp4`. Источник: Drive API с ключом (если задан секрет `DRIVE_KEY`), иначе публичная ссылка `drive.usercontent.google.com`. Файлы на Drive должны быть доступны «всем, у кого есть ссылка».

## Развёртывание (5 шагов, из папки `worker/`)

1. Войти в Cloudflare: `npx wrangler login`.
2. Выложить Worker: `npx wrangler deploy`. Wrangler напечатает адрес вида `https://krealgram-media.<аккаунт>.workers.dev`.
3. (Рекомендуется) положить ключ Drive API: `npx wrangler secret put DRIVE_KEY`. Ключ создаётся в Google Cloud Console (APIs & Services, Credentials) и ограничивается на Google Drive API. Без него Worker работает через публичную ссылку usercontent, но Google может чаще отдавать страницу-заглушку на больших файлах.
4. (Необязательно) свой домен `media.krealgram.com`: в панели Cloudflare, Workers, `krealgram-media`, Settings, Domains & Routes, Add, Custom Domain (домен должен быть в этом аккаунте Cloudflare). На custom domain Cache API кэширует надёжнее, чем на `workers.dev`.
5. В Vercel (проект фронта) добавить переменную `VITE_MEDIA_URL` = адрес Worker без слэша на конце (например `https://media.krealgram.com`), пересобрать фронт. Для редиректов бэкенда ту же ссылку задать на Render как `MEDIA_URL`.

## Проверка

```
curl -sI -H "Range: bytes=0-1023" https://<worker>/<fileId>.mp4
```

Ожидается `206`, `Content-Type: video/mp4`, `Content-Range: bytes 0-1023/...`, заголовок `X-Media-Cache: MISS`, при повторе — `HIT`.
