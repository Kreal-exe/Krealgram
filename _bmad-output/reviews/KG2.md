HIGH: 1

# Ревью KG2 — безопасность входа и профиля (dc00927..bc4f4d2)

Проверено: дифф целиком, `node backend/scripts/test-kg2.js` (ALL 7 PASS; тест на моках, не на реальной БД), чтение frontend/src. Сервер и прод-БД не трогались.

## Находки

| # | Приоритет | Файл:строка | Суть | Доказательство | Починка |
|---|---|---|---|---|---|
| 1 | HIGH | backend/middlewares/rateLimit.js:17, backend/routes/authRoutes.js:9,13,18,23,28,38 | Лимитер ключует по `req.ip`, а `trust proxy` в backend нигде не включён. За Render все клиенты видят один IP прокси: 10 запросов за 15 мин на роут на ВЕСЬ сайт. После 10 входов (в т.ч. успешных) любой пользователь получает 429 до 15 минут. Регистрация, сброс и повтор письма — то же. Эксплуатируется тривиально (10 запросов = отказ входа для всех) | `grep -rn "trust proxy" backend` — только комментарий в rateLimit.js:2-3 («в истории KG3»). Тест 5 проверяет два IP на моке, не прокси | Выкатывать KG2 только вместе с `app.set('trust proxy', 1)` (KG3 или отдельная строка в KG2); добавить ключ IP+identifier для login |
| 2 | MEDIUM | backend/controllers/commentController.js:14,29,100 | Тот же класс, что B-03: `postId` из `req.body` без проверки типа попадает в `Post.findById(postId)`. `{"postId":{"$ne":null}}` даёт `_id: {$ne:null}`, то есть первый пост. Роут под авторизацией. Файл вне диффа KG2, но находка B-03 про «любое место» | Mongoose-каст в backend: `findOne({_id:{$ne:null}})` -> `{"_id":{"$ne":null}}`, `error()` = null | `typeof postId === 'string' && ObjectId.isValid(postId)`; проверить `likeController`, `conversationController` (recipientId из params безопасен, это строка) |
| 3 | MEDIUM | backend/controllers/conversationController.js:22 | B-09 закрыт не полностью: в диалогах участники по-прежнему приходят с `email` (`select: 'username avatar email isOnline lastActive'`). Файл не в списке KG2 (по эпикам KG3) | цитата строки 22 | убрать `email` из select (фронт его из диалогов не читает: grep `\.email` по frontend/src — только EditProfile из AuthContext и формы) |
| 4 | MEDIUM | backend/controllers/searchController.js:41, :81 | B-27 не закрыт для поиска: `/api/search` и `/api/search/users` отдают сырые массивы `followers` и `following` всем (searchAll публичный). Фронт эти поля из поиска не читает (grep по `user.followers/following` — 0 совпадений) | `.select('username avatar bio followers following')` | `.select('username avatar bio')`, при необходимости счётчики |
| 5 | LOW | backend/controllers/authController.js:~343 (resendVerification) | Если отправка письма падает, `await sendEmailVerificationEmail` не в try/catch: для существующего неподтверждённого адреса 500, для остальных 200. Это перечисление аккаунтов, ради которого «одинаковый ответ» и сделан (в forgotPassword catch есть, тут нет) | сравнить forgotPassword (try/catch вокруг письма) и resendVerification | обернуть в try/catch, как в forgotPassword |
| 6 | LOW | backend/controllers/authController.js:29-41 (register) | Регистрация по-прежнему отвечает 409 с разными текстами на занятые email/username (B-33 частично). Логин и forgot/resend выровнены | дифф: register не менялся по ответам | осознанно оставить (UX) или принять как остаточный риск |
| 7 | LOW | backend/controllers/authController.js:54, :200, :342 + БД | Миграция: токены, выданные до деплоя, лежат в БД сырыми, а сравнение теперь по sha256. Письма, отправленные до выкатки (verify 24 ч, reset 15 мин), перестанут работать. Старые сырые токены в БД остаются до истечения срока | `findOne({emailVerificationToken: hashToken(token)})` | принять; сказать владельцу, что непросроченные ссылки надо запросить заново |
| 8 | LOW | backend/routes/authRoutes.js:32 | `/verify-email` без лимитера. Токен 32 байта, перебор нереален; лишь нагрузка на БД | роут без `limit()` | при желании добавить отдельный лимит |
| 9 | LOW | backend/utils/emailService.js | Не менялся, но стоит зафиксировать: ссылки письма `${FRONTEND_URL}/reset-password?token=<сырой>` и `/verify-email?token=<сырой>`; фронт читает `token` из query (ResetPassword.jsx:15, VerifyEmail.jsx) и шлёт в теле — сырой токен, на сервере хэшируется. Контракт цел | сверка | нет |

## Проверено и признано целым

- B-03: `allStrings` стоит во всех входах auth (register, login, forgot, reset, verify, resend). Фильтры Mongo в authController получают только строки. `identifier` в профиле — `req.params`, всегда строка; regex экранируется. Поиск: `typeof q !== 'string'` отсекает `?q[$ne]=`; `limit/page` идут через `parseInt`.
- B-02: токены `select: false`; `userController` отдаёт белый список (`pickPublicProfile`); `user` во всех ветках `lean()`, поэтому `postsCount/followersCount/isFollowedByCurrentUser` не теряются. Фильтр по полю с `select:false` в `findOne` работает (проверено чтением Mongoose-семантики и тестом 3b).
- Login/register/verify/reset: `select('+password')` на месте; хэш при сохранении (`hashToken`) и при сравнении совпадают; письмо получает сырой токен (`sendPasswordResetEmail(.., resetToken)`, `sendEmailVerificationEmail(.., verificationToken, ..)`); `verifyEmail` чистит токены из ответа. Фронт читает `data.message`, `data.requiresVerification`, `data.email`, `data.token`, `data.user` — все на месте.
- Поля профиля, которые читает фронт (Profile.jsx): `_id, avatar, bio, isOnline, lastActive, postsCount, username, website, followersCount, followingCount` — все приходят (website в схеме нет и раньше не приходил). Списки подписчиков идут отдельными роутами. Messages/SearchPage/imageUtils читают `data.user.avatar` и `_id` — целы. Массивы `followers/following/likes/savedPosts/comments` из профиля фронт не читает (grep по `user|currentUser|storedUser .(followers|following|likes|savedPosts)` — 0).
- Лимитер: Map чистится интервалом `min(windowMs, 60 с)`, `unref()`; `Retry-After` = `ceil((resetAt-now)/1000)`, минимум 1; окно фиксированное, сбрасывается по `resetAt`. Отдельный счётчик на роут. Утечки нет (но на каждый `limit()` по таймеру: 5 таймеров, терпимо).
- Поиск: пустая и пробельная строка -> 400 (было так же: фронт Search.jsx не шлёт запрос при пустом `searchQuery`); строка длиннее 50 -> 400, на фронте ограничения длины ввода нет (просто покажется пустой результат).
- Прочее: `postController` — `email` убран из populate автора (3 места + createPost); фронт `author.email` нигде не читает.

## Паритет

паритет: интерфейс не менялся — да (изменения только бэкенд; тексты ответов login/forgot/resend поменялись, ForgotPassword.jsx показывает свой статичный текст при ok, остальные страницы берут `data.message`)

## Итого

HIGH: 1 / MEDIUM: 3 / LOW: 5

HIGH:
- #1 лимитер без trust proxy на Render: 10 входов за 15 мин на весь сайт, отказ входа для всех.
