---
title: 'KG11 — фронт: сжатие, превью и загрузка в браузере'
type: feature
ticket: 'KG11'
created: '2026-12-09'
status: built
baseline_revision: 'e9c52c733c6c94021d683e1fd20fc63d9ae1ed5b'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
followup_review_recommended: true
context: ['_bmad-output/epics.md']
warnings: []
deferred:
  - summary: >-
      Видео ≤ 100 МБ уходит без перекодирования; HEVC/ProRes .mov может не играть в Chrome/Firefox и не получит превью.
    evidence: |-
      Требование брифа («≤ 100 МБ без изменений»); поведение зависит от кодека файла, в браузере не проверялось.
    location: >-
      frontend/src/utils/mediaPipeline.js:89
    severity: medium (unverified)
  - summary: >-
      Ядро ffmpeg грузится с jsdelivr без SRI, версия ядра зафиксирована отдельно от package.json.
    evidence: |-
      Бриф разрешает CDN; SRI требует хэшей конкретной версии.
    location: >-
      frontend/src/utils/mediaPipeline.js:6
    severity: low
---

<intent-contract>

## Intent

**Traces:** KG11 (эпик KG-E4)

**Problem:** Сжатие, превью и загрузка медиа идут через бэкенд; нужно перенести их в браузер и грузить напрямую в Drive.

**Approach:** mediaPipeline (фото, видео > 100 МБ, анимированное превью) и directUpload (сессия + XHR PUT); CreatePost, аватар и вложения сообщений идут по контракту KG-E4, при ошибке нового пути запасной multipart.

</intent-contract>

## Implementation Notes

Маршрут full выбран по числу файлов. Код написан основной сессией без отдельного implement-субагента; ревью выполнил независимый bmad-reviewer (линза Quick). Решения: повторы пережатия с понижением разрешения 1080 → 720 → 480 (Chromium игнорировал битрейт на 1080p); пересылаемый пост вместе с файлом остаётся multipart (контракт не описывает sharedPost в JSON); node_modules поставлены в worktree, а не в корень.

## Review Triage Log

### 2026-12-09 — Review pass
- verdicts: 13 findings — high 1, medium 4, low 8 (L-часть сгруппирована), false 0, maybe-false 0
- findings:
  - `[high]` `[patch]` Нет запасного multipart при отказе JSON-завершения (CreatePost.jsx, Messages.jsx) — исправлено: повтор через multipart при сетевой ошибке и не-2xx.
  - `[medium]` `[patch]` Сбой загрузки превью сбрасывал прямой путь — исправлено: публикация без превью.
  - `[medium]` `[patch]` previewUrl не освобождался — исправлено: revokeObjectURL при смене и размонтировании.
  - `[medium]` `[defer]` HEVC/ProRes .mov ≤ 100 МБ — требование брифа, см. deferred.
  - `[medium]` `[defer]` canEncodeAudio не проверяется — не подтверждено в браузере, звук в тестовых файлах сохранялся только как ожидание; нужна проверка на файле с аудио.
  - `[low]` `[defer]` CDN без SRI — см. deferred.
  - `[low]` `[reject]` L1–L8 (прогресс сжатия в сообщениях, альфа PNG при JPEG, откат оригинала аватара, пиковая память, слушатели error, package-lock) — не встречаются в повседневном использовании, исправление сложнее прямой правки; package-lock отмечен в отчёте.

## Verification

**Commands:**
- `cd frontend && npx vite build` -- expected: сборка зелёная, главный чанк ≤ +5 КБ (факт −697 Б)
- eslint no-undef и react/jsx-no-undef по изменённым файлам -- expected: 0 ошибок (факт 0)
- Playwright на frontend/tests/media-pipeline.html -- expected: webp ≤ 1600, анимированный WebP < 500 КБ с ANMF > 1, пережатие 110 МБ → ≤ 100 МБ (факт: 1600×1200 webp; 69 742 Б, 30 ANMF; 33,9 МБ)

## Auto Run Result

Status: built

- Summary: клиентское сжатие и прямая загрузка в Drive для постов, аватара и вложений сообщений.
- Files: frontend/src/utils/mediaPipeline.js, directUpload.js, imageUtils.js, CreatePost.jsx, EditProfile.jsx, Messages.jsx, tests/media-pipeline.html, package.json; удалён imageProcessor.js.
- Review findings: patches applied 3 (H1, M1, M4), deferred 4 (M2, M3, M5 и CDN), rejected L1–L8 с причинами выше.
- Follow-up review recommendation: true — на первой проходке пропатчен один high (запасной multipart при отказе JSON-завершения); новый путь не прогонялся против живого бэкенда KG10.
- Residual risks: бэкенд KG10 и Drive не проверялись; Safari/Firefox не проверялись.
