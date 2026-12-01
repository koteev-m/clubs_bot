# Project status checkpoint

## Гостевой расчёт депозита и правило ночи, 2026-11-30

Локальный кандидат `codex/guest-deposit-rules` от merge PR #588 `3e7e55f`.
По сообщению владельца, гостевой вход MIX на Stage принят. Этот этап
добавляет два режима депозита, особое условие канонической ночи, аудит
настроек, сохранение применённых условий и повторное подтверждение при
смене цены. V095 аддитивна. Старые суммы и вместимость наследуются как
фиксированные, суммы подтверждённых броней сохраняются.

Таймер HOLD по умолчанию 5 минут. Явная настройка клуба имеет приоритет.
Интерфейс сохраняет продолжение HOLD, убирает отдельный checkbox и показывает
правило, расчёт, дату приезда и согласованную сумму. Служебная бронь без
планового числа гостей использует базовый минимум и хранит NULL. Направление
из обоих редакторов и календаря связано с одним правилом ночи/стола.

Stage и Production в рамках этого этапа не изменялись. Повторное ревью
расчёта, транзакции подтверждения, делегирования и аудита прошло без
блокирующих замечаний. Локально прошли 24 профильных JVM-сценария,
включая V094 → V095 на H2 и PostgreSQL 16, 62 Vitest и 22 мобильных
сценария Chromium/WebKit. На этапе публикации в обоих браузерах повторён
сценарий главной с активным HOLD и без него. Снимки собранной Mini App
с синтетическими данными находятся в [доказательствах](evidence/guest-deposit-rules/).
Перед разрешённым выпуском применить
[процедуру V095](guest-cabinet.md#депозит-v095) и выполнить ручную приёмку
в Telegram. Случай неполученного приглашения не воспроизведён на локальной
цепочке, актуальные ограничения доставки не изменены.

### Исправление CI Draft PR #589

В [запуске CI](https://github.com/koteev-m/clubs_bot/actions/runs/46482768255)
для `09bf0f27` зафиксировано 18 падений в семи исходных тестах на H2 и
PostgreSQL. Шесть ожидали одну миграцию после V093, а `ControlHeadContract`
ожидал завершения на V094. Обновлённые тесты проходят V094 и V095 явно, затем
проверяют, что повторная миграция до текущей версии ничего не меняет. Проверки
исторических данных, совместимости, прав и идемпотентности сохранены.
Код приложения, API и SQL V095 без изменений.

Локально JVM-набор с H2 прошёл без ошибок (1817 успешных тестов, один
известный пропуск). Проверки покрытия, логов, ktlint, detekt и зависимостей
прошли. Шарды PostgreSQL 16 `data-client` и `application` прошли (275 и 1573
успешных теста, один известный пропуск в `application`). Валидаторы GitHub
Actions для отчётов JUnit прошли. Нового запуска GitHub Actions для локальной
правки пока нет. Следующий шаг после согласования — публикация исправления
в существующую ветку Draft PR #589.

## MIX: 404 в авторизованной ручной приёмке Stage, 2026-11-30

Ручная приёмка после пересоздания app **не пройдена**. В 17:31 МСК
фактические запросы Stage вернули: проверка доступа владельца — 200,
`GET /api/guest-cabinet/entry` — 200, `GET /api/guest-cabinet` — 404
(request ID `9a603e64-34ee-4472-823f-22ef91d767cb`). Журнал приложения
не содержит query string. Клиент после ответа каталога автоматически
запрашивает единственный клуб. Профили APP_ENV и APP_PROFILE — stage,
GuestPublication при OPEN содержит только клуб 9. Клуб 9 проходит SQL
каталога, связан с активным клиентом 2 и имеет 17 связанных будущих ночей.
Без подписи точный запрос `?club=9` возвращал 404, без параметра —
401, как и запрос к legacy-клубу 5. Это подтвердило отказ до Telegram auth.

Первопричина — `PrivateClubContainment` считал `club=9` и дочерние
канонические пути обращением к legacy-объектам клиента и отвечал 404.
Ktor-тест с тем же глобальным фильтром воспроизвёл подписанный 404 на
`?club=9`. Локальная правка ограничивает legacy-фильтр его маршрутами.
Публикация, Telegram-подпись, изоляция клуба и staff-права проверяются
в канонических обработчиках. Фронтенд и миграции не менялись.

Проверки финального diff: 16/16 Ktor-сценариев на H2 и PostgreSQL 16,
включая подписанный вход владельца и гостя, закрытый режим и legacy
containment. Detekt, ktlint, checkLogsPolicy и git diff --check прошли.
Независимое ревью маршрутов и изоляции завершено без блокирующих замечаний.
Бинарный план проверен отдельно на H2 и PostgreSQL 16: подписанный
запрос выдаёт сохранённый план, чужой зал и неверная ревизия отклоняются.

Stage всё ещё на `49bdea65` / V094. Диагностика была read-only.
Следующий шаг после согласования публикации кандидата — повторить на Stage
авторизованный переход владельца и прямой вход обычного гостя в MIX.

## Команда клуба и витрина, 2026-11-30

Stage read-only проверка MIX показала `FLOOR_MANAGER REVOKED` и
`PROMOTER ACTIVE` для одного аккаунта. Новая ссылка была принята, действует
активный допуск и старая отсечка ниже ID новой ссылки. Корень ошибки найден
после принятия: общий экран открывал календарь с ожидаемым `404` для промоутера
и трактовал его как потерю контекста клуба. В локальном кандидате профиль
использует доступную гостевую программу, полномочия сервера сохранены.

Объединённый кандидат на `d866948` сохраняет публичную витрину, каталог,
ссылки клубов и сетей и ограничения Stage. Команда показывает компактный
список, карточку назначения и отдельные разделы приглашений и отзыва.
Подписанное имя и username сохраняются при принятии новой ссылки. При
отсутствии ранее сохранённого имени карточка показывает состояние данных.
Карточка показывает имя при приглашении, имя Telegram и `@username` при наличии.
Числовой Telegram ID остаётся внутренним идентификатором.
Схема остаётся V094. [Контракт команды](owner-team-contract.md#5-изменение-отзыв-и-повторный-допуск)
и [настройка открытой демонстрации](guest-cabinet.md#открытая-демонстрация-stage).

Проверены 54 профильных сценария, включая повторный допуск на H2 и PostgreSQL 16,
сохранение независимого назначения и недействительность старых ссылок. После
локальной правки размещения SQL-помощника регрессия и Kotlin gates прошли
повторно. Прошли 531 Vitest, 30 браузерных сценариев гостя и команды с
отдельным мобильным повтором и два сквозных сценария с локальным Ktor.
Упакованная Mini App совпадает со сборкой. Независимое ревью без блокеров.

## Stage после PR #586, 2026-11-30

Удалённый `main` — `d86694870624adbe86b4e2bfd1853412193ab6d6`.
[CI](https://github.com/koteev-m/clubs_bot/actions/runs/46379085359) и
[Docker Publish](https://github.com/koteev-m/clubs_bot/actions/runs/46379086565)
прошли. Образ `sha-d866948` соответствует digest
`sha256:c75522449fba54f93d4944dee7ad77746cf1b946563aafa8e45fadc6c296b93b`.

До выпуска на Stage подтверждены `f9dd959`, PostgreSQL 16.15, Flyway V093,
здоровые app и db без перезапусков, `/health` и `/ready` 200. Свежий архив
`clb-stage-v093-20261130T084023Z-bcl1eAI9/stage.dump` восстановлен в изолированной
БД. Целевой образ применил ровно V094 и подтвердил совместимость схемы.
Совпали контрольные суммы прежних данных 130 таблиц, включая существующую
бронь, историю V001–V093 и определения действующих триггеров. Новые ограничения
валидированы, записей для backfill по квитанциям в копии не было. Изолированные
ресурсы удалены. Контрольная сумма действующей базы перед запуском совпала с
восстановленной копией.

[Stage Deploy #46384052525](https://github.com/koteev-m/clubs_bot/actions/runs/46384052525)
завершился успешно. Read-only проверка подтвердила целевые ревизию и digest,
Flyway V094 (94 успешные записи, 0 ошибок), PostgreSQL 16.15, прежний контейнер
БД, здоровые app/db без перезапусков, `/health` и `/ready` 200 и отсутствие
ERROR/FATAL в логах с запуска app. Контрольная сумма прежних данных совпала
с копией до выпуска. Обе переменные закрытой гостевой приёмки не заданы.

Локальный кандидат публичной витрины на `d866948` реализует [§29.26](../product/PRODUCT_SPEC.md#platform-public-guest-catalogue).
Схема остаётся V094. Полный JVM-прогон: 1811 прошли, один пропущен.
Прошли 143 профильных теста Ktor на H2 и PostgreSQL 16. Отдельно повторена
проверка соревнования двух аккаунтов за удержание и подтверждение одного стола.
Прошли 531 Vitest, 26 сценариев Chromium/WebKit, Kotlin и frontend gates, сборка и
проверка упаковки Mini App. Независимое ревью закрыто после исправления
маршрута поддержки, приоритета прямых ссылок и запоздавших ответов при смене
клуба.
Публичная активация, конфигурация Stage и подключение реальных ботов остаются
отдельными операциями после согласования.

## Приёмка Stage после PR #585, 30.11.2026

По подтверждению владельца на Stage работают переключатель владельца, «Новая бронь»
и «Посадить гостей». Гостевой клуб недоступен. Ручная проверка автоматической
неявки и полная приёмка остальных разделов ещё открыты. База локального кандидата
— `f9dd9598872814799b4b737a4ec44211f03d4da1`.
[Процедура закрытой приёмки](guest-cabinet.md#закрытая-гостевая-приёмка-stage).

В локальном worktree добавлены ограничение гостевого входа по Telegram ID,
необязательные сведения в рабочей брони и канал бронирования с проверяемым
назначением промоутера. Миграция V094 проверена на H2 и PostgreSQL. После
обновления шести ожиданий версии схемы 59 тестов затронутых наборов прошли
повторно. Проверены сборка и упаковка Mini App, мобильные сценарии Chromium
и WebKit и критичный diff в независимом ревью. Следующий шаг после отдельного
согласования выпуска — закрытая приёмка на Stage с одним синтетическим клубом.

## Ручная приёмка Stage гостевого релиза, 2026-11-29

**Приёмка не пройдена.** На Stage развёрнут `b7c9e95ed470b1315bfc03b497f52a4965f9cf37`,
Flyway V093, контейнеры здоровы. [Deploy #46216360829](https://github.com/koteev-m/clubs_bot/actions/runs/46216360829).
В Telegram выявлены проблемы переключения владельца, потери рабочего контекста
менеджера, неосвобождённой просроченной брони и компоновки карточки. Проверка Stage
в режиме чтения подтвердила отсутствие `GUEST_CABINET_CLUB_ID`.

Локальный кандидат на базе `b7c9e95` сохраняет рабочий маршрут при обновлении
Telegram-сессии, выводит постоянный переключатель владельца, упрощает карточку
и фиксирует допустимые неявки как `NO_SHOW`. Регрессия до исправления
воспроизведена на собранной Mini App. Полный JVM-набор — 1800 успешно и один
пропущен. Регрессия автоматического истечения прошла на H2 и PostgreSQL.
Detekt, ktlint, TypeScript, ESLint, 531 Vitest, 12 Playwright в Chromium/WebKit,
упаковка Mini App и независимое ревью прошли.

Приёмка исправлений в реальном Telegram остаётся открытой. Публикация
кандидата и активирование тестового клуба требуют отдельного согласования.
[Лист приёмки](guest-cabinet.md#ручная-приёмка-stage).

## Полный гостевой кабинет и клубная программа, 2026-11-29

Ветка `codex/guest-cabinet` продолжена от `d56802fb`. Приняты
[музыка, приглашения, история и лояльность](../product/PRODUCT_SPEC.md#guest-program-20261129).
Управление доступно через «Гостевую программу» клуба, делегирование —
через «Команду клуба». Для гостя добавлены четыре пункта нижней
навигации, приглашения на главной, посещения и достижения в профиле.

- Полный JVM-набор прошёл. Успешны 1798 тестов, один пропущен.
  Detekt, ktlint, coverage, политика логов, строгая проверка зависимостей
  и installDist прошли. В пакете сверены React, fallback и V089–V093.
- Собранная Mini App прошла 18 сценариев Playwright в Chromium и WebKit.
  Гостевые экраны просмотрены на 320 и 414 px в тёмной и светлой темах,
  рабочая программа клуба — на 390 px. TypeScript, ESLint и 529 Vitest
  прошли. Независимое повторное ревью закрыло замечания о повторе
  приглашений, согласованности исправлений, блокировках и пагинации.
- Закрытая проверка требует тестового клуба, аккаунтов по ролям,
  разрешённых тестовых медиа и отдельного разрешения на окружение.
  Публикация и переключение гостевого входа остаются за пределами локальной
  работы. [Лист приёмки](guest-cabinet.md#дополнительная-закрытая-приёмка).

## Полный путь гостя, 2026-11-29

В существующей рабочей копии `codex/guest-cabinet` добавлены описание
из профиля опубликованного клуба, календарь доступных ночей и отдельное
подтверждение с переходом в «Мои брони». Выбор зала разделяет схему и
полный список столов. При недоступном плане список остаётся рабочим.

- На собранной Mini App в Chromium и WebKit пройден сценарий из трёх ночей
  и двух залов с синтетическими ответами API. Выбор по маркеру и по списку
  использует существующий HOLD. TypeScript, профильный ESLint, 9 Vitest,
  10 Playwright и проверка dist прошли. Гостевой API прошёл 7 Ktor-сценариев
  на H2 и 7 на PostgreSQL 16, включая выдачу описания и изоляцию клуба.
  Затронутые проверки Detekt и ktlint прошли.
- Реальный Telegram и guest cutover остаются в отдельной приёмке.
  Предложения по музыке, приглашениям, «Моим ночам» и лояльности записаны
  в [листе приёмки](guest-cabinet.md#музыка-приглашения-и-посещения).

## Визуальная доводка гостевого кабинета, 2026-11-29

В рабочей копии `codex/guest-cabinet` доработаны главная, оформление, карточка
брони, обращение и профиль. Карточка показывает короткий срок, отдельные
денежные суммы и два основных действия. Связь с клубом передаёт контекст
выбранного стола и ночи в тексте нового обращения. Серверные правила,
API и разрешения не менялись.

- Собранные экраны просмотрены при 320 px в тёмной теме и 414 px в светлой.
  Проверены обычный и продлённый сроки, ограничение временем закрытия,
  переход через полночь, оплата и минимум, возврат к вводу и контакт из брони.
- TypeScript, ESLint, 526 Vitest, восемь Playwright в Chromium и WebKit и
  проверка dist прошли. Серверные результаты предыдущего прогона применимы.
  Приёмка на устройствах в Telegram остаётся открытой. [Лист приёмки](guest-cabinet.md).

## Продолжение гостевого кабинета, 2026-11-28/29

Владелец принял предыдущий кандидат как промежуточный и уточнил
[контракт входа, ожидания и поддержки](../product/PRODUCT_SPEC.md#guest-entry-support-20261128).
Работа продолжена в той же `codex/guest-cabinet` от `d56802fb`.

- Для брони принят вход по имени или номеру стола. Рабочий кабинет отмечает
  приход отдельно от посадки, планового числа гостей и финансов. Карточка
  гостя показывает срок по канонической ночи, продление, состояние входа,
  маршрут к клубу, связь и доступную отмену.
- V090 хранит три отдельных scoped права DEC‑025 для активных назначений
  управляющего и менеджера. Права выдаются и отзываются из списка назначений.
  Гостевые обращения и ответы используют существующий lifecycle и механизм
  Telegram-доставки. Legacy scope сохранён.
- Повторные профильные проверки прошли. Ktor — 14/14 на H2 и PostgreSQL 16,
  Vitest — 526, Playwright — 4/4 на 320 px. Независимое ревью подтвердило
  исправления в ручной отметке прихода и авторизации поддержки.
- Финальный JVM-прогон дал 1791 успешный тест, один пропущенный. Прошли
  Detekt, ktlint, coverage, политика логов, строгий граф зависимостей,
  Gitleaks и installDist. React, fallback и V089/V090 сверены в JAR.
- Реальный Telegram, публичный вход и выпуск требуют отдельного разрешения.
  Остались продуктовые вопросы по музыке, истории посещений и лояльности.
  [Лист приёмки](guest-cabinet.md).

## Промежуточный гостевой кабинет Mini App, 2026-11-28

Ветка `codex/guest-cabinet` в `/private/tmp/clubs-guest-cabinet-20261128`
основана на удалённом `main` `d56802fb80e868d5a4bd157cf18a68634dbf8b83`.
PR #583 объединён. По подтверждению владельца CI, Docker Publish и Stage
deployment `46176095729` завершены успешно. Ручная приёмка предыдущих
кабинетов остаётся открытой для посадки, денег, доплат, освобождения и отчётов.

- Локальный гостевой контур использует явный вход, отдельную публикацию
  одного клуба, V070/V072/V073 и DB HOLD. V089 добавляет устойчивые квитанции
  и снимок срока ожидания. `NONE`, собственная история, отмена, поддержка
  и профиль работают через scoped API. Штатный fallback доступен.
- Ktor — 12/12 на H2 и PostgreSQL 16. Проверены конкурентные удержания,
  истечение, возврат, повтор confirm, восстановление, время после полуночи,
  нулевой и ненулевой минимум, отсутствие оплаты, видимость рабочей роли,
  гостевая собственность и lifecycle обращения с явным staff grant.
  Frontend — 525 Vitest, TypeScript, ESLint, production build и 4/4
  Playwright на 320 px в Chromium и WebKit.
- Полный JVM gate — 1790 passed, 1 skipped, 0 failures. Прошли Detekt,
  ktlint, coverage, политика логов и installDist. Все семь файлов React,
  исходный индекс fallback и V089 в JAR совпадают с проверенными файлами.
  Ревью бронирования и доступа проверило исправления повторно.
- Реальный Telegram, guest cutover и публикация клуба требуют отдельной
  приёмки и разрешения. Есть открытые решения по совместимому входу/Night
  Pass и назначению прав поддержки в актуальных рабочих кабинетах.
  [Гостевой runbook и лист приёмки](guest-cabinet.md).

## Рабочая схема, брони и маршруты кабинетов, 2026-11-28

Локальный кандидат `codex/club-cabinet-completion` в
`/private/tmp/clubs-cabinet-completion` от проверенного main
`7ebc5b9bd48cfcbe788b610266b5fc18c4c19ceb` (PR #582).
По сообщению владельца Stage выпущен успешно и создание будущих броней работает.
Приёмка выявила отсутствие изображения плана, согласованного депозита и
повторный запрос даты. Кабинет остаётся на приёмке. Физическая проверка посадки,
оплаты, доплат и освобождения столов отложена до рабочей ночи.

- Уточнения зафиксированы в [PRODUCT_SPEC §29.22](../product/PRODUCT_SPEC.md#club-cabinets-completion-20261128).
- Кандидат добавляет V088 с отдельной суммой согласованного депозита, чтение
  точной версии плана по рабочим полномочиям и время прихода в выбранной ночи.
  Владелец платформы и управляющий клуба получают сгруппированные маршруты
  к существующим операциям. Защита V073 и денежный журнал сохраняются.
- Проверки локального кандидата прошли. В профиле PostgreSQL 16 — 20 тестов
  схемы зала, депозита и подготовки клуба, включая V088 и защиту V073.
  Прошли JVM-тесты H2, coverage, политика логирования, ktlint, Detekt,
  проверка зависимостей и обязательный runtime-набор из 9 тестов платежей
  и логирования. Независимое ревью подтвердило исправление актуальности
  суммы в форме посадки: обновление соглашения сохраняет ввод фактической оплаты.
- Mini App прошла 524 теста, TypeScript, ESLint и проверку воспроизводимой
  сборки. В Chromium и WebKit на 320 и 390 px проверены загрузка и сбой плана,
  положение меток при увеличении, будущая бронь с 50 000 ₽ и временем после
  полуночи, возврат к черновику, ночные операции и маршруты кабинетов.
  На платформе показан серверный статус гостевой публикации. Проверка внутренней
  готовности доступна в рабочем кабинете клуба.
- Владелец принял локальный кандидат и запросил настройку столов перед
  публикацией. В одиночной и массовой форме указываются вместимость и минимум
  в рублях. Уменьшение вместимости проверяет действующие брони и удержания
  под общей блокировкой допуска. Контрольный стол на шесть мест с минимумом
  30 000 ₽ доступен для брони на 50 000 ₽ без денежной операции.
  Финальная сборка и сквозные сценарии прошли в Chromium 390 px и WebKit
  320 px. Ktor-тесты H2 и PostgreSQL 16 подтвердили сохранение условий
  брони, блокировку при живом удержании и изменение после его истечения.
  Повтор JVM gates и независимое ревью прошли.
- Публикация разрешена после проверок. Stage и Production в рамках этапа
  сохраняют действующий выпуск. Будущий выпуск требует отдельного разрешения,
  подтверждённой репетиции V087 → V088 на изолированной копии,
  полного штатного backup и Environment approval.

## Два быстрых действия и сетка столов менеджера, 2026-11-28

Локальный кандидат `codex/club-floor-fast-actions` в `/private/tmp/clubs-floor-fast-actions`
от `294ad91525974d6f6a1512ca6713db73555dc3da`. По ручной проверке после #581
блокировка «Микса» снята, компоновка кабинета требует исправления.

- Обычный вход из меню Telegram `mode=cabinet` передаёт проверенный список клубов
  напрямую. Для одного клуба список не мелькает; для нескольких остаются выбор
  и переключение с проверкой прав.
- «Новая бронь» и «Посадить гостей» закреплены на «Смене». Кнопка брони также
  доступна в «Бронях» и учитывает выбранную будущую ночь. Нажатие на плитку сразу
  открывает нужную форму. Возврат сохраняет выбранную ночь и черновик.
- «Столы» открываются сеткой по залам с цветом и текстом состояния, фильтрами,
  выбором зала и переключением на схему. Карточка открывается для одного стола.
- Синтетический клуб содержит 30 столов в трёх залах. Прошли 521 тест Mini App,
  восьмисценарный браузерный набор на каждой из ширин 320 и 390 px и повторная
  профильная проверка финальной сборки в Chromium и WebKit. Независимое ревью
  завершено. Сборка воспроизводится побайтово. Перед публикацией прошли
  frozen lockfile, Commitlint и полный JVM gate.
- Владелец принял локальный результат и разрешил публикацию Draft PR. Код API,
  роли, финансовые контракты и миграции V073/V087 не менялись. Следующий шаг —
  проверка CI опубликованного кандидата.

## Подключение ранее созданных клиентских клубов, 2026-11-28

Кандидат `codex/preexisting-client-club-operations` в `/private/tmp/clubs-mix-operations`
от `532153f4c0ac43518977c12c01cc4e93794c9fe4`. Stage read-only подтвердил V087 и
HTTP 200 на `/health` и `/ready`. У «Микса» в «Бедолагах» подтверждены клиентское
происхождение и принадлежность. Ночь бизнес-даты 27 ноября открывается 28 ноября с
00:00 до 12:00 по Москве. У клуба отсутствовали записи подключения V087, события,
связи бронирования двух столов и пары V073. Брони, удержания, посадки и смены
в проверенном состоянии отсутствовали.

- При обнаружении проверенного старого клиентского клуба фоновая подготовка
  использует существующие блокировки и V073. История операций, активный legacy-клуб,
  неоднозначные связи или несовместимое расписание требуют отдельной проверки.
  Существующие идентификаторы зала, столов и ночей сохраняются.
- Рабочая панель различает подготовку и проблемы расписания, планировки и истории.
  Действия с настройками видны по действующим полномочиям. Недоступные показатели
  не отображаются нулевыми.
- Прошли 24 профильных теста H2/PostgreSQL, включая обновление V086 → V087,
  конкурирующую подготовку, первую бронь и посадку, изоляцию и проверки V073.
  Прошли 521 тест Mini App, TypeScript, ESLint, ktlint, Detekt и независимое ревью.
  Повторная сборка Mini App совпала побайтово. Миграции не менялись.
  Перед публикацией прошёл полный JVM gate с покрытием, политикой логов и
  строгой проверкой зависимостей. Зарегистрированный worktree и Commitlint подтверждены.
- Владелец принял локальное исправление и разрешил публикацию Draft PR.
  Следующий шаг — проверка CI опубликованного кандидата.

## Рабочая панель менеджера и управляющего клуба, 2026-11-28

Локальный кандидат `codex/club-manager-workspace` в `/private/tmp/clubs-night-workspace`
от `ccaa612b59c55179ff192a202ebe4c09beb5278d`. Решение владельца зафиксировано
в [PRODUCT_SPEC §29.21](../product/PRODUCT_SPEC.md#club-manager-workspace-20261128).

- Общая мобильная панель открывается напрямую для одного рабочего клуба.
  Нижняя навигация ведёт к смене, броням, столам и финансам по полномочиям.
  Настройки, команда, аналитика и остальные кабинеты доступны из меню.
- Перенос стола и времени выполняется одной операцией с проверкой исходной
  версии брони. После отмены или переноса на другой стол панель предлагает
  новую посадку при подтверждённой доступности исходного стола.
- Поступления по столам и финансовые итоги используют отдельные полномочия.
  История депозитов и доплат доступна после освобождения стола и завершения
  ночи. Сверка и закрытие смены остаются отдельным этапом.
- V087 остаётся последней миграцией. Stage использует выпуск PR #579 по
  [подтверждённому deployment](https://github.com/koteev-m/clubs_bot/actions/runs/46059880928).
  Проверки кандидата прошли на PostgreSQL 17.11, в полном JVM gate и в
  собранной Mini App. Обязательная проверка payment-hardening runtime прошла
  на PostgreSQL в Docker. Независимое ревью функциональных изменений завершено.
- Визуальная доводка уплотняет карточку брони и посадку, фиксирует подтверждение
  выше нижней навигации и выделяет поступления в рублях. Mini App проверена
  на ширине 320 и 390 px в Chromium и WebKit. Сборка воспроизводится побайтово.
- Следующий шаг — проверка CI Draft PR в `main`.

## Кабинеты управляющего клуба и менеджера, 2026-11-27

Кандидат `codex/club-management-cabinets` в `/private/tmp/clubs-management-cabinets`
от `3afcc41`. Приоритет, полномочия, посадка и денежная запись утверждены владельцем
в [PRODUCT_SPEC §29.19](../product/PRODUCT_SPEC.md#club-operations-20261127) и
[записи решения](../product/OPEN_DECISIONS.md#club-operations-20261127-decision).

- V084 добавляет версионированные клубные пакеты, точные назначения сотрудников,
  отмену ожидающих ссылок предшественника и отзыв делегирования по исходному
  назначению. Исторические принятые пакеты и ожидающие ссылки сохраняют свой
  контракт. Календарная правка, формирование ночи и привязка события проверяются
  раздельно. Прочие кабинеты остаются за границей этапа.
- Оба кабинета открывают рабочую ночь, залы и занятость, список и карточку брони,
  разрешённые операции с бронью, посадку, освобождение и доплату. Рабочий экран
  сохраняет контекст и исходный денежный запрос при неизвестном результате.
  Управляющий отдельно настраивает категории и читает операционные показатели.
  Закрытые финансовые итоги доступны по отдельному версионированному допуску
  владельца к точному назначению.
- V085 записывает сессию, платёж или доплату, снимки распределения, аудит и
  квитанцию одной транзакцией. V086 добавляет комбинированную оплату с отдельными
  суммами наличными и картой. Распределение по категориям ведётся независимо.
- V087 автоматически готовит точные пары «ночь — стол» новых клиентских клубов
  через обычный календарь и планировку. Будущие подготовленные ночи доступны
  сотрудникам для бронирования по правилам клуба. Служебные связи защищены V073.
  Прежние клубы сохраняют отдельную границу перехода. Гостевой контур продолжает
  работать по своему контракту.
- Смена открывается для начавшейся подготовленной ночи и восстанавливается при
  перезапуске. Первая запись денег может открыть пропущенную смену атомарно.
  Будущая бронь и чтение отчётов не создают смену. Закрытая смена остаётся
  замороженной. Сверка и закрытие смены нового клуба относятся к этапу кабинета
  финансового менеджера.
- Уточнения владельца зафиксированы в
  [PRODUCT_SPEC §29.20](../product/PRODUCT_SPEC.md#automatic-club-operations-20261127).
  Историческое поле промоутера само по себе не доказывает происхождение брони.

Прошёл локальный эквивалент JVM gate из Tests workflow. Сборка, полный
набор JVM-тестов, JaCoCo, проверка политики логов, Detekt, ktlint и строгая
проверка графа зависимостей завершились успешно. JVM-результат — 1779 успешных
тестов и один пропущенный. JaCoCo прошёл пороги покрытия и предупредил о
несовпадении данных для существующих классов запросов возврата и отмены.

Локальные проверки V086–V087 включают 29 Ktor-сценариев на PostgreSQL 17.11.
Затронутые 11 сценариев повторно прошли после финальных исправлений. Они
покрывают настройку нового клуба, будущую бронь, комбинированную посадку и
доплату, освобождение и повторную посадку, идемпотентность, rollback, заморозку
закрытой смены, восстановление и изоляцию клубов. Прошли 517 тестов Vitest,
TypeScript, ESLint и проверка воспроизводимости Mini App. В Chromium и WebKit
прошли 8 сценариев, включая смену контекста, возврат в черновик и восстановление
операции после потери ответа при ширине 320 px. Замечания независимого ревью
по гостевой изоляции, нескольким залам и обработке сбоя смены исправлены.

Часовой пояс нового клуба можно изменить до формирования ночей. Последующие
изменения требуют отдельной процедуры для сохранения канонической истории.

**Следующий шаг** — отдельное разрешение на публикацию кандидата для ручной
приёмки на Stage.

## CLB-INVITATION-AND-NAVIGATION-UX, 2026-11-26

Кандидат Draft PR в ветке `codex/clb-invitation-and-navigation-ux` от
`8587abf7c510b98c4906f44d145933f177c7526e`. V082 вводит прямое принятие новых
служебных приглашений. V083 расширяет конфигурационные права управляющих сети
по точным клубным назначениям. Кнопки возврата ведут к родительскому экрану
в клиентском и платформенном кабинетах. [Изменения и проверки](CLB-INVITATION-AND-NAVIGATION-UX.md).

Stage V081 и проверку прежней модели на физическом устройстве подтвердил
владелец продукта. В отдельном worktree прошли полный локальный JVM gate,
204 проверки PostgreSQL, 496 тестов Vitest, мобильные сценарии Chromium и WebKit,
TypeScript, ESLint и проверка воспроизводимости `dist`. На итоговом ревью
исправлены срок подтверждения старого приглашения и возврат с черновиков
и завершённых форм. Переход с заполненной V081 на V083 проверен на H2
и PostgreSQL.

Владелец продукта сообщил, что 27.11.2026 ручная приёмка на Stage пройдена
без замечаний, блокирующих дальнейшую разработку. Stage V083 работал на
`5befde028b0e8c20da65c84b8a80bfdef0cedb5a`.
[Развёртывание](https://github.com/koteev-m/clubs_bot/actions/runs/45884658409).

## CLB-CI-OPTIMIZATION-ROUND-2, 2026-11-26

Draft PR candidate on `codex/clb-ci-optimization-round-2` from main
`5364851c61cae78977faae62fc544b114d2f3033` after PR #575. Native AMD64 and
ARM64 builds feed an immutable OCI index. Release tags wait for signature
and SLSA verification, the SBOM and both Trivy scans. The
[verification report](CLB-CI-OPTIMIZATION-ROUND-2.md) records the 36:36
hosted baseline, the local OCI handoff and the PostgreSQL comparison.
Independent review corrected build-attempt propagation and serialized shared tag updates.
Measure the first hosted Docker Publish after merge against the 36:36 baseline.

## CLB-CI-OPTIMIZATION, 2026-11-26

Local CI optimization on `codex/clb-ci-optimization`, based on merged main
`d94f31d48beff31105e0845fdd5a29e446bdb389`. The PostgreSQL matrix, scope
selection and cache changes are the candidate for a Draft PR to main.
The [verification report](CLB-CI-OPTIMIZATION.md) records the hosted baseline,
local test inventories and timings. This CI change selects the full route.
Compare its completed GitHub Actions jobs and critical path with run 45694799240.

## PR #569 — multipart CI repair, 2026-11-14

- Continuation of the existing Draft PR on `codex/stage-readonly-snapshot`, input
  `db348d1da9a9d32c1e8a13688f261ffefffbaf03`. Isolated detached worktree:
  `/private/tmp/clb569-multipart-investigation-20261114`; original checkout and
  prior PR worktree have pre-existing dirty files, preserved separately.
  Identity guard PASS; active foreign instructions = 0.
- Hosted comparison: [Build & Static failure](https://github.com/koteev-m/clubs_bot/actions/runs/43502299574)
  and [Build success](https://github.com/koteev-m/clubs_bot/actions/runs/43502299899)
  checked out the same merge `ca39e99464314c502f4f17535561a32b6838369b` with
  Java 21 / Ktor 3.3.1. Commands differ: combined `staticCheck build` versus
  separate static/unit/build steps. Cache warnings do not establish causation.
- Confirmed application defect: Ktor 3.3.1 `readAvailable` may return EOF on a
  failed channel without throwing `closedCause`. The upload helper then treats
  the failed part as an empty file. The parser closes its body before rethrowing;
  a late producer failure can interrupt an already-started 400 response.
  A bounded controlled test-host schedule reproduces the exact 111-byte
  Content-Length / zero-byte body failure on the input code. This proves the
  mechanism; exact scheduling in the hosted failure remains an inference.
- Minimal fix checks `closedCause` after the copy loop, before accepting the
  saved file. Existing exception handling emits the JSON 413. Upload/request
  limits, cancellation/part disposal, security headers and temp-file ownership
  remain covered. Existing route assertions now also check body byte length.
- RED: targeted22 tests, three new regression failures, including exact111/0;
  existing AdminMusic tests pass. GREEN: targeted24 tests (AdminMusic10,
  lifecycle11, controlled race1, JsonErrorPages2), zero failures/errors/skips.
  Independent read-only review: PASS, no actionable P0/P1/P2.
- Final `./gradlew staticCheck build --no-build-cache --no-configuration-cache
  --console=plain` PASS (2m26s, 121 tasks:22 executed/99 up-to-date). Unit XML:
  1742 tests, zero failures/errors; one existing GuestFlowStartTest skip.
  App-bot1142/1142 PASS; detektGate, ktlint, Logs Policy and coverage gate PASS.
  The preceding gate failed only a new test's line wrapping; that formatting
  was corrected and affected tasks rerun. No retry masks an assertion failure.
  JaCoCo emitted class-data mismatch warnings for existing RefundRequest/
  CancelRequest types; coverage verification still passed, with no gate change.
- Evidence/logs/XML: `/private/tmp/clb569-multipart-evidence-20261114/`.
  Independent final read-only review and diff/whitespace checks PASS.
  PostgreSQL IT not rerun: this delta changes no DB/transaction code.
  Local macOS/arm64 Java21.0.2 differs from hosted Ubuntu/x64 Temurin21.0.13;
  new hosted CI and exact hosted failure scheduling remain unverified.
- Successful local tests/review satisfy the user's condition for commit and
  ordinary non-force push to the existing PR branch. This checkpoint records
  local evidence before publication; actual commit/push and one bounded hosted
  run identity read belong to the handoff. No new PR, merge, deploy, dispatch
  or Ruleset change. Next: assess the new hosted CI result after publication.

## CLB569_CI_REPAIR_ROUND_3 — local CI preparation, 2026-11-13

- Local candidate on `codex/stage-readonly-snapshot`, HEAD
  `ac3ecbe72b14b4b6e56d8528eb0a05af35511890`, main
  `aed1e5831ca807f1c8ab2d58dbc952efc899207b`; no commit or publication.
  The three workflow inventory expectations remain 33/32/34.
- [Tests workflow](../../.github/workflows/tests.yml): Logs Policy retains the
  complete `checkLogsPolicy → test` graph, H2/MDC prerequisites, source selection,
  strict dependency/setup guards and existing retries in its own 45-minute job.
  Unit/integration commands and coverage are preserved. `tests-required` uses
  `always()` and accepts only success from unit, integration and Logs Policy;
  failure, cancellation, skip, timeout and missing/unknown results fail closed.
- Merge enforcement is BLOCKED on GitHub configuration: the effective main rules
  currently require only `lint` and `release-state`. An administrator must add
  `tests-required` (GitHub Actions) to required status checks, retaining both
  existing checks and strict up-to-date policy. No GitHub settings changed.
- Real local `:app-bot:checkLogsPolicy` with strict dependency verification:
  1139 tests, 0 failures/errors/skips, then SEC-02 source scan PASS (1m56s with
  existing compilation outputs). Cold hosted execution/timeouts are unverified;
  the independent 45-minute limit includes setup and both existing attempts.
- Music failure remains UNKNOWN: the saved Ktor3.3.1 response SaveBody mismatch
  is not a demonstrated production upload defect. Isolated PR/main and repeated
  tests, and the full app-bot prerequisite suite, passed. No Music logic,
  assertions, API, DB, deployment, stage runtime or snapshot security changes.
- Focused checks PASS: host diagnostic68/68, CI harness17/17, B-launch51/51
  (a further stale workflow count32 was reproduced and corrected to33);
  native Linux Runner10/10, job controls6/6, production YAML/capability corpus
  and Tests contract negatives. Self-review and separate read-only agent review
  found no actionable P0/P1/P2. New hosted CI has not been run.
- Next: review this local CI delta and arrange the required-check configuration;
  no publication, dispatch or runtime permission is granted by this checkpoint.

## CLB_STAGE_SNAPSHOT_FINAL_FIX — local, 2026-11-13

- PARTIAL_BLOCKED: [final two-finding correction](stage-protected-readonly-snapshot.md#final-two-finding-correction--2026-11-13).
  Namespace-mutating role contexts now refuse before COPY; relation and namespace
  OIDs are rechecked under the existing transaction lock. Interrupted cleanup
  retains failure state and can finish boundedly without signalling after reap.
- PROJECT_IDENTITY_OK; active foreign instructions=0; registered detached worktree
  `/private/tmp/clb-stage-readonly-snapshot-20261112`, HEAD/base
  `aed1e5831ca807f1c8ab2d58dbc952efc899207b`; initial 11 paths exactly matched manifest
  `2df107d3b5a91c8a7604c4baefcf2878d1421ee11c9440b6808e5954483f08c9`.
- Snapshot host 43 PASS/5 Linux-only SKIP; pin 8 PASS/5 SKIP; inventory 13 PASS/3 SKIP;
  workflow YAML/capabilities (33 workflows), Python compile, shell syntax, links
  and diff checks pass. Two new cleanup cases reproduced RED on the input helper.
  Six new PG cases bring the disposable suite to 23; four new process cases bring
  snapshot tests to 48. Evidence: `/private/tmp/clb-snapshot-final-fix-vltrti7_/`.
- Docker socket access denied: PG setup ran 0 cases, Linux container did not start,
  secret scan blocked at preflight. PG16.11/16.14, Linux cross-thread cancellation
  and final-source/history secret scan remain UNVERIFIED. Trusted administrative
  schema/role/grant changes during reads are outside the supported DB contract.
- Only local source/tests/docs modified. No commit/push/PR/merge, dispatch, live
  SSH/DB, deploy/migration, Environment/secrets or authorization changes. Existing
  deploy, RBAC, Mini App, SSH protections and five other candidate files preserved.
  STAGE_RELEASE_ADMISSION remains BLOCKED; live/runtime gates remain UNKNOWN.
- Next: run blocked PG16.11/16.14, Linux and pinned secret-scan gates on this exact
  manifest in an authorized Docker environment; no publication or runtime action.

## CLB_STAGE_READONLY_SNAPSHOT_P1_P2_FIX — local, 2026-11-13

- [Six corrected review findings](stage-protected-readonly-snapshot.md): catalog/
  locked exact-OID heap Flyway read; no SSH identity-file/certificate fallback;
  owned group TERM/KILL before leader reap; disjoint snapshot Actions group;
  canonical NOT_FOUND vs UNKNOWN; complete strict schema with fixed UNKNOWN gates.
- PROJECT_IDENTITY_OK, foreign instructions=0; registered detached worktree
  `/private/tmp/clb-stage-readonly-snapshot-20261112`, HEAD/base/merge-base/fresh main
  `aed1e5831ca807f1c8ab2d58dbc952efc899207b`. Initial nine-path hashes exactly
  matched review baseline `c42c57ea3a30ebf445a21f96c1a744b9b13a1d487abf873a3740dc108ba420e6`.
- READY_FOR_FOCUSED_REVIEW. Snapshot44 unique cases, 17 disposable PostgreSQL cases on
  PG16.11/16.14, affected pin/inventory and static/security gates are retained
  with final input hashes in `/private/tmp/clb-snapshot-p1-p2-fix-w348ht5h/`.
  Original review RED evidence remains unchanged. No full JVM/IT or live run.
- STAGE_RELEASE_ADMISSION remains BLOCKED; backup/recovery, FSM/ledger integrity,
  Hookah identity/isolation and future migration/release gates remain UNKNOWN.
  No dispatch, SSH/server access, stage/prod/Hookah DB mutation, deploy/migration/
  backup/restore, trust/Environment/credential change, Git staging/publication
  or RBAC worktree change. Existing deploy concurrency and migrations preserved.
- Next: independent focused review; no Draft PR preparation or operational continuation.


## ROLE_TARGET_CONTROL_OPERATOR_P1_FIX — local, 2026-11-12

- [Focused P1 correction/evidence](role-target-db-control-head-foundation.md#role_target_control_operator_p1_fix--local-correction-2026-11-12):
  standalone lease/publisher now pin transaction-local catalog-first operator
  resolution; canonical read/UPDATE RETURNING IDs and complete poststate are checked.
  Original non-superuser false-lease and wrong-target attacks reproduced RED before
  editing and GREEN after correction; permanent regressions added.
- PROJECT_IDENTITY_OK; all201 baseline hashes matched, registered detached worktree;
  HEAD/base/merge-base/fresh main `5550b944990d8c1c93c0a5012d31db209f93ea6d`.
  Backups/final logs/input hashes/full manifest: `/private/tmp/clb-control-operator-p1-kc1gzqfw/`.
- **READY_FOR_FOCUSED_REVIEW**: Kotlin/H2/PG218 unique cases pass, original2 probes
  pass on final production bytes, both permanent attack cases prove RED→GREEN.
  Compile/Detekt/ktlint, Flyway and reference140 pass; final secret/diff/preservation
  evidence is tied to the delivered bytes. No wide all-module JVM/IT rerun.
- No migration or authorization/route/DI changes; V077/V078/V079 and unrelated
  candidate bytes preserved. ACTIVE/TARGET and production providers remain off.
- Next: independent focused review; no publication or next functional stage.


## ROLE_TARGET_DB_CONTROL_HEAD_FOUNDATION — local, 2026-11-12

- [Implementation/23-group participation/evidence](role-target-db-control-head-foundation.md):
  owner-approved §10 implemented locally with additive V079, same-Connection native
  transaction-fenced head lease, synthetic publisher/finite trusted intent and
  publication-bound receipt domain. Bare evidence mutations reject adopted roots.
- PROJECT_IDENTITY_OK; registered detached worktree; HEAD/base/merge-base/fresh main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; all179 baseline hashes matched.
  Backups/check logs/full+delta manifests: `/private/tmp/clb-db-control-head-pfnzjejy/`.
- **READY_FOR_REVIEW**: full JVM1,739 (one unchanged GuestFlowStart skip), PG348
  unique cases, reference140, compile/Detekt/affected ktlint and Flyway checks pass.
  Final sequential XML/input/secret/scope/link/diff evidence accompanies manifests.
  V077/V078 and existing product permissions unchanged;
  no real config/token/bot/user adoption, publication or stage/prod access.
- Production blocked: real protected config/publisher/intent provider, complete
  external updater/replica/failover participation and recovery gates remain absent.
  ACTIVE, BRANDED maintenance, credentials, TARGET and runtime DI/routes/jobs remain off.
- Next: independent focused review of transaction lifetime, V079 schema/guard and
  receipt-domain/adoption/concurrency evidence; no further activation.

## ROLE_TARGET_PRODUCTION_LEASE_INTENT_CONTRACT — PROPOSED, 2026-11-11

- [Single contract §10](../product/ROLE_TARGET_TRUSTED_BINDING_CONTRACT_PROPOSED.md#production-lease-intent):
  **READY_FOR_APPROVAL**; minimum DB maintenance control head, transaction-held
  SHARE/UPDATE fence, same-Connection lease port, protected finite server intent,
  fence-first publisher and explicit all-writer/replica gate. No provider implemented.
- PROJECT_IDENTITY_OK; registered detached worktree; HEAD/base/merge-base/fresh main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; all175 baseline hashes matched.
  Evidence/backups/full+delta manifests: `/private/tmp/clb-lease-intent-contract-o47mab22/`.
- New scope: documentation + synthetic reference/disposable probes only. Inventory23
  groups/88 source pins; reference9 tests/24 literal cases; PostgreSQL18 separate-process
  probes (real V078, synthetic control/command model). Combined reference140 tests.
  Final outcomes/source preservation/link/scope/diff checks accompany manifests.
  No broad JVM/IT rerun: all production Kotlin/SQL/legacy tests byte-preserved.
- Blockers: current app lease port lacks Connection binding; no production control
  head/publisher/finite intent provider or cross-replica operational participation
  proof. W13/W17–W19 cannot be declared production-safe. BRANDED, ACTIVE, real
  credentials, TARGET, routes/DI/jobs and publication remain prohibited.
- Next: owner approval of five technical choices, then one default-deny local
  control-head/provider slice with synthetic publisher and separate-process tests.

## ROLE_TARGET_COMMIT_TIME_MAINTENANCE — local, 2026-11-11

- [Adapter/evidence](role-target-commit-time-maintenance.md): same writer transaction,
  signed identity/current exact authority/context under shared lease, actor/root CAS,
  same-connection canonical checks, audit/receipt, bounded retry and stale replay.
- PROJECT_IDENTITY_OK; registered detached worktree, HEAD/merge-base/fresh main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; all162 baseline hashes matched.
  Evidence/backups/manifests: `/private/tmp/clb-commit-maintenance-mo27st3r/`.
- **READY_FOR_REVIEW**: final adapter44/44, affected281/281, full JVM1,716
  (one unchanged GuestFlowStart skip), reference131 PASS. Compile/Detekt/ktlint/
  H2/PG Flyway PASS. Actor-mapping and absent-schema/TEMP receipt self-review
  corrections have RED→GREEN evidence and final rechecks. Candidate175/delta20;
  prior155/162 byte-identical; final source/secret/scope hashes accompany manifests.
  Only platform Disable/Revoke/selected material retirement;
  missing production shared-lease/intent provider denies. Create/Replace/AttachReference,
  all BRANDED/ACTIVE/token/TARGET operations remain blocked. No SQL migration,
  legacy grant/writer, real data, route/DI/job or publication changes.
- Next: independent focused review of lease/transaction/replay/retry boundary;
  keep production activation and further functional slices disabled.


## ROLE_TARGET_MAINTENANCE_SELECTOR — local, 2026-11-11

- [Implementation/evidence](role-target-maintenance-selector.md): strict signed
  maintenance identity, current channel/context/authority and exact durable pin.
  Metadata selection only; no write proof, credential resolver or TARGET authority.
- PROJECT_IDENTITY_OK; registered detached worktree, HEAD/merge-base/fresh main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; all152 baseline hashes matched.
  Evidence/backups/manifests: `/private/tmp/clb-role-maintenance-selector-bq549iqa/`.
- **READY_FOR_REVIEW**: maintenance32/32, affected237/237, full JVM1,696
  (one old GuestFlowStart skip), reference131 PASS. Compile/Detekt/ktlint/Flyway
  PASS; final secret/scope/source-input evidence accompanies candidate162/delta20
  manifests. Previous142/152 paths unchanged. Business runtime is fail-closed: verified ownership
  provider absent. Trusted current auth/server-intent lifecycle providers also
  have no production wiring. V077/V078/writers/legacy auth unchanged; no ACTIVE,
  real data/connections, routes/jobs/DI or publication.
- Next slice: separately approved commit-time maintenance authorization adapter
  for the existing inactive lifecycle, keeping activation/issuance forbidden.

## ROLE_TARGET_DURABLE_BINDING_SOURCE — local, 2026-11-11

- [Internal read-only adapter/evidence](role-target-durable-binding-source.md): exact
  root/incarnation aggregate and credential/mapping pins; coherent one-statement
  snapshot; inactive/revoked metadata never authorizes TARGET. No selector/resolver.
- PROJECT_IDENTITY_OK, registered detached worktree, HEAD/merge-base/fresh main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; all143 reviewed hashes matched.
  Baseline/backups/tests/manifests: `/private/tmp/clb-role-durable-binding-6wi27xy_/`.
- **READY_FOR_REVIEW**: new reader24/24 (H2=11, PG=13), unchanged regressions109,
  app compatibility52 and offline reference131 PASS; compile/Detekt/ktlint/Flyway
  PASS. Candidate152/delta15; previous137/143 unchanged. Final secret/scope/input
  evidence accompanies full/delta manifests. V077/V078/P1/P2 guards, legacy writers, NightConcierge
  and current authorization remain unchanged; no ACTIVE/DI/routes/jobs/real data.
- Next: separately approved signed read-only maintenance selector; keep activation
  and TARGET permission issuance disabled.

## ROLE_TARGET_BINDING_P1_P2_FIX — local correction, 2026-11-11

- [Focused correction/report](role-target-binding-p1-p2-fix.md): only independent
  P1 schema/search_path masking and P2 child aggregate-fence bypass. New functions
  remain invoker; no added SQL privilege. Root NOWAIT closes reversed child wait;
  guarded child revisions invalidate earlier receipts; service uses final CAS pins.
- PROJECT_IDENTITY_OK, registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`; HEAD/fresh remote main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`. All previous138 hashes matched;
  no unrelated changes/ref update. Evidence/backups/full+delta manifests:
  `/private/tmp/clb-binding-p1-p2-iopfhqmp/`.
- Three independent failing cases RED→GREEN; expanded H2/PG73 PASS, including
  ordinary invoker, hostile schemas, raw child/service races, rollback and actual
  SERIALIZABLE40001 retry. **READY_FOR_FOCUSED_REVIEW**: full JVM/static1,661 /
  one old skip; final targeted104/104 and reference131/131 PASS. Source/history
  secret/scope/preservation/link evidence in the report; candidate143/delta16,
  prior127/138 byte-identical; V077/historical migrations untouched.
- V077/historical migrations, legacy permissions/routes/Mini App, real data and
  runtime activation untouched. No publication; no next functional stage.
- Next: independent focused P1/P2 review of this exact final candidate.

## ROLE_TARGET_INACTIVE_BINDING_FOUNDATION — local, 2026-11-11

- [Implementation and writer/test evidence](role-target-binding-foundation.md).
  Architecture accepted only for inactive local work; activation/issuance remain prohibited.
- PROJECT_IDENTITY_OK; registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`, HEAD/fresh remote main
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; local main ref preserved. All 101
  baseline hashes matched; baseline/copies/logs/full+delta manifests:
  `/private/tmp/clb-role-inactive-binding-pcz8b7vo/`.
- Additive V078; platform-only inactive lifecycle, terminal incarnations/material
  retirement, CAS/generation/shared root locks/audit/receipts; evidence defaults deny.
  Durable mapping high-water survives client/mapping ABA and covers transactional
  DML/cascades without changing existing writer code or product permissions.
- **ROLE_TARGET_BINDING_FOUNDATION: READY_FOR_REVIEW.** Closing JVM/static1,656
  cases / one old skip; full IT2,211 / eleven old skips, zero failures. The final
  isolated H2 identifier-mode correction has 57 H2/PG repository rechecks plus
  the closing full JVM/static gate; migrations and PostgreSQL behavior unchanged.
  Total new H2/PG/Ktor cases61, no skips. Source/history secret gate, links/scope,
  exact preservation and full/delta manifests accompany the report (candidate138,
  delta47; prior91/101 unchanged, all31 prior production/schema paths unchanged).
  No production DI/routes, real connections/tokens/staff, server changes or publication.
- Next: independent review of inactive lifecycle and mapping coverage before the
  read-only durable binding-source adapter; TARGET remains disabled.

## ROLE_TARGET_TRUSTED_BINDING_CONTRACT — PROPOSED, 2026-11-11

- [Один технический контракт](../product/ROLE_TARGET_TRUSTED_BINDING_CONTRACT_PROPOSED.md),
  **ROLE_TARGET_BINDING_CONTRACT: PROPOSED / READY_FOR_APPROVAL**; только design +
  synthetic checks. Не registry implementation, выборы требуют отдельного approval.
- PROJECT_IDENTITY_OK; active Clubs Bot instructions, foreign=0. Registered detached
  worktree `/private/tmp/clubs-role-workspaces-proposed-20261109`, HEAD/fresh remote
  main `5550b944990d8c1c93c0a5012d31db209f93ea6d`; local main ref сохранён отстающим.
  Оба review inventories совпали: 97 paths, manifest
  `0147d4ae562d0382aa439a85df89345008d294340e58dc10468626aebf90cf3f`.
  Baseline/logs/results/full+delta manifests: `/private/tmp/clb-role-target-binding-contract-4ea9qftp/`.
- Proposal: stable connection root + terminal binding UUID; PLATFORM multi-client
  through exact authorized intents, BRANDED immutable one-client finite clubs;
  generation/CAS, immutable secret revision and disable-first rotation. Coarse
  client mapping epoch + complete writer/cascade guard prevent created_at ABA.
- Future actor→client→connection/child locking, root-only global lifecycle,
  commit-time issuer/recipient/policy/fence checks and current-only receipt replay.
  No production Kotlin/schema/secret/registry/API/DI, real data or publication changes.
- Checks PASS: reference131 (previous116 + new15), 60 literal synthetic scenarios;
  rotation/material alias deny, terminal IDs, mapping ABA, both ordered conflicts,
  current-only replay и rollback. Full candidate101 / delta8; previous93/97
  byte-identical, четыре явных docs/source-pin updates, весь production Kotlin/V077
  и прежние helpers/tests сохранены. SQL locks/secret backend/runtime этим не доказаны.
- После отдельного approval следующий slice: локальная inactive platform-only
  binding lifecycle + mapping-epoch foundation с disposable H2/PG locks/CAS/ABA
  tests и synthetic credential references; без реальных tokens/invitations/activation.

## ROLE_TARGET_CANONICAL_AUDIENCE_PROVIDER — local read-only, 2026-11-11

- **ROLE_TARGET_AUDIENCE_PROVIDER: READY_FOR_REVIEW.**
  [Implementation/evidence](role-target-canonical-audience-provider.md). Local only;
  no production binding/provider registration or staff authority.
- PROJECT_IDENTITY_OK; active Clubs Bot instructions, foreign=0. Registered detached
  worktree `/private/tmp/clubs-role-workspaces-proposed-20261109`, HEAD/fresh remote
  main `5550b944990d8c1c93c0a5012d31db209f93ea6d`; HEAD/origin merge-base agrees.
  Local main is stale and was preserved. Both reviewed inventories matched 84 paths;
  manifest `c13a4d5cf1bf2e5e12ca2b137903c75babd308e00a3d0fdc6d5ec57def156eb7`.
  Baseline/logs/XML/full+delta manifests: `/private/tmp/clb-role-target-audience-provider-191yjiqh/`.
- Canonical DB snapshot checks active/unarchived clients and all explicitly allowed
  club mappings, preserving private club preparation. Exact canonical connection,
  current finite server pin/version/status required; unknown/default binding denies.
  Canonical snapshot metadata participates in the verifier's fresh-read comparisons.
- No actual finite config source or branded registry; no membership/ownership proof,
  invitation/proof v2/admission, runtime activation, real data or publication.
- Checks PASS: full JVM/static1,628 cases/0 failures/1 old skip; new H2+provider26,
  real PG11 plus legacy PG16; reference23. Full candidate97 / this slice18;
  prior79/84 byte-identical, five explicit updates. Evidence/limits in the report.
- One next implementation slice after lifecycle/persistence approval: read-only
  canonical current-binding source adapter with identity/version/revoke evidence,
  keeping invitations/DI disabled and explicit mutation-transaction revalidation.

## ROLE_TARGET_IDENTITY_VERIFIER — local read-only, 2026-11-11

- **ROLE_TARGET_IDENTITY_VERIFIER: READY_FOR_REVIEW.**
  [Implementation/evidence](role-target-identity-verifier.md),
  [bounded AS_BUILT](../product/AS_BUILT.md#target-identity-verifier--local-unwired-2026-11-11).
  New verifier is not production staff RBAC or an invitation/admission implementation.
- PROJECT_IDENTITY_OK; active Clubs Bot instructions, foreign=0. Fresh main/HEAD
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`, registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`. Previous74 hashes matched
  manifest `1163091b494f3a17d92e0d161b2f1780857c98d3a7ca02d7b8ed17d1f4440549`.
  Baseline/logs/XML/full+delta manifests: `/private/tmp/clb-role-target-identity-verifier-u3rl7ryx/`.
- Implemented isolated strict credential parser + existing HMAC reuse through an
  opt-in trusted connection method, age<300с/zero future skew, stable finite client/
  club audience and typed identity without Principal/permissions. Default provider
  denies. Reuse of signed initData is authentication, not one-time intent consent.
- Security review hardened duplicate/escaped JSON keys and malformed UTF-8, current
  audience/version/connection checks, credential rotation during validation, final
  freshness/clock checks, cancellation and sanitized failure paths. Ktor probes
  reject legacy identity fallback and leak no raw credential/provider exception.
- Full JVM/static gate PASS: 1,602 cases, zero failures/errors, one old disabled case;
  all 27 new tests pass, including three Ktor probes. Reference 23 and secret scan PASS.
  Full candidate 84 paths / this slice 15; previous 69/74 byte-identical, five explicit
  docs/evidence-pin updates. No DB/transaction/schema
  changes, so no PostgreSQL/IT rerun. Legacy auth and previous V077/platform adapter
  code retain their behavior; original RBAC implementation files are preserved.
- No real bindings/invitations/assignments/grants, real users, stage/prod or publishing.
  Unverified/unwired: actual canonical/branded metadata provider, membership/ownership,
  invitation nonce/proof v2, TARGET cutoffs/compound issuance, UI and runtime rollout.
- One next slice: read-only canonical audience metadata provider with reviewed
  server client/club mapping and version/status semantics; no role grants or activation.


## CLB-role-target-identity-contract — PROPOSED, 2026-11-11

- **ROLE_TARGET_IDENTITY_CONTRACT: READY_FOR_APPROVAL.**
  [Один TARGET contract](../product/ROLE_TARGET_IDENTITY_CONTRACT_PROPOSED.md),
  [synthetic CURRENT/TARGET/DIFFERENCE/RISK](role-target-identity-shadow-report.md).
  Восемь product roles/обязанности ACCEPTED; новые identity/invitation choices,
  exact policies/persistence/compound writer остаются PROPOSED.
- PROJECT_IDENTITY_OK; active Clubs Bot instructions, foreign=0. Fresh main/HEAD
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`, тот же registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`. Перед правками все69 hashes
  review manifest `9b783569ed141f793fd3e3aeb7aa64db833a6008fdee857c43735785337db4ed`
  совпали; дополнительных/missing paths нет. Baseline/logs/final manifest:
  `/private/tmp/clb-role-target-identity-contract-9bt8yx3q/`.
- Proposal: exact issuer matrix и ownership attestation default-deny; strict bot-token
  HMAC identity 300с/0future, two trusted audience pins; Issue→Claim→separate issuer
  Confirm→atomic admission+source. Hash-only one-use secret; nonce-bound intent,
  current-only replay, READMIT новым ID/epoch/ack, без grants array replacement.
- Critical proposed fence: per-client TARGET issuance seq и отдельные client/member
  и club/user cutoffs, охватывающие unclaimed и клубы без admission при platform
  revoke. Legacy MAX(id) не этот ledger. NULL/unknown frontier запрещает выдачу;
  restore не сбрасывает marker. Source revoke сохраняет независимые live права.
- Implementation blockers явны: ownership/audience providers отсутствуют, текущие
  V077/adapter не содержат TARGET markers, SHADOW-only writer/proof не compound
  Confirm; policy/compatibility/reader gates ещё закрыты. Это не blocker полноты
  проекта контракта и не разрешение обойти их через legacy OWNER/GLOBAL.
- Verification PASS: **116/116** Python reference tests (прежние93 + новые23),
  **68** literal synthetic scenarios; independent OpenSSL HMAC golden vector,
  stale/duplicate/wrong-audience deny, all ordered conflict outcomes, exact rollback,
  claim-refresh CAS, unknown/NULL frontier, source-scoped revoke и explicit regrant.
  Links/decision statuses/source pins/diff/scope и preservation evidence — там же.
  JVM/IT не запускались: production Kotlin, V077 и прежние fixtures/helpers неизменны;
  будущие TARGET SQL locks/Telegram runtime этими тестами не доказываются.
- Только новые docs/reference fixture/tests плюс ссылки README/checkpoint.
  Реальных TARGET invitations/assignments, DB/network apply, stage/prod и публикации нет.
  Непроверено: реальный Telegram/Kotlin provider, ownership onboarding, SQL/PG locks,
  compound writer, branded runtime и UI merger. Reference interleavings не SQL proof.
- Один следующий slice после approval: локальный read-only strict signed TARGET
  identity/audience verifier для explicit canonical binding; ownership/admission deny,
  без invitations/issuance/routes, migrations или реальных сотрудников.


## CLB-role-platform-revoke-adapter — local, inactive RBAC, 2026-11-10

- Local source-aware adapter and [evidence/limits](role-platform-revoke-adapter.md);
  [technical contract §0.1](../product/ROLE_ASSIGNMENT_CONTRACT_PROPOSED.md#01-platform-membership-revokerestore-adapter--implemented-locally).
  **ROLE_PLATFORM_REVOKE_ADAPTER: READY_FOR_REVIEW**; no release approval.
- PROJECT_IDENTITY_OK; Clubs Bot instructions, foreign=0. Fresh main/HEAD
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`, registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`. Reviewed57-path manifest
  SHA-256 `0350dbfeae719b55073b8947b3614a393887b32a058a8e26694e4380aff610e1`
  matched exactly before edits. Baseline/logs/final full+delta manifest:
  `/private/tmp/clb-role-platform-revoke-adapter-drylmbog/`.
- Existing platform operation now atomically terminates this client's subject
  roles, incoming/outgoing delegations, fences/epochs and legacy scopes, member
  CAS, audit and receipt. Other clients/independent recipient roles survive.
  Membership restore never revives staff IDs/epochs; controlled flat club restore
  fails closed. No-state legacy behavior and whitelist/staff protections retained.
- Shared actor/client serialization, sorted child locks, CAS/current-state replay,
  SQL retry and cancellation rollback; no new API, migration or evaluator wiring.
  V077, immutable concept, previous materials and other-checkout edits preserved.
- Checks PASS: full JVM1,575/0 failures (1 old skip); full IT2,088/0 failures
  (11 old skips); new adapter H211 + PG11 + concurrency8 + Ktor4, no new skips.
  Detekt/ktlint, shadow93, secret gate, links/statuses/scope and diff checks PASS.
  Final totals/commands/manifests are in the linked report. No actual user or
  database, real SHADOW materialization, stage/prod or publication was touched.
- Inactive foundation/default-deny providers remain. Identity/ownership/TARGET
  admission/compatibility/assignment cutover are not authorized by this adapter.
- One next step: review the bounded signed TARGET admission/identity adapter
  contract and fresh-invitation/epoch/regrant gates before real staff materialization.

## CLB-role-assignment-foundation — local, inactive, 2026-11-10

Historical checkpoint before the adapter follow-up above; its pending-platform
notes describe that earlier stage and do not override the current adapter report.

- **ROLE_ASSIGNMENT_FOUNDATION: READY_FOR_REVIEW.** [Implementation/evidence](role-assignment-foundation.md),
  [accepted technical directions/current limits](../product/ROLE_ASSIGNMENT_CONTRACT_PROPOSED.md#0-локальная-реализация-и-граница-активации),
  [bounded AS_BUILT](../product/AS_BUILT.md#role-assignment-foundation--local-inactive-2026-11-10).
- Remote main rechecked unchanged `5550b944990d8c1c93c0a5012d31db209f93ea6d`;
  registered detached worktree `/private/tmp/clubs-role-workspaces-proposed-20261109`.
  PROJECT_IDENTITY_OK; Clubs Bot active instructions, foreign=0. Existing19-path
  baseline saved in `/private/tmp/clb-role-assignment-foundation-59kjscy6/before/`;
  all prior paths/history, immutable concept and other-checkout edits preserved.
- ACCEPTED local architecture: additive V077 H2/PG with3 empty entities; independent
  role/delegation sources, admission/member versions and epochs, immutable policies,
  virtual effective contributions, source-scoped terminal revoke/regrant, read-only
  resolve, actor/subject response fences, client serialization/CAS/durable audit.
  No production policy/provider/route/DI or evaluator authorization wiring.
- Old staff/invitation/client/platform/promoter writers reject new controlled/mixed
  tuples before effects. Empty tables preserve accepted old behavior and bootstrap.
  Source-aware platform revoke/restore/compatibility import/cutover are pending.
  **No real staff materialization, even SHADOW**, until those gates exist; current
  guards could otherwise close their old revocation path. No actual rows created.
- Checks: focused H2 **48/48**, real PG16.14 **59/59**, no foundation skips;
  full `core-data:test -PrunIT=true` final **746 cases /0 failures /0 errors /10
  unrelated native-support opt-in skips**. Broad JVM **1,557 /0 failures** with1
  pre-existing disabled test; other-module IT suites PASS. Initial IT discovery
  errors in2 new test fixtures corrected; failed scope fully rechecked.
- Full fresh ktlint **54 tasks PASS**, Detekt gate PASS, final changed-module
  Detekt/ktlint PASS; no baselines/rules/gates weakened. Earlier foreign-worktree
  cached lint output superseded with forced current-byte checks, not declared backlog.
  Shadow **93 tests**, 46+38 scenario IDs/oracles preserved; source pins26+31.
  Task-added links/statuses/scope PASS; one unchanged historical CLB83 temp-report
  reference is unavailable and retained as an evidence limit, not repaired by guess.
  Explicit public checksum metadata keeps strict SHA-256/source-drift validation.
- Security/concurrency review fixed registry completeness, separate owner delegation
  revoke authority, JDBC cancellation rollback and mutable queued intents. Actual PG
  barriers verify issuer/CAS/revoke/disable/read/expiry/replay/cancellation/legacy
  interference; late audit failure rolls back source+fence+audit+receipt.
- Evidence/logs/XML/final manifest: `/private/tmp/clb-role-assignment-foundation-59kjscy6/`.
  No actual grants, user migration, stage/prod, commit/push/PR/merge/deploy.
  Unverified: real identity/ownership/TARGET-invitation adapters, privileged manual
  SQL fencing, operational endpoints and UI response merger, actual rollout/rollback.
- One next step: isolated source-aware platform revoke/restore adapter and its
  dependency-tail tests, while real staff writes and authorization activation stay off.

## Role assignment contract — PROPOSED, 2026-11-10

- **ROLE_ASSIGNMENT_CONTRACT: READY_FOR_APPROVAL.** Один
  [технический контракт](../product/ROLE_ASSIGNMENT_CONTRACT_PROPOSED.md) с
  all-writer inventory, persistence/API shape, source semantics, migration gates
  и пятью конкретными техническими choices. Продуктовые восемь ролей не меняются.
- Fresh read-only remote main: `5550b944990d8c1c93c0a5012d31db209f93ea6d`;
  тот же registered detached worktree `/private/tmp/clubs-role-workspaces-proposed-20261109`.
  PROJECT_IDENTITY_OK; active Clubs Bot instructions, foreign=0. Primary checkout
  и его чужие edits сохранены; Goal/ветка/публикация не создавались.
- PROPOSED: три additive entities (assignment, delegation, subject admission fence),
  virtual source contributions/pinned policy, separate ownership/SELF/platform,
  exact-club scopes, source revoke vs full disable, terminal tombstones/new-ID ack,
  current-state idempotent replay и all-writer TARGET gates.
- Inventory включает package/staff/invitation writers, оба club-create bootstraps,
  platform revoke/restore, preparation indirect admission, lifecycle, legacy promoter
  writer, owner grant migrations, seed scripts, migration entrypoints и FK effects.
  Existing writers, schema и permissions не менялись; old replace непригоден для
  независимых contributions. Membership restore не target staff admission.
- [Новый CURRENT/TARGET/DIFFERENCE/RISK report](role-assignment-shadow-report.md):
  38 synthetic scenarios, 32/32 focused tests PASS. Источники одного permission
  сохраняются независимо; два interleavings/CAS, regrant/admission, platform restore,
  audit/receipt rollback, finance scope, promoter3/5 и legacy-writer deny покрыты.
  Это offline value model, не PostgreSQL lock/SQL migration/runtime proof.
- Независимый product/code review завершён, findings исправлены: separate Guest/
  owner providers; compatibility-only/opaque full disable; dependency recipient
  revisions; pending fence FK users+mapping после signed claim; inactive membership
  и старые/unclaimed invitation watermarks. Current fingerprint set 17 sources.
- Прежние 60/60 test / 46-scenario evidence переиспользуются после byte/source-pin
  проверки без повторного прогона: старый helper/fixture/tests/report не менялись.
  Новый AST/compile/CLI/deterministic report, docs links/whitespace/scope/history
  проверены в финальном handoff. Source concept/decision statuses неизменны.
- Baseline 16 файлов: `/private/tmp/clb-role-assignment-contract-cxica0qf/`.
  Только новый contract/reference helper/fixture/tests/report и ссылки/checkpoint.
  Реальные assignments, H2/Postgres schema/transactions, runtime/crypto/UI и
  stage/prod не проверялись. JVM/ktlint/Detekt/IT не запускались: JVM/DB/API-код
  неизменен. Commit/push/PR/merge/deploy/real grants/invitations отсутствуют.
- Один следующий шаг: утвердить пять PROPOSED choices контракта для отдельного
  минимального local этапа с disposable H2/PostgreSQL и Ktor verification gates.

## Role model revision — accepted eight-role product overlay, 2026-11-10

- **ROLE_MODEL_REVISION: READY_FOR_REVIEW.** [Текущая модель/матрица](../product/ROLE_WORKSPACES_PROPOSED.md#role-model-20261110),
  [accepted spec](../product/PRODUCT_SPEC.md#business-role-model-20261110),
  [обновлённый inventory](role-shadow-inventory.md),
  [generated report](role-shadow-synthetic-report.md).
- Remote main подтверждён свежим read-only snapshot на прежнем
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`; тот же registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`. PROJECT_IDENTITY_OK,
  active Clubs Bot instructions, foreign=0. Primary checkout/его чужие changes
  сохранены. Goal/ветка/публикация не создавались.
- Direct ACCEPTED: единый Владелец бизнеса; необязательный УС; один client от
  одного клуба к нескольким без переноса/automatic grants; scoped hierarchy
  appointments/config delegation; финансовые scope AND capability; promoter
  booking в явно назначенных клубах; attribution source отдельно от money.
  Platform owner вне клиентских ролей. Exact codes/storage/writers/correction
  UI/financial modes/rewards/emergency recovery остаются PROPOSED.
- DEC-006 accepted по explicit assigned scope, прежняя pending-история сохранена.
  Decision register 42: 26 accepted / 16 pending, включая ранее принятые
  DEC-008/009/018. Concept и все прежние source requirement rows неизменны.
- Shadow: 46 сценариев (24 исходных IDs сохранены +22 новых), 8 report-only roles,
  26 source fingerprints; product_status отдельно от technical PROPOSED.
  No actual authority change, zero grants/API calls/corrections. Synthetic
  future probes не являются production authorization evidence.
- 60 focused tests PASS: прежние 38 invariants уточнены под новую модель,
  +22 проверки scopes/финансовых deny/typed delegation/booking/attribution.
  Independent product/code review findings исправлены: attribution view=P,
  finite shift [] deny, issuer supporting read, full ledger vs manager minimum.
  Static compile/AST, source pins, generated report, links/status/diff/scope
  проверены финальным handoff; SQL/JVM/runtime checks не заявляются.
- До правок сохранены 15 файлов и baseline manifest:
  `/private/tmp/clb-role-model-revision-6cj22ljc/`. Предыдущие 9-role design и
  24-case handoff сохранены как HISTORICAL, исходный report — в before/.
  Непроверено: реальные grants/ownership, PostgreSQL concurrency/transactions,
  guest/promoter cutover, production endpoints, stage/prod. Старый writer не менялся;
  прежние grants/tombstones/memberships/invitations/platform authority сохраняются.
- Только разрешённые docs/helper/fixtures/tests. Production RBAC/API/routes/schema
  и real data не менялись; commit/push/PR/merge/deploy отсутствуют.
- Один следующий шаг: согласовать узкий технический assignment/delegation/
  revoke/full-disable и grant-writer coexistence contract перед local RBAC этапом.

## CLB-role-shadow-inventory — synthetic read-only proof, 2026-11-10

- **ROLE_SHADOW_INVENTORY: PASS. RBAC_MIGRATION_READINESS: BLOCKED.**
  [Inventory, результаты, матрица и пять decision groups](role-shadow-inventory.md);
  [воспроизводимый отчёт 24 сценариев](role-shadow-synthetic-report.md).
- Fresh read-only remote main остаётся `5550b944990d8c1c93c0a5012d31db209f93ea6d`
  после PR #567. Тот же registered detached worktree
  `/private/tmp/clubs-role-workspaces-proposed-20261109`; PROJECT_IDENTITY_OK с
  exact HEAD. Основной checkout `e83f806…` и его чужие edits сохранены;
  active Clubs Bot instructions, foreign=0. Goal/новая ветка не создавались.
- Локальный helper читает только bundled synthetic fixture и 20 source fingerprints,
  выводит CURRENT/PROPOSED/DIFFERENCE/RISK в stdout; DB/network/apply/output-path
  интерфейсов нет. 172 projection rows; все девять target roles — только report
  labels, не production roles. Proposed matrix не принята и не менялась.
- Exact tuple comparisons показывают configuration loss, новые token intents,
  tombstone restoration attempts и opaque legacy scope candidates. GLOBAL/CLIENT
  не принимаются в client authority. Два independent clients, несколько assignments,
  inactive states и старые invitations сохранены; role names не выполняют migration.
- Writer preview отдельно показывает disable, 8 создаваемых grants при upgrade
  ENTRY_MANAGER→CLUB_ADMIN, 2 tombstone reactivations в другом примере и future
  operational capability loss. Production replace/confirm/change/disable не менялись.
  Coexistence блокируется до отдельного origin/assignment-aware writer contract.
- 38/38 focused unittest PASS, включая static AST/compile/import surface и
  disposable CLI; source fingerprints и deterministic report PASS. Independent
  code/semantic review findings исправлены и узко перепроверены: unique invitation
  PK, create delta старого writer, SELF diff/risk. Документальные links/whitespace,
  generated report match и scope preservation проверены финальным handoff.
- Snapshot before=after `4aab1ecf31b03046ed9739ea4f8ac00f8229026c36e76b382676675aa5d76445`;
  applied additions/removals ∅/∅; writes=0. Cancel/rollback только считают отчёт,
  не выполняют реальный rollback. Commands/audit — safe projections, без replay.
- Непроверено: реальные assignments, полный legacy endpoint allow/deny, production
  writer execution, PostgreSQL locks/migration/transaction и runtime. JVM/static/IT
  не запускались: изменён только offline Python helper/test/docs, production sources
  и migration files неизменны. Stage/prod/real DB/commit/push/PR/merge/deploy нет.
- Один следующий шаг: принять матрицу и максимум пять product decision groups
  из отчёта; не принятые пункты остаются deny. Никакая реальная выдача не разрешена.

## Nine-role workspaces — PROPOSED design, 2026-11-09

- **PROPOSED_DESIGN_READY_FOR_PRODUCT_REVIEW.** Новая задача анализа без номера
  карточки/Goal. [Единый проект](../product/ROLE_WORKSPACES_PROPOSED.md): девять
  scopes, точная предлагаемая permission matrix, code/API/frontend evidence,
  безопасный переход, кабинеты, dependency gates и проверяемая последовательность.
- Base/remote main подтверждён read-only GitHub snapshot и fetch:
  `5550b944990d8c1c93c0a5012d31db209f93ea6d`, merged PR #567.
  Detached worktree `/private/tmp/clubs-role-workspaces-proposed-20261109`;
  основной checkout `e83f806…` и его pre-existing edits сохранены.
  PROJECT_IDENTITY_OK в обоих фактических cwd; active Clubs Bot instructions,
  active foreign instructions=0. Guard label `CLB-role-workspaces-proposed` —
  описательная метка, не новый номер карточки.
- Каталог и обязанности приняты прежним решением; новая матрица целиком PROPOSED.
  ENTRY_MANAGER/MANAGER/CLUB_ADMIN остаются configuration packages. Legacy APIs
  mounted, но mapped client clubs защищены containment; role rename не даёт
  QR/посадку/деньги. Client revoke не отзывает независимые legacy assignments.
- Полный новый ночной staff cabinet пока имеет product/permission blockers.
  Preparation уже реализован PR #567; первый предлагаемый новый cabinet — вход
  только после DEC-010/011/020/021 и exact authority contract. Finance/network/
  promoter scope и остальные спорные права не считаются принятыми.
- Проверки: exact identity PASS; независимые bounded product/RBAC/frontend reads
  и focused review завершены; findings по labels двух authority systems,
  grant-writer coexistence, upstream list-authoring scope и ledger wording
  исправлены. Локальные ссылки/anchors (45) и diff whitespace PASS; только три
  документа в delta. Общего docs validator для этих файлов не найдено.
  Gradle/ktlint/Detekt/IT не нужны для docs-only delta; stage/prod,
  актуальные реальные assignments и migration не проверялись.
- Разрешены и выполнены только анализ/документация и отдельный локальный checkout.
  Production code, grants, БД и routes не менялись; commit/push/PR/deploy/workflow/
  runtime действий нет. Никакого нового admission или operational grant.
- Один следующий шаг: отдельно разрешить local read-only inventory + shadow
  migration report на synthetic fixtures, с no-write/no-expansion DoD проекта.


## OWNER_MANAGER_UX — unknown recovery P2 fix, 2026-11-09

- **OWNER_MANAGER_UNKNOWN_RECOVERY_FIX: PASS. READY_FOR_FOCUSED_REVIEW: YES.**
  [Дельта, контракты, проверки и ограничения](owner-manager-unknown-recovery-fix.md).
- Тот же worktree `/private/tmp/clb-owner-manager-ux-20261109`, branch
  `codex/owner-manager-ux-20261109`, HEAD/base/merge-base/origin main preflight
  `16761e43887036688028358524847db1af0e5326`; PROJECT_IDENTITY_OK, active foreign=0.
  Исходные86 paths совпали с manifest и сохранены в отдельном baseline/evidence:
  `/private/tmp/clb-owner-manager-unknown-79qu19w9`.
- Read-only calendar command resolver использует existing durable receipt и
  actor/client locks/current grants; отсутствующий receipt не исполняет mutation.
  Immutable-body retry проверяет fresh plan/consent ref до dispatch. Unknown
  сохраняется при retry409/непринятом retry DTO; обычные consumers/first4xx прежние.
- RED2unit/4browser; финально Vitest461/461, mobile84/84, Ktor/H2 recovery8/8,
  full JVM1511 passed/1 skipped, PG153/153, TS/ESLint/affected ktlint/Detekt/Vite/
  dist/JAR PASS. Packaged12/12 включает реальную no-op receipt recovery без2-гоPATCH.
  Bounded security/invariant review не оставил подтверждённых findings.
- Calendar policy, affected dates, grants/roles, delegation, V076 и protected
  context cleanup сохранены. No receipt-history/cancel infrastructure: absence
  остаётся snapshot fact; несовместимый intent сохраняется с read-only recovery.
- Только local code/tests/docs/disposable fixtures, без publication/deploy/live
  data. Внешний предыдущий review остаётся FINDINGS/READY_FOR_DRAFT_PR:NO.
  Один следующий шаг — независимый focused review новой unknown дельты/manifest.


## OWNER_MANAGER_UX — calendar P2 fix, 2026-11-09

- **OWNER_MANAGER_CALENDAR_FIX: PASS. READY_FOR_FOCUSED_REVIEW: YES.** Исправлены
  удалённые dated rules вне horizon и устаревшее DST consent после fresh GET.
  [Полная дельта, metadata necessity, invariants и проверки](owner-manager-calendar-fix.md).
- Тот же registered worktree `/private/tmp/clb-owner-manager-ux-20261109`, branch
  `codex/owner-manager-ux-20261109`, HEAD/base/origin main preflight
  `16761e43887036688028358524847db1af0e5326`. PROJECT_IDENTITY_OK, active foreign=0.
  Исходные78 paths сохранены по manifest; новый кандидат86 paths, source/grants/
  V076/preparation/privacy fixes сохранены. Evidence `/private/tmp/clb-owner-manager-calendar-rx84a1o5`.
- Полный finite server candidate set получает необходимые all-stored-date metadata
  из existing club.read; optional PATCH day fence закрывает клубную полночь через
  прежний version_conflict. Resolver/persistence/authority не изменены. Consent
  принадлежит exact plan ID и отзывается синхронно до render; dispatch/retry fenced.
- RED обоих P2; Vitest448/448, TS/ESLint, mobile Chromium/WebKit70/70, packaged10/10,
  новый H2/Ktor8/8, full JVM1503 passed/1 skipped, PG145/145, ktlint/Detekt, Vite/
  dist/JAR PASS. Bounded A–E review PASS после confirmed fixes (partial inheritance,
  Apia expiry и version-only unknown retry). Secret scan/manifest — final evidence.
- Ограничение: unknown intent при изменении inputs с той же version сохраняется,
  но retry блокируется без актуального plan/consent; отдельный receipt-resolution
  contract не добавлен. Real Telegram WebView/hosted CI/stage/prod не проверялись.
- Внешний focused review прежнего78-path кандидата остаётся FINDINGS/READY_FOR_DRAFT_PR:NO;
  новая локальная дельта требует повторного review. Никаких commit/push/PR/merge/
  deploy/live data или staff changes. Один следующий шаг — независимый focused review.


## OWNER_MANAGER_UX — P2 fix, 2026-11-09

- **OWNER_MANAGER_P2_FIX: PASS. READY_FOR_FOCUSED_REVIEW: YES.** Два подтверждённых
  P2 исправлены локально: общий club request epoch очищает весь Cabinet при отказе
  и блокирует late200/401/403; DST planner учитывает business-date lookback3.
  [Дельта, проверки, reuse и новый manifest](owner-manager-p2-fix.md).
- Тот же worktree `/private/tmp/clb-owner-manager-ux-20261109`, branch
  `codex/owner-manager-ux-20261109`, HEAD/base `16761e43887036688028358524847db1af0e5326`.
  PROJECT_IDENTITY_OK, active foreign=0. Прежние69 paths до edits совпали с manifest;
  baseline и прежний review/evidence сохранены. Новый evidence:
  `/private/tmp/clb-owner-manager-p2-e0kht3wk`.
- RED обоих исходных дефектов; final Vitest422/422, TS/full ESLint, browser P2
  Chromium/WebKit12/12 и mobile54/54 aggregate, packaged10/10, H2/Ktor17/17, Vite/
  strict package/dist PASS. Прежние backend17 paths/V076/grants/dependencies без
  изменений; heavy JVM/PG/static suites reused по inputs, не переобъявлены новыми.
- Scoped security review помог устранить производный stale403 global event race;
  финальных confirmed findings нет. Formal independent review прежнего кандидата
  остаётся FINDINGS/READY_FOR_DRAFT_PR:NO до нового отдельного verdict.
- Только local code/tests/docs/disposable checks. Нет commit/push/PR/merge/deploy,
  stage/prod/live data или изменения permissions. Один следующий шаг — повторный
  независимый focused review P2-дельты и manifest.


## CLB-owner-manager-ux — управление и подготовка, 2026-11-09

- **OWNER_MANAGER_UX_STATUS: READY_FOR_REVIEW.** Новая local задача: private creation
  → self/later/delegation → настройка → submit → owner accept/return. Обзор отделён
  от настроек/готовности; календарь upcoming/weekly/special. [Handoff](owner-manager-ux.md).
- Worktree `/private/tmp/clb-owner-manager-ux-20261109`, branch
  `codex/owner-manager-ux-20261109`, HEAD/base `16761e43887036688028358524847db1af0e5326`;
  origin/main подтверждён preflight, PR #566 merged. PROJECT_IDENTITY_OK; active
  Clubs Bot instructions, foreign=0; основной checkout/чужие changes/worktrees сохранены.
- V076 H2/PG — только durable task, без новых permissions. Creator authority,
  действующий полный CLUB_ADMIN, прежние claim+owner confirmation, atomic version/
  command/audit, revocation/admission fence и hash результата. Grants/assignments не
  мигрировались; снятие задачи и отзыв доступа разделены. Девять target roles приняты
  2026-11-09 в [новом контракте](owner-manager-contract.md); сеть DOC_ONLY.
- Ordinary JVM 1495 passed / 1 skipped; full PostgreSQL16 + coverage/Detekt/ktlint/
  log/strict dependency/package PASS: 1904 passed / 11 штатных skipped. Vitest402/402,
  TS/ESLint/Vite/dist PASS; mobile Chromium/WebKit42/42; final packaged Ktor/H2 new
  journey2/2 и прежние journeys8/8. Full inventory/checks/reuse/verification fixes — в handoff.
- Focused self-review и независимый bounded review завершены, confirmed findings
  закрыты. 12 final screenshots, manifest/logs/SARIF:
  `/private/tmp/clb-owner-manager-evidence-20261109`. Старые evidence не перезаписаны.
- Только local edits/tests/docs/disposable DB. Commit/push/PR/merge/deploy, stage/prod,
  live data и protected access mutations не разрешены и не выполнялись. Успешный stage
  deploy #566 — сообщение пользователя, не проверка новой локальной версии.
- Непроверены real Telegram/device/hosted CI и отдельно включаемые native support IT;
  DST second-occurrence и новая RBAC/network permission matrix — future scope.
  Один следующий шаг — пользовательская приёмка локального кандидата/screenshots.

## CLB-owner-team — P2 screenshot isolation fix, 2026-11-08

- **OWNER_TEAM_P2_FIX: PASS. READY_FOR_FOCUSED_REVIEW: YES.** Исправлены два
  write-target в `owner-team-integrated.spec.ts`: штатный `test.info().outputPath`
  вместо абсолютного старого evidence. Assertions и production не менялись.
- Первый пустой H2 прогон выявил verification error старого `selectSpace`;
  только locator имени Back приведён к существующей подписи ClubProfile.
  Clean packaged Ktor/H2 Chromium **4/4**, WebKit **4/4**; staff repeat **1/1 +
  1/1**, TypeScript/ESLint/diff/scope PASS. OS sandbox запрещал старые записи;
  исходное evidence **75/75** и manifest неизменны; повтор не перезаписал screenshots.
- Прежние **53** пути сохранены; delta — два specs и два ops docs. Backend,
  frontend production, V075, права/контракт/dist неизменны. Прежние JVM/PG/
  security/static/Vitest/package checks переиспользованы по hashes.
- Тот же worktree/branch/base, PROJECT_IDENTITY_OK; active instructions clubs_bot,
  foreign = 0. Новый evidence: `/private/tmp/clb-owner-team-p2-fix-20261108T135231Z`.
  [Подробности](owner-team.md). Только локальные правки, без commit/push/PR/deploy.
  Один следующий шаг — focused review P2 fix перед отдельным решением о публикации.

## CLB-owner-team — принятый staff-срез, 2026-11-08

- **OWNER_CABINET_STATUS: READY_FOR_REVIEW.** Владелец явно утвердил весь
  [staff-контракт](owner-team-contract.md); прежний blocker ниже исторический.
  Реализованы команда конкретного клуба, одноразовый Telegram claim → код →
  отдельное owner confirmation, fixed grants, смена роли и disable/fresh admission.
  [Handoff, точный inventory и evidence](owner-team.md).
- Существующий зарегистрированный worktree
  `/private/tmp/clb-owner-team-worktree-20261108`, ветка
  `codex/clb-owner-team-20261108`, HEAD/base
  `81c2822e6a3d6d53e863e106d4a34cf24720ac8a`. PROJECT_IDENTITY_OK;
  active instructions clubs_bot, active foreign = 0. Новый clone/worktree не
  создавался; guard, чужие worktrees/изменения основного checkout сохранены.
- Только immutable creator + active client/membership/mapping + exact read/team.manage.
  Host: read; Manager: profile/layout/calendar/booking_rules; Club Admin: также
  finance/modules configuration. Нет application.manage, GLOBAL, legacy или
  операционной выдачи. V075 H2/PostgreSQL переиспользует invitations/grants/
  commands/audit; assignment metadata не является authority. Grant tombstones
  автоматически не восстанавливаются. Platform membership restore staff grants
  не возвращает. Старые, включая неиспользованные до disable, ссылки fenced.
- Fresh client lock/authorization, optimistic versions, command/audit transaction,
  idempotency и stale-response fences проверены. Исправлены profile RR revoke
  race и неполная booking_rules permission projection. Прежний UX/security patch
  сохранён. Команда — optional saved status, не условие публичной готовности.
- Ordinary JVM **1483 passed / 1 skipped**, full PostgreSQL 16 **1879 passed /
  11 skipped**. Targeted H2/Ktor, migrations/constraints/concurrency/audit PASS.
  Coverage/Detekt/ktlint/log policy/strict dependency graph/installDist PASS.
  Vitest **385/385**, TypeScript/ESLint/Vite/dist PASS; mobile Chromium/WebKit
  **42/42**, actual packaged Ktor/H2 journeys **8/8**. Оба JAR совпадают с dist.
  Secret/scope/identity evidence и ограничения перечислены в handoff.
- Настоящий Telegram WebView/iPhone, hosted CI, stage/prod и отдельные native
  support IT не проверены. DEC-013/014/022/031 restrictions сохранены; guest
  runtime, платежи/смены, QR/check-in, rewards/music/Managed Bots не открыты.
- Только локальные правки/tests/docs, без commit/push/PR/merge/deploy и live data.
  Один следующий шаг — независимый review локального кандидата, затем отдельное
  решение о публикации. Этот checkpoint не выдаёт publication permission.

## CLB-owner-team — исторический этап до утверждения, 2026-11-08

- **OWNER_CABINET_STATUS: PARTIAL_BLOCKED.** Завершён независимый профильный
  UX/security срез. Staff grants/invitation lifecycle не реализованы: точная
  матрица и политика для доступа к существующему клубу требуют подтверждения
  [предложенного контракта](owner-team-contract.md). Вопрос отправлен, acceptance
  не получен. [Handoff, файлы и evidence](owner-team.md).
- Разрешён и создан один зарегистрированный worktree
  `/private/tmp/clb-owner-team-worktree-20261108`, ветка
  `codex/clb-owner-team-20261108`, HEAD/base и подтверждённый remote main
  `81c2822e6a3d6d53e863e106d4a34cf24720ac8a`. Guard:
  `PROJECT_IDENTITY_OK`, expected-head PASS; active instructions clubs_bot,
  active foreign instructions = 0. Guard не менялся; старый clone, все
  существующие worktrees и чужие изменения основного checkout сохранены.
- Profile capability revocation применяется независимо от configuration version;
  старые PATCH не восстанавливают permissions после отзыва/повторного допуска.
  Pending/unknown команда сохраняет intent/key при internal/browser/Telegram
  Back; confirmed read denial позволяет покинуть недоступный клуб. Self-review
  обнаружил и исправил exit trap; отдельная RED/GREEN regression сохранена.
- Vitest **379/379**, TypeScript/ESLint, Vite/dist validator PASS. Mobile
  Chromium/WebKit **42/42**. Targeted Ktor/H2 **41/41**, без skips; log policy,
  strict resolved dependency graph и финальный installDist PASS. Packaged H2
  journey **2/2**; финальный secret/scope manifest фиксируется в handoff/evidence.
  Backend, SQL, role enum и migrations не изменены; full JVM/PG/Kotlin static
  gates не переобъявляются заново пройденными.
- DEC-013/014/022 и catalogue/configuration boundary DEC-031 сохраняются.
  Персонал не объявлен обязательным условием readiness; guest runtime,
  публичность, реальные платежи, Managed Bots и операционные роли не включены.
  Реальные Telegram WebView/iPhone, hosted CI и stage/prod не проверялись.
- Только локальные изменения, disposable tests и docs. Commit/push/PR/merge/
  deploy и реальные данные не затрагивались. Один следующий шаг: утвердить
  или скорректировать staff-контракт и продолжить его реализацию в этом worktree
  до независимого review; публикация текущего блока пока не предлагается.

## Owner cabinet configuration — P2 replay fix, 2026-11-07

- **OWNER_CABINET_CONFIG_FIX_READY**, продолжение `CLB-owner-cabinet-config`.
  Исправлен единственный подтверждённый P2 внешнего review; прежние продуктовые
  ограничения общего кандидата `PARTIAL_BLOCKED` не пересматривались.
  [Focused handoff](owner-cabinet-config-fix.md).
- Тот же worktree `/private/tmp/clb-owner-cabinet-config`, ветка
  `codex/owner-cabinet-config`, HEAD/base
  `019793d187cf5e95672308bf2d696e73cf376677`; `PROJECT_IDENTITY_OK`.
  Начальный кандидат совпал с сохранённым manifest. Индекс пуст.
- До исправления regression терял `Черновик A` после replay B. Теперь зоны
  имеют стабильный key клуба/зала; callback подтверждённой команды завершает
  только исходную форму. Прочие черновики сохраняют значения/свои версии,
  pristine поля получают свежие серверные данные. Отмена локальна;
  права/версии/идемпотентность проверяются прежним adapter. Read revoke
  очищает формы, смена зала/клуба не переносит drafts/confirmation.
- Regression RED до исправления, GREEN после. Vitest **372/372**,
  TypeScript/ESLint, mobile Chromium/WebKit **34/34**, actual packaged Ktor/H2
  replay/conflict/reopen journey **2/2**. Vite/dist validator и strict
  `:app-bot:installDist` прошли; 5 ресурсов dist идентичны обоим JAR.
- Один новый CLOSED financial-report contract: **H2 1/1, PostgreSQL 16 1/1**,
  core-data ktlint/Detekt PASS. Снимки статей/суммы/флаги/порядок сохраняются
  после template update и отключения используемой категории. Категория
  доступна display projection. Названия категорий/браслетов остаются live
  lookup по прежней модели; новый snapshot contract не вводился.
- Production backend, API и V074 не менялись; полный тяжёлый набор повторно
  не запускался. Независимый focused review трёх production frontend files
  не выявил findings. Evidence, исходный кандидат, narrow diff и SHA-256:
  `/private/tmp/clb-owner-config-fix-evidence`.
- Реальный Telegram WebView/физический iPhone, hosted CI и staging/prod
  не проверялись. Disposable PostgreSQL и browser fixture завершены.
  Другие worktree не менялись; commit/push/PR/merge/deploy не выполнялись.
  Единственный следующий шаг — ограниченный независимый review P2 fix
  и нового evidence сохранности закрытого финансового отчёта.

## Owner cabinet configuration — локальный кандидат, 2026-11-07

- **PARTIAL_BLOCKED**, техническая метка `CLB-owner-cabinet-config`, не новый
  зарегистрированный номер CLB. Безопасные независимые разделы завершены;
  активация дополнительных модулей и allocation configuration остаются
  за конкретными продуктовыми контрактами. Подробный
  [handoff, inventory и evidence](owner-cabinet-config.md).
- `PROJECT_IDENTITY_OK`, repository `koteev-m/clubs_bot`. Отдельный worktree
  `/private/tmp/clb-owner-cabinet-config`, ветка `codex/owner-cabinet-config`.
  HEAD/base и проверенный при preflight `origin/main`:
  `019793d187cf5e95672308bf2d696e73cf376677`. Индекс пуст, коммитов нет.
  Чужие изменения исходного checkout сохранены.
- Из профиля конкретного клуба работают зоны/назначение физических столов,
  canonical финансовый шаблон и общее правило раннего прихода. ClubSetup
  показывает сохранённые значения и ограничения. Client-only светлая/тёмная
  тема реагирует на Telegram themeChanged; внутренний/Telegram BackButton
  сохраняют контекст. Guest runtime и публичность клуба не включаются.
- V074 для H2/PostgreSQL добавляет версии и четыре exact grants в прежнюю
  модель. Upgrade ограничен зафиксированным активным создателем клуба;
  отозванные grant tombstones, чужие membership и legacy роли исключены.
  Реальные суммы, закрытие смен, reward issuance и music publication
  недоступны. Исходная V073 и immutable concept/profile fields не меняются.
- Ordinary JVM: **1469 passed, 1 skipped**; full disposable PostgreSQL 16:
  **1852 passed, 11 skipped**, 0 failures/errors. Coverage, Detekt, ktlint,
  log policy и strict resolved production dependency graph прошли.
  Vitest **365/365**, TypeScript, ESLint, Vite/dist validator прошли.
  Mobile Chromium/WebKit **34/34**, actual packaged Ktor/H2 owner journey
  **2/2**. Пять ресурсов dist совпадают с обоими JAR, core-data JAR также.
  Ingress contract, secret scan, scope/whitespace/link checks и независимый
  focused review зафиксированы в `/private/tmp/clb-owner-config-evidence`.
- Исправлены findings по отзыву только записи и поздним HTTP-ответам,
  лишнему восстановлению booking-rule grant вне scope, нумерации migration,
  upgrade fixtures и WebKit select overflow. Полные успешные backend checks
  переиспользованы после финальной CSS-дельты; повторены затронутые frontend,
  browser и packaging checks. Базовые skips/warnings раскрыты в handoff.
- Нужны решения по `DEC-013` (loyalty/check-in и безопасная активация),
  `DEC-022` (contests), `DEC-014` (DJ/music moderation/publication) и
  стартовому allocation catalogue/configuration slice `DEC-031`.
  Не проверены физический iPhone/Telegram WebView, hosted CI и stage/prod.
  Успешный staging deploy base — сообщение пользователя, не новое runtime evidence.
- Разрешения ограничены локальной реализацией, disposable проверками и
  документацией. Commit, push, PR, merge, deploy, реальные данные и runtime
  mutations не выполнялись. Единственный следующий шаг — независимый review
  локального кандидата и продуктовых ограничений до публикации.

## Owner setup — исправления финального review, 2026-11-07

- **OWNER_SETUP_FINAL_FINDINGS_FIXED** для ограниченного независимого review.

- `CLB-owner-setup-ux`, локальный кандидат в
  `/private/tmp/clb-owner-club-preparation.ahHAed/clubs_bot`.
  Detached HEAD/base и локальный `origin/main`
  `aeb80259f7208deee78c38dd5e68ebd899c2aa96`.
  `PROJECT_IDENTITY_OK`, origin `koteev-m/clubs_bot`, индекс пуст.
  Исходный кандидат сохранён с tracked diff, untracked-файлами и архивом
  затронутых файлов в `/private/tmp/clb-owner-final-fixes.izEwwT`.
- Семь замечаний финального независимого review исправлены. Отказ профиля
  фиксируется до нового авторизованного GET. Ответы старой authority epoch
  игнорируются и после восстановления доступа. Ключ неизвестной команды
  сохраняется. GET/PATCH не откатывают подтверждённую версию профиля.
- Смена сохранённой timezone сбрасывает проверки ночей. Ответы сверяются
  с новым поясом. Предпросмотр доступен при загрузке и 503, явный отказ
  сохраняет блокировку до авторизованного ответа. SHA-256 изображения и
  ревизия зала сверяются со столами и повторным чтением layout. Конфликт
  обновляет полный снимок, автоматический повтор ограничен.
- Поздний ответ переименования не заменяет более свежую ревизию зала и не
  показывает ложное успешное сообщение. Черновик остаётся в карточке.
  Датированное наследование отображается как «По расписанию». Для собственных
  часов требуется явный день открытия, сохранение использует прежний API.
- Семь первоначальных регрессий воспроизведены до исправлений.
  Итоговые проверки в этом каталоге evidence. Vitest **341/341**,
  TypeScript, ESLint, Vite и валидатор dist прошли. Mobile Playwright
  **34/34** Chromium/WebKit и onboarding **10/10** прошли.
  Итоговый packaged Ktor/H2 browser **2/2** Chromium/WebKit прошёл.
  Ktor/H2/disposable PostgreSQL 16 **45/45**. Новый серверный тест подтверждает
  наследование пятничной ночи и сохранение полного переопределения.
- Полный ordinary JVM **1451 passed, 1 skipped**, coverageGate, detektGate,
  baseline-aware ktlintCheck, политика логов и строгая проверка production
  dependency graph прошли. Итоговый secret scan прошёл с нулём находок
  в source и history. Результат сохранён в `secret-scan.log` того же evidence. Более широкий PostgreSQL IT **1816 passed,
  11 skipped** переиспользован из предыдущего кандидата для совпадающих
  backend production bytes. Затронутые контракты и новый тест проверены
  свежим целевым набором. JaCoCo сохраняет прежние предупреждения для четырёх
  refund/cancel DTO-классов. Проверки изменённого кода подтверждены отдельно.
- Пять ресурсов Mini App побайтово совпадают с обоими JAR, установленный
  core-data JAR совпадает со сборочным. Focused self-review восьми
  production-файлов и пересечений семи исправлений завершён.
  Прежний вызов общего ktlintFormat затронул 150 лишних файлов. Его побочные
  изменения восстановлены по Git и сохранённому кандидату. Итоговый diff
  содержит только относящиеся к задаче изменения.
- P1 сопоставлен с опубликованным main. Его source build побайтово совпадает
  с сохранённым dist. На main поздний PATCH после 404 раскрывает заголовок
  клуба, тело профиля остаётся скрытым и после следующего 503.
  Локальный кандидат раскрывал также содержимое профиля. Исправление закрывает
  обе ветви. Установленная ревизия staging и реальный Telegram WebView в
  задаче не проверялись.
- Разрешённый scope ограничен локальными исходниками, тестами, документацией
  и упаковкой. Следующий шаг — ограниченное независимое ревью семи
  исправлений и их взаимодействия.


## Owner setup — семь исправлений после review, 2026-11-07

- `CLB-owner-setup-ux`, detached worktree
  `/private/tmp/clb-owner-club-preparation.ahHAed/clubs_bot`, base и
  `origin/main` `aeb80259f7208deee78c38dd5e68ebd899c2aa96`.
  `PROJECT_IDENTITY_OK`. Исходные tracked и untracked изменения сохранены
  в `/private/tmp/clb-owner-before-seven-fixes.weQdAd`.
- Сводка сверяет бизнес-даты, интервалы и ID связей ночей. Несогласованность
  требует повторного чтения. Предпросмотр остаётся доступен при временной
  ошибке и закрывается при отказе доступа. Настоящий `nightId` сохранён в
  серверном контракте. Гость не может выполнить операцию бронирования.
- Черновик профиля использует исходную версию. Непересекающиеся правки можно
  явно перенести после конфликта. Повтор неизвестной команды сохраняет
  payload и ключ. Гонка загрузки схемы сохраняет доступ при временной ошибке
  и конкурентной замене. Календарь, правила и предпросмотр используют
  общую историю возврата. Датированные правила поясняют наследование часов.
- Проверки локально: Vitest **319/319**, TypeScript, ESLint, Vite и валидатор
  dist. Playwright **28/28** Chromium/WebKit, **10/10** packaged onboarding,
  сквозной Ktor/H2 **2/2**. Целевые Ktor H2/PostgreSQL **43/43**. JVM
  **1450 passed, 1 skipped**, полный IT с disposable PostgreSQL 16
  **1816 passed, 11 skipped**. Coverage, Detekt, ktlint, политика логов
  и строгий production dependency graph прошли. JaCoCo повторил прежние
  предупреждения о классах refund/cancel. Пять ресурсов JAR совпадают с dist.
- Focused self-review завершён. Кандидат локальный, индекс пуст. Реальный
  Telegram WebView и данные staging в этот прогон не входили.
  Следующий шаг — повторное независимое ревью.

## Owner club setup — локальный кандидат, 2026-11-07

- **OWNER_CLUB_SETUP_READY** для локального review. Техническая метка
  `CLB-owner-setup-ux`, detached worktree
  `/private/tmp/clb-owner-club-preparation.ahHAed/clubs_bot`, base и
  `origin/main` `aeb80259f7208deee78c38dd5e68ebd899c2aa96`.
  `PROJECT_IDENTITY_OK`, видимые активные инструкции принадлежат `clubs_bot`.
- В карточке зала сохраняется только название. Команда сохраняет текущие
  ревизию, проверку прав и идемпотентность. Отмена оставляет прежнее название,
  а конфликт при повторе появляется в той же карточке.
- [Подготовка клуба](../product/PRODUCT_SPEC.md#owner-club-setup) показывает
  сохранённые настройки и отдельные препятствия для бронирования. Проверка
  таблицы бронирования различает отсутствующую, невалидную и отключённую связь.
  Проверка события использует ID сформированной ночи. Статус отдельного бота
  пока недоступен. Каждая проверка относится к своему серверному чтению.
- Локально прошли 302 Vitest, TypeScript и ESLint, 28 браузерных сценариев
  кабинета в Chromium/WebKit, 10 сценариев onboarding и один браузерный
  сценарий Ktor/H2. Прошли 56 целевых Ktor тестов с H2 и одноразовым PostgreSQL,
  полный JVM набор (1450 случаев, один штатный пропуск), coverageGate,
  Detekt, ktlint и строгая проверка графа production-зависимостей. Все пять
  файлов Mini App из установленного JAR совпадают с `miniapp/dist`.
  Focused review завершён после исправления ошибки повтора.
- Кандидат остаётся в локальном незакоммиченном diff. Клуб закрыт для гостей,
  гостевое бронирование выключено. Фактическое содержимое staging и поведение
  физического iPhone остаются непроверенными. Следующий шаг — ручной smoke в
  Telegram на iPhone с разрешённой тестовой сборкой и тестовым клубом.

## Owner layout navigation and image commands, 2026-11-06

- Task `CLB-owner-setup-ux`. GitHub `main` and the isolated detached worktree
  `/private/tmp/clb-owner-setup-ux-a74574e4.UbFlIc/clubs_bot` started at
  `a74574e4ac5675cb2023a447dae8a457fe80e544`. `PROJECT_IDENTITY_OK`.
  Publication branch `codex/owner-layout-nav-ux`. Scope is one commit, a
  non-force push, one Draft PR and a bounded CI snapshot. Existing worktrees
  and their edits were preserved.
- Hall names have prominent cards and editor headings. PNG/JPEG up to 5 MiB
  can be uploaded or replaced. The cabinet explains when actions are blocked
  and keeps a version conflict active until an explicit fresh read.
- `POST /api/client/clubs/{clubId}/halls/{hallId}/plan/remove` takes
  `expectedVersion` and `Idempotency-Key`. It uses fresh client identity, exact
  layout write authority, hall scope, the current command ledger and audit.
  It removes only the image row. An already empty hall keeps its revision.
  Replay reads current authorized state and cannot remove a newer image.
- A held foreground response reproduced a lost first click on the packaged base
  in both `client` and `cabinet` modes. The profile removed the action during
  refresh, and cabinet entry hid the client workspace during its access check.
  The same-identity checks now preserve the visible target until their result.
  Owner Back shares one handler with the page, follows browser history when
  the logical parent is available, and replaces direct-link entries otherwise.
  The cabinet root exposes Telegram close and hides Back.
- Local checks cover Ktor, H2, disposable PostgreSQL 16, 292 Vitest cases,
  26 mobile Chromium/WebKit owner cases, 10 packaged onboarding cases and
  one packaged Ktor/H2 browser journey.
  The JVM coverage, Detekt, baseline-aware ktlint, strict dependency graph
  and Mini App packaging gates passed. No release, staging access, real image
  operation, booking or payment change.
  Physical iPhone and Telegram WebView behavior still need verification.
- Next: review the Draft PR and its exact-head CI before any merge decision.
  The iPhone hall and Back/close smoke requires a separately authorized
  rollout and a disposable club with uploaded test images.

## PR #562 — targeted runtime APT security fix, 2026-11-05

- Task `CLB-owner-setup-ux`, registered `owner-setup-ux` worktree, branch
  `codex/owner-setup-ux`, verified local/PR parent
  `2ae70a29331803c9708512e1fa0943fdf93922c7`; `PROJECT_IDENTITY_OK`.
- The pinned runtime base supplies APT `2.8.3`. Explicitly install and assert
  `apt` and `libapt-pkg6.0t64` `2.8.4ubuntu0.1` for CVE-2026-109518, with
  `Acquire::Retries=0`. Existing OpenSSL/Brotli pins and security gates remain.
- Official signed Ubuntu sources resolve the fix on both architectures. Actual
  production Dockerfile builds, runtime probes, Trivy HIGH/CRITICAL and synthetic
  DEV HTTP smoke pass for amd64 and arm64. Local amd64 uses emulation.
  Workflow YAML/capability validators, 15 workflow regression cases and the
  Linux quiesced-deployment validator pass. [Security evidence](pr562-apt-security.md).
- UX/application/dependency/migration bytes and `.trivyignore` remain identical
  to the verified parent. Main/Welcome staging root cause remains
  **EVIDENCE_REQUIRED**; no new staging access or data/image change occurred.
- User authorizes exactly one additional commit and non-force push to the
  existing Draft PR, plus one bounded CI snapshot for its new SHA. Hosted results
  and publication identity belong to the final response/GitHub record; local
  checks do not prove hosted CI success. No merge, deploy or workflow dispatch.
- Next: review the exact new SHA's hosted CI before a separate merge decision.

## Owner setup UX — Draft PR preparation, 2026-11-05

- Task `CLB-owner-setup-ux` continues in the registered `owner-setup-ux` worktree
  on branch `codex/owner-setup-ux`, base and freshly fetched `origin/main`
  `46db7930f951ff115426d66576731089d75ffc75`; `PROJECT_IDENTITY_OK`.
  The complete earlier candidate was backed up before publication preparation.
- The user now authorizes one commit, one ordinary non-force push and one
  Draft PR into `main`, plus one bounded CI snapshot for the exact published
  SHA. Merge, deploy, workflow dispatch and further staging investigation are
  not authorized. Earlier no-publication boundaries below describe their own
  local snapshots and are superseded only for this narrow publication step.
- Focused review confirms editor state isolation by club/hall, stale success
  and error fencing, readable table creation, canonical-date explanations,
  unchanged reconciliation commands and rule values, and safe preview labels.
  Backend production source, grants, booking runtime and V067–V073 are unchanged.
- The original staging image incident remains **EVIDENCE_REQUIRED**. Publishing
  the confirmed editor lifecycle fix does not prove the staging root cause.
  Manual Main/Welcome verification after a separately authorized stage deploy
  is mandatory. No new staging/browser/database/image investigation occurred.
- Saved source/artifact digests and successful checks are reused for identical
  bytes. Only this checkpoint and publication evidence are new documentation.
  [Publication handoff](owner-setup-ux-pr.md) records scope, review, validation
  and [the publication digest inventory](owner-setup-ux-pr-evidence.json).
  The exact commit, PR URL and bounded CI result belong to the publication
  response/GitHub record; no terminal CI success is assumed.
- Next: manual review of the single Draft PR and its hosted CI result before
  any separate merge or staging-deployment authorization.

## Owner setup UX — local candidate, 2026-11-05

- Task `CLB-owner-setup-ux`, user-authorized technical label, no new card.
  Verdict **PARTIAL_BLOCKED**: local UX and regression protection implemented;
  the original staging duplicate-image incident has no saved-data/rendering
  attribution without separately authorized read-only evidence.
- Isolated worktree `/Users/maksimmartynov/.codex/worktrees/owner-setup-ux/clubs_bot`,
  detached HEAD/base/fetched `origin/main`
  `46db7930f951ff115426d66576731089d75ffc75`; `PROJECT_IDENTITY_OK`.
  Other worktrees and pre-existing edits are preserved. No commit/publication.
- Hall sessions, images, tables and late reads/errors are fenced per hall.
  Matching saved plan hashes receive a separate data diagnostic. Table forms
  use explicit readable colors with scoped cabinet styles and club-wide number
  conflict explanations. Calendar previews describe Friday's party opening
  Saturday 00:00 and closing Saturday 12:00 before save; reconciliation and
  booking-rule commands retain their contracts. HOLD/UNKNOWN/unavailable states
  have human explanations and keep safe preview-only behavior.
- Evidence: full frontend suite 289 PASS plus final affected 9 PASS (one new
  late-error case); 20 packaged Chromium/WebKit cases plus final affected 10
  PASS; 575 repository cases (10 existing skips), 63 fresh H2/PostgreSQL Ktor
  cases, final two-database hall recheck, and 7 domain calendar cases PASS.
  Full ordinary JVM/coverage gate: 1,447 cases, one existing skip, no failures.
  Detekt, fresh baseline-aware ktlint, TypeScript/ESLint, dist validation and
  installDist PASS. Final frozen-source evidence and qualifications:
  [handoff](owner-setup-ux.md), [digests](owner-setup-ux-evidence.json).
- V067–V073 and backend production source are unchanged. No stage/prod access,
  real data repair, publication, guest/staff/payment cutover, commit, push, PR,
  dispatch or deploy. Physical iPhone/Telegram execution remains unverified.
- Next: read-only reproduction of the original incident with affected hall
  identities and saved plan hash metadata, through separately authorized stage
  access or sanitized evidence supplied by the owner.

## Booking cutover fence — local candidate, 2026-11-04

- Verdict **BOOKING_CUTOVER_FENCE_READY** for the local mapped-club boundary.
- `PROJECT_IDENTITY_OK` on `codex/table-editor-ux` in
  `/private/tmp/clubs-table-editor-ux-20261103` at
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`.
- V073 starts empty and pins the exact same-club V070/V072 links.
  Only a test fixture enables a pair. Legacy DB writers and activation
  share the admission lock. Protected writers retain the club lock and
  V071 replay. Already committed active obligations block activation.
- Passed 79 targeted repository cases and 135 Ktor cases, including
  PostgreSQL 16 and H2 migration and direct BookingState checks.
  The final targeted recheck passed 26 repository cases and 10 Ktor cases.
- Runtime routing and private-club containment remain in place. The
  next local step is to prove a deployment drain for old processes and
  already-running in-memory writers before authorizing any guest cutover.

## Protected booking and table occupancy — local candidate, 2026-11-04

- Verdict **CANONICAL_BOOKING_OCCUPANCY_READY** for the protected writers.
- `PROJECT_IDENTITY_OK` on `codex/table-editor-ux` in
  `/private/tmp/clubs-table-editor-ux-20261103` at
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`.
- Protected HOLD and confirm reject an open session for the verified
  V070/V072 table and legacy UTC start under the shared club lock. A rejected
  confirm preserves the HOLD. V071 authorized replay stays read-only and
  returns its existing result.
- Passed 66 targeted repository tests on disposable H2 and PostgreSQL and
  74 Ktor tests. Independent PostgreSQL connections confirmed both lock
  orders, rollback and the direct legacy writer counterexample.
- Legacy HOLD and confirm still bypass the club and session check. Guest
  routes and staff writers remain disconnected from this protected contract.
  The next local step is a cutover boundary that excludes legacy writers for
  each enabled table and night.

## Canonical table availability — local candidate, 2026-11-04

- Verdict **CANONICAL_TABLE_AVAILABILITY_READY** for private preview reads.
- `PROJECT_IDENTITY_OK` on `codex/table-editor-ux` in
  `/private/tmp/clubs-table-editor-ux-20261103` at
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`.
- Private owner preview reads one snapshot of V070/V072, unexpired HOLDs,
  active bookings and open sessions. Unavailable and conflicting evidence
  are distinct. The map, list and detail card share the snapshot.
- All 26 targeted Ktor cases passed, including the disposable PostgreSQL
  and H2 availability, concurrency and tenant-boundary cases. TypeScript,
  ESLint, 277 Vitest and 16 mobile Chromium/WebKit checks passed.
- Staff grants and guest booking remain separate. Next local step is
  validating that protected HOLD and confirm reject an open table session
  under the shared lock before any guest rollout.

## Linked table sessions and deposits — local candidate, 2026-11-03

- Verdict **UNIFIED_TABLE_OPERATIONS_READY** for internal persistence.
- `PROJECT_IDENTITY_OK` on `codex/table-editor-ux` in
  `/private/tmp/clubs-table-editor-ux-20261103` at
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`.
- The internal adapter resolves V072 by client, club, hall and layout ID.
  It uses the verified V070 legacy UTC start for finance keys and writes
  only with an existing draft shift locked. Seating and its optional
  deposit, ledger and audit share one transaction. The existing ledger
  stores deposit adjustments and table session identity fences retries.
- Six H2 and ten PostgreSQL adapter cases passed. PostgreSQL blocked
  concurrent seats and both seat/close orders on separate connections.
  Eighteen legacy repository and 33 targeted Ktor tests passed.
- Legacy routes retain their private-club boundary. No staff endpoint is
  registered. The next local decision is the exact staff permission
  boundary for exposing the adapter, including occupancy reads.

## Unified physical tables — local candidate, 2026-11-03

- Verdict **UNIFIED_CLUB_TABLES_READY** for the private club cabinet.
- Worktree `/private/tmp/clubs-table-editor-ux-20261103`, branch
  `codex/table-editor-ux`, HEAD `9d4f54ce1da8796572e705af2bd16fee2392b5a5`.
  `PROJECT_IDENTITY_OK`. The cabinet uses the current hall editor and
  creates physical tables before plan placement.
- V072 gives each new layout row one same-club, inactive booking row.
  Database uniqueness and composite foreign keys guard identity and keep
  number and capacity synchronized. Batch creation and marker changes use
  current layout grants, the shared club lock, hall revision, durable command
  replay and audit. Booking values retain the existing decimal format.
- Historical layout and booking rows keep their original IDs and values.
  Their links remain unset. Clearing a marker affects placement only.
  The guest preview reports the saved link status and omits deposit amounts.
- The V071→V072 upgrade, concurrent cross-hall writes, revoke, idempotent
  replay and audit rollback passed in disposable H2 and PostgreSQL Ktor tests.
  Full JVM tests passed 1,431 with one existing skip. TypeScript, ESLint,
  276 Vitest cases and 16 mobile Chromium/WebKit cases passed.
- Guest operations remain disconnected. Table operations still need to
  resolve the explicit booking ID instead of using the legacy layout ID.
  Next local step is a separately authorized table-operations adapter
  against the saved link, including its session and deposit writers.

## Guest booking owner preview — local candidate, 2026-11-03

- Verdict **PARTIAL_BLOCKED** for guest checkout. DEC-018/B selects the
  existing DB/PostgreSQL lifecycle. DEC-009/C selects per-club payment policy
  with `NONE` for the first release. These decisions leave the guest route
  cutover and provider integration separate.
- Worktree `/private/tmp/clubs-table-editor-ux-20261103`, branch
  `codex/table-editor-ux`, HEAD `9d4f54ce1da8796572e705af2bd16fee2392b5a5`.
  `PROJECT_IDENTITY_OK`. The private club creator with current
  `client.club.read` opens **Гостевой предпросмотр** from the club profile.
  The screen reads saved nights, verifies V070, reads the layout and displays
  the saved arrival rule. Table selection and guest count are visual drafts.
  A matching layout ID or number yields no booking-table authority.
- Disposable H2 and PostgreSQL passed four preview Ktor cases. The broader
  targeted runs passed 57 application tests and 38 core-data tests,
  including private-club containment and the existing V071 concurrency and
  replay cases. Full JVM tests passed 1,427 with one existing skip. TypeScript,
  ESLint, 276 Vitest cases and 16 mobile Chromium/WebKit cases passed.
  Focused review, Detekt, ktlint, coverage, strict dependency verification,
  logs policy and the Mini App dist validator passed.
- Proposed mapping for owner approval: an explicit, audited, versioned,
  same-club link between existing `hall_tables.id` and `tables.id`.
  Start with one-to-one uniqueness and restrictive foreign keys. A link
  carries the club and hall keys needed to enforce both parents. Keep legacy
  booking/table IDs intact. Refuse missing or conflicting links. Verify
  capacity, price units and active state using authoritative DB table data
  under the shared club lock before availability or HOLD.
- V071 retains cabinet authorization. Guest identity, published-club
  authorization, application of saved booking rules to the command and
  access to the guest's durable booking history need a separate contract.
  QR, payment provider, guest runtime, finance, check-in and Telegram are
  outside this slice. Next local step is owner approval of the explicit
  table mapping contract.

## Protected night check-in and visit — local candidate, 2026-11-03

- Verdict **NIGHT_CHECKIN_CONTRACT_READY** for manual Host admission of a DB
  booking with a known guest in a mapped private club. Registered worktree
  `/private/tmp/clubs-table-editor-ux-20261103`, branch
  `codex/table-editor-ux`, HEAD `9d4f54ce1da8796572e705af2bd16fee2392b5a5`,
  `PROJECT_IDENTITY_OK`.
- Fresh club-scoped Host authority and exact `client.club.read` precede the
  event and booking locks. The command checks the unique V070 link, the
  scheduled night and both UTC boundaries under the shared club lock.
  Seat, check-in, visit and success audit commit together. Replay uses the
  existing audit and visit IDs. The original event ID and legacy visit
  timestamp stay intact. The schema remains V071.
- Disposable PostgreSQL tests used independent actor backend PIDs and a
  separate observer to verify both calendar orders, club-before-child locking,
  visit visibility, and concurrent admission for the same guest. They also
  covered midnight, DST overlap, ambiguous or stale links, revocation and
  forced failures during visit and audit writes. H2 covered replay after
  closure, exact time boundaries and historical partial admission.
- 49 targeted core-data tests and 74 app-bot checks passed. The full JVM
  run passed 1,425 tests with one existing skip. Focused review covered
  lock order, scope, timestamp precision, replay and rollback.
  Detekt, ktlint, coverage, dependency verification, log policy and
  installDist passed. The installed JARs contain all ten V067–V071 migration
  files and the incoming Mini App dist byte for byte.
- Both registered check-in families, DI, QR and Telegram retain their prior
  wiring. Reward delivery, the other check-in family, guest-list admissions,
  finance/table and A3 writers remain separate cutover work. DEC-009 and
  DEC-018 remain open. Next local step is a two-connection PostgreSQL proof
  for the finance shift writer against the calendar's club lock.

## Protected night HOLD and confirm — local candidate, 2026-11-03

- Verdict **NIGHT_HOLD_CONTRACT_READY** for the disconnected local path.
  Focused review covered lock order, post-lock validation, grant revocation,
  replay and rollback.
- Registered worktree `/private/tmp/clubs-table-editor-ux-20261103`, HEAD
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`, `PROJECT_IDENTITY_OK`.
- Explicit core-data methods use fresh cabinet grants, client and club
  locks, exact canonical and legacy windows, and the existing slot lock.
  Confirm preserves the original HOLD on rejection or rollback.
- V071 adds durable scoped command results. An expired HOLD key cannot
  create another HOLD. Confirm returns the existing booking after consuming
  the original HOLD. H2 drops the superseded V1 status check and keeps V7.
- Existing guest routing and DI still use the legacy methods. Other
  writers and future guest authorization remain outside the protected path.
  DEC-009 and DEC-018 remain open. The next local step is a two-connection
  check-in and visit writer proof against the same club lock.
- Disposable PostgreSQL and H2 passed all 24 targeted core-data tests,
  including the three previously failing probes. All 67 relevant Ktor
  tests passed. The full JVM run passed 1,421 tests with one existing skip.
  Detekt, ktlint, coverage, dependency graph, log policy and installDist
  passed. Both packaged V071 migrations and the incoming Mini App bytes
  match their sources. All eight V067–V070 migration files match incoming
  hashes. Stage, guest integration and process-level rollout remain unverified.

## Night lock concurrency — local evidence, 2026-11-03

- Verdict **NIGHT_LOCK_CONTRACT_GAP**. Registered worktree
  `/private/tmp/clubs-table-editor-ux-20261103`, HEAD
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`, `PROJECT_IDENTITY_OK`.
- `NightLockConcurrencyPostgresIT` passed seven observations on disposable
  PostgreSQL 16. Two actor backend PIDs and a separate observer verified
  blocking edges with `pg_blocking_pids`. HOLD and calendar can proceed
  independently. Confirm can wait at the booking INSERT while calendar owns
  the club lock. The existing event guard protects the old interval in
  both orders, and V070 links and calendar writes serialize.
- The strict probes ran with `CLUBS_VERIFY_NIGHT_LOCK_CONTRACT=1` and
  `:core-data:test --rerun -PrunIT=true --tests '*NightLockConcurrencyPostgresIT'`.
  All three
  failed as observed. An injected legacy event after calendar commit lets
  the repository accept a closed or retimed slot. Replaying a HOLD key after
  expiry cleanup inserts a new row. These probes share a synthetic mapped
  club and exercise repositories directly.
- Focused review, `detektTest`, `ktlintTestSourceSetCheck` and
  `git diff --check` passed. The full JVM suite was outside this test-only slice.
- Production code, V067–V070 and the five incoming local blocks remain
  intact. Guest routing retains its legacy club containment. DEC-009 and
  DEC-018 remain open. Next local step: add the shared club lock, post-lock
  validation and durable replay to a disabled integration path for DB
  HOLD/confirm, and use the strict probes as acceptance tests.

## Canonical night event links — local candidate, 2026-11-03

- Verdict **CANONICAL_NIGHT_LINKS_READY**. Focused review covered same-club
  foreign keys, exact interval matching, tenant grants, the lock order,
  replay and rollback.
- DEC-008 C compatibility slice in
  `/private/tmp/clubs-table-editor-ux-20261103`, branch `codex/table-editor-ux`,
  HEAD `9d4f54ce1da8796572e705af2bd16fee2392b5a5`, `PROJECT_IDENTITY_OK`.
- V070 adds a same-club, one-to-one bridge with restrictive foreign keys and
  the verified legacy UTC window. The private client API classifies candidates
  and accepts an explicit, versioned link using current calendar grants.
  Calendar, link, audit and replay use the existing transaction patterns.
- A linked interval is frozen even if the legacy event drifts. Guest readers
  and writers retain their existing keys and behavior.
- 18 new Ktor cases and 38 prior calendar and booking-rule regressions
  passed across disposable H2 and PostgreSQL 16. A V069 fixture verified
  Flyway upgrade and continued legacy event reads and HOLD writes with an
  empty link table. The full JVM suite passed 1,418 tests with one existing
  skip. Detekt, ktlint, coverage, dependency graph and logs policy passed.
  The installed JARs contain V070 and the incoming Mini App dist byte for byte.
  All six V067–V069 migration files and the table editor match incoming hashes.
- Stage and mixed-version runtime remain unverified. DEC-009 and DEC-018
  remain open. The next local step is to prove the shared DB HOLD/confirm
  and calendar lock in two-connection tests before enabling any guest path.

## Canonical operational nights — local candidate, 2026-11-03

- Verdict **CANONICAL_NIGHTS_READY**. Focused review covered date and DST
  semantics, tenant grants, stable identity, legacy dependency checks,
  cancellation, replay and atomic rollback.
- Owner accepted DEC-008 option C. Worktree
  `/private/tmp/clubs-table-editor-ux-20261103`, branch `codex/table-editor-ux`,
  HEAD `9d4f54ce1da8796572e705af2bd16fee2392b5a5`, `PROJECT_IDENTITY_OK`.
  Previous local editor, calendar and booking rules are retained.
- V069 stores the opening offset on existing rules. Tuesday can open Wednesday
  at 00:00 and close Wednesday at 08:00. The shared schedule resolves the
  actual wall dates using the club's IANA zone. Legacy V067 and V068 are unchanged.
- The cabinet registry assigns one immutable ID per club and business date.
  Calendar save and explicit sync reconcile 56 business dates, future dated
  rules and existing future nights. GET has no materialization side effect.
  Cancelled rows retain the ID and last interval. Safe reopening uses the same
  ID. Before and after values are audited in the same transaction.
- Legacy `events` are already served by guest/booking readers and include
  cascade or set-null foreign keys. Finance and visits can be keyed by a
  timestamp independently of any event. V069 keeps those records separate.
  Event or slot windows and operational timestamps that intersect the
  business date or actual interval fail closed with a dated conflict.
  Started nights are frozen. Explicit calendar writes remain limited to
  private clubs with exact client grants.
- Targeted checks passed 16 canonical-night Ktor cases and 22 calendar and
  booking-rules Ktor regressions across disposable H2 and PostgreSQL 16.
  Ten domain tests cover overnight ordering, DST and booking-rules behavior.
  Full JVM checks finished with 1,409 passes and one existing skip. Detekt,
  ktlint, coverage, dependency graph and logs policy passed. The first logs
  assertion failure did not reproduce in subsequent runs. JaCoCo still
  reports the known refund/cancel class mismatch warnings.
- TypeScript, ESLint, 274 Vitest tests, 14 mobile Chromium/WebKit scenarios,
  10 packaged onboarding scenarios and the Mini App dist validator passed.
  The installed JARs match the tested Mini App dist and both V069 files.
  Five table editor files and the four V067/V068 files match the incoming bytes.
- DEC-009 and DEC-018 remain open. No guest integration, legacy adoption,
  production migration, real booking operation or external publication
  was performed. Next local step: design the legacy-reference mapping and
  writer lock contract before any guest cutover.

## Client booking rules — local candidate, 2026-11-03

- Verdict **CLIENT_BOOKING_RULES_READY**. Focused review covered tenant and
  creator authority, calendar reuse, rule ordering, retry and migration.
- Scope includes the private cabinet settings and preview for ONB-005, CAL-005,
  BKG-006 and HOLD-001–004. Registered worktree
  `/private/tmp/clubs-table-editor-ux-20261103`, branch `codex/table-editor-ux`,
  HEAD `9d4f54ce1da8796572e705af2bd16fee2392b5a5`, `PROJECT_IDENTITY_OK`.
- Open the club profile and select **Правила бронирования**. The exact
  `client.club.read` grant permits viewing. Editing requires the exact
  `client.club.booking_rules.write` grant. V068 stores club settings against
  the tenant mapping and bootstraps only eligible creators with active prior
  grants. Membership restoration leaves the booking rules grant revoked.
- The cabinet starts with a cut-off 120 minutes before closing and 30 minutes
  of retention after the guest's stated arrival. Arrival and preliminary HOLD
  stay unset until the owner enters values. Legacy availability uses a cut-off
  60 minutes before opening and arrival 120 minutes after opening capped at
  closing. A3 defaults to a 10-minute HOLD and an arrival window from 15 minutes
  before to 45 minutes after opening. Legacy and promoter-template HOLDs use
  7 and 15 minutes respectively. Secured DB HOLD requires a positive TTL in
  the request, and DB confirmation persists no arrival deadline.
- The cabinet expresses the arrival deadline as elapsed minutes after opening.
  The server projects saved rules onto the existing calendar's upcoming nights
  and flags time ordering conflicts. The cabinet accepts minute offsets from
  0 to 1,440 and a positive HOLD up to 1,440 minutes. These bounds and the
  displayed instants apply to the cabinet. V067 migrations remain byte-identical.
- Saves use the shared client lock, optimistic version, durable command replay
  and atomic audit. A conflict keeps edited fields until the owner reviews the
  current version. An unknown result keeps the original command and key.
- Full JVM suite passed with 1,401 successes and one existing skip. Targeted
  verification passed all 10 new Ktor scenarios across H2 and PostgreSQL 16,
  12 calendar regressions and 3 domain scenarios. Detekt, ktlint, coverage,
  dependency graph, logs policy and secret scan passed. JaCoCo reported the
  existing refund/cancel class mismatch warnings.
- Frontend verification passed 273 Vitest tests, TypeScript, ESLint, 14 mobile
  Chromium/WebKit scenarios and 10 packaged onboarding scenarios. The installed
  JAR resources match the validated Mini App dist. Real Telegram, remote CI and
  deployed runtime remain unverified. The five incoming table editor files and
  both V067 migrations match their baseline hashes.
- [DEC-008, DEC-009 and DEC-018](../product/OPEN_DECISIONS.md#dec-008--canonical-operational-night-definition)
  remain open. Guest runtime activation, cross-club defaults for arrival and
  HOLD, and the resulting booking lifecycle are pending those decisions.
  The next local step is to record DEC-008 before planning runtime integration.

## Client club calendar — local candidate, 2026-11-03

- Verdict: **CLIENT_CALENDAR_READY**, local only. Focused review checked exact
  tenant authority, retry/replay, conflicts, DST, migration and packaging.
- Scope: private cabinet calendar for CAL-001–CAL-003 and ONB-003; guest CAL-004
  remains separate. Registered worktree `/private/tmp/clubs-table-editor-ux-20261103`,
  branch `codex/table-editor-ux`, HEAD/local `origin/main`
  `9d4f54ce1da8796572e705af2bd16fee2392b5a5`; `PROJECT_IDENTITY_OK`. The five
  incoming `TABLE_EDITOR_UX_READY` source/test files retain their original hashes.
- Path: client cabinet → club profile → **Календарь клуба**. Weekly rules, dated
  changes and holidays persist in `club_hours`, `club_exceptions` and
  `club_holidays`. Paired V067 adds the calendar version, an explicit next-day
  flag and exact `client.club.calendar.write`; existing rules keep inferred
  overnight semantics. Bootstrap is limited to eligible confirmed private-club
  owners with current grants. Read requires `client.club.read` and current client
  membership; mutations also require the new exact grant.
- Save checks the version and saved timezone under the client lock. Rule changes,
  audit and durable command record commit together. A conflict retains the draft;
  the owner can reapply changed days/dates to the latest version. An unknown
  result is retried with the original payload and idempotency key.
- The server preview preserves the date on which the night starts, uses the
  club's stored IANA zone, gives date changes precedence over holidays and weekly
  rules, and includes nights still in progress. DST gaps shift forward; overlaps
  use the earlier offset. Collapsed intervals appear as warnings. The cabinet
  keeps one preview item per business date and does not materialize events.
- Local evidence: all 12 calendar Ktor/JDBC cases passed on disposable H2
  and PostgreSQL 16, including fresh and 66→67 migrations, app restart/replay,
  audit rollback, races and tenant isolation. Full JVM suite with integrations:
  1,661 passed, 11 existing skips, zero failures. Detekt, ktlint, coverage,
  production dependency graph, logs policy and secret scan passed. JaCoCo
  reported class/execution-data mismatch warnings for refund/cancel DTOs.
- Frontend: 271 Vitest tests, TypeScript, ESLint, Vite and dist validation;
  12 packaged mobile Chromium/WebKit and 10 packaged onboarding scenarios.
  Installed JAR's React entry and assets match the tested dist byte for byte.
- [DEC-008](../product/OPEN_DECISIONS.md#dec-008--canonical-operational-night-definition)
  still gates the guest cutover. No public guest availability, club publication,
  booking, HOLD or notification changes. Real Telegram devices, remote CI and
  deployed environments are unverified. No commit or publication performed.
  Next step: continue the next agreed local block in this worktree.

## Owner UX and saved map preview — local candidate, 2026-11-02

- Scope: direct owner instruction, no new card/decision ID. Exact base/HEAD
  `ab8bfaa6bbb80c1fd5fa6c91ffdb2ca12ba7e729`, branch `codex/owner-ux-map`, isolated
  local copy `/private/tmp/clubs-owner-ux-map-20261102`, origin `koteev-m/clubs_bot`.
  The original checkout remains on `e83f80609b7e1534043c7d05a399ff05524223f5` with
  its pre-existing `AGENTS.md`/checkpoint edits; existing copies were preserved.
- Result: three real platform sections, truthful organization/user/publication
  statuses and permission labels, mobile viewport/safe-area navigation and Back,
  direct single-club entry with organization path, reversible empty-client archive,
  saved-table interactive read-only preview (44px markers, contain coordinates,
  100–300% zoom/list/card). Canonical layout storage/API reused; no guest API,
  booking/HOLD, club publication, Managed Bots, payments, calendar or staff setup.
- Archive contract: independent archived_at/lifecycle_version; exact owner only;
  no club mappings, active memberships/grants or live invitations; client row lock,
  expected version, durable idempotency and atomic audit. Restore changes only the
  organization archive state. History is retained. Paired V066 preserves existing
  rows. [Accepted scope](../product/PRODUCT_SPEC.md#owner-ux-and-map),
  [bounded source wiring](../product/AS_BUILT.md).
- Verified frontend: all Vitest 268/268; TypeScript and zero-warning ESLint; build
  and Mini App dist validator. Packaged mobile Chromium/WebKit: owner 6/6 and map
  2/2; existing owner WebKit 8/8; existing packaged onboarding WebKit 10/10 (8
  unchanged scenarios plus 2 affected rechecks). Scroll, 320/390/430px widths,
  540/620/844px heights, simulated Telegram resize/Back and safe-area, Browser
  Back/Forward, table image/tap/zoom/coordinates/reentry and access-loss checked.
- Verification errors corrected: archive/navigation test mocks updated for their
  actual endpoints; same-document preview reentry explicitly reloads the fixture;
  old onboarding assertions now expect direct single-club entry and inspect the
  real .po-main scroll container. No test/gate suppression. pnpm frozen install
  reused exact lockfile; an ignored esbuild lifecycle script was not approved or
  configured, and installed binary successfully built the app. Dependency bytes
  and lockfile unchanged. Build retains existing size/Browserslist warnings.
- Verified backend: H2 onboarding repository 81/81, PostgreSQL16 repository
  88/88; Ktor exact-owner auth 15/15, real JDBC routes H2 7/7 and PostgreSQL 7/7;
  fresh/65→66 migration preservation, audit rollback, version/idempotency and
  claim/reissue/member-restore/club-create races PASS. Updated context fixtures:
  H2 10/10, read-boundary 4/4, PostgreSQL 16/16, affected static PASS. Historical
  V061 schema/metadata/constraint checks are retained; only current read scenarios
  explicitly migrate before their snapshots. No missing-column failure is waived.
- Verdict: **OWNER_UX_AND_MAP_READY**. Final command
  `./gradlew test detektGate ktlintCheck coverageGate verifyResolvedProductionDependencyGraph :app-bot:installDist :app-bot:checkLogsPolicy --no-build-cache --continue`
  PASS, exit 0, 1m 3s. JVM XML totals: **1381 tests, 0 failures/errors, 1 existing
  disabled GuestFlowStartTest**; no new skip. Full ktlint, detekt report-integrity,
  coverage, resolved production dependencies, logs policy and distribution gates
  passed. Packaged app-bot.jar React entry and every asset equal final dist bytes.
  Initial stale absolute-path cache reports and the corrected fixture failures
  remain in evidence; no source formatting, baseline or gate was relaxed for them.
  Focused independent review found no blocking authority/data/mobile findings;
  active-tab duplicate history entry was fixed and rechecked. Production manifest
  SHA-256 at review: `54bde043cd8884a6f0d7b0500eca1e36311e36c2596b70a79c508521de2233f2`.
- Device/runtime boundary: real iPhone/Telegram app, deployed revision, shared DB
  migrations and stage/prod remain unverified. No commit, push, PR, merge, dispatch,
  deploy, SSH, real-data SQL, Telegram or server-secret change is authorized or done.
- Changed surfaces: owner routes and client context/onboarding repositories;
  new ClientLifecycleOperations and paired V066; client PlatformOnboarding,
  ClientAccess, ClubProfile, OnboardingShared, API types/errors; owner screens/CSS;
  ClubLayout, ClubHallsScreen, HallEditorScreen, HallPlanStage and new HallPlanViewer;
  focused H2/PG/Ktor/frontend/browser tests/configs, rebuilt Mini App dist and these
  product/checkpoint docs. Full path/hash inventory and complete candidate patch:
  `/private/tmp/owner-ux-evidence/`; detailed DB XML remains under
  `/private/tmp/owner-ux-backend-resolved/`, `/private/tmp/owner-ux-backend-pg/` and
  `/private/tmp/owner-ux-client-context-final/`. Task-owned PostgreSQL was removed
  only after its exact name/ownership-label verification; no other container touched.
- Local Draft PR candidate is ready; nothing is committed or published.
  One next step: separately authorize Draft PR publication from this exact candidate.

## PR #559 Lint: visudo provider compatibility — local, 2026-10-31

- **Publication continuation; full local selfcheck UNVERIFIED**. Test-only fix on PR head
  `5757a687d14cec1b255865835d3b3e21db6660d6`, branch
  `codex/fix-lint-visudo-provider`, worktree `/private/tmp/clubs-lint-visudo-fix`.
  `CLB-lint-visudo-provider` is a descriptive label, not a new card. Identity guard
  PASS; active foreign instructions = 0. Both prepared files matched their evidence.
  The owner now authorizes one commit and one ordinary fast-forward push into the
  existing Draft PR #559; no new PR, force push, manual Actions or server actions.
- [Failed Lint run](https://github.com/koteev-m/clubs_bot/actions/runs/41210175191):
  Ubuntu 26.04 default visudo-rs rejects the unchanged IPv4 host restriction.
  The repository's stage contract targets original sudo >=1.9.15p5. Ubuntu retains
  [original .ws utilities](https://ubuntu.com/server/docs/how-to/security/user-management/#sudo-rs).
  The test now prefers absolute `/usr/sbin/visudo.ws`, with the existing path as
  fallback only when .ws is absent; a parser failure never triggers fallback.
- Disposable offline amd64 reproduction: Ubuntu 26.04 visudo-rs 0.2.13 returns 1
  for the original fixture; visudo.ws 1.9.17p2 parses the same bytes successfully.
  Corrected module: 24/24 PASS on macOS, Ubuntu 26.04 and Ubuntu 24.04 with original
  sudo 1.9.15p5. Added 3 provider-selection cases, failure propagation and 10 exact
  policy mutations (host/runas/SETENV/digest/command/arguments/extra grant) refused
  before syntax parsing. Existing 12 workflow mutations still pass. No new skips.
- Source review, AST and diff checks PASS. Production sudoers/template/wrapper,
  digest, NOPASSWD/NOSETENV/no-arguments, host restriction, workflow/selfcheck gates,
  follow-redirects and Mini App source/dist are unchanged. Installed stage policy
  and provider were not inspected: SSH and real-server actions are forbidden.
- Full `selfcheck-quality-gates.sh --ci-delegated-release-state-and-corrected-stage`
  did not pass locally: the unchanged secret-scanner Docker regressions fail before
  this module (`unrecognized warning` on Darwin; read-only Git-history mount
  verification in nested Docker). Earlier minimal-container attempts also lacked
  executable temp storage/Docker CLI. These are retained environment failures,
  not waived checks; no parser/guard was changed to accept them.
- Evidence: `/private/tmp/clubs-lint-visudo-evidence/` (provider matrix, three test
  logs, full selfcheck attempts, focused review and final diff). Only this checkpoint
  and `scripts/tests/test_stage_apt_metadata_refresh.py` form this commit. Test bytes
  remain identical to the 24/24 evidence; the only new delta is this checkpoint.
  Publication identities are recorded in `/private/tmp/clubs-lint-visudo-publication/`.
- The owner delegates final full selfcheck verification to ordinary automatic PR CI
  without any gate waiver. It remains UNVERIFIED locally and is not claimed PASS.
  Next step after push: check completed CI for the exact updated PR head.

## follow-redirects security fix — local, 2026-10-31

### Publication continuation

- Пользователь разрешил один commit, один ordinary push без force и один Draft PR
  в `main`; merge, rerun/dispatch, deploy, credentials и реальные данные запрещены.
  Ниже сохранён snapshot завершённой local-only реализации.
- Publication preflight: live main равен базе ниже, оба исходных файла/hash совпали
  с `SECURITY_DEPENDENCY_FIX_READY`. Lockfile и dependency graph не меняются;
  новая дельта — только эта запись. Прежние проверки переиспользуются для тех же bytes.
- Commit/remote head/PR и единичный начальный CI snapshot фиксируются в итоговом
  handoff `/private/tmp/clubs-follow-redirects-publication/handoff.json`.
  Следующий шаг после Draft PR — проверить завершённые checks его точного commit.

### Local verification snapshot

- **SECURITY_DEPENDENCY_FIX_READY**, uncommitted. Новая задача без CLB ID;
  `CLB-follow-redirects-security` — descriptive identity label. Live main/base/HEAD:
  `196e3c7562a25b37ede4b0512847a8435a3bfe81` (merge #558).
  Worktree `/private/tmp/clubs-follow-redirects-fix`, branch
  `codex/fix-follow-redirects-116689`. Root/frontend identity guards PASS,
  active foreign instructions = 0; остальные 29 рабочих копий сохранены.
- Root cause: [Security Scan run 41160017775](https://github.com/koteev-m/clubs_bot/actions/runs/41160017775)
  обнаруживает HIGH `CVE-2026-116689`: Axios 1.20.0 → locked follow-redirects 1.16.1.
  [Axios 1.20.0](https://github.com/axios/axios/blob/v1.20.0/package.json) допускает
  `^1.16.0`; patch 1.16.2 сохраняет Node >=4.0 и не добавляет dependencies.
- Diff: четыре строки `miniapp/pnpm-lock.yaml` (version, edge, snapshot, npm SHA512)
  и только этот checkpoint. Focused structural review всех 488 packages/snapshots:
  importers, Axios 1.20.0 и остальные зависимости неизменны. Source, dist,
  migrations, workflow/ignore/severity/exit-code и прочие gates не меняются.
- Isolated pnpm 9.15.9 / Node 24.14.0: `install --frozen-lockfile` PASS;
  `run typecheck`, `run lint:ci`, `run build` PASS. Relevant frontend tests:
  **169/169, 16 files, без skips/failures**; loopback Axios redirect/limit/cancel
  compatibility PASS. pnpm 11 дал лишнюю peer/libc reserialization и
  `ERR_PNPM_IGNORED_BUILDS`; только его task-created artifacts убраны, global и
  repository build policies не менялись. Details/logs сохранены в evidence.
- 5/5 dist files побайтово равны main. Bounded `:app-bot:processResources --offline`
  PASS, exit 0, 7.294 s, cleanup verified. Оба packaged Mini App validators PASS;
  dist/resources hashes совпали. Существующие warnings не подавлялись.
- Trivy **0.69.3**, image
  `sha256:bcc376de8d77cfe086a917230e818dc9f8528e3c852f7b1aff648949b6258d1c`,
  адресный `fs --scanners vuln --severity HIGH,CRITICAL --exit-code 1`, неизменный
  `.trivyignore`: original lockfile — ровно эта CVE/HIGH, exit 1; final minimal
  lockfile на той же БД от 2026-10-31 — **0 findings, exit 0**. Inventory подтверждает
  Axios 1.20.0 / follow-redirects 1.16.2; это не новый hosted CI result.
- Evidence `/private/tmp/clubs-follow-redirects-evidence/`: registry metadata,
  graph/review, command logs, test JSON, Trivy before/final, bounded packaging.
  JVM/DB suites не запускались: серверный код/migrations неизменны. Hosted full CI
  и Stage/prod не проверялись. Разрешены только local fix/tests/checks; commit,
  push, PR, merge, rerun/dispatch, deploy и реальные данные не затрагивались.
- Следующий шаг: отдельно разрешённый небольшой Draft PR по двум файлам.

## Client cabinet «Залы и столы» — local, 2026-10-31

### Publication continuation

- Пользователь разрешил один полный commit, один обычный push и один Draft PR в
  `main`. Merge, workflow rerun/dispatch, deploy, реальные данные, Telegram,
  secrets и GitHub Environment не разрешены. Local-only permissions ниже
  относятся к завершённому этапу реализации.
- Live `origin/main` и HEAD/base по-прежнему
  `dbdbd2987298178ea22c06d8fe26302d1668ddec`; remote feature branch отсутствует.
  `PROJECT_IDENTITY_OK`, active foreign instructions = 0. Все 50 paths/hashes и
  digest полного candidate совпали с `LOCAL_LAYOUT_READY`; production, tests,
  migrations и dist не меняются. Новая дельта — только публикационная запись в
  этом checkpoint и техническом отчёте, включая уточнение лимита имени зала.
- Предыдущие проверки переиспользуются для идентичных bytes. Адресные publication
  review/checks и commit/remote head/Draft PR/initial CI фиксируются отдельно в
  `/private/tmp/clubs-layout-publication/` и итоговом handoff. Остальные worktrees
  сохраняются; CI completion и runtime не предполагаются.
- Следующий шаг после подачи Draft PR — проверить завершённые CI checks точного
  опубликованного commit; никаких rerun/dispatch/deploy автоматически.

- Новая задача без выделенного CLB/DEC ID; `CLB-client-club-layout` — descriptive
  identity label. Live main подтверждён как `dbdbd2987298178ea22c06d8fe26302d1668ddec`.
  Изолированный worktree `/private/tmp/clubs-layout-worktree`, branch
  `codex/client-club-layout`, HEAD/base тот же; изменения uncommitted. Root и
  frontend identity guards PASS, active foreign instructions = 0. Primary checkout
  с чужими изменениями AGENTS/checkpoint не редактировался.
- Локальный раздел реализован: `mode=cabinet` → «Мои заведения» → клуб → «Залы и
  столы». Name-only halls, PNG/JPEG, table number/name/capacity, drag/persist/reopen;
  существующий editor/geometry/storage, отдельные exact read/layout.write,
  атомарные creator grants в обоих путях, paired V065 creator-only bootstrap.
  Legacy containment и unmapped boundaries сохранены.
- Evidence: обычный JVM набор 1367 tests / 0 failures-errors / 1 existing disabled;
  full core IT 474 / 0 / 10 existing conditional native-support skips; app IT
  1025 / 0 / 0. После test-only LargeClass refactor — H2 69/69, PostgreSQL 76/76,
  detektTest/ktlint PASS. Final unsliced ktlint 54 tasks PASS; final detektGate,
  coverageGate, production dependency graph, logs policy и installDist PASS
  (`quality-final`, exit 0, 100.968 s, owned cleanup verified).
- Frontend 257/257, TypeScript/ESLint/build PASS; final packaged JDBC layout
  Chromium + WebKit 2/2 PASS, prior onboarding regression 2/2 на каждом браузере.
  Dist/resources/installed JAR содержат те же 5 файлов, paired V065 в core JAR
  совпадают с source. Runtime Telegram/Stage этим не доказывается.
- Независимый focused review: открытых blocking findings нет. Исправлены ambiguity
  backfill/system audit, memory image IO, late response/blob cleanup, stale authority,
  Back/drag veto и terminal saving flag после write denial. Test synchronization,
  coroutine recovery assertion и local execution budgets исправлены без ослабления
  source gates/baselines; детали и прежние failures сохранены в
  [техническом отчёте](client-club-layout.md).
- Evidence root `/private/tmp/clubs-layout-evidence/`: complete module XML,
  source/review hash bindings, browser cohorts, packaging и bounded run records.
  Final secret-scan result и final candidate manifest сохраняются там отдельными
  artifacts после фиксации документации. Локальный outcome передаётся одним
  итоговым handoff; не является publication/runtime approval.
- Permissions: только local code/tests/docs и disposable resources. Ни commit,
  push, PR, merge, dispatch, deploy, real data, Telegram configuration, external
  secrets, ни публикация клуба не выполнялись. Unverified: hosted CI, real Telegram
  iOS/Android, Stage/prod и десять прежних opt-in native-support adapters.
- Один следующий шаг: отдельно разрешённая подготовка Draft PR по этому локальному
  diff; все обязательные CI gates сохраняются.

## Профиль заведения и контракт первого Managed Bot — 2026-10-31

### Publication continuation

- Пользователь разрешил ровно один commit, один обычный push и один Draft PR в
  `main` для существующего UX-пакета. Merge, dispatch/release, deploy/runtime,
  credentials и реализация Managed Bots не разрешены. Предыдущая local-only
  boundary ниже описывает предыдущий этап, а не это разрешение.
- Candidate `/private/tmp/clubs-profile-ux-managed`, planned branch
  `codex/club-profile-ux`; live remote main/base/HEAD подтвердились на
  `2ab62b042d3ca392733e52a1de15b0df7acce227`. Identity guard PASS,
  active foreign instructions = 0. Все 19 candidate paths/hashes совпали с
  `/private/tmp/clubs-profile-ux-evidence/final-files.json`; единственная новая
  дельта после evidence — эта запись о публикации. Product/source/test/dist bytes
  сохранены, обновление базы не требуется; посторонние worktrees не изменялись.
- Publication preflight: `git diff --check`, оба Mini App dist validators,
  5/5 packaged resource hashes, новые relative doc links, immutable concept source
  и scoped credential-pattern scan PASS. Focused review UX/client isolation/token
  exposure/API contracts: блокирующих findings нет; Managed Bots остаётся PROPOSED.
  Прежние Vitest/TypeScript/ESLint/browser/build результаты ниже переиспользованы
  для тех же bytes; suites повторно не запускались.
- Commit/remote head/PR identity и единичный CI snapshot фиксируются в итоговом
  handoff после публикации; CI completion не предполагается. Следующий шаг после
  подачи Draft PR — отдельно проверить завершённые checks его точного commit.

- **Verdict: `UX_FIX_READY` (local only).** Новая задача без выделенного CLB/DEC ID;
  `CLB-profile-ux-managed` — только descriptive identity-guard label. Live
  `git ls-remote origin refs/heads/main` подтвердил
  `2ab62b042d3ca392733e52a1de15b0df7acce227`. Новый detached worktree
  `/private/tmp/clubs-profile-ux-managed`, HEAD/base тот же, все изменения uncommitted.
  Primary `codex/clb91-native-adapter-experiment` с чужими AGENTS/checkpoint и прежние
  worktrees не изменялись. Guard `PROJECT_IDENTITY_OK`, active foreign instructions = 0.
- Runtime evidence **со слов владельца**: deploy `41088340173` SUCCESS, V064 применена;
  на iPhone создан private club и сохранены имя/описание. Нового runtime observation
  в этой задаче нет. Main equality не выдаётся за отдельную проверку Stage.
- UX: `ClubProfile.tsx` скрывает совпадающий регион/пустое помещение, отделяет имя
  организации от имени заведения, показывает читаемый сохранённый timezone/current
  offset и честное пояснение о неподключённом branded bot. Исправление IANA вынесено
  в дополнительный раздел с прежним PATCH/version/grants. Server API/БД не менялись.
  `profilePresentation.ts` используется также `NewClub.tsx`; нет Moscow-specific
  перевода, изменения city ID/region/timezone или device/default подстановки.
  Неразмеченные aliases имеющегося GeoNames не доказывают русский вариант; исходное
  название сохраняется, уже локализованные значения отображаются без подмены.
- `ClientAccess.tsx` возвращает в клиентское пространство профиля, заново читает
  список и показывает сохранённое club.name без закрытия Mini App. Общего кеша
  имён не обнаружено; client.name не переименовывается. Account switch, revoke,
  late responses и cross-client ограничения сохранены.
- Tests: relevant Vitest **76/76 PASS** (`src/modules/client`, `App.test.tsx`,
  `client-entry.test.ts`); TypeScript и full ESLint `--max-warnings 0` **PASS**.
  Production-dist Playwright **10/10 Chromium + 10/10 WebKit PASS**. После финального
  wording/native Back изменения — affected recheck **4/4 PASS** на двух браузерах.
  Проверены 390/320 px overflow, экранный/browser Back и SDK event
  `back_button_pressed` с отказом потерять unsaved input; это synthetic Telegram
  bridge/API fixtures, не реальный iPhone acceptance или серверный isolation test.
- Build/package: `pnpm run build`, validator для `miniapp/dist` и
  `app-bot/build/resources/main/webapp/app/react` **PASS**; 5 файлов побайтово равны.
  Bounded `:app-bot:processResources --offline` **PASS**, cleanup verified, 6.728 s;
  evidence `/private/tmp/clubs-profile-ux-evidence/gradle-resources-final/result.json`
  и `packaging.json`. Tracked dist обновлён. JVM/Postgres suites не запускались:
  серверный код не менялся. JAR/runtime не объявляются проверенными этой упаковкой.
- Verification issues resolved: sandbox DNS мешал frozen pnpm install, а `ps` —
  bounded runner; разрешённые повторные вызовы прошли. Ошибочный `--browser=all`
  включил отсутствующий Firefox (2 environment launch failures); исправленный
  selector Chromium/WebKit дал 4/4, Firefox вне заявленного scope. Существующие
  Browserslist age/chunk-size warnings сохранены, dependencies/gates не ослаблялись.
- Независимые scoped UX и contract reviews: существенных открытых findings нет.
  Исправлены legacy timezone wording, точность SDK dependency claim и явная
  межпроцессная generation/fence граница. Diff whitespace, новые локальные
  doc links/source paths и неизменность `CONCEPT_SOURCE.md` проверены.
- Часть B сохранена в [существующем направлении](../product/MANAGED_BOTS_DIRECTION.md#first-managed-bot-contract):
  отдельный manager + узкий adapter рекомендованы, **не приняты**. Pengrad 9.2.0
  действительно не имеет typed ManagedBotUpdated. Contract покрывает creator-bound
  intent, явное подтверждение конкретного bot/club, trusted ingress/initData/outbound,
  durable dedup, credentials, rotation/revoke, A/B/forged/restart tests и readiness.
  Owner continuity/reconciliation и SDK compatibility остаются непроверенными;
  live readiness требует согласования и отдельной Telegram acceptance.
- Permissions boundary: без commit/push/PR/merge/deploy, Telegram API mutations,
  BotFather, подключения ботов, credentials, Stage/prod/Caddy, публикации клуба,
  booking/рассылок. Единственный следующий шаг: владельцу принять ограниченный
  [контракт и перечисленные решения](../product/MANAGED_BOTS_DIRECTION.md#first-managed-bot-contract)
  для локальной реализации первого подключения с synthetic Telegram и disposable DB.

## Runtime Brotli repair — CVE-2026-111497, 2026-10-30

### Draft PR preparation continuation

- Same existing worktree and base `7ab13a72bbbe2755e4fd28f629c7e9c965b82769`;
  fresh live main read still matched. Branch `codex/fix-brotli-cve-2026-111497`.
  User authorized exactly one commit, ordinary push and separate Draft PR;
  no merge, rerun, manual Docker Publish or Stage/prod activity is authorized.
- Existing PR Docker Image workflow now builds exact PR head separately on
  native GitHub-hosted `ubuntu-24.04` (amd64) and `ubuntu-24.04-arm` (arm64).
  Public repository/native standard-runner eligibility was verified. Each leg
  loads its real image, checks architecture/revision, Brotli/OpenSSL pins,
  default and actual UID/GID, Java 21 and migration launchers, then runs pinned
  Trivy 0.69.3 against that image ID with unchanged HIGH/CRITICAL blocking policy.
  Per-architecture evidence is retained even on failure. No image is published.
- Matrix fail-fast is disabled; existing `build-and-push` check runs even after
  failure/cancellation and accepts only success of the matrix. Branch protection
  is unchanged and not claimed to have been reconfigured or independently audited.
  Capability validator permits only this exact native matrix; global runner,
  permissions, secret and publication restrictions remain enforced. Trivy action
  inventory increases from four to five for the new PR scan, without suppression.
- Preliminary YAML/capability validators, all extracted shell syntax, focused
  Trivy inventory validation, 15 workflow regressions and diff whitespace PASS.
  Addressed independent read-only review: no substantive findings. Dockerfile
  bytes and positive-control reports match the earlier verified hashes; no repeat
  old-image scan or local Java/multi-arch build. Hosted candidate builds/scans and
  all PR CI results remain pending. Publication identity/check snapshot will be
  recorded in the task handoff after the single authorized push and Draft PR.
- Next step after publication: separately inspect completed checks for the exact
  PR head, including both image architectures and the aggregate gate; do not merge.

### Initial local package verification

- Verdict: `BROTLI_FIX_REQUIRES_CI`. Local-only task, no numbered card allocated.
  Live GitHub main and isolated detached worktree base matched
  `7ab13a72bbbe2755e4fd28f629c7e9c965b82769` (PR #555 already merged).
  Worktree: `/private/tmp/clubs-brotli-cve-2026-111497`; evidence and CI commands:
  `/private/tmp/clubs-brotli-evidence/`. Primary dirty worktree was not edited.
  Project identity guard passed, including exact candidate base; active foreign instructions = 0.
- Root cause: pinned Noble runtime contains `libbrotli1=1.1.0-2build2`;
  the published image reused its runtime APT layer dated 2026-10-01, without a
  Brotli update/pin. Dockerfiles at `c0df96b` and `7ab13a7` are byte-identical.
  [Ubuntu USN-8956-1](https://ubuntu.com/security/notices/USN-8956-1) fixes Noble in
  `1.1.0-2ubuntu0.1`. Dockerfile now explicitly installs that exact version and
  asserts it with `dpkg-query`, invalidating the old APT-layer cache key.
- Sequential disposable runtime-base probes passed on linux/amd64 and linux/arm64,
  each limited to 1 CPU / 512 MiB / 300 seconds. Unmodified signed Ubuntu APT
  sources installed Brotli `1.1.0-2ubuntu0.1`, retained both OpenSSL pins
  `3.0.13-0ubuntu3.16`, Java `21.0.11`, and app UID/GID `10001:10001`.
  No broad upgrade. All other Dockerfile bytes, image bases, launchers,
  healthcheck, workflows, signature/SBOM/provenance and Trivy policy are unchanged.
- Trivy 0.69.3 (official archive checksum verified), fresh vulnerability DB
  `2026-10-30T07:16:25Z` and Java DB `2026-10-30T00:58:38Z`: read-only scans of
  both architectures of original digest
  `sha256:849af460f4efb80977c2ae1ef38294ad252523eea2830636fdd37654ddda8f6c`
  and previous Stage image digest
  `sha256:06beaacac0ee820ed125c8c23885d30968869700bebacdbbd7ffc56f3533af08`
  each exited 1 with exactly one unsuppressed HIGH: CVE-2026-111497 / libbrotli1
  `1.1.0-2build2`; no other unsuppressed HIGH/CRITICAL OS/Java findings.
  These are positive controls and published-image risk evidence, not live Stage observations.
- Dockerfile preservation check, Linux full static quiesced-deployment validator,
  workflow YAML/capability validators (32 files) and diff whitespace passed.
  The first macOS release-validator attempt failed on Bash 3.2 `coproc` syntax;
  Linux Bash resolved this environment limitation without source changes.
  Candidate full Docker builds, candidate Trivy scans and app HTTP smoke remain
  unverified; full JVM/PostgreSQL suites were deliberately not rerun.
- No commit/push/PR/merge, workflow dispatch/rerun, publication, SSH, credentials,
  live configuration or deployment changes. Prior permissions are not renewed.
  Existing Stage environment/trust/release/migration gates remain mandatory.
- Next owner action: review this two-file local diff and authorize a separate PR
  cycle with both-architecture non-publishing candidate validation before merge.

## Release continuation — CLB-simplified-onboarding, 2026-10-29

### Second PR CI correction — 2026-10-29

At head `3a086b158f14faa75f816fbce0e5132048d7567b`, Lint `40909059412`
(including required lint/release-state), Secret Scan `40909059206`, Security Scan
`40909059324`, SCA `40909059297`, static-check and PR image build passed. Coverage
`40909059334` and Build & Static `40909059197` still failed with heap exhaustion;
Tests `40909059313` and build `40909059225` were CANCELLED, Smoke remained pending.
Five bounded reads were used in that CI cycle; no aggregate PASS or merge is claimed.
Latest observed main remains `c0df96b520e4e1f6bfe97a27ce7b17546d694505`.

A single bounded 512 MiB app-bot diagnostic reproduced OOM; heap before cleanup was
521,952/524,288 KiB. Its private dump identified 183 H2 Database instances, all
closeDelay=-1, strongly owned by Engine.DATABASES. H2 classes/arrays contained
243,419,335 serialized payload bytes, not a retained-size calculation. Public synthetic
prefix attribution found four old fixture families responsible for 121 databases;
the new onboarding/client fixtures were absent. Heap contents were not uploaded.
The historical PID 84187 incident is not independently reconstructed by this new dump.

Test-only correction closes exact owned H2/Exposed resources after testApplication,
including setup failure, cancellation and a secondary legacy fixture. Existing SQL,
request bodies and expected outcomes are preserved. Two real fixture lifecycle tests
fail before/pass after; setup/cancellation tests preserve an independent control DB
and manager. Independent review's setup-failure registration finding was fixed and
re-reviewed; no open substantive findings. Six affected test files only; production,
build configuration, V064 and deployment workflows unchanged in this correction.
An unsuccessful forkEvery=20 experiment was removed and is not in the candidate.

Final bounded app-bot check at unchanged 512 MiB: 965/965 tests, detektTest,
ktlintCheck, jacocoTestReport and jacocoTestCoverageVerification PASS; controller exit0,
123.079 seconds, owned cleanup verified. Earlier focused 148/148 passed. Formatting
and fixture-class extraction satisfy the existing static gates without suppression.
Evidence `/private/tmp/clb-release-evidence/h2-cleanup-final-checks.json` and
`h2-full-app-after/`; broader Linux checks remain required on the next head SHA.
No merge, normal Docker Publish, stage dispatch, secrets or server changes occurred.

### First PR CI correction — 2026-10-29

PR [#555](https://github.com/koteev-m/clubs_bot/pull/555), initial ordinary push
`a37120632b11d07b21120cac17b36dc3838ce000`, tree
`cc8447b983cd6887410fb2283e051da94f9cd1f2`. Committed source/history Gitleaks PASS:
16,826,129 / 26,992,638 scanned bytes, 669 scanned commits, zero findings.
PR scope equals local candidate. Latest observed main remains `c0df96b520e4e1f6bfe97a27ce7b17546d694505`.

Initial CI identified two repairable problems: Lint `40905888042` selfcheck still
forbade the newly accepted exact historical fingerprint file and expected the old
scanner exit contract; Coverage `40905888221` and Build & Static `40905888038`
failed application tests with OOM (Coverage: 961 tests, 3 failures). A retained stack
allocates in Ktor DoubleReceive MemoryCache. RBAC needs replay only for JSON/form;
multipart uploads are single-pass. The correction excludes multipart from that cache,
preserves JSON/form replay, pins the four historical fingerprints in regressions and
updates the selfcheck's fake scanner preflight/failure contract without allowing PASS.

New Ktor live-stream cancellation regression fails before and passes after; six RBAC
and 24 upload/lifecycle/error cases PASS at the unchanged 512 MiB test heap. Affected
core-security detekt and final changed-file ktlint PASS; owned JVM cleanup verified.
Formatting-only failures were fixed; two unrelated formatter changes were restored
to exact HEAD bytes. Three new scanner integration/fingerprint cases and the actual
selfcheck fake-scanner block PASS without launching Gradle. Independent corrective
review reports no open substantive findings. The full cumulative heap-retention cause
and full Linux acceptance remain unproven until the next CI cycle.

At the fourth bounded status read of initial SHA, Secret Scan `40905887947`, Security
Scan `40905887969`, SCA `40905887965`, static-check `40905887956`, Commitlint
`40905887822`, CI Guard `40905887879`, Container Smoke `40905887810` and PR Docker
build `40905887981` passed. Tests `40905887872`, build `40905887991`, Smoke
`40905887880` and remaining Lint shards were still in progress; no aggregate success
is claimed. The optional dispatch-only amd64 prototype was skipped as configured.
Four of twelve allowed status reads were used for this initial cycle. No merge,
Docker Publish, stage dispatch, server operation, token or protected config change.

- Existing worktree, branch `codex/simplified-onboarding-release-20261029`, base/fetched
  main `c0df96b520e4e1f6bfe97a27ce7b17546d694505`. Identity preflight PASS; active
  clubs instructions, foreign=0. This bounded cycle explicitly authorizes ordinary
  commits/pushes, one PR/merge, normal image publication and one stage-only deployment;
  no production, credentials, direct server operations, force push or recovery.
- Independent authority/migration, multipart/frontend and Gradle/security reviews
  completed. One P2 fixed: legacy creation now compares immutable direct venue identity,
  so editing the current club timezone cannot bypass duplicate detection. Shared H2/PG
  regression fails before and passes after. No open substantive review findings; V064
  remains additive, V001–V063 and CONCEPT_SOURCE unchanged.
- New focused evidence `/private/tmp/clb-release-evidence/`: H2 onboarding 57/57 and
  PostgreSQL 16 onboarding 62/62 PASS, affected core-data detektMain/detektTest/ktlint
  PASS. Both successful Gradle invocations used the bounded supervisor and verified
  owned-process cleanup. One initial test filter selected no tests, then was corrected;
  an unsupported runIT CLI flag was rejected before JVM launch. No waived gates.
- Hash-based reuse audit confirms all other final implementation bytes unchanged,
  including V064/GeoNames/frontend/assets and Gradle/security remediation. Prior full
  JVM/IT/coverage/build/browser results are retained, not rerun. Hosted Linux CI and
  final committed-tree secret scan remain publication gates.
- Owner directly confirmed on 2026-10-29: around 18:30 MSK, `/start` received a new
  reply from @NightConcierge_Bot / 7696193761 and its Mini App opened after old-token
  revocations. This satisfies the fresh bot prerequisite, not new onboarding acceptance.
- Stage deployment improvements in the separate worktree are excluded. Protected
  stage approval/timer and release/shared-resource guards remain mandatory. No stage
  dispatch or runtime change has occurred in this continuation.
- Next step: publish the verified committed candidate and require all current PR CI
  results before merge; actual PR/main/image/deploy identities belong to later evidence.

## Current local remediation — CLB-simplified-onboarding, 2026-10-29

- **Onboarding: `ONBOARDING_PRESERVED`.** Original 68-path manifest: 66 implementation,
  test, V064, GeoNames and packaged-assets paths unchanged; only these two ops documents
  updated. Earlier functional acceptance remains recorded; no onboarding redesign or
  repeat PostgreSQL/Playwright/full JVM suite. Separate Stage deployment work untouched.
- **Gradle: `GRADLE_PROTECTION_VERIFIED_CAUSE_UNCONFIRMED`; cleanup
  `OWNED_EXPERIMENTS_CLEAN`.** Multipart/temp ownership, cancellation/fatal-error handling,
  streaming whole-request 413 and Vintage/test-application deadlines corrected. Small
  foreground supervisor isolates its daemon registry, tracks precise birth identity and
  live ancestry/group continuity, rejects uncertain ownership, limits time/logs/resources,
  diagnoses then TERM/KILLs only verified own processes. No global daemon stop.
- Controller **23/23 PASS**; real Ktor coverage **36 distinct cases PASS across focused
  runs** (34 upload/lifecycle/error-format plus final 2 error-handler cases). No claim
  that an earlier failed run passed: compilation/static and new-test expectation failures
  were fixed and checked. Final error-handler run exit 0 / 81.184 s; affected
  detektMain/detektTest/ktlint and compilation passed. Every protected invocation has
  verified cleanup. Original idle daemon 83051 remains with unchanged birth identity.
  Independent final supervisor/Kotlin review has no remaining blocking finding.
- GC retaining cause remains unknown. macOS final recheck→signal race, dead controller
  and never-observed detached/unmarked descendants remain explicit protection limits.
  Linux path reviewed but process regressions executed on macOS. Broad required
  test/IT/coverage/final packaging gates remain for controlled CI, not waived.
- **Historical credentials/Gitleaks: `SECURITY_GATE_READY`.** Exactly four commit-scoped
  fingerprints applied: one architectural false positive, two synthetic fixtures and
  old bot **8295829972** credential, privately matched and **`OWNER_ATTESTED_REVOKED`**
  by the owner's direct 2026-10-29 BotFather-Revoke report. No independent API verification.
  Rules unchanged. Wrapper now checks current source and full available history with
  verified RO Git common-dir access, positive coverage and fail-closed diagnostics.
  Existing Secret Scan workflow uses the wrapper and full checkout; CI cost grows with
  history instead of scanning one shallow merge commit.
- Wrapper **14 focused cases verified** (10 unit rechecked after the final diagnostic
  guard fix; four real Docker cases reused), pinned Gitleaks 8.28.0: candidate **1,526 files /
  16,806,872 scanned bytes / 0 findings**; history **668 scanned commits /
  26,024,672 bytes / 0 unaccounted findings** (1,216 reachable). Final documentation
  receives a current-source recheck; history reuse requires identical graph/config/pins.
- Additional owner-revoked display names: Night Concierge Test Bot, Dev Night Concierge
  Bot, Night Concierge Bot. Their IDs/connections are unconfirmed and may include the
  primary **@NightConcierge_Bot / 7696193761**. No successful post-revocation smoke is
  available; if its previous token was revoked, recovery requires separate authorization.
  No credential values were disclosed or changed; protected env, Telegram API and
  BotFather were not accessed here.
- Same detached HEAD `c0df96b520e4e1f6bfe97a27ce7b17546d694505` and existing worktree
  `/Users/maksimmartynov/.codex/worktrees/simplified-onboarding/clubs_bot`; identity guard
  PASS, active CLB instructions/foreign=0. Git history unchanged, no publication or
  Stage/prod/SSH/other-project action. Details, exact commands and evidence links:
  [simplified-client-onboarding.md](simplified-client-onboarding.md).
- **One next step:** authorize a controlled CI run of the mandatory full
  test/IT/coverage/build gates on the final candidate before publication.

## Earlier diagnostic continuation — CLB-simplified-onboarding, 2026-10-29

- **GRADLE: `CAUSE_NARROWED`. CREDENTIAL: `IDENTITY_UNCONFIRMED`, risk
  `CREDENTIAL_REMEDIATION_REQUIRED`. PROCESS CLEANUP: `NOT_RUN`.** Independent results,
  not one undifferentiated blocker. [Existing diagnostic](simplified-client-onboarding.md)
  now records the incident, classified findings and minimal proposed implementation scopes.
- Same worktree `/Users/maksimmartynov/.codex/worktrees/simplified-onboarding/clubs_bot`,
  detached HEAD `c0df96b520e4e1f6bfe97a27ce7b17546d694505`; correct repository-only guard
  PASS, CLB instructions/foreign=0. Previous external-data `--scope` error is acknowledged;
  no guard/instruction override. Incoming 68-path candidate manifest matched. Only this
  checkpoint and the existing diagnostic are edited; code/tests/V064/assets and separate
  Stage deployment work remain unchanged. A base SHA is not a hash of earlier loaded bytes.
- Owner dump SHA-256 matches `163b4476e089ad0ddaf19a1a07dafcac182a10ebc79335f0662dfa78c97bcfea`.
  GC threads accumulated 27,118 CPU-seconds; test worker awaited the oversized music
  upload's testApplication. Start-time/cwd/parent/daemon stream correlate it with the early
  OOM run, canceled after client disconnection at 12:01:09; later checks ran while the
  leftover worker lived. Exact worker argv/Xmx/Xms and retained allocation source are
  unknown. Later successful test runs did **not** prove all workers were cleaned up.
- Static review identified fatal Error→500 masking and incomplete multipart/temp/test
  cleanup paths in unchanged base code, but did not establish them as the GC root cause.
  Plan: narrow lifecycle/fatal-error fixes and regressions, Vintage-compatible deadline,
  independent ownership-aware invocation watchdog/diagnostics/worker reconciliation.
  No dependency upgrade or permanent heap increase is accepted as a proven fix.
- Security classification is recorded: one architectural false positive, two synthetic
  test values, one exposed Telegram credential with unverified identity/revocation.
  No confirmed public bot ID/username; do not assume NightConcierge_Bot. Exact first-three
  historical fingerprints and worktree/common-dir scanner fix are proposals only.
  Current candidate/base/history/hosted scan evidence reused with distinct scopes.
- No reproduction (0/2), Gradle/Java/Docker/browser tests, scanner rerun, process signal,
  credential change or publication. Read-only process metadata does not authorize cleanup
  of existing JVMs. Data-only evidence: `/private/tmp/clb-simplified-evidence/gradle-incident-evidence.json`.
  Documentation/whitespace/link and preservation checks are the applicable final gates.
- **One nearest owner action:** privately identify the historical credential's bot and
  provide only its public identity plus exact-credential revocation evidence, or separately
  authorize rotation after identification. No token should be sent in chat.

## Earlier local simplified onboarding — 2026-10-29

- **Verdict: `BLOCKED` — inherited repository history secret-scan findings.** Requested
  simplified flow is implemented and passes functional local acceptance; the full-history
  security gate is not waived. [Detailed handoff](simplified-client-onboarding.md) records
  exact scope, commands, source/data changes and the four redacted historical findings.
- New user-requested local task, no new CLB/DEC ID. Isolated managed worktree
  `/Users/maksimmartynov/.codex/worktrees/simplified-onboarding/clubs_bot`, detached
  HEAD/base/fresh origin/main `c0df96b520e4e1f6bfe97a27ce7b17546d694505`. Identity guard
  PASS, active foreign instructions = 0. Primary checkout and existing dirty Stage
  deployment work in `client-invitation-fix` remain separate and unedited.
- Owner-authorized DEC-041 AMEND replaces mandatory code exchange/per-club approval:
  invite with allowance 1 → one-action acceptance → direct private venue creation →
  second rejected → exact owner raises allowance to 2 → second created. Nullable
  existing-client limits, shared client lock, current-authority idempotency, legacy
  creation guard, immutable mappings and audit preserve safety/history. New paired
  V064 only; CONCEPT_SOURCE and prior migrations unchanged. Offline GeoNames selection
  supplies timezone; Main Mini App/menu code resolves signed server authority.
- Checks: full JVM 1,331 PASS + 1 existing disabled; full PostgreSQL/IT run 1,563 PASS
  + 11 documented skips (10 optional native adapters, 1 existing disabled), including
  onboarding H2 57/57 and PostgreSQL 62/62. detektGate, ktlintCheck, coverageGate,
  dependency graph, logs policy and installDist PASS. Frontend full 222/222 plus final
  affected CabinetEntry 10/10; TS/ESLint/build PASS. Final packaged browser 9/9 and real
  local JDBC browser 2/2 PASS. Independent reviews closed their findings.
- Secret scan: managed-worktree wrapper's zero-byte result rejected as verification
  error. Correctly mounted pinned scanner found four inherited history findings in
  668 commits; current complete source snapshot scan passes. No rule/allowlist/history
  change. Evidence `/private/tmp/clb-simplified-evidence/`; local evidence is not runtime.
- Unverified: actual Telegram menu/Main Mini App/device behavior, hosted CI, Stage
  migrations/runtime and coverage for a real customer's settlement. No commit/push/PR,
  merge, deploy, SSH, real Telegram/BotFather/Caddy or live data/config changes.
- **One next step:** review and adjudicate the four inherited secret-scan findings
  without publishing the local onboarding candidate.

## Current Managed Bots docs + invitation preparation — 2026-10-28

- **Verdict: `DOCS_AND_INVITATION_CANDIDATE_READY`.** Continuation of `CLB-client-invitation-fix`, no new task/DEC ID. Existing worktree `/Users/maksimmartynov/.codex/worktrees/client-invitation-fix/clubs_bot`, detached HEAD/base `71d0beda4ab2897f668f63f9a67b552d4214d863`; identity guard PASS, active foreign instructions = 0. Read-only remote `main` lookup returned the same SHA; cached origin/main remains stale at `90b772ef…`, refs/index unchanged. No branch/worktree/project created.
- [Managed Bots direction/catalogue](../product/MANAGED_BOTS_DIRECTION.md) records the owner's extension to scoped specialist bots. Guest, analytics, staff, promoter, feedback, marketing, finance and music are catalogued with users/actions/data/permissions/dependencies/evidence and bot-vs-module options. The broad owner direction is recorded; concrete specializations, first release, tariffs, UX and technical architecture remain proposals. DEC-039–042 and CLNT-001–010 remain intact; no new decision or count change. One shared backend and explicit client/club/action boundaries remain mandatory; no implementation is authorized by the catalogue.
- Official Telegram features/MTProto/Bot API checked on 2026-10-28: human-owned creation and manager mode, creation links, managed_bot updates, token/access methods and webhook primitives. Exact sources, constraints and API distinctions are in the catalogue. Actual manager enablement, managed connection lifecycle and multi-bot routing remain unimplemented. Proposed sequencing does not change accepted roadmap or block current invitations.
- Earlier authorized Stage observation, now preserved in the [diagnostic](client-invitation-fix.md#current-preparation-boundary--2026-10-28): running revision `71d0beda…`, BOT_USERNAME absent from JVM environment; one getMe identified `NightConcierge_Bot`, has_main_web_app=false; four existing invitation POST HTTP500 logs. Latest owner report says Main Mini App was subsequently enabled; this is not fresh independent proof. Server MINI_APP_URL observed as `https://stage.nightconcierge.help/app`. No new SSH/getMe/Stage or BotFather action occurred in this docs task.
- Invitation candidate `LOCAL_INVITATION_FIX_READY` is preserved byte-for-byte for all verified code/tests/Compose/env template/production assets, including previously deleted/replaced hashed assets. Original manifest remains `/private/tmp/client-invitation-fix-evidence/manifest.json`. Future approved Stage update must deliver `BOT_USERNAME=NightConcierge_Bot` to the effective app environment through its actual provisioned configuration. Stage is not declared fixed; real startapp acceptance waits for publication/update. Main Mini App uses `startapp=ci_<secret>`, not plain start.
- Checks for this docs-only delta: full tracked + untracked diff reviewed; whitespace, local links/anchors, cross-document authority/status/sequence, unchanged DEC/source hashes, incoming candidate bytes and expected docs-only scope checked. No JVM/Playwright/PostgreSQL/build/review suite rerun: production inputs unchanged and prior evidence reused. Combined manifest/diffs/check outputs: `/private/tmp/managed-bots-docs-evidence-20261028/`; raw secrets/environment/API payloads are absent.
- Permissions/result boundary: only eight relevant documentation files changed in this continuation. Source/code/tests/assets and all prior uncommitted work retained. No commit/push/PR/merge/dispatch/deploy, credentials mutation, Managed Bot creation/activation, server/config/DB/Caddy change or app restart. **One next step:** separate review of the complete combined local candidate before a separately authorized publication step.

## Historical local client invitation fix — 2026-10-28

- **Verdict: `LOCAL_INVITATION_FIX_READY`.** New local correction of owner invitation issue/UX, no new CLB/DEC ID. Exact user-specified Stage base `71d0beda4ab2897f668f63f9a67b552d4214d863`; detached managed worktree `/Users/maksimmartynov/.codex/worktrees/client-invitation-fix/clubs_bot`. The primary `codex/clb91-native-adapter-experiment` checkout and its pre-existing AGENTS/checkpoint edits are preserved. Identity guard PASS, active foreign instructions = 0; all changes uncommitted.
- Confirmed by failing-before/passing-after Ktor regression: missing/malformed `BOT_USERNAME` caused generic 500 **before persistence**; frontend classified it unknown. Now common `503 invitation_link_unavailable` explains the refusal. Repository Compose forwards BOT_USERNAME without a fake fallback. Actual Stage BOT_USERNAME, bot ownership and Main Mini App configuration remain unverified; this code reproduction does not assert the deployed incident's cause.
- Owner follow-up names `@NightConcierge_Bot`, consistent with the historical runbook. Expected configuration is `BOT_USERNAME=NightConcierge_Bot` (optional leading `@` accepted); this is user-provided identity, not an effective-container-environment check. No local `.env`/`.env.stage` is present. Owner did not observe HTTP status/code; Stage 500 remains **unconfirmed**, because the same UI message covers network/timeout/unreadable-response failures. Exact-name regression is local/test-only; no production username default or server change added.
- Follow-up local checks: Ktor `ClientOnboardingAuthTest` **11/11 PASS** for the exact bot name with/without `@`, app-bot ktlint/detektTest PASS. Manifest comparison confirms all production source/assets unchanged; prior full-stack checks reused, not rerun. New test/XML/log evidence: `/private/tmp/client-invitation-fix-evidence/stage-username-check/`.
- Owner form has explicit labels/examples, genuine deep-link success/copy feedback/seven-day expiry, safe same-key unknown-response recovery and explicit reissue. Gate-owned memory survives Back/Forward and same-credential foreground revalidation while private UI stays hidden until fresh authorization. Account change/denial clears it. Old link is discarded on recheck/detail navigation, raw duplicate token is not retained, next client requires explicit reset. A/B authority and isolation contracts are unchanged; §29.7 records the user-requested narrow UX clarification.
- Checks: full JVM **1306 PASS + 1 existing disabled**; Ktor auth/JDBC/registry **10/4/7**, H2/PG16 onboarding **43/48 PASS**; affected detekt/ktlint/logs policy and installDist PASS. Frontend full **203 PASS**, then **22 focused PASS** including 3 new review regressions (206 final cases covered); TS/ESLint PASS. Mobile production Playwright **7/7** plus updated foreground case **1/1**; real local Ktor/JDBC production UI **2/2** including copy, recipient claim, lost committed response, replay, reissue and old-token refusal. Dist validator and byte-for-byte JAR packaging PASS, 5 files, no stale assets. Independent review's three findings fixed and re-reviewed; no open blocking findings.
- Detailed diagnosis/configuration/evidence: [client-invitation-fix.md](client-invitation-fix.md). Local evidence `/private/tmp/client-invitation-fix-evidence/` and `/private/tmp/invitation-backend-evidence/`; disposable PostgreSQL and browser fixture stopped. Real Telegram/device acceptance, Stage effective environment and hosted CI were not checked. No commit/push/PR/merge/deploy, live DB, Caddy, Telegram or secrets mutation.
- **One next step:** authorized operator checks effective Stage BOT_USERNAME and the same bot's Main Mini App configuration; no Stage change is authorized or performed by this local task.

## Scope and validity

Repository: `koteev-m/clubs_bot` (`/Users/maksimmartynov/IdeaProjects/clubs_bot`). This checkpoint distinguishes the current operational boundary from the historical implementation and review evidence below. It is not a product specification, external ChatGPT journal, deployment record, or runtime migration checkpoint.

## Current last P2 correction — 2026-10-28

- **Verdict: `LOCAL_LAST_P2_FIXED_READY_FOR_REVIEW`.** Продолжение `CLB-client-onboarding-b`, Draft PR [#553](https://github.com/koteev-m/clubs_bot/pull/553), existing worktree `/Users/maksimmartynov/.codex/worktrees/client-onboarding-b/clubs_bot`, branch `codex/client-onboarding-b`, HEAD `23efdfe5dfaf320e1e7f65c7b810970e46381509`. Fresh `PROJECT_IDENTITY_OK`, active foreign instructions = 0. Incoming tracked/untracked snapshot сохранён. Main checkout, index и refs не менялись; предыдущий `VERIFICATION_READY_FOR_REVIEW` не закрывал выявленный TOCTOU.
- Причина последнего P2: SELECT name/OID/owner и DROP DATABASE были разными SQL operations; подмена после SELECT могла удалить чужую БД. Удалён весь native SQL DROP/registry cleanup. `NativeSupportPostgres` сам создаёт fresh private 0700 temp root через `initdb`, использует новый SCRAM password и запускает конкретный child `postgres` без Unix socket. Перед CREATE на той же connection проверяются `data_directory`, system identifier из собственного `pg_controldata` и живой owned child. Основание ownership — собственный initdb/process lifecycle и закрытые credentials, не localhost/случайное имя/login/env/SELECT сами по себе.
- Cleanup адресует только сохранённый `Process`, без перечитывания PID-файла, поиска PID, SQL DROP, FORCE или recursive/pathname deletion. Smart shutdown сохраняет исходный failure с suppressed cleanup error при timeout; contract aggregate pool cleanup сохранён. **Остановленные temp data/logs намеренно остаются на диске**: это teardown процесса, не удаление файлов. Изоляция SQL-сессий не является sandbox против враждебного кода того же OS UID/root; принудительный JVM/OS termination также не даёт cleanup guarantee.
- Opt-in теперь `CLB_SUPPORT_CREATION_TEST_PG_BIN=/absolute/path/to/postgresql/bin`. Любой прежний `CLB_SUPPORT_CREATION_TEST_PG_URL`, включая syntactically valid loopback, явно отвергается до подключения/создания ресурсов. Без обеих env переменных native adapters skipped до constructors; явно пустой/невалидный BIN даёт failure. Production, migrations, security predicates, build/CI workflows и обязательный Testcontainers adapter не менялись; входящий `SupportTicketCreationIT.kt` побайтно сохранён.
- Final-byte Gradle `noenv-final-2`: **exit 0**, unit **3/3 PASS**, native **10 expected SKIP**, `:core-data:detektTest` и `:core-data:ktlintCheck` PASS. Real negative Gradle probes `invalid-url` и `invalid-bin`: каждый **exit 1, 6 expected failures, 0 skips, 0 created clusters**; XML messages подтверждают ранний configuration refusal. Final positive `native-repeat`: **exit 0**, contract **5/5**, lifecycle **5/5**, unit **2 PASS / 1 expected no-env SKIP**; native repeat/success/partial setup выполняются на fresh clusters. Полные команды/env/exits/XML сохранены по каждому run.
- Race regression после первоначального identity proof переименовывает original DB, создаёт одноимённую replacement с другим OID/owner, затем выполняет teardown: оба database directories сохранены, DDL log содержит ALTER/CREATE и **не содержит DROP DATABASE**. Другой regression подменяет PID-файл PID второго disposable-кластера: завершён только captured child, второй сервер и его данные доступны. Проверены partial setup до pools/после legacy pool, повторные запуски, successful/idempotent cleanup, busy-session refusal и original/suppressed failure. Все 5 исходных contract checks (V056→V057, fail-closed drift, latest schema, реальный AFTER INSERT probe/atomic rollback, mapped private isolation) проходят.
- Среда: Darwin arm64, Corretto JDK21, Gradle9.2.0, PostgreSQL14.18. В final native run 10 fresh clusters: private roots 0700, каждый `pg_controldata` = `shut down`, `postmaster.pid` отсутствует, captured startup PID уже отсутствует по `ps`. Промежуточные compile/lint/detekt ошибки исправлены, gates не ослаблены. Дополнительный эксперимент переименования работающего data directory вызвал аварийный checkpoint самого PostgreSQL; он сохранён как failed diagnostic, не PASS и не поддерживаемая filesystem-attack гарантия. Финальная ownership regression проверяет SQL replacement и PID substitution. Initial sandbox wrapper-lock refusal снят штатным точечным approval; global settings не менялись.
- Evidence: `/private/tmp/clubs-b-last-p2-20261028/` — incoming snapshots/hashes, все команды/exits/logs, XML по runs, detekt/ktlint reports, private-cluster identity/shutdown/DDL evidence, полный tracked+untracked `final.patch`, `continuation.patch`, `verification.json`, `report.txt`, `final-hashes.json` и `SHA256SUMS`. Только четыре native test files и этот affected checkpoint изменены в продолжении; существующий contract patch сохранён. `git diff --check`, untracked whitespace и итоговый scope/identity review PASS. **UNVERIFIED:** PostgreSQL16, Linux, hosted CI, Docker/Testcontainers execution, full JVM/general IT и прочие hosted release/security gates. Docker lifecycle, shared/stage/prod PostgreSQL, SSH/Telegram, commit/push/rerun/dispatch/merge/deploy не выполнялись.
- **Один следующий шаг:** независимый focused review окончательного локального candidate и evidence; публикация не разрешена и не выполнена.

## Previous local P2 fixture correction — 2026-10-28

- **Verdict: `BLOCKED` (verification environment).** Продолжение `CLB-client-onboarding-b`, Draft PR [#553](https://github.com/koteev-m/clubs_bot/pull/553), existing worktree `/Users/maksimmartynov/.codex/worktrees/client-onboarding-b/clubs_bot`, branch `codex/client-onboarding-b`, HEAD `23efdfe5dfaf320e1e7f65c7b810970e46381509`. Guard `PROJECT_IDENTITY_OK`, active foreign instructions = 0. Входящие два modified файла и untracked native adapter сохранены; прежний checkpoint ниже описывает предыдущий candidate, не этот P2 patch.
- Оба P2 подтверждены: native adapter без URL падал в initializer до lifecycle; native root/current/drift CREATE не имели cleanup/ownership registry, а native adapter наследовал пустой `stopPostgres`. Class-level `EnabledIfEnvironmentVariable` теперь требует явного URL до инстанцирования; regex включает пустые/многострочные значения, чтобы неверная явная настройка завершалась failure, а не skip. Неявный CI fallback удалён; обязательный Testcontainers adapter побайтно сохранён.
- `NativeSupportPostgres` регистрирует только успешный CREATE, сохраняет OID/owner и перед DROP сверяет identity и synthetic owner. Неизвестная/изменённая identity даёт наблюдаемый отказ. Failed CREATE не присваивает ownership чужой БД. Закрываются JDBC resources через `use`, оба contract-пула через aggregate cleanup; затем предпринимаются все удаления, без prefix sweep, FORCE или termination чужих sessions. Ошибки cleanup агрегируются; JUnit lifecycle и `use` сохраняют исходный failure. AfterAll применим к failure в BeforeAll; принудительное завершение JVM/ОС этим cleanup не покрывается.
- Добавлены 3 проверки без БД (реальная JUnit discovery до конструктора, неверные URL, fault injection успешного CREATE с потерей identity evidence) и 6 opt-in PostgreSQL lifecycle regressions: повторные прогоны, partial setup до/после открытия legacy pool, collision, replacement OID, busy session и original/suppressed failure. Historical V056→V057, latest schema, AFTER INSERT sequence probe, rollback и private-club assertions прежнего исправления сохранены без изменений.
- Доступные проверки PASS: standalone Kotlin 2.2.20 compilation пяти затронутых test sources с существующим cached runtime classpath; JUnit 5.10.2 **3/3**, 11 native tests explicitly skipped без URL, также при simulated `CI=true/GITHUB_ACTIONS=true`; empty/newline/nonlocal URL каждый даёт expected failure, zero skips. Opt-in regression воспроизведён на исходном adapter с проверенным SHA-256: expected failure. Scoped ktlint 1.3.1 CLI и Detekt 1.23.8 CLI с repository config/test baseline PASS. Это альтернативные локальные проверки, **не PASS Gradle gates** и не hosted CI.
- Blockers: disposable PostgreSQL 14 `initdb` отказал в `shmget` с `Operation not permitted`, удалил незавершённый data directory; server не запущен, БД этим продолжением не созданы. Gradle wrapper отказал в открытии `~/.gradle/wrapper/dists/gradle-9.2.0-bin/11i5gvueggl8a5cioxuftxrik/gradle-9.2.0-bin.zip.lck` с `Operation not permitted`. Targeted `:core-data:test -PrunIT=true`, `:core-data:detektTest`, `:core-data:ktlintCheck` заблокированы до задач. Не проверены обычный полный IT run, opt-in positive PostgreSQL contract/lifecycle, реальные отсутствие накопления БД и cleanup после setup failure, PostgreSQL16 hosted CI. Прежние PG14 results не переносятся на новый cleanup.
- Evidence: `/private/tmp/clubs-b-p2-evidence/` — logs, standalone commands/classpaths, initial verified source snapshots, полный patch с untracked, P2-only diff, SHA-256 manifest и verification summary. Разрешение остаётся local test/checkpoint/disposable resources only; обхода sandbox, global changes, Docker lifecycle, stage/prod, commit/push/rerun/dispatch/merge/deploy нет. **Один следующий шаг:** завершить обязательные Gradle и disposable PostgreSQL проверки в том же worktree в сессии с необходимым разрешённым доступом, затем передать candidate на focused review.

## Previous local CI fixture fix — 2026-10-28

- **Verdict: `LOCAL_CI_FIX_READY_FOR_REVIEW`.** Продолжение `CLB-client-onboarding-b`, PR [#553](https://github.com/koteev-m/clubs_bot/pull/553), branch `codex/client-onboarding-b`, HEAD `23efdfe5dfaf320e1e7f65c7b810970e46381509`, parent/base `600f9b34d65abc07dfc38e86fb4c724469268827`; существующий worktree `/Users/maksimmartynov/.codex/worktrees/client-onboarding-b/clubs_bot`. Входящий worktree чистый, project identity guard `PROJECT_IDENTITY_OK`, active foreign instructions = 0. Новый CLB/DEC ID не назначался.
- Подтверждена несовместимость historical fixture, а не production defect: CI Tests run `40683270725`, job `122799120095` трижды получил `404 tests, 1 failure` в `SupportTicketCreationIT`. Fixture останавливалась на V057; `SupportRepository.createTicket` проверяет `isMappedClub` до INSERT, но `client_clubs` появляется в V061. Native reproduction на PostgreSQL 14.18 дал **4 tests / 1 failure** и реальную ошибку `relation "client_clubs" does not exist`; service штатно преобразует исключение в `PersistenceFailure`.
- `SupportTicketCreationIT.kt`: историческая БД сохраняет отдельную V056→V057 проверку rows/status/default/index и fail-closed drift/rollback. Service fixture мигрируется в отдельной disposable БД до latest (V063). Общий contract выполняется прежним PostgreSQL16 Testcontainers adapter и новым `SupportTicketCreationNativePostgresIT` с явным loopback synthetic URL/isolated DB; CI native adapter использует существующий PostgreSQL test service. Production logic, migrations, SQL constraints, containment predicates и quality gates не менялись.
- Initial-message rollback усилен nontransactional sequence probe внутри AFTER INSERT trigger. До исправления fixture probe выявил **1 test / 1 failure**: trigger не вызывался, прежний typed-failure тест был ложноположительным. После исправления проверяются probe false→true, типизированная ошибка без SQL/sentinel leakage и полный rollback ticket/message. Дополнительный mapped-private negative проверяет create/read/list denial и отсутствие новых rows; unmapped legacy positive сохраняет exact NEW/GUEST assertions.
- Checks PASS: **5/5 PostgreSQL contract**, **55/55 H2 support**, **4/4 Ktor SupportGuestTicketCreationRoutesTest**, без failures/errors/skips; финальные `:core-data:detektTest`, `:core-data:ktlintCheck`, scoped formatting и `git diff --check`. Native tests: `CLB_SUPPORT_CREATION_TEST_PG_URL=jdbc:postgresql://127.0.0.1:54865/clb_support_test ./gradlew :core-data:test -PrunIT=true --tests 'com.example.bot.data.support.SupportTicketCreationNativePostgresIT' :core-data:detektTest :core-data:ktlintCheck --continue --no-configuration-cache --console=plain`. Расширенный targeted run дополнительно включал `*H2Test`, `SupportPrivateContainmentTest` и app Ktor test. Полный JVM/UI/общий audit не повторялись: production bytes не изменились.
- Evidence: `/private/tmp/clubs-b-support-ci-fix/` — CI excerpt, baseline/rollback reproduction logs/XML, affected/final results и final diff/hash summary. Локально доступен PostgreSQL **14.18**; прежний временный PG16 runtime отсутствует. PostgreSQL16/Testcontainers execution и весь Docker-dependent CI-набор остаются **UNVERIFIED** этим исправлением; Docker daemon/config/lifecycle не менялись. GitHub CLI auth недействителен; точный CI job log прочитан через рабочий GitHub connector, credentials не менялись. Новый hosted CI не запускался и PASS ему не заявлен.
- Разрешены только локальные test/checkpoint изменения; commit/branch/push/PR/rerun/dispatch/merge/deploy, live DB/server/Caddy/Telegram и global Codex config не выполнялись. Прежняя финальная attestation относится к опубликованному HEAD, не к новому uncommitted fix. **Один следующий шаг:** отдельное review локального test-only исправления перед отдельным разрешением его публикации в PR #553.

## Previous local onboarding Б — 2026-10-28

- **Verdict: `LOCAL_ONBOARDING_B_READY`.** Продолжение принятого [контракта §29.8–29.9](../product/PRODUCT_SPEC.md#client-onboarding-ab-technical-contract): approved application → один private club → сохранение профиля → повторный вход. Новый CLB/DEC ID не назначался; описательная guard label `CLB-client-onboarding-b`. `CONCEPT_SOURCE.md` неизменён.
- Git: `koteev-m/clubs_bot`, origin `https://github.com/koteev-m/clubs_bot`, base/HEAD `600f9b34d65abc07dfc38e86fb4c724469268827`; branch `codex/client-onboarding-b`, managed worktree `/Users/maksimmartynov/.codex/worktrees/client-onboarding-b/clubs_bot`. Primary branch `codex/clb91-native-adapter-experiment` и чужие AGENTS/checkpoint сохранены. Project identity guard PASS; uncommitted local diff, index пуст. PR #552 merged и 15 successful post-merge workflows — предоставленное пользователем evidence, без нового CI/runtime запроса.
- Additive V063 PostgreSQL/H2 создаёт `client_club_onboarding`: unique application/club, composite FK к approved application/client/author/snapshot, client-club mapping и membership. Immutable/delete trigger не позволяет освободить consumption; H2 использует заранее скомпилированный adapter с той же проверкой. Старые migrations не менялись, legacy clubs автоматически не mapped.
- POST `/api/client/applications/{id}/club`, GET/PATCH `/api/client/clubs/{id}/profile`: fresh signed Telegram identity, active client/membership, exact manage/author для create и exact read/write для profile. Payload не задаёт ownership/publication. Порядок locks actor → client → application/association сериализует create/cancel/revoke; clubs, mapping, association, grants, audit и command result используют одну connection/transaction. Клуб создаётся `is_active=false`; audit failure откатывает всё.
- UI: «Мои клубы» → «Создать клуб» → «Открыть клуб»; private profile показывает клиента, клуб, неизменяемый approved адрес, статусы «Непубличный»/«Бот не подключён», savedAt. Редактируются name, description ≤2000, IANA timezone. Потерянный ответ повторяет ту же команду; conflict/access loss/account switch не сохраняют прежний private state. Второму заведению нужно новое approval.
- Containment: ownership-only HTTP guard до handlers/cache и SQL predicates до private payload; direct event/hall/table/layout/asset/booking/guest-list/invitation/music IDs, support/ask/rating/delivery, in-memory booking/promoter cache, body-only quota/waitlist/scan и legacy admin mutations. GLOBAL не открывает mapped clubs, unmapped legacy операции сохранены. Отдельно защищён включаемый `LEGACY_BOOKING_WEBAPP_ENABLED` module. Коллекционные ETag проверяются на изменение разрешённого состава; это адресная private boundary Б, не общий multi-bot outcome.
- Local ingress: по отдельному ответу владельца разрешён и выполнен exact positive-ID profile PATCH allowlist в `Caddyfile`; disposable Caddy test PASS. Серверный Caddy не менялся. UI production dist, Ktor resource routing, installDist/JAR и Dockerfile COPY chain проверяются локально; контейнер не собирался/не запускался.
- Финальный full JVM: `./gradlew test detektGate ktlintCheck :app-bot:checkLogsPolicy :app-bot:installDist --continue --no-build-cache --no-configuration-cache --console=plain` — **exit 0; 1300 discovered, 1299 PASS, 1 прежний disabled GuestFlowStartTest, 0 failures/errors**. Module counts: app-bot 937, core-data 249, core-domain 50, core-security 30, core-telemetry 1, core-testing 33 (включая disabled). Detekt/ktlint/logs gate PASS; thresholds/baselines не изменены. H2 casing/migration parity и teardown исправления проверены этим полным прогоном.
- PostgreSQL **16.15**, отдельный native disposable instance: onboarding **47/47**, support/dispatch **4/4**, final private descendant contract **2/2**, без skips/failures. H2 counterparts **42+4+2 PASS** входят в full JVM. Проверены same/different-key concurrent create, потерянный ответ, cancel/revoke races и committed revoke после lock wait, failure после каждого create SQL step/mandatory audit/command, FK forgery/delete, exact grants, profile conflict и независимые JVM restarts. Native PG и browser fixture остановлены; Docker lifecycle не использовался. Полный Docker-dependent payment IT не запускался; структурный `validate-payment-hardening.py` PASS (`STRUCTURAL_ONLY_NON_AUTHORITATIVE`) не выдан за его замену.
- UI: финальный Vitest **191/191**, TypeScript/ESLint PASS; production build/dist validator PASS. Playwright: **6/6** production-dist Б, **9/9** existing guest/owner и **1/1** real Ktor/JDBC A→Б с потерянным committed create response, same-key replay, save/close/reopen, immutable snapshot, foreign/revoked/narrow-restore scenarios. Финальные frontend bytes совпадают с проверенным manifest. JAR React resources побайтно совпадают с dist; старые hashed assets/test fixture отсутствуют, V063 обеих dialects присутствуют; launcher `EngineMain` → `ApplicationKt.module`. JAR SHA256 хранится в `packaging.json`.
- Одно независимое focused security/data review выявило и закрыло **1 P1 + 2 P2**: включаемый legacy booking module; global events materialization до private filter; collection ETag с неизменными count/watermark при смене состава. Исправления покрыты synthetic descendant/legacy positive и warm-cache tests, затем full JVM/affected PostgreSQL rechecks. Итоговая аттестация exact files/SHA256 — `review.md`, `manifest.json` и `artifact-hashes.json`; незакрытых относящихся P0–P2 нет.
- Evidence хранится в `/private/tmp/clubs-onboarding-b-evidence/`: логи команд, XML, `manifest.json` (SHA256 каждого изменённого файла), `final.patch`, `artifact-hashes.json`, `packaging.json` и итоговое независимое `review.md`. Дополнительные owner matrices: `/private/tmp/clubs-onboarding-b-backend-evidence/owner-matrix.md`, `/private/tmp/clubs-b-containment/entrypoint-evidence.md`; UI checks `/private/tmp/clubs-onboarding-b-ui-evidence/verification.json`. Эти local artifacts не являются CI/deployed evidence.
- Разрешены только local implementation/tests/docs и одно независимое focused review. Commit/push/PR/merge/dispatch/deploy, live DB/Telegram, SSH/AEZA, Docker lifecycle, Secrets/Environment и Hookah Bot не выполнялись. Managed Bots, публикация/готовность к бронированию, полный мастер, реальные Telegram/device acceptance и stage/prod migration/runtime остаются вне доказанного результата.
- **Один следующий шаг после локальной готовности:** по отдельному разрешению опубликовать эту ветку и открыть Draft PR; автоматически публикацию не начинать.

## Historical local onboarding A — 2026-10-28

- **Verdict: `LOCAL_ONBOARDING_A_READY`.** Задача «Приглашение клиента → подтверждённый кабинет → заявка → решение платформы», без нового CLB/DEC ID. Прямое решение владельца уточняет [контракт А/Б](../product/PRODUCT_SPEC.md#client-onboarding-ab-technical-contract); реализован только А. `CONCEPT_SOURCE.md` не менялся. Исторические checkpoints ниже не являются текущими разрешениями или runtime evidence.
- Git identity: `koteev-m/clubs_bot`, origin `https://github.com/koteev-m/clubs_bot`, repository ID `1085040711`; fresh fetched main/base/HEAD `90b772ef117baa07b203ec6bad056873f51f8979`. Отдельный managed worktree `/Users/maksimmartynov/.codex/worktrees/client-onboarding-a/clubs_bot`, branch `codex/client-onboarding-a`. Primary checkout `codex/clb91-native-adapter-experiment` с чужими AGENTS/checkpoint оставлен нетронутым. Project identity guard PASS, active foreign instructions = 0. `CLB-client-onboarding-a` — описательная guard label, не зарегистрированная карточка. Все изменения uncommitted, index пуст.
- Пользователь сообщил: main после PR #551, 15 post-merge workflows SUCCESS, stage ещё не обновлён. Это предоставленное evidence, не новый CI/runtime check. Commit/push/PR/merge/dispatch/rerun, stage/prod/SSH/AEZA/Docker lifecycle, live Telegram/приглашения/рассылки, Secrets/Environment и Hookah Bot не выполнялись.
- Production source chain: Application → shared trusted Telegram connection → client/platform onboarding routes → JDBC repository. Additive paired V062 создаёт `client_membership_grants`, `client_invitations`, `client_club_applications`, `client_commands` и добавляет membership version. Старые migrations неизменны. Exact `client.application.manage` отделён от legacy RBAC; membership не предоставляет club grants. API только fresh verified identity; platform actions только exact configured owner, без legacy OWNER/GLOBAL bypass.
- Invitation: issued → claimed → accepted, revoke/reissue, effective expired через 7 суток; token 32 random bytes/hash-only persistence, первоначальная выдача/reissue без secret replay. Preview/GET не provisions. Explicit claim минимально provisions user в transaction, фиксирует кандидата/одноразовый human comparison code; owner confirm отдельно активирует membership и точный manage grant. Revoke/restore сохраняют данные и восстанавливают только явно выбранные прежние scopes.
- Applications: draft → submitted → reviewing → approved/rejected; cancellation и version conflicts, author/client isolation, submitted snapshot immutable, rejected/cancelled terminal. Manual commercial reference/date/platform confirmation, internal notes только владельцу. Approved не истекает автоматически и не создаёт клуб. Commands/replay и audit используют одну transaction; audit failure откатывает весь mutation.
- UI: существующий тёмный platform owner cabinet дополнен приглашениями, кандидатами, доступами и очередью/решениями; «Мои клубы» показывает только доступные клиенту данные, форму/черновик/отправку и сохранённую историю. Подтверждённый клиент переоткрывает кабинет через кнопку в private `/start`; прежняя guest кнопка/owner menu сохранены. Direct startapp работает без записи users. Approved показывает точное сообщение о следующем этапе, кнопки создания клуба нет. Client/owner account switch и foreground требуют нового authority check; поздние ответы отвергаются.
- Ingress/secrets: canonical guest entry перенаправляет только client launch, query не авторизует. SDK optional storage очищается от initData/start parameter с сохранением несекретных settings. Application HTTP logs не включают query/headers/body; Caddy error metadata удаляет URI/headers и допускает PATCH только для exact application endpoint. Telegram infrastructure находится вне этой гарантии.
- Проверки до итогового review: полный JVM `./gradlew test detektGate ktlintCheck :app-bot:checkLogsPolicy --continue --no-configuration-cache --console=plain` — **1263 discovered, 1262 passed, 1 прежний disabled GuestFlowStartTest, 0 failures/errors**. Общий exit 1 только из-за имён новых error constants/сдвига legacy lint baseline; исправлено именами uppercase, без изменения baseline. Affected recheck `:app-bot:test` (ClientOnboarding*Test и ErrorCodesRouteTest), `detektGate ktlintCheck :app-bot:checkLogsPolicy :app-bot:installDist` — **17/17 PASS**, общий exit 0. Full JVM XML сохранены в `/private/tmp/clubs-onboarding-a-full-jvm-reports`.
- Итоговый DB recheck после review: `CLB_CLIENT_TEST_PG_URL=jdbc:postgresql://127.0.0.1:54862/clb_client_test ./gradlew :core-data:test -PrunIT=true --tests 'com.example.bot.data.client.onboarding.ClientOnboardingRepositoryTest' --tests 'com.example.bot.data.client.onboarding.ClientOnboardingPostgresIT' :core-data:detektMain :core-data:detektTest :core-data:ktlintCheck --no-configuration-cache --continue --console=plain` — **H2 25/25, PG 28/28 PASS**, без skips/errors/failures. Disposable native PostgreSQL **16.15** соответствует CI major 16. Проверены fresh/upgrade/parity, FK, lifecycle, concurrent claim/confirm/revoke и submit/cancel/approve/reject, rollback audit, exact restore/replay/изоляция и два детерминированных случая истечения во время ожидания client lock. XML/SARIF/manifest: `/private/tmp/clubs-onboarding-expiry-evidence`; log `/private/tmp/clubs-onboarding-expiry-check.log`.
- После последней core правки: `./gradlew :app-bot:test --tests 'com.example.bot.routes.ClientOnboarding*Test' :app-bot:installDist --no-configuration-cache --console=plain` — **10/10 API PASS**, distribution PASS. Все 5 файлов финального React dist и 2 static entry scripts побайтово совпали с JAR; набор React files совпал точно, старых assets нет; V062 упакована, test fixture отсутствует в production JAR. `scripts/validate-miniapp-dist.sh` PASS, validator regression **37/37 PASS**. Packaging evidence: `/private/tmp/clubs-onboarding-a-evidence/packaging.json`.
- UI: полный `vitest run --reporter=dot` до review — **169/169 PASS**. После privacy/timeout/foreground правок выполнены affected suites: transport, client, App и owner PASS; один failure в mutable SDK test fixture исправлен сбросом test state, финальные hook tests **3/3 PASS**. Точные отдельные команды/результаты и финальные hashes — UI evidence. TypeScript/full ESLint PASS. Production-dist Playwright **4/4 PASS**; affected guest/native Back/preview regression **5/5 PASS**. Финальный real Ktor/JDBC Playwright **1/1 PASS** на synthetic H2: issue → direct startapp claim без users → human comparison/owner confirm → draft/save/submit → review/approve → повторный вход → revoke → pageshow с прежним initData скрывает данные → явный manage-only restore → pageshow возвращает сохранённое approved; затем вторая заявка → review/reject с причиной → terminal rejected snapshot → связанный новый draft, при сохранении исходного approved. Команда: `CLB_ONBOARDING_BASE_URL=http://127.0.0.1:54863 PLAYWRIGHT_BROWSERS_PATH=/private/tmp/clubs-onboarding-a-browsers ./node_modules/.bin/playwright test --config=playwright.onboarding.config.ts` из miniapp; fixture запускается только через test init script `scripts/tests/onboarding-browser.gradle`. Последний stdout: `/private/tmp/clubs-onboarding-a-ui-final-reject-pass.log`.
- Native Caddy **2.10.2** `adapt --validate` и `python3 -I -B scripts/tests/check_client_onboarding_ingress.py --caddy /private/tmp/clubs-onboarding-a-caddy/caddy` PASS: exact PATCH/denied methods, document headers, upstream failure log canaries. `checkLogsPolicy` PASS без совпадений; `detektGate` и `ktlintCheck` PASS, baselines/gates не ослаблялись. New docs links/anchors **27 PASS**, `git diff --check` PASS; source SHA-256 `f44b72055694f4762ff1f1d935e9e3889e035acc598b487daf487fb42f8db027` неизменен. Успешные unchanged checks переиспользованы; полный JVM повторно не запускался после адресных исправлений.
- **Independent focused review:** два P2 закрыты. Client/owner refresh epoch заново проверяет authority даже при той же identity и сразу убирает предыдущие private data; session clock читается после ожидания resource locks, expired claim/confirm откатываются. Reviewer повторно проверил причины, исправления и regression evidence; незакрытых actionable findings нет. Итоговая привязка всех конечных bytes (включая formatting, test/static fixes, docs, dist и scripts) — `/private/tmp/clubs-onboarding-a-evidence/files.json` и `review.txt`; полный diff с untracked additions — `changes.patch`, список файлов — `changed-files.txt`, команды/results — `verification.json` в той же папке. Эти artifacts не являются commit SHA или runtime evidence.
- Development failures классифицированы и закрыты: duplicate Ktor guard registration, seed-row test expectations, PostgreSQL FK lock ordering, Kotlin style, pre-existing brittle browser selector/mocks, same-URL navigation/ambiguous heading в browser test helper и mutable SDK fixture. Новые product findings review закрыты выше. Тесты использовали только synthetic accounts/commercial references. Disposable Ktor и PostgreSQL процессы остановлены, ports 54862/54863 свободны; Docker/global settings не менялись.
- **Unverified:** реальные Telegram clients/setup, delivery links, stage/prod data/migrations/runtime, полная legacy/multi-bot tenant isolation. Б (`client_club_onboarding`, profile.write, создание private club), Managed Bots, payment verification и публикация заведений не реализованы.
- **Один следующий шаг после локальной приёмки:** отдельное разрешение на публикацию этой ветки через Draft PR; runtime и этап Б этим шагом не разрешаются.

## Historical local client read implementation — 2026-10-28

- **Verdict: `LOCAL_IMPLEMENTATION_READY`.** Задача «Клиентский контекст и серверная граница доступа», без нового CLB/DEC ID. Владелец прямо принял [§28 PRODUCT_SPEC](../product/PRODUCT_SPEC.md#client-context-technical-contract); `DEC-039`–`DEC-042` не расширены до завершённого onboarding. Только локальная реализация/tests/docs; commit/push/PR/merge/dispatch, deploy, live DB, Telegram API, SSH, Docker lifecycle, Secrets/Environment/server config не выполнялись.
- Изоляция: `/Users/maksimmartynov/.codex/worktrees/client-context-read/clubs_bot`, branch `codex/client-context-read`, HEAD/base `4c34696e3b526893c7753cbababe7f8c5a5dd2a9`. Exact base получен read-only fetch; обе исходные ветки/worktrees сохранены. Identity guard `PROJECT_IDENTITY_OK`, active foreign instructions = 0. `CLB-client-context` — описательная guard label, не номер карточки. Первый ошибочный guard вызов передал sibling worktree как локальный `--scope`; повтор с корректным scope при неизменных cwd/environment прошёл, без изменения guard/overrides.
- Предыдущий результат сохранён: source `clb91-initdata-hmac/clubs_bot`, branch `codex/clb91-initdata-hmac-fix`, HEAD `7b9a5d5…`, ровно 7 docs `+405/-13`. Git tree исходного HEAD и base совпал (`50a0e866…`). После переноса patch побайтово совпал; финальный source patch остаётся идентичен сохранённому `ce2ab4670ad0da908ebd68d39cd933a79786ce5d8fe07c91da2886dde54f6b20` SHA-256. Primary checkout с прежними AGENTS/checkpoint не редактировался. Все дальнейшие правки находятся только в новом worktree; index пуст.
- Реализация: paired PostgreSQL/H2 `V061__client_context.sql` создаёт `clients`, `client_memberships`, `client_clubs`, `client_club_grants`, PK/UNIQUE/positive ID checks, immediate FK с ON UPDATE RESTRICT, два composite FK для единого client/user/club, default inactive и точный permission allowlist. Catalog code `client.club.read` не выдаёт grant. Mapping клуба уникален; существующие unmapped clubs, users/roles/assignments сохраняются, backfill отсутствует.
- Application wiring подключает только platform adapter существующего `AppConfig.bot.token`; `GET /api/client/context` и `GET /api/client/clubs/{clubId}` не provisions и не writes. Early Monitoring hook проверяет canonical single initData header неизменным HMAC validator, отвергает alias/repeated/coalesced headers, forbidden/malformed raw query keys до routing и любые остальные query после auth. Private request identity связана с точным server connection object. Client audience — только restriction policy и synthetic DI, без второго production path.
- Фактический predicate: signed Telegram ID → существующий `users` → `m.user_id=u.id`, `c.id=m.client_id=g.client_id=mapping.client_id`, `g.user_id=u.id`, `g.club_id=mapping.club_id=k.id`, active client/membership/grant, `g.permission_code='client.club.read'`, плюс server audience restriction. Один параметризованный SELECT/read-only READ COMMITTED на ответ; membership без grants даёт собственный client с пустым clubs. Detail без existence lookup; foreign/missing/unmapped/revoked неразличимы (404). Нет cached RBAC, X-Telegram-Id authority, role/scope mixing или GLOBAL bypass. Отзыв committed до SELECT виден; in-flight snapshot не обещает отзыв до последнего сетевого байта.
- API возвращает только минимальные name/string ID/permission поля, detail также clientId; стандартный ApiError, no-store/Vary, без ETag/304. Legacy OWNER/GLOBAL/platform owner/support/guest semantics и HMAC #550 сохранены. [AS_BUILT §4.15](../product/AS_BUILT.md#client-read-local) фиксирует bounded source chain; это не isolation всех legacy APIs и не client activation.
- **Verification PASS:** affected H2 contract 10 + boundary 4; PostgreSQL IT **16/16**, no failures/errors/skips, на отдельном local PostgreSQL **14.18** (не stage/prod). Проверены cross-client FK, revoked/inactive states, mixed assignments, один SELECT/readOnly/RC, metadata, fresh/upgrade/validate/drift, transactional V061 rollback, неизменность legacy rows/sequences, синхронизированный snapshot revocation и persistence через независимые JVM. Команда: `CLB_CLIENT_TEST_PG_URL=jdbc:postgresql://127.0.0.1:54801/clb_client_test ./gradlew :core-data:test -PrunIT=true --tests 'com.example.bot.data.client.ClientContextPostgresIT' --no-configuration-cache --console=plain`.
- **Full JVM test PASS:** `./gradlew test detektGate ktlintCheck :app-bot:checkLogsPolicy --continue --console=plain` выполнил все test tasks: **1226 discovered, 1225 passed, 1 прежний disabled `GuestFlowStartTest`, 0 failures/errors**. Общий exit этого прогона был 1 только из-за новых detekt findings; gates не ослаблялись. После исправлений (dispatcher injection, simplified header predicate, test nesting/lambda names/orEmpty) финальный affected recheck `./gradlew :app-bot:test --tests 'com.example.bot.routes.ClientContext*Test' detektGate ktlintCheck :app-bot:checkLogsPolicy --no-configuration-cache --continue --console=plain` — **exit 0**, Ktor **16/16**, все static gates PASS, SEC-02 no matches. Успешные unchanged module checks переиспользованы Gradle. Full JVM XML сохранён до targeted перезаписи reports; HMAC regression, platform owner и legacy support/guest tests входят в полный прогон. Formatting выполнялось только для новых Kotlin files; baselines/tests/gates не ослаблены.
- Development failures закрыты: Ktor3 guard API compile mismatch, ошибочный H2 test selector, snapshot helper ORDER BY для одноколоночной таблицы, малый pool в migration fixture, coalesced duplicate auth header, capture cancellation в test fixture, Kotlin formatting/static findings. Неудачная PostgreSQL17 инициализация связана с неполной локальной Homebrew installation; global installation/config не исправлялись, использован disposable PG14. Это local verification/environment evidence, не product failure или runtime claim.
- Независимое focused security/data review: `REVIEW_PASS_LOCAL_CANDIDATE`, **P0–P2 = 0**, повторная адресная проверка detekt-refactor сохранила verdict. Проверены реальные SQL/FK, forged connection, смешанные назначения, revocation consistency, legacy GLOBAL и additive/forward-only compatibility. Уточнение evidence о duplicate headers закрыто реальным test-host ingress с двумя `addHeader` и assert size=2 плюс combined-header case. Reviewer independently inspected PG15 XML; новый rollback case подтверждён parent в финальном PG16 run.
- Auto-review отклонил запись первоначального IT-варианта с Testcontainers start/stop как Docker lifecycle path. Он не создан. Безопасный итог: явная local synthetic PG fixture; будущий GitHub Actions path использует уже существующий fixed test service из `tests.yml`, без Docker code/workflow changes. Это не запуск CI. PostgreSQL16 CI, полный unrelated Docker IT набор, staging/real Telegram и все следующие onboarding/Managed Bots/legacy-containment outcomes **UNVERIFIED / вне этого локального scope**. Перед client activation сохраняются прежние отдельные gates.
- Evidence: `/private/tmp/clubs-client-full-evidence-final/`, `/private/tmp/clubs-client-data-evidence/`, `/private/tmp/clubs-client-pg-final.log`, `/private/tmp/clubs-client-final-affected-gates.log`; финальные hashes/commands/diffstat — `/private/tmp/clubs-client-context-evidence/verification.json`, полный patch — там же `implementation.patch`. Исходный docs patch сохранён отдельно. `git diff --check`, новые links/anchors, неизменность CONCEPT_SOURCE/HMAC/старых migrations и сохранность source docs — PASS. Dedicated product-doc validator отсутствует; выполнена адресная проверка links/anchors. Disposable test cluster остановлен после проверок; результат остаётся в новом worktree.
- **Изменённые файлы и diffstat:** 23 files, +2549/-16 (включая сохранённые исходные 7 docs +405/-13). Полный per-file список включён в verification.json; группы: 7 inherited+updated docs, 6 app-bot wiring/auth/routes/tests files, 10 core-data schema/repository/permission/tests files.
- **Ровно один следующий шаг:** проверить итоговый локальный diff и отдельно принять решение о разрешении commit/push/Draft PR; эта задача публикацию не выполняет.

## Previous technical-contract checkpoint — 2026-10-27

- Продолжение **DOCS_UPDATED_LOCAL**: подготовлен [один рекомендуемый технический контракт](../product/PRODUCT_SPEC.md#client-context-technical-contract) первой read-задачи, **PROPOSED — ожидает принятия**, не ACCEPTED и не AS_BUILT. Четыре additive-таблицы, isolated exact grants `client.club.read`, fresh signed identity/fixed platform connection, два read endpoints, migration compatibility и future test matrix определены. Приглашения/заявки/создание/publish/Managed Bots остаются следующими outcomes.
- Фактический worktree `/Users/maksimmartynov/.codex/worktrees/clb91-initdata-hmac/clubs_bot`, branch `codex/clb91-initdata-hmac-fix`, HEAD `7b9a5d565e48f36a42c26e015aa54845ddbc6b4c`; входящие семь docs `+213/-3` сохранены как основа, новый scope — четыре из них. Предыдущее GitHub comparison с `4c34696e3b526893c7753cbababe7f8c5a5dd2a9` — evidence равного файлового содержимого, не равной history; remote/runtime заново не исследованы. Identity guard PASS на exact HEAD и source/docs scopes; active foreign instructions = 0. Новые CLB/DEC IDs не назначены.
- Primary checkout остаётся на `e83f80609b7e1534043c7d05a399ff05524223f5`; его чужие AGENTS/checkpoint сохранены, worktree/ветки не менялись. Код/tests/migrations/dependencies/workflows/AGENTS не редактировались.
- Roadmap теперь отличает historical df7685 failed-stage/old trust snapshot от действующих fail-closed gates. Current reported evidence: deploy `40557355498` SUCCESS для `4c34696…` и owner cabinet на реальном iPhone; это сообщение пользователя, не новая runtime проверка и не Private Support Loop staging acceptance. Текущий trust basis — [dated DEC-038 replacement](../product/OPEN_DECISIONS.md#accepted-replacement--authenticated-aeza-vnc-2026-10-26); устаревший inline fingerprint в roadmap заменён ссылкой на это решение, значения по памяти не восстанавливались. Повтор recovery/SSH/first-install не поручен.
- Независимый focused review: исправлено одно P2 о порядке auth/query decoding — ранняя boundary нового namespace проверяет подпись до разбора прочих query, malformed-value cases добавлены в матрицу. Повторная focused проверка исправления — PASS, незакрытых findings нет. Checks PASS: docs diff/`git diff --check`, новые links/anchors, шесть JSON examples, прежние DEC/CLNT IDs и статусы, неизменный CONCEPT_SOURCE и сохранность чужих primary файлов/AGENTS; dedicated product-docs validator не найден, использована адресная проверка. Прежняя недоступная ссылка на временный CLB-83 report не менялась; будущая unit/Ktor/PostgreSQL matrix пока NOT_RUN. Никакого runtime/secrets/Telegram access, Google Docs write, commit/push/PR/dispatch/deploy нет; старая feature-ветка не публикуется.
- **Один следующий шаг:** принять предложенный schema/API/access contract первой задачи; только затем отдельное разрешение на описанный local implementation outcome. Схема уже определена, повторный продуктовый аудит не требуется.

## Previous product documentation checkpoint — 2026-10-27

- **DOCS_UPDATED_LOCAL**: продолжение владельческого onboarding review, без назначения нового CLB номера. Приняты `DEC-040/041/042`: независимые клиенты → несколько разрешённых клубов → отдельная одобренная заявка на каждый клуб → брендированные подключения. Новый target `ACCEPTED_NOT_IMPLEMENTED`; подробности и первая задача — [product roadmap](../product/PRODUCT_ROADMAP.md#client-delivery-sequence).
- Existing clean worktree `/Users/maksimmartynov/.codex/worktrees/clb91-initdata-hmac/clubs_bot`, branch `codex/clb91-initdata-hmac-fix`, HEAD `7b9a5d565e48f36a42c26e015aa54845ddbc6b4c` используется для локальной документационной правки. Primary checkout остаётся на `e83f80609b7e1534043c7d05a399ff05524223f5`; его чужие незакоммиченные `AGENTS.md` и checkpoint сохранены byte-for-byte. GitHub compare подтверждает отсутствие файловой дельты с user-confirmed main `4c34696e3b526893c7753cbababe7f8c5a5dd2a9`; локальный HEAD не называется main. Identity guard `PROJECT_IDENTITY_OK`, видимые active foreign instructions = 0; описательная guard label не резервирует CLB ID.
- Пользователь подтвердил PR #550, deploy [40557355498](https://github.com/koteev-m/clubs_bot/actions/runs/40557355498) SUCCESS для указанного main и открытие «Управления платформой» на реальном iPhone. Это evidence owner entry; onboarding, клиентская изоляция и несколько ботов не доказаны. Нового runtime/SSH/recovery/first-install исследования нет. Нижеследующие operational records — история, их прежние next steps не являются текущим поручением.
- Прочитаны новый раздел внешней концепции и текущая точка рабочего журнала; Google Docs не менялись. Адресная source/JAR проверка подтверждает singleton bot wiring, отсутствие connection scope в update dedup/queue и support delivery, Pengrad `9.2.0` без Managed Bot classes. Код, зависимости, миграции, тесты и workflows не менялись. Никакие реальные клиенты/назначения/заявки/боты не созданы.
- Checks PASS: итоговый docs diff и `git diff --check`; 42 уникальных DEC (22 accepted / 20 pending), 10 CLNT requirements, 12 acceptance IDs; новые local links/anchors; неизменный source SHA-256 и исходный набор 170 требований; byte-for-byte сохранность чужих primary файлов. Независимый read-only review: product consistency PASS, P0–P2 = 0; две P3 редакционные неточности path/scope исправлены. Единственная обнаруженная неработающая ссылка — прежний временный CLB-83 report в историческом checkpoint, без изменения. Dedicated product-docs validator в repository не обнаружен; выполнена адресная проверка. Gradle/IT/browser не запускались для docs-only. Live SDK/Telegram credentials/manager mode и end-to-end target остаются unverified.
- Permissions этой задачи: только local docs и targeted read-only source/external sources; без commit/push/PR/merge/dispatch/deploy, server/secrets, runtime mutations и production implementation. Существенные технические детали собраны [одним блоком](../product/PRODUCT_ROADMAP.md#client-open-design).
- **Один следующий шаг:** отдельная реализационная задача [«Клиентский контекст и граница доступа»](../product/PRODUCT_ROADMAP.md#client-first-implementation), начиная с принятия её конкретного минимального schema/API/authority контракта; её DoD не включает заявки, live Managed Bots или rollout.

## Historical operational state — before owner-entry confirmation


- CLB-91 documentation reconciliation, 2026-10-26: **SSH_PIN_FIX_MERGED;
  ENVIRONMENT_AND_STAGE_ADMISSION_UNVERIFIED**. PR [#549](https://github.com/koteev-m/clubs_bot/pull/549)
  is merged at main `d10c0fb53829192d2cc38cb93dfbbc754a4ab123`; both privileged
  release workflows use the reviewed pinned SSH trust instead of unverified key
  discovery. All 15 post-merge workflows succeeded. [Docker Publish 40386747163](https://github.com/koteev-m/clubs_bot/actions/runs/40386747163)
  published and verified signature/OCI/SLSA provenance for exact main image
  `ghcr.io/koteev-m/clubs_bot/app-bot@sha256:6ca42beb556e72317e949bd043ae7884db440536ad0e6bb454944e564fcd8c93`.
  Publication/CI are not runtime evidence. The new image is not reported deployed
  to stage; no SSH or stage observation occurs in this documentation reconciliation.
  If PR #548 is later merged, re-confirm the resulting main SHA and its matching
  published image: `EXPECTED_REVISION=github.sha` does not permit assuming `d10c0fb...`
  remains the deployable source revision. No new release target is selected here.
- The owner and [Clubs project journal](https://docs.google.com/document/d/1I4m-kQvDjQ6xTNXh5t6pcdtrpNn9dGSVSgOGuWwwtQ4/edit)
  report successful one-use bounded recovery and verification on 2026-10-23; later
  HTTPS activation and a real Mini App opening were reported. At the last recorded
  2026-10-26 observation the original DB was healthy, app revision was `77e0635a4e43df03eb1bbec7acf91bf832966aa3`,
  and HTTPS health/ready returned 200. This timestamped observation does not prove
  current stage health, identity or readiness. Do not repeat recovery or restore.
- The accepted [DEC-038 replacement](../product/OPEN_DECISIONS.md#accepted-replacement--authenticated-aeza-vnc-2026-10-26)
  binds the owner-confirmed VNC Ed25519 key to the exact stage endpoint. Existing
  stage Environment `SSH_KNOWN_HOSTS` contents, protected policy/principal, live
  schema, shared-flock admission and neighbor continuity remain **UNVERIFIED**.
  Provisioning/verification, fresh runtime admission and stage deployment are
  separate steps requiring their applicable authorization. Earlier authorization
  naming a different revision/image does not transfer to `d10c0fb...`.

### Historical CLB-91 stage observation and prior docs checkpoint (2026-10-26)

The following records the earlier observation and decisions as they stood then;
its old key-discovery blocker and next-step wording are not current authority.

- CLB-91 stage continuation, 2026-10-26: **CURRENT_BACKEND_HEALTH_OBSERVED;
  LATEST_MAIN_RELEASE_BLOCKED_BEFORE_RUNTIME_MUTATION**. This was the operational
  checkpoint at the time of observation; subsequent publication is recorded above.
  Owner-confirmed history, also recorded in the [Clubs project journal](https://docs.google.com/document/d/1I4m-kQvDjQ6xTNXh5t6pcdtrpNn9dGSVSgOGuWwwtQ4/edit):
  one bounded `recover-application` PASS and first-install `verify` PASS on 2026-10-23;
  original PostgreSQL/data resources retained. A later shared-host operation activated
  system Caddy/HTTPS, and the owner opened the Mini App through `@NightConcierge_Bot`.
  These are attributed historical reports, not commands repeated in this continuation.
- The owner explicitly accepted the post-reinstall Ed25519 key
  `SHA256:zpgtCw+yuSj+kjxAzuBb6TYMuEarfKtsLTg0g6htgTk`, authenticated through AEZA VNC,
  only for `koteev-m/clubs_bot` / `stage` / `178.20.209.5:22`.
  [DEC-038 dated replacement](../product/OPEN_DECISIONS.md#accepted-replacement--authenticated-aeza-vnc-2026-10-26)
  preserves the old retained-key decision as history. Local known_hosts matched;
  two bounded SSH observations used strict Ed25519 checking, no keyscan, no trust
  update, no proxy/fallback, and explicit local Docker socket. Root observation is
  not proof of the protected workflow deployment principal or Environment policy.
- Fresh read-only SSH observation at 2026-10-26 17:43:36 UTC: Engine `29.9.2`, ID
  `e9f62784-ee1d-49b1-9bed-17a2b1bfb964`, Compose `2.40.3`; root `/opt/clubs-bot-stage`,
  project `clubs-bot-stage`. App `f07e720e4c1ce594b56d78dd8c0215e4154cb01bffa39560256e0d0583e2e0df`
  is running/healthy, restart count 0, started 2026-10-23; deployed revision
  `77e0635a4e43df03eb1bbec7acf91bf832966aa3`, immutable image
  `ghcr.io/koteev-m/clubs_bot/app-bot@sha256:1113570fc72001f761aa4f93444ad2e0b65779fe533da0d8a60ca06155230a1e`.
  Original DB `c25a5b59d1995fca1ceb3b12add2e6dc558fb92fd975c3f27ad17689a35df7e7`
  is running/healthy, restart count 0, PostgreSQL `16.15-1.pgdg13+2`; original
  `clubs-bot-stage_pgdata` and both network IDs/config hashes match the journal.
  Six first-install markers include the recovery attempt and observed baseline;
  baseline app and database-ready DB IDs match the running resources. No recovery
  or installer was executed. Shared flock is regular/root-owned/0660/single-link;
  no held lock appeared in the instantaneous procfs observation. No lock was acquired;
  ACL/xattr admission, exclusion of concurrent writers and full release admission remain unverified.
  `.clubs-bot-release-state` is absent: this is not a completed ordinary release.
- Loopback `/health` and `/ready` returned 200; Caddy is enabled/active/running.
  Fresh certificate-verified HTTPS GETs to `stage.nightconcierge.help` returned 200
  for `/health`, `/ready`, `/app`, `/app?mode=platform-owner`; both app responses
  are HTML shells, not authorization evidence. `/api/platform/access` returned 404
  on the old deployed revision. Required bot/owner/five-chat inputs are present;
  owner configuration is positive; values were not printed and real identity was not exercised.
  Neighbor Hookah loopback health returned 200; its historical DB ID remains healthy
  with restart count 0. The historical backend ID was absent, so complete neighbor
  container-identity continuity is not claimed. No Hookah/Caddy/DNS changes occurred.
- Previous delivery target at the time of observation: merged PRs [#545](https://github.com/koteev-m/clubs_bot/pull/545),
  [#546](https://github.com/koteev-m/clubs_bot/pull/546), [#547](https://github.com/koteev-m/clubs_bot/pull/547);
  confirmed remote main `00759b8ebf86414b349aa390097e63f8fd6a0293`.
  Reused same-revision evidence: 15/15 push workflows SUCCESS;
  [Docker Publish 40349552528](https://github.com/koteev-m/clubs_bot/actions/runs/40349552528),
  signed OCI index/SLSA verification and direct GHCR manifest/config digest checks for
  amd64/arm64. Exact target is
  `ghcr.io/koteev-m/clubs_bot/app-bot@sha256:fd39b7829fff0a329ba2fff9edadd6c32e24de46f4a079d987049405e60ad6bc`;
  it is not preloaded on stage. No migration files changed from the historical app
  revision to the target; live pending-migration state was not queried or declared clean.
- At that time the first delivery blocker was [deploy-ssh.yml](../../.github/workflows/deploy-ssh.yml)
  appending `ssh-keyscan` output without validating the trusted pin. The owner
  expressly forbade that workflow; PR #549 subsequently replaced this behavior. No dispatch, release helper execution,
  image pull, recovery, deploy, migration or server configuration mutation occurred;
  no alternative runner or fabricated GitHub release owner was introduced.
  One conditional ordinary stage update was authorized only after all admission gates;
  it was not attempted. The then-next step was separately authorizing the trusted-pin
  workflow fix, now merged as PR #549; neighbor baseline and live schema gates must
  still pass before any subsequent runtime change.
- Documentation continuation: isolated `codex/clb91-stage-docs-20261026`, base
  `00759b8ebf86414b349aa390097e63f8fd6a0293`, worktree
  `/Users/maksimmartynov/.codex/worktrees/clb91-stage-docs-20261026/clubs_bot`.
  `PROJECT_IDENTITY_OK`, exact-base PASS, active foreign instructions=0.
  Primary checkout's existing AGENTS/status changes are preserved. Only this checkpoint,
  the first-install/release runbooks and DEC-038 are changed for one docs commit/Draft PR;
  runtime/workflow changes and merge are outside this publication scope.
  Docs checks: diff/whitespace, added relative paths/anchors, four-file scope and
  historical-text preservation PASS; no JVM/Gradle/runtime tests are required for
  this documentation-only diff. No manual CI rerun or dispatch was performed.

### Historical CLB-91 SSH pin local preparation checkpoint (2026-10-26)

This retains the local-only review and test evidence before PR #549 was published;
its prior publication/hosted-CI next steps describe that historical point only.
The merged implementation and post-merge CI are recorded in the current status above.

- CLB-91 ordinary-release SSH pin, LOCAL ONLY (2026-10-26):
  **CLB91_RELEASE_SSH_PIN_LOCAL_REVIEW_PASS**. Separate persistent worktree
  `/Users/maksimmartynov/.codex/worktrees/clb91-release-ssh-pin/clubs_bot`, detached
  HEAD/base `00759b8ebf86414b349aa390097e63f8fd6a0293`; exact-base identity PASS,
  active clubs-owned instructions, active foreign instructions=0. Primary dirty
  AGENTS/status and the separate docs PR #548 worktree remain untouched.
- Both privileged ordinary-release workflows now validate the selected Environment's
  `SSH_KNOWN_HOSTS` before SSH-agent access; the shared runner revalidates an
  anonymous/root-chain-checked, runner-owned, mode-0600, unlinked, read-only FD18.
  Stage admits only `178.20.209.5:22`, Ed25519 and the owner's VNC-confirmed
  `SHA256:zpgtCw+yuSj+kjxAzuBb6TYMuEarfKtsLTg0g6htgTk`. Prod requires its own
  Environment endpoint/key and refuses stage's. All three SSH/SCP sites use the
  same fixed strict options: no key discovery, user/global config, proxy, DNS trust,
  trust updates, connection multiplexing, password fallback or default identity files.
  Shared lock/FSM, token stdin-only flow and action/permission/concurrency gates remain.
- Fresh offline local Linux ARM64 / CPython 3.12 tests: pin admission/forged-FD/strict
  transport **13/13 PASS**, runner classification **12/12 PASS**, full root-owned
  flock/process/session **25/25 PASS**; full release-state `--strict-ci`
  **73/73 PASS**, 442.327 s, zero failures/errors/skips/expected failures/unexpected
  successes. All original 73 test method ASTs remain identical. Execution used
  disposable local containers, network none, source/rootfs read-only, tmpfs fixtures,
  no Docker socket or credentials. Only root-owned flock fixtures received CHOWN/
  SETUID/SETGID capabilities inside their isolated container; no privileged/host mode.
- YAML and capability validators see **32/32 workflows**; corrected-bound and complete
  release structural validators PASS. Entire existing capability positive/negative
  mutation block PASS; lint topology/accounting **17/17 PASS**. SSH-agent VM suite
  **4/4 PASS** on native Darwin/Node; independent native pin suite **8 PASS + 5 explicit
  Linux-only skips** (13 total). Payment/security validator PASS for 424 Kotlin files,
  **STRUCTURAL_ONLY_NON_AUTHORITATIVE**; no JVM/payment runtime claim. Pinned Gitleaks
  scoped scan of changed paths found zero leaks; no scanner exceptions were changed.
  Focused independent code and provisioning/revision-doc review: **P0/P1/P2=0/0/0**.
- Development/verification errors are not hidden: an env-dict duplicate-key error in
  the new test was fixed; initial Linux tmpfs noexec prevented the fake SSH fixture
  and was rerun with explicit exec on fixture tmpfs. Full flock needs disposable
  root-owned fixtures, not the nonroot pin runner. An old structural SCP needle was
  updated to require the strict options while preserving exactly one upload. Node
  is absent in the Linux reference image; the unchanged VM tests passed on the
  installed native Node instead. No production guard or accounting was relaxed.
- [Pin provisioning contract](secrets-rotation.md#ordinary-release-ssh-pin--clb-91-local-preparation-2026-10-26):
  actual stage Environment secret contents and live policy/principal are **UNVERIFIED**;
  no secret was read/provisioned/rotated. Old historical pins/diagnostic channels and
  DEC-038 bytes on base main are unchanged; the accepted dated replacement remains
  in unmerged [Draft PR #548](https://github.com/koteev-m/clubs_bot/pull/548).
- [Revision/run-identity boundary](release-rollback.md#ordinary-release-ssh-pin-candidate-and-revision-binding--2026-10-26):
  `EXPECTED_REVISION=github.sha` and owner `${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}`
  remain mandatory. The old published `fd39b782...` image belongs to `00759b8...`
  and cannot be substituted for the new workflow's future post-merge SHA. The
  existing-contract path is a separately approved new main/new signed image target
  after normal publication/provenance checks, then one separately authorized stage
  release after fresh runtime/resource/flock/schema admission. No new target is chosen.
- Local publication readiness: **GO for separately authorized publication/review**;
  hosted Ubuntu x86_64 CI, Environment provisioning and live stage release remain
  NOT_RUN. No commit/push/PR/merge, Actions dispatch/rerun, SSH connection or server,
  application/DB/migration/Caddy/Hookah/prod operation occurred in this task. Next:
  obtain separate authorization to publish this exact reviewed local candidate;
  no execution permission transfers from earlier target-specific requests.

### Earlier repository checkpoints

- CLB-198 CI fixture optimization, LOCAL ONLY (2026-10-26):
  **CLB198_LOCAL_VERIFIED_HOSTED_TIMING_PENDING**. New isolated worktree
  `/Users/maksimmartynov/.codex/worktrees/clb198-ci-critical-path/clubs_bot`, detached HEAD/base
  `23a6f70fb04dd438a5fba269271f6e252978b15a` (merged PR #546). Existing primary
  AGENTS/status edits and other worktrees preserved. ID absent in checked pre-existing
  local history/refs/docs and bounded GitHub issues/PR/branches. `PROJECT_IDENTITY_OK`;
  active clubs-owned instructions, active foreign=0.
  [Analysis, measured timings and commands](CLB-198-ci-critical-path.md) and
  [exact method inventory/evidence](evidence/CLB-198-ci-measurements.json).
  Test-only Linux stat dispatch preserves fresh mode/uid/nlink and identity-triplet
  semantics; original Python fallback, timestamps and Darwin behavior retained.
  All existing 73 release-state + 122 corrected-stage method IDs/bodies unchanged.
  Matched offline non-root Linux arm64 2-CPU sweeps: **195/195 PASS before and after**,
  no skips/errors/failures or missing/duplicate IDs. Local release worker wall time
  768.359 -> 532.365 s; slowest among these five workers 811.653 -> 761.913 s
  (6.13%). These exclude lint-core and do not prove hosted CI acceleration.
  New stat regressions 9/9 on Linux and Darwin; existing topology/shard suite 17/17,
  Linux lint/quiesced/corrected validators, syntax/body accounting and diff checks PASS.
  Independent focused read-only source/test review: actionable P0/P1/P2=0.
  Workflow topology, mandatory gates, production/deploy scripts, DB/migrations and
  global configuration untouched; no full JVM/browser or complete Gradle selfcheck rerun.
  Physical/runtime/hosted x86_64 performance is unverified. No commit/publication,
  workflow dispatch/rerun, SSH or server action. Next: separately authorize publication
  of this local candidate for a comparable GitHub-hosted Lint measurement.

- CLB-197 PR #546 Trivy dependency fix, LOCAL ONLY (2026-10-26):
  **CLB197_TRIVY_FIX_LOCAL_READY**. Existing worktree
  `/Users/maksimmartynov/.codex/worktrees/clb196-platform-owner-ui/clubs_bot`, branch
  `codex/clb196-clb197-platform-owner`, unchanged HEAD
  `e314560d23e4182875d2da0d2afead4831bdb9b3`; published [Draft PR #546](https://github.com/koteev-m/clubs_bot/pull/546)
  contains CLB-196/197. `PROJECT_IDENTITY_OK`; active clubs-owned instructions,
  active foreign=0. User-confirmed Security Scan evidence: run `40315994545`,
  attempt 1, job `121548609203`, failed Trivy filesystem step; one HIGH
  `CVE-2023-54404` for npm `zod@3.25.76` in `miniapp/pnpm-lock.yaml`.
  Scoped source/test/tooling search found no zod imports or API usage; `pnpm why zod`
  confirmed only the direct miniapp dependency, already present in the base commit.
  pnpm 11.25.0 removed that dependency and its importer/package/snapshot entries.
  Exact diff checks confirm no other manifest or lockfile drift; no ignore, severity,
  workflow or security-gate changes. Frozen install and supply-chain policy PASS
  (488 entries); offline validation initially lacked cached metadata, then the normal
  network-backed policy check passed with install scripts disabled and no version changes.
  Fresh local verification: Vitest **158/158** (24 files), TypeScript, strict ESLint,
  production build and `git diff --check` PASS. Installed lockfile matches the repository
  lockfile; all six rebuilt dist files are byte-identical to HEAD. Backend and runtime
  source are unchanged, so existing JVM 1,189 PASS, Playwright 9 PASS and focused
  `CLB197_SECURITY_REVIEW_PASS` evidence remain applicable to the unchanged functionality;
  JVM/browser suites were not repeated. Local edits are package.json, pnpm-lock.yaml and
  this checkpoint only. No commit, push, PR update, CI rerun or runtime/config change.
  Trivy on the updated lockfile remains unverified in GitHub until publication.
  Next: obtain separate authorization for commit/push to PR #546 and fresh automatic CI;
  physical Telegram/HTTPS/staging smoke and deployment remain outside this task.

- CLB-197 Platform Owner Telegram Identity, LOCAL ONLY (2026-10-26):
  **PLATFORM_OWNER_AUTH_LOCAL_READY**. Same CLB-196 worktree, detached unchanged
  HEAD/base `af6c74888fa026b1f95833d12b0070d3f5ed6df7`; CLB-196 UI/tests preserved.
  CLB-197 absent from checked local history/main docs/refs and bounded remote branch lookup.
  `PROJECT_IDENTITY_OK`; active clubs-owned instructions attested, active foreign=0.
  [DEC-039](../product/OPEN_DECISIONS.md#dec-039--telegram-identity-владельца-платформы)
  records the user's explicit platform identity and future club-owner isolation decision.
  `GET /api/platform/access` reuses validated header initData and exact positive protected
  `AppConfig.bot.ownerId`, returns only a no-store access boolean, rejects query/body
  credentials, and makes no DB/role writes. Existing legacy OWNER/GLOBAL authority is
  unchanged and insufficient for this cabinet. Safe config logs now expose presence only.
  Bounded `/app?mode=platform-owner` mounts the shared CLB-196 screens only after the
  server check; credentials/page restoration/errors/refusal clear UI access. Original
  loopback dev preview, guest catalogue and guest/staff support remain available.
  Compiled tracked dist refreshed and asset validator PASS; no server ingress changed.
  [Usage and checks](../../miniapp/README.md#platform-owner-telegram-identity-clb-197).
  Final `./gradlew test detekt ktlintCheck --continue --no-configuration-cache` PASS:
  1,189 tests passed, 0 failures/errors, 1 pre-existing disabled `GuestFlowStartTest`.
  Ktor platform auth 6/6, AppConfig 24/24 and packaged-entry tests 4/4 are included.
  Frontend full Vitest 158/158, typecheck, strict ESLint and build PASS; mobile Chrome
  auth 4/4 plus preserved preview/guest/guest-support 5/5 PASS. Production browser smoke
  verifies lazy assets, allowed navigation, 401/403/malformed-response refusal and both
  dev-path refusals, using mock API outcomes only. Cryptographic identity checks use
  signed synthetic initData in Ktor, not the browser mocks. No real identity/token read.
  Corrected own verification fixtures (405 expectation, SDK launch fragment, repeated
  same-document smoke navigation), scoped formatter setup, and one safe-log ktlint wrap;
  affected final checks passed without disabling gates. JVM log:
  `/private/tmp/clb197-jvm-final.log`; browser config/script:
  `/private/tmp/clb197-browser.config.mjs`, `/private/tmp/clb197-production-smoke.mjs`.
  PostgreSQL IT not required for this DB-free endpoint; no schema/transaction code changed.
  Physical Telegram/iPhone, actual configured bot/owner pairing and HTTPS launch remain
  unverified; no SSH, publication, deploy, protected config or real backend startup used.
  Next: separately authorize runtime delivery and Telegram smoke of this read-only entry;
  future club-owner role/scope/permissions and invitation lifecycle still need their own
  implementation. Legacy GLOBAL OWNER must not be issued as a club-owner shortcut.

- CLB-196 platform-owner two-screen UI, LOCAL ONLY (2026-10-26):
  **LOCAL_TWO_SCREENS_READY**. Isolated worktree
  `/Users/maksimmartynov/.codex/worktrees/clb196-platform-owner-ui/clubs_bot`, detached
  HEAD/base `af6c74888fa026b1f95833d12b0070d3f5ed6df7`, matching fetched `origin/main`.
  No prior CLB-196 found in local history/refs/main docs or the bounded remote branch check.
  `PROJECT_IDENTITY_OK`; active clubs-owned instructions attested, active foreign=0.
  [Local preview and validation](../../miniapp/README.md#local-platform-owner-preview-clb-196):
  dev+loopback-only overview and invite routes, real Back/Forward/direct-entry/reload
  history, Telegram BackButton, safe-area CSS, honest unavailable data and disabled
  unfinished navigation. No backend requests, invitation issuance or role assignment.
  Production excludes preview module/CSS and refuses owner/query/preview URL entry.
  Final full Vitest **145/145**, TypeScript, strict ESLint, build, mobile Chrome platform
  smoke **4/4**, guest-support continuation smoke **1/1**, diff/changed-links checks PASS.
  Production bundle inspection plus **4/4** URL/role refusal probes PASS. Its initial
  asset-404/timeouts were local preview configuration errors: `--base /app/react/`
  matches the existing build base; no ingress/config contract changed. Initial own
  afterEach type error and overbroad test URL interception were corrected and rechecked.
  Independent read-only source/test review: no actionable P0/P1/P2. Screenshots retained
  in this chat's `clb196-browser` local artifact directory. Installed lockfile dependencies
  passed supply-chain policy; pnpm reported ignored esbuild install scripts, so checks
  ran the installed Node CLIs directly without granting build-script permission.
  Generated tracked dist files restored after validation; no dependency/config changes.
  Existing primary-checkout AGENTS/status edits preserved. Guest/support/canonical `/app`,
  RBAC, DB, API and server ingress unchanged. Physical iPhone/Telegram acceptance and
  real backend integration are unverified. No publication/deploy/runtime authority used.
  First blocker/next step: agree a server-derived capability contract distinguishing
  platform-owner authority from an invited independent club owner before public integration;
  DEC-005 OWNER/GLOBAL naming alone is insufficient. DEC-003/007 remain unchanged.

- CLB-91 independent P1 verification recorded and main integration assessed, LOCAL ONLY (2026-10-22):
  **CLB91_NETWORK_P1_INDEPENDENT_VERIFIED**.
  **CLB91_P1_RECORDED_MAIN_INTEGRATION_ASSESSED** records this checkpoint-only follow-up;
  it does not close all of CLB-91. Worktree `/private/tmp/clb91-staging-shared-flock`,
  branch `codex/clb91-staging-shared-flock`, unchanged HEAD
  `2bd87bbbab514ca237211005dbf40e489cb7e60a`. `PROJECT_IDENTITY_OK`;
  active foreign instructions=0 separately attested. All seven incoming file SHA-256 values
  matched the verified candidate; index clean, no untracked files. Only this checkpoint
  changes in this follow-up; the other six candidate files remain byte/mode-identical.
  Evidence is retained from the executor and independent-reviewer reports in the task
  conversation, not a test rerun here: Compose2403NetworkTest **3/3 PASS**, the two recovery
  Linux FlockTest cases **2/2 PASS**, **0 FAIL / 0 SKIP**; preceding independent
  RecoveryTest **24/24 PASS** and ComposeRuntimeTest **2/2 PASS** are reused.
  No new P0/P1 findings were reported. Official Compose **2.40.3**, ELF64 Linux AArch64,
  SHA-256 `d26373b19e89160546d15407516cc59f453030d9bc5b43ba7faf16f7b4980137`,
  was verified against the official release and inside the isolated Ubuntu 24.04 ARM64 runner.
  Linux/netlink and Docker inspect jointly confirmed network=none, only loopback addresses
  and usable routes, DOWN/unaddressed fallback tunnel devices, no external connections,
  no Docker sockets, no published ports or persistent volumes; worktree/rootfs read-only,
  tmpfs test files, capabilities dropped, no-new-privileges and no privileged/host-network mode.
  Optional fallback sysctl was NOT_AVAILABLE. Compose used only the loopback mock Engine:
  both expected hashes matched NetworkCreate, matching hashes avoided network mutations,
  wrong hashes on either network caused a denied DELETE attempt. Flock covered receipt,
  files, validator, start and baseline; BUSY refused before Install construction/attempt.
  Runner exit and both test-command exits were 0; --rm cleanup was independently confirmed.
  These are mock/process and bounded runtime-contract results, not live AEZA acceptance:
  real CHAT_ID validity, deployed version/hashes, actual app replacement, DB/data continuity
  and healthy live baseline remain unverified. Publication=NOT_AUTHORIZED;
  live recovery=NOT_AUTHORIZED. No Docker/server operation or test rerun occurred here.
  Read-only `git ls-remote` confirmed main `77e0635a4e43df03eb1bbec7acf91bf832966aa3`.
  The commit is absent locally; GitHub's commit API confirmed its tree equals local HEAD:
  `031b0701392a6e794d066f3d8ace64ce3ad7f241`. Thus no upstream content divergence
  or textual integration conflict exists against this exact main. Effective delta is the
  existing seven-file unstaged diff plus this checkpoint entry, not the already published
  shared-flock implementation: five CHAT_ID Compose mappings and env inputs; installer
  validation/bounded recovery/network-hash admission; first-install/recovery/Compose tests;
  two recovery flock tests; runbook and checkpoint. No changed file is already wholly
  present in main. Shared helper, role SQL, DB service/network/volume/port definitions,
  application/DB configuration code and other-project contracts remain unchanged.
  A later authorized integration must recheck main identity and resulting byte equivalence,
  retain original-revision/template pins and sibling shared-helper layout, verify the diff,
  and satisfy applicable release/security/CI gates. Reuse unchanged-byte local evidence;
  recheck affected tests if bytes, inputs or environment change. No transfer was performed.
  Next: obtain separate authorization for local integration of only this effective delta;
  publication and live recovery remain NOT_AUTHORIZED.

- Preceding CLB-91 bounded recovery P1 network reconciliation, LOCAL ONLY (2026-10-22):
  **CLB91_NETWORK_P1_LOCAL_FIXED**. Incoming seven-file candidate exactly matched its
  retained SHA-256 manifest; same branch/worktree/HEAD as below, clean index, no untracked
  or foreign edits. `PROJECT_IDENTITY_OK`; active foreign instructions=0 separately attested.
  Independent review reported P0=0/P1=1: Compose `run --no-deps` can reconcile divergent
  networks before a later continuity check. [Targeted correction and evidence](CLB-91-aeza-first-install.md#p1-network-reconciliation-admission--compose-2403)
  requires Compose **2.40.3**, the exact trusted two-network model, independently derived
  NetworkHash values and exact IDs/names/labels on both networks **before receipt/effects**.
  Empty/missing/wrong hashes and unsupported versions/models refuse without run/up/stop/rm,
  new markers, DB or volume changes. Ordinary phases, B0/B1 history, one-use receipt,
  stopped-app/healthy-DB checks, shared flock and UNKNOWN replay refusal remain intact.
  Official v2.40.3 binary (release SHA-256 verified), isolated loopback mock Engine: **3/3 PASS**;
  actual NetworkCreate labels match derived hashes for old/new models; wrong hash on either
  network triggers a denied DELETE request even with no-deps. No real Engine lifecycle in this probe.
  Linux first-install/recovery/process **62/62**, full flock **25/25**, existing local
  Compose/JVM **3/3**, release structural/syntax/diff/changed-links checks PASS.
  Compose 5.5.1 is not the v2.40.3 semantic oracle. No plugin installation/replacement,
  SSH/AEZA, real configuration/secrets/DB changes, publication or live recovery occurred.
  Only installer, first-install tests, runbook and this checkpoint changed in this follow-up;
  the other three candidate files are byte-identical. Live version/hashes remain unverified.
  Next: focused re-review of this P1 correction; publication/live execution remain separately authorized.

- Preceding CLB-91 bounded initial app recovery, LOCAL ONLY (2026-10-22):
  **CLB91_BOUNDED_RECOVERY_LOCAL_READY**. Same worktree/branch and unchanged HEAD
  `2bd87bbbab514ca237211005dbf40e489cb7e60a`; its tree equals published base
  `77e0635a4e43df03eb1bbec7acf91bf832966aa3`. Incoming six-file runtime candidate
  retained; seven intended unstaged files now, clean index and no untracked residue.
  `PROJECT_IDENTITY_OK`; active foreign instructions=0 separately attested.
  [Implemented contract and future operator order](CLB-91-aeza-first-install.md#bounded-continuation-of-the-existing-failed-install):
  explicit `recover-application`, original published-template pins/B0/four-marker history,
  only five added CHAT_ID inputs, exact stopped app + unchanged healthy DB/resources,
  durable private one-use attempt before per-file atomic config replacement, fresh
  validate-only, service-scoped app replacement, observed baseline and normal read-only verify.
  Old markers are never rewritten. Receipt retains secret-bearing old env bytes privately;
  B0 and B1 are recomputed, not accepted as caller assertions. Error/UNKNOWN/interruption
  never triggers replay, rollback, reset or containment stop. Shared host flock spans all effects.
  Final Linux first-install/recovery/process tests **57/57 PASS**; actual Compose/JVM **3/3 PASS**;
  complete Linux flock **25/25 PASS**, plus affected recovery cases **2/2 PASS** after the final
  bundle-evidence change. Linux structural gate, syntax, diff and changed links PASS.
  No actual Docker app replacement, real restored-data recheck, native amd64 or live recovery
  occurred. Caddy/neighbor preservation remains a future operator observation, not a local claim.
  Real CHAT_ID and live metadata are unverified; metadata disagreement must refuse, never relax guards.
  No SSH, real configuration/secrets/DB changes, Git refs/GitHub publication or deployment.
  Next: focused review of this local candidate; publication and exact live execution require
  separate owner authorization.

- Preceding CLB-91 initial-install runtime contract, LOCAL ONLY (2026-10-22):
  **CLB91_RUNTIME_CONTRACT_LOCAL_READY**. Worktree `/private/tmp/clb91-staging-shared-flock`,
  branch `codex/clb91-staging-shared-flock`, unchanged HEAD
  `2bd87bbbab514ca237211005dbf40e489cb7e60a`; clean at entry and tree-identical to published
  `77e0635a4e43df03eb1bbec7acf91bf832966aa3` (tree `031b0701392a6e794d066f3d8ace64ce3ad7f241`).
  `PROJECT_IDENTITY_OK`; active foreign instructions=0. Five mandatory chat inputs now
  pass from private config to Compose with nonzero signed-Long admission. DB, volume,
  ports, networks, shared flock, runtime integrations and logging are unchanged.
  Linux first-install/process tests 38/38 and real Compose/isolated AppConfig+Logback
  probes 2/2 PASS; dependent flock cases 23/23 after correcting only fixture permissions/
  writable test location. Linux release structural gate, syntax, diff and links PASS.
  File appender failure is reproduced as nonfatal; CONSOLE remains started.
  The local arm64 candidate JVM probe is not a deployed amd64/full application health test.
  Owner-provided live continuation state: restored healthy DB, stopped app, four attempt/
  schema markers, no baseline. No SSH or new server observation in this local task.
  Existing guards still refuse replay; changing config would invalidate the original binding.
  [Recovery contract, subsequently implemented above](CLB-91-aeza-first-install.md#bounded-continuation-of-the-existing-failed-install)
  retains historical markers/B0, admits only the five-input B1 delta, requires fresh validate-only
  and explicit replacement of only the stopped app. At this earlier checkpoint implementation
  was still awaiting the owner decision now recorded above.
  No real inputs/secrets, backup, Git refs, GitHub, AEZA, DB, Caddy or neighbor resources changed.
  Historical next step was the owner decision; current next step is stated above.

- CLB-91 simple shared staging flock, LOCAL VERIFIED (2026-10-20):
  **CLB_SHARED_STAGING_FLOCK_LOCAL_VERIFIED**. Isolated branch
  `codex/clb91-staging-shared-flock`, worktree `/private/tmp/clb91-staging-shared-flock`,
  exact base/fresh main `b35409bfbee5a6eca8af38253d2da2f504bea940`.
  `PROJECT_IDENTITY_OK`; active foreign instructions=0. Original six unpublished
  HDC/2 worktree files preserved. [Contract and local evidence](CLB-91-shared-staging-flock.md):
  one host flock across the ordinary SSH release; separate locks per first-install
  phase; BUSY before effects; no automatic UNKNOWN recovery. Linux flock 23/23,
  first-install 34/34, strict FSM 73/73, status 80 methods/322 subtests and
  corrected shards 122/122 PASS, no skips. Packaged validator 14/14; actual
  PG16 neighbor isolation 4/4 and existing validate-only rehearsal 9 checks PASS.
  Independent volume data/resource identities preserved; owned fixtures cleaned.
  Affected structural/credential gates, syntax and new/changed links PASS.
  Server/native acceptance and actual restored app baseline remain unverified.
  No commit/push/PR, dispatch, server, real DB, restore or deployment authority used.
  Next: review the local CLB-91 diff.
  **AEZA_REINSTALL=NO_GO; STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.**

- CLB-91 safe bootstrap validation, LOCAL ONLY (2026-10-19): **CLB_AEZA_VALIDATE_ONLY_LOCAL_READY**.
  Actual execution cwd is `/Users/maksimmartynov/.codex/worktrees/clb-miniapp-main-smoke/clubs_bot`,
  unchanged detached HEAD/base and verified remote main `58234a609604194f7b8e0bf4762adbea11776ee4`;
  `PROJECT_IDENTITY_OK`, active foreign instructions=0. No cwd/ref/worktree repair or publication.
  [Implementation and exact evidence](CLB-91-bootstrap-schema-validation.md): independent packaged
  PostgreSQL validate-only launcher, strict stage/prod config, fixed classpath migrations, read-only
  connections, pending/history/checksum refusal, bounded safe output and fixed JVM boundary.
  Existing quiesced migration/release FSM bytes are unchanged. Full unit/quality gate: 1181 PASS,
  one existing disabled test skipped, failures/errors 0; final synthetic PostgreSQL 16 IT PASS with
  unchanged full dumps across 10 in-process and 8 child-JVM scenarios. Detekt, ktlint, logs policy,
  required payment runtime, strict production dependency/installDist and release structural gates PASS.
  Actual local linux/arm64 Docker build and 14 launcher injection/logging regressions PASS.
  Real restored-schema/image compatibility, amd64, stage/prod and AEZA remain unverified.
  Local edits/tests only; no SSH/VPS, external backup disk, real DB/integrations, GitHub Secrets or
  Environments, commit/push/PR, dispatch, deployment or operational database migration.
  One next action: review the local CLB-91 diff. **AEZA_REINSTALL=NO_GO;
  STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.**

- CLB-91 bounded backing diagnostic, LOCAL ONLY (2026-10-15): verified remote main `4104bab2444f31eebca0d8d9f641bb2ca0133f20`; existing registered `clb91-b-postwait-canary/clubs_bot` worktree HEAD `33459361b272d7c2a77457321c904e057894fdae` has the identical committed tree `536e43440ababeffbcdd18f9e6d4daac3c3c4ea5`. PROJECT_IDENTITY_OK; active foreign instructions=0. No checkout/ref/worktree repair or publication in this task.
- Exact native [run 38733750694](https://github.com/koteev-m/clubs_bot/actions/runs/38733750694), number 2 / attempt 1, job `116417709189`, artifact `11970639043`: terminal failure with valid bounded protocol, read-only root prerequisite `backing=FAIL`, preceding `procfs=PASS`; execution/all 24 controls/cleanup NOT_RUN. The exact backing subcheck remains UNKNOWN. The earlier canary succeeded and was cleaned; older native run `38710873064` is cancelled. Native approval V2 deletion was confirmed and remains absent; this task grants no new execution/configuration permission.
- [Local bounded diagnostic](../../scripts/tests/linux-semantic/b-launch/README.md#bounded-backing-diagnostic--local-unpublished) adds only five fixed backing refusal reasons, portable negative regressions and dependent manifest pins. Original no-follow open, root/root/0755 predicate, filesystem allowlist, principal/privilege boundaries, 24 controls, artifact bound, cancellation/cleanup and production release behavior remain unchanged. New local source identities require independent review and a separate publication/execution decision; no previous approval transfers.
- Separate confirmed observation: full public approval-v2 JSON appears once in the failed job's service step-env log. It is not a secret or active new permission after revocation/terminal run. Workflow and approval delivery are unchanged here. No actual owner/mode/filesystem cause is inferred from image documentation; no raw observations are added to public evidence.
- Darwin arm64 portable verification: harness 56/56, workflow/source 51/51, prototype 37/37, diagnostic 68/68, feasibility WorkflowTest 2/2, lint sharding 17/17, native-adapter recipe 9/9 and canary 15/15 PASS. YAML/capability/lint/corrected-stage validators, syntax/source hashes and diff checks PASS; 144 synthetic old/new admission and operation-trace comparisons agree. Focused self-review (not independent): no actionable P0/P1/P2 in this diagnostic diff. Full repository selfcheck was not run or claimed PASS. Native execution of the changed diagnostic remains NOT_RUN. No commit/push/PR, dispatch/rerun, GitHub settings/Variables/Secrets mutation, sudo/root, stage or production operation. Next: review this local diagnostic for a separate publication decision. **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.**

### Historical canary preparation (subsequently published and exercised)

- CLB-91 post-Waiting Environment-variable canary candidate (2026-10-15): exact base/main `c3401dd307b605f25cb52253d279dfbb3281ed26`, worktree `clb91-b-postwait-canary/clubs_bot`. One separately authorized feature commit/push/Draft PR and automatic CI only. Dedicated manual-only, contents-read, two-minute unprivileged job behind the whole-job `clb91-b-native-test` Environment (`deployment: false`), separate concurrency, no checkout, sudo/root/native/Engine/stage access, Secrets, artifacts or external services. Capability policy pins the entire YAML and inline command; visible workflow inventory is exactly 32.
- Future delivery experiment (NOT_AUTHORIZED): independently verify exact merged source and live protection settings; `CLB91_B_POSTWAIT_CANARY` must be absent before dispatch at Environment scope and have no repository/org fallback. After one separately authorized canary dispatch, verify actual run/job/SHA/attempt-1 Waiting identity, then separately authorize creating only that Environment variable with synthetic value `<actual_run_id>:1`; verify scope/value before the owner manually approves only that canary Waiting job. The step-level `vars.CLB91_B_POSTWAIT_CANARY` expression compares against `format('{0}:{1}', github.run_id, github.run_attempt)` and passes only a Boolean to Bash, avoiding raw variable disclosure in Actions env logs. Missing/empty/stale/wrong values fail; fixed script output is only PASS or FAIL. Independently verify run identity and terminal result, then separately authorize canary variable removal. No automatic dispatch/retry/approval or variable write is implemented or authorized here.
- Canary delivery acceptance **NOT_RUN**; any future PASS applies only to that single experiment, not native acceptance or guaranteed future delivery. Existing native run `38710873064`, job `116341628227`, was read-only verified Waiting on the base revision and remains untouched. After a future merge changes main it is stale and must not be reused; no cancellation/replacement is authorized here. Native workflow/driver/manifests/bootstrap/protocol/24 controls and production release code are unchanged. Older local checkpoints below are historical and do not prove current GitHub configuration or grant execution authority. **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.**

### Historical approval-v2 local preparation (subsequently published)

- CLB-91 post-dispatch B native approval v2, local-only (2026-10-14): clean registered detached worktree `/private/tmp/clb91-b-approval-v2/clubs_bot`, exact base/main `95b1fbdb50e1fbd5ca84206ebcd096d49664a44c`, tree `ed7fe1dd291134035bc9118e8efc571a3cb412bc`; PROJECT_IDENTITY_OK, active foreign instructions=0. Earlier B publication/CI checkpoints below are historical. Main includes merged PR #539; its v1 approval required an unreserved future run number. The local v2 candidate replaces that prerequisite with a post-dispatch exact run ID/number and attempt-1 record.
- [Current candidate contract](../../scripts/tests/linux-semantic/b-launch/README.md#post-dispatch-approval-v2--no-v1-fallback): whole-job `clb91-b-native-test` Environment gate, `deployment: false`; separate public Environment variable `CLB91_B_NATIVE_APPROVAL_V2`; strict source/revision/run/expiry binding before sudo and native handoff. No v1/repository-variable fallback. Native source manifest, four native sources, all 24 controls, bootstrap, timeouts, concurrency, evidence limits and production release FSM/runtime pins remain unchanged. An observed pre-spawn cancellation now refuses before Popen; racing cancellation retains bounded refusal/cleanup.
- Actual Environment protection and post-dispatch variable delivery are external prerequisites, not locally authenticated or provisioned. Required independent reviewer, self-review prevention, main-only branch policy, no admin bypass, variable origin/no fallback and one exact waiting-job review require separate acceptance. No GitHub settings/variables/Secrets change, publication, dispatch, sudo/root or stage access has occurred. Native acceptance **NOT_RUN**, GitHub Actions **NOT_DISPATCHED**. Local verification and final source digests belong to this task's handoff; they do not approve these unpublished bytes.
- Verification on Darwin arm64: workflow/approval suite **50/50**, prototype **37/37**, native harness **44/44**, diagnostic suite **68/68**, lint sharding **17/17** PASS; YAML/capability/source closure and Ruby syntax PASS. Independent focused read-only review of the nine-file diff: actionable P0=0, P1=0, P2=0; actual Environment/native acceptance is excluded. Full selfcheck is not represented as PASS; the known `/private/tmp` trusted-ancestor limitation remains. Final affected syntax/hash/diff/preservation evidence is recorded in the handoff.
- Next: independently approve the exact local approval-v2 candidate for a separate publication decision; no configuration or execution authority is implied. **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.**

### Historical final PR #539 inventory fix (subsequently published and merged)

- CLB-91 PR #539 final inventory regression, local-only (2026-10-14): branch `codex/clb91-b-native-acceptance`, HEAD `5132e62bca89237c42b424a5ba864a54b62ca7e5`, remote main `34460528411d377528dd963f0e482ee06a861afe`; PROJECT_IDENTITY_OK, active foreign instructions=0. Lint run `38561616832`, job `115843813964`, reproduced `inventory: expected 30, actual 31`. Both stale literals in the diagnostic suite's exact-count assertion now require 31; real Git-visible missing-one/extra-one fixtures must refuse with actual counts 30/32. Other relevant current inventory expectations were checked; no additional stale exact-count requirement found.
- Darwin verification: targeted failing test 1/1, full diagnostic suite 68/68, existing workflow/capability suite 36/36, feasibility workflow tests 2/2; YAML/capability/lint/corrected-stage validators, source manifests, embedding, syntax and diff checks PASS. Fresh isolated private-review fixture check still exits 1 because its fallback `ROOT` is under world-writable `/private/tmp`; the unchanged production root guard correctly refuses it. Full selfcheck was not repeated or declared PASS; focused suites are the local alternative, not Linux/native acceptance. Production validators/helpers/FSM, native launcher/workflow, pins, permissions and private-review predicates are unchanged. Local edits/tests only: no commit, push, PR mutation, dispatch or stage access. Next: separately authorize publication of the reviewed inventory fix to existing Draft PR #539 for automatic Ubuntu CI. Native acceptance NOT_RUN; **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO**.

### Historical first PR #539 CI correction (published as 5132e62)

- CLB-91 PR #539 local CI continuation (2026-10-14): [Draft PR #539](https://github.com/koteev-m/clubs_bot/pull/539), branch `codex/clb91-b-native-acceptance`, HEAD `f92f04d2f9264e224c4e09a4138eb8f2fc035e40`, main `34460528411d377528dd963f0e482ee06a861afe`; PROJECT_IDENTITY_OK, active foreign instructions=0. The Lint failure in run `38549296276` reproduced: the capability fixture omitted the new workflow's pinned source closure. Local preparation now reuses the unchanged source validator before copying its exact closure and manifest; visible workflow inventory is 31, including the two deliberately untracked workflows. Missing/modified sources, mismatched manifests and unsafe workflows still refuse. No production/native source, manifest, workflow, source pin or security validator changes.
- Targeted Darwin checks: portable workflow/fixture suite 36/36 PASS, lint sharding 17/17 PASS, runtime feasibility 24 PASS with 6 existing Linux-only skips. Build run `38549296201` timed out in the retry worker's second wait; Tests run `38549296108` passed the same test on the identical SHA. Narrow offline Gradle execution passed 3/3 on Darwin arm64; no deterministic Kotlin defect was established, and Kotlin bytes/timeouts remain unchanged. This does not resolve the Ubuntu failure or establish Linux/native acceptance. Independent focused fixture review: P0=0, P1=0, actionable P2=0. The delegated selfcheck passed the repaired alias fixture and existing capability negatives, but exited 1 at unchanged `FixtureBoundary.test_parent_guards_and_owned_cleanup`: 31/32 private-review tests passed; its fallback assertion assumes checkout `ROOT` is safe, while this registered worktree is under world-writable `/private/tmp`. The production guard correctly refuses that ancestor. Full lint-core verification remains blocked in this local layout; no guard or unrelated test was relaxed.
- Permission boundary: local fixes/tests only; publication **NOT_AUTHORIZED**, no rerun/dispatch or stage access. Primary dirty/frozen worktrees preserved. Next: separately authorize publication of the reviewed fixture correction to the existing Draft PR and bounded automatic Ubuntu CI verification, including the unchanged Kotlin scenario. Native privileged acceptance NOT_RUN; **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO**.

### Historical pre-publication native workflow preparation (superseded)

- CLB-91 dedicated native workflow preparation (2026-10-14): **CLB91_B_NATIVE_WORKFLOW_LOCAL_READY**, existing registered detached worktree `clb91-b-launch-candidate/clubs_bot`, HEAD/main `34460528411d377528dd963f0e482ee06a861afe`, tree `3101ddd39e3258f144ca586b1b95841d4d987a0f`; PROJECT_IDENTITY_OK, active foreign instructions=0. Existing candidate and primary/frozen worktrees preserved; no new worktree or Git publication.
- [Local workflow/source contract](../../scripts/tests/linux-semantic/b-launch/README.md#dedicated-manual-workflow-candidate--not_dispatched): one manual-only `ubuntu-24.04` x64 job, main/owner/attempt-1/exact approved future revision, contents-read only, no Environment/Secrets/OIDC/deployment access. The public external source approval record is NOT PROVISIONED; current base is not approval for unpublished bytes. Exact seven-file closure, initial source/bootstrap checks, fixed sudo transition to captured approved test-only code, read-only native prerequisites before fixture setup, 120s operation / 150s capture / 10-minute job and own concurrency group; only validated <=4096-byte JSON with 3-day retention is uploadable. Existing Tests/deployment workflows and all 24 native controls remain unchanged in behavior.
- Current unprivileged Darwin verification: workflow/approval/source/artifact/transport suite **30/30**, harness **44/44**, prototype **37/37**, all exit 0/no skips. Includes actual ordinary SIGTERM cancellation after capture, owned publication rollback, short reads/tamper, genuine ordinary-child timeout/cancellation and strict workflow mutations; no sudo/native setup. Workflow YAML/capability/source validators, syntax, scoped links/modes/whitespace and preservation checks accompany the candidate. Independent review found/fixed two P2 (runner file-command layout and swallowed post-capture cancellation); final P0=0, P1=0, actionable P2=0.
- Native Linux privileged acceptance **NOT_RUN**; GitHub Actions **NOT_DISPATCHED**. Source restriction is not OS-enforced sudo confinement: hosted-runner provider/image, initial Python/sudo/loader trust, actual capabilities/LSM/procfs/backing and cleanup still need independent native acceptance. Unconfirmed root descendant/cleanup means no artifact/PASS and disposable VM teardown. Publication, public approval configuration, runner/root-test authority and one exact future dispatch with checkout/artifact network/cost need separate permissions; pending-run replacement must be checked before dispatch. No production helper/FSM, runtime pins, release authority, Engine/stage data or stage actions changed. Next: separately authorize publication of the reviewed local candidate; dispatch remains separately gated. **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO**.

### Historical PR #538 documentation checkpoint (superseded)

- CLB-91 documentation P2 correction (2026-10-13): [Draft PR #538](https://github.com/koteev-m/clubs_bot/pull/538) is OPEN/Draft and contains the completed local private-review v2, fixed Docker CLI/plugin contract and bounded Compose adapter. Worktree `clb91-helper-capture`, branch `codex/clb91-private-review-compose-recovery`; pre-documentation HEAD `e5453ec67405b7d77c12c9f3da47d77a49c27d03`, base/main `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`. PROJECT_IDENTITY_OK; active foreign instructions=0.
- Independent final review of that HEAD: **CLB91_FINAL_REVIEW_FINDINGS**, P0=0, P1=0; the sole actionable P2 is stale operational documentation. This two-document correction marks the old executor blocker and publication instructions as historical/superseded and links the [current local contract](release-rollback.md#clb-91-fixed-non-root-docker-cliplugin-candidate-local-only). LOCAL_EXECUTOR_CONTRACT_GAP is closed locally; no adapter reimplementation is needed. Production code, tests, workflow, source pins and security contracts are unchanged.
- All **14 workflows passed on the pre-documentation HEAD above**; the native prototype job was skipped. This evidence does not cover the new documentation commit's CI and does not establish native/live acceptance. Native Compose/namespace, current stage bootstrap/executable/dependency/plugin identities and effective environment, GPG/reviewer/approval configuration, real Compose equivalence and fresh recovery predicates remain unverified. **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO**.
- After this documentation publication, verify CI for the new PR HEAD, then obtain a separately authorized merge decision. Successful CI or merge grants no authority for provisioning, private capture, Environment approval, resume, deployment or any stage operation. The older snapshots below retain their original evidence and task-local permissions; their publication/executor next steps no longer describe the current candidate.

## Historical operational snapshots (superseded)

- CLB-91 final Ubuntu private-review fixture repair (2026-10-13): **CLB91_FINAL_LINT_LOCAL_READY**, existing `clb91-helper-capture` / `codex/clb91-private-review-compose-recovery`, unchanged HEAD `fbda6637eef2e6769bd1089afce658530bdf3de8`; main remains `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`, PR #538 OPEN/Draft. PROJECT_IDENTITY_OK; active foreign instructions 0.
- CI lint-core job 115280710230 failed 18 private-review cases in shared setUp because Ubuntu `/tmp` is an unsafe ancestor. The synthetic fixture now chooses only a canonical parent accepted by the unchanged production root guard, with a guarded checkout fallback. All original 30 tests plus two new ancestor/owner/symlink/identity/owned-cleanup regressions PASS: **32/32 on unprivileged Ubuntu 24.04 amd64 (emulated on Mac)**. Portable crypto refusals 5/5; actual crypto/native/stage acceptance NOT_RUN. Complete Darwin delegated selfcheck PASS, including the final 32-test bytes; no Darwin result is Linux acceptance.
- Focused review P0=0, P1=0, actionable P2=0. Production security/runtime, private-review v2, Compose adapter, source pins and release-state bytes unchanged; frozen launcher preserved. No commit/amend/push/PR mutation, rerun or stage operation. One next action: separately authorize publishing this reviewed fixture/checkpoint delta to existing Draft PR #538. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-91 Draft PR #538 CI repair (2026-10-13): **CLB91_ALL_CI_FIXES_LOCAL_READY**, existing `clb91-helper-capture` / `codex/clb91-private-review-compose-recovery`, unchanged published HEAD `a43c7b388731529cb58bf84e405ecc64697d46ef` over `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`. PROJECT_IDENTITY_OK; active foreign instructions 0. No commit/amend/push, Actions rerun/dispatch or stage operation was performed.
- CI causes repaired: pinned Gitleaks Docker diagnostics now explicitly use `--no-color`, preserving strict error/report checks and all checksum exceptions; corrected CLI fixtures select only a parent accepted by the actual private-root guard (Ubuntu `/tmp` is rejected), and the audit assertion no longer depends on a subtest-local assignment. Historical CLB-191/amd64 tests verify exact baseline bytes under unchanged pins and explicitly refuse current changed sources. Stale APT package-runner and principal-UID feasibility dependency pins now match the already published dependency bytes, with historical-pin refusal tests; wrapper/privileges/commands remain unchanged.
- Evidence: non-root Ubuntu 24.04 arm64 synthetic corrected shards authority/executor/import-root/support **10/24/16/72 PASS**, 122 total, no skips; Gitleaks 8.28.0 pinned Linux scanner suite **66/66 PASS**; APT/principal controls **21/17 PASS** on both Darwin and Linux, feasibility **30/30 PASS** on Linux. Complete delegated selfcheck on Darwin **PASS**, including private review 30, portable crypto 5, runtime/planner/capture 38/21/10 and strict release-status 80. Platform-specific Darwin skips are not Linux acceptance; the unchanged release-state suite remains delegated to its required exact-head CI job.
- Independent focused review: P0=0, P1=0, actionable P2=0. Corrected helper, private-review v2, authorization, Compose semantics and FSM bytes are unchanged; the only production edits are the two exact dependent source pins. Frozen ten-file launcher remains byte/mode/HEAD/status-identical. Actual GPG acceptance was not rerun; native Compose/namespace acceptance and live stage trust remain unverified.
- Prepared, validated commit message (62 characters): `fix(ops): private binding review and compose recovery (CLB-91)`. One next action: separately authorize updating the existing PR commit/message and a lease-protected push; the old published header still requires correction. No publication is authorized by this checkpoint. **STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO**.

- CLB-91 fixed Docker CLI/plugin and non-root Compose continuation (2026-10-13): **CLB91_EXECUTOR_COMPOSE_LOCAL_READY**, existing `clb91-helper-capture/clubs_bot`, detached HEAD and twice read-only verified remote main `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`; PROJECT_IDENTITY_OK, active foreign instructions 0. This entry supersedes only the LOCAL_EXECUTOR_CONTRACT_GAP/adapter-next-step entry below. The pre-edit 13-file candidate (+2428/-133), all untracked sources, the separate frozen ten-file launcher and primary user checkpoint were inventoried/backed up; protected worktrees remain byte/mode/HEAD/status-identical.
- Fixed candidate retains Docker CLI29.3.1 `/usr/bin/docker` + Compose5.1.1 `/usr/libexec/docker/cli-plugins/docker-compose`, derived from official public artifacts/tagged behavior and the existing accepted Ubuntu closure. The entire196-leaf profile, aliases and existing checker/planner/capture code are embedded in the authenticated helper blob. Actual environment/PATH identity, earlier plugin candidates, empty held anonymous Docker config, accounts/core/locale/dependency gates precede private Compose capture. Unknown profile, source/dependency/config/environment drift or unsupported bootstrap/host context refuses; no standalone fallback, synthetic semantic environment, launcher or privileges were added.
- Exactly one AST-confirmed `services.app.env_file` sequence with literal `.env` is supported. Canonical input is required/present, leased via bounded no-follow FDs under application→operation locks, and checked for owner/mode/nlink/device/size/short read/full identity/drift. A sealed computational projection and CLI `--env-file` share that captured input; normalizers receive no original dotenv FD/pathname and retain canonical cwd/project plus actual helper environment. Existing remove→explicit→refuse and complete typed BEFORE/AFTER + both resolved-model round trips remain mandatory. Private candidate is never applied to stage files.
- Retained private-review v2 uses ciphertext-only evidence, independently verified Mac human review, protected `CLB91_REVIEWED_ROOT_APPROVAL`, exact incident/source/implementation/run/attempt/expiry and durable one-shot claim; no public binding/config hash, old vars/input fallback or automatic approval/provisioning. Existing operation_result/resume/claim/ready/status predicates and Bash start transitions are AST/byte-identical to the retained candidate. Post-up original-dotenv drift now correctly refuses before healthy/success; consumed authorization survives and replay stays blocked. Original I/O guard attribution and bounded cancellation/cleanup remain.
- Verification: 38 Runtime-gate, 21 helper-planner, 10 FD/capture, 30 retained private-review and 7 synthetic-key crypto tests PASS; 121 corrected-stage methods PASS with no skips (120 unchanged methods across existing shards, one strengthened original-dotenv-swap expectation rerun PASS); 17 shard-accounting tests PASS; affected diagnostic/semantic/inventory/feasibility/package checks PASS with explicit Linux-only skips. Actual GPG2.5.24 tests use only temporary synthetic keypairs. Actual offline Compose5.1.1 shared regressions run on Darwin/synthetic inputs, not the fixed Linux CLI/plugin/FD pipeline. Related workflow/source/capability/lint/quiesced validators, exhaustive shard inventory, embedding/argument caps, syntax, affected links and diff checks pass. Linux-only feasibility/package checks are explicitly skipped/NOT_RUN; Linux Compose/FD/native and live stage acceptance remain NOT_RUN.
- Focused independent source/security review: P0=0, P1=0, actionable P2=0 after fixes; review binds the full retained+new source. LOCAL_EXECUTOR_CONTRACT_GAP and unbounded findmnt are closed locally without Runtime/FSM/security-gate downgrade. Initial SSH/PATH-resolved Bash/Python bootstrap, root/kernel and current protected host/receiver/environment facts remain independent external prerequisites. No historical run or CLB-195 synthetic PASS establishes current stage bytes, equivalence, app state or trust. See [fixed contract](release-rollback.md#clb-91-fixed-non-root-docker-cliplugin-candidate-local-only).
- Only authorized local code/tests/docs and disposable public/synthetic evidence changed. No new card/branch/worktree, commit/push/PR, Actions dispatch/rerun, Environment/Secret mutation, stage/SSH/provider access, real keys/secrets/Compose input, provisioning/server writes, migration/recovery/rollback/resume/deploy. One next step: separate publication decision for this reviewed diff, followed by separately authorized Linux acceptance before any stage authority. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-91 non-root Compose compatibility continuation (2026-10-13): **CLB91_HELPER_CAPTURE_BLOCKED**, existing `clb91-helper-capture/clubs_bot`, detached HEAD and fresh read-only remote main `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`; PROJECT_IDENTITY_OK, active foreign instructions 0. Full pre-edit candidate (13 files, +2379/-133 including untracked sources) was inventoried and privately backed up. This entry supersedes only the proposed adapter next step below; private-review v2 remains locally ready, unpublished, without stage authority.
- **P1 LOCAL_EXECUTOR_CONTRACT_GAP**: corrected `compose_call` invokes PATH-resolved `docker compose` for normalization and resolved-model/lifecycle reuse. The existing independently pinned semantic profile covers standalone `/usr/local/bin/docker-compose` 5.1.1, not that Docker CLI or its plugin selection/closure; it also lacks the corrected helper's `socket` module closure and cannot validate the whole helper unchanged. Runtime inventory is explicitly observation, not approval. Missing live acceptance alone is not the blocker: no fixed supported contract for the actual executor is supplied locally. See [executor prerequisite](release-rollback.md#clb-91-corrected-compose-compatibility--local-executor-prerequisite).
- A caller normalization callback could reuse the planner's sealed-input projection and complete typed comparison while retaining the helper's actual `docker_environment`, held canonical cwd/project and execution context. Direct `prepare` substitutes PATH/HOME/TMPDIR/DOCKER_CONFIG/DOCKER_HOST. Comparing models with standalone Compose would not prove their reuse by an unverified different executor. Selecting standalone for every call would require an explicit executor-contract choice and complete applicable helper Runtime profile; neither is silently adopted here.
- Stop condition: do not pass private configuration to an unsupported Runtime. No adapter, AST exception, Runtime pin, source pin, workflow or release-state change was made. The `env_file` guard remains closed; equivalence, captured FD handling and successful stage recovery are not claimed. Existing encrypted evidence, substantive human review, protected approval/private control v2 and durable claim remain byte-identical. Frozen ten-file launcher candidate and primary user changes remain untouched.
- Verification: read-only AST/profile probe reproduces the executor/closure/context gap without private values or normalizer execution; complete typed-comparator regressions, identity, source/structure, workflow YAML/capability/delegation, quiesced, affected links and diff checks pass. The previous 30 review, 7 crypto, 116 corrected-stage and 17 lint/shard results are reused only for unchanged source/test bytes, not reported as new execution. Focused independent review retains one P1 above, no P0 or actionable P2. Linux Compose/FD/native and live stage acceptance remain NOT_RUN; historical runs do not establish current stage bytes.
- Only the checkpoint and runbook were extended in this continuation. No new worktree/branch/card, publication, dispatch/rerun, Environment approval, stage/SSH/provider access, real secrets, provisioning, server writes, migration, recovery, rollback, resume or deploy. One next action: agree the exact supported executor and complete independently accepted Runtime profile for that same normalization/reuse pipeline, preserving the current Docker execution context, before resuming local adapter implementation. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-91 private root-binding review continuation (2026-10-12): **CLB91_PRIVATE_REVIEW_CHANNEL_LOCAL_READY** in existing isolated `clb91-helper-capture/clubs_bot`, detached HEAD/base and preflight remote main `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`; PROJECT_IDENTITY_OK, active foreign instructions 0. This supersedes only the missing-review-channel blocker in the inherited checkpoint below; those original lines, primary user edits and frozen ten-file launcher candidate are preserved. No Compose adapter was implemented.
- Local private contract: protected runner holds the full binding only privately; exact separately accepted GnuPG 2.5.24 runtime/receiver fingerprint encrypts AEAD evidence, and Actions uploads ciphertext only. Mac human consumer verifies exact approved producer source/run/attempt/artifact before decrypt, checks full binding/provenance, and requires separate exact terminal confirmation. No real reviewer keys or production runtime/key pins were created, read, adopted or provisioned. See [private review v2](release-rollback.md#clb-91-private-root-binding-review-v2).
- Authorization is intentionally incompatible with v1: eight public dispatch inputs, no public authorization/hash output or legacy vars fallback; strict full-binding `CLB91_REVIEWED_ROOT_APPROVAL` stage Environment Secret and private control v2. Default one-hour approval is bounded by 24-hour evidence and exact selected resume run number/attempt 1/source/incident; trusted-clock rechecks precede durable claim, start and Compose admission. Private consumed metadata, fresh binding/state/root comparisons and one-claim/one-submission/lost-ACK predicates remain. Expiry never resets a claim or authorizes retry; no automatic approval, pin provisioning or resume.
- Affected checks PASS: 30 private-review regressions; 7 crypto regressions including actual GPG 2.5.24 encryption/decryption with temporary synthetic keypairs; all 116 existing corrected-stage methods with no skipped/renamed methods; 17 lint/shard-accounting tests; corrected source/structure, quiesced, workflow YAML/capability/delegation validators, changed Python/Ruby/shell syntax, affected links and diff checks. Existing-suite execution was partitioned; successful unchanged method/fixture/source bytes were reused only for unaffected methods. Real crypto evidence is Darwin arm64, not Linux/static/native/Compose acceptance; those and stage verification remain NOT_RUN.
- Focused independent source review: P0=0, P1=0, actionable P2=0. Separate live proof remains necessary for owner/account, protected-main/no-overlap policy, independently accepted runner/Mac crypto and TLS runtime, actual receiver key, retired legacy authority, exact Secret provisioning and any later capture/resume. This local channel closes disclosure/review/authorization defects only; historical `compose_subset/invalid`, migration/app ambiguity and resume refusal are not reclassified as current successful stage evidence.
- No publication, dispatch/rerun, Environment approval, stage/SSH/provider access, real secrets/private production data, root/sudo operations, server Compose/.env changes, migration, recovery, rollback, resume or deploy. One next action: separately authorize the already agreed local non-root Compose adapter continuation in CLB-91, preserving this private review contract. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-91 minimal non-root helper continuation (2026-10-12): **CLB91_HELPER_CAPTURE_BLOCKED**. New isolated managed worktree `clb91-helper-capture/clubs_bot`, detached HEAD/base and fresh remote main `c4f4ce26b8452b31ee0e27e5511a117baa0a5d06`; PROJECT_IDENTITY_OK, active foreign instructions 0. The frozen ten-file launcher candidate and primary user edits are preserved. No helper, planner, workflow, source-pin or release-state changes were made.
- Stop condition 7: **P1 PRIVATE_ROOT_BINDING_REVIEW_CHANNEL_MISSING**. Existing bounded SSH capture delivers the full candidate into runner memory, but the accepted operator review path is its public stdout; see [runner](../../scripts/deploy/corrected-stage-release.py), [workflow](../../.github/workflows/corrected-stage-release.yml) and [historical binding contract](release-rollback.md). Protected `CLB82_AUTHORIZED_ROOT_BINDING` is an input for an already-approved pin, not a private candidate retrieval/review channel. Removing public candidate output alone would remove the documented review/reconstruction path. No accepted private reviewer consumer, recipient binding or retention/cleanup contract is supplied.
- Focused independent source review also found public configuration hashes/object information, provenance binding digest, and binding-derived exact authorization passing through dispatch/job outputs. A memory-only callback without an accepted consumer, public hash, acknowledgement or automatic candidate adoption does not preserve separate human approval. No new private channel or authorization carrier was invented in this scope.
- Bounded synthetic in-memory probe confirmed the existing disclosure of a synthetic configuration hash and binding path, with raw canary absent and lifecycle calls zero. This reproduces the privacy violation; it is not a passing privacy regression or a capture-equivalence result. Existing corrected source-pin/structural, workflow YAML and capability validators pass. Host is Darwin arm64; Linux Compose/FD acceptance and live stage capture are NOT_RUN. Historical stage observations and CLB-195 native PASS remain historical evidence only.
- Changes are checkpoint-only. No publication, dispatch/rerun, Environment approval, SSH/stage/provider/secrets access, provisioning, server configuration write, migration, recovery, rollback, resume or deploy. Next action: accept or supply a concrete private runner-to-reviewer-to-protected-authorization contract, including exact recipient identity, allowed private boundary, bounded handling/cleanup and separate exact approval, while retaining the existing incident and release predicates. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 fixture initializer fix (2026-10-12): existing diagnostic worktree/branch at unchanged HEAD `246c104563cb50606de1aa1dafa322a09924c62a`; PROJECT_IDENTITY_OK, active foreign instructions 0. User-supplied Tests 38245291104 reports fixture line 149 / warning other; the incomplete `probe_args` initializer reproduces missing-field-initializers in the supplied Linux GCC 14.2 experiment and local Apple Clang regression. Generated-only shape-checked `{0},{0}` preserves all six values and subsequent checked fstat/clone/cleanup logic; original fixture/pins and native security predicates remain unchanged. Existing 14-test suite now requires unprivileged full static adapter+fixture compilation on Linux through the existing bounded compiler harness and static ELF checks; automatic Lint already runs it, no new workflow or external preparation. Mac portable 14/14 and harness 13/13 PASS; Linux compile scheduling/failure is unit-tested, but actual new Linux GCC/Ubuntu 13 static build and native execution remain unverified. No publication, dispatch or stage operation. One next action: reviewed publication of this fix to existing PR #537. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 fixture compilation follow-up (2026-10-12): worktree `/private/tmp/clb195-native-build-diagnostics`, branch `codex/clb195-native-build-diagnostics`, unchanged HEAD `06b8d55ebeff4d8fa64ee4584a5728b238beacdd`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. Terminal [Tests 38239985347](https://github.com/koteev-m/clubs_bot/actions/runs/38239985347), attempt 1, and artifact `11742932203` match local source hashes: prior/portable/core PASS, adapter hash recorded, then `fixture_compile` / `command_nonzero`, capture/cleanup NOT_RUN. Exact GCC/linker cause remains UNKNOWN. Local candidate extends the existing bounded compiler observer only to fixture compilation and its fixed source/header basenames; routing, malformed/no-leak and real synthetic transport refusal regressions preserve FAIL and cleanup. Strict flags, artifact/PASS predicates, historical fixture/adapter pins, CLB-191/192 and production/release sources remain unchanged. Portable evidence is not Ubuntu static/native acceptance; NATIVE_PENDING. No commit/push/dispatch/stage operation; prior user changes/processes preserved. One next action: separately authorize publication and one exact-commit native Tests to obtain the bounded fixture GCC diagnostic. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 confirmed adapter GCC blocker fix (2026-10-12): existing worktree `/private/tmp/clb195-native-build-diagnostics`, branch `codex/clb195-native-build-diagnostics`, unchanged HEAD `60d19d4c187ed4d8196710ab033bc4b89eefd6d1`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. User-confirmed [Tests 38236374063](https://github.com/koteev-m/clubs_bot/actions/runs/38236374063), attempt 1, reports prior/portable PASS then `adapter_compile` / `command_nonzero`, `adapter.c:931`, `unused-result`. Both `child_fail` writes ignore their results in the pinned input. Local CLB-195-only shape-checked transformation requires complete writes, retains cleanup before output, fixed messages and unconditional failure exit 120. Historical adapter/pins, Runtime/planner, strict flags, native PASS/cleanup and release gates are unchanged. Regression rejects unexpected source shapes, compares exact generated bytes/hash and compiles the extracted function with explicit result-use enforcement; failed/short writes on both calls preserve cleanup and exit 120. Bootstrap 14/14, CI harness 13/13, workflow validators, syntax/source/hash and diff checks PASS on Darwin arm64 / Apple Clang; this is not Ubuntu static/native acceptance, which remains NATIVE_PENDING. No publication, dispatch or stage action. Existing user changes/local processes preserved. One next action: separately authorize publication of this reviewed fix to PR #537 and one exact-commit native Tests verification. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 adapter-compile follow-up (2026-10-12): existing diagnostic worktree `/private/tmp/clb195-native-build-diagnostics`, branch `codex/clb195-native-build-diagnostics`, unchanged HEAD `14fee9a9eba70ecdf768d311b7836b7c7aae2077`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. Terminal [Tests 38230093134](https://github.com/koteev-m/clubs_bot/actions/runs/38230093134), attempt 1, and artifact `11738268287` match all five local CLB-195 source hashes: prior/portable PASS then `adapter_compile` / `command_nonzero`; core/capture/cleanup NOT_RUN. Exact GCC warning/error/linker cause remains UNKNOWN. Unit wrapper-validation network failure is a separate environment failure. Local adapter-only bounded stderr observer preserves the pinned transport's deadline, cancellation, cleanup and refusal code; historical sources/pins, compiler flags, native PASS and artifact contracts are unchanged. Only fixed basename/line/warning fields may reach the console; unsupported output is UNKNOWN. Portable parser/transport negatives and local checks are not Ubuntu native acceptance. No publication, dispatch, stage or privileged local execution. One next action: hand this local diagnostic candidate to ChatGPT for a separate publication/native-verification decision. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 native build diagnosis (2026-10-12): local worktree `/private/tmp/clb195-private-support-loop`, unchanged branch `codex/clb195-namespace-bootstrap` / HEAD `d3268c7d10736a0d697221e1ad1eec5cb3d9bf68`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. Terminal [main Tests 38215257414](https://github.com/koteev-m/clubs_bot/actions/runs/38215257414), attempt 1 / CI commit `ecdc977e0eb74ce5b216c007f24b13ff97c1dd49`, confirms unit/integration and preceding CLB-191/192 SUCCESS, CLB-195 portable PASS then build FAIL. Artifact `11732102506` has `build={}`, core/capture/cleanup and all native controls NOT_RUN; its five CLB-195 source hashes match the local pre-edit files. Exact failing operation remains UNKNOWN: materialization, adapter/core compilation, bounded binary reads or static ELF checks; fixture build and privilege cannot explain this pre-core record. Local coordinator candidate publishes only fixed build operation/reason categories, preserving compiler flags, exception propagation, PASS criteria and artifact schema. Portable 14/14 and CI harness 13/13, source pins/syntax, workflow validators and diff checks PASS; synthetic fault injection is not native acceptance. Local host is Darwin arm64 / Apple Clang, with no authorized native Ubuntu GCC execution environment; static Linux compilation and new native namespace execution remain NATIVE_PENDING. Prior user edits and local processes preserved; zero publication, dispatch, rerun or stage operations. One next action: separately authorize publication and one exact-commit native verification of this bounded diagnostic candidate. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 local GCC blocker fix (2026-10-10): same worktree `/private/tmp/clb195-private-support-loop`, branch `codex/clb195-namespace-bootstrap`, HEAD `0c896176eb547d62776805b401db02b5a1c82ca1`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. User-supplied [Lint evidence](https://github.com/koteev-m/clubs_bot/actions/runs/37982935449) reports `core-tests.c:98`, `warning=other`; the ignored `symlinkat` result is confirmed in source, but exact Ubuntu warning and fortify setting remain unproven. Local builder now shape-checks substitutions in the copied CLB-195 core test: both symlinks, pipe/fork setup and write/pwrite results are checked, all prior assertions and compiler flags retained. Original native-adapter/CLB-191/192 sources and historical pins remain unchanged. Portable 14/14, CI harness 13/13, source pins/syntax, workflow validators and diff checks PASS; six injected syscall failures require failed summaries plus owned-fixture cleanup. Explicit `warn_unused_result` compilation rejects the old test and accepts the checked variant on the local host; this is not native Ubuntu acceptance. Other local edits/processes are preserved; no network, commit, push, dispatch or stage operation. New native behavior remains NATIVE_PENDING. One next action: separately authorize publication of this local fix to the same Draft PR for automatic Ubuntu Lint verification. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 Linux portable C-test follow-up (2026-10-09): user-provided terminal [Tests #1593](https://github.com/koteev-m/clubs_bot/actions/runs/37965271312), attempt 1 at `663ba6f76bccd0fa92cde9260ff7b2f29d1e328c`, reports unit/integration and prior native CLB-191/192 SUCCESS, CLB-195 failure at `test_generated_common_c_core_real_lifecycle` in portable phase before static build or namespace execution. Existing evidence does not distinguish compiler exit, C process exit, timeout, stderr or summary predicate. Current worktree adds a bounded fixed `c_stage` classification only; all C assertions, 14-test completeness, exit matching and native gates remain. macOS Apple Clang targeted C test PASS; local Linux GCC unavailable and Docker socket access denied without additional rights, so Ubuntu root cause and new native behavior remain unverified. Portable 14/14, CI harness 13/13, workflow validators, source/syntax and diff checks PASS; synthetic compiler refusal emits only the fixed stage and FAIL. User authorized one reviewed commit/push to the same Draft PR and one exact-ref manual Tests dispatch; run identity and outcome belong in the handoff. No stage operation or readiness claim. One next action: verify published diagnostic bytes, then run the single authorized native Ubuntu check. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 portable refusal follow-up (2026-10-09): user-provided completed [Tests #1591](https://github.com/koteev-m/clubs_bot/actions/runs/37949150044), attempt 1 at `afcce31e15dc94eca2d5a0f258fbab6dfac5c9ba`: unit/integration SUCCESS, preceding CLB-191/192 native steps SUCCESS; namespace step FAIL before static build and privilege. Bounded artifact says `phase=portable`, `prior=PASS`, all later steps/controls NOT_RUN, `cleanup=NOT_RUN`; published logs contain only `CLB195_NAMESPACE_FAIL`. The coordinator swallowed child traceback, so the exact failing Ubuntu test remains UNKNOWN. Local Mac suite passes; a separate Mac system-Python 3.9 failure in the C compiler test is due to the local temp-path environment and is not Ubuntu evidence. Diagnostic candidate adds a fixed-name, bounded portable result without raw stderr or changed assertions; local 14/14 bootstrap, 13/13 harness, 9/9 recipe and affected static/workflow checks PASS. Existing user edits/processes preserved. User authorized one reviewed commit/push to existing Draft PR #536 and one exact-ref manual Tests dispatch; identities and outcome belong in the handoff. No stage operation or readiness claim. One next action: review the single follow-up run to identify the actual Ubuntu predicate or bounded next refusal. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-195 namespace-bootstrap local candidate (2026-10-09): same worktree `/private/tmp/clb195-private-support-loop`, base/main `097cafbce1759a956a1ef377bfe7e3764be312bc`, tree `1cd95681d24463306dbc6f43a72831e37d85fbd9`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. User selected the existing manual Tests / ubuntu-24.04 `amd64-runtime-prototype` for future verification, with explicit user authorization for focused review, one thematic branch/minimal commit/push, one Draft PR and one exact-ref manual Tests dispatch; Darwin maps refusal is a local execution limit, not a development blocker. [Implemented synthetic candidate and exact checks](../../scripts/tests/linux-semantic/namespace-bootstrap/README.md): pinned native-adapter variant, full Runtime before producer snapshot, original-object capture/locks/rechecks, additional snapshot-only worker mount/PID/network view, fixed source bundle and bounded authenticated result/cleanup. CLB-192 run `37757252333` / attempt 1 / commit `9234bacd421c6ac87dfd92b5c0c73a838f0660ca` remains PASS for unchanged components. New integration is NATIVE_PENDING. Portable boundary tests, actual common C lifecycle controls, workflow/artifact contracts and source checks are local evidence only. One step and one bounded result artifact added to the existing manual job; old CLB-191/192 checks, permissions, global timeouts and release workflows unchanged. Prior user edits and local backend are preserved; no privileged local test, SSH/stage/Docker/DB/Telegram, publication or dispatch in this implementation turn. Saved migration_completed / resume_permitted=no remain unchanged. Focused review fixes explicit PID1 signal handling and exact native evidence inventory; phase and individual native controls are bounded and validated. One next step: complete the authorized publication/native-verification handoff; actual branch/commit/PR/run identities and result must be recorded there, with no rerun or automatic stage continuation. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO.

- CLB-194 UID-only evidence LOCAL-ONLY candidate (2026-10-08): user accepted numeric UID publication with private protected-account comparison; username, username hash and other secret-derived identities remain prohibited. Bounded authorized origin-main fetch confirmed base `10ff28927cf5e8cf769f4c4fcd59f0538a37a384`, tree `356baf4a91b95d846fb61217a8c256cd657a483f`; isolated branch `codex/clb194-principal-uid-evidence`, worktree `/private/tmp/clb194-principal-uid-evidence`, `PROJECT_IDENTITY_OK`, active foreign instructions 0. Existing CLB-192/primary worktrees and user changes are preserved. [Candidate contract](stage-principal-uid.md) adds a separate main/manual/attempt-1 protected stage diagnostic using existing credentials and transport primitives, exact DEC-038 pin, one bounded connection and canonical UID-only evidence. Success is authenticated SSH-user self-report; independent host binding/startup trust and effective principal rights remain UNKNOWN. CLB-192 merged/native synthetic evidence supersedes its older pre-merge checkpoints below; it does not establish stage trust. Local tests/validators and one focused independent security review are recorded in the handoff. No publication, dispatch, Environment approval, stage SSH, real-secret execution or server mutation is authorized/performed. STAGE_TRUST=UNVERIFIED; TRANSACTION_READINESS=NO. Next step: submit the verified local candidate to ChatGPT for a separate publication decision.

- CLB-192 native-acceptance continuation (2026-10-08): same branch/worktree and base `92138ab91d96be5674ef0256f9aa2e8997f12ad4`; initial commit `a6a0120af534ceb9b1b78ef55ec6af10739135e9`, tree `bc0faddd4faf7c11aa6e9cba66c586c4d93ed98d`, `PROJECT_IDENTITY_OK`, active foreign instructions 0. [Native integration](../../scripts/tests/linux-semantic/isolated-helper/README.md#clb-192-native-acceptance-integration) reuses the existing verified native preparation after the unchanged CLB-191 gate; requires full capture/FIFO/Runtime/planner/result/recheck/cleanup for remove, explicit, different and present-empty, plus security/lifecycle negatives. Strict bounded evidence binds exact commit/run/attempt, runtime/source identities and preceding preparation/CLB-191 results. Ordinary Tests jobs, workflow permissions/concurrency, production sources/pins and stage rights remain unchanged. Local component evidence is not native acceptance; Rosetta maps/syscall limitations remain explicit. Focused independent review PASS after scoped outer timeout cleanup fix; final affected local checks are recorded in the handoff. One additional commit, normal push, Draft PR and one safe exact-ref manual Tests dispatch are user-authorized; final check/review/publication identities belong in the task handoff. Stage capture trust anchor, Docker trust and principal rights remain unestablished; transaction readiness NO. Next step only: return terminal automatic PR CI and manual native Tests evidence to ChatGPT for review; no polling or stage operations.

- CLB-192 local synthetic handoff candidate (2026-10-08): verified remote/base `92138ab91d96be5674ef0256f9aa2e8997f12ad4`, branch `codex/clb-192-trusted-snapshot`, worktree `/Users/maksimmartynov/.codex/worktrees/clb-192-trusted-snapshot/clubs_bot`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. [Local contract and checks](../../scripts/tests/linux-semantic/isolated-helper/README.md#clb-192-trusted-snapshot-handoff--local-candidate). Unchanged real capture on observed ext4/UID1000 fixtures -> owned bounded FIFO -> isolated helper with original Runtime guard and production planner -> nonce-bound local result -> producer recheck/FD close -> confirmed container/volume cleanup. Real two-container component remove/explicit/different/empty passes; component entrypoint explicitly does not establish Runtime acceptance. Full Runtime refuses before reader at initial/maps under Rosetta; native syscall audit remains failed/unverified. Architecture A is local direction only: stage capture bootstrap/runtime identity, Docker trust and principal rights remain separate approval gates; production runtime-before-private-env contract is unchanged. One focused independent review identified supervisor signal cleanup, addressed within this candidate; final disposition/conditional single local commit belongs in the handoff. No push/PR/workflow/stage authority exercised; transaction readiness NO. Next bounded outcome: separately authorized native Linux amd64 verification of exact new handoff bytes, without automatic continuation.

- CLB-191 native-integration continuation (2026-10-08): existing `codex/clb191-isolated-semantic-feasibility` worktree, exact base/main `d1238c722a384c60e5df66c1818786e11565fda0`, `PROJECT_IDENTITY_OK`, active foreign instructions 0. The four local prototype files are preserved byte-for-byte. Test-only integration reuses the existing native preparation reference image, runs full-helper remove/explicit/different and the existing component/context syscall suites, and adds one strict 4096-byte evidence record under the unchanged aggregate cap. Production runtime/security/package contracts and ordinary Tests jobs are unchanged. Local planner/component evidence and known Rosetta maps/strace limitations remain distinct from native acceptance. User explicitly authorizes one reviewed commit, normal push, Draft PR and one safe exact-ref manual Tests dispatch; final identities/checks/review/publication counts belong in the handoff. No stage/private input/host package/deploy authority; transaction readiness NO. Next outcome: review terminal native CI evidence in ChatGPT after the one dispatch; no polling or automatic continuation.

- CLB-189 PR #532 lint-pin continuation (2026-10-06): worktree `codex/clb189-expat-reconciliation` started clean at published commit `3c29aff2d0d41d702ff3f8a3d3f4d46a35fd4f47`; remote main remains `affcba7f0443b5ad5c63f4c3ca7778d73bccd701`. User-reported Lint run `37470012555` failed only `lint-core / Quality gate regression self-check`: the maintenance runner still pinned pre-CLB-189 package-plan runner SHA `269ef70c1e646e74a22cce93eac559021ab628b612d726345a605e59b17bda60`. The current exact runner SHA is `01bd2506e60c68383ac458593023f2d8a87d62f76044ca23fa00770001974e7e`; its mismatch reproduced `ValueError` in `load_primitives()`. Local fix updates that sole dependent source pin and adds a wrong-pin refusal regression. Refresh 21/21, package-plan 52 (one existing locale-archive skip), collector 49 (one Linux-only skip), Expat 9 (one Linux-only skip), affected workflow/capability validators, syntax and diff checks PASS. No wrapper, sudo, transaction or Expat reference change; no new hosted CI result. The single local fix commit identity is in the CLB-189 handoff. No push/PR update/rerun/stage action is authorized by this continuation; external mutations 0, transaction readiness NO. Next boundary: separately authorized normal push of the fix commit to existing Draft PR #532, followed by automatic CI.

- CLB-189 current local checkpoint (2026-10-06): base/remote main `affcba7f0443b5ad5c63f4c3ca7778d73bccd701`, branch `codex/clb189-expat-reconciliation`, isolated worktree `/Users/maksimmartynov/.codex/worktrees/clb189-expat-reconciliation/clubs_bot`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. Authenticated user-supplied refresh run `37459824214` succeeded without package changes; package-plan run `37461219407` closes both OpenSSL availability blockers and identifies only missing `libexpat1=2.6.1-2ubuntu0.5` (installed `.4`, candidate `.6`, resolver 100, no transaction plan). [Current reconciliation evidence and remaining limits](release-rollback.md#clb-189-local-expat-reconciliation-2026-10-06).
- CLB-189 route B updates the exact Expat reference to signed Ubuntu `.6`, preserves package/path/dependency scope and all other 20 requested versions, and reconciles source/fixture/native hash bindings. Zero outside mappings retain UNKNOWN per explicit CLB-171 semantics. Focused checks PASS; one independent reviewer returned PASS with no substantive finding after repeating signatures/index/DEB/ELF verification and Linux regressions. The permitted single local commit is recorded in the task handoff; no publication/stage authority. Prior entries below are historical, not current availability claims. Transaction readiness NO; external mutations 0. Next boundary: publication of the exact reviewed candidate to a Draft PR and hosted CI, only on separate authorization.

- CLB-175 LOCAL maintenance candidate at detached base `ce53c12f798c1a4c5c71d5f4ae5683c292aefca3`, actual cwd `/private/tmp/clb162-clean-worktree.Kta56k/clubs_bot`; initial and continuation `PROJECT_IDENTITY_OK`, bounded remote main exact, active foreign instructions 0. Current worktree intentionally dirty with candidate only; original user worktree untouched. User-supplied CLB-173 [run 37275966569](https://github.com/koteev-m/clubs_bot/actions/runs/37275966569), attempt 1, workflow/validate/collect SUCCESS, authenticated OBSERVED / COLLECTION_COMPLETED, outside_count=0: locale archive disappeared without replacement. This supersedes the older CLB-171 local-only limit below. Stale APT metadata still yields resolver exit 100 for both requested OpenSSL `.16` versions; all 21 targets remain unchanged. CLB-174 found no supported refresh mechanism.
- CLB-175 adds a separate protected stage/main/manual/attempt-1 maintenance workflow: existing non-root principal -> exact pinned SSH -> `sudo -n` -> digest-bound, root-owned no-argument wrapper. Sealed in-memory APT config excludes installed hooks/proxy autodetection/binary overrides; exactly one update, retries/list cleanup disabled, cache/log writes disabled, package/config fingerprints enforced. [Exact candidate and provisioning contract](stage-apt-metadata-refresh.md). Only local/disposable verification; no independent review, publication/merge, host provisioning or live refresh. No sudoers/secrets changes. Transaction readiness NO: source-signature trust, candidate scripts, generated-state/high-impact effects remain separate. CLB-175 commit/push/PR/dispatch/rerun/Environment approval/stage SSH/host APT/package/deploy/service/DB/config/secrets/provisioning actions=0. One next step: independent read-only security review.

- CLB-171 local locale-closure candidate: actual cwd `/private/tmp/clb162-clean-worktree.Kta56k/clubs_bot`, detached exact base/HEAD and bounded remote main `0728fc5939bb221ccb5078613f91e22118459e65`, clean before edits; `PROJECT_IDENTITY_OK`, active foreign instructions 0. CLB-168 published CLB-167 through merged PR #529. CLB-169 [run 37262165408](https://github.com/koteev-m/clubs_bot/actions/runs/37262165408), attempt 1 on this exact main, completed validate/collect/workflow SUCCESS and authenticated `clb132-package-plan-v1 / OBSERVED / COLLECTION_COMPLETED`, evidence present. Its three preceding parser/short-read refusals did not repeat.
- CLB-170 diagnosed stale stage APT lists (23 September, OpenSSL candidate `.15`, installed `.9`, requested `.16`) and an uncontracted generated/shared `/usr/lib/locale/locale-archive` mapping. The user selected strict closure. CLB-171 changes only the package-plan remote command: existing username/non-root checks precede `LC_ALL=C LANG=C exec python3 -I -S -B -c <unchanged bootstrap>`. Local SSH-client `LC_ALL=C` alone did not establish remote Python startup locale. Collector/protocol/target/workflow bytes, all 21 request pairs, both OpenSSL `.16` targets and allowlists are unchanged. Zero outside mappings already fit the existing diagnostic schema; remaining uncontracted mappings are not accepted runtime closure.
- Local verification PASS: four new shell/startup regressions; runner/protocol 52/52 and collector 49/49 on disposable networkless read-only Ubuntu amd64 / Python 3.12.3. Darwin runs 52 runner/protocol tests and 49 collector tests, each with one Linux-only skip. A fixture archive generated solely from already-installed compiled locale data makes the exact-base regression fail in both dash and bash; candidate startup uses builtin `C`, retains isolated/no-site/no-bytecode flags, enables Python UTF-8 mode and does not map that present archive. The unchanged authenticated bootstrap also returns OBSERVED with 42 state keys and resolver exit 0 in the reference environment. Docker Desktop amd64 execution is Rosetta-emulated: `/run/rosetta/rosetta` remains outside the allowlist; this does not prove zero native-stage mappings. See [local contract and limits](release-rollback.md#clb-171-local-strict-locale-bootstrap).
- Candidate is uncommitted; no live stage verification has occurred. Stale APT state, source-signature trust (`UNKNOWN` with three configured key paths), candidate maintainer scripts, guarded/high-impact transitions and exact generated-state reproduction remain unresolved; transaction readiness is NO. CLB-171 commit/push/PR/dispatch/rerun/Environment approvals/stage SSH/package/deploy/service/DB/config/secrets mutations are 0; original dirty worktree is untouched. One next step: independent read-only review of the CLB-171 candidate.

- CLB-167 local candidate (2026-10-02): actual cwd `/private/tmp/clb162-clean-worktree.Kta56k/clubs_bot`, clean detached registered worktree at preflight, exact base/HEAD and bounded remote main `cbd0b23e16ca4d115a99cd24a49209a056e2de3a`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. User reports CLB-164 PR #528 merged. User-supplied CLB-165 [run 37036114119](https://github.com/koteev-m/clubs_bot/actions/runs/37036114119), attempt 1 on this main, validate SUCCESS / collect FAILURE, returned authenticated `UNAVAILABLE / UNSAFE_OR_LARGE_FILE / evidence=null`. This entry supersedes the earlier current local-candidate/pending-collection wording for this channel; historical results below remain immutable.
- CLB-166 proved a repository-level short-read defect: `bounded_file()` treated a nonempty one-byte probe after its first read as overflow. Disposable Ubuntu amd64 maps contained 6888 bytes but first returned 4058; native Linux arm64 reproduced the same cause class below 65536. The offending stage path is NOT established. CLB-167 changes only the shared reader to accumulate bounded chunks until EOF, retain early regular-file/stat-size refusal and no-follow/nonblocking flags, reject total bytes above the unchanged maximum, and check the existing 100-second budget before and after each read. Protocol phase/path attribution, workflow/target bytes, all 21 request pairs, callers and scope remain unchanged. See [local repair contract](release-rollback.md#clb-167-local-bounded-short-read-repair).
- Final local checks PASS: collector 49 tests on Darwin (1 Linux-only skip), 49/49 on disposable Ubuntu amd64; runner/protocol 48/48 on both, no skips. Exact original base fails six new Linux short-read/budget/procfs regressions; candidate passes all 14 bounded-file tests. Candidate memory-only bootstrap returns authenticated `OBSERVED / COLLECTION_COMPLETED` with evidence in the networkless read-only Ubuntu reference (42 state keys, zero resolver actions), NOT stage. Source pins/closure, five changed Python compilations, unchanged-surface audit, scoped package-plan selfcheck registration, workflow YAML/capability validators (28 workflows), affected links and diff checks pass. Full repository selfcheck/JVM are outside this Python-only surface. Candidate is uncommitted; live stage compatibility/success and transaction readiness remain unverified. CLB-167 commit/push/PR/dispatch/rerun/Environment approvals/stage mutations are 0; original dirty worktree is untouched. One next step: independent read-only review of the candidate.

- CLB-163 local candidate (2026-10-02): actual execution cwd `/private/tmp/clb162-clean-worktree.Kta56k/clubs_bot`, registered detached worktree, exact base/HEAD `36a3d1f72c7139c3bb53b760edd88e1b5489b3cd`; `PROJECT_IDENTITY_OK`, active foreign instructions 0. User-supplied CLB-162 [run 36970854873](https://github.com/koteev-m/clubs_bot/actions/runs/36970854873), attempt 1, validate SUCCESS / collect FAILURE, returned `UNAVAILABLE / UNEXPECTED_PACKAGE_RECORD / evidence=null`. It passed the CLB-161 checksum-parser boundary; live installed versions and the offending record remain unobserved. This entry supersedes the earlier local-only parser/publication and pending-collection wording for this channel; historical evidence remains unchanged.
- Repository defect reproduced on original bytes: `package_state()` compared `${binary:Package}` literally with unqualified query names. Actual local Noble amd64 output `libc6:amd64` (Multi-Arch: same) reproduced the exact refusal. The candidate maps only `:amd64` with matching `Architecture=amd64` to an existing requested base key, detects collisions after normalization, and matches native holds without foreign aliasing. Grammar, bounds, source/read/command contract, target bytes and all 21 exact pairs are unchanged. Collector SHA-256 `513632d7d8d90dfa25b5413129f8cdbaf95f5fb6507bd93b252d7a4d0b6bdd90`; dependent protocol/runner pins updated. See [diagnosis and local contract](release-rollback.md#clb-163-local-native-package-identity-repair). Stage attribution to a particular record remains an inference; this is not successful stage evidence or transaction readiness.
- CLB-163 local verification: collector 35/35 and runner/protocol 47/47 suites, including new positive/negative identity controls and authenticated round-trip, pass on Darwin and disposable Ubuntu amd64 / Python 3.12.3 with no skips; original bytes failed the new qualified-name/collision/hold regressions before the fix. Actual local reference `package_state()` returns all 42 fixed query keys, preserving native libc6 state. Workflow YAML/capability checks cover all 28 workflows; source/pin, unchanged-target/request/other-collector-function audit, changed Python compilation, affected links and diff checks pass. Full repository selfcheck, JVM and live stage collection are not run for this narrow parser scope. CLB-163 dispatch/rerun/Environment approvals/stage mutations/commit/push/PR/merge are 0; original dirty worktree remains untouched. One next step: independent read-only review of this local candidate.

- CLB-161 local parser repair (2026-10-02): isolated detached worktree `/private/tmp/clb161-local-candidate`, authoritative base `24f69c02649f99a7290030dec2e5047ce60565c9`, tree `2a170307b50d06a4a108548662e89e87e36f949d`; `PROJECT_IDENTITY_OK`. The primary checkout and its pre-existing changes are preserved. This entry supersedes earlier current-main/candidate-status wording only for this channel.
- Immutable user-supplied CLB-160 [run 36959929757](https://github.com/koteev-m/clubs_bot/actions/runs/36959929757), attempt 1 / collect job `110691191181`: validation success, one stage Environment approval, authenticated `UNAVAILABLE / MALFORMED_INDEX_HASH`, `evidence=null`; reruns 0, package mutations 0, deploy 0. Stage installed versions remain unobserved. No historical evidence is reclassified as successful collection.
- Confirmed local defect: the published bounded checksum-path whitelist rejects valid Ubuntu Noble DEP-11 `@2` paths. Official Release bytes reproduce the refusal; the exact offending stage line was not disclosed, so attribution to this concrete line remains an inference. The candidate adds only `@`, updates dependent collector/protocol pins, and preserves full-section fail-closed validation and all other bounds/relations. Target SHA `9c9ba991a9edcea28ed9b24ee6f3d2f9928a748883cc923fd621bf012fb42e02`, all 21 requested pairs and both OpenSSL `.16` targets are unchanged. See [repair contract](release-rollback.md#clb-161-local-release-path-compatibility-repair).
- Local checks PASS: collector 24/24 and runner/protocol 45/45 (zero skips), including the unchanged package-plan selfcheck block; workflow YAML/capability validators for all 28 workflows, source/pin and unchanged-target/pair audit, changed Python compilation, affected documentation link and `git diff --check`. The new positive test first failed on original bytes in both entry orders, then passed after the whitelist change; existing negative tests are unchanged. Full repository selfcheck, JVM, Docker/native runtime and stage execution were not run for this parser-only scope. Verification and exact diff/identity handoff: `/private/tmp/clb161-review/`. CLB-161 grants no dispatch, approval, stage access, package transaction, deploy or publication; none was performed. One next step: separate read-only review of the local candidate.

- Merged/post-merge checkpoint (2026-10-01): [PR #525](https://github.com/koteev-m/clubs_bot/pull/525) is merged; current main `0c934da1b76ad6916feaf2bb52d88a9b42ca2f27`, tree `ea3ef092bfc9c92bb8c9c83b621ff9d2f41a48e4`. Exact remote main and local Git objects were checked in CLB-157. User-supplied post-merge verification records all 15 automatic push workflows SUCCESS, including [Docker Publish 36852970131](https://github.com/koteev-m/clubs_bot/actions/runs/36852970131) and [Security Scan 36852969959](https://github.com/koteev-m/clubs_bot/actions/runs/36852969959). Docker Publish passed build/push, keyless signing, CycloneDX SBOM, image Trivy HIGH/CRITICAL gate, signature verification and OCI/SLSA provenance. Published multi-arch image: `ghcr.io/koteev-m/clubs_bot/app-bot@sha256:d69bf0f6dcb189400a602b472bccf005acee126b9110e3b5f4fbad464d98b8a1`. The OpenSSL `.16`, Axios `1.20.0` and Jackson `2.21.7` container chain is complete; the earlier CLB-152 pre-publication/review blockers are historical.
- CLB-157 exact verification candidate: commit `629c981fa398f85f969dd5e00ebaaf0f5163a4b8` on `codex/clb157-stage-openssl-native-verify`, parent/main `0c934da1b76ad6916feaf2bb52d88a9b42ca2f27`. GitHub-hosted native Linux `x86_64` (`RUNNER_ARCH=X64`) Tests run [36866285536](https://github.com/koteev-m/clubs_bot/actions/runs/36866285536), `workflow_dispatch`, attempt 1, executed this exact SHA and completed SUCCESS. Jobs `unit-tests` 110382493709, `integration-tests` 110382493417, and `amd64-runtime-prototype` 110382493826 all succeeded. The bounded native evidence is artifact 11164376819, `clb91-native-adapter-36866285536-1`, digest `sha256:0ba9940a13bbe599920b7f432a122569e14a34ab00cb1b3ed4c325b2c4a7acd9` (five allowlisted JSON files). The 21-pair candidate retains the default frozen Ubuntu snapshot `20260921T200000Z` and supplemental `20260930T120000Z` for the explicit `libssl3t64` and `openssl` `.16` targets. Independent technical security/supply-chain review: PASS, zero technical findings. CLB-158 corrects and closes only the review's P3 documentation-freshness finding.
- The successful candidate does not remediate stage: live installed package versions remain unobserved, and the live 21-pair Stage Package Plan collection has not run. The verification branch is not merged; ordinary PR/publication requires a separate authorization. No Environment approval, SSH, package transaction, post-transaction validation or deployment has occurred or is authorized by CLB-158. Historical ARM fixtures, source ancestry and old run `36688999303` remain historical; no old package-plan evidence authorizes the new request.

### Historical operational checkpoints

- CLB-150 local candidate (2026-09-30): fresh verified remote/base `ad60de27034ba2967d90a7145cb0b74f318e185c`, tree `a9d2acd97325a15b81ea1b0f1b37e6e11b1a2ad8`; detached isolated worktree `/private/tmp/clb150-safe-index-refs`, `PROJECT_IDENTITY_OK`. The original checkout's dirty instructions/checkpoint remain untouched. This checkpoint supersedes the CLB-132 unpublished/unexecuted statements below only for the package-plan channel.
- User-supplied CLB-149 run `36688999303`, attempt 1: validate SUCCESS, collect FAILURE, authenticated `UNAVAILABLE / INDEX_REFS_LIMIT / evidence=null`. Original collector SHA-256 `ff9a26e48f7a0773431ad99a1a7a96413f3c1352c5f81d2b785ea8bb242cc09c`. The live count/Release remain unknown; no stage reads or new Actions operations were performed.
- CLB-150 validates the full byte-bounded SHA256 section and retains only local relation inputs under the existing 32-ref evidence cap; no 256-line truncation. Ambiguity, configured-key signature semantics, request/target, read/output/time bounds and no-mutation contract are preserved. Runner/protocol edits synchronize source hashes only. [Design and remaining bounds](release-rollback.md#clb-150-local-candidate-bounded-release-references).
- Local collector/runner/protocol tests, affected workflow/capability/selfcheck checks and independent exact-diff review are recorded with final file identities in the CLB-150 handoff. Local evidence does not establish stage success. No commit/push/PR/merge/dispatch/SSH, package operation or protected configuration mutation is authorized or performed. `PACKAGE_PLAN_UNRESOLVED` remains. Next boundary: separate authorization for publication of the reviewed exact candidate; later collection requires separate exact-run authorization.

- CLB-132 local candidate (2026-09-29): `PROJECT_ID=clubs_bot`, `PROJECT_IDENTITY_OK`, fresh remote/base `e86aa6420d4576ea7e77f47aa22f902aaa6ff25f`; branch `codex/clb132-stage-package-plan-channel`, isolated worktree `/Users/maksimmartynov/.codex/worktrees/clb132-stage-package-plan-channel/clubs_bot`. The fixed `Stage Package Plan (read-only)` workflow, runner, authenticated protocol, exact CLB-131 collector/request, tests and narrow capability/selfcheck registration are local only. No product acceptance changes.
- CLB-131 inputs remain byte-identical: collector SHA-256 `ff9a26e48f7a0773431ad99a1a7a96413f3c1352c5f81d2b785ea8bb242cc09c`; target SHA-256 `29e3592504e33066f2f2a9a208f4f038f052ca33067b8cd6322e46639bd16a14`, 20 direct exact requests. Ruby dependencies remain separately observed; Docker/standalone Compose and historical systemd/udev expansion are not added to that request (`libudev1` was already a direct CLB-131 target).
- Local checks and independent-review evidence for the final file bytes belong to the CLB-132 handoff. The channel retains fixed Git-object closure, protected stage deployment principal, DEC-038 endpoint/fingerprint, one bounded SSH call, no retry and authenticated evidence. A fixed child-ownership adapter closes cancellation/reaping gaps around the unchanged collector subprocess calls; command argv, read set, package request and evidence semantics remain unchanged. See [operator contract](release-rollback.md#clb-132-fixed-package-plan-channel-local-candidate).
- Current truth: current main still has no published package-plan channel; no stage package evidence was collected. `PACKAGE_PLAN_UNRESOLVED` remains; no transaction decision, runtime readiness or smoke readiness follows from this candidate. Primary/main, quarantine and all existing workflows remain unchanged. GitHub writes, dispatch, SSH/stage, package changes and protected configuration changes: 0. No commit or publication is authorized. Next boundary: exact publication authorization only after a passing independent local review; any later dispatch and Environment approval require separate authorization.

- CLB-126 local checkpoint (2026-09-28): `PROJECT_IDENTITY_OK`, base/fresh remote main `376969bbda6307b16caa464195996efa0dea4b4c`, branch `codex/clb126-support-auth-transport`, isolated worktree `/Users/maksimmartynov/.codex/worktrees/clb126-support-auth-transport/clubs_bot`. The guest/staff `/api/support` SEC-002 query-transport gap is addressed in the local unpublished diff: existing prod-like detection enables a pre-routing guard; forbidden query presence returns bounded 401 and finishes the pipeline before validation. Both headers and non-prod compatibility remain intact; unrelated routes retain their policy.
- CLB-126 validation: focused auth/profile/guest/staff/error/logging suites 138/138 PASS; full `./gradlew test` 1,173 passed, zero failures/errors, one existing disabled `GuestFlowStartTest` (app-bot 880/880 PASS); `./gradlew detekt ktlintCheck`, diff and affected-link/canonical-acceptance/source-preservation checks PASS. PostgreSQL IT was not required or run: no DB/transaction change. Independent security review: `APPROVED_SEC002_SUPPORT_TRANSPORT_FIX`; no actionable findings.
- CLB-126 boundary: accepted staging smoke remains `NOT_RUN`; global SEC-002 remains `PARTIAL` for non-support query fallback. No commit/push/PR/dispatch, stage/SSH/deploy, secrets/settings/quarantine or Google journal mutation. Primary checkout and main are preserved. Next step after the reviewed handoff is a separate publication decision; exact-lineage operational release gates, trusted incident/runtime/migration reconciliation and healthy candidate setup must precede separately authorized accepted staging smoke. Phase 2 is not started.

- CLB-122 checkpoint (2026-09-28): project identity guard is published on `main`. CLB-91 C-atomic publication [PR #517](https://github.com/koteev-m/clubs_bot/pull/517) is merged/closed: publication HEAD `ac8792cbc40360bf6dca476e4dbe7d657f7bddc4`, 55 paths, merge/current remote `main` `94e9783a7412faf443e5b657420014acc390fc9d` (parents `b72f54375e366d099312286a5b2d7ee8754da6d6` and `ac8792cbc40360bf6dca476e4dbe7d657f7bddc4`). No CLB-91 publication blocker remains; this is not a stage runtime or deployment approval.
- Fresh exact-publication-HEAD native Linux x64 verification: Tests [#1535](https://github.com/koteev-m/clubs_bot/actions/runs/36402541322), `workflow_dispatch`, attempt 1, HEAD `ac8792cbc40360bf6dca476e4dbe7d657f7bddc4`, SUCCESS; `amd64-runtime-prototype` job `108863560142` SUCCESS. Pinned runtime tar: 59,392,000 bytes, SHA-256 `f78a1d704c746a17ee5c848ab0667ca64859bf48bc94fdc45eb46b40791b3f22`. Native adapter PASS, resource envelope `1024 → 1098 → 1024`, negative controls PASS; artifact `clb91-native-adapter-36402541322-1` (ID `10961106927`, digest `sha256:42fd902fe47c29f122ac48d6742a136c7cef9233c85baa41c5b358288cb0de23`). Historical RUN B [#1530](https://github.com/koteev-m/clubs_bot/actions/runs/36167023720) is prior original-native evidence; worker `1024/1024` is the separate historical RUN A [#1529](https://github.com/koteev-m/clubs_bot/actions/runs/36154091275) measurement plus reviewed source equivalence, not a direct RUN B or #1535 measurement.
- Post-merge CI on exact `main` `94e9783a7412faf443e5b657420014acc390fc9d`: all 15 observed automatic push workflows completed successfully, including [Lint](https://github.com/koteev-m/clubs_bot/actions/runs/36404187415) (`lint-core`, `release-state`, aggregate `lint` SUCCESS), Secret Scan, Tests, security, coverage, build, smoke, SCA and CI Guard. The accidental home `.git` remains intentionally quarantined at `/Users/maksimmartynov/.git.quarantine-clb117-20260928`; this reversible local environment state is not repository or product state. CLB-122 next step is a separately authorized small docs-only publication PR for this checkpoint.

- PR #515 / Lint #618 (`35742420609`, job `106795287027`) executed `b54ace2f61cb5d2c9611ae7a08f3c6663a3ed81b`, parents main `a436f74632acb2af2df88aeb06fc6cdb6df4802b` and candidate `52f12f220ab8d6e517048b31dc79100f279381e8`, tree `5cde0ce2d68b84e2d4accba445cf0429c36797b2`. The new failure is two authenticated `unavailable/io` results (exit 1, stdout 167 bytes, stderr 0), not the earlier bounds or EOF defects. The unchanged positive audit rejects the surrogate's physical root/maps when its fixture parent is under `/home/runner/...`. The actual job does not log the selected temporary directory; the same two failures were reproduced from unmodified HEAD using a synthetic `/home/runner/work/_temp` mount. New environment-selection regression also fails against the old audit for both RUNNER_TEMP and TMPDIR selection.
- Local follow-up confines absolute audit reads to exactly the preidentified synthetic root and maps file, requiring no-follow, unchanged device/inode/mode and canonical physical path. Neighbor/prefix/byte paths, symlink/regular-file substitution and forbidden effects remain refused. No blanket `/home` or fixture-subtree exemption, and no production/runtime/lifecycle changes. Real native Linux aarch64 / Python 3.12.3 checks under synthetic `/home/runner/work/_temp`: the actual selfcheck block passed source/protocol 9/9, inventory 16/16 and feasibility 30/30, no skips. A/B control: the old positive test passes under `/work/runner-temp`; the new selection/privacy tests pass with TMPDIR=/tmp. Darwin Python 3.13.2 runs 30 tests with six Linux-only skips. Independent review is recorded in the handoff; full hosted x64/selfcheck parity remains unconfirmed (existing local image lacks Docker CLI/Java). No publication or stage action is authorized by this local correction.


- PR #515 feasibility package is published at `1c6812614d666e68932c35ee4b50e9eed0fab1ea`, tree `9ed3b0286cf6d75c5c177a5d3a9ae68c75d19d0b`. Exact Lint `35695122661`, attempt 1 / job `106640199984`, checked out synthetic merge `29ed527558d3e4b801dafdb2dca3433d6e89acc1` (parents `a436f74632acb2af2df88aeb06fc6cdb6df4802b`, `1c6812614d666e68932c35ee4b50e9eed0fab1ea`). The actual log is an authenticated refusal followed by the test's `1 != 0` assertion, not an HMAC mismatch; the alternative checkout/traceback supplied initially was not corroborated.
- Local CI-fixture correction: the positive feasibility bootstrap test previously collected the arbitrary hosted filesystem and required success. Exact runner-image metadata specifies Compose 2.38.2 at the allowed plugin path; its official x86_64 asset is 75108694 bytes, exceeding the unchanged 67108864-byte artifact limit. A sparse synthetic file of that size reproduces the original assertion with child exit 1, stdout 171 bytes, stderr 0 and authenticated `unavailable/bounds`. The hosted log did not preserve the refusal reason itself; exact host bytes were not newly probed. The regression fails against the old positive method and uses a finite synthetic filesystem for the corrected positive proof. Separate exact-limit/adjacent/hosted-size tests preserve refusal before oversized content reads. Test-only subprocess diagnostics bound both pipes, classify spawn/timeout/exit/framing/authentication/schema/collector failures and omit raw output/canaries. Production sources/pins, workflow inventory 27 and existing authority remain unchanged. Final local checks: Linux aarch64 / CPython 3.12.3 on the existing native Docker fixture, corrected isolated test and new regression 2/2 PASS; actual unchanged selfcheck block runs semantic source/profile/protocol 9/9, inventory 16/16, feasibility 25/25, all without skips. Darwin / Python 3.13.2 feasibility 25 tests PASS with four Linux-only skips. The requested full Linux delegated selfcheck exits 1 in Gitleaks tests because Docker CLI is absent (19 tests/34 failure subcases); Java is absent too. No tools were installed and no gate was skipped to continue it. This is partial selfcheck evidence, not full hosted x64 parity. Independent final verdict belongs in the handoff; this correction has no publication, rerun or stage authorization.

- Follow-up P2 in the new test helper is distinct from the hosted Compose-bound refusal: pipe EOF did not prove child exit, and immediate group cleanup replaced delayed exit 0/1 or SIGTERM with SIGKILL. `run_synthetic` now observes termination with `waitid(WNOWAIT)` under the existing deadline, then kills the still-owned group before reaping its leader. Signal-synchronized regressions fail against the previous helper; they cover delayed exits/signals, timeout after EOF, retained PID/PGID identity and descendant death proved by a separate pipe EOF. Existing bounds/authentication/redaction controls remain enabled. Local follow-up checks: native Linux aarch64 / CPython 3.12.3 subprocess controls 6/6; the actual selfcheck block runs semantic source/protocol 9/9, inventory 16/16 and feasibility 28/28 without skips. Darwin / CPython 3.13.2 feasibility runs 28 tests with four Linux-only skips. The same environment remains unsuitable for the full delegated selfcheck (no Docker CLI/Java); it was not rerun just to repeat that blocker. Independent final review belongs in the handoff; full hosted x64 parity remains unconfirmed.

- CLB-91 closure-feasibility local preparation starts on `codex/clb91-amd64-production-runtime`, HEAD `63ad587bd694a5e79ccd5efe4dcf99c3aa1dfaa9`, clean tree `cb80285b4d71a386ab73338ee82334fc4d0145a2`, equal to merged PR #514 main `a436f74632acb2af2df88aeb06fc6cdb6df4802b`. User reports manual Tests `35686542517` (attempt 1, exact feature SHA): runtime 1/1, planner 33/33, context 34/34, semantic 19/19 PASS, no skips; PR CI and 15 post-merge workflows success. No repeat hosted reads/runs are needed to implement this separate collector.
- New bounded [closure-feasibility contract](release-rollback.md#clb-91-bounded-runtime-closure-feasibility-local-preparation) is prepared locally: fixed 191-file/four-alias reference, six Docker slots, 37 selected package records, own bootstrap maps/modules and metadata-only private root. Separate main/attempt-1 workflow and confirmation, exact captured sources, one pinned transport, HMAC/schema/bounds/cleanup. Old inventory, production runtime manifest, semantic/recovery authority and SSH trust remain unchanged. Inventory count is 27 with exact validator/topology expectations. Observed bytes are never approved pins; package provenance/transaction and stage applicability remain unresolved.
- Permissions for this task are local implementation/tests/review only. No commit/push/PR/dispatch, server collection/installation, writer, semantic or recovery action. Old inventory permission is spent. Next boundary is final local evidence/review, then a separate publication decision; collection requires exact merged-source preflight and its own human authorization/Environment approval.

- Local checks for the new package: real isolated Linux ARM64 feasibility suite 20/20 PASS, no skips; Darwin 20 tests with 3 explicit Linux-only skips; existing inventory 16 tests with 3 Linux-only skips, diagnostic/topology 67/67, SSH-pin 4/4, lint-sharding 17/17 PASS. Exact YAML/capability validators see 27 workflows; corrected-stage/lint validators and syntax/diff checks PASS. Real pinned Gitleaks 19/19 includes the full visible candidate directory/history/shallow-merge scans. No new scanner exception or production pin changed. The full delegated/JVM/native-semantic corpus is not repeated: new registration, source/transport behavior and exact affected composition are tested directly; unchanged prior native evidence remains separate. Independent review identified and corrected one P2: malformed package-record identities must be unknown, never missing. Dedicated regressions also enforce the stanza bound in UTF-8 bytes. Final independent verdict/freeze identity belongs to the local handoff. No local result approves stage runtime or a server transaction.

### Historical PR #514 production integration preparation

- CLB-91 local production-profile integration starts at `67cabe65843fe803f53213aac4d3d5c3fdd73b58` (tree `54c8c8eb83b894d0bdd5b217c446d0fc62a38a5c`) on `codex/clb91-amd64-native-prototype`, with clean index/worktree and no active Git operations. This task permits local changes/checks/review only: no commit, publication, server access or dispatch.
- Native Tests [run 35679432271](https://github.com/koteev-m/clubs_bot/actions/runs/35679432271), attempt 1 / workflow_dispatch / that exact SHA, succeeded in all three jobs. Its fixed Linux x86_64 closure passed runtime gate, planner 33/33, context/syscall 34/34 and semantic 15/15, zero skips. It proves synthetic native model/projection/reuse and decoded post-capture read auditing; it does not approve installed stage bytes.
- The local production candidate now targets only Linux x86_64: one architecture predicate, one Ruby load directory and the exact 191-file/four-alias amd64 manifest (`93a9d29cba93770fab9cc6605709a3b159cfb7ce2c627677ff77bd9cacd62008`). Source/runtime/path/integrity/closure/privacy guards and root-installed contract remain strict. The inventory consumer's reference-manifest pin follows these exact bytes; collector/read scope is unchanged. The old ARM manifest is archived with historical harness/evidence, not accepted as a fallback.
- Historical inventory [run 35646675380](https://github.com/koteev-m/clubs_bot/actions/runs/35646675380) observed partial Ubuntu 24.04/x86_64/CPython 3.12.3; Ruby/Psych and required standalone Compose were absent from the checked slots, while the existing plugin's version/provenance was unknown. `observed_not_approved` is not trusted closure. That one-shot permission is spent. Root-installed Python/cache/extensions/libraries/loader cache, aliases, Ruby/Psych and Compose still require a separate installation/trust decision and subsequent explicit execution authorization.
- The canonical `webfactory/ssh-agent` pin is locally updated from v0.9.0 `dc588b651fe13675774614f8e6a936a468676387` to upstream v0.10.0 `e83874834305fe9a4a2997156cb26c5de65a8555` (Node 24, includes v0.9.1 custom-command cleanup fix). Eight active workflows, both canonical validators and the credential-order negative fixture agree. Offline source/dist post-cleanup regression uses synthetic command stubs, no keys/agent. No credentialed workflow has been rerun; permissions, host trust and transport are unchanged.
- Local checks: Linux amd64 under Rosetta planner 33/33, protocol/source/profile 9/9 and two new authenticated architecture/cache/library refusal tests PASS, zero skips; these are not native positive runtime/syscall proof. Native ARM Linux inventory 16/16 PASS with the new reference pin. Darwin delegated selfcheck PASS (release-status 80, diagnostic 67, mode-repair 29, semantic portable 9, inventory 16 with 3 Linux skips, sharding 17; OCI verifier 45 with 1 skip). Gitleaks 19/19, harness 10/10, offline SSH cleanup/pin tests 4/4 and exact YAML/capability validators (26 workflows) PASS. The gate exposed and corrected the prototype's stale two-job Tests expectation: exact three jobs plus negative job/runner/trigger controls now pass, preserving existing unit/integration guards. Full Linux delegated selfcheck is still unavailable in the existing harness without Docker CLI/Java; native positive runtime/context/full semantic evidence remains the immutable run above. Independent final-diff review is recorded in the handoff. Existing native evidence is reused only for the exact three runtime adaptations; new wiring, pins and regressions need their own local checks. No server installation, semantic dispatch or readiness claim. Next step is review of this local candidate and the separately required trusted server-closure decision.

### Historical PR #513 inventory preparation

- CLB-91 bounded runtime inventory starts on `codex/clb91-stage-runtime-inventory` at reviewed `a293b2087a716cbcf6447ba2089e1cb2b659ec9a`, tree `f32d196523f8e1bd4ab0dad8bc07763b6c33f9e1`, equivalent to merged `cd3c513719fe9e84b84e3edb5a4aa7cfb1437bbc`. Other worktrees/history are preserved.
- User-provided semantic run `35604124263`, number 2 / attempt 1, returned authenticated `reason=runtime phase=initial guard=platform private_capture=not_started`; platform/availability/path_safety/integrity/modules/aliases/maps failed, manifest/interpreter/descriptors/private_root passed, Ruby was not evaluated. This particular run did not begin private capture or normalization. These aggregate fields do **not** identify stage architecture, distro, missing Ruby, damaged files or unsafe permissions. Stage profile and environment equivalence remain unknown.
- The existing semantic entry point cannot execute an arbitrary inventory or bypass its runtime gate. A separate main-only [inventory workflow](../../.github/workflows/stage-runtime-inventory.yml) and fixed authorization are prepared. Its collector uses only accepted bootstrap memory and a finite no-follow system metadata/artifact allowlist; no target config/environment, home, credentials, investigated tools or semantic continuation. Observations/digests/package versions are not approved pins or executable attestation. [Contract, bounds and manual boundaries](release-rollback.md#clb-91-bounded-non-secret-runtime-inventory).
- This local preparation does not spend the separately authorized single collection. Publication is conditional on final checks and independent focused PASS; manual CI review/merge is the next external boundary. After exact merged-source preflight, the same unchanged inventory may receive one initial dispatch; manual stage approval and terminal evidence belong to the user. No automatic semantic run follows. Current workflow inventory is 26; historical counts below describe their original revisions.
- Verification: dedicated inventory suite 16/16 PASS on real isolated Linux arm64/Python 3.12.3; native Darwin 13 portable tests PASS, three Linux selectors explicitly skipped. Synthetic root/ownership and I/O/drift/cancellation fixtures are fault injection; the real Linux profile/audit/bootstrap test uses actual root-owned system artifacts. YAML/capability validators, exact tracked-plus-untracked alias inventory (26), four negative capability fixtures, lint delegation/status-channel validators, Python/Bash/Ruby syntax, affected relative links and diff checks PASS. Full delegated selfcheck, old semantic normalization suites and JVM are not repeated: their production bytes are unchanged; the changed registration and capability/alias composition were exercised directly. Frozen identity and independent verdict are recorded in the handoff. No stage collection, private read, runtime/pin/protected-config change or lifecycle action occurred during preparation. Reference Linux observations are test evidence only; no live compatibility or readiness is claimed.

- Independent review of first freeze `67124350f721426e7a9d2d6757a1b9025c9fee0e` found P2 in test integration: Linux bootstrap fixtures required GitHub `RUNNER_TEMP` even when the local selfcheck provided a valid safe `TMPDIR`. The test-only correction uses the existing fallback, rejects checkout-local fixtures before creation, retains noexec/safe-root guards and permanently exercises actual bootstrap/consumer with `RUNNER_TEMP` absent. The regression explicitly retains the selected safe root before removing RUNNER_TEMP and resets the tempfile cache; it does not discard the sole safe hint in a RUNNER_TEMP-only environment. Linux 16/16 PASS with each single-hint configuration (TMPDIR-only and RUNNER_TEMP-only); final follow-up bytes require the reviewer's final verdict. Production collector/consumer bytes are unchanged by this correction.

### Historical PR #512 runtime-applicability preparation

- CLB-91 runtime-applicability correction starts at reviewed feature `c43a93af3176b3004a742b41496a632ee0cbc6e6`, whose tree `28225c2a04de7e71eaa0e0daca141f17d1817654` equals merged `edfa135255f06a3f42073af02ea74aa68ba59c8b`. No history rewrite or other-worktree modification.
- User-provided semantic run `35558150872`, number 1 / attempt 1, diagnose job `106205742163`, returned authenticated `compose-env-semantic:v=1 result=unavailable reason=runtime`. Validation/checkout/revalidation/SSH-agent passed. The old result does not distinguish initial runtime incompatibility from later recheck failure, so **private reads=0 is not established**, nor equivalence. No repeat GitHub log read or new stage probe was needed.
- The correction adds fixed phase/first-guard attribution and an aggregate prerequisite map to the same authenticated semantic channel. It separates initial, pre-capture, post-open and post-prepare runtime gates; marks capture attempted before copying private interpolation inputs or `open()` can read binding; and refuses target acquisition on initial failure. Independently safe mismatches accumulate; Ruby/Psych is not executed until its installation dependencies pass. Interrupted/failed cleanup cannot publish equivalent or a false zero-read claim. Exact runtime pins/acceptance, source closure, old helper/authority, planner/comparator/projection, target allowlist and workflow permissions are unchanged; inventory remains 25.
- Actual stage OS/architecture/runtime closure and safe-root/Ruby applicability remain UNKNOWN in available local evidence. Reference Linux support is not stage compatibility; historical structural run `35371386455` still proves only the bounded app dotenv shape/static checks. No live configuration has been repaired. The runbook defines the remaining prerequisite evidence; server tool installation or trust changes are a separate decision.
- Independent review of first freeze `91133ce053699742503caff2adbf56d49c02bbfe` found one P2: missing/open/fstat failure could leave aggregate `path_safety=pass` without final-file metadata. The focused correction records `not_evaluated` in both skipped-metadata branches and adds missing/open/fstat regression coverage. No runtime guard or pin is weakened; the corrected frozen SHA requires its own final review verdict.
- Scoped verification: real networkless reference Linux planner 33/33, context/projection/kernel-read-audit 34/34, semantic execution 15/15 PASS; Darwin portable protocol/source 7/7 PASS. New mismatch/late-drift/I/O/cancellation cases are explicit fault injection through actual bootstrap/HMAC/consumer. Exact workflow YAML/capability validators and the existing tracked-plus-untracked alias fixture PASS with 25 workflows. Python/shell syntax, affected local links and diff checks PASS. Full delegated selfcheck/JVM were not rerun: shared wiring and their implementation bytes are unchanged. These local results do not verify hosted CI or actual stage applicability. Final independent candidate identity is recorded in the handoff. This task permits local synthetic tests and conditional Draft PR publication only. The prior one-shot authorization is spent: a new semantic invocation requires separate explicit authorization after review/merge. No new private stage reads, SSH, protected-config changes, dispatch or lifecycle action occurs here.

### Historical preparation and PR #511 checks

- CLB-91 PR #511 follow-up: hosted Lint run `35461846330` on `16b29f016adf5e092356ef23fe10e46c35897f0f` failed inside the new Gitleaks regression suite because its Docker scanner produced no report; separate Secret Scan run `35461846248` succeeded. A disposable Linux-volume reproduction with the exact pinned scanner showed the first failure: its default root UID with `--cap-drop=ALL` cannot create a report in a nonroot-owned `0700` output directory (`permission denied`). Running the same scanner as that directory's numeric owner produces the report. The test harness now selects the fixture owner's UID/GID and keeps missing/invalid reports fail-closed; Linux nonroot regression suite 6/6 PASS, including an unwritable-output negative control. This is local evidence, not a hosted recheck or stage result. Scanner exceptions, runtime pins and semantic execution bytes are unchanged.
- CLB-91 Draft PR #511 Secret Scan on published `8881032d230e667af587e31cede53d27db5af8f8` reported two `generic-api-key` findings in the pinned Linux runtime manifest. Offline SHA-256 checks of the existing reference image identified both as the exact hashes of Python 3.12 `secrets.py` and its bytecode cache, not credentials. The local correction is a rule-scoped, exact-line Gitleaks exception that retains default rules; real pinned-scanner regressions cover the original findings, exact exceptions, alternate digests, extra same-line tokens, other files and synthetic credential canaries, including a shallow synthetic PR merge. Runtime pins and semantic execution bytes are unchanged. This local work is not a stage result; the final commit/review/publication identity belongs in the task handoff.
- CLB-91 Linux semantic preparation starts at exact `afd6a01320a9e2c94bc46f88f0f8ea5777a4a558`, parent `060afc422aba9762d70a967b7b9d0d079bb9fa55`, tree `6ffa5cbf5bbc2db453461287f6506d68fbff8ead`, with clean tracked/index/untracked state. Prior unpublished planner/comparator commits are retained; no history rewrite or other-worktree repair.
- User-supplied live evidence is still run `35371386455`, v2 complete / `key_env_file`, one `service/app/sequence/canonical_dotenv`, all ten static fields pass. No live dotenv contents, runtime identity, redundancy, equivalence or readiness is established.
- The Linux capture-only adapter preserves canonical project/name and redirects only proven app dotenv reference tokens to sealed memfd. Candidate bytes come from original base. Real Compose tests cover original/projection full-model equality, replacement/deletion immunity, kernel file-read audit, BEFORE/AFTER and both normalized reuses, plus the unchanged strict typed comparator regressions.
- A separate future private semantic workflow/consumer/operation uses exact source-before-execution capture, fixed root-installed Linux runtime pins before private reads, existing shared locks/trust predicates, a separate explicit confirmation, one pinned SSH transport and whole-body HMAC. No writer, install, lifecycle, root binding or extension of old structural authority. Workflow inventory/selfcheck expectation is 25. Contract and bounds: [runbook](release-rollback.md#clb-91-local-private-snapshot-env-file-proposal-no-live-writer).
- Local test environment: official Ubuntu digest, Compose 5.1.1 Linux arm64 checksum, Python 3.12.3, Ruby 3.2.3 / bundled Psych 5.0.1; [reproduction](../../scripts/tests/linux-semantic/README.md). Tests have no network/socket/credentials, immutable container root and RAM-only fixtures. Overlay backing fingerprint is explicitly injected in capture integration; real FD/flock/normalization/HMAC execute. Stage closure is unknown and another build/architecture refuses before private target capture.
- Final test counts, exact candidate and independent focused review are in the handoff. Publication is conditional on completed checks and independent PASS; publication never authorizes private stage reads. No stage/protected-config/secret access, dispatch, target mutation or lifecycle occurred. Next step after any authorized Draft PR publication is manual user CI observation; live semantic execution needs separate explicit authorization.

## Historical CLB-91 snapshot: typed-comparator correction

- CLB-91 typed-comparator correction starts from exact local `060afc422aba9762d70a967b7b9d0d079bb9fa55`, tree `458b6ed9346829eb378d6e3ca0c7b818211d0124`, on `codex/clb91-compose-subset-diagnostic`; initial tracked/index/untracked state was clean. Its parent remains byte-equivalent to merged `45637cae26f1e5d27c21e826e4c74d74857698a7`. No rebase or other-worktree repair occurs.
- User-supplied live evidence remains run `35371386455`, v2 complete with one `service/app/sequence/canonical_dotenv`, `key_env_file`, and ten static passes. There is still no live environment-equivalence, redundancy or readiness evidence; no fresh stage/GitHub read was performed.
- The concrete comparator counterexample is reproduced with substituted normalizer output: `db.init: true → 1` was accepted at removal, explicit proposal and both normalized-reuse decisions. It is a comparator-contract test, not a real-Compose type conversion. One strict comparator now separates JSON kinds, integer/float and signed zero, preserves presence/array order, ignores object-key order, and refuses nonfinite/non-JSON values. Independent assertions use separately validated canonical serialization, not Python model equality.
- Final behavioral checks: semantic suite 33/33 PASS (12.259 s) on native Darwin, actual offline Compose 5.1.1, Python 3.13.2, Ruby 2.6.10/Psych 3.1.0. New tests include typed equality, all four prepare decisions, nonfinite responses, complete shared synthetic context and real context/path-resolution counterexamples. Existing privacy/cancellation/cleanup scenarios remain in that suite; negative normalizer controls are explicitly fault injection. Validators and workflow inventory remain 24; unchanged shared gates are not weakened.
- Runtime-adaptation is BLOCKED, not implemented or published as a partial channel. Real synthetic Compose probes show that temporary project directories change bind sources, while restoring canonical context with `--env-file captured.env` still lets service `env_file` read canonical `.env`. The [runbook](release-rollback.md#clb-91-local-private-snapshot-env-file-proposal-no-live-writer) records the required capture-only canonical-context adapter, whole-source bootstrap and separate semantic authorization. Current `runpy` loading and temporary project context cannot be carried into credentials.
- Measured local executable hashes are recorded, but they identify Darwin builds, not a tested Linux toolchain/runtime-library closure. Version text alone is insufficient. Stage toolchain is unknown and was not probed; no server, toolchain or dependency was installed. A ready semantic consumer/bootstrap/capture path and its Linux end-to-end proof remain unavailable. Per the task's fallback, no placeholder workflow, source pin, broader read allowlist or Draft PR is emitted.
- Independent focused review and the final correction commit identity are in the handoff. Local comparator completion is not runtime-package PASS. Repository effects are limited to planner/tests/affected ops docs and one local freeze; publication, secret/protected access, dispatch and stage/lifecycle actions remain zero. Next step: return the concrete blocker and local correction to ChatGPT for the trusted Linux toolchain/context-adapter decision, before any private semantic dry-run authorization.

## Historical CLB-91 snapshot: initial local semantic planner

- CLB-91 semantic preparation: confirmed merged base `45637cae26f1e5d27c21e826e4c74d74857698a7`, tree `8ce7f0b38780c271c291601bf2808295cbf9d018`. Clean local `codex/clb91-compose-subset-diagnostic` / `f261d62945aabb2dc337c76fe9413c588ec94e56` has that exact tree; the merge object is not local. No fetch/rebase/history rewrite or other-worktree repair is needed. New local candidate identity and independent focused review are in the handoff.
- User-provided [run 35371386455](https://github.com/koteev-m/clubs_bot/actions/runs/35371386455), number 2 / attempt 1, completed both jobs on that merged base: v2 `complete subset=invalid violations=key_env_file env_file_occurrences=one env_file_shapes=service/app/sequence/canonical_dotenv`; both detail fields `none`, all ten static fields `pass`. This proves the bounded app/canonical-dotenv sequence shape, not dotenv contents, effective environment, redundancy or readiness. Historical origin investigation is not repeated.
- The [local private-snapshot planner contract](release-rollback.md#clb-91-local-private-snapshot-env-file-proposal-no-live-writer) first tries exact property removal, then only if necessary explicit `${NAME?CLB91 required contribution}` entries for missing app-environment names. It returns private candidate bytes only after actual Compose full-model equality AND normalized-model reuse equality; absent/null/empty/value differences and other-service changes cannot pass. No dotenv values are baked into generated references or public evidence.
- Existing offline Compose 5.1.1 is used on synthetic private fixtures. Live Compose version/build remains unknown; unsupported version/input/context refuses. New names, missing names, ambient-priority changes and future dotenv edits require a fresh proof; no unconditional future-equivalence or integrated deployment recheck is claimed. Stage application remains blocked on separately authorized private capture/normalization and a separately reviewed writer/future gate.
- No diagnostic v3, workflow, remote reader/writer, protected configuration or helper/authority change is added. Existing workflow inventory remains 24. This task performs local implementation/tests/docs/review only; external writes=0 and stage actions=0. Next step is ChatGPT's decision on the documented minimum private semantic evidence authorization, not an automatic execution.
- Native Darwin/Python 3.13.2, existing Compose 5.1.1 and Ruby/Psych: dedicated semantic suite 25/25 PASS (11.628 s), using real offline normalization and independent direct-CLI model comparisons. Tests cover values/presence/null/empty/unset, precedence/interpolation/dollars, duplicate canonical references, full-model/reuse differences, future input changes, syntax/refusal/privacy/private cwd and control-variable isolation. Independent review found an incomplete parser-control guard for other-service environment, tilde bind sources, shell-special inputs and YAML-escaped references; real-Compose counterexamples failed before the correction and now refuse before normalization. All-service environment checks, rejection of tilde/dynamic mount sources, shell-special exclusions and checking decoded references in every AST scalar close that gap; final independent verdict is in the handoff. I/O/cancellation/cleanup failures are separately fault-injected. Existing diagnostic suite 67/67 PASS (22.193 s); YAML/capability/corrected-stage/quiesced/lint validators PASS. Python/Bash syntax, diff and affected docs links checked; one unchanged historical temporary report link is expired. No shared workflow/selfcheck wiring change requires JVM, full delegated selfcheck or broad historical corpus reruns. Live version/context and a stage semantic proof remain unverified; a local PASS does not authorize application.

## Historical CLB-91 snapshot: structural P1 correction

- CLB-91 structural diagnostic P1 correction: starting candidate `b8beb3d77f8dfbc76564615b06d072f9370da246`, tree `4e4d058d929a49607895bcbe16a4c7ebaa881ef2`, on `codex/clb91-compose-subset-diagnostic`; exact incoming patch identity and clean state verified. The correction extends that commit without amend/rebase. Other worktrees and existing commits are untouched.
- Both independent counterexamples reproduced on original bytes through the classifier and synthetic bootstrap/HMAC/consumer: a lexical `env_file` inside a multiline flow string received invented service/reference metadata, and an unclosed sequence received resolved form. New assertions fail on the original candidate. The source cause was checking only directly quoted values while exempting values beginning with `[` from closure validation.
- The local fix permits resolved tuples only for a whole supported outline with closed single-line scalar/flat-sequence boundaries. Unsupported nested/implicit flow mappings, multiline or unclosed quotes/delimiters, malformed escapes and comments consuming closure invalidate all tuples, including earlier ones. Literal brackets/quotes/hash content remain supported in unambiguous forms. BASIC/lexical occurrence semantics are unchanged; ambiguity produces `complete` with the fixed unresolved tuple, never a guessed service/reference or proof of absence.
- Historical [run 35262529462](https://github.com/koteev-m/clubs_bot/actions/runs/35262529462) remains v1 `key_env_file` evidence with all independent static checks passing. It proves neither live structure nor readiness. Live `env_file` role/origin, remediation and v2 execution remain unproven; no stage change, root binding, claim, resume, deploy or recovery is authorized by this correction.
- This checkpoint records local implementation before its independent focused review and conditional publication. The exact final SHA/review/publication evidence belongs in the task handoff. User authorization permits one new publication branch and Draft PR only after independent PASS and fresh identity checks; no merge, Actions operation or stage execution. No workflow, consumer, authority, helper, source pin, read allowlist, BASIC, static/capture/lock predicate, SSH/HMAC/nonce or cleanup behavior changes; inventory remains 24.
- Final-code native Darwin/Python 3.13.2 dedicated suite: 67/67 PASS (24.825 s). Seven added tests cover the reviewer examples, independent safe YAML oracle, quote/escape/comment/delimiter ambiguity, later invalidation, positive attribution and the full authenticated path. The original-byte run produced six expected assertion failures across three selectors. A new positive fixture initially failed because its quoting/flow URL spelling was not accepted by the independent reader; fixture syntax was corrected without weakening production checks. YAML/capability/corrected-stage/quiesced/lint validators and exact alias-inventory selfcheck plus four negative capability fixtures pass. BASIC and all other existing operation functions/classes were compared with the starting candidate and are unchanged. New hosted Linux/live execution is unverified; local Linux boundary fault injection is not Linux execution. JVM, the large historical corpus and full delegated selfcheck are not repeated because shared production/wiring/gates are unchanged; historical runs are not claimed on these bytes.

## Historical CLB-91 snapshot: initial env-file structural candidate (P1 found)

- CLB-91 env-file structural diagnostics, Outcome B: merged base `9fde0f8bf62cd1ea41d5ec149dd0bcf01a878af6`, tree `448b77ea88ba4cb5683464da0f5881722527bada`. Local starting branch `codex/clb91-compose-subset-diagnostic` / HEAD `93758bb6319eea3f80194f947eb859ba093fcc6b` has the exact same tree. The new local commit extends this existing HEAD without amend/rebase; its exact identity is in the handoff. The separate instruction-audit worktree is untouched. An unnecessary merge-object fetch was rejected by automatic approval review; no fetch occurred, and equivalent local bytes suffice.
- Bounded GitHub reads confirmed [run 35262529462](https://github.com/koteev-m/clubs_bot/actions/runs/35262529462), number 1 / attempt 1, manual Stage Compose Diagnostics on exact merged `main`; both `validate` and `diagnose` succeeded. The single authenticated v1 public result is `result=complete subset=invalid violations=key_env_file mapping_details=none top_level_details=none`; all ten static fields are `pass`. Exact line is retained in the [runbook](release-rollback.md#clb-91-aggregate-compose-diagnostics-and-local-env-file-structural-extension). Green means collection completed, not clear subset, valid/invalid semantic Compose, successful inspect or readiness. Corrected inspect run #7 remains `compose_subset/invalid`.
- Repository base contains no `env_file`, including the original import. Available non-shallow deployment/template history identifies no introducing provisioning path. Legacy workflow uses an existing host Compose; current release uploads the helper and manages the image override. Retained records do not authenticate historical base content. Therefore stage base differs lexically, but origin, scope, referenced path and runtime environment effect are unproven. An `environment` mapping collision is possible. Removal or replacement is not safe to specify from this evidence.
- Local v2 extension adds only occurrence bucket `zero|one|multiple` and bounded sorted fixed `scope/service/form/reference` tuples from the existing captured base. Known service vocabulary is only `app|db|caddy`; unknown names/values never escape. Ambiguous outlines report unresolved; processing/shape overflow invalidates the whole report. Literal `.env` class does not assert external file use, content safety, variable coverage or removal equivalence. No additional filesystem input, secret-bearing read, normalization, dependency or mutating tool is added.
- Existing helper/authority/prior-status/mode-repair and workflow inputs/permissions/concurrency are unchanged. Scanner acceptance, capture trust/locks/read-size/TOCTOU checks, source closure pins, strict SSH, one transport, HMAC/nonce and cancellation/cleanup remain in force. The protocol version changes to v2 so missing new fields cannot masquerade as a complete structural report. Private envelope stays v1; max public/frame sizes are 1177/1269 within 2048/4096.
- Final-code native Darwin/Python 3.13.2 verification: 60/60 PASS (19.279 s), including 13 new tests; original lexical oracle, static predicates, source canaries/path replacement, acquisition error matrix, real FD/flock/rename/read, bootstrap/consumer, protocol grammar, cancellation/cleanup and no-extra-read/no-write checks pass. The bounded generated structural corpus covers 750 cases and all 840 tuple combinations; no new Linux/hosted/live execution is claimed. An initial maximum-frame fixture incorrectly mixed resolved tuples with `unresolved`; the production parser correctly rejected it. The fixture now measures the largest legal body without weakening the rejection.
- Python compilation, Bash syntax, YAML/capability/corrected-stage/quiesced-deployment/lint-delegation validators and `git diff --check` PASS. Exact extracted selfcheck `valid-current-alias-inventory` plus four negative capability fixtures PASS; inventory stays 24. Added/affected repository links resolve; one unchanged historical CLB-83 `/private/tmp` report link is expired. Protected/shared files and the BASIC scanner/static/capture predicates were compared with the starting source; no semantic change there. No full JVM, 30000-case corpus or full delegated selfcheck rerun: shared release/security wiring and workflow/validator/selfcheck bytes are unchanged, and the dedicated suite plus targeted gates cover this local extension. Historical broad checks are not claimed on new bytes.
- This candidate is local, unreviewed, unpublished and unexecuted. Stage is not repaired; no new root-binding, claim, resume, deployment or recovery occurred. Current task has external writes=0 and stage writes/lifecycle actions=0. The only external activity was bounded read-only evidence reconciliation; secret values/protected configuration were not read.
- Next step: return the concrete candidate/evidence to ChatGPT for independent review and the next separately authorized publication/execution task.

## Historical CLB-91 snapshot: hosted-CI fixture correction

- CLB-91 hosted-CI fixture correction: branch `codex/clb91-compose-subset-diagnostic`, incoming/published commit `47cf73511ac3dcdd863f162031ad642ac5ac39ea`, tree `d1a76a6f783e45c49b723378a90c1c034de87de6`. The focused F1/F2 review passed and exact candidate was published as Draft PR #509. Fresh local identity/clean-state guard passed; this continuation authorizes only diagnosis, local tests and one additional local commit.
- User-provided `Lint core` failure is `EndToEndTest.test_post_snapshot_path_replacement_executes_only_captured_bytes`: expected exit 0/empty stderr, observed exit 1/empty stderr and `unavailable reason=protocol`. This is synthetic CI evidence, not stage evidence. The exact native Darwin/Python 3.13.2 test passed before edits.
- Confirmed test-harness cause: the synthetic SSH shebang passed `-I -S -B` as separate flags on Darwin but as one optional argument on Linux. After verified snapshot, captured-module execution, pin setup and successful keygen, Python rejected that single argument with exit 2 before the synthetic SSH body/bootstrap; capture returned empty output and the consumer correctly rejected the absent authenticated frame. Both normal and replacement paths reproduced this with the repository's existing single-argument parity technique. A no-network disposable container in the already running local Linux runtime confirmed the kernel argv boundary.
- Local fix is only the test double's `env -S` shebang plus an isolated-startup assertion and a focused regression reusing all successful captured-byte/replacement/next-invocation assertions. The new regression failed before the one-line fix with the exact public CI failure and passes after it. Production diagnostic/shared modules, source pins, transport/protocol, workflow and authority are byte-identical; no public diagnostic fields were added. Private instrumentation used synthetic fixtures outside the checkout.
- Final-byte verification PASS: native and Linux-argv replacement scenarios repeated five times each (10/10); related captured-source/transport/protocol/acquisition tests 27/27; full dedicated suite 47/47 (16.043 s). Python/Bash syntax, YAML/capability/corrected/deployment validators, exact alias-inventory plus four negative selfcheck fixtures, and `git diff --check` PASS; inventory remains 24. The new candidate identity is in the handoff. The full Linux Python suite/hosted CI remain unverified: the checked cached repository review image lacked the required Python/Git/Ruby/OpenSSH toolchain, and no packages/images/VM were installed. Darwin and Linux-argv simulation are distinct evidence from the actual Linux kernel-only probe. No full JVM, 30000-case corpus or 735-second selfcheck rerun is required by this test-only correction; shared wiring and production bytes are unchanged.
- Latest stage evidence remains user-provided run #7 (`35206468948`, attempt 1), `compose_subset/invalid`; no diagnostic execution, live validity or readiness is claimed. This CI fix is local, unreviewed and unpublished. No new GitHub/protected-config/secret access, publication or stage action occurred.
- Next step: independent focused review of the concrete local hosted-CI fixture correction before any new publication authorization.

## Historical CLB-91 snapshot: focused F1/F2 diagnostic correction

- CLB-91 focused F1/P1 and F2/P2 correction: branch `codex/clb91-compose-subset-diagnostic`, incoming commit `11be0b0e6f417b1a2b82c0e025ad7f8b72b75187`, parent `cdf8146d74f49de9d0a9141acfb3206a55dd0a9f`, incoming tree `d21bd892f18f3cad30e2c51d2ecd7cc6e34a1ebf`. Exact incoming 133825-byte patch SHA-256 `3c2cf9959c993f543b0d337e0a927b7f901d7b2f726a71d79425205797c1b007` and clean state were verified. Existing commits and the separate instruction-audit worktree are preserved; no new branch/worktree or remote identity claim.
- Independent review of that incoming candidate found F1/P1 (three project modules could execute before source verification) and F2/P2 (override/`.env` acquisition EIO could yield `complete`). Both were reproduced before edits in isolated synthetic fixtures: all three canaries executed; both EIO cases exited 0 with complete bodies. The new correction is **local, unreviewed and unpublished**.
- F1 correction: a byte-identical local copy of the existing bounded capture primitive verifies the entire fixed Git source closure before project execution. Exact dispatched revision, working-source equality and fixed shared-module SHA-256 pins are checked; all modules compile before execution. The diagnostic replaces only the pinned transport's pathname-loader AST definition with a fixed two-name captured-module resolver. Dependencies never reopen working paths; post-capture replacement can execute only the verified snapshot. Shared source bytes remain unchanged.
- F2 correction: only open-time ENOENT, a no-follow metadata-proven symlink, or a demonstrated original metadata predicate failure are expected negative file observations. Unexpected open/fstat/read/inventory errors yield whole-report `unavailable/io`; interruption and cleanup failure remain terminal. Required missing/unsafe dependencies remain `not_evaluated`, optional `.env` absence remains `absent`; no `.env` content is read. Rejected symlink edges are also revalidated.
- The user handoff records completed repair/count-fix reviews and merge of PR #508. Earlier repair returned `compose-mode-repair:v=1 result=changed`. Latest user-provided evidence remains corrected inspect `35206468948`, run **7**, attempt **1**: `compose_subset/invalid`, authenticated `helper_started/helper_blocked`, then `STATUS_UNAVAILABLE`. Exact live bytes, continuity and readiness remain unknown. The diagnostic has not run on stage; complete collection is not successful inspect, Compose validity or lifecycle authority.
- Existing corrected-stage workflow/runner/helper, authority/prior-status, mode-repair, diagnostic workflow/permissions/inputs/concurrency, lexical/static predicates and public protocol remain unchanged. No protected configuration access, publication or stage action occurred. Every future dispatch requires separate user authorization and manual `stage` approval; one invocation/initial attempt is not durable incident-wide consumption.
- Verification for this correction is recorded with final artifact identities in the handoff. The earlier 36-test suite and 735-second delegated selfcheck belong to the incoming candidate, **not these changed executable bytes**. Final dedicated suite **46/46 PASS** (15.136 s), including source-closure/canary/race and acquisition matrices, actual synthetic bootstrap/consumer, real-signal cancellation, cleanup and redaction. Python/Bash syntax and YAML/capability/corrected/deployment validators PASS. Narrow selfcheck composition PASS (2.982 s): exact alias-inventory positive fixture and four negative fixtures; inventory remains exactly 24. Two verification-export setup errors (incomplete tracking, Ruby heredoc under ASCII locale) were corrected outside the checkout; no assertion or repository gate was changed. Full delegated selfcheck was not rerun: wiring, shared fixtures and shared production bytes are unchanged; its previous result is historical. Heavy unchanged corrected-stage/JVM suites and the 30000-case reviewer corpus are not repeated. Darwin and fault-injected filesystem results do not establish hosted Linux/findmnt/OpenSSH or live stage behavior.
- Next step: independent focused review of F1/F2 and their integration in the concrete new frozen local candidate.

## Historical CLB-91 snapshot: Compose mode repair candidate

- Local base `main`: `f2a3bde00681859ecd39ba73ce7c8cfe32e2bc97`, tree `5668855b4be684c43acac9617bfd85a0fdf3bdb8` (PR #507 merged). The handoff records independent subguard review PASS and protected approval of helper revision `53bd8dc2c75552e4939790aadec04dc45a5d4e73`; protected configuration was not re-read or changed in this local task.
- User-provided terminal evidence from `35108589661` (run `6`, attempt `1`) is `compose_file_mode/invalid`, authenticated `helper_started/helper_blocked`, then `STATUS_UNAVAILABLE`. At that snapshot type/owner/nlink had passed; device/size/later checks had not. Actual mode and current runtime state remain unknown; this is not proof that mode is the only blocker.
- Local branch `codex/clb91-compose-mode-repair` prepares a separate manual stage Environment path for at most one descriptor-based `fchmod(0600)` of the fixed Compose file. Existing valid `0600/0644` causes zero writes. It uses existing exclusive release locks and pinned-host deployment SSH credentials; corrected inspect/resume and approved helper bytes are unchanged. No root-binding or lifecycle authority is created.
- Repository Compose clients use the deployment principal; no separate-UID reader or Compose-YAML container mount was found. External readers remain unverified. The prior direct SSH probe remains blocked and was not retried. Future application requires separate authorization and manual stage Environment approval, including review of reader compatibility.
- This repair candidate is local only, not independently reviewed, published or executed. No stage mode change, successful inspect or recovery readiness is claimed. The previous frozen subguard snapshot below is historical, not current authority.
- Local verification: 29 dedicated repair tests PASS; 16 existing capture/cancellation/group-cleanup/pinned-host SSH regressions PASS. Workflow YAML/capability and corrected-stage structural validators, Python import/syntax and Bash/Ruby syntax checks PASS. Linux filesystem/ACL behavior is fault-injected on Darwin; hosted execution and live reader compatibility remain unverified.
- Next step: independent read-only review of the frozen repair candidate before publication or any stage action.

## Historical CLB-91 snapshot: compose-file subguard candidate

- Authoritative `main`: `4e7f9f01a37deb2722c7239e9ce357689150b614`; tree `2dbcae87b610f71459dea8078fd4102cd742c1b9`. PR #506 merged the independently reviewed fixed helper diagnostics; the protected approved implementation was subsequently changed to that exact reviewed helper identity without creating root-binding, claim, resume-start or recovery authority.
- Separately authorized corrected inspect `35055701898` (run `5`, attempt `1`, head `4e7f9f01a37deb2722c7239e9ce357689150b614`) returned `corrected-inspect:v=1 guard=compose_file failure=invalid`, authenticated `helper_started/helper_blocked`, then `STATUS_UNAVAILABLE`. No canonical status, observation, binding candidate, claim, resume, root-binding write or recovery mutation was produced. This proves a base Compose metadata/read-limit predicate rejected the file, but the combined guard does not identify which predicate.
- A separately authorized direct metadata probe did not run: the available local SSH target did not match the authenticated deployment principal and did not preserve the required strict host-key boundary. SSH transports and stage probes remained zero; no alternate principal or trust bypass was used.
- Current local step: branch `codex/clb91-compose-file-subguards` refines only the six existing `compose_file` predicate rejections into fixed `compose_file_type`, `compose_file_owner`, `compose_file_nlink`, `compose_file_mode`, `compose_file_device` and `compose_file_size` guards. Open/fstat/read errors remain under `compose_file`; accepted file types/owner/link/modes/device and the read-based 65536-byte limit are unchanged. Helper identity constants, exact enum parser tests and affected runbook wording change together.
- This local candidate is not independently reviewed, published, protected-approved or live-tested. Workflows, release authority, root-binding, claim/resume semantics, transport/HMAC/cancellation/finalization behavior and mutation-capable phases are unchanged. A future live inspect still requires separate explicit authorization. Local verification passed: corrected-stage inventory 116, authority 10/10, executor 24/24, import-root 16/16 and support 66/66, with no failures/errors/skips/xfail/unexpected success.
- Next step: perform an independent read-only review of the frozen local candidate before any publication or protected implementation update.

## Historical CLB-91 continuation: final P2 cancellation ownership correction

- Same CLB-91, branch `codex/clb91-runner-boundary-diagnostics`, HEAD/base `8f20d040e7de58cd9f5493f909ef93da33c1f332`. Fresh incoming identity matched four unstaged files, `+752/-35`, 74405-byte binary diff SHA-256 `6a848333dbfd0ce42c192e6c192e9d05bb512c38500e588bf1ef949bd8d0db66`; clean index, untracked/active Git operations 0. Both existing worktrees retained; no ref normalization, new task/Goal/branch/worktree.
- Final independent verdict `CLB_91_FIXED_TOKEN_RUNNER_DIAGNOSTICS_FINAL_REVIEW_FINDINGS`: P0/P1 0, P2 1. A real-signal, trace-scheduled probe proved cleanup could be bypassed after successful spawn and before cleanup mask installation. F1 and other F2 properties passed that review; this continuation fixes only those two cancellation windows. Historical hosted run `34707584391` and its unknown cause remain unchanged evidence.
- Local correction: the existing signal handler records a per-capture interruption flag from before spawn through bounded cleanup, without raising inside ownership transitions. Signal mask/handlers are unchanged; child signal state is inherited normally. Outcome selection follows scope release; repeated signals yield one interruption, while cleanup failure retains priority. Leader WNOWAIT/group kill/reap/pipe semantics, narrow EPERM handling and the escaped-group exclusion remain intact. F1 implementation is unchanged.
- Result: `CLB_91_CANCELLATION_OWNERSHIP_FIX_LOCAL_READY`. Focused ownership/group tests 14/14 PASS (1.340 s); final ownership assertions 6/6 PASS (0.312 s); F1/capture/production-command/real-helper read-only inspect 16/16 PASS (188.971 s). Required complete `python3 -B scripts/tests/test_corrected_stage_release.py` PASS: 102/102 methods, 4223.575 s, no failures/errors/skips. The final run used a dedicated owned task-local temp root accepted by the unchanged producer ancestor-chain guard, with 843 read-only fixture-retention checks and no drift; no runner/test edits or fixture restoration during the run. Compile, corrected/deployment/YAML/capability validators and four relative ops links PASS; the unchanged historical CLB-83 temporary-artifact link remains unavailable. Temporary evidence: `/private/tmp/clb91-cancellation-fix-25xufmaq/`.
- Verification corrections: the first new harness run traced the disposable-copy path instead of the loaded production filename; target selection was corrected without weakening assertions. An explicit `/private/tmp` override in the first full attempt violated the unchanged old producer's trusted ancestor-chain gate; that attempt was stopped. The isolated producer test passed with the standard temp environment (4.571 s), and the unchanged complete suite was restarted without the override. No producer/authority validation was modified.
- That standard-temp full attempt completed 102 methods with 84 failures/4 errors (3859.822 s): retained fixture `release_private_root.py` was missing, so later CLI invocations failed during import before runner logic. All 11 worktree inputs remained unchanged; the deletion actor is unverified. Isolated finalizer PASS (74.912 s); producer/finalizer together in the owned temp root PASS 2/2 (74.716 s), with 14 retention checks and no drift. No automatic restoration of missing fixture files, skipped test or weakened assertion is used.
- Only runner/tests and affected ops wording change. No approved helper, authority or workflow change; no publication, workflow/CI/approval, stage SSH/provider/runtime or protected-configuration action. Root-binding absence remains handoff evidence; future live inspect still requires separate authorization. Hosted Linux/SSH behavior remains unverified.
- One next step: independent final focused review of the exact fixed bytes before commit/publication.

## Historical CLB-91 continuation: local F1/F2 review corrections

- Same **CLB-91 — Stage Recovery — Corrected Read-only Inspect & Root-Binding Reconciliation**. Only the two independent P2 findings are in scope; no new card, Goal, branch, worktree or implementation task. Four local files: corrected runner/tests and these two ops documents. No product/authority decision is changed.
- Fresh identity gate passed on `codex/clb91-runner-boundary-diagnostics`, HEAD/base `8f20d040e7de58cd9f5493f909ef93da33c1f332`, tree `8a74c63727d24e29e67ff1ca1fd8ec3cbb0ac1a6`. Reviewed incoming patch: four unstaged files, `+358/-22`, binary diff SHA-256 `22e6009db816754896cd09b5637da8c92d4a70ff7f894403c6de1cb03490ba7d`; clean index, untracked/active Git operations 0. Both existing worktrees are preserved, including instruction-audit. This step performs no ref synchronization or Git integration.
- Independent review verdict was `CLB_91_FIXED_TOKEN_RUNNER_DIAGNOSTICS_REVIEW_FINDINGS`, P0/P1 0, P2 2. F1 proved pre-guard stdout could spoof fixed milestones; F2 proved an exited leader could leave live descendants and made the new cleanup guarantee inaccurate (the runtime defect also existed in base). Historical hosted run `34707584391` remains evidence-insufficient; neither review nor this patch establishes its exact cause.
- F1 local correction: private framing is bound to each transport by a separate random nonce delivered only in bounded stdin, outside helper control/data. Bootstrap emits per-boundary HMAC tags, beginning only after the existing principal guard and private binding read. The nonce is never logged or forwarded to the helper. Wrong/missing/replayed/malformed framing and helper-produced framing cannot raise a boundary or authorize canonical parsing; private framing is stripped. Diagnostics are evidence only, not execution authority; they assume the trusted runner/bootstrap and SSH peer/OS boundary.
- F2 local correction: retain the leader unreaped until SIGKILL of the invocation's process group on every outcome, then bounded reap/close. Already-gone groups are harmless; Darwin zombie-only EPERM requires a subsequent proof of group absence. Unexpected cleanup failure remains fixed/redacted and fail-closed. Cleanup applies to members of that owned group, not descendants deliberately escaping it; no command/SSH retry is added.
- Result: `CLB_91_FIXED_TOKEN_RUNNER_DIAGNOSTICS_FINDINGS_FIXED_LOCAL_READY`. Final focused diagnostics/group tests 20/20 PASS (2.036 s), including real descendant EOF/reaping, 124/125 collision, signal during cleanup and fixed cleanup failures. Production-command pre-guard/SSH-principal/real-helper inspect checks 3/3 PASS (189.558 s). Complete `python3 -B scripts/tests/test_corrected_stage_release.py` PASS: 96/96 methods, 4096.924 s, exit 0, no failures/errors/skips. The full run binds the final runner SHA-256 `9a02dac34e787c1b3113228764cc9e5cce166608e4c2a924b653ba4fedd9b71d` and test SHA-256 `9667f98e0493a511106c0b4412802fb6a461a2b6caac0d4ce608b18d5b81ad8c` plus nine other source inputs. No runner/test edits occurred during the full run.
- Verification history: the initial focused run exposed Darwin zombie-only EPERM; a disposable local probe reproduced it both within and outside sandbox. Cleanup remains fail-closed unless group absence is subsequently proved; the next 18-method run and final extended 20-method run passed. Python compile, corrected-stage/full deployment/YAML/capability validators, four relative ops links and diff/whitespace checks PASS. One unchanged historical CLB-83 temporary-artifact link is unavailable; it is not evidence for this patch. Prior 85-method PASS is historical. No Gradle/Kotlin/IT run was required or performed for this Python/ops-only scope.
- Fresh byte checks confirm all 27 protected paths unchanged, including all 22 workflows, helper and producer/authority dependencies. Helper matches current base and real revision `b8bcd3029f9397963be5d2b92839b5e0f132933a`: blob `fc09080ba4864133ca23ec5c777339b881094279`, size `174422`, SHA-256 `48bcbafde22b90dc3902cac0ba80754239964466ce612d11565dd1fdeb75e2ec`. Ten request/prior/snapshot/pin/status/binding/execute authority function ASTs and SSH argv/options remain identical to base. Inspect stays read-only; prior/root-binding/resume/claim semantics and SSH trust are unchanged.
- No publication, workflow action/watch/approval, stage SSH/provider/runtime operation or protected configuration access. Root-binding absence remains handoff evidence, not a fresh read. Future inspect still requires separate authorization. Temporary synthetic test resources/evidence only; no live stage or recovery authority is created.
- Final evidence: `/private/tmp/clb91-f1-f2-fix/` contains logs, source/identity manifests and the exact `review.patch`/`final-summary.json`. Same branch/base and two worktrees; clean index, exactly four intended unstaged files, untracked/active operations 0; refs preserved. No independent review of the corrected bytes or publication is claimed. Hosted Linux/SSH execution, current stage configuration/state and historical exact failure cause remain unverified.
- One next step: independent focused review of the exact corrected local diff before commit/publication.

## Historical CLB-91 continuation: initial local runner SSH boundary diagnostics

- Same **CLB-91 — Stage Recovery — Corrected Read-only Inspect & Root-Binding Reconciliation**; no new card, Goal, worktree or subagents. Scope: corrected runner, its tests, release runbook and this checkpoint. Operational IDs `PSL-AC-29/34/35/36`; no blocking product decision or change to DEC-036/037/038.
- Fresh safe preflight: one clean worktree, no active Git operation; initial local branch `codex/clb91-job-log-escape-fix`, HEAD `5604fdc4c2bd1a8345d4464199e8c9210aced088`, tree `790e45f82381d7990043eb2912532e08c3b239ca`. Authorized fetch confirmed remote main `ff6913973340f5b96819cbf0c0da2daa2ecf4bcd` with the same tree. Existing main was fast-forwarded from `c0434db9fdbf7e105521bcecf6f10b71db2298f2`; one local branch `codex/clb91-runner-boundary-diagnostics` was created at that exact base. Previous local feature branch preserved; no branch/worktree deletion, reset or divergent merge.
- Historical hosted inspect `34707584391`, attempt `1`, run number `3`, job `103590359083`, head `ff691397...`: `STATUS_UNAVAILABLE` after validated prior/authority, deployment key setup, local pinned-host validation and SSH child spawn. Prior investigation classified `CLB_91_INSPECT_STATUS_UNAVAILABLE_EVIDENCE_INSUFFICIENT`: session establishment / principal guard is the first unproven boundary; raw nonzero body/stderr was unavailable. No candidate/claim/resume was obtained. This patch does not establish the historical root cause or retroactively add evidence to that run.
- New fixed marker: `corrected-ssh:v=1 boundary=<fixed_boundary> failure=<fixed_failure>`. Ordered private boundaries: `principal_ok`, `bootstrap_entered`, `bootstrap_ready`, `helper_started`; public `local` means no retained remote boundary proof. Bootstrap/helper milestones contain no dynamic data and are stripped before canonical status/candidate/ACK parsing. `helper_started` proves successful Bash child launch, not helper internal acceptance. Only its exact existing blocked line with one LF yields `helper_blocked`; additional/unexpected body becomes `child_nonzero_unknown`.
- Fixed failures: `capture_timeout`, `capture_output_limit`, `capture_interrupted`, `capture_failed`, `child_signal`, `principal_not_proven`, `bootstrap_not_ready`, `helper_not_reached`, `helper_blocked`, `child_nonzero_unknown`. Internal capture metadata separates actual deadline/limit/interruption from normal child exit `124`/`125`. General `capture()` signature/tuple compatibility is preserved. Nonzero stdout is discarded after classification; stderr remains `DEVNULL`; no raw output/exception/host/user/key/path artifact, retry, fallback or second transport.
- Approved helper is unchanged against base and real approved commit `b8bcd3029f9397963be5d2b92839b5e0f132933a`: blob `fc09080ba4864133ca23ec5c777339b881094279`, size `174422`, SHA-256 `48bcbafde22b90dc3902cac0ba80754239964466ce612d11565dd1fdeb75e2ec`. All 22 workflows, authority and producer chain are byte-identical to base. AST checks confirm unchanged request/authorization/prior/snapshot/pin/status/binding/execute predicates and identical SSH argv/options/bounds/environment. Inspect remains read-only; root-binding and resume authority are unchanged.
- Result: `CLB_91_FIXED_TOKEN_RUNNER_DIAGNOSTICS_LOCAL_READY`. Final new diagnostics 10/10 PASS (0.816 s), including real SIGTERM and OS stderr redaction. Complete `python3 -B scripts/tests/test_corrected_stage_release.py` PASS: 85/85 methods, 4250.775 s, no failures/errors/skips; 75 retained methods and 10 new methods. This includes read-only inspect, principal/SSH/redaction, auth/replay/one-use, root/import/configuration, prior API and v3 evidence regressions. Principal guard assertions additionally prove milestone ordering and one transport per call. Runner SHA-256 `5830ecaf14171499315a9cfb7dd529d702546e7b44dc37a46cc833c2352c442a` and test SHA-256 `c607c657250ecefae80f5c2ab2ec8a0ae817c03152e272a365ca9157e26581bf` match the full-suite loaded snapshot and final files.
- Verification history: initial diagnostics plus real-helper inspect/principal guard run 11/11 PASS (142.965 s). An additional real-signal probe exposed `selectors` swallowing the original `InterruptedError` signal handler; private `CaptureInterrupted` now escapes EINTR retry and reaches bounded cleanup. The earlier local full run was stopped, not counted as PASS; the final complete run above covers the fix. Corrected/full deployment/YAML/capability validators, Python compile, five relative operational documentation links and diff/whitespace checks PASS on the completed patch. Required `./gradlew test` PASS (16 s, 6 from cache/28 up-to-date), `./gradlew detekt ktlintCheck` PASS (2 s, 14 executed/90 up-to-date), `./gradlew test -PrunIT=true` PASS (1 s, 6 from cache/28 up-to-date); IT does not claim fresh PostgreSQL execution. These unchanged Gradle inputs were not rerun solely for the later Python signal fix. Initial sandbox cache-lock denial was resolved through ordinary Gradle cache access; existing configuration-cache/deprecation warnings remain.
- Evidence: `/private/tmp/clb91-runner-boundary-diagnostics/`, containing local test logs and safe source/identity summaries only. All four intended edits are local and unstaged; no commit/push/PR/publication, workflow dispatch/rerun/cancel/watch/approval, stage SSH/provider/access, protected config/secret/root-binding mutation, server lifecycle/DB/recovery/resume or Hookah HT-13 action. External mutations = 0. Disposable synthetic test resources and normal local caches are additional local effects.
- Final Git boundary: same branch/base/HEAD tree, local main and cached origin/main at `ff691397...`; clean index, exactly four intended unstaged paths, no untracked fixture residue, one worktree, no active Git operation or unfinished check. `review.patch` and `final-summary.json` bind the review artifact to final source hashes; no independent review or publication is claimed.
- Unverified: hosted Linux/SSH/bootstrap execution with these diagnostics, current stage/runtime state and historical exact cause. Provisioned implementation and absent root binding remain handoff facts, not fresh configuration reads. No candidate or recovery authority is created. Any future inspect requires separate authorization after review/publication.
- One next step: ChatGPT independent focused review of the exact completed local patch before commit/publication.

## Historical CLB-91 continuation: local producer job-log escape compatibility

- Existing **CLB-91 — Stage Recovery — Corrected Read-only Inspect & Root-Binding Reconciliation**; no new card, Goal, branch/worktree or subagents. Only corrected executor transport adapter, its tests, release runbook and this checkpoint are in scope. Operational IDs `PSL-AC-29/34/35/36`; no blocking product decision, requirement/DEC-036/037/038 or authority change.
- Fresh preflight: branch `main`, HEAD/local main/cached origin/main/fresh remote main `c0434db9fdbf7e105521bcecf6f10b71db2298f2`, tree `e7c6e2a99b2882512b25932d885d89cb35c18660`; one worktree, initially clean index/worktree, no untracked files or active Git operation. Read-only `git ls-remote` needed ordinary network permission after sandbox DNS failure. No base drift from the user-specified base; the previous checkpoint below describes historical work before that base.
- Hosted symptom supplied by user: run `34617555667`, `corrected-prior-api:v=1 phase=producer_job_logs failure=command_failed`. Local exact endpoint/version/bytes reproduce modern CLI escape-guard incompatibility; missing historical hosted stderr/HTTP hops prevent claiming complete retrospective root-cause proof. No new hosted inspection or workflow execution was performed here.
- Official `cli/cli` source/release history establishes `v2.97.0` as the new `gh api --allow-escape-sequences` boundary; source links and security reasoning are in [release runbook](release-rollback.md). The adapter instead detects capability using offline `gh api --help`, private bounded capture (`5 s`, `32768` bytes), a credential-free environment and a disposable empty `0700` config directory. Installed CLI/config/PATH stay unchanged. Invalid/failed help stops closed; valid legacy help keeps original argv. Only `producer_job_logs` can receive opt-out; its `30 s`/`1048576` bounds and all other eight API calls remain unchanged. Marker v1, nine phases, four fixed failures, verifier predicates, exact raw log bytes, redirect/auth semantics and no-retry/no-fallback policy are preserved.
- Independent fresh local probe: official disposable `gh 2.100.0` macOS arm64 archive SHA-256 `45f9a62da2f6e641a7fad57e2ce39656dfd7ef331372d80a2a2aed65abb01642` verified against official checksums; binary SHA-256 `51f1bd7ed1724774d2c1d91fb4efdb676d3eb200ce95c0021c8544fe7435bc13`. Both modern and installed `gh 2.82.1` production `verify_prior()` paths PASS. The harness selects only the absolute executable at process launch; production capture, adapter, verifier, PATH and request contract are unchanged. Each path makes nine API reads and one offline help probe, with no raw body output.
- Exact usable prior `34510160767:1:b8bcd3029f9397963be5d2b92839b5e0f132933a`, producer job `102982071336`; log `36630` bytes, `250` ESC bytes, SHA-256 `1ce46d4e6383ece60483ccf4d1216a148b504e5007547859ab35e6ecab4e5207`; verified evidence SHA-256 `704e919ff3d4d97c6afcb7270693dfad77ea7eef8a9fca84d4a824d59ae470d5`. Five `PRODUCER_PATHS`, `release_authority.py`, helper and all workflows are protected byte-for-byte; usable prior source compatibility remains intact.
- Result: `CLB_91_PRODUCER_JOB_LOG_ESCAPE_FIX_LOCAL_READY`. Focused compatibility/current phase diagnostics 14/14 PASS (28.431 s); prior/v3/security/auth/replay/import/capture/validator regressions 26/26 PASS (1437.752 s): 40 distinct methods, no failures/errors/skips. Seven new compatibility methods; 67 previous method ASTs unchanged, one diagnostic positive extended to verify the offline probe while preserving all nine original API assertions. Production AST comparison changes only `prior_api_capture`; `capture`, `main`, helper/auth/SSH logic and the nine-phase list are unchanged.
- Required `./gradlew test` PASS (19 s, 6 from cache/28 up-to-date); `./gradlew detekt ktlintCheck` PASS (3 s, 14 executed/90 up-to-date); `./gradlew test -PrunIT=true` PASS (2 s, 6 from cache/28 up-to-date). The IT command does not claim fresh PostgreSQL execution. Existing nonblocking configuration-cache/deprecation warnings remain. Corrected-stage/full deployment and workflow YAML/capability validators PASS (22 workflows); Python compile, five relative operational Markdown link targets, protected-byte comparison, own diff review and `git diff --check` PASS. Initial malformed-JSON regression expectation was corrected to the existing terminal `LOCAL_FAILURE`; no production predicate changed. Gradle sandbox cache-lock failure was resolved through ordinary cache access.
- Evidence directory: `/private/tmp/clb91-escape-fix/`. Only four intended local repository files are edited; disposable CLI/help/test resources, local caches and safe evidence summaries are additional local effects. No GitHub permission/auth/scope/config changes, retries/fallback, alternate endpoint, stage reachability or publication. Dispatch/rerun/cancel/approval/SSH/secret/root-binding/deploy/recovery/Hookah HT-13 actions = 0. Existing provisioned implementation and missing authorized root binding are inherited handoff, not freshly read or changed.
- Final Git boundary: same `main`/HEAD/local/cached/fresh remote main and HEAD tree; clean index, exactly four intended unstaged files, no untracked fixture residue, one worktree and no active Git operation or unfinished check. Evidence includes safe summaries, exact command inventory, protected manifest and review patch; production SHA-256 `fad28b9896c0778fbb6ccde515857eaf4d4ee517c8cf87c52284c02cfcc2c605` is shared by both regression runs and the real CLI probe.
- Unverified: hosted Linux/hosted-token behavior after patch, new inspect and runtime recovery. Full corrected suite and separate unchanged helper/read-only suites were not rerun; the scoped 40-method set covers this transport change and relevant authority/security regressions. Local probes do not establish stage health or recovery authority. No new inspect is authorized by this checkpoint.
- One next step: ChatGPT independent review of the local patch before publication.

## Historical CLB-91 continuation: local prior API phase diagnostics

- Existing **CLB-91 — Stage Recovery — Corrected Read-only Inspect & Root-Binding Reconciliation**; no new card or Goal, branch/worktree or subagents. Scope: local corrected-executor diagnostic adapter, its regression tests, release runbook and this checkpoint. Operational IDs `PSL-AC-29/34/35/36`; no blocking product decision or change to DEC-036/037/038, product requirements or accepted authority.
- Preflight: `main`, HEAD/local main/cached origin/main/fresh remote main all `b8bcd3029f9397963be5d2b92839b5e0f132933a`, tree `f3056deeb43a96794168f5c8c612a3d5e2c16c78`; one worktree, initially clean index/worktree, no untracked files or active Git operation. Fresh main used read-only `git ls-remote`; initial sandbox DNS failure was resolved with ordinary network permission. The older CLB-90 checkpoint was historical and did not override this Git evidence.
- Confirmed user handoff: usable v3 prior `34510160767:1:b8bcd3029f9397963be5d2b92839b5e0f132933a`; corrected run `34514548987` failed in validate, before Environment gate and SSH, with `PRIOR_STATUS_UNAVAILABLE`. Actions/Contents/Metadata read permissions and nonempty masked `GITHUB_TOKEN` were present; the local production verifier completed all nine reads. Exact hosted endpoint/HTTP status/transport root cause is unresolved. These hosted facts are supplied evidence, not a fresh API/hosted diagnostic check by this continuation.
- `CLB82_APPROVED_IMPLEMENTATION` is already provisioned; `CLB82_AUTHORIZED_ROOT_BINDING` remains absent. Neither was read or changed here. New instrumentation is for a future separately authorized hosted pass; it does not provide inspect, dispatch or recovery authority. No new inspect dispatch occurred.
- Adapter covers both `--verify-prior` and ordinary execution before helper/SSH. Fixed nine-phase allowlist and four failure classes emit only `corrected-prior-api:v=1 phase=<fixed_phase> failure=<fixed_failure>`. No success marker, raw API diagnostics, HTTP status, stderr/body/token/header/URL/path/argv output. Unknown contract fails before capture; nonzero results still yield `PRIOR_STATUS_UNAVAILABLE`, actual spawn OSError is re-raised unchanged to terminal `LOCAL_FAILURE`, and internal exceptions remain distinct. No retry/fallback, timeout/limit/endpoint/credentials/permissions changes.
- Authenticated producer chain, including `release_authority.py`, all workflows and approved helper identity/bytes remain byte-for-byte unchanged against HEAD and the preflight manifest. Authority blob `6100687ac37bd9cd96d2fe26269c0336dbcb72dd`, SHA-256 `83c8c81adeffc0ba7bb97d499ac3d8077950593ab03875856e17feccc8540216`; helper blob `fc09080ba4864133ca23ec5c777339b881094279`, size `174422`, SHA-256 `48bcbafde22b90dc3902cac0ba80754239964466ce612d11565dd1fdeb75e2ec`. Existing usable v3 producer-source compatibility is preserved.
- Result: `CLB_91_HOSTED_PRIOR_PHASE_DIAGNOSTICS_LOCAL_READY`. Final new diagnostic tests 7/7 PASS (8.913 s); focused prior/v3/security set 19/19 PASS (100.862 s); CLI authentication/replay/one-use set 10/10 PASS (227.160 s), with overlap: 23 distinct methods, zero final failures/errors/skips. All 61 old method ASTs are unchanged; no assertion or security predicate was removed. Final production bytes are the same across these runs; the final diagnostic-only umask cleanup was followed by the final 7-method rerun. Tests prove the real verifier argv/adapter and synthetic transport contract, not hosted HTTP/TLS/token behavior. Full 70+ minute corrected suite and separate unchanged read-only/helper suites were not rerun.
- Required `./gradlew test` PASS (4 s; 31 tasks up-to-date); `./gradlew detekt ktlintCheck` PASS (10 s; 14 executed/90 up-to-date); `./gradlew test -PrunIT=true` PASS (1m 27s; 2 executed/4 from cache/28 up-to-date), including local PostgreSQL/process-restart execution. Gradle results retain their cache boundary and existing nonblocking configuration-cache/deprecation warnings. Corrected-stage/full deployment/YAML/capability validators PASS (22 workflows), Python compile/syntax PASS, all four relative operational Markdown link targets exist, full diff/whitespace PASS. Final main/HEAD/cached upstream remain at the preflight SHA, clean index, exactly four intended unstaged files, no untracked fixture residue or active/unfinished operation.
- Initial diagnostic fixture error: invalid executable content with inherited PATH did not guarantee a spawn error; replaced with a missing executable in an isolated PATH, with no fallback. Required Gradle sandbox cache-lock failure was resolved through ordinary cache access; no gate was weakened.
- Evidence directory: `/private/tmp/clb91-prior-diagnostics/`. Only four intended repository files are edited, unstaged/uncommitted; test resources/caches and task-local evidence are local side effects. Dispatches = 0; GitHub external mutations = 0; runtime/server mutations = 0; publication = 0. No pin/secret/policy/settings/auth/permission mutation, SSH/provider/stage Docker/DB/migration/recovery or Hookah HT-13 action is authorized or performed.
- One next step: ChatGPT review of the local diagnostic patch before publication.

## Task history: CLB-76–80

- `CLB-76` — `COMPLETE / PR_READY`: PR #495 was made Ready for Review. This is inherited task history, not an action performed by CLB-78.
- `CLB-77` — `COMPLETE / PR_MERGED_CLEAN`: PR #495 was merged; the reported local `main` fast-forward and feature-branch cleanup are inherited history, not actions performed by CLB-78.
- `CLB-78` — instruction and checkpoint alignment. Scope: minimally align repository instructions for ChatGPT/Codex collaboration and record the current repository boundary. No Goal is created for this bounded documentation task.
- `CLB-79` — completed according to the CLB-81 user handoff; its audit/integration work is not repeated here.
- `CLB-80` — completed according to the user handoff: PR #496 merged, local main fast-forwarded, feature branch removed, and independent ChatGPT post-merge CI 15/15 success. Local Git now corroborates merge HEAD `18606bed36bdda2c8024b0f93f6c01d16ccabac4`; CI is inherited evidence, not rerun by CLB-81.

## Historical CLB-78 repository state and evidence

- Local inspection for CLB-78 found branch `main`, one worktree at `/Users/maksimmartynov/IdeaProjects/clubs_bot`, and `HEAD` `25c4cb06f46817d51d1773a1338f2afeb5e58f19`.
- Remote `refs/heads/main` of `koteev-m/clubs_bot` was independently read through `git ls-remote` and GitHub API as `25c4cb06f46817d51d1773a1338f2afeb5e58f19` on 2026-09-07. This does not assert the state of local cached `refs/remotes/origin/main`; that cached ref was separately read by `git rev-parse refs/remotes/origin/main` as the same SHA during CLB-78. This is merge PR #495, whose tree is `22822a6fff6cf15b042b780947eb7573f3a3e6bb` and ordered parents are `da9717cef94daacccc9ba998f9af30d0fe27f656`, then `bf2706fefabc9d22b4d4cf92f93d835e65f90a73`.
- Before CLB-78 edits, index and worktree were clean; no untracked files or active merge/rebase/cherry-pick/revert operation were found. CLB-78 intentionally leaves an uncommitted documentation diff, so this checkpoint does not claim a clean worktree after its edits.
- The CLB-77 report recorded the initial post-merge snapshot: 15 `push` runs, with 3 `success` and 12 `in_progress`.
- A later read-only ChatGPT check for exact merge SHA `25c4cb06f46817d51d1773a1338f2afeb5e58f19` found `total_count=15` for `event=push` and `total_count=15` for `event=push&status=success`; the subsequently confirmed result is therefore 15/15 success.
- These historical checks were not run by CLB-78 and do not verify deployment or runtime. Sources: [Clubs Bot — журнал проекта и точка продолжения](https://docs.google.com/document/d/1I4m-kQvDjQ6xTNXh5t6pcdtrpNn9dGSVSgOGuWwwtQ4/edit) and related [PR #495](https://github.com/koteev-m/clubs_bot/pull/495); CLB-78 did not recheck either link.

## Historical CLB-78 operational boundary

- Collaboration, authority, task-record, model-selection, verification and reporting rules are maintained compactly in root `AGENTS.md`; product truth, accepted decisions and security/release requirements remain authoritative under their existing documents.
- The release selector and CI fixture correction is in `main`; it does not prove deployment or a restored staging runtime. Retained one-off migration-container diagnosis remains historical evidence only.
- Runtime recovery, out-of-band host-key authentication, `SSH_KNOWN_HOSTS` provisioning, Release Status dispatch, resume and recovery require separate authority and are outside CLB-78.

## Historical CLB-78 operations, blockers and next step

- Completed CLB-78 checks: local Git preflight; applicable instruction and `CONTRIBUTING.md`/product-readme reading; scoped working-memory search; remote-main verification; `git diff --check`; full review of the tracked diff and untracked checkpoint; whitespace and checkpoint-link checks. No project documentation validator applies to these two Markdown files; the available validators target deployment, Mini App, payments or workflow YAML.
- CLB-78 prepared the local instruction/checkpoint edit, received text review, and applied the checkpoint-discipline, remote-reference distinction and CI-provenance clarifications. The diff remains uncommitted and is not final ChatGPT acceptance.
- No deployment, staging-runtime confirmation or release-status workflow execution has been performed. Their evidence is unverified here, and no recovery authority exists in this task.
- Allowed for CLB-78: minimal local edits to applicable instructions and this checkpoint, followed by documentation-diff validation. Prohibited: product/code/test/workflow/deploy/config changes; Git publication operations; external writes; SSH/provider/database access; dispatch, deploy, migration, resume, rollback or recovery.
- Next step: review the current unstaged CLB-78 diff and transmitted texts in ChatGPT before any publication.

## Historical CLB-81: Stage Recovery — Incident Reconciliation & Exact Resume Plan

- Result: `CLB_81_PREPARATION_COMPLETE_WITH_BLOCKERS`. New card, no new Goal or worktree. Local branch `main`, HEAD `18606bed36bdda2c8024b0f93f6c01d16ccabac4`, one worktree; initially clean with no conflicting edits or active Git integration operation. Only this checkpoint is edited and remains uncommitted.
- Scope: incident preparation under root `AGENTS.md`, the release runbook and roadmap execution gates. Operational evidence supports `PSL-AC-29`, `PSL-AC-34`, `PSL-AC-35`, `PSL-AC-36`; no product requirement or accepted decision changes. `DEC-036`/`DEC-037` remain accepted; unresolved execution prerequisites are not new product decisions.
- Read-only SSH observer snapshot at 2026-09-07 06:26:01–06:26:02 UTC, followed by a matching persistent/base-Compose override check: `/opt/clubs-bot-stage`, project `clubs-bot-stage`, services `app`, `db`; owner `33468965282-1`, environment `stage`, revision `44497dcd28139cef865c3f98ac3f2c4a5afac636`, digest `ghcr.io/koteev-m/clubs_bot/app-bot@sha256:ddf5486e02835855178cc3b30bd2f22899335131e6dc388def20feac328016fe`. These are incident identities, not main/helper revision.
- State root is `/opt/clubs-bot-stage/.clubs-bot-release-state/stage`. Active checkpoint remains `migration_completed`; result `33468965282-1.result` records operation `start`, before/after `migration_completed`, `remote_failure`, `app_identity_mismatch`. Ledger is version 1/completed; outcome is version 1/succeeded with `migration_succeeded`. Exact identity and invocation correlation recompute successfully: `f8558094d562e0693cfa2d59d8b25b3ff09c4da505dd87eb6be25990db243762`. Historical `applied=4` was not independently recounted through SQL or logs.
- Retained `clubs-bot-migrate-33468965282-1` is exited, exit 0, project/service `clubs-bot-stage/app`, oneoff `True`, and matches candidate image reference/image ID. Candidate image revision matches the incident. No ordinary app container; DB running/healthy. Effective app port remains `127.0.0.1:18084 -> 8080`. Persistent and state overrides match recorded SHA-256 `8fd0020672029f430ab3e3d1dfd67ff434f6b11e853c5445a6d6e9f8997ada59`; base Compose has exactly one expected candidate image.
- Both existing lock files admitted nonblocking shared read locks during inspection. No additional active/finalizing state was observed; GitHub deploy queued/waiting/pending/in-progress counts are zero. This is a bounded observation, not permanent exclusion of another operator. No canonical helper status was executed as root.
- Retained helper `/tmp/clubs-bot-release-33468965282-1.sh`: regular non-symlink, one link, 138142 bytes, UID/GID 1000, mode 0644, SHA-256 `8d8321d325d6ca25f48bcfdd7d9fb0eeb6f80af9c26f136ea06953cf1c2b914e`; matches raw incident Git blob. Shared/state directories and records belong to UID 1000 with 0700/0600 modes. Observed ext4 backing fingerprints match binding version 3/mount version 2. Root observer is not evidence of deployment-principal identity or trusted status.
- Corrected helper at current HEAD: Git blob `d4741ff04e0ffc578157c607b885333464c251d5`, SHA-256 `5503333309d30a4401f8712b259b31cc4085b6793c8ac418453f23bff16188b1`; implementation commit `3ac426e0da6326795c4bf6d1de228b891652f3d9`, merged through #495. Incident-to-main diff changes only ordinary-app selection; binding/checkpoint/result/ledger/outcome formats are unchanged. Same-owner/revision/digest `resume start` is structurally compatible, subject to authoritative guards.
- GitHub read-only metadata: incident run `33468965282`, attempt 1, completed/failure; exact tag `deploy-stage-44497dc` resolves to incident revision. Stage matches DEC-037 reviewer/self-review/wait/bypass/main-only policy. Repository secrets: 0; stage secrets: 5; overlap: 0; `SSH_KNOWN_HOSTS` absent in both. Release Status runs: 0. No secret values were read.
- Blockers: independent host-key authentication/fingerprint evidence absent; pinned stage secret absent; deployment-principal trusted status absent; mutation authorization absent. Existing local known_hosts provided continuity only. These block execution, not the completed static preparation.
- Selected technical path for future review: preserve incident identity, ledger/outcome/container and retained helper; observe original incident through Release Status first, then execute a separately verified corrected implementation snapshot under the actual deployment principal, perform corrected read-only status, and only then exact `resume start`. The repository has no reviewed runner/procedure that binds those corrected execution bytes and principal to this existing incident while preserving the old status channel. Ordinary `quiesced-release.sh` uploads then runs the full release and cannot serve this purpose; Release Status intentionally verifies/executes incident bytes only. No new CLI or implementation is introduced here.
- Minimum missing mechanism: a bounded deployment-principal executor/procedure with pinned implementation Git-blob SHA-256, same verified snapshot for status/resume/reconciliation, exact incident inputs, protected-environment/concurrency/trust gates, fail-closed principal/path/state guards, preserved old helper, explicit one-shot authorization and acknowledgement-loss handling. It must not rerun migration, replace owner, start old image, repeat start from `candidate_start_begun`, or combine cleanup with start. The CLB-81 report specifies exact existing helper arguments and expected transitions; deployment transport/principal and this mechanism remain unproven.
- Checks: scoped source/diff/test-contract inspection; unchanged helper/test/CI artifacts since #495 and inherited successful post-merge CI reused; Bash syntax checks passed. Initial sandbox GitHub/SSH network failures were resolved by standard environment escalation. A local observer allowlist initially omitted `requested_operation` and stopped safely; corrected read-only inspection passed. An incorrect GitHub workflow filename returned 404; actual `deploy-ssh.yml` queries succeeded. No Gradle or full release suite was run; no general Markdown validator applies. Checkpoint diff/whitespace reviewed separately.
- Effects and permissions: only this local checkpoint changes. Read-only GitHub metadata and scoped SSH file/stat/hash/findmnt/Docker/Compose inspection, including transient shared locks; ordinary access/audit metadata may be produced by reads. No helper execution/upload/replacement, remote file writes, lifecycle, SQL/Redis/Flyway, secrets provisioning, dispatch, deployment, resume, recovery, cleanup, Git publication or global configuration changes. Historical product runtime claims remain dated snapshots, not current app availability. No unfinished remote mutation is claimed or authorized.
- One next step: separately authenticate the SSH host key for `178.20.209.5:22` through the independent provider/VNC control plane and verify its fingerprint for this exact host, closing the first unmet execution gate; do not provision secrets or dispatch as part of that step.

## Historical CLB-82 initial implementation: Stage Recovery — Corrected Helper Executor & Regression Tests

- Result: `CLB_82_EXECUTOR_LOCAL_DIFF_READY`. New card; no Goal, branch, commit, PR or worktree created. Starting and final local Git: `main`, HEAD `18606bed36bdda2c8024b0f93f6c01d16ccabac4`, one worktree, index clean. Expected inherited CLB-81 checkpoint delta `+25/-5` was read and preserved before CLB-82 additions; its evidence remains historical preparation, not execution. All 13 changed/new files remain unstaged/untracked for independent review.
- Scope under root `AGENTS.md`, `CONTRIBUTING.md`, release runbook and roadmap gates: repository-local executor, tests, necessary workflow/security-validator/quality-fixture wiring and operational documentation. Relevant operational acceptance IDs: `PSL-AC-29`, `PSL-AC-34`, `PSL-AC-35`, `PSL-AC-36`; no unresolved product decision blocks this implementation, no product/decision/source changes. `DEC-036`/`DEC-037` and the live execution gate order remain authoritative.
- Added separate manual stage workflow and bounded Python runner with inspect default, exact incident/implementation validation before secrets, protected deployment principal, strict pinned host trust, `payments-schema-stage` concurrency, exact-action/run-number authorization and rerun refusal. The helper is captured once from the pinned Git object and reused as immutable bytes for status, one resume start and one read-only resume-start reconciliation. Existing helper argv, release state formats, migration semantics and retained helper are unchanged. Shared pure temporary-root validator and canonical status grammar preserve old read-only behavior; old workflow still derives the incident helper hash.
- Local identity proof reconfirmed: incident-to-main helper diff changes only `current_compose_container_id()`; main source path mode `100644`, blob `d4741ff04e0ffc578157c607b885333464c251d5`, SHA-256 `5503333309d30a4401f8712b259b31cc4085b6793c8ac418453f23bff16188b1`, size `138833`. These are implementation identities, not the incident revision or actual principal identity.
- Verification: `./scripts/selfcheck-quality-gates.sh` passed with final `selfcheck: OK`; new corrected executor 22/22, old Release Status 80 methods/322 subtests, release-state 73/73, with no failures/errors/skips. Actual helper fixtures cover preserved migration/container/records, one start, competing locks, pre/post-start drift and acknowledgement loss. Syntax, workflow YAML/capability validators (22 visible workflows), quiesced-deployment validator, local documentation links and full diff/whitespace checks passed. Fresh `./gradlew --no-daemon --no-configuration-cache --no-build-cache --rerun-tasks --continue test detekt ktlintCheck` passed (112 executed tasks); `./gradlew --no-daemon --no-configuration-cache --no-build-cache test -PrunIT=true` passed (6 executed, 28 up-to-date), including local Testcontainers PostgreSQL.
- Initial verification failures: sandbox denied the Gradle cache lock; standard test escalation resolved it. A cache-enabled run restored stale CLB-19 ktlint output, so that evidence was rejected and unit/static checks rerun fresh. Fixture environment, extracted-validator locations and workflow inventory were corrected without weakening gates; final applicable suites passed. Evidence logs and the complete combined HEAD-to-local diff, including retained CLB-81 and new files without staging, are in `/private/tmp/clb82-evidence/`. No unfinished test or remote operation remains.
- Execution remains prohibited in this task. Independent host authentication, pinned stage `SSH_KNOWN_HOSTS`, independently verified protection/no-overlap metadata, original deployment-principal trusted Release Status result, separate corrected inspect permission and exact one-shot mutation authorization remain future gates. No actual SSH/VPS/provider/browser calls, secret-value reads/provisioning, workflow dispatch/rerun/cancel, deployment, server lifecycle/migration/recovery/cleanup, Git publication or global configuration changes occurred. Only synthetic local test resources and standard test caches may be written.
- One next step: independent review of the completed local implementation and full unstaged/untracked diff.


## Historical CLB-82 continuation: F1/F2 authority repair after first CLB-83

- Same card `CLB-82 — Stage Recovery — Corrected Helper Executor & Regression Tests`; no new card, Goal, subagent or worktree. Independent CLB-83 reviewed the prior local snapshot and found two P1 implementation defects: F1 lacked verified original Release Status evidence; F2 allowed another process to reuse authorization after an unacknowledged submission before a new remote result. This supersedes the initial readiness claim for review; no final acceptance or stage execution is asserted.
- Initial snapshot independently matched: `main`, HEAD `18606bed36bdda2c8024b0f93f6c01d16ccabac4`, one worktree, clean index, 13 modified/new files (six untracked), `+1182/-59`; full patch SHA-256 `091d14cfc64121be3f7dd5d9a054172fde8c333604ea144dd382b75dfee0f82c`; reviewer manifest `1bb42c4c9353a6179b3923e21c9a64f50dffe60bca2f1c6fcbbf0419fd6c0e96`; corrected runner `218ddf6afb650dc8a530b6fa07eb764319262f4e2c23acb1f9314d5442991040`. No foreign edits were found. CLB-81 evidence and inherited `+25/-5` remain preserved; original CLB-82/83 evidence files are untouched.
- Before edits, copied reviewer probes reproduced F1 (`--validate` returned 0/VALIDATED without prior evidence) and F2 (two independent CLI processes submitted twice; actual-helper probe showed starts 0→1, migrations=1). Copies redirected only evidence/fixture paths. New command/cwd/exit/hash records and logs are kept separately in `/private/tmp/clb82-authority-fix-5w73xxju/`.
- F1 repair: mandatory `prior_status=run_id:attempt:head_sha`; offline validation is explicitly distinct from verification. Main CLI reads fixed GitHub API endpoints, authenticates original workflow/revision/attempt/job and producer bytes, and checks one bounded canonical trusted result with exact incident/operation/principal provenance. Protected original status job emits only safe provenance after the existing SSH validation; retained incident helper hash and read-only server behavior remain intact. `actions: read` with the existing workflow token is the only added GitHub permission; no PAT/service or API writes. Old selector `resume_permitted=no` is accepted; corrected readiness and mutation authorization remain separate.
- F2 repair: a distinct fixed consumed record in the existing persistent stage root, atomic no-follow `O_EXCL` creation, mode 0600 and file/parent fsync before any resume submission. All processes/jobs/runners share this remote incident namespace. Existing/partial/malformed entries deny reuse; missing roots are never recreated, uncertain consumption denies resume, and cleanup does not remove the record. Consumed authority, attempted submission and durable successful start are distinct evidence. No migration/binding/checkpoint/result/ledger/outcome format or helper-byte change.
- Result: `CLB_82_AUTHORITY_FIX_LOCAL_DIFF_READY`, for focused CLB-83 re-review, not final acceptance. Scope remains `PSL-AC-29`, `PSL-AC-34`, `PSL-AC-35`, `PSL-AC-36`, under root AGENTS/CONTRIBUTING and roadmap gates; no blocking product decision or product-document change. Git remains `main` at the same HEAD, one worktree, clean index; 15 modified/new paths (seven untracked), of which 11 belong to this repair. All changes remain local.
- New verification: `./scripts/selfcheck-quality-gates.sh --ci-delegated-release-state` returned 0 / `selfcheck: OK`, including 31/31 executor tests (nine F1/F2 methods plus the retained 22), old Release Status 80 methods/322 subtests, strict diagnostic fixtures and the exact delegated release-state CI path. Final GitHub-environment isolation changes were separately checked through production CLI positive/negative F1 cases and a fresh F2 replay; syntax, YAML, workflow capability and quiesced-deployment validators returned 0. Commands, cwd, exit codes, before/after source hashes, phase hashes and logs are in the new evidence directory. No failed diagnostic or earlier snapshot is presented as a fresh final PASS.
- F2 measured result with valid F1 evidence and the actual helper: two independent CLI processes after SSH 255 before a new remote result give claim attempts=2, durable claims=1, resume submissions=1, starts=0, migrations=1; both exit 1, and the second stops at consumed/unknown authority. Concurrent successful callers give claims=1, submissions=1, starts=1, migrations=1. First successful execution preserves retained helper/container and ledger/outcome, checks `/ready` and `/health`, and prevents restart. Interruption after consumption, lost claim acknowledgement, write/fsync failure, changed run/temp context, missing storage and partial/malformed/unsafe entries deny submission.
- Verification failures were classified and resolved: the initial sandbox denied the Gradle cache lock, then standard local-test escalation succeeded; stage fixture migration-log cleanup required a narrowly scoped synthetic-owner allowance; the fake findmnt counter required atomic bookkeeping for concurrent status, without changing helper locks; an unsolicited loser status could contend with the winner and was removed. Producer failure injection was corrected to use the harness transport-failure mode. Corresponding regressions passed; no production guard or validator was weakened.
- Reused evidence is explicitly separate: prior CLB-82 fresh Gradle test/detekt/ktlint (112 executed), IT (6 executed/28 up-to-date, local PostgreSQL), and release-state 73/73 PASS at the same HEAD. `reused-evidence.json` records log SHA-256 and 1,111 unchanged HEAD file hashes, including backend/Gradle and helper/release-state sources; these unchanged suites were not repeated solely for a new report. Changed status/executor paths and their actual-helper interactions were rerun. Full and repair-only patches include untracked files without staging; CLB-81 and the initial CLB-82 body are preserved, and reverse-check/whitespace verification passes.
- Execution permissions remain local edits and isolated tests only. Independent host authentication, protected-environment metadata, pinned host key, actual original status run and separate exact execution authorization are still future gates. No real SSH/VPS/provider, secret-value read/provisioning, workflow dispatch/rerun/cancel, server Docker/DB/lifecycle or remote writes; no stage/add, commit, push, PR, branch/worktree/global-config change. Synthetic fixtures and their own cleanup are the only operational effects.
- One next step: continue CLB-83 for focused re-review of F1/F2 and the repair-only/full diff.

## Historical CLB-82 continuation: imports and root continuity after repeated CLB-83

- Same card, no new Goal/subagent/worktree. Root AGENTS.md, CONTRIBUTING.md, scoped roadmap/AS_BUILT/gap evidence and release runbook apply; operational IDs remain `PSL-AC-29`, `PSL-AC-34`, `PSL-AC-35`, `PSL-AC-36`, accepted `DEC-036`/`DEC-037`; no new product decision or product implementation. No additional skill applies.
- Re-review snapshot matched all 15 files (seven untracked), `+1897/-59`, clean index, one worktree, `main` / `18606bed36bdda2c8024b0f93f6c01d16ccabac4`; full patch `4ed0da86e9fe4b882448258c68c27c4391720ae3313785b40dde9d77d289afec`, canonical reviewer manifest `4987e300f5e257cac442b43067ed73e1a93ea9d762cc21ac381749b7a552900d`, runner `977e2d7855e346b8710f64d72c4559fe6aefbd9244d6c24be46263c90baae10c`. CLB-81 inherited evidence and all previous CLB-82/83 materials are preserved. New evidence only: `/private/tmp/clb82-import-root-fix-uzla8_pq/`.
- Before edits, copied reviewer probes reproduced all three defects with all 15 source hashes unchanged: forged producer owner accepted; remote Python cwd import returned two ACKs with zero durable claims and two resumes; root replacement produced two durable claims on different directories and two resumes. Both latter actual-helper probes had one start and one prior migration. Exit 0 of these drivers means reproduction, not repair.
- Import repair: all affected production Python invocations use `-I -S -B` before startup/imports; exact own source files are compiled without checkout `sys.path` or `.pyc`. Full five-file producer closure remains verified, checkout is exact workflow SHA, provenance v2 rejects the vulnerable producer/v1. Original incident helper/hash and canonical prior-status/incident/attempt/job/principal contract remain intact, including old selector `resume_permitted=no`. Fixtures cover cwd, PYTHONPATH, user site/startup, PYTHONHOME, unchecked dependency bytecode, symlink entrypoint neighbors and full dependency source mismatch; no poison is installed outside disposable fixtures.
- Result boundary: `BLOCKED_ROOT_BOUND_RESUME_CONTRACT`. The existing claim and resume still have the reviewed root substitution window; this is not an arbitrary storage rollback. The pinned helper accepts neither expected root identity nor inherited lock handoff, reopens state/locks by pathname, and an externally held exclusive lock prevents its nonblocking acquire. Releasing it or adding another stat restores a gap; advisory locks cannot prohibit rename. Safe continuity requires an explicitly scoped helper/state-access contract change or filesystem namespace isolation beyond current pinned-byte/access constraints. No such extension, fake approval flag, helper-byte edit or state-format change was made.
- Existing status fault injection used PYTHONPATH/sitecustomize and therefore became correctly inert under isolation. Its fixture now prepends the same fault hooks explicitly at a fake interpreter boundary, preserving production flags/argv, all assertions and the strict 80-method/322-subtest contract. This diagnostic failure requires a new selfcheck on the corrected fixture; the earlier run is not a PASS.
- Mandatory executable root/parent regression has no expectedFailure/skip exemption and is intended to keep delivery blocked. Existing positive controls and F1/F2 tests remain; new tests distinguish claim attempts, durable markers/root identities, submissions, starts and migrations. Final commands, exit codes, hashes and full/repair patches are recorded with this continuation's report; a failing root gate must not be reported as suite PASS.
- Backend/Gradle/IT and pinned release-helper scopes remain unchanged; prior fresh Gradle test/detekt/ktlint and IT evidence may be reused only after rechecking their source hashes. Changed Python/status/executor/validator paths require new runs. No server execution, GitHub write/dispatch, secret access, Git publication/index/branch/worktree mutation or global environment change is authorized or performed. Independent host authentication, protected stage evidence, pinned SSH_KNOWN_HOSTS, trusted original deployment-principal status and separate execution authority remain future gates, additional to this implementation blocker.
- Final frozen-source verification: `./scripts/selfcheck-quality-gates.sh --ci-delegated-release-state` completed with exit 1 solely at the required root/parent regression. Old status strict suite passed 80 methods / 322 runtime subtests; all 31 inherited executor methods and five other new methods passed (37 methods total, one root method with two failing subtests). Each failing root variant had two durable claims on distinct inode identities, two submissions, one start and one retained migration. Positive actual-helper control retained one claim/resume/start/migration; remote poison replay retained one claim/submission and zero starts after 255. Syntax/workflow/security validators and focused Python 3.11 checks passed. The final selfcheck before/after hashes match; only this outcome paragraph was added afterwards, with a separate documentation/diff check. `final-results.json`, `verification-index.json` and full/repair patches in the evidence directory bind commands/cwd/exits to final executable hashes; diagnostics and reused Gradle/IT evidence are labelled separately.
- One next step: continue the same CLB-83 for focused re-review of the import repair, retained root regression and the exact missing root/lock contract.

## Historical CLB-82 continuation: authorized bound-state contract

- Same `CLB-82 — Stage Recovery — Corrected Helper Executor & Regression Tests`; no new Goal/card/subagents/worktree. Latest independent verdict `CLB_83_IMPORT_REVIEW_ROOT_CONTRACT_READY` closed both import findings and left root/parent P2 open. User explicitly authorized only local additive helper path, fixed incident root-binding pin, descriptor-relative state/configuration, helper-owned locks, durable claim before separate resume and associated wiring/tests/docs. The old helper-freeze blocker is historical; no publication, server access, pin provision or execution authority was granted.
- Starting snapshot matched all 15 working paths (eight modified/seven untracked), `+2261/-69`, `main` / `18606bed36bdda2c8024b0f93f6c01d16ccabac4`, one worktree, clean index. Full patch `826223b1c3f00884dbbf8b40b42daed5aeb892d218a680da685057854c4af38a`; canonical manifest `b9907396addd1fef871c0afe9d6095938ba0dbac0401e816d1ae8ac492f8f286`. All inherited CLB-81/82/83 edits/evidence preserved; baseline including untracked and new evidence are separate in `/private/tmp/clb82-bound-state-n4xzrc8g/`.
- Added `corrected-start OWNER stage COMPOSE REVISION IMAGE PHASE`, with inspect/claim/resume-start/reconcile and private FD4 control. Each phase opens pinned ancestors/child directories/lock files, checks existing binding/state/migration evidence, owns application→operation locks and uses descriptor-relative reads/writes/finalization. No legacy recursive resume, bypass flag, bootstrap, migration, rollback or cleanup. Existing record schemas/incident identities and legacy CLI remain compatible.
- Protected configuration supplies `CLB82_APPROVED_IMPLEMENTATION` and `CLB82_AUTHORIZED_ROOT_BINDING`; no dispatch override or production values provisioned. Pin includes exact incident/implementation/principal, Compose identity, persistent backing, stable object dev/inodes and captured configuration hashes. Inspect can expose candidate binding for a separate decision; never adopts it. Authorization includes exact implementation and canonical pin digest. Claim durably persists consumed record plus token hash before a separate resume; only acknowledged creator has its private token. Lost ACK/signal/255/restart/new run cannot reclaim. B is rejected, restored A retains marker; finalization uses held directories even if public names change.
- Configuration coverage includes checked main YAML/managed overrides/`.env`, restricted file-expansion surface, rendered Compose model, explicit project/relative-path semantics, empty captured Docker client configuration and same-context health checks. An offline real Compose probe exposed duplicate dollar escaping and macOS FD reopen differences; duplicate escaping was fixed. macOS fixtures adapt captured bytes at fake Docker boundary; Linux sealed-memfd/proc behavior is explicitly unverified locally. No Engine/server is contacted. Full helper regression evidence must be new because helper bytes changed; prior Gradle/static/IT evidence is eligible only for unchanged backend hashes.
- Applicable root AGENTS/CONTRIBUTING and scoped roadmap/AS_BUILT/GAP evidence: PSL-AC-29/34/35/36; DEC-036/037 unchanged, no new blocking product decision or product-scope audit. Remaining LIVE gates: independent host authentication, protected stage configuration/main policy, pinned SSH_KNOWN_HOSTS, original trusted deployment-principal Release Status provenance v2, reviewed real implementation Git identity/root pin, and separate exact one-use execution authority. Historical UID1000/root observer is not principal proof. Workflow, pin and recovery remain undeployed/unexecuted.
- Local candidate result: `CLB_82_BOUND_STATE_LOCAL_DIFF_READY`, for the same CLB-83 focused review; no final acceptance. Final `./scripts/selfcheck-quality-gates.sh --ci-delegated-release-state` returned 0 / `selfcheck: OK`: 49/49 executor methods, retained strict read-only status 80 methods/322 subtests, workflow/security/structure fixtures and delegated wiring. Full changed-helper `python3 -B scripts/tests/test_quiesced_release_state.py --strict-ci` freshly passed 73/73 with no skips/errors. Python 3.11 selected six import/durability/positive controls and focused three concurrency checks returned 0. Commands/cwd/exits and exact loaded source hashes are in `/private/tmp/clb82-bound-state-n4xzrc8g/CLB82-bound-final-verification.json` and `verification-index.json`.
- New uncommitted implementation identity: `scripts/deploy/remote-compose-release.sh`, blob/100644, 174422 bytes, Git blob `fc09080ba4864133ca23ec5c777339b881094279`, SHA-256 `48bcbafde22b90dc3902cac0ba80754239964466ce612d11565dd1fdeb75e2ec`. No future commit is invented; former implementation hash is historical. Full/incremental patches include untracked files without staging; initial 15-path snapshot and CLB-81 delta remain preserved. Nine paths changed in this continuation; the helper is the only additional working path (16 total, seven untracked).
- Actual-helper fixtures: root/parent/full-copy B before claim are rejected; restored A has one durable claim/submission/start and the same one migration. A copied marker between claim/resume does not authorize B; one claim/submission, zero starts. Lost pre-result submission ACK yields one claim/submission, zero starts across independent CLI processes. First success verifies exact candidate, /ready, /health and durable result; migration records/container and retained helper remain intact. All poison, wrong token/pin, nested/lock swaps, captured configuration, finalizer, signal and write/fsync negative cases remain executable without skip/xfail.
- Development failures remain recorded, not presented as final PASS: initial raw fixture migration-log cleanup rejected its synthetic log; Compose capture diagnostics exposed double dollar escaping/macOS FD reopen behavior; poison fault hooks and short-write transport injection needed test-boundary repairs. An earlier complete run had one initial `STATUS_UNAVAILABLE` (expected one durable claim, actual zero); its cause was not established and did not recur in 30 parallel inspect calls, so it remains recorded as a transient verification limitation. Separately, a late competing claim can safely hold the lock before the winner's separate resume (one consumed claim/submission, zero starts); positive concurrency scheduling and a separate mandatory busy/restart regression now cover both outcomes. A cumulative-counter assertion and two mistyped Python 3.11 test selectors were corrected and rerun. Final entrypoint review also reproduced a public candidate exposing the synthetic SSH username and one remaining Linux-incompatible id-fixture shebang. Candidate logs now carry principal name_sha256/UID, while private binding validation remains exact; literal output cannot be adopted as a pin. The id fixture uses env -S and its actual Linux-style argv is exercised. No production lock/guard or test acceptance criterion was relaxed.
- Gradle test/detekt/ktlint and isolated PostgreSQL IT evidence are explicitly reused after verifying 1110 unchanged backend/build artifacts; fresh release-state evidence replaces the old helper PASS. Target Linux memfd/proc/mount execution remains unverified locally: native macOS FD/flock/fsync fixtures and real offline Compose 5.1.1 are the stated alternative, with Linux-style interpreter argv separately exercised. No Engine/server was contacted. Only local sources, evidence and disposable fixtures changed; no publication/index/ref/worktree mutation, real SSH/API write, secret read, pin/Environment provisioning or server lifecycle occurred.
- One next step: return this candidate and its full/incremental diff to the existing CLB-83 for focused re-review. All LIVE gates above remain open; no workflow publication, pin provision or stage recovery is asserted.

## Historical CLB-82: mechanical EOF follow-up

- CLB-83 returned `REVIEW_PASS_LOCAL_CANDIDATE` for full patch `8ff072a383b79e01657f009480a97393eaf48c5994d388fe78194302f32b881c`, with no blocking P0-P2 findings. Independent Linux evidence covers 14 distinct methods (3 + 11), not a full-suite rerun; see [acceptance report](/private/tmp/clb83-linux-regression-3c64kl0y/CLB83-acceptance-report.md). Historical `STATUS_UNAVAILABLE` remains unexplained and was not classified as a blocking defect of the current contract.
- P3 EOF normalized: only the extra final LF in `scripts/deploy/release_private_root.py` was removed (1578 -> 1577 bytes), retaining one terminating LF, preceding bytes, UTF-8, regular type and mode 0644. Syntax, AST equality without locations and the existing private-root bootstrap test passed. This EOF/checkpoint delta is mechanical, not a new implementation or an already accepted ChatGPT delta.
- Historical scope blocker (resolved below): `BLOCKED_STATUS_VALIDATOR_PIN_SCOPE`. The unchanged validator pins the previous private-root SHA at `scripts/validate-quiesced-deployment.sh:800-801`; its status-channel check passed before normalization and now exits 1 / `shared status dependency content changed`. Updating that pin requires a third repository path outside this continuation's permission; no hash check was weakened or old SHA substituted. New evidence and manifests: `/private/tmp/clb82-eof-252xdufu/`.
- Pin reconciliation: `CLB_82_EOF_PIN_RECONCILED_LOCAL_READY`. User authorized only the validator/checkpoint follow-up; only the private-root expected SHA changed to the independently verified `250d359d114779ddcc12c38bc64dc7015d5679f0ffce12a859f007810726cdba`. The 1577-byte EOF-normalized dependency is unchanged. Bash syntax and status-channel validation passed; the disposable fixture accepted normalized bytes (exit 0) and rejected the former 1578-byte version (exit 1, exact content mismatch). `BLOCKED_STATUS_VALIDATOR_PIN_SCOPE` is resolved without changing guards, other pins or behavior. Prior AST/bootstrap evidence remains applicable; full suites were not rerun. New evidence: `/private/tmp/clb82-eof-pin-uo5f5e3x/`. This mechanical delta still awaits ChatGPT comparison with the accepted CLB-83 candidate.
- Same main/HEAD `18606bed36bdda2c8024b0f93f6c01d16ccabac4`, one worktree and clean index; no new card, Goal, subagents or worktree. Publication and LIVE execution were neither performed nor authorized; all existing execution gates remain. One next step: pass this mechanical delta and new manifest to ChatGPT for comparison with the accepted candidate, before a separate publication decision.

## Historical CLB-82: fixture portability correction

- Local preflight confirmed `codex/clb82-bound-state-executor`, HEAD/upstream `82b2ecba3a1e121448de3c82d2b81ef95c5b3cdd`, tree `12b1877e7e9869f16d1fde7c13790a4223e15c72`, one worktree, clean index/worktree and no active Git operation. PR #497 OPEN/Draft is the CLB-84 handoff, not a new API check. Same card, no new Goal/branch/worktree/subagents. Root AGENTS/CONTRIBUTING apply; operational PSL-AC-29/34/35/36 and accepted DEC-036/037 are unchanged.
- Hosted Lint run `34263538121`, attempt 1, job `102187142002` failed before any executor method: hardcoded `/private/tmp` was absent on Ubuntu. The retained local log and an actual Linux run of the original test bytes reproduced ENOENT with zero methods; no missing directory was created to bypass it.
- Test-only correction: select the existing `tempfile.gettempdir()` root, resolve aliases and reject checkout-contained roots before Git fixture creation/copying. Both disposable Git fixtures use this check. Three fresh-process regressions cover default/custom/symlink roots, absent macOS parent, checkout rejection, 0700 permissions, uniqueness and cleanup. Existing authoritative-state fixtures and all 49 earlier methods remain; no global tempfile setting changed.
- Final executable bytes passed 52/52 methods on macOS/Python 3.13.2 (4280.149 s) and Ubuntu 24.04 aarch64/Python 3.12.3 (1919.935 s), each with zero failures/errors/skips. `./scripts/selfcheck-quality-gates.sh --ci-delegated-release-state` passed (4999.990 s), including its own 52-method executor run and strict read-only status 80 methods/322 runtime subtests. Syntax, bound-structure, workflow-capability and status-channel validators passed.
- Preserved setup failures: the new cleanup test initially encountered Git's macOS `xcrun_db` cache; cleanup now verifies the owned fixture paths and outer directory. The first Linux full run had three subtest failures in the original producer method because unset RUNNER_TEMP selected world-writable `/tmp`; the existing guard correctly returned LOCAL_FAILURE before SSH. With the harness's supported RUNNER_TEMP `/work/runner-temp` (0700), that method and the full suite passed without code/guard changes or moving authoritative state. The first sandboxed selfcheck stopped on a Gradle lockfile permission; its approved rerun passed.
- Gradle test/detekt/ktlint and isolated IT evidence is reused after matching 1110 backend/build hashes; prior strict release-state 73/73 is reused after matching helper, legacy runner and suite bytes. These are not new runs. The opt-in live GHCR test remains unexecuted; hosted CI was not rerun. All runtime sources, pins, workflows, validators and security policy are unchanged; prior CLB-81/82/83 evidence and LIVE gates remain.
- Evidence: `/private/tmp/clb82-fixture-portability-0cpwmm33/` contains commands/cwd/exits, before/after source hashes, logs and the final diff/manifest. Linux used isolated containers without network, credentials or Docker socket; owned containers/volumes/image were removed. Only the test file and this checkpoint remain unstaged/uncommitted. No publication, PR/workflow action, server/DB access, provisioning or recovery was performed or authorized. Next step: review this local fixture correction before publication.

## Historical CLB-82: local Lint timeout correction

- Preflight: `codex/clb82-bound-state-executor`, HEAD/upstream `502c229abbef6fe4b6cfc90321383381c995a1c7`, one worktree, clean index/worktree, no active Git operation. Same card; no new Goal, branch, worktree or subagents.
- Confirmed hosted evidence for that published revision: Lint run `34306174606`, attempt 1, job `102323220424` exceeded `30m0s`. Seven executor methods completed without a full summary; subsequent detekt/ktlint steps were skipped. This is a budget failure, not a new assertion failure or the former ENOENT. Separate release-state job `102323220161` passed 73/73 (1602.880 s), per the CLB-84 handoff.
- User authorized only local lint timeout `30 -> 120`, its exact selfcheck expectation/fixtures and this checkpoint. Release-state remains `50`; both jobs, steps, delegation, concurrency, permissions and production/security behavior are unchanged. The 120-minute cap is neither a duration forecast nor a hosted PASS guarantee.
- Local checks passed: Bash syntax, workflow YAML/capability validators (22 workflows), and the actual contract/fixture block extracted byte-for-byte to a temporary launcher (5.246 s). All 31 prior negative fixtures plus four lint-timeout cases passed; a disposable `120/50` workflow was accepted. Lint `30`, `119`, `121` and missing timeout were rejected specifically by the lint-timeout guard; changed/missing release-state timeout was rejected by its exact-50 guard. Parsed YAML comparison found only `jobs.lint.timeout-minutes` changed.
- Full executor/Linux/Gradle/IT/selfcheck suites were not rerun for this configuration delta. Prior fixture-portability and backend/release-state evidence applies only to unchanged inputs; changed contract checks above are new. No new hosted run occurred. Historical `STATUS_UNAVAILABLE` and all LIVE execution gates remain unchanged.
- Evidence: `/private/tmp/clb82-lint-timeout-9qc9q0ds/` records commands/cwd/exits, fixture diagnostics, hashes, full-index patch and final status. Only these three authorized paths remain unstaged/uncommitted. No publication, workflow/GitHub settings action, server access or provisioning was performed or authorized. Next step: pass the local diff to ChatGPT for targeted review before a separate publication decision.

## Historical CLB-84: Git integration complete; post-merge security failed

- PR #497 merged at `1605c9bc96343f4bd14b5e5a7a346f5860d696e0`, parents `18606bed36bdda2c8024b0f93f6c01d16ccabac4` and `f30e0cf500070c5f1e1d573d3cafa62ecb26e63b`, tree `fcaedfae590d5db14822cd06ee95ccbad9a53ab1`. CLB-85 preflight corroborated local main/cached origin/main/live main, one worktree, clean index/worktree and no active Git operation. Former feature branch was absent; no merge/cleanup action was repeated.
- One read-only post-merge snapshot on 2026-09-09 found all 15 push workflows completed, attempt 1: 13 success; Security Scan `34319797410` and Docker Publish `34319797408` failure. Saved CLB-84 reports identify `io.netty:netty-handler:4.2.16.Final`, `CVE-2026-75595`, CRITICAL, in JVM runtime and image. The version was already in PR #497's base; it is not attributed to the executor.
- Published image `sha256:58be9083a136de33589eeeb99be21ad8567b27f15ee8850229f44c77c8815622` failed its security gate. It is unchanged, not a deploy/recovery candidate, and is not repaired by the following local work.

## Historical CLB-85: local Netty patch verified

- Result: `CLB_85_NETTY_PATCH_LOCAL_DIFF_READY`. New bounded card; no Goal, subagents or new worktree. Branch `codex/fix-netty-cve-2026-75595`, HEAD `1605c9bc96343f4bd14b5e5a7a346f5860d696e0`, clean index and exactly three unstaged paths: version catalog, verification metadata and this checkpoint. No blocking product decision; no product requirement changes. Runtime compatibility evidence supports existing `PSL-AC-29/34/35/36`; accepted DEC-036/037 and LIVE gates remain unchanged.
- Minimal repair: Netty BOM `4.2.16.Final -> 4.2.17.Final`; 30 SHA-256 entries across 16 new Netty components, individually matched to published Maven Central `.sha256` files before trusting them. Existing metadata/configuration is preserved, strict verification remains enabled, and no dependency lock or additional exact Netty constraint needed updating. Official [Netty advisory](https://github.com/netty/netty/security/advisories/GHSA-c4c3-7fpv-j4q5) confirms affected 4.2.0–4.2.16 and fixed 4.2.17 (also 4.1.137); the [release](https://github.com/netty/netty/releases/tag/netty-4.2.17.Final) and configured Maven Central artifacts were available.
- Before/after strict `dependencyInsight` proves BOM selection, including Ktor's 4.2.6 requests resolving to 4.2.17. No group-wide force was added; tcnative retains its separate BOM version and is absent from the resolved runtime. Exact Security Scan Gradle command passed after `clean`: 7 JVM projects, 95 direct/555 transitive entries, 640 resolved-module entries and 479 artifacts. Rebuilt installDist contains 130 JARs, including 14 Netty 4.2.17 JARs with matching Maven Central hashes and embedded Maven identities; no 4.2.16 residue. Comparing old hosted and new local Java inventory finds exactly those 14 upgrades and no unrelated package changes.
- Fresh compatibility checks: `clean test detekt ktlintCheck` with strict verification/no configuration or build cache passed (119 actionable tasks, 112 executed; 1157 tests, 0 failures/errors, 1 existing disabled GuestFlowStartTest). `test -PrunIT=true` with the same strict/cache boundary passed (34 tasks, 6 executed; 1303 tests, 0 failures/errors, the same skip), including isolated PostgreSQL and the full JVM process-restart E2E. No new application behavior or uncovered dependency-contract assertion required source/test edits. Executor/root audits were not repeated; unchanged release inputs and the successful exact-merge Lint result remain historical evidence, not tests of the new runtime.
- Local Linux/arm64 candidate built with the unchanged Dockerfile: `clubs-bot:clb85-netty-4.2.17-local`, actual image ID `sha256:892bd0247014c4ce98f6e69a219e48e0af78dfbdfd2d9f9b1fbc4e64bd05d870`. Labels identify uncommitted Netty bytes and runtime patch SHA-256 `ff17ffaf07e7ac2fabfbfea46253835d12810ebe0b47124e8a2b68c15cbe894e`; this is not a clean-main image. Extracted `/opt/app` contains 130 JARs and the same 14 trusted Netty artifacts. Isolated image startup smoke passed actual HTTP `/ready` and `/health` (200), using an internal Docker network, synthetic credentials and disposable PostgreSQL; owned containers/volumes/network were removed.
- Trivy 0.69.3 was verified against official release checksums. Fresh task-local vulnerability DB v2 updated `2026-09-09T07:06:00.099209771Z` and Java DB v1 updated `2026-09-09T01:11:59.619689416Z`. JVM scan at 08:03:34 UTC and exact-ID image scan at 08:06:31 UTC each passed HIGH/CRITICAL, exit-code 1 contract with actual exit 0 and zero blocking results. Both inventories prove `netty-handler@4.2.17.Final`, `AnalyzedBy=jar`, 127 Java packages/125 coupled archives; image also covers 136 OS packages and the existing secret analyzer. CVE-2026-75595 is absent. Nonblocking counts: JVM 5 MEDIUM/3 LOW; image total 111 MEDIUM/30 LOW. No suppression, VEX, threshold, analyzer, workflow or budget change.
- Resolved verification failures are retained: sandbox Gradle-cache/Docker access required ordinary approvals; first image build hit Docker Hub TLS handshake timeout before application build, then succeeded after fetching the same frontend. Direct extraction encountered read-only image directory modes; tar extraction changed only local evidence-copy directory permissions. Temporary smoke harness first mixed a platform warning into stdout container ID, then assumed an unavailable host port on an internal network; separating stderr and using container-local HTTP probes resolved both without application changes. Local amd64 app image and new hosted CI remain unverified; old hosted PASS is not reused for dependency compatibility.
- Evidence: `/private/tmp/clb85-netty-qrkem3no/` contains trusted-source checksums, command/cwd/exit/time records, inventories/SARIF, test XML/counts, runtime/image manifests, complete final patch and hashes. Final diff/whitespace, scope, metadata preservation and local checkpoint links passed; no general documentation validator applies. Only source diff, local candidate image, build/test/scan caches and evidence remain; no unfinished mutation or test remains.
- No add/commit/push/PR/merge, workflow cancel/rerun/dispatch, publishing/signing, remote image changes, settings/secrets/pins, SSH/provider/server/real-data access, deployment, migration on shared environments, rollback/resume/recovery or global-config edits occurred. Old incident owner/revision/digest and runtime pins are unchanged. Independent host trust, protected stage configuration, pinned SSH_KNOWN_HOSTS, trusted original deployment-principal status, reviewed implementation/root pin and separate exact execution authority remain LIVE prerequisites.
- One next step: hand the local repair and evidence to ChatGPT for review before publication; stop after local verification.

## Historical CLB-86: host-trust exception documentation

- Result: `CLB_86_HOST_TRUST_DOCS_REPAIRED`. No Goal, branch, worktree or subagents. Direct user decision accepted 2026-09-09 is recorded as `DEC-038`: only `koteev-m/clubs_bot` / `stage` / `178.20.209.5:22` / `ssh-ed25519` / `SHA256:Li2AIDm9/OG8CHWQw16qhDfzbRM7E9uLNjPeKOZ9ST0` may use the retained key as its trust basis instead of a separate provider/VNC prerequisite.
- Evidence is deliberately bounded: CLB-86 had the existing local Ed25519 `known_hosts` entry; the user then supplied user-operated SSH continuity output at `2026-09-09T18:01:24Z` for `afraid-amber.ptr.network`, user `root`, with the same Ed25519 fingerprint. It is not independent provider evidence, proof of original key provenance or a fresh separate handshake-algorithm verification.
- Scope failure remains fail-closed: RSA/ECDSA, another Ed25519 key, host, port or environment, an absent key, fingerprint mismatch or changed endpoint does not inherit this exception and cannot update trust automatically. Strict checking remains mandatory; no `accept-new`, disabled checking, keyscan or fallback is accepted.
- `DEC-037` live stage policy, secret-scope checks, protected deployment principal, implementation/root pins, incident owner/revision/digest, migration evidence, pin provisioning/verification, manual status dispatch and separate one-use execution authority remain distinct LIVE gates. The decision proves neither a provisioned pin, successful status, healthy stage nor any deployment/recovery authority; root observer is not the deployment principal.
- Repair records the roadmap gate order explicitly: live `DEC-037` application and independent verification precede establishment and endpoint binding of the host-trust basis. `DEC-038` has no undefined option label; product README calls it the eighteenth accepted record and a separate operational security/governance decision.
- Local scope is only the decision register, roadmap, release runbook, this checkpoint and product-readme count/reconciliation. No code/workflow/test/configuration/known-host change, provider/browser/SSH operation, Git/GitHub mutation, secret/pin provisioning, dispatch, deployment, recovery or Google-journal write occurred.
- One next step: hand the local documentation diff to ChatGPT for review.

## Historical CLB-90 continuation: prior-status v3 local repair

- Same CLB-90 card; no Goal, subagents, branch or worktree created. Starting `main`/cached `origin/main`/HEAD: `3f8a5d978ff5d0d17f0d57736ef819376895a13c`, tree `351dcb51bce88ba5df8487aad385d9a41938e72a`, one worktree, clean index/worktree/untracked. Live main equality was established for the earlier dispatch, not reasserted by this local-only continuation.
- Historical CLB-90 dispatch: one authorized Release Status run `34437951351`, attempt 1, same implementation SHA, `workflow_dispatch` from main, created `2026-09-10T04:38:19Z`, completed/success `04:43:40Z`. Exact stage approval occurred; five-minute timer was respected. Fresh DEC-037 and DEC-038 retained fingerprint/payload hash/pin metadata checks passed; repository/stage secret counts `0/6`, overlap `0`. These observations do not grant further dispatch or runtime authority.
- Historical channel verdict `CLB_90_RELEASE_STATUS_TRUSTED`: owner/revision/digest matches yes; `checkpoint=migration_completed`, `migration_evidence=present`, `app_state=ambiguous`, `operation_result=unavailable` for requested `resume-start`, abort/resume permissions no, failure category none. Ordinary app absence and DB health remain earlier observer evidence; candidate start was not proved. Run is historical trusted observation only, not usable execution-authority prior status.
- Confirmed defect `CLB_90_PRIOR_STATUS_LOG_MASKING_DEFECT_CONFIRMED`: v2 emitted raw image digest; GitHub masked persisted log content; the consumer's literal comparison failed. The old run also lacks the required original `start/remote_failure` result. Neither issue is repaired by accepting or reconstructing v2.
- Local repair: provenance v3 removes raw digest/hash authority and computes strict boolean `exact_incident` from actual inputs against one immutable contract shared by producer, independent verifier and corrected executor. Only the exact accepted stage/tag/owner/revision/digest, original `start` and retained helper hash attest true. Other valid generic status requests remain successful with false attestation. Consumer requires authenticated producer chain/run/attempt/jobs/step, its own exact incident tuple, one strict v3 record, principal/path binding and canonical trusted `migration_completed/present/remote_failure`; no v2 fallback. Claim/replay/one-use/helper/server state logic and workflow privileges are unchanged.
- Scope: existing operational IDs `PSL-AC-29/34/35/36`; no blocking product decision, no change to product requirements or DEC-036/037/038. Allowed only local deploy/evidence code, regression tests and affected operational docs. New dispatch/approval, credentials/settings/secrets changes, server access/runtime actions and publication remain prohibited. Corrective `requested_operation=start` dispatch is blocked until the new contract is reviewed/merged and separately authorized after fresh gates.
- Completed local checks: focused `V3EvidenceTest` 9/9 PASS (16.325 s); full read-only strict suite 80 methods/322 subtests PASS, all non-pass counters zero (305.926 s); full quiesced-deployment validator, workflow YAML/capability validators (22 workflows), changed Python source compilation, operational-document links and diff whitespace PASS. Required `./gradlew test` initially could not open its sandboxed Gradle cache lock; the same command with ordinary cache access completed successfully in 1m 5s (34 tasks: 2 executed, 4 from cache, 28 up-to-date). No application-code change or fresh-all-Gradle claim.
- Final local result: `CLB_90_PRIOR_STATUS_V3_LOCAL_PATCH_READY`. Full `python3 -B scripts/tests/test_corrected_stage_release.py` completed 61/61 PASS, exit 0, 4317.182 s, without failures/errors/skips: all 52 previous tests plus 9 v3 tests. This covers actual isolated producer -> simulated persisted GitHub masking -> verifier, negative/generic attestation, strict types/version/duplicates, independent consumer tuple, run/job/source authentication, canonical trust/state/principal/path guards and unchanged authorization/claim/replay/root protections. Transport and Engine are synthetic; this is not stage execution evidence.
- Final repository boundary: same `main`/HEAD/cached `origin/main` and HEAD tree, clean index, five intended unstaged files (producer, corrected executor contract alias, tests, runbook, checkpoint), no new worktree or untracked fixture residue. No unfinished test or remote operation. Evidence logs and review patch/manifest: `/private/tmp/clb90-v3-local-evidence/`. Hosted v3 log persistence, native Linux CI and a usable v3 prior run remain unverified; no new dispatch is authorized. This local continuation performed zero dispatches, GitHub external mutations, server/runtime mutations or publication; only local code/docs, disposable test resources and standard caches changed.
- One next step: ChatGPT review of the local patch before publication.
