# Решения пользователя

Здесь только выборы, которые нельзя вывести из source или принять по рекомендации аудитора. Decision record может иметь статус `DECISION_REQUIRED` или `ACCEPTED_DECISION`. `ACCEPTED_DECISION` возможен только после прямого решения пользователя; рекомендация агента не считается принятием. Рекомендованный default — самый простой способ снять зависимость, а не автоматически выбранный вариант.

## `DEC-001` — публичное имя продукта

- **Context:** одно имя нужно для `/start`, `/app`, документации и staff communications.
- **Source tension:** source использует `Telegram Club OS`.
- **Code tension:** `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:345-346` использует `Night Concierge`, static Mini App — «Куда пойдём?».
- **Options:** (A) Night Concierge; (B) Telegram Club OS; (C) новое публичное имя + внутреннее platform name.
- **Recommendation:** `Night Concierge` как guest-facing name, `Telegram Club OS` как внутреннее описание платформы.
- **Consequences:** A/C требуют зафиксировать, где показывается platform name; B требует заменить текущие runtime copy в отдельной задаче.
- **Depends on:** none.
- **Blocks:** `DEC-002`, `DEC-007`.
- **Status:** `DECISION_REQUIRED`.

## `DEC-002` — публичное имя AI assistant

- **Context:** source называет помощника iBota, но runtime assistant отсутствует.
- **Source tension:** iBota — сквозной branded entry.
- **Code tension:** нет существующего имени/handler/component, которое можно считать текущим контрактом.
- **Options:** (A) iBota; (B) нейтральное «Помощник»; (C) другое имя.
- **Recommendation:** в первой AI-capable версии UI label «Помощник», iBota оставить working name до brand review.
- **Consequences:** выбор влияет на commands, buttons, analytics events и public communication; не влияет на первый non-AI slice.
- **Depends on:** `DEC-001`.
- **Blocks:** `DEC-016`.
- **Status:** `DECISION_REQUIRED`.

## `DEC-003` — один клуб или сеть в MVP

**Уточнение от 2026-10-27 (принято владельцем):** DEC-040/041 уточняют границу: один реальный operational pilot не означает «один Telegram-аккаунт — один клуб». Минимальный клиентский кабинет, отдельные заявки и явный выбор разрешённого клуба приняты как следующий связанный outcome; полный мастер и аналитика сети по-прежнему вне ближайшего scope. Исторические исключения Private Support Loop не расширяются.

- **Context:** data/RBAC уже multi-club, но первый end-to-end product flow не собран.
- **Source tension:** source описывает сеть и Owner comparisons.
- **Code tension:** club entity/scope есть; network analytics/onboarding отсутствуют.
- **Options:** (A) один реальный клуб поверх multi-club data model; (B) несколько клубов с первого usable release.
- **Recommendation:** один клуб operationally, не удаляя `clubId`/scope из модели.
- **Selected option:** A.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Первый usable release запускается операционно для одного реального пилотного клуба.
  - Multi-club data model сохраняется.
  - `clubId` сохраняется.
  - `CLUB/GLOBAL scope` сохраняется в архитектуре.
  - Network analytics не входят в первый release.
  - Полноценный multi-club onboarding не входит в первый release.
  - Межклубный UX не входит в первый release.
  - Конкретный пилотный клуб выбирается configuration/data.
  - Пилотный клуб не зашивается в product architecture или code.
- **Consequences:** первый release ограничен одним configuration/data-selected клубом, при этом multi-club model, `clubId` и `CLUB/GLOBAL scope` остаются target architecture; network analytics, полноценный multi-club onboarding и межклубный UX отложены за границу первого release.
- **Depends on:** none.
- **Blocks:** `DEC-004`, `DEC-006`, `DEC-007`, `DEC-008`, `DEC-024`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-004` — MVP role set

**Текущее уточнение 2026-11-10:** основной catalogue содержит восемь ролей с одним
Владельцем бизнеса. [Прямо принятое решение](#role-model-20261110-decision)
заменяет противоречащие названия/обязанности ниже; прежние даты и acceptance сохраняются.

**AMEND 2026-11-09, принято владельцем:** прежний целевой набор ниже сохраняется
как история. Актуальные девять ролей, обязанности и границы безопасного перехода
заданы в [датированном уточнении](#owner-manager-model-decision) и
[PRODUCT_SPEC §29.17](PRODUCT_SPEC.md#owner-manager-model). Принятие не меняет
техническую матрицу staff от 2026-11-08 и не выполняет миграцию пользователей.

- **Context:** source role catalogue шире текущего enum.
- **Source tension:** отдельные Host, floor manager, club manager, admin, finance manager, DJ, global promoter, Owner.
- **Code tension:** `Role` содержит OWNER, GLOBAL_ADMIN, HEAD_MANAGER, CLUB_ADMIN, MANAGER, ENTRY_MANAGER, PROMOTER, GUEST.
- **Options:** (A) Guest + Host + club manager/admin + Owner; (B) все source roles; (C) Guest-only first slice с staff API вне slice.
- **Recommendation:** для первого operational slice Guest, ENTRY_MANAGER, MANAGER/CLUB_ADMIN и OWNER; finance/DJ/promoter additions — следующими capability slices.
- **Selected option:** A.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Роли первого usable release:
    - Гость;
    - Host / Менеджер входа;
    - Менеджер клуба;
    - Админ клуба;
    - Владелец / Owner.
  - Менеджер зала сохраняется как target role distinction, но его системное соответствие определяется `DEC-005`.
  - Промоутер, Финансовый менеджер и DJ остаются в target role model, но не входят в первый release.
  - Главный админ и Главный менеджер сети остаются в target role model, но не входят в первый release.
  - Исключение роли из первого release не означает удаление из продукта.
  - Это решение не определяет permission matrix самостоятельно.
- **Consequences:** первый release использует bounded role set; остальные source/target roles сохраняются для последующих capability slices, а permission matrix и временное системное соответствие Менеджера зала определяются отдельно.
- **Depends on:** `DEC-003`.
- **Blocks:** `DEC-005`, `DEC-006`, `DEC-012`, `DEC-014`, `DEC-021`, `DEC-023`, `DEC-025`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-005` — различия Host, entrance manager, floor manager, club manager и admin

**Текущее уточнение 2026-11-10:** [восемь ролей и delegated configuration](#role-model-20261110-decision)
задают target hierarchy. Технический mapping ниже — исторический; роли и grants
не переименовываются, а issuer/grant-writer переход требует отдельного контракта.

**AMEND 2026-11-09, принято владельцем:** целевые обязанности разделены между
Менеджером (включая столы), Менеджером входа и Управляющим клуба; отдельного Host
в основном target catalogue больше нет. [Новое уточнение](#owner-manager-model-decision)
заменяет только противоречащие target names/duties. Исторические `ENTRY_MANAGER`,
`MANAGER`, `CLUB_ADMIN`, legacy assignments и GLOBAL semantics сохраняются до
отдельной безопасной миграции; никакого механического соответствия новой роли
одному старому пакету не установлено.

**Уточнение от 2026-10-27 (принято владельцем):** DEC-040 сохраняет исторические GLOBAL назначения и их legacy semantics; новый клиент не получает Role.OWNER/GLOBAL. Пользователь, клиент и клуб различны; членство клиента не выдаёт сотруднику права на все его клубы. Новые клубные действия требуют клиентской принадлежности, конкретного club scope и explicit permission; platform-owner identity остаётся отдельной authority по DEC-039.

- **Context:** source различает роли, current enum частично объединяет.
- **Source tension:** у входа, зала, клуба и admin разные operational responsibilities.
- **Code tension:** ENTRY_MANAGER и MANAGER есть; floor/club manager distinction не выражен, CLUB_ADMIN смешивает operation/config.
- **Options:** (A) пять отдельных ролей; (B) Host=ENTRY_MANAGER, floor+club=MANAGER, admin отдельно; (C) capability permissions без жёстких role names.
- **Recommendation:** B для MVP, с явной permission matrix и миграционным путём к C.
- **Selected option:** B.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Гость → `GUEST`.
  - Host / Менеджер входа → `ENTRY_MANAGER`.
  - Менеджер зала и Менеджер клуба временно объединяются в `MANAGER`.
  - Админ клуба → `CLUB_ADMIN`.
  - Владелец → `OWNER`.
  - `ENTRY_MANAGER`, `MANAGER` и `CLUB_ADMIN` работают только в CLUB scope.
  - `OWNER` сохраняет GLOBAL scope.
  - В pilot release `OWNER` фактически видит один настроенный клуб, но архитектурный GLOBAL scope не удаляется.
  - Отдельная системная роль Менеджера зала в первом release не создаётся.
  - Target distinction Менеджера зала сохраняется для будущего capability-based RBAC.
  - Полномочия определяются сочетанием role + scope + explicit permission.
  - Название роли само по себе не предоставляет все операции соседних или старших ролей.
  - Критические действия требуют confirmation и audit.
  - `GLOBAL_ADMIN`, `HEAD_MANAGER` и `PROMOTER` не удаляются из existing model.
  - `GLOBAL_ADMIN`, `HEAD_MANAGER` и `PROMOTER` не входят в новые onboarding/navigation flows первого release.
  - Право на support inbox/reply определяется `DEC-025`.
- **Consequences:** первый release переиспользует существующие system roles с явными scope и permission boundaries; отдельный floor-manager system role и capability-based RBAC остаются будущей эволюцией, а legacy roles не получают новые onboarding/navigation flows автоматически.
- **Depends on:** `DEC-004`.
- **Blocks:** `DEC-012`, `DEC-021`, `DEC-023`, `DEC-025`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-006` — GLOBAL promoter model

**ACCEPTED_DECISION, уточнение 2026-11-10:** одна роль Промоутер, явные назначения
в конкретные клубы той же сети и отдельное разрешение бронирования. Промоутер видит
свои брони/допустимые статусы назначенных клубов. Ни общий client, ни название роли
не открывают остальные клубы, чужие брони/списки, вход, посадку, staff или финансы.
[Полный принятый boundary и оставшиеся вопросы](#role-model-20261110-decision).
Правила указания источника менеджером и его аудита приняты в [§29.25](PRODUCT_SPEC.md#stage-guest-access-manager-booking-20261130).
Это принятое scope-направление, не выбор production permission codes, cross-club
analytics/quotas или готовая миграция. Следующие options/recommendation сохраняют
историческое состояние до принятия.

- **Context:** source прямо называет промоутера глобальным.
- **Source tension:** глобальный promoter может работать с несколькими клубами.
- **Code tension:** global roles — Owner/Global Admin/Head Manager; promoter access обычно club assignment.
- **Options:** (A) PROMOTER всегда GLOBAL; (B) promoter имеет список CLUB assignments; (C) отдельные GLOBAL_PROMOTER и CLUB_PROMOTER.
- **Recommendation:** B — одна роль PROMOTER + явные assignments к одному/нескольким клубам.
- **Consequences:** A расширяет доступ слишком широко; C увеличивает role catalogue; B требует определить cross-club analytics/quotas.
- **Depends on:** `DEC-003`, `DEC-004`.
- **Blocks:** `DEC-024`.
- **Historical status before 2026-11-10:** `DECISION_REQUIRED`.
- **Status:** `ACCEPTED_DECISION`; принято владельцем 2026-11-10 в указанной границе.

## `DEC-007` — canonical guest home/navigation

**Уточнение от 2026-10-27 (принято владельцем):** DEC-040/042 уточняют «Клубы»: целевой guest entry открывает конкретный клуб либо разрешённую витрину одной сети/клиента. С 30.11.2026 общий бот также открывает витрину опубликованных клубов разных клиентов ([§29.26](PRODUCT_SPEC.md#platform-public-guest-catalogue)). Нынешний guest fallback не отключается; wiring/RBAC/smoke gates сохраняются. Название клиентского кабинета «Мои клубы» принято отдельно от pending public brand в DEC-001.

**Уточнение от 2026-12-04.** По запросу владельца обычный гостевой вход общего
бота и `gc_catalog` открывают каталог независимо от количества клубов.
Прямая ссылка клуба и ссылка сети сохраняют свою цель. Переход в общий
каталог внутри Mini App доступен по серверной аудитории.
[§29.26](PRODUCT_SPEC.md#platform-public-guest-catalogue)

- **Context:** served `/app` — catalogue; React source — другой guest shell; source задаёт восемь sections.
- **Source tension:** Clubs/Calendar/Tables/My bookings/Pass/My nights/Music/Questions + iBota.
- **Code tension:** static page имеет filters/list/events; React имеет пять tabs и не является canonical.
- **Options:** (A) static catalogue как home с постепенным deep-link flow; (B) React shell как canonical; (C) новый minimal shell.
- **Recommendation:** C, но не делать canonical shell prerequisite первого support slice: сохранить видимый `/start → private /ask` после добавления idempotent minimal user provisioning, а role-aware guest shell вводить только вместе с выбранным shell-based outcome.
- **Selected option:** C.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Будущий canonical guest home создаётся как новый minimal role-aware shell.
  - Target information architecture сохраняет:
    - Клубы;
    - Календарь;
    - Схема / Столы;
    - Мои брони;
    - Пропуск;
    - Мои ночи;
    - Музыка;
    - Вопросы.
  - Раздел появляется в active target navigation только после:
    - принятия связанных решений;
    - полного production wiring;
    - RBAC verification;
    - successful staging smoke.
  - Unresolved, unwired и placeholder capabilities не показываются как рабочие.
  - Первый support slice остаётся private Telegram flow `/start → /ask`.
  - Первый support slice не зависит от redesign Mini App.
  - Pilot club выбирается data/configuration, не hardcode.
  - Public name и final labels остаются зависимостью `DEC-001`.
  - Reuse/cutover strategy принадлежит `DEC-017`.
  - iBota не появляется как active entry до отдельного принятия AI contract.
- **Consequences:** новый role-aware shell остаётся future canonical guest home, но private support slice может быть реализован независимо; navigation раскрывает только fully wired, RBAC-verified и smoke-tested capabilities, а final labels и cutover сохраняют отдельные authorities.
- **Depends on:** `DEC-001`, `DEC-003`.
- **Blocks:** `DEC-016`, `DEC-017`, `DEC-025`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-008` — canonical operational-night definition

- **Решение владельца от 2026-11-03:** вариант C. Недельные правила, праздничные правила и исключения создают и согласуют каноническую операционную ночь.
- **Контракт:** одна клубная дата на клуб получает постоянный ID. Запись хранит клубную дату, IANA TZ и фактические моменты открытия и закрытия. Открытие можно отнести к клубной дате либо к следующим календарным суткам, включая 00:00.
- **Изменения:** допустимый перенос, отмена и повторное открытие сохраняют ID и историю. При связанных обязательствах изменение времени и отмена требуют отдельной процедуры. Календарная правка сама по себе не удаляет и не переносит брони, HOLD, посещения и финансовые записи.
- **Разрешённый локальный этап:** закрытый кабинет с точными client grants и явной связью между существующей канонической ночью и одним точным legacy `event`. Дополнительные мероприятия сохраняют самостоятельные ID. Неоднозначные кандидаты требуют разбирательства перед привязкой. Связь замораживает интервал и защищает исходные ссылки.
- **Граница runtime:** активация гостевых, финансовых и check-in путей требует отдельного решения и общей блокировки writers. Принятые DEC-009 и DEC-018 определяют целевой путь бронирования. Guest cutover требует отдельного разрешения.
- **Depends on:** `DEC-003`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-009` — booking payment/deposit boundary

- **Решение владельца от 2026-11-03:** вариант C. Политика оплаты задаётся для клуба. Первый рабочий вариант использует `NONE`.
- **Контракт первого запуска:** подтверждение не требует онлайн-платежа. Минимальный депозит стола показывается как условие бронирования. Подтверждение само по себе не фиксирует оплату или внесение депозита.
- **Следующий режим:** `PROVIDER_DEPOSIT` сохраняется для отдельной реализации. Его включение требует отдельного контракта платежей, возвратов, webhook и reconciliation.
- **Depends on:** `DEC-008`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-010` — поиск по имени и персональные приглашения

- **Решение владельца от 2026-11-28:** основной вход по спискам — поиск по ФИО.
  Электронное персональное приглашение может дополнительно предъявляться через QR.
- **Инвариант:** оба способа относятся к тому же посещению операционной ночи.
  Привязка к аккаунту, сроки, отзыв, перевыпуск и доставка приняты в DEC-020.
- **Depends on:** `DEC-008`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-011` — граница Night Pass и ручного входа

- **Решение владельца от 2026-11-28:** для бронирования стола используется имя в
  брони или номер стола. Гостевая карточка не выдаёт QR. Обязательный Night Pass
  исключён из броней и входа.
- **Внутренний контракт:** одно посещение для идентифицированного гостя на клуб
  и каноническую ночь, с сохранением связей брони, приглашения и промоутера.
  Вход и посадка фиксируются раздельно.
- **QR персонального приглашения:** дополнительный способ входа. Формат,
  ротация и доставка подчиняются DEC-020.
- **Уточнение 2026-11-29:** «Мои ночи» показывает только подтверждённый вход,
  достоверно привязанный к аккаунту. Совпадение ФИО недостаточно.
  Уполномоченная корректировка меняет историю с сохранением аудита.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-012` — financial shift MVP

- **Принято 2026-12-03, ограниченный первый выпуск:** финансовый менеджер
  заполняет и сверяет отчёт одной операционной ночи своего клуба и явно
  подтверждает закрытие. При ненулевом расхождении обязательна причина.
  Недостоверные данные и неоднозначное соответствие показателей блокируют
  закрытие. Закрытие сохраняет исходный итог и существующую процедуру
  разрешённых поправок. [Контракт выпуска](PRODUCT_SPEC.md#client-financial-shift-close).

- **Принято 2026-12-08:** для новых смен с явно настроенными источниками
  фактические поступления по столам автоматически входят в выручку. Ручные
  показатели накопительные. Финансист может отправлять их в любое время и
  отдельно подтверждает закрытие. Для этой модели обязательная ручная
  статья сверки с журналом исключена. Уже созданные смены сохраняют прежний
  порядок, а закрытые итоги и снимки сохраняют исходный смысл.
  [Контракт новой модели](PRODUCT_SPEC.md#financial-interim-reports).

- **Context:** current API уже поддерживает people/bracelets/revenue/reconciliation/freeze, но ownership/lifecycle расходятся.
- **Source tension:** auto-open, finance-only close, freeze, configurable articles.
- **Code tension:** lazy draft create; close разрешён admin/global roles; finance role отсутствует; no post-close correction.
- **Options:** (A) defer finance; (B) ship current admin close; (C) align source lifecycle/role before release.
- **Recommendation:** C, bounded to auto-created shift + people/bracelets/revenue + reconciliation + close/freeze; correction as separate audited command.
- **Consequences:** B быстрее, но закрепляет неправильную ответственность; C зависит от role/night decisions.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-008`.
- **Blocks:** none.
- **Status:** `ACCEPTED_DECISION` в границах первого выпуска выше.

## `DEC-013` — первый выпуск лояльности

- **Принято владельцем 2026-11-29.** У каждого клуба своя программа и дата
  запуска. Один штамп начисляется за подтверждённое посещение канонической
  ночи. Ранний вход учитывается по настройкам соответствующей ночи.
- **Первые бейджи:** «Первый визит» и «Первый ранний приход». Исправление
  отметки пересчитывает результат. Повторный вход, сканирование и посадка
  сами по себе не дают дополнительных штампов.
- **Отдельные решения:** материальные награды, скидки, подарки, обмен
  штампов, розыгрыши и накопления по столам требуют утверждения.
- **Depends on:** `DEC-008`, `DEC-011`.
- **Status:** `ACCEPTED_DECISION`.

<a id="dec-013-rewards-09"></a>
### DEC-013 · локальное расширение 09 · 29.12.2026

После первого выпуска Максим разрешил локально разработать персональные
награды и привилегии по [условиям этапа 09](PRODUCT_SPEC.md#season-rewards-09).
Нужны подтверждённые личные визиты всей ступени, заранее объявленные
условия и обеспечение обещаний. Получатель выбирает вариант и замену сам.
Сотрудник получает разовое разрешение и отдельно подтверждает передачу.
Спорную передачу с занятой единицей проверяет другой управляющий.
Узкие полномочия ограничены клубом и действующим назначением.

Локальная реализация уточняет LOY-001–003 и LOY-007 в связи с DEC-008,
DEC-011, DEC-021 и SEC-006. Вход, приход гостя, источник посадки,
финансовые основания и учёт штампов сохраняются. Программы существующих
клубов автоматически не подключаются. Решение не открывает скидки,
обмен штампов, розыгрыши, начисления за стол или деньги, склад и кассу.
Демонстрация и проверка выполняются только с синтетическими данными.
30.12.2026 Максим принял [локальную 04–09 R2](../ops/CABINETS_UX.md#loyalty-04-09-r2-acceptance)
визуально и продуктово. Проверки на устройствах и разрешение на развёртывание
остаются отдельными.

## `DEC-014` — музыкальные релизы клуба

- **Принято владельцем 2026-11-29.** Гость слушает опубликованные треки и
  DJ-сеты открытого клуба. Бронь или факт входа для прослушивания не нужны.
- **Полномочия:** управляющий клуба подтверждает права и отвечает за
  публикацию. Загрузка и публикация могут делегироваться явно в клубе.
  Гость видит обложку, произведение, исполнителя, плеер и привязку к
  операционной ночи при её наличии.
- **Первый выпуск:** загрузка → подтверждение прав и публикация →
  воспроизведение. Голосования, платные механики и донаты зависят от
  утверждения дальнейшего объёма.
- **Depends on:** `DEC-004`, `DEC-009`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-015` — Guest Mode timing

- **Context:** official Telegram capability exists on verification date, current router has none.
- **Source tension:** source calls it defining UX.
- **Code tension:** no update types, response method, public-context privacy or handoff.
- **Options:** (A) first product slice; (B) after private bot/Mini App works; (C) long-term experiment.
- **Recommendation:** B.
- **Consequences:** A couples first slice to new platform/privacy work; B reuses stable concierge actions and minimizes public PII risk.
- **Depends on:** `DEC-016`.
- **Blocks:** none.
- **Status:** `DECISION_REQUIRED`.

## `DEC-016` — AI in the first usable slice

- **Context:** source v2.0 centers iBota, but there is no AI implementation or safety contract.
- **Source tension:** every domain includes AI acceleration.
- **Code tension:** deterministic core flows themselves are incomplete/duplicated.
- **Options:** (A) AI from first slice; (B) deterministic slice first, assistant later; (C) read-only FAQ assistant first.
- **Recommendation:** B; optionally C only after identity/privacy policy, without mutations.
- **Consequences:** A risks building orchestration over unstable services; B validates product flow first and preserves AI as cross-cutting next layer. Любой выбранный AI slice отдельно требует решения grounding/explanation policy; этот timing decision её не принимает.
- **Depends on:** `DEC-002`, `DEC-007`.
- **Blocks:** `DEC-015`, `DEC-024`, `DEC-027`.
- **Status:** `DECISION_REQUIRED`.

## `DEC-017` — retain/replace current Mini App implementations

**Уточнение от 2026-10-27 (принято владельцем):** DEC-041 принимает ограниченное развитие кабинетов на существующей визуальной основе и рабочей авторизации. Полный redesign не prerequisite; проверки reuse/package/serve и explicit guest cutover сохраняются. DEC-042 не разрешает удалить действующие гостевые сценарии или немедленно заменить платформенный вход.

- **Context:** static catalogue is production canonical; React source is richer but unwired/stale.
- **Source tension:** target is one role-aware Mini App.
- **Code tension:** Gradle merges two asset sources; Docker does not build React; test asserts static title.
- **Options:** (A) retain static and extend; (B) make React canonical; (C) new shell reusing selected React components.
- **Recommendation:** C; retain static only as temporary fallback until the first end-to-end shell passes smoke.
- **Selected option:** C.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Canonical Mini App создаётся как новый role-aware shell.
  - Разрешено выборочно переиспользовать current React:
    - components;
    - API clients;
    - stores;
    - styles.
  - Reuse допускается только после проверки соответствия:
    - accepted requirements;
    - production API;
    - RBAC;
    - packaging/build contract.
  - Current static `/app` остаётся temporary fallback.
  - Static `/app` не развивается как target product.
  - Existing React shell не является автоматически принятой canonical implementation.
  - В результате должны остаться:
    - один canonical `/app`;
    - один build/package/serve pipeline;
    - один source of assets.
  - Раздел появляется в navigation только после полного wiring, RBAC, tests и staging smoke.
  - Cutover является explicit operation после successful end-to-end smoke.
  - Legacy static implementation и duplicate asset inputs удаляются только после cutover.
  - Первый support slice остаётся private Telegram flow.
  - Minimal staff support inbox может быть отдельным bounded surface.
- **Consequences:** отдельная implementation-задача должна построить новый shell, доказать допустимый reuse и провести explicit cutover; static `/app` остаётся временным fallback, а первый support slice и bounded staff inbox не блокируются полным redesign.
- **Depends on:** `DEC-007`.
- **Blocks:** `DEC-025`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-018` — retain/replace booking/check-in/payment implementations

- **Решение владельца от 2026-11-03:** вариант B. Каноническая основа бронирования — существующий DB/PostgreSQL booking lifecycle.
- **Контракт:** гостевой UI использует DB HOLD и confirm с устойчивым хранением результата. Каноническая ночь и явная связь V070 задают событие. Политика первого запуска — `NONE` по DEC-009.
- **Граница:** существующие A3 и гостевые маршруты сохраняются до отдельного разрешения на cutover. QR/Night Pass и check-in требуют собственной проверки совместимости.
- **Depends on:** `DEC-008`, `DEC-009`. Для Night Pass и check-in применяются также `DEC-011` и `DEC-020`.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-019` — existing capabilities outside `CONCEPT_SOURCE`

- **Context:** waitlist, owner health/stories, detailed music interactions and payment/refund infrastructure exist beyond `CONCEPT_SOURCE`; spontaneous tables, mystery, playlists/favourites and other items are also named by current `AGENTS.md`.
- **Source tension:** `CONCEPT_SOURCE` does not promise or prioritize all of these, while the repository requirement snapshot adds some explicitly.
- **Code tension:** some capabilities are wired, some infrastructure-only, and some repository-only promises are not implemented end-to-end.
- **Options:** (A) retain but exclude from MVP navigation; (B) add to target spec later; (C) remove after usage/evidence audit.
- **Recommendation:** A only after `DEC-026` classifies each repository/source conflict; do not delete or advertise disputed capabilities meanwhile.
- **Consequences:** preserves implementation without silently treating code or `AGENTS.md` additions as accepted product priority; requires item-level ownership decisions.
- **Depends on:** `DEC-026`.
- **Blocks:** none.
- **Status:** `DECISION_REQUIRED`.

## `DEC-020` — персональные приглашения и доставка

- **Принято владельцем 2026-11-29.** Основной канал — персональная ссылка
  промоутера или уполномоченного сотрудника клуба. Telegram-доставка
  известному пользователю допускается как дополнительный канал при
  отдельном полномочии.
- **Владение:** принятие привязывает приглашение к аккаунту. Гость видит
  свои приглашения, клуб, ночь, условия и текущий статус. Срок ограничен
  концом канонической ночи или явно заданным более ранним моментом.
- **Управление:** создатель с действующим полномочием и управляющий
  клуба могут отзывать и перевыпускать. Перевыпуск аннулирует старую
  ссылку. Поиск по ФИО остаётся основным, QR приглашения — дополнительным.
- **Согласованное дополнение.** Промоутер с правами на гостевой список и
  выдачу приглашений может открыть и закрыть общую ссылку на запись для
  списка одной канонической ночи. Подтверждение через Telegram создаёт
  запись списка и персональное приглашение с QR. Открытие ссылки не создаёт
  регистрацию. Закрытие сохраняет выданные приглашения.
- **Уточнение владельца 2026-12-07.** При поиске по имени сотрудник выбирает
  конкретную запись текущей ночи и нажимает «Гость пришёл». Намеренное
  сканирование действительного персонального QR сразу регистрирует приход
  после серверной проверки. Повтор показывает сохранённую отметку и её время.
- **Атрибуция.** Первое подтверждённое персональное приглашение закрепляет
  источник электронной регистрации в конкретном клубе и ночи. Последующие
  подтверждения не создают регистрацию заново. Для ручной записи без аккаунта
  источник прихода задаёт выбранная на входе запись. Имя не связывает записи,
  а брони и приход сохраняют свои отдельные источники.
- **Depends on:** `DEC-010`, `DEC-011`.
- **Status:** `ACCEPTED_DECISION`.

<a id="dec-021--entrance-outcome-taxonomy-and-denial-reason"></a>
## `DEC-021` — границы учёта прихода и фейс-контроля

- **Status:** `ACCEPTED_DECISION`, решение пользователя от 07.12.2026.
- **Decision:** фейс-контроль выполняется вне Clubs Bot. Менеджер входа
  регистрирует только приход уже допущенных гостей. Кабинет входа не фиксирует
  отказ фейс-контроля или его причину. Отсутствие отметки прихода не означает
  отказ. Недействительное приглашение или QR отображается как ошибка проверки
  приглашения.
- **Scope:** новая таксономия отказов, санкции и рейтинг не вводятся. Исторические
  записи, существующие финансовые поля (включая `FIN-003`) и другие операционные
  правила сохраняются. История посещений и штампы используют подтверждённый вход
  и действующие аудируемые корректировки.
- **Source and code:** исходная концепция отдельно описывает отказы, а прежний
  журнал допускает `ARRIVED`, `LATE`, `DENIED` и сохранённую причину. Решение
  уточняет рабочий процесс кабинета входа и заменяет ранее предложенные варианты
  этой карточки.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-011`.

## `DEC-022` — raffle condition catalogue

- **Context:** source requires enable/disable, period and conditions but does not enumerate supported condition types.
- **Source tension:** guest progress and acceptance cannot be defined without a bounded catalogue.
- **Code tension:** no raffle aggregate, persistence or route exists.
- **Options:** (A) curated conditions based on accepted visit/early/table facts; (B) generic rule builder; (C) defer raffles while shipping stamps/badges.
- **Recommendation:** C for the first loyalty slice, then A after canonical attendance/table facts exist.
- **Consequences:** A is bounded and testable; B creates a rules-engine project; C delays one source module without blocking basic loyalty.
- **Depends on:** `DEC-013`, `DEC-021`.
- **Blocks:** none.
- **Status:** `DECISION_REQUIRED`.

## `DEC-023` — “golden rules” content and ownership

- **Context:** source names “golden rules” in the operations block but supplies no rules, owner or update process.
- **Source tension:** the term suggests normative procedures, yet there is no acceptance content to normalize.
- **Code tension:** only a fixed in-memory Host checklist and separate SOP documents exist.
- **Options:** (A) defer the label until the user supplies rules; (B) versioned global baseline; (C) global baseline with club overrides and acknowledgement.
- **Recommendation:** A now; C only after real rule content and an accountable owner are provided.
- **Consequences:** inventing rules would create unsupported product policy; deferral keeps the unknown explicit but leaves procedure scope incomplete.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-026`.
- **Blocks:** none.
- **Status:** `DECISION_REQUIRED`.

## `DEC-024` — Owner risk/alert catalogue for iBota

- **Context:** source says Owner receives risk control and alerts, but does not define signals, thresholds, delivery or escalation.
- **Source tension:** an AI summary must not invent risk semantics.
- **Code tension:** deterministic owner-health fragments exist, while iBota and an accepted alert policy do not.
- **Options:** (A) small read-only catalogue grounded in accepted deterministic metrics; (B) configurable per-club thresholds and proactive alerts; (C) defer risk/alerts and keep on-demand factual analytics only.
- **Recommendation:** C for the first AI slice, then A; no proactive or autonomous action.
- **Consequences:** A requires metric ownership and explainable evidence; B adds configuration/notification governance; C narrows the source role until the contract is decidable.
- **Depends on:** `DEC-003`, `DEC-006`, `DEC-016`.
- **Blocks:** none.
- **Status:** `DECISION_REQUIRED`.

## `DEC-025` — support taxonomy and lifecycle

- **Context:** the first recommended slice depends on a minimal support workflow from guest question through persisted ticket, staff reply and Telegram delivery.
- **Source tension:** source enumerates categories and `NEW`, `IN_PROGRESS`, `WAITING`, `RESOLVED`, `CLOSED`, but does not define a transition graph, status ownership, reopen, escalation or audit policy.
- **Code tension:** current code has topics and `OPENED`, `IN_PROGRESS`, `ANSWERED`, `CLOSED`, DB persistence and RBAC list/reply APIs, but no served staff inbox/detail surface and no accepted lifecycle contract.
- **Options:** (A) minimal MVP categories + `NEW/IN_PROGRESS/RESOLVED/CLOSED`, defer `WAITING`; (B) all source statuses with an explicit transition matrix; (C) map current statuses to source names first, then extend; each option must decide allowed transitions, who may change status, close/reopen, staff roles, inbox surface, escalation and audit.
- **Recommendation:** A for the bounded first slice, with one staff role set, explicit close/reopen rule and audited staff mutations; this is a recommendation, not a selected workflow.
- **Selected option:** A.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Категории первого usable release:
    1. Адрес / как добраться.
    2. Правила / дресс-код.
    3. Списки / вход.
    4. Брони / депозит.
    5. Потерял вещь.
    6. Жалоба / сервис.
    7. Другое.
  - Категорию выбирает гость.
  - AI classification не входит в первый slice.
  - AI draft reply не входит в первый slice.
  - AI auto-answer не входит в первый slice.
  - Support inbox доступен `MANAGER` и `CLUB_ADMIN`.
  - Staff access действует только в CLUB scope соответствующего клуба.
  - Требуются явные permissions отдельно для:
    - просмотра;
    - staff reply;
    - изменения статуса.
  - `ENTRY_MANAGER` доступа к support inbox не получает.
  - `OWNER` не получает operational reply permission только из-за названия роли.
  - Возможный owner oversight требует отдельного explicit permission.
  - Гость видит только собственные tickets/messages.
  - Lifecycle первого slice: `NEW → IN_PROGRESS → RESOLVED → CLOSED`.
  - Новый ticket создаётся в `NEW`.
  - Explicit «Взять в работу» переводит `NEW → IN_PROGRESS`.
  - Первый staff reply также переводит `NEW → IN_PROGRESS`.
  - Staff reply сам по себе не устанавливает `RESOLVED`.
  - `RESOLVED` устанавливается отдельным explicit confirmed action после ответа.
  - Новое guest message в `RESOLVED` автоматически переводит ticket обратно в `IN_PROGRESS`.
  - `CLOSED` разрешён только из `RESOLVED`.
  - `CLOSED` является terminal в первом release.
  - Manual reopen `CLOSED` отсутствует.
  - Для нового вопроса после `CLOSED` создаётся новый ticket.
  - `WAITING` сохраняется в target model, но не входит в первый slice.
  - Явно исключены:
    - SLA;
    - priority model;
    - platform/network escalation;
    - automatic assignment;
    - automatic close timer;
    - manual reopen `CLOSED`;
    - AI classification;
    - AI draft;
    - AI auto-answer.
  - Аудируются:
    - staff reply;
    - status change;
    - close;
    - Telegram delivery result.
  - Audit содержит:
    - actor;
    - club;
    - ticket;
    - old status;
    - new status, если применимо.
  - Message body остаётся в ticket thread.
  - Message body не дублируется в audit payload.
- **Consequences:** первый slice получает guest-selected taxonomy, bounded four-state lifecycle, explicit support permissions и audit contract; `WAITING`, escalation/automation/priority/SLA и все AI support functions остаются вне slice, а current code требует отдельной migration и end-to-end implementation.
- **Уточнение владельца от 2026-11-28:** в актуальной модели три отдельных
  полномочия назначаются активным `CLUB_MANAGER` и `FLOOR_MANAGER` в точном
  scope клуба. Каждое право имеет независимый отзыв. Платформенные,
  сетевые и глобальные роли автоматически их не получают.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-007`, `DEC-017`.
- **Blocks:** none.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-026` — precedence: `CONCEPT_SOURCE` vs repository product requirements

- **Context:** прежний snapshot `AGENTS.md` добавлял или конкретизировал reminder «скоро слетит», spontaneous tables, mystery-upgrade, richer allocation categories, playlists/favourites, channel posts, exports/auto-reports and cloning/templates beyond or differently from `CONCEPT_SOURCE`.
- **Source tension:** immutable source does not contain every repository promise or describes a narrower capability; silently merging either direction would change product scope.
- **Code tension:** some repository additions already have wired or partial implementations, while others are absent or unwired; code existence cannot settle product precedence.
- **Options:** (A) concept overrides all repository additions; (B) repository additions remain mandatory; (C) merge both into a separately accepted superseding product spec; (D) classify every conflict individually as keep, amend, defer or reject.
- **Recommendation:** D; эта рекомендация сама по себе не являлась принятием.
- **Selected option:** D.
- **Accepted by:** user.
- **Accepted at:** 2026-08-17.
- **Accepted policy:**
  1. `docs/product/CONCEPT_SOURCE.md` остаётся неизменяемым источником исходного замысла.
  2. `docs/product/PRODUCT_SPEC.md` становится целевой продуктовой спецификацией после внесения явно принятых решений.
  3. Каждое расхождение между концепцией, `AGENTS.md`, существующей документацией и кодом классифицируется отдельно:
     - `KEEP`
     - `AMEND`
     - `DEFER`
     - `REJECT`
  4. Наличие требования в старом `AGENTS.md` или наличие реализации в коде само по себе не делает capability обязательной частью продукта.
  5. До отдельного решения спорные capabilities нельзя:
     - удалять;
     - объявлять обязательными;
     - считать принятыми;
     - выводить в пользовательскую навигацию.
  6. `AGENTS.md` должен стать короткой картой repository, product docs, engineering rules и обязательных проверок без дублирования полной продуктовой спецификации.
- **Consequences:**
  - conflicts классифицируются item-by-item;
  - наличие code не определяет product priority;
  - прежний `AGENTS.md` snapshot не является target product spec;
  - disputed capabilities остаются unresolved до отдельных item-level решений;
  - `AGENTS.md` превращается в repository map.
- **Depends on:** none.
- **Blocks:** none at governance-method level; `DEC-019`, `DEC-023` и конкретные conflict items сохраняют собственные unresolved decisions.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-027` — AI grounding and explanation contract

- **Context:** `AIAN-003` must distinguish the explicit non-KPI rule for the `2–4 раза` hypothesis from a proposed presentation contract for AI summaries.
- **Source tension:** source supplies factual analytics examples, role/scope boundaries and hypotheses, but does not require a particular facts-versus-interpretation layout, citation format or explanation vocabulary.
- **Code tension:** no AI/grounding layer, evidence schema or evaluation contract exists; current deterministic snapshots cannot establish an accepted AI presentation policy by themselves.
- **Options:** (A) label factual fields and interpretation separately with source timestamps; (B) one narrative answer with inline evidence references and uncertainty; (C) factual read-only answers only, with interpretation deferred; (D) another explicitly accepted contract with measurable evaluation criteria.
- **Recommendation:** C for the first AI-capable slice, then evaluate A; this is a bounded recommendation, not an accepted source requirement or KPI.
- **Consequences:** A/B require evidence provenance, freshness and evaluation rules; C narrows usefulness but avoids presenting interpretation as fact; D may add product and compliance scope.
- **Depends on:** `DEC-016`.
- **Blocks:** none.
- **Status:** `DECISION_REQUIRED`.

## `DEC-028` — reminder «скоро слетит»

- **Context:** прежний repository requirement выделял отдельное уведомление «скоро слетит» рядом с booking/HOLD flow.
- **Source tension:** source допускает общее напоминание о существующей брони и описывает HOLD, post-arrival retention, no-show и release, но не определяет отдельный expiry-reminder trigger.
- **Code tension:** booking/HOLD lifecycle остаётся частичным, а наличие operational notification primitives не доказывает canonical trigger, timing, audience или anti-spam contract для такого reminder.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Сохраняется идея уведомления перед canonical истечением брони.
  - Capability привязывается к будущему canonical booking lifecycle.
  - Пока не принято, относится ли reminder:
    - к истечению HOLD;
    - к завершению arrival retention;
    - к обоим событиям.
  - Trigger, timing, recipients, channel, repeat policy и anti-spam определяются вместе с booking/HOLD lifecycle.
  - Capability не входит в первый product slice.
  - До принятия canonical lifecycle не реализуется и не выводится в navigation.
  - Конкретный trigger этим решением не выбран.
- **Consequences:** reminder является принятой amended extension, но не implementation-ready requirement; lifecycle event и delivery policy остаются unresolved implementation/product parameters.
- **Depends on:** `DEC-008`, `DEC-018`.
- **Blocks:** реализацию reminder и его появление в navigation до принятия canonical booking lifecycle.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-029` — spontaneous tables: staff-only walk-in seating

- **Context:** repository называл spontaneous tables; пользователь принял более точную staff-only capability для посадки без предварительной брони.
- **Source tension:** source требует staff table seating и режимы «депозит / по счёту / от клуба», но не определяет spontaneous-table creation как отдельный product contract.
- **Code tension:** current table routes содержат spontaneous opening/session fragments, technical `WITH_QR/NO_QR` modes и путь, способный создать visit при посадке; это не соответствует автоматически canonical walk-in permissions, commercial modes, ledger, audit и entrance ordering.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Canonical name: staff-only walk-in seating.
  - Посадка за свободный стол без предварительной брони.
  - Создаётся table session, а не фиктивная booking.
  - Действие доступно только авторизованному staff согласно будущей принятой permission matrix.
  - Стол должен быть свободен в текущую operational night.
  - Stop-sales и другие блокировки обязательны.
  - Staff явно выбирает режим:
    - депозит;
    - по счёту;
    - от клуба.
  - Требуются confirmation и audit.
  - Денежные изменения проходят через financial ledger.
  - Night Pass может быть привязан, но не является обязательным условием самой посадки.
  - Walk-in seating не создаёт check-in, stamp или loyalty progress в обход принятого entrance/check-in contract.
  - Capability не показывается гостю как самостоятельный раздел.
  - Не входит в первый product slice.
- **Consequences:** current spontaneous-table code не считается уже соответствующим принятому контракту; implementation должен быть проверен заново против permission, operational-night, stop-sales, ledger, confirmation/audit и entrance boundaries.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-008`, `DEC-012`, `DEC-021`.
- **Blocks:** canonical walk-in implementation и staff surface до принятия permission matrix и зависимых lifecycle contracts.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-030` — mystery-upgrade

- **Context:** repository requirement и отдельные code fragments упоминали mystery eligibility/upgrade вне source loyalty contract.
- **Source tension:** source включает stamps, early arrival, badges, raffles и table loyalty, но не определяет mystery-upgrade.
- **Code tension:** отдельный `mysteryEligible`-подобный flag или fragment не образует end-to-end mechanic, reward contract, anti-fraud или audit journey и не является product acceptance.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `DEFER`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Сохраняется только как будущая product hypothesis.
  - Исключается из MVP.
  - Исключается из первого product slice.
  - Не появляется в target navigation.
  - Существующие или похожие code-фрагменты не считаются принятым контрактом.
  - Возврат к механике возможен только после:
    - canonical Night Pass/check-in;
    - loyalty ledger;
    - catalogue of rewards;
    - anti-fraud;
    - audit.
  - До возврата должны быть отдельно определены:
    - предмет upgrade;
    - eligibility;
    - probability/selection;
    - budget owner;
    - validity;
    - staff confirmation;
    - abuse prevention.
  - Текущего target requirement реализации mystery-upgrade нет.
- **Consequences:** `DEFER` сохраняет hypothesis для возможного будущего revisit, но не означает ни удаление, ни rejection, ни current target promise.
- **Depends on:** `DEC-011`, `DEC-013`, `DEC-021`.
- **Blocks:** никакой текущий slice; реализация остаётся заблокированной до отдельного revisit после выполнения accepted prerequisites.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-031` — richer allocation categories

- **Context:** repository конкретизировал более богатое распределение депозитов и доплат сверх source examples bar/balls/50-50/other configured categories.
- **Source tension:** source требует configurable allocation, но не фиксирует canonical category catalogue, snapshot semantics или correction workflow.
- **Code tension:** current append-only deposit operations и arbitrary allocation rows дают только foundation; canonical club-level category directory, immutable historical identity and explicit correcting operation contract не доказаны end-to-end.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Категории распределения настраиваются на уровне клуба.
  - Каждая отдельная операция депозита или доплаты может распределяться по нескольким активным категориям.
  - Сумма allocations обязана точно совпадать с суммой операции.
  - Free-text вместо canonical category не используется.
  - Историческая операция сохраняет snapshot имени/identity категории.
  - Изменение справочника не переписывает историю.
  - Финансовая история append-only.
  - Исправление выполняется отдельной correcting operation с reason, confirmation и audit.
  - Личная охрана остаётся отдельной услугой.
  - Allocation categories не смешиваются с financial-shift revenue articles.
  - Внутреннее распределение не показывается гостю.
  - Не входит в первый product slice.
  - Initial catalogue определяется позже вместе с table/deposit configuration.
  - Стартовый набор категорий этим решением не выбран.
- **Consequences:** принято направление canonical club configuration и historical safety; initial catalogue и implementation slice остаются unresolved.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-008`, `DEC-012`.
- **Blocks:** implementation category directory, allocations и correcting flow до согласования table/deposit configuration.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-032` — playlists/favourites

- **Context:** repository объединял playlists, likes/favourites, battles и stems вокруг более узкого source music catalogue/interactions contract.
- **Source tension:** source принимает DJ files, moderation, track-of-night, votes/reactions, donations and statistics, но не public or private playlist/favourite semantics.
- **Code tension:** wired playlists/likes/battles/stems APIs и tests не доказывают canonical served UI, DJ role, privacy, moderation/content-rights boundary или принятие всех этих mechanics единым контрактом.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Контракт разделяется на две capability.
  - **Private favourites:**
    - Личные приватные bookmarks гостя.
    - Можно сохранять только опубликованные tracks/sets.
    - Favourites не обходят moderation, hiding или access policy.
    - Aggregated statistics допустима.
    - Список конкретных пользователей не раскрывается DJ или другим гостям.
    - Рассматривается после read-only music catalogue.
  - **Curated playlists:**
    - Уточнение владельца от 2026-12-10. Действующий управляющий клуба
      может отдельно делегировать менеджеру этого клуба подготовку и
      публикацию подборок. Доступы к отдельным релизам не дают прав на
      подборки.
    - Подборка принадлежит клубу. Привязка к событию или операционной ночи
      и отдельная роль DJ отложены.
    - В состав входят уникальные опубликованные доступные релизы клуба
      с заданным порядком. Сохранённый черновик и гостевая версия разделены.
      Модерация, публикация и права на исходное аудио действуют в подборке.
  - Не входят в текущий scope:
    - public user-created playlists;
    - collaborative editing;
    - social music catalogue.
  - Обе capability:
    - не входят в первый product slice;
    - не появляются в target navigation до music phase.
  - Существующие playlists/likes/battles/stems не считаются единым принятым контрактом.
  - Battles/stems этим решением не принимаются.
- **Consequences:** music phase получает две bounded extensions; privacy, scoped manager authorization, moderation and rights обязательны, а public/collaborative/social scope и battles/stems остаются вне решения.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-014`.
- **Blocks:** избранное требует опубликованного каталога. Для клубных подборок действуют полномочия управляющего и делегированных менеджеров, а также ограничения публикации исходных релизов.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-033` — channel posts

- **Context:** repository requirement предлагал channel posts рядом с source draft/preview and broadcast capabilities.
- **Source tension:** source разрешает iBota готовить announcement draft и требует preview/confirmation для communications, но не задаёт authority для generic Telegram channel publishing.
- **Code tension:** operational notifications wired, а campaign/outbox/scheduler fragments present but unwired; ни один fragment не доказывает allowlisted channel authority, separate permission, confirmed-content audit или accepted channel-post workflow.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Публикация разрешена только в заранее подключённые Telegram channels клуба или сети.
  - Требуется отдельное communications permission.
  - iBota может подготовить draft, но не публикует самостоятельно.
  - Обязательны preview и explicit confirmation.
  - Произвольный channel/chat ID из пользовательского текста не является authority.
  - Запрещена публикация PII и внутренних staff-only данных.
  - Audit фиксирует:
    - actor;
    - target channel;
    - подтверждённую версию content;
    - send result.
  - Edit/delete опубликованного сообщения является отдельным подтверждаемым действием.
  - Channel posts отделены от:
    - personal notifications;
    - segmented broadcasts.
  - Automatic scheduling этим решением не принимается.
  - Не входит в первый product slice.
  - Появляется только в communications phase.
- **Принятое уточнение CLB-CHANNEL-POSTS-V1.** Владелец бизнеса подключает
  и отключает каналы клуба и сети, публикует и управляет правами. Управляющие
  сети и клуба публикуют только по отдельной выдаче для конкретного канала
  в пределах назначения. Только управляющий клуба с отдельно разрешённым
  владельцем делегированием может выдать право публикации менеджеру этого клуба.
  Делегирование ограничено тем же каналом и прекращается вместе с основанием.
  Выдача в одном клубе не даёт прав в других клубах сети. Полномочия и
  подключение повторно проверяются непосредственно перед отправкой.
- **Consequences:** принято только human-confirmed allowlisted publishing; automatic scheduling и authority из свободного текста исключены из accepted scope.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-006`.
- **Blocks:** channel-post implementation до communications permission, allowlist, preview/confirmation и audit contract.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-034` — exports/auto-reports

- **Context:** repository requirement объединял export formats и automatic reports поверх source role analytics.
- **Source tension:** source задаёт role-scoped reports and analytic queries, но не определяет export artifact metadata, frozen/non-final semantics или scheduled delivery.
- **Code tension:** deterministic analytics snapshots и finance freeze foundations существуют частично, но on-demand export, sensitive-artifact access audit, scheduled delivery и AI narrative grounding contract не доказаны.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Контракт разделяется на две capability.
  - **On-demand exports:**
    - Запускаются только авторизованным role/scope principal.
    - Формируются из canonical report.
    - Используют зафиксированные:
      - filters;
      - period;
      - club/network scope;
      - timezone.
    - Содержат metadata:
      - generated-at;
      - report version;
      - filters;
      - scope;
      - timezone.
    - Financial export после shift close использует frozen data.
    - Незакрытый operational report явно помечается non-final.
    - PII включается только при отдельном permission и реальной operational need; иначе маскируется или исключается.
    - Создание и доступ к sensitive export аудируются.
    - CSV/XLSX/PDF и другие форматы выбираются в implementation slice, не здесь.
  - **Scheduled auto-reports:**
    - Разрешаются только после появления canonical metrics и принятого communications delivery contract.
    - Schedule настраивается уполномоченной ролью.
    - Получатели и channels заранее allowlisted.
    - Требуются:
      - test delivery;
      - explicit enablement;
      - result log;
      - bounded retry;
      - deduplication.
    - AI narrative не подменяет source numbers.
    - AI narrative требует отдельного принятого AI grounding contract.
  - Обе capability:
    - не входят в первый product slice;
    - не появляются в target navigation до analytics/communications phase.
- **Consequences:** on-demand export предшествует scheduled delivery; formats остаются implementation choice, sensitive data получает separate permission/audit boundary, а AI narrative остаётся blocked до принятия grounding contract.
- **Depends on:** `DEC-004`, `DEC-005`, `DEC-006`, `DEC-012`; scheduled delivery additionally depends on an accepted communications delivery contract, and AI narrative additionally depends on `DEC-027` becoming accepted.
- **Blocks:** export/report delivery implementation до canonical reports/metrics, communications delivery и соответствующих authorization/privacy contracts.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-035` — cloning/templates

- **Context:** repository requirement предлагал templates/cloning как ускорение source Add Club master.
- **Source tension:** source требует no-code onboarding нового клуба, но не задаёт reusable template, cloning, snapshot selection или prohibited-data boundary.
- **Code tension:** current club/hall/table/finance configuration CRUD fragments не образуют versioned template or create-from-existing workflow и не доказывают secret/PII/runtime exclusion.
- **Available classifications:** `KEEP`, `AMEND`, `DEFER`, `REJECT`.
- **Selected classification:** `AMEND`.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - Контракт состоит из двух безопасных механизмов.
  - **Versioned configuration templates:**
    - Шаблон содержит только allowlisted club configuration.
    - Создаётся и публикуется Owner или уполномоченной GLOBAL role.
    - Может содержать только явно разрешённые categories.
    - Изменение template не меняет уже созданные clubs.
    - Применение создаёт draft.
    - Перед применением обязательны:
      - validation;
      - preview;
      - explicit confirmation;
      - audit.
  - **Create from existing club:**
    - Создаёт новый club draft из snapshot выбранного клуба.
    - Не создаёт live-link или дальнейшую синхронизацию.
    - Каждая категория copying выбирается явно.
    - Новый club получает новые IDs и независимую configuration.
  - Запрещено копировать:
    - Telegram tokens;
    - webhook secrets;
    - credentials;
    - signing/QR keys;
    - staff assignments;
    - user roles;
    - guests и PII;
    - bookings;
    - HOLD;
    - GuestList;
    - Night Pass;
    - visits;
    - table sessions;
    - financial operations;
    - financial shifts;
    - audit logs;
    - idempotency records;
    - runtime incidents;
    - delivery history.
  - Content/media копируется только отдельной явной опцией и после проверки rights.
  - Capability относится к onboarding/network-scaling phase.
  - Не входит в первый product slice.
  - Не появляется в guest navigation.
- **Consequences:** accepted scope ограничен draft-producing allowlisted snapshot mechanisms; live synchronization и перенос secrets, runtime, staff, user, financial, audit and delivery state запрещены.
- **Depends on:** `DEC-003`, `DEC-004`, `DEC-005`, `DEC-006`, `DEC-008`.
- **Blocks:** template/cloning implementation до canonical configuration models, category allowlist, authorization, validation, preview, confirmation and audit.
- **Status:** `ACCEPTED_DECISION`.

## `DEC-036` — first product slice: Private Support Loop

- **Context:** product baseline содержал только recommended first slice; пользователь явно принимает bounded Private Support Loop как первый product slice, не объявляя его реализованным.
- **Source tension:** source задаёт guest question categories, internal inbox, status catalogue и staff reply, но не определяет first-slice boundary, fresh-user provisioning, exact transition graph, staff permission boundary или delivery/audit acceptance.
- **Code tension:** production содержит `/start`, `/ask`, club selection, ticket/message persistence, staff list/reply API и Telegram delivery primitives, но `/ask` требует существующего application user; served staff surface, accepted lifecycle, semantic permissions, support audit и truthful delivery result отсутствуют end-to-end.
- **Options:** (A) accept bounded Private Support Loop; (B) revise the boundary; (C) defer implementation.
- **Selected option:** A.
- **Accepted by:** user.
- **Accepted at:** 2026-08-18.
- **Accepted contract:**
  - **Product boundary:** первый product slice — Private Support Loop для одного реального пилотного клуба.
  - **Visible flow:** `/start → idempotent provisioning минимальной application identity → private /ask → club selection из production data → support category selection → persisted ticket → persisted initial message → minimal staff inbox → ticket detail → staff reply → Telegram delivery гостю → RESOLVED / CLOSED по DEC-025`.
  - **Fresh-user provisioning:**
    - Fresh Telegram user проходит flow без предварительной регистрации.
    - Provisioning минимален и не является full registration/profile flow.
    - Provisioning keyed by `telegram_user_id`.
    - Последовательные повторы сходятся к одной logical identity.
    - Конкурентные/retry вызовы сходятся к одной logical identity.
    - В БД остаётся одна user row для одного `telegram_user_id`.
    - Необработанные unique-constraint/SQL errors наружу не выходят.
    - Concrete concurrency mechanism этим решением не выбирается.
    - Username/display name могут использоваться только если переданы и нужны.
    - Phone и rich profile не являются prerequisite slice.
  - **Staff authority:**
    - Inbox/view/reply/status доступны только `MANAGER` и `CLUB_ADMIN`.
    - Доступ действует только в CLUB scope соответствующего клуба.
    - Доступ действует только через explicit permissions.
    - `ENTRY_MANAGER` доступа не получает.
    - `OWNER` не получает operational reply permission автоматически.
    - Unauthorized staff не видит ticket и не может ответить.
  - **Lifecycle:** используется exact `DEC-025` lifecycle `NEW → IN_PROGRESS → RESOLVED → CLOSED`; new guest message from `RESOLVED` returns ticket to `IN_PROGRESS`; `CLOSED` terminal в первом release; manual reopen отсутствует.
  - **Persistence and delivery:**
    - Ticket сохраняется в БД.
    - Initial message сохраняется в БД.
    - Staff replies сохраняются в БД.
    - Данные переживают process restart.
    - Reply доставляется гостю через Telegram.
    - Delivery result наблюдаем и аудируется.
    - Delivery failure не должен выдавать ложный success.
  - **Staff surface:** minimal staff inbox может быть отдельным bounded surface и не зависит от полного canonical Mini App redesign; required minimum:
    - ticket list;
    - club-scoped filtering;
    - ticket detail;
    - thread;
    - reply action;
    - take-in-work action;
    - resolve action;
    - close action;
    - permission denial.
  - **Audit:** staff reply, status change, close и Telegram delivery result аудируются; audit не дублирует message body.
  - **Explicitly excluded:**
    - calendar truth;
    - operational-night UI;
    - rich club detail;
    - booking;
    - HOLD;
    - payments;
    - deposits;
    - Night Pass;
    - check-in;
    - loyalty;
    - music;
    - broadcasts;
    - channel posts;
    - exports;
    - iBota;
    - Guest Mode;
    - all AI functions;
    - complete guest-home redesign;
    - extended registration/profile flow.
  - **Product status:** slice accepted by product boundary but not implemented; canonical status `ACCEPTED_NOT_IMPLEMENTED`.
  - **Implementation boundary:** до отдельной implementation-задачи production code не меняется.
- **Consequences:** Private Support Loop становится первым accepted product slice и получает canonical slice specification; acceptance не меняет current production status и оставляет весь code/tests delivery отдельной implementation-задаче.
- **Depends on:** `DEC-003`, `DEC-004`, `DEC-005`, `DEC-007`, `DEC-017`, `DEC-025`.
- **Blocks:** implementation первого slice до отдельной design/code/test/review задачи.
- **Status:** `ACCEPTED_DECISION`.

## DEC-037 — stage GitHub Environment protection policy

- **Context:** CLB-57 подтвердил, что existing GitHub Environment `stage` используется jobs штатного stage deployment и `Release Status (read-only)`, но live protection rules и deployment branch policy отсутствуют, administrator bypass разрешён, а `SSH_KNOWN_HOSTS` не provisioned. Нужен exact protection contract до отдельной live mutation.
- **Source tension:** immutable `CONCEPT_SOURCE.md` и 170 source requirements не задают GitHub Environment policy. Это operational security/governance decision, а не product capability или source requirement, поэтому оно не входит в accepted product overlay `PRODUCT_SPEC.md` и не меняет current product slice.
- **Code/runtime tension:** workflow jobs уже могут ссылаться на environment `stage`, но repository wiring не доказывает live GitHub configuration, authenticity SSH host key, наличие `SSH_KNOWN_HOSTS`, execution Release Status или health staging. Live identity lookup 2026-09-03 подтвердил GitHub user `koteev-m` с numeric ID `117291255`; это bounded reviewer-identity evidence, не доказательство применённой protection policy.
- **Options:**
  - **Option A:** independent required reviewer, `prevent_self_review=true`, без temporary solo-maintainer exception.
  - **Option B:** solo-maintainer compensated gate: required reviewer `koteev-m`, `prevent_self_review=false`, wait timer 5 minutes, administrator bypass disabled и exact branch `main` only.
  - **Option C:** wait timer и branch restriction без required reviewer.
- **Recommendation:** Option A остаётся preferred multi-maintainer target; Option B принимается как bounded temporary solo-maintainer exception до появления второго trusted maintainer.
- **Selected option:** B.
- **Accepted by:** user.
- **Accepted at:** 2026-09-03.
- **Accepted contract:**
  - Scope — existing GitHub Environment с exact name `stage`.
  - Required reviewer — GitHub user `koteev-m`; live-verified numeric user ID — `117291255`.
  - `prevent_self_review=false`.
  - Возможность self-review является explicit temporary solo-maintainer exception, а не preferred multi-maintainer target.
  - Wait timer — exactly 5 minutes.
  - Administrators may not bypass configured protection rules.
  - Deployment refs ограничены custom deployment branch policy.
  - Единственное разрешённое правило ref имеет type `branch` и exact name `main`.
  - Ни один tag не разрешён для deploy в `stage`.
  - Wildcard branch rules не разрешены.
  - Policy применяется к каждому workflow job, который references environment `stage`, включая normal stage deployment и `Release Status (read-only)`.
  - Existing environment `prod` не создаётся этим decision или task.
  - Repository-level secrets не должны дублировать имена stage environment secrets.
  - Environment protection не доказывает, что `SSH_KNOWN_HOSTS` существует, SSH host key authentic, Release Status был запущен, staging healthy либо deployment, resume, rollback или recovery authorized.
  - Когда станет доступен second trusted maintainer, отдельное accepted decision должно заменить temporary exception на independent required reviewer и `prevent_self_review=true`.
  - Это operational security/governance decision; оно не является product capability, частью 170 immutable source requirements, accepted product overlay в `PRODUCT_SPEC.md` или evidence уже настроенного live GitHub environment.
  - Применение policy к GitHub является отдельной mutation task только после independent review и merge decision PR.
  - Independent authentication staging server host key является отдельной task.
  - Provisioning `SSH_KNOWN_HOSTS` остаётся blocked, пока одновременно не доказаны: applied and independently verified live environment policy и out-of-band authenticated server host key.
- **Consequences:** будущая live настройка `stage` должна точно воспроизвести selected compensated gate для всех stage jobs; documentation acceptance не меняет environment, secrets, workflows, server или runtime и не предоставляет release/recovery authority.
- **Depends on:** operationally on accepted first-slice authority `DEC-036`; this decision does not change the product slice.
- **Blocks:**
  - live stage-environment hardening до merge этого decision;
  - `SSH_KNOWN_HOSTS` provisioning до separate proof live policy и host-key authenticity;
  - Release Status dispatch до завершения всех prior roadmap gates и separate direct dispatch authorization.
- **Subsequent scoped exception:** `DEC-038` is the only accepted exception to the provider/VNC host-authentication prerequisite, and only for its exact `stage` endpoint, algorithm and fingerprint. It does not rewrite the historical content or any other contract of this record.
- **Status:** `ACCEPTED_DECISION`.

## DEC-038 — stage SSH host-trust exception for one exact retained Ed25519 key

> Historical acceptance dated 2026-09-09. The original record below is retained
> verbatim; its key is superseded for the current endpoint by the separately accepted
> VNC-authenticated replacement dated 2026-10-26 below. It must not authorize the old
> key against the reinstalled server. This dated amendment adds no product decision.

- **Context:** CLB-86 could not obtain independent provider/VNC evidence. The user therefore explicitly accepted a narrowly scoped retained-key trust basis instead of that prerequisite, while preserving strict host-key checking and every later execution gate.
- **Source tension:** immutable `CONCEPT_SOURCE.md` and the 170 source requirements do not define SSH host trust. This is an operational security/governance decision, not a product capability or source requirement; it does not alter `PRODUCT_SPEC.md` or the accepted product slice.
- **Code/runtime tension:** repository/runbook wiring requires a canonical pinned `SSH_KNOWN_HOSTS` payload with strict checking, but it neither proves that a pin is provisioned nor that a status workflow has run. This record changes no executable guard, workflow, server, secret or runtime state.
- **Accepted decision:** retained-key trust exception for the exact scope below, explicitly accepted by the user.
- **Accepted by:** user.
- **Accepted at:** 2026-09-09.
- **Accepted contract:**
  - Scope is only repository `koteev-m/clubs_bot`, environment `stage`, endpoint `178.20.209.5:22`, algorithm `ssh-ed25519`, and fingerprint `SHA256:Li2AIDm9/OG8CHWQw16qhDfzbRM7E9uLNjPeKOZ9ST0`.
  - Within that exact scope, the retained Ed25519 key is the accepted trust basis in place of a separate provider/VNC control-plane authentication step.
  - The matching user-operated SSH continuity evidence was supplied at `2026-09-09T18:01:24Z`: `afraid-amber.ptr.network`, user `root`, and `256 SHA256:Li2AIDm9/OG8CHWQw16qhDfzbRM7E9uLNjPeKOZ9ST0 afraid-amber.ptr.network (ED25519)`.
  - That continuity evidence is not independent provider evidence, does not prove the key's original provenance, and does not reconstruct a separate algorithm-handshake verification.
  - RSA, ECDSA, another Ed25519 key, another host, port or environment are outside scope. Missing or changed key material, a fingerprint mismatch, or a changed endpoint stops the process; none permits automatic replacement, renewed acceptance or fallback.
  - Strict checking remains required. `accept-new`, disabled checking, keyscan, automatic trust updates and fallback to another key remain prohibited.
  - `DEC-037` otherwise remains unchanged: live stage policy, secret-scope checks, deployment principal, implementation/root pins, incident owner/revision/digest, migration evidence and one-use execution authority remain separate gates. A root observer does not become the deployment principal.
  - This decision is documentary acceptance only. It neither proves an `SSH_KNOWN_HOSTS` pin has been provisioned nor proves a Release Status dispatch, trusted status result, staging health, deployment, resume, rollback or recovery.
- **Residual risk:** the original out-of-band provenance of the retained Ed25519 key is unverified and remains explicitly accepted only for this exact scope.
- **Consequences:** the default provider/VNC requirement remains in force for every scope outside this record. For the exact scope, a future authorized pinning task may rely only on this accepted key basis while still completing every other ordered gate and obtaining its own authority.
- **Depends on:** `DEC-037`; this decision narrows only its host-authentication prerequisite and does not modify its GitHub Environment contract.
- **Blocks:**
  - any automatic acceptance or replacement of a different key;
  - `SSH_KNOWN_HOSTS` provisioning until the separately required live policy and secret-scope gates are satisfied and a distinct provisioning authority exists;
  - Release Status dispatch, deployment, resume, rollback and recovery until all ordered gates and their separate authorities are satisfied.
- **Status:** `ACCEPTED_DECISION`.

### Accepted replacement — authenticated AEZA VNC, 2026-10-26

- **Decision source:** direct owner instruction in the CLB-91 continuation on 2026-10-26.
  The owner states that Ubuntu was reinstalled and the new key was confirmed through
  an authenticated AEZA VNC console. The agent did not independently operate that console.
- **Accepted by:** user.
- **Accepted at:** 2026-10-26.
- **Accepted contract:** only repository `koteev-m/clubs_bot`, environment `stage`,
  endpoint `178.20.209.5:22`, algorithm `ssh-ed25519`, fingerprint
  `SHA256:zpgtCw+yuSj+kjxAzuBb6TYMuEarfKtsLTg0g6htgTk`.
  This replaces the historical retained-key trust basis above for the current server;
  it is not an exception authorizing arbitrary newly observed keys.
- **Observed binding:** existing local known_hosts matches the accepted fingerprint;
  bounded read-only SSH on 2026-10-26 used strict Ed25519 checking with no keyscan,
  accept-new, trust update, alternative algorithm, proxy or fallback. No pin was rewritten.
- **Preserved gates:** exact endpoint/key matching, protected deployment principal,
  live Environment policy, source/image signature/provenance, shared flock, resource,
  schema and release FSM admission remain required. Another key/endpoint fails closed.
  No old incident authority or prod permission is transferred.
- **Execution boundary:** the owner separately authorized one exact ordinary stage
  update only after all mandatory admission gates, plus four-file docs publication.
  At that time the workflow's unverified keyscan prevented its use; no dispatch or
  runtime mutation occurred. PR #549 subsequently merged the reviewed pinned SSH
  implementation. This decision does not itself verify Environment provisioning,
  runtime admission or authorize deployment. Recovery/restore/Caddy/DNS/Hookah changes
  remain prohibited; future authorization cannot be inferred from this historical record.
- **Status:** `ACCEPTED_DECISION` (dated replacement within DEC-038).

## DEC-039 — Telegram identity владельца платформы

**Техническое уточнение принято 2026-10-28:** владелец принял [контракт А/Б, §29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract), подготовленный от `main 90b772ef117baa07b203ec6bad056873f51f8979`. Exact signed platform identity сохраняется и проверяется заново на каждом новом platform-onboarding endpoint. Приглашение/короткий код/legacy OWNER не заменяют её. Локальная реализация А разрешена отдельно; Б, публикация и runtime этим не разрешены.

**Уточнение от 2026-10-27 (принято владельцем):** DEC-040/041 уточняют будущего club owner до владельца разрешённых клубов клиентского пространства: один или несколько клубов, каждый по отдельной одобренной заявке. Приглашение открывает кабинет клиента, не club-creation grant. Работающий exact signed Telegram identity check системного владельца сохраняется; полномочия выдачи доступа и одобрения заявок не следуют из legacy OWNER. Прежний минимальный read-only scope — scope реализации DEC-039, а не запрет нового принятого продуктового outcome.

- **Context:** пользователь явно принял это продуктовое решение в задаче CLB-197 (2026-10-26). CLB-196 реализовал два локальных экрана, но не подтверждение личности владельца платформы.
- **Accepted by:** user.
- **Accepted at:** 2026-10-26.
- **Accepted contract:**
  - Системный владелец платформы определяется основным Telegram user ID из защищённой серверной настройки `OWNER_TELEGRAM_ID`, уже читаемой `AppConfig`.
  - Доступ к его кабинету требует валидированной Telegram initData, положительного configured ID и точного совпадения подписанного `user.id`; URL, query, client state и прежняя роль `OWNER` у другого пользователя этого доступа не дают.
  - Только системный владелец платформы сможет назначать владельцев клубов. Будущий владелец клуба сможет назначать сотрудников только своего клуба и не становится глобальным владельцем платформы.
  - Отсутствующая/некорректная настройка и недостоверная identity не предоставляют доступ. Реальный ID не попадает в Git, тесты, ответы API или логи.
  - Минимальная текущая реализация — read-only проверка доступа и подключение двух экранов; приглашения, назначения, DB migrations, выдача ролей и runtime rollout в неё не входят.
- **Relation to DEC-005:** legacy `Role.OWNER` сохраняет прежний GLOBAL scope и существующие проверки endpoints. Этот record не переосмысляет прежние назначения, не создаёт второй role catalogue и не разрешает автоматическую запись `OWNER` в БД. Проверка кабинета — узкое подтверждение platform identity, не способ получить полномочия других legacy endpoints.
- **Remaining boundary:** отдельного `CLUB_OWNER` пока нет. Представление/permissions/invitation lifecycle будущего club owner требуют отдельной реализации в рамках принятой изоляции; текущая проверка сама по себе не разрешает выдавать назначения.
- **Navigation:** bounded `mode=platform-owner` выбирает проверяемую presentation, но не authority; canonical guest `/app`, support flows, DEC-003 pilot scope и DEC-007/017 cutover gates сохраняются.
- **Depends on:** `DEC-005`, `DEC-007`, `DEC-017`.
- **Status:** `ACCEPTED_DECISION`.


## DEC-040 — независимые клиенты и разрешённые клубы

**Техническое уточнение принято 2026-10-28:** [§29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract) добавляет точный `client.application.manage` вне legacy RBAC. Invitation claim может idempotently provision минимального `users` по проверенной identity без предварительного `/start`; preview/GET ничего не создаёт. Membership и grant выдаются только отдельным platform confirmation. Revoke деактивирует scoped доступ без удаления пространства/заявок/клубов; restore перечисляет возвращаемые прежние actions/clubs явно, без all-clubs inheritance и переноса владения. Указанная ниже прежняя boundary «mutation authority ещё не утверждена» — состояние решения на 2026-10-27; для А она заменена этим уточнением.

- **Status:** `ACCEPTED_DECISION`; новая функциональность `ACCEPTED_NOT_IMPLEMENTED`.
- **Accepted by / at:** владелец продукта, 2026-10-27, прямой контракт текущей задачи.
- **Основание:** раздел «Клиенты, заявки и брендированные боты: решение от 27.10.2026» в [актуальной концепции](https://docs.google.com/document/d/1f354krq6YLXEc82vm9NB8gNUGvbIR8SrEm6KbW1DB1U/edit), прочитан 2026-10-27. [Рабочий журнал](https://docs.google.com/document/d/1I4m-kQvDjQ6xTNXh5t6pcdtrpNn9dGSVSgOGuWwwtQ4/edit) прочитан как контекст, не спецификация/runtime evidence. `CONCEPT_SOURCE.md` остаётся неизменяемым историческим источником.
- **Accepted contract:** общая платформа обслуживает независимые клиентские пространства; клиент содержит один клуб или сеть, каждый клуб принадлежит ровно одному клиенту. Пользователь, клиент, клуб и подключение бота — отдельные понятия. Нет ограничения «один Telegram-аккаунт — один клуб». Сотрудник не наследует всю сеть; владелец клиента управляет только разрешёнными клубами. Platform owner — отдельная authority, без автоматического operational impersonation.
- **Isolation:** приватные данные гостей, брони, обращения, финансы, API, файлы, уведомления, очереди и кэши изолированы. Посещение гостем публичных клубов разных клиентов не раскрывает его историю между клиентами. Общий бот может показывать публичные карточки клубов независимых клиентов по [§29.26](PRODUCT_SPEC.md#platform-public-guest-catalogue). Брендированный бот ограничен своим клиентом и разрешёнными клубами.
- **Relation:** `DEC-003` — AMEND трактовки пилота/ближайшего outcome, один реальный пилот сохраняется; `DEC-005` — KEEP legacy GLOBAL semantics, AMEND будущей client authority; `DEC-007` — AMEND границ каталога; `DEC-039` — KEEP exact platform identity, AMEND будущего club-owner scope. Это item-level дополнение по `DEC-026/D`, без принятия иных capabilities.
- **Boundary:** существующие клубы не распределяются по клиентам автоматически. Общая кодовая база/серверная часть достаточны; универсальная CRM, отдельный сервис и обязательная БД/сервер на клиента не требуются. Узкая схема read membership/grants утверждена владельцем 2026-10-27 в [§28 PRODUCT_SPEC](PRODUCT_SPEC.md#client-context-technical-contract); перенос legacy данных, mutation authority и onboarding ещё не утверждены как техническая реализация.
- **Traceability:** `CLNT-001`, `CLNT-002`, `CLNT-007`, `CLNT-009`, `CLNT-010` в [target overlay](PRODUCT_SPEC.md#client-onboarding-contract).

## DEC-041 — кабинет клиента и отдельная заявка на каждый клуб

**AMEND, принято владельцем 2026-10-29:** обязательное согласование каждого заведения
и новый путь claim → код → owner confirm заменены прямым указанием владельца:
ссылка → явное «Принять приглашение» → кабинет → «Создать заведение» в пределах
общего лимита клиента. При выдаче нового приглашения platform owner задаёт лимит
(по умолчанию 1), затем только он может явно менять его. Дополнительные места
согласуются вне приложения; тарифы, платежи и подписки не вводятся. Снижение ниже
числа всех созданных заведений запрещено, архивирование место не освобождает.
Существующим клиентам лимит не назначается автоматически; чтение и работа с
существующими заведениями сохраняются. Старые pending invitations не активируются.
Автопринятие допустимо только для нового пустого кабинета, не доступа к чужим данным.
Ссылку может принять её фактический получатель; отзыв не отменяет прошлые действия
или раскрытие данных. Атомарность, fresh signed initData, expiry/revoke/reissue,
изоляция и отсутствие GLOBAL прав сохраняются. Подробный действующий контракт —
[§29.10](PRODUCT_SPEC.md#simplified-client-onboarding). Записи 2026-10-27/28 ниже
сохранены как история; противоречащие части больше не задают новый основной путь.
Новый DEC/CLB ID не создаётся; implementation и runtime evidence фиксируются отдельно.

**Техническое уточнение принято 2026-10-28:** полный [schema/API/lifecycle/UX контракт А/Б, §29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract) принят прямым решением владельца без нового DEC/CLB. Invitation живёт семь суток; получатель явно подтверждает свой Telegram-аккаунт и сообщает одноразовый код отправителю в исходном личном чате. Platform owner сверяет код у зафиксированного кандидата и отдельным авторизованным действием выдаёт доступ; код не credential. Submitted-поля неизменяемы; rejected/cancelled конечны; approved не истекает автоматически и может быть отменена только платформой до использования. Одна заявка — один клиент, один автор и одно заведение; отказ новой заявки не затрагивает существующие клубы. Commercial reference/дата/подтверждение фиксируются вручную, без платежей/проверки оплаты. Локальные tests используют synthetic references. Минимальный профиль и атомарное создание private-клуба — **Б, не реализация А**. Прежняя boundary ниже фиксирует состояние на 2026-10-27; открытые invitation/transition/atomicity choices закрыты указанным контрактом, а факт готовности определяется отдельным implementation evidence.

- **Status:** `ACCEPTED_DECISION`; end-to-end путь `ACCEPTED_NOT_IMPLEMENTED`.
- **Accepted by / at / basis:** владелец продукта, 2026-10-27; тот же прямой контракт и прочитанный раздел концепции, что в `DEC-040`.
- **Accepted contract:** приглашение подтверждает человека и открывает «Мои клубы», но не выдаёт неограниченное право создания и не заменяет одобрение даже первого клуба. На каждое первое и последующее заведение нужна отдельная заявка: **черновик → отправлена → согласование → одобрена / отклонена / отменена**. Только системный владелец платформы одобряет конкретное заведение после коммерческого согласования. Один счёт может покрывать несколько клубов, но разрешения учитываются отдельно; платёж не равен одобрению, автоматический биллинг вне scope.
- **Creation:** одобрение разрешает создание одного конкретного клуба; повтор/конкурентный запрос не создаёт дубль. Доступ клиента, решение по заявке, создание непубличного клуба, настройка и гостевая публикация — разные состояния. Отказ/отмена новой заявки не отключает работающие клубы. Отзыв приглашения и отзыв выданного доступа не тождественны; отзыв конкретного доступа не удаляет данные автоматически.
- **UX:** приглашение → подтверждённый кабинет → заявка → решение платформы → непубличный клуб → сохранённый профиль → повторный вход/продолжение настройки → новая заявка на второй клуб без повторной регистрации/приглашения. До одобрения нет рабочего действия создания клуба. «Мои клубы» показывает разрешённые клубы, настройки, заявки и «Подключить заведение»; при нескольких клубах контекст выбирается явно. Платформа видит клиентов, заявки, решения и связанные клубы. Визуальная основа и работающая авторизация сохраняются.
- **Relation:** `DEC-003` — bounded onboarding outcome не требует полного мастера/сетевой аналитики; `DEC-005/039` — нет автоматического GLOBAL OWNER, platform identity сохранена; `DEC-017` — reuse и отдельный guest cutover. Старый draft «приглашение даёт club-creation grant» заменён; `DEC-020` относится к guest-list invitations и не управляет клиентским приглашением. `DEC-035` не позволяет обойти одобрение заявки через шаблон/клонирование и не расширяется этой правкой.
- **Boundary:** точные переходы отмены/пересмотра, протокол приглашения и атомарность approval consumption + club + assignment + permission + audit требуют отдельного технического контракта, см. [короткий блок решений](PRODUCT_ROADMAP.md#client-open-design). Принятые состояния и отсутствие дублей уже обязательны.
- **Traceability:** `CLNT-003`–`CLNT-006`, `CLNT-010`; [UX и приёмка](PRODUCT_SPEC.md#client-onboarding-contract).

## DEC-042 — брендированные Telegram-подключения общей платформы

**Уточнение владельца от 10.12.2026, принято.** Индивидуальный Telegram-бот принадлежит владельцу бизнеса. Владелец непосредственно, раздельно для каждого действующего назначения управляющего клуба или менеджера конкретного заведения, выдаёт и отзывает просмотр состояния, управление оформлением, настройку приветствия, гостевого меню и доступ к ссылке и QR. Переделегирование и передача владения этой выдачей не предусмотрены. Создание, перепривязка, отключение, удаление и credentials не входят в делегирование. С прекращением назначения доступ теряется. Новое назначение не возобновляет прежнюю выдачу. Сетевой управляющий и действующие контентные, профильные, кадровые и финансовые права сохраняют собственную семантику.

**Первый выпуск «Микс», выбор владельца 15.12.2026.** После закрытой проверки через Start и явной публикации владельцем индивидуальный бот одного клуба работает без повторяющегося ручного продления. Потеря контроля, смена владельца и нарушение доверия останавливают доступ. При восстановлении требуется свежая проверка. Решение о механизме принято. Фактический выпуск и допустимость остаточного риска незамеченной передачи согласуются отдельно после [нативной проверки](../ops/managed-bot-self-service.md#native-mix). [Контракт первоначального предпросмотра](../ops/managed-club-bot-preview.md) сохранён для истории.

**Уточнение границы от 2026-10-28:** этап А из [§29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract) использует единственное серверное platform connection для подтверждения identity и клиентских actions. `ci_`/client entry — navigation и перенос invitation secret, не bot/client authority. Managed Bots, token lifecycle, branded ingress/outbound и полная многоботовая tenant isolation не реализуются и не объявляются выполненными результатом А.

- **Status:** `ACCEPTED_DECISION`; закрытый вход одного клуба проверен на Stage. Многоботовый рабочий выпуск остаётся `ACCEPTED_NOT_IMPLEMENTED`.
- **Accepted by / at / basis:** владелец продукта, 2026-10-27; тот же прямой контракт и прочитанная концепция, что в `DEC-040`.
- **Accepted contract:** отдельные брендированные боты клуба/сети используют общий backend, код и процесс обновления, без копии проекта на клиента. Гостевой бот обслуживает один клуб либо явно определённый набор клубов одного клиента; у клиента могут быть несколько брендов/ботов. Один гостевой бот не объединяет независимых клиентов. Количество клиентов, клубов и ботов не обязано совпадать.
- **Platform entry, AMEND 30.11.2026:** `@NightConcierge_Bot` сохраняет рабочие кабинеты и одновременно становится публичной витриной всех опубликованных клубов. Одиночный брендированный бот сразу открывает свой клуб, сетевой показывает разрешённые клубы одного клиента и пропускает выбор при одном результате. Прямые ссылки на клуб открывают его. [§29.26](PRODUCT_SPEC.md#platform-public-guest-catalogue) разделяет навигацию, подтверждённую идентичность и доверенное подключение. Действующий fallback сохраняется.
- **Preferred mechanism:** Telegram Managed Bots: пользователь подтверждает создание и владеет ботом, платформа управляет подключением. Предлагаемый username не гарантирован. Подключение ранее созданных ботов и передача владения не спроектированы и не приняты как детали реализации.
- **Security:** сервер проверяет бот → клиент → разрешённый клуб → конкретное действие человека. initData проверяется токеном доверенно определённого бота, без перебора токенов; исходящие сообщения используют нужное подключение. URL, username, client state и подставленные IDs не дают прав. Токены и чувствительные данные не раскрываются.
- **Relation:** `DEC-040/041` задают клиентские границы и одобрение клуба; `DEC-007` — AMEND guest entry; `DEC-017` — KEEP explicit cutover; `DEC-039` — KEEP platform identity. Managed Bots не принимают автоматически отложенные bot-to-bot, Business Bots, Guest Mode или AI capabilities.
- **Official verification, 2026-10-27:** [Managed Bots](https://core.telegram.org/bots/features#managed-bots), [ManagedBotUpdated](https://core.telegram.org/bots/api#managedbotupdated), [getManagedBotToken](https://core.telegram.org/bots/api#getmanagedbottoken) прочитаны. Поддержка Telegram не доказывает поддержку установленного SDK; конкретная проверка и gaps — [delta review](CONCEPT_CODE_GAP.md#client-bot-delta).
- **Traceability:** `CLNT-007`–`CLNT-010`; [технические решения](PRODUCT_ROADMAP.md#client-open-design) остаются предложениями до отдельного принятия.


## Уточнение DEC-004/005/040/041: staff-контракт, 2026-11-08

**ACCEPTED_DECISION**, прямое утверждение владельца продукта в продолжении
`CLB-owner-team`, без нового DEC/CLB номера. Все пять подготовленных пунктов и
технические инварианты приняты с явными уточнениями: creator как owner этого
этапа; только owner team.manage; фиксированные CLUB packages; приглашение/claim/
owner confirmation; никакого восстановления inactive membership владельцем;
атомарная замена/disable; повторный допуск только новым приглашением и двумя
подтверждениями. Точная матрица и границы — [PRODUCT_SPEC §29.16](PRODUCT_SPEC.md#owner-team-contract)
и [staff-контракт](../ops/owner-team-contract.md).

DEC-004 остаётся набором ролей, не самостоятельной permission matrix. DEC-005
сохраняет legacy OWNER/GLOBAL и target distinction floor manager; новых legacy
assignments нет. DEC-040/041 сохраняют client isolation и отдельную platform
authority. Прямое принятие нового пустого client cabinet из AMEND 2026-10-29
не переносится на staff invitation к существующим private данным. Принятие
контракта не означает implementation/release/runtime acceptance; DEC-013/014/022
и initial allocation catalogue/configuration boundary DEC-031 не изменяются.

<a id="owner-manager-model-decision"></a>
## Уточнение DEC-004/005/040/041: управление клубом — 2026-11-09

**Историческая граница:** девять target ролей и creator-only hierarchy здесь
читаются с [принятым AMEND от 2026-11-10](#role-model-20261110-decision).
Existing preparation/packages и результаты прошлого этапа этим не мигрируются.

- **Status:** `ACCEPTED_DECISION`; direct owner instruction 2026-11-09, новая
  локальная задача `CLB-owner-manager-ux`, base `16761e43887036688028358524847db1af0e5326`.
  Новый номер решения/карточки не создаётся.
- **AMEND целевого catalogue:** Владелец сети, Владелец клуба, Управляющий сети,
  Управляющий клуба, Менеджер, Менеджер входа, Финансовый менеджер, Промоутер, Гость.
  Отдельного Host нет; обязанности по столам входят в Менеджера. Менеджер входа
  отдельно отвечает за QR, списки, поиск и регистрацию прихода по DEC-021. DJ, Администратор клуба,
  Менеджер зала и прежние сетевые административные должности не входят в актуальный
  основной target catalogue. Старые формулировки DEC-004/005 остаются историей.
- **KEEP технической совместимости:** существующие ENTRY_MANAGER/MANAGER/CLUB_ADMIN
  и их fixed client CLUB packages из решения 2026-11-08 не переименовываются,
  grants не расширяются, assignments не мигрируются. Legacy roles/records/contracts
  сохраняются до отдельной безопасной миграции. Отсутствие Host в target не разрешает
  удалить его технические записи или выдать ENTRY_MANAGER QR/check-in.
- **AMEND owner/preparation UX:** владелец контролирует свой клуб и результаты,
  ответственный выполняет разрешённую конфигурацию в одной Mini App. После private
  creation — делегировать / самостоятельно / позже. Отдельный сохраняемый процесс
  подготовки, передача на проверку, owner accept/return с причиной; состояние
  подготовки не является публичностью или booking authorization. Владелец сохраняет
  отдельный доступ к уже разрешённым настройкам и полной проверке готовности.
- **KEEP invitation/access invariants:** прежний двухэтапный staff flow; temporary
  CLUB_ADMIN только целиком по существующей authority и без ownership/team/денег.
  Назначение не авторизует само по себе, каждый write/replay проверяет current
  membership/grants/assignment и exact club/client. Снятие задачи и отзыв grants —
  отдельные действия. Versions/idempotency/audit/atomicity/revoke fences обязательны.
- **AMEND calendar UX, KEEP domain contracts:** три области с default upcoming;
  business date отдельно от фактических дат открытия/закрытия, явный выбор при
  неоднозначности; weekly/holiday/exception/IANA/DST/version/protected-data contracts
  сохраняются. Save rules и materialize persistent nights раздельны; auto
  booking/event/HOLD/publication и изменение связанных bookings исключены.
- **Сеть — принятая модель, будущая реализация:** управляющий сети видит только
  назначенные клубы/реальные показатели/готовность. Полные настройки, network grants,
  GLOBAL authority и рабочий сетевой кабинет не создаются; координационные действия
  требуют отдельной permission model. Владелец сети и клуба не владельцы платформы.
- **Будущие решения:** precise nine-role permission matrix, безопасные mappings и
  migrations, network coordination authority; новые роли не разрешают прежние
  pending operational decisions DEC-006/012/014. Границы DEC-013/022/031 сохранены.
- **Traceability:** [PRODUCT_SPEC §29.17](PRODUCT_SPEC.md#owner-manager-model),
  [принятый контракт](../ops/owner-manager-contract.md),
  [roadmap](PRODUCT_ROADMAP.md#owner-manager-sequence).
  Принятие не равно local PASS, публикации, deployed revision или runtime readiness.

<a id="role-model-20261110-decision"></a>
## Уточнение DEC-004/005/006/040/041: восемь ролей — 2026-11-10

В части пользовательского каталога действует [последующее решение о шести ролях](#manager-access-v123).
Ранее принятые границы доступа и внутренние назначения сохраняются.

- **Status:** `ACCEPTED_DECISION`; direct owner instruction в задаче
  `CLB-role-model-revision`, base `5550b944990d8c1c93c0a5012d31db209f93ea6d` после PR #567.
  Нового DEC ID нет; DEC-006 переведён из pending в accepted только в указанном scope.
- **Уточнение 25.11.2026.** Владелец платформы подтверждает владельца бизнеса и устанавливает
  изменяемый лимит заведений. Новые клубы в пределах лимита сервер привязывает при создании.
  Для прежних клубов нужна проверка происхождения. Независимые назначения сохраняются.
  Полномочия владельца на настройки ограничены просмотром. [Подробности в §29.18](PRODUCT_SPEC.md#подтверждение-бизнеса-и-управление-клубами).
- **Уточнение 26.11.2026.** Владелец утвердил одно явное принятие новой
  клиентской или служебной ссылки авторизованным получателем. Кандидатская
  привязка и прежний протокол существующих ссылок сохраняются. Управляющий
  сети редактирует настройки назначенных клубов и назначает их управляющих.
  [Контракт приглашений и возврата](PRODUCT_SPEC.md#service-invitations).
- **AMEND catalogue:** Владелец бизнеса, Управляющий сети, Управляющий клуба,
  Менеджер, Менеджер входа, Финансовый менеджер, Промоутер, Гость. Один Владелец
  бизнеса заменяет владельцев сети/клуба независимо от числа клубов. Platform owner
  остаётся отдельной authority. Host отдельно не возвращается.
- **Рост/профессии:** при одном клубе сетевой кабинет необязателен; второй клуб
  развивает существующее client space без переноса данных/автоматического изменения
  прав. Управляющий сети необязателен. DJ/бармен/официант и другие профессии этого
  этапа — будущие personnel/artist cards и назначения на смены, не обязательные
  RBAC-роли. Music/history сохраняются; upload access — будущее решение.
- **Владелец бизнеса:** показатели всех своих клубов, готовность, посещения,
  результаты и финансовые итоги закрытых смен; назначение/отзыв network/club managers.
  Повседневная конфигурация не его основная работа. Emergency management recovery
  требует отдельного безопасного контракта, а не GLOBAL bypass.
- **Управляющий сети:** просмотр, отчётность и настройка явно назначенных клубов;
  может назначить их club managers, но не другого network manager. Ownership и
  platform authority не передаются.
- **Управляющий клуба:** полная ответственность за конфигурацию конкретного клуба,
  разрешённые настройки, залы/столы/календарь/ночи/booking rules; назначение manager,
  entry manager, financial manager и promoter; поручение отдельных разделов менеджеру.
- **Менеджер:** столы/брони/посадка/зал; отдельные разрешения на настройку залов,
  ночей, профиля и booking rules. Delegation не передаёт ownership, staff management,
  financial shift authority или другие клубы.
- **Финансовая изоляция:** scope и capability независимы, server-enforced во всех
  reports/revenue/closed shifts/deposits/operations/aggregates/exports/analytics APIs
  и связанных private данных. Owner — свои клубы; network manager — назначенные;
  club manager — явно разрешённые, без automatic network analytics; manager —
  минимум необходимого своего назначенного клуба по отдельным permissions; finance
  manager — свой явно назначенный club/shift. Membership/assignment/common client
  сами по себе не дают financial reports; promoter booking не даёт finance access.
- **DEC-006 scope принят:** promoter booking в любом клубе той же сети только с
  explicit active club assignment и соответствующим permission. A/B/C из пяти
  клубов не включает D/E. Свои bookings/допустимые statuses доступны; чужие
  bookings/lists, check-in, seating, деньги/финансы и staff этим не разрешены.
  Каждая бронь требует signed identity, current membership/authority, exact client/
  club, active promoter assignment, открытой canonical night, rules/availability/
  HOLD invariants, confirmation, idempotency и audit. Это target, не guest cutover.
- **Attribution принято:** источник booking/связь стола — от клуба либо конкретного
  промоутера; отдельно financial mode. «От промоутера» не означает его оплату,
  «от клуба» не означает бесплатно. Один enum для source и monetary mode запрещён.
  GL-006 и TOPS-002 сохраняются с этим разделением.
- **Граница решения 10.11.2026.** Объём кабинетов, иерархия выдачи и отзыва,
  раздельное делегирование, быстрая посадка и денежная запись уточнены
  [решением владельца от 27.11.2026](#club-operations-20261127-decision).
- **Оставалось PROPOSED на 10.11.2026:** exact permission registry/scope mapping, issuer/delegation/
  revoke/grant-writer contract и migration; attribution fields/assignment link,
  same-club picker/manager view, correction authority/reason/audit/dedup и handling
  cancel/no-show/table move/revoke/history; детальные correction UI, финансовые
  режимы и promoter rewards. Network emergency recovery и music upload не приняты.
  DEC-012, DEC-010/011/020/021 и ограничения DEC-013/014/022/031 не закрываются
  сверх явно указанного здесь scope; DEC-006 не принимает analytics/quotas/rewards.
- **Compatibility:** legacy roles/GLOBAL semantics, existing client packages,
  assignments, grants/tombstones, two-step invitation и current writer сохраняются.
  Creator-only team API не становится делегированным через новое название роли.
  В этой задаче production code/grants/schema/routes/real data не меняются.
- **Traceability:** [PRODUCT_SPEC §29.18](PRODUCT_SPEC.md#business-role-model-20261110),
  [roadmap](PRODUCT_ROADMAP.md#role-model-20261110-sequence),
  [gap delta](CONCEPT_CODE_GAP.md#role-model-20261110-gap),
  [PROPOSED техническая модель](ROLE_WORKSPACES_PROPOSED.md#role-model-20261110).
  Принятие направления не означает implementation, runtime readiness или новую выдачу.

<a id="role-assignment-foundation-20261110"></a>
## Техническое разрешение: CLB-role-assignment-foundation — 2026-11-10

- **Status:** `ACCEPTED_DECISION`, прямое решение владельца в этой задаче;
  отдельный новый DEC ID не вводится, предыдущие records сохраняются.
- Приняты пять направлений [assignment contract §0](ROLE_ASSIGNMENT_CONTRACT_PROPOSED.md):
  независимые assignments/delegations/admission и virtual sources; exact scopes
  и independent lifecycle writers; terminal tombstones/epochs/explicit regrant;
  compatibility classification/staged cutover; client lock/CAS/durable current-state
  replay/transactional audit/stale-response fencing.
- Разрешён только local additive persistence/evaluator/internal operations/guards
  и disposable tests. Это **не** принятие всех permission codes/пакетов матрицы,
  не production role activation и не разрешение перенести старых сотрудников.
- [Фактическая inactive foundation](AS_BUILT.md#role-assignment-foundation--local-inactive-2026-11-10)
  не устанавливает production policy/ownership/TARGET-invitation providers и не
  меняет существующий authorization reader. Platform authority отдельно.
- Следующая граница: source-aware platform adapter и all-writer/reader/seed gates
  до любого reviewed cutover. No grants/backfill, stage/prod, publication/deploy.

<a id="club-operations-20261127-decision"></a>
## Кабинеты управляющего клуба, менеджера и быстрая посадка — 27.11.2026

- **Status:** `ACCEPTED_DECISION`, прямое решение владельца от 27.11.2026.
  Актуальный контракт описан в [PRODUCT_SPEC §29.19](PRODUCT_SPEC.md#club-operations-20261127).
  Он уточняет восьмиролевую модель и DEC-004/005/008/009/018/029/031 для этого этапа.
- Управляющий клуба управляет нижестоящими назначениями и ожидающими ссылками
  независимо от личности прежнего отправителя. Принятые назначения переживают
  отзыв отправителя, его ожидающие ссылки и конфигурационные делегирования
  прекращают действовать. Делегирование расписания, формирования ночи и привязки
  события имеет разные границы. В делегирование менеджеру привязка не входит.
- Утверждены клубная работа с бронями и столами, walk-in и посадка по брони,
  отдельные денежные полномочия записи уже полученных средств и чтения операций
  столов, клубный справочник распределения с основной категорией, снимками имён и
  версией формы, а также отдельный допуск к закрытой финансовой отчётности.
- Запись денег использует совместимый существующий контракт смен и блокировки
  закрытых итогов. Общее решение DEC-012, новые правила открытия/закрытия смены,
  исправления, возвраты и онлайн-эквайринг остаются отдельными вопросами.
  Новый кабинет не активирует гостевой cutover и режимы входа или лояльности.
- Разрешены локальная реализация, одноразовые проверки и независимое ревью.
  Результат ручной приёмки прежнего этапа отражён в
  [документации Stage](../ops/CLB-INVITATION-AND-NAVIGATION-UX.md#мобильная-проверка).

<a id="automatic-club-operations-decision-20261127"></a>
## Автоматическая готовность нового клуба и составная оплата — 27.11.2026

- **ACCEPTED_DECISION.** Последнее уточнение владельца заменяет предварительное
  предложение о ручной активации кабинетов. Владелец платформы подтверждает
  владельца бизнеса и задаёт лимит. Для созданного им нового клуба техническая
  готовность определяется автоматически по сохранённым настройкам и точным связям.
- Для совместимых новых клубов V073 заполняется штатно при подготовке защищённых
  ночей и столов. Старые и неоднозначные данные требуют отдельного безопасного
  перехода. Будущие брони разрешены в пределах правил, гостевой cutover остаётся
  отдельным решением.
- Первичный депозит и доплата поддерживают комбинированную оплату. Две
  положительные суммы по способам оплаты хранятся в одной операции. Распределение по категориям ведётся
  отдельно. Общая сумма учитывается один раз.
- Смена автоматически открывается для начавшейся рабочей ночи и восстанавливается
  после перезапуска. Финансовый менеджер отвечает за закрытие после сверки.
  Остальные границы DEC-012, полный кабинет финансового менеджера и публикация
  остаются отдельными этапами. [Утверждённый контракт](PRODUCT_SPEC.md#automatic-club-operations-20261127).

### Рабочая панель клуба — 28.11.2026

**ACCEPTED_DECISION.** Владелец утвердил компактную панель менеджера и
управляющего, прямой вход при одном доступном клубе и постоянную навигацию
«Смена», «Брони», «Столы», «Финансы». Перенос стола и времени выполняется
одной операцией. После отмены и переноса на другой стол доступна прямая посадка
на освободившийся стол после проверки его состояния. [Спецификация](PRODUCT_SPEC.md#club-manager-workspace-20261128).

### Уточнение рабочей панели управляющего клуба · 26.12.2026

**ACCEPTED_DECISION · CLB-CABINETS-UX-03.** Владелец принял А с уточнениями
03.1 и разрешил локальную реализацию в CB1. Только для управляющего клуба
к четырём рабочим разделам добавлена пятая вкладка «Клуб». Доступность
финансов и каждого действия зависит от действующих полномочий. Приоритет
на смене у ближайших гостей. Разбивка по залам открывается из «Столов».
Подтверждённый платёж не удостоверяет полный расчёт. DEC-021 сохранено.
Принятие прототипа не означает приёмки сборки или разрешения публикации.

<a id="proposal-decisions-20261203"></a>
## Материалы для будущего уточнения AI и дизайна — PROPOSED, 2026-12-03

| Существующее решение | Материал для дальнейшего выбора |
| --- | --- |
| `DEC-001` | [Дизайн-бриф](GUEST_SHOWCASE_DESIGN_PROPOSED.md): знак платформы, бренд клуба и афиша различаются; публичное имя не выбирается этой работой. |
| `DEC-002` / `DEC-016` | [AI-направление](AI_ASSISTANT_DIRECTION_PROPOSED.md): имя, точка входа и состав первого этапа остаются открытыми. |
| `DEC-027` | Предложены источник, период, актуальность и статус ответа; отделение факта от гипотезы описано для принятия, без автоматического закрытия решения. |
| `DEC-024` | Проактивные отклонения/рекомендации отложены до определения метрик, порогов, аудитории и доставки. |
| `DEC-042` | Принятое направление Managed Bots сохранено; будущая интеграция с помощником не объявлена реализованной и не активируется этой документацией. |

Дополнительные вопросы о данных, провайдере, расходах и автоматизации
собраны в [предложении по помощнику](AI_ASSISTANT_DIRECTION_PROPOSED.md#12-открытые-решения-и-дальнейшая-фиксация).

## Уточнение DEC-004/005/032: доступы менеджера клуба — 2026-12-10

Управляющий явно выдаёт и отзывает конкретные доступы для действующего
назначения менеджера своего клуба. В карточке сотрудника «Доступы» показывают
настройки и возможности гостевой программы. «Выбрать все доступные» выбирает
только показанные возможности. Подтверждается конкретный набор, который
сервер проверяет и применяет целиком с учётом актуальной версии.

Подготовка и публикация релизов, подборок и фотоотчётов разделены.
Действующие права на редактирование профиля сохраняют прежние возможности
работы с фотоотчётами. Новости требуют отдельного доступа менеджера и права
на соответствующий материал. Право автора новости действует в том числе при
отправке. Контентные доступы не меняют правила назначения сотрудников,
передачи прав, финансового кабинета и рабочих поручений.

<a id="manager-access-v123"></a>
## Индивидуальные полномочия менеджера · CLB-MANAGER-ACCESS-V1

**ACCEPTED_DECISION.** В рамках DEC-004/005/032 сохраняется одна роль менеджера
клуба. Управляющий задаёт должность и персональный состав полномочий как при
приглашении, так и в действующем назначении. В актуальной модели шесть
пользовательских ролей — владелец бизнеса, управляющий сети, управляющий клуба,
менеджер, промоутер и гость. Вход и финансы совмещаются с другими направлениями
менеджера. Шесть готовых наборов дополняются ручным выбором. Закрытие смены
требует отдельного полномочия. История, уже выданные приглашения и внутренние
основания доступа сохраняются. Команда владельца и управляющего сети, а также
прямые поручения владельца любому сотруднику отнесены к следующей задаче. Для работы только с контентом не требуются права на профиль,
расписание, контакты гостей, брони и деньги. Существующие сотрудники сохраняют
свои права. Условия DEC-025 и DEC-033, финансовые ограничения и границы клуба
сохраняются. Состав наборов и пересекающиеся разрешения описаны в
[§29.19 продуктовой спецификации](PRODUCT_SPEC.md).
