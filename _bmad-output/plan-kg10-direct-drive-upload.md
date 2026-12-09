---
title: 'KG10: бэкенд — прямая загрузка в Drive'
type: feature
ticket: 'KG10'
created: '2026-12-09'
status: done
baseline_revision: 'e9c52c7'
route: full
route_source: pinned
risk: high
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
followup_review_recommended: false
context: ['_bmad-output/epics.md', 'CLAUDE.md']
warnings: []
deferred:
  - summary: Токен загрузки многоразовый в течение часа — один файл можно прикрепить к двум своим постам
    evidence: directUpload.js не хранит состояние использования; чужие файлы не присвоить (проверка uid, sid, папки)
    severity: medium
  - summary: Нет лимита частоты и очистки неиспользованных сессий на /api/uploads/session
    evidence: лимитер в index.js стоит только на authRoutes
    severity: medium
  - summary: Реальные байты файла не проверяются, mime берётся из заявленного клиентом X-Upload-Content-Type
    evidence: files.get отдаёт mimeType из метаданных сессии
    severity: medium
---

<intent-contract>

## Intent

**Traces:** KG10 (эпик KG-E4), контракт API KG-E4

**Problem:** файлы идут через сервер (multer, сжатие, повторная заливка в Drive); по решению владельца всё, что можно, переносится на клиент.

**Approach:** сервер выдаёт resumable-сессию Drive (с Origin фронта) и JWT `uploadToken`; браузер грузит файл в Drive сам; существующие роуты поста, аватара и сообщения принимают JSON `{fileId, uploadToken}`, проверяют файл и делают его публичным.

## Boundaries & Constraints

**Always:** контракт API KG-E4 без изменений; multipart-путь остаётся запасным; папки те же env, что у uploadMiddleware; Origin только из списка CORS.

**Never:** трогать фронт, worker, Dockerfile, uploadMiddleware, scripts миграции (KG12); запускать сервер или скрипты против прода.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| REQ-01 | сессия | валидный kind, mime, size, Origin из списка | 200 {uploadUrl, uploadToken, maxBytes} | — |
| REQ-02 | вид не разрешён | kind='evil' | 400 | — |
| REQ-03 | размер | size > max | 413 | — |
| REQ-04 | чужой Origin | Origin вне списка или нет | 403 | Drive не вызывается |
| REQ-05 | чужой токен | uid != текущий пользователь | 403 | — |
| REQ-06 | чужой файл | имя без sid, не та папка | 403 | permissions.create не вызван |
| REQ-07 | завершение | корректный токен и файл | пост с uc?id, permissions.create anyone/reader | — |
| REQ-08 | аватар, сообщение | JSON media | то же по JSON-пути | — |

</intent-contract>

## Code Map

- `backend/utils/directUpload.js` -- сессия, токен, finalizeDriveFile
- `backend/utils/allowedOrigins.js` -- общий список origin (CORS и сессии)
- `backend/controllers/uploadController.js`, `backend/routes/uploadRoutes.js` -- POST /api/uploads/session
- `backend/controllers/postController.js`, `userController.js`, `conversationController.js` -- JSON-ветки
- `backend/scripts/test-kg10.js` -- тест со stub Drive/fetch/моделей

## Tasks & Acceptance

**Execution:**
- [x] `backend/utils/directUpload.js`, `allowedOrigins.js` -- ядро и общий список origin
- [x] `backend/controllers/uploadController.js`, `backend/routes/uploadRoutes.js`, `backend/index.js` -- роут сессии
- [x] `postController`, `userController`, `conversationController` -- JSON-ветки
- [x] `backend/scripts/test-kg10.js` -- тест REQ-01..08

**Acceptance Criteria:**
- REQ-01..08: см. матрицу; test-kg10 — 10 PASS; test-kg2/3/4 — PASS

## Implementation Notes

Реализация выполнена до заведения этого плана; план составлен по фактическому диффу `e9c52c7..HEAD` и сверен с ним. Решения: превью видео пишется в `Post.thumbnailUrl` (так же, как GIF в старом uploadMiddleware, фронт читает его оттуда); `uploadToken` имеет `aud`, чтобы не работать как токен входа; видео поста — папка VIDEOS (запасная POSTS), превью — GIFS (запасная PREVIEWS). Окружение: в main нет node_modules; для тестов `npm install` в backend/ worktree (игнорируется git).

## Plan Change Log

Пусто: возвратов в план не было.

## Review Triage Log

### 2026-12-09 — Review pass
- verdicts: 13 findings — high 0, medium 7, low 4, false 0, maybe-false 2
- findings:
  - `[medium]` `[patch]` uploadToken попадает в лог через `body: req.body` в postRoutes — исправлено: media и preview в логе заменены на `[direct]`
  - `[medium]` `[patch]` при ошибке превью основной файл остаётся публичным — исправлено: файл отправляется в корзину
  - `[medium]` `[patch]` повторный аватар с тем же файлом удалял только что сохранённый — исправлено: удаление пропускается при совпадении URL
  - `[medium]` `[patch]` любая ошибка files.get давала 400 — исправлено: 404/400 → 400, остальное → 502
  - `[medium]` `[defer]` токен многоразовый в течение часа — нужен стор состояния, вне критерия KG10
  - `[medium]` `[defer]` нет лимита частоты и очистки сессий — вне критерия KG10
  - `[medium]` `[defer]` байты файла не проверяются — требует скачивания файла с Drive
  - `[maybe-false]` `[defer]` Origin доходит до Drive через Node fetch — снимается только запросом к реальному Drive
  - `[maybe-false]` `[defer]` совпадает ли mime в Drive с заявленным — то же
  - `[low]` `[reject]` HEIC/HEIF разрешены — тот же список, что у старого multer; сужение ломает старый путь
  - `[low]` `[reject]` нет миниатюры аватара — фронт KG11 ресайзит аватар до 400 на клиенте
  - `[low]` `[reject]` регулярка поддоменов без схемы — унаследована от corsOptions, правка вне истории
  - `[low]` `[reject]` в JSON-пути сообщений нет validateMediaFile — KINDS.message.mimes равен списку multer, размер проверяется finalize

## Verification

**Commands:**
- `node --check` по изменённым и новым файлам -- expected: без вывода
- `node backend/scripts/test-kg10.js` -- expected: ALL PASS (10)
- `for t in kg2 kg3 kg4; do node backend/scripts/test-$t.js | tail -1; done` -- expected: ALL 7 PASS, ALL PASS, ALL PASS

## Auto Run Result

Status: done
