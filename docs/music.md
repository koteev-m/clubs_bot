# Музыкальный модуль: инварианты и контракты

## Музыка клуба в Night Concierge

Гость открывает «Музыка» → «Избранное» в текущем клубе. Закладка
принадлежит Telegram-аккаунту и клубу. В списке воспроизводятся
опубликованные треки и DJ-сеты с доступным аудио. Снятый с публикации
релиз скрывается при чтении. При повторной публикации того же релиза
сохранённая закладка снова доступна. Доступ к клубу, релизу и файлам
проверяется на сервере. Менеджер получает только данные релиза.

- `GET /api/guest-club-music/{club}/favourites?before={id}` возвращает
  приватную страницу избранного. В гостевом каталоге и карточке
  `favourite` обозначает состояние для текущего аккаунта.
- `PUT /api/guest-club-music/{club}/{item}/favourite` принимает
  `{"saved":true}` или `{"saved":false}` и возвращает подтверждённое
  состояние. При потере ответа UI предлагает перечитать данные и не
  повторяет запись автоматически. Telegram initData передаётся в заголовке.
- V109 создаёт `guest_music_favourites` с составным ключом клуба,
  пользователя и релиза. Legacy-лайки и рекомендации работают в прежнем
  контуре.
- «Управление клубом → Музыка» использует действующие права
  `music.upload` и `music.publish`. Управляющий опубликованного клуба
  может открыть существующий редактор новостей с выбранной темой «Музыкальные
  релизы» и релизом. Предпросмотр проверяет версию релиза, подтверждение
  проверяет актуальность опубликованного материала. Возврат сохраняет
  исходный список и фокус на кнопке релиза. Отправка требует отдельного
  подтверждения.

Для ручной приёмки откройте опубликованный сет, добавьте его в избранное,
закройте Mini App, заново войдите тем же аккаунтом и запустите плеер из
«Избранного». Затем удалите сет. В управляющем кабинете проверьте вход
через «Музыка», предпросмотр и возврат на тот же релиз стрелкой Telegram.

## Клубные подборки

В «Управление клубом → Музыка» подборки доступны управляющему и менеджеру
с явным правом на подборки этого клуба. `music.playlists.prepare` разрешает
создание и сохранение черновика, выбор релизов и изменение порядка.
`music.playlists.publish` разрешает публикацию сохранённой версии и её
снятие. Оба права позволяют читать рабочий список и черновик. Права
`music.upload` и `music.publish` относятся к отдельным релизам. Любой из
четырёх доступов открывает «Музыку» независимо от настроек клуба.
Действующая рабочая сессия проверяется в клиентском контуре.

Черновик содержит название до 120 символов, описание до 800 и до 50
уникальных опубликованных релизов своего клуба. Можно сохранить пустой
черновик. Публикация требует хотя бы одну доступную запись и проверяет
версию сохранённого черновика и каждый релиз. После публикации можно
работать над следующим черновиком, пока гостям доступен опубликованный
снимок. Снятие с публикации сохраняет черновик. Возврат из редактора
использует действующую стрелку Telegram и предупреждает о несохранённых
изменениях.

Гостевой маршрут `/api/guest-club-music/{club}/playlists` выдаёт только
опубликованные подборки. При открытии подборки релизы перечитываются по
действующим правилам каталога. Если доступных записей больше нет, гость
видит объяснение. Каждый новый запрос аудио проверяется действующим
музыкальным маршрутом. Уже полученный браузером аудиофайл остаётся у
плеера до завершения или закрытия текущего воспроизведения.

Рабочий маршрут `/api/client/clubs/{club}/music-playlists` использует
`Idempotency-Key` для создания, изменения и публикации. Записи защищены
версией, а повтор той же последней команды возвращает её подтверждённое
состояние. Повтор устаревшей команды после другого изменения требует
перечитать подборку.

Новость о релизе требует права на публикацию релиза. Для менеджера
дополнительно нужен явно выданный `club.news.send`. Публикация релиза или
подборки сама по себе не запускает отправку.

V110 добавляет таблицу `club_music_playlists` с черновым и опубликованным
снимками. Ключи и версии относятся к конкретному клубу. Рассылки, личное
избранное, релизы и legacy-подборки используют свои существующие контуры.

## Контракты прежних API

### Модели
- `music_items` хранит и треки, и DJ-сеты; тип фиксируется в `item_type` (`TRACK` или `SET`).
- Публикация управляется через `published_at`. Опубликованные элементы видны в гостевой ленте и микстейпах, черновики — только в админке.
- `music_assets` хранит бинарные файлы (аудио/обложки) с контрольной суммой SHA-256.
- `MusicItemType`: `TRACK`, `SET`.
- `MusicSource`: `YOUTUBE`, `SOUNDCLOUD`, `SPOTIFY`, `FILE`, `LINK`.

## Инварианты
- Miniapp API (`/api/music/*`, `/api/me/*`, `/api/admin/*`) всегда отвечает с заголовками:
  - `Cache-Control: no-store`;
  - `Vary: X-Telegram-Init-Data`;
  - применяется и для `304/401/413/...` ответов (включая ошибки и not-modified).
- Публичная раздача ассетов `/api/music/items/{id}/audio|cover` использует другие заголовки:
  - `Cache-Control: private, max-age=3600, must-revalidate`;
  - `ETag` = SHA-256 контента; при совпадении `If-None-Match` возвращается `304` с теми же cache-заголовками.
- Гостевой API (miniapp роли, включая GUEST) возвращает только `item_type = SET` и `published_at != null`:
  - `/api/music/sets` — список сетов;
  - `/api/music/mixtape/week` и `/api/me/mixtape` — только опубликованные сеты;
  - лайки (`/api/music/items/{id}/like`) допустимы только для опубликованных сетов.
- Аудиофайл и обложка доступны публично только для опубликованных элементов. ETag основан на SHA-256, ответы кешируются приватно.
- Загрузка файлов идёт потоково с ограничением размера и allowlist Content-Type:
  - аудио: до 50 MB; `audio/mpeg`, `audio/ogg`, `audio/mp4`, `audio/aac`;
  - обложка: до 5 MB; `image/png`, `image/jpeg`, `image/webp`.
- При загрузке не логируем содержимое файлов/байты (только метаданные вроде размера/sha256/идентификаторов).
- Для клубных элементов требуется доступ администратора к клубу; глобальные элементы разрешены только для OWNER/GLOBAL_ADMIN.

- Музыкальные баттлы (`music_battles`) клубного scope (`club_id`, nullable для совместимости с глобальным каталогом), статусы: `DRAFT`, `ACTIVE`, `CLOSED`.
- Голосование (`music_battle_votes`) ограничено до одного голоса пользователя на баттл (`PRIMARY KEY (battle_id, user_id)`), смена выбора разрешена только пока баттл активен и не завершился (`ACTIVE` и `now < ends_at`).
- Stem-пакеты хранятся отдельной link-таблицей `music_item_stems_assets` (ровно один актуальный stem-asset на item, upsert по `item_id`).

- API баттлов и голосования (miniapp):
  - `GET /api/music/battles/current?clubId=...` — текущий `ACTIVE` баттл по клубу, `404 not_found` если нет активного;
  - `GET /api/music/battles?clubId=...&limit=...&offset=...` — список баттлов;
  - `GET /api/music/battles/{battleId}` — детали баттла;
  - `POST /api/music/battles/{battleId}/vote` — идемпотентный upsert голоса (`{ "chosenItemId": ... }`), доступно miniapp-пользователям (роли guest+), при закрытом/неактивном баттле `409 invalid_state`, при некорректном выборе `400 validation_error`.
- В баттлах возвращаются агрегаты `countA/countB/percentA/percentB` (проценты считаются целочисленно) и `myVote` для авторизованного пользователя.
- `GET /api/music/items/{itemId}/stems`:
  - доступ только для `OWNER`, `HEAD_MANAGER`, `GLOBAL_ADMIN`;
  - раздача через тот же контракт кеширования, что и для `/audio`/`/cover` (`ETag` + `Cache-Control: private, max-age=3600, must-revalidate`);
  - при отсутствии stem-пакета: `404 not_found`.
- `GET /api/music/fans/ranking?clubId=...&windowDays=...`:
  - безопасный MVP без PII других пользователей;
  - возвращает только `myStats` (votesCast/likesGiven/points/rank) и обезличенное распределение (`topPoints`, `p50/p90/p99`, `totalFans`).

## Рекомендации для клиентов
- `initData` передавать только в заголовке `X-Telegram-Init-Data`, не в query string. Query-параметр `initData` поддерживается только как legacy fallback.
- Для публичных лент использовать `ETag` и `If-None-Match`.
- Для отображения аудио использовать `audioUrl` (внутренние ссылки), для внешних источников — `sourceUrl` (если поле заполнено).

## Эндпоинты (admin/guest) с примерами
### Admin (`/api/admin/*`, miniapp auth + RBAC)
- `GET /api/admin/music/items?type=SET`
  - `curl -H "X-Telegram-Init-Data: <initData>" "https://<host>/api/admin/music/items?type=SET"`
- `POST /api/admin/music/items`
  - Тело запроса: `title` (обязательно), `itemType` (обязательно), `source` (обязательно), `clubId`, `dj`, `description`, `sourceUrl`, `durationSec`, `coverUrl`, `tags`, `published` (по умолчанию `false`).
  - `curl -X POST -H "Content-Type: application/json" -H "X-Telegram-Init-Data: <initData>" \`
    `-d '{"title":"Night Set","itemType":"SET","source":"FILE"}' https://<host>/api/admin/music/items`
- `POST /api/admin/music/items/{id}/publish`
  - `curl -X POST -H "X-Telegram-Init-Data: <initData>" https://<host>/api/admin/music/items/10/publish`
- `GET /api/admin/music/items/{id}`
- `PUT /api/admin/music/items/{id}`
- `POST /api/admin/music/items/{id}/unpublish`
- `PUT /api/admin/music/items/{id}/audio` (multipart, поле `file`)
  - `curl -X PUT -H "X-Telegram-Init-Data: <initData>" -F "file=@set.mp3" https://<host>/api/admin/music/items/10/audio`
- `PUT /api/admin/music/items/{id}/cover` (multipart, поле `file`)
  - `curl -X PUT -H "X-Telegram-Init-Data: <initData>" -F "file=@cover.jpg" https://<host>/api/admin/music/items/10/cover`

### Guest/Mini App (`/api/music/*`, `/api/me/*`)
- `GET /api/music/sets?limit=20&offset=0&tag=...&q=...`
  - `curl -H "X-Telegram-Init-Data: <initData>" "https://<host>/api/music/sets?limit=20&offset=0"`
- `GET /api/music/playlists`
- `GET /api/music/playlists/{id}`
- `GET /api/music/mixtape/week`
- `GET /api/me/mixtape`
- `POST /api/music/items/{id}/like`
  - `curl -X POST -H "X-Telegram-Init-Data: <initData>" https://<host>/api/music/items/10/like`
- `DELETE /api/music/items/{id}/like`
- `GET /api/music/items/{id}/audio` (публично только published)
- `GET /api/music/items/{id}/cover` (публично только published)
