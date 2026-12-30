# Первичный dependency-aware roadmap

Roadmap задаёт последовательность проверяемых outcomes, а не календарные сроки, capacity или story points. Он не означает, что рекомендации приняты. Любая production реализация выполняется отдельными задачами с code/tests/Gradle gates.

`DEC-026/D` принят и больше не является unresolved governance blocker. Initial eight disputed capabilities из [CONCEPT_CODE_GAP.md](CONCEPT_CODE_GAP.md) теперь имеют item-level classifications: семь `AMEND` и один `DEFER`. Classification не означает `AS_BUILT`, implementation start или автоматическое включение в navigation; accepted boundaries размещены только в будущих phases ниже.


<a id="client-delivery-sequence"></a>
## Текущий связанный outcome: клиентское подключение (2026-10-27)

**Актуальное уточнение владельца, 2026-10-29:** результаты 2–3 ниже сохраняют
исторический А/Б порядок, но их обязательные код/заявка/отдельное approval заменены
[§29.10](PRODUCT_SPEC.md#simplified-client-onboarding): приглашение с лимитом 1 →
явное принятие → один private club → повторный вход → увеличение лимита owner до 2 →
второй private club. Разрешена локальная реализация и изолированные проверки от
`c0df96b520e4e1f6bfe97a27ce7b17546d694505`; публикация/Stage/Telegram не разрешены.
Дополнительные места согласуются вне приложения; старые записи остаются историей.
Managed Bots и остальные outcomes 4–5 не включаются в эту работу.

Authority `DEC-040`–`DEC-042`; полный onboarding/multi-bot target остаётся `ACCEPTED_NOT_IMPLEMENTED`. Это ближайшая последовательность по прямому решению владельца, а не ожидание завершения всех прежних phases 1–6. Она не объявляет Private Support Loop завершённым и не расширяет его acceptance. Полный no-code master из Phase 7 остаётся последующим outcome.

**Обновление 2026-10-28:** read-основа включена в предоставленный main `90b772ef117baa07b203ec6bad056873f51f8979` после PR #551. Владелец принял [технический контракт А/Б](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract) и разрешил только локальную реализацию результата **А** (строка 2): приглашение → подтверждённый кабинет → заявка → решение платформы. [Локальная дельта](AS_BUILT.md#client-onboarding-a-local) и [checkpoint](../ops/PROJECT_STATUS.md) отделяют source wiring/проверки от stage/prod; main этой revision по предоставленному контексту ещё не развёрнут на staging. **Б** (строка 3) принят как target, но не разрешён к реализации этой задачей.

| Порядок | Проверяемый результат | Зависимость / граница готовности |
|---|---|---|
| 1 | Минимальная клиентская принадлежность и серверная проверка доступа с явным доверенным bot context | Первая задача ниже; без новых GLOBAL grants и автоматического распределения legacy клубов |
| 2 | Приглашение подтверждает человека и открывает «Мои клубы»; заявки сохраняются и проходят решение платформы | Результат 1; invitation/revocation и transition contract согласованы; создание до одобрения запрещено; `CLNT-AC-01/02/07` |
| 3 | Одобрение используется для одного непубличного клуба; профиль сохраняется, повторный вход продолжает настройку | Результат 2; выбран atomicity/draft visibility contract; повторы/конкуренция/rollback; `CLNT-AC-03/04/05/06/11` |
| 4 | Брендированное Managed Bots подключение использует тот же клиентский контекст, ingress/auth/outbound | Результаты 1–3; SDK adapter/upgrade и credential lifecycle согласованы; `CLNT-AC-09/10`, два синтетических подключения без реальных credentials |
| 5 | Полная синтетическая приёмка A×2/B и отдельно разрешённый operational pilot/cutover | Все `CLNT-AC-01`–`CLNT-AC-12`; guest/publication и реальные Telegram/runtime действия требуют отдельной задачи/разрешения |

**Продолжение Б, 2026-10-28:** после предоставленного merge PR #552 и main
`600f9b34d65abc07dfc38e86fb4c724469268827` владелец отдельно разрешил локально выполнить
строку 3: approved → один private club → сохранённый профиль → повторный вход.
Additive V063, exact grants, durable consumption и targeted legacy containment
рассматриваются вместе; отсутствие дочерних данных не считается доказательством
изоляции. [Source delta](AS_BUILT.md#client-onboarding-b-local) и
[checkpoint](../ops/PROJECT_STATUS.md) фиксируют проверенный объём. Managed Bots,
guest publication, полный мастер, multi-bot isolation и runtime rollout остаются
следующими отдельно разрешаемыми outcomes. Следующий delivery шаг после локальной
готовности — отдельная публикация через Draft PR.

<a id="managed-bots-proposed-sequence"></a>
### Специализированные боты — предложение порядка, 2026-10-28

Новое направление владельца и каталог специализаций сохранены в
[MANAGED_BOTS_DIRECTION.md](MANAGED_BOTS_DIRECTION.md). Принятые DEC-039–042,
CLNT-001–010 и таблица outcomes выше сохраняются. Следующий порядок — рекомендация
для будущего согласования, а не новая принятая phase, release scope или календарный план:

1. Завершить клиентский onboarding А/Б, invitation fix и Telegram acceptance.
2. Отдельно исследовать и согласовать Managed Bots connection lifecycle, SDK,
   permissions, хранение/ротацию credentials и маршрутизацию.
3. Первый брендированный гостевой бот клиента в границе DEC-042.
4. Оценить первый внутренний служебный бот с аналитикой либо оперативной информацией
   по реально доступным разрешённым данным.
5. Другие специализации добавлять по потребности; объединение модулей или отдельная
   bot identity выбираются отдельно, без автоматического бота на каждую функцию.

Состав первого релиза, тарифы, UX, архитектура и прежние pending choices
[client-open-design](#client-open-design) не разрешаются этой записью. Managed Bots
не являются prerequisite публикации текущего invitation fix. Stage acceptance
и будущий rollout остаются отдельными проверяемыми действиями.

<a id="client-first-implementation"></a>
### Одна первая реализационная задача: клиентский контекст и граница доступа

Новый номер CLB не назначен; CLB-196/197 и операционная CLB-91 не переиспользуются. Владелец отдельно утвердил §28 и разрешил локальную реализацию 2026-10-27. Результат первой задачи ограничен backend read context; фактическая проверка — в [checkpoint](../ops/PROJECT_STATUS.md).

**Результат:** backend умеет представить независимого клиента, подтверждённую связь пользователя с ним и разрешённые клубные назначения; один общий механизм проверяет клиент/клуб/действие, получая Telegram identity из доверенного bot context. Текущий платформенный бот остаётся единственным production adapter на этом этапе. Membership не даёт club creation, platform identity или все клубы автоматически. Минимальное чтение собственного контекста пригодно для будущих «Мои клубы», без фиктивных работающих кнопок.

**Конкретный scope, ACCEPTED 2026-10-27:** [технический контракт в PRODUCT_SPEC](PRODUCT_SPEC.md#client-context-technical-contract) определяет четыре additive-таблицы `clients`, `client_memberships`, `client_clubs`, `client_club_grants`, один permission `client.club.read`, fixed platform connection и `GET /api/client/context`, `GET /api/client/clubs/{clubId}`. Exact grants не попадают в legacy `user_roles`; FK/uniqueness, revocation, свежая identity, безопасные errors, migration compatibility и unit/Ktor/PostgreSQL матрица уже определены. Контракт схемы/API принят без расширения до onboarding. Ни runtime mapping, ни выдача реальных grants, ни публикация старой feature-ветки этим не разрешаются.

**DoD отдельной задачи:**

- Синтетические A (A1/A2) и B (B1): пользователь A с явными разрешениями читает A1/A2, B — только B1; сотрудник с назначением A1 не получает A2. Нет уникальности «Telegram user → один клуб».
- Чужие IDs, отсутствующее/отозванное членство, составление authority из роли одного назначения и scope другого отклоняются сервером. Зафиксирован безопасный общий error envelope без утечки чужих данных.
- Доверенная конфигурация выбирает существующее platform connection; поддельные URL/username/bot/client IDs и initData другого синтетического бота не меняют identity/authority. Нет token trial loop. Проверка `OWNER_TELEGRAM_ID` из DEC-039 и HMAC fix #550 сохраняются.
- Клиентская membership не создаёт клуб, заявку, grant или legacy GLOBAL роль. Existing assignments/data не переписываются и не распределяются автоматически; legacy behavior имеет явные regression checks, новые endpoints его не используют как обход.
- Минимальные новые persistence/read paths сохраняют контекст после перезапуска; тестовые clubs/memberships создаются только fixtures. Ktor test host проверяет auth/read/denials; Postgres IT проверяют ограничения/транзакции предложенной конкретной схемы; полная матрица находится в техническом контракте. Обязательные migrations/security gates, affected Kotlin detekt/ktlint и module tests проходят; полный JVM gate — по repository DoD/межмодульному scope.
- Документы получают bounded evidence; приглашения, заявки/одобрение, создание/publish клуба, Managed Bots credentials и runtime остаются следующими результатами. Первая задача не объявляет доказанной изоляцию всех legacy APIs/files/queues/caches — это обязательная проверка до activation нового клиентского пути.

<a id="client-open-design"></a>
### Оставшиеся существенные технические решения

**Граница после принятия 2026-10-28:** invitation protocol, семь суток, сверка кандидата кодом, exact grants/revoke/restore, application transitions/immutability, manual commercial record и atomic single-club/profile контракт А/Б теперь приняты в [§29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract). Их нельзя снова представлять как общие pending choices. Следующий список сохраняет исходные направления проектирования; открытыми остаются только не охваченные А/Б детали Managed Bots/credential lifecycle, guest publication/cutover и live migration. Локальная готовность А не разрешает автоматически ни публикацию, ни Б.

Продукт `DEC-040`–`DEC-042` принят; ниже disposition технических деталей. Только явно оставшиеся pending items блокируют зависимую реализацию:

1. **Принято 2026-10-27:** [schema/API/access contract первой read-задачи](PRODUCT_SPEC.md#client-context-technical-contract). Повторное принятие не требуется; независимая локальная проверка и отдельное решение о публикации/rollout сохраняются.
2. **Принято 2026-10-28:** invitation binding/expiry/revocation, transitions, минимальный профиль Б, атомарная граница consumption + club + grants + audit и rollback из [§29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract). А реализуется локально; Б остаётся отдельным разрешаемым этапом. Guest publication policy за границей private profile остаётся pending.
3. SDK upgrade либо ограниченный адаптер Managed Bots, доверенная привязка Telegram creator/bot к клиенту и разрешённым клубам; хранение, получение, ротация/отзыв credentials, прекращение управления и in-flight delivery. Подключение старых ботов и transfer ownership отдельно не спроектированы.
4. Явный mapping существующих клубов и план перехода текущего guest entry/публичности с проверками совместимости. Live bot setup, миграция данных, публикация и rollout требуют отдельного scope/разрешения.

## 1. Foundation already reusable

Следующие части имеют доказанный production/test foundation и не требуют переписывания «с нуля»: Ktor/DB bootstrap, webhook ingress queue, initData HMAC validation, RBAC/club-scope primitives, audit/redaction primitives, club/event persistence, layout/tables repositories, GuestList/invitation/check-in services, user/night visit uniqueness, deposit operation ledger, finance templates/shift freeze, support persistence/list/reply/delivery primitives, private `/start` minimal identity provisioning, music backend и deterministic analytics snapshot.

Reuse не означает keep-as-is: the secured DB HOLD branch is selected but its A3/React client contract is broken; query-string initData, incomplete role coverage, table-seating visit bypass, unwired availability/campaigns и canonical UI packaging должны быть разрешены до соответствующих slices. Private `/start` minimal identity provisioning is production-wired and tested; `/ask` still defensively verifies that identity.

## 2. Accepted first product slice

Статус: [`ACCEPTED_NOT_IMPLEMENTED`](slices/PRIVATE_SUPPORT_LOOP.md).

### [Private Support Loop](slices/PRIVATE_SUPPORT_LOOP.md)

`/start → idempotent minimal application-identity provisioning → private /ask → production-backed club selection → guest-selected support category → persisted ticket + initial message → minimal staff list/detail/thread/reply/take/resolve/close → truthful Telegram delivery гостю → RESOLVED / CLOSED`

#### Reusable foundation

- private bare Telegram `/start` and configured bot mention production path that ensures minimal application identity before welcome;
- `/ask` command, Telegram club-selection callback and support ticket creation path that defensively verifies the provisioned application user;
- support ticket/message persistence;
- generic RBAC/club-scope primitives plus the delivered exact-assignment support permission, bounded staff surface, accepted lifecycle and truthful persisted reply delivery;
- guest Telegram delivery primitive.

#### Completed bounded implementation

- Merged PR #479 at merge commit `20aced05258ab8972b455c59b8038e9a4361f34e` completes bounded `AS_BUILT` acceptance evidence `PSL-AC-01` through `PSL-AC-08`: private bare `/start`/configured mention provision one minimal identity keyed by Telegram user ID; sequential and controlled concurrent calls converge; failures are bounded; and a provisioned user reaches defensive private `/ask` verification.
- Production implementation: `app-bot/src/main/kotlin/com/example/bot/Application.kt:296-320`, `app-bot/src/main/kotlin/com/example/bot/di/BookingModules.kt:240-243`, `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:47-128,184-210,306-320`, and `core-data/src/main/kotlin/com/example/bot/data/security/ExposedUserRepositories.kt:42-67`.
- Evidence includes Telegram handler coverage, H2 sequential/minimal persistence and field-preservation tests, controlled PostgreSQL concurrency/failure integration tests, and the CI quality-gate self-check correction in `scripts/selfcheck-quality-gates.sh`/`scripts/validate-payment-hardening.py`.
- Merged PR #481 (feature commit `f625a1a1645edda5d7b6b7ab31972b9fea7af6ba`, merge commit `249dedc0c511ea27308bbe57ebf4612c0a68ed09`) completes bounded `AS_BUILT` acceptance evidence `PSL-AC-09` and `PSL-AC-10`: every private `/ask` path requires explicit production-backed club selection, removing the active-booking bypass; then the guest explicitly chooses one of seven accepted categories using the existing enum/wire mapping, without AI classification or a domain migration.
- PR #481 also establishes the exact-current-bot prompt trust boundary: lazy cached `getMe` identity, rejection of another-bot/forwarded/business/unsupported-origin reply targets, canonical full-prompt reconstruction, and strict callback/context parsing (`app-bot/src/main/kotlin/com/example/bot/Application.kt:296-305`; `TelegramClient.kt:26-70`; `TelegramGuestFallbackHandler.kt:185-342,409-563`). Handler and TelegramClient tests cover literal wires, all seven resulting topics, `Long.MAX_VALUE` callback sizes, exact ticket arguments, provenance, marker-like club names and identity cache/concurrency/retry; the merged implementation also passed its full tests and quality gates.
- Merged PR #483 (production commit `f54426090b88f34963106533349cf6b81ad9bf32`, documentation commit `8d6578046e6c0923ca7f65fba15b1ea9c9658afe`, merge commit `09dfb37b9714dc3e4094278744e0b76baa8942d6`) completes bounded `AS_BUILT` evidence for `PSL-AC-11` and the ticket-creation/initial-message portion of `PSL-AC-36`: selected club, category and normalized non-blank question persist as one `NEW` ticket plus initial `GUEST` message in one transaction; H2/PostgreSQL tests prove creation rollback and V057 safety, including PostgreSQL fail-closed constraint-drift handling. `PersistenceFailure` is detail-free, cancellation rethrows, HTTP/Telegram failures stay bounded, legacy statuses remain readable, legacy staff mutations reject `NEW`, and Mini App vocabulary includes `new` / `Новое`.
- Merged PR #484 (production commit `6c18a4041ee431f0fa5a86db3d516d6b4034a867`, documentation commit `20a3a6f99f67ceb45fb875b7933bdd709af376ce`, merge commit `f96b32de6a5e8d7e371bf0d7d5dde3e176a345f8`) completes bounded `AS_BUILT` evidence for `PSL-AC-12`: authenticated application users list only their own tickets and open only their own complete persisted thread. Ownership comes from validated Mini App initData and server-side user resolution, not a client owner ID; the repository enforces owner-scoped list and `(ticket.id, ticket.user_id)` detail predicates. List order is `updatedAt DESC, ticket ID DESC`; thread order is `createdAt ASC, message ID ASC`; the public detail response is minimal. Foreign and missing reads are the same `404 / support_ticket_not_found`; H2, PostgreSQL Testcontainers and Ktor tests cover owner isolation, foreign preview/thread sentinels, deterministic ties, no-store/error behavior, generic failures and cancellation propagation. At that PR #484 boundary, the Mini App API added only owner-safe detail/thread types and `getMySupportTicket(ticketId)`; the later guest served-surface evidence now present on verified main is recorded below.
- Merged PR #485 (production commit `cfb77b3a9df3291038f0b2792d2185af12bf2aa3`, documentation commit `6b06cdea52a7ced43ddef5fd2cab177ff0e1190a`, merge commit `4146af8817a31d841df4ff51a4d2a4cb0929414c`) completes bounded `AS_BUILT` evidence for `PSL-AC-13` and the read/authorization/denial boundary of later staff acceptance. Paired PostgreSQL/H2 V058 migrations create `permissions` and `user_role_permissions`; a grant is tied to one `user_roles.id`, cascades with that assignment, rejects duplicates and has no default grant. The catalog provides `support.view`, `support.reply` and `support.status.manage`. `GET /api/support/staff/clubs`, permission-gated list/filter and scoped detail/thread provide deterministic minimal reads with non-enumerating foreign/missing detail.
- Merged PR #486 (production commit `6de082b93d6e9ada9a857b3e5d953f8d56581693`, documentation commit `45b435b3d2bf65128a64632c7c5fdb48c2edb11f`, merge commit `4a1bc5aac2f5b491ddc608f3fa02d375f8633eae`) completes bounded `AS_BUILT` evidence for `PSL-AC-14`, the take portion of `PSL-AC-15`, `PSL-AC-20`–`PSL-AC-22`, the mutation/denial portions of `PSL-AC-16`–`PSL-AC-19`, the take/reply portion of `PSL-AC-32`, and bounded mutation/audit rollback evidence for `PSL-AC-36`. The authoritative transaction locks the ticket and verifies exactly one acting-user `MANAGER`/`CLUB_ADMIN` CLUB assignment for the ticket club with the requested permission attached to that same `user_roles.id`; take requires `support.status.manage`, reply requires `support.reply`. Another assignment/user/club, `GLOBAL` scope or route precheck alone cannot grant authority. No accepted assignment with the required permission is `403 / support_ticket_forbidden`; permission elsewhere with foreign/missing ticket is identical `404 / support_ticket_not_found`; invalid lifecycle is `409 / invalid_state`; persistence/audit failure is generic `500 / internal_error`.
- Take moves only `NEW → IN_PROGRESS`, changes `lastAgentId`/`updatedAt` and inserts exactly one `SUPPORT_STATUS_CHANGE` audit; non-`NEW` stored states reject without writes. Reply persists exactly one `AGENT` message: first reply also changes `NEW → IN_PROGRESS` and creates one `SUPPORT_REPLY` plus one transition audit; `IN_PROGRESS` reply creates one reply audit and no transition audit; other stored states reject without writes. Ticket/message/audits share one transaction. Audit metadata is only `old_status`/`new_status` or `message_id`; body, attachments, previews, Telegram/initData/tokens and SQL/exception detail are excluded; forced audit failure rolls back every earlier mutation/audit. PostgreSQL evidence proves two concurrent first replies yield two messages/two reply audits but one transition audit, and concurrent take/first reply serializes with final `IN_PROGRESS` and no partial state.
- Merged PR #487 (production commit `63084ac39224359601f978f7a9bebf4d22f5fc3d`, documentation commit `bde4318b8f5896acd2e61642309dc107e8fd65d7`, merge commit `ce87a5a34fa7a077bcd9fa945901e72c13445822`) completes the remaining accepted lifecycle evidence: V059 PostgreSQL/H2 preserves legacy rows while allowing exactly `new`, `opened`, `in_progress`, `answered`, `resolved`, `closed` and rejecting `waiting`; PostgreSQL migration fails closed on expected-constraint drift. Confirmed `POST /api/support/tickets/{ticketId}/resolve` permits only `IN_PROGRESS → RESOLVED`, owner guest message resumes only `RESOLVED → IN_PROGRESS`, and body-independent `POST /api/support/tickets/{ticketId}/close` permits only `RESOLVED → CLOSED`. `CLOSED` rejects guest message, take, reply, resolve, close and generic status mutation; a guest can still create a separate ticket. Exact `support.status.manage` authority is rechecked under lock for resolve/close. Resolve emits one status audit; close emits one `SUPPORT_CLOSE` and one status audit; guest resume emits one status audit. Status metadata is only old/new value; audit failure rolls back all mutation/message/audit writes. PostgreSQL evidence proves resolve/close races and reply/resolve plus guest/close serialization; H2, Ktor and Mini App evidence covers migration, errors, rollback, confirmation and server-derived controls.
- Merged PR #488 (implementation commit `fa62ef835348768c05b7ddf8ba224a6a8edfa805`, documentation commit `a44d5de9d0c5f86af5e2813245637ed1b0d4e308`, merge commit `9cffa3e8361f42b9a3c469ceebbff4fb0d0f3fe7`) completes bounded `AS_BUILT` evidence for `PSL-AC-23`, `PSL-AC-24`, the delivery-result portion of `PSL-AC-30`, and the exact write/transaction boundary of `PSL-AC-36`. Paired PostgreSQL/H2 V060 migrations add a delivery row for each new persisted `AGENT` reply with `pending`, `sending`, `delivered`, `failed` or `unconfirmed`; legacy agent messages are not backfilled as delivered. The reply transaction atomically persists its lifecycle/message/audits and `PENDING` intent. A conditional post-commit claim permits exactly one synchronous Telegram attempt using persisted server-owned recipient, ticket, actor and reply data. `isOk == true` alone makes `delivered` with HTTP 200; recipient/client/rejection becomes bounded `failed` with `502 / support_delivery_failed`; ambiguous timeout/transport/cancellation becomes `unconfirmed` with `502 / support_delivery_unconfirmed`; terminal persistence/audit failure is `500 / internal_error` and never a delivery success. Terminal result plus one `SUPPORT_DELIVERY_RESULT` audit are atomic, metadata is allowlisted and body/attachment/Telegram/raw error data is excluded. There is no worker, queue/outbox processor, automatic/manual retry, retry endpoint or duplicate-send idempotency policy. H2/PostgreSQL/Ktor and Mini App tests cover migration, rollback, one-claim/one-attempt, result audit/privacy, cancellation and truthful presentation.
- Immutable test-only commit `e331c9991660f5d359aa22c9f73a9a4bcb7bd9af` completes bounded `AS_BUILT` process-restart E2E evidence for `PSL-AC-29`. It adds no production behavior, migration or runtime endpoint and has no PR, merge or documentation commit. One PostgreSQL Testcontainer database and one fake Telegram Bot API server are retained while production `io.ktor.server.netty.EngineMain`/`com.example.bot.ApplicationKt.module` runs in child JVM A, A is completely terminated, then child JVM B starts on a different HTTP port with a different OS/JVM PID; A is confirmed dead before B readiness. Real webhook `/start` provisions guest and staff identities without direct user insert; only the exact staff role/permission fixture uses JDBC. Real authenticated guest/staff APIs create the ticket, initial `GUEST` message and `AGENT` reply; confirmed fake delivery reaches `IN_PROGRESS`/`delivered` with reply/status/delivery-result audits. B's repeated `/start`, guest list/detail and staff clubs/list/detail APIs and fresh JDBC preserve exact identity/ticket/message/delivery/audit IDs, ownership and permission boundaries; public data exposes only `AGENT deliveryStatus=delivered`. The retained recorder sees exactly one authoritative-guest reply attempt with persisted text and no B startup/read replay. Bounded polling/deadlines, child cleanup and separate log redaction checks cover privacy and process/port stability; the focused E2E passed twice.
- In B's public thread the `GUEST` message has no delivery status; recipient, actor, failure code, internal delivery ID and audit fingerprint do not leak. The process-restart proof is not staging smoke and does not claim completion of the whole Private Support Loop.
- `POST /api/support/tickets/{ticketId}/status` remains deliberately disabled: after authentication, strict ID parsing, exact `support.status.manage` authorization and scoped ticket verification, every body returns `409 / invalid_state` without body parsing, `setStatus`, ticket mutation or audit. `/assign`, `/reply`, `/resolve` and `/close` remain permission-specific. The public reply result excludes `ownerUserId`; HTTP 200 now means persisted reply with confirmed Telegram `delivered` status. `/app?mode=support` uses server capabilities for take only on `NEW`, reply only on `NEW`/`IN_PROGRESS`, confirmed Resolve only on `IN_PROGRESS`, and Close only on `RESOLVED`; it prevents duplicate submit, reloads after mutations, says «Ответ доставлен» only for confirmed delivery, and refreshes with bounded non-success wording for failed, unconfirmed or generic delivery persistence outcomes. `403` clears/refreshes and `404` clears selection. There is no reopen, generic status selector, retry control, permission-management UI or canonical-shell redesign.
- This adds no financial identity, payment, ledger or Mini App purchase architecture; it is not the complete Private Support Loop.
- Implementation commit `b5680a4c992f6f6f25e05e850eac97a0b473f0a4` is an ancestor of verified main `376969bbda6307b16caa464195996efa0dea4b4c` (CLB-126 preflight); its bounded guest-surface implementation is already present there. It serves `/app?mode=guest-support` without changing legacy `/app`/`/app/`, separate staff `/app?mode=support`, direct React-index denial or authority semantics. The served guest surface provides own-ticket list/detail/complete ordered thread, loading/empty/bounded-error/retry/refresh and back states, guest sender labels, a duplicate-protected 2,000-character continuation, authoritative detail/list reload, visible `RESOLVED → IN_PROGRESS` resumption and `CLOSED` read-only behavior. A successful persisted `/ask` may show server-built `Мои обращения`; configured `MINI_APP_URL` is retained only when valid/safe, keeps safe query/fragment content and contains exactly `mode=guest-support`, while an invalid URL suppresses the button without cancelling confirmation. Validated initData, server-side identity, owner predicates, no-store/detail-free errors, `403`/`404` clearing, stale/cross-ticket isolation and guest privacy remain enforced. No staff lifecycle/permission/retry/manual-reopen/SLA/priority/assignment/escalation, booking/payments/loyalty/music/broadcasts/AI or staff/admin/promoter/entry navigation is added. Tracked React dist is in the production Docker context; the shared fail-closed validator runs before `installDist` and in self-check, rejects unsafe/stale assets, and the browser smoke passed through available Chrome (lack of bundled local Chromium is only an environment limitation). Kotlin/frontend/browser/build/validator evidence supports this bounded correction.

#### First-slice execution gate protocol

- Repository release-state resilience is complete as bounded evidence at implementation commit `b86f69dfea8715c9eec24214230fc837cf9a74fb` (`feat(deploy): harden release state resilience`), accepted by independent review as `PASS_TO_COMMIT`. It adds durable migration/release authority and does not itself merge, push or deploy the candidate.
- **Historical operational snapshot, before the 2026-10-27 owner-entry report (not current status):** Deployment-principal read-only status-channel repository implementation, product evidence reconciliation, feature-branch push, Draft PR creation, independent final PR review, Ready for Review, merge, remote feature-branch deletion, local fast-forward and feature-branch cleanup, and post-merge CI verification are complete as bounded repository work. Implementation commit `cfe7794df859a135c9825dcd251298ef920577ac` (`feat(deploy): add read-only release status channel`) was merged through PR #492 into `main` at `b86dd3b35cde463193d8cfab3337cca5d4567559` (parents `44497dcd28139cef865c3f98ac3f2c4a5afac636` and `16f8d9142da3958f39813919522b13a8b3cbfc95`), which is the bounded PR #492 merge/post-merge CI evidence snapshot. The feature branch has been deleted remotely and locally. Automatic PR-head checks, including both required checks, passed before merge at implementation/test-fix head `b5c4c3b0c830b2a3c782af4d5933b90735fc56b3`; the strict status suite remains 80 methods / 322 runtime subtests with all non-pass counters at zero. The post-merge workflow set ultimately finished 15/15 successful. Tests #1461 (run `33729780140`) attempt 1 stopped during external HTTP 429 dependency resolution before integration tests, with no observed application test failure; Tests run #1461, attempt 2, completed successfully on the same merge SHA, so no post-merge code correction was required. That rerun was not a deployment, stage operation or `Release Status (read-only)` dispatch. The manual `Release Status (read-only)` workflow was recorded as undispatched with zero runs. Protected-environment and pinned `SSH_KNOWN_HOSTS` provisioning, trusted deployment-principal stage status, candidate-start incident resolution and recovery authorization were then unproven or unresolved. Repository implementation and merge, ordinary CI, manual status-workflow execution, trusted stage evidence and stage recovery authorization remain distinct boundaries.
- **Current evidence boundary:** use the [current checkpoint](../ops/PROJECT_STATUS.md) and the dated [DEC-038 accepted replacement](OPEN_DECISIONS.md#accepted-replacement--authenticated-aeza-vnc-2026-10-26). The owner reports deploy `40557355498` SUCCESS for `4c34696e3b526893c7753cbababe7f8c5a5dd2a9` and a real iPhone opening of the platform cabinet. This supersedes the old broken-stage snapshot as a description of the latest reported state, but does not prove current live health, schema/permissions or complete Private Support Loop staging acceptance. That acceptance remains **NOT_RUN / not supplied in this continuation**. No recovery repetition or server access is requested here.
- **Continuing security/release rules:** the gates below are dependency and authority boundaries for a separately authorized applicable operation, not a live backlog. Historical incident diagnosis/recovery is conditional on new evidence, not required by the old snapshot. Before each
  operation, classify every applicable gate for the exact current lineage into exactly one of four mutually exclusive and
  exhaustive states. Classification is fail-closed and operationally deterministic:
  - `SATISFIED`: affirmative evidence valid for the exact current lineage proves that the gate requirement has been
    met. For a continuing condition, current evidence must also prove that the condition remains valid. A mutation
    belonging to a `SATISFIED` gate is never repeated. A one-use authorization whose exact authorized action has
    occurred is retained only as consumed evidence and is never reused.
  - `UNSATISFIED`: the gate has never been established as complete for the exact current lineage; available evidence
    supports that no unresolved attempt is in progress or may already have produced an effect; and the condition
    remains unmet or the operation has not occurred. Expected absence of completion evidence for genuinely
    never-executed work is normal and requires no reconciliation. A proven terminal failure may be treated as
    `UNSATISFIED` only when authoritative evidence proves that the required effect did not occur, no partial or
    ambiguous mutation remains, and the applicable protocol allows a new separately authorized attempt.
    `UNSATISFIED` never grants authority by itself.
  - `AMBIGUOUS`: an operation is known to have been initiated, or initiation cannot be safely ruled out, but
    authoritative evidence proves neither successful completion nor a terminal no-effect outcome that is safe to
    treat as `UNSATISFIED`. This includes lost acknowledgement, an API or transport timeout after request submission,
    process interruption, uncertain workflow dispatch, partial mutation, unknown terminal result, and inconsistent
    evidence about whether execution occurred. A network or client error is not proof that the remote action did not
    occur. An `AMBIGUOUS` gate is never treated as ordinary `UNSATISFIED`; it blocks every later gate, permits no
    automatic retry or repetition, and permits no reuse of an earlier authorization. It requires authorized read-only
    reconciliation through the applicable authoritative protocol where such a protocol exists; otherwise it requires
    a separately scoped reconciliation task. It remains blocked when reconciliation is unavailable or inconclusive.
    Read-only reconciliation is evidence gathering only and grants no mutation, redispatch, deployment, rollback,
    resume, or recovery authority.
  - `STALE`: the gate was previously classified or relied upon as `SATISFIED`, but evidence required to preserve that
    classification has expired, become contradictory, gone missing, become unusable, or ceased to prove a continuing
    condition. A `STALE` gate blocks every later gate, permits no automatic repetition of the earlier privileged
    operation, requires a separately scoped reconciliation task, and remains distinct from an initiated-but-never-
    proven `AMBIGUOUS` gate.
  - Progression: a later gate may execute only when every earlier gate is `SATISFIED`. Continue only at the first
    `UNSATISFIED` gate and only with the separate execution authority required for that gate. Any `AMBIGUOUS` or
    `STALE` gate stops progression.
  - Authority: the roadmap text itself grants no workflow, GitHub Environment, secret, deployment, SSH, rollback,
    resume, or recovery authority.

  1. apply the accepted `DEC-037` policy to the live GitHub Environment `stage`;
  2. independently verify the live protection rules and exact `main` branch policy;
  3. establish the applicable stage SSH host-key trust basis from [DEC-038, dated accepted replacement](OPEN_DECISIONS.md#accepted-replacement--authenticated-aeza-vnc-2026-10-26); the superseded retained-key exception is historical and must not be used for the current server. Independent provider/VNC authentication remains the default outside that exact accepted scope;
  4. verify the exact endpoint/algorithm/key binding using that current accepted record; fail closed on another key/endpoint. Historical continuity evidence is not a new key authority, and accepted trust basis alone does not prove Environment provisioning, deployment-principal identity or runtime admission;
  5. read-only compare the complete set of repository-level secret names with the complete set of `stage` environment secret names, require zero overlapping names, and confirm that repository-level `SSH_KNOWN_HOSTS` is absent; do not read secret values, and fail closed by blocking provisioning on any overlap;
  6. construct/provision the canonical stage `SSH_KNOWN_HOSTS` payload only if this gate is UNSATISFIED and separately authorized; a SATISFIED provisioning is not repeated;
  7. independently verify the pinned host-key evidence and stage secret metadata, then independently repeat and verify the read-only zero-overlap comparison of complete repository-level and `stage` environment secret-name sets before dispatch authorization;
  The following incident-specific continuation applied to the historical failed candidate. It is **not** a current dispatch/recovery instruction; it applies only if fresh evidence establishes a relevant unresolved incident and a separate task authorizes this path.

  8. obtain separate direct authorization for one manual `Release Status (read-only)` dispatch;
  9. run that workflow exactly once;
  10. reconcile the resulting trusted release-state evidence;
  11. resume candidate-start incident diagnosis;
  12. select one recovery, resume or forward-fix strategy;
  13. obtain separate mutation authorization;
  14. execute and verify that one selected strategy;
  15. continue controlled setup and smoke only after stage health is restored.

- **Historical failed-stage snapshot (before the reported deploy 40557355498):** stage was recorded behind the candidate in a fail-closed incident state at `df7685facb52a6e5731a520669dfa2c73f6ccf24` with old digest `sha256:236c11cad4015cd6817c04a9fea0a3155eab77eb72164ab6c554f0c870c55cb6`; public support surfaces then served the legacy bundle, schema permissions/delivery were unconfirmed, the candidate-start root cause/incident were unresolved, no trusted status had been received and staging smoke was `NOT_RUN`. These are historical observations, not evidence of current failure. They neither override the latest attributed owner-entry report nor authorize resume, rollback, recovery or repetition of setup. Full slice smoke remains separately unproven.
- The local CLB-126 support transport finding/fix below is historical repository evidence, not a current unpublished/release blocker assertion. Exact delivered bytes and applicable release gates must be established in a separately authorized smoke task; complete accepted staging smoke remains the product-slice execution closure. CLB-125 correctly rejected the earlier “only smoke remains” claim while support accepted query credentials; [the bounded fix](AS_BUILT.md#413-clb-126-local-support-auth-transport-boundary) removes that local blocker without closing global SEC-002 or any operational gate. It must include the already implemented truthful-delivery and guest-surface behavior; it is validation work, not an automatic new feature. A production correction is required only if that smoke exposes a defect, which then becomes a separate bounded task.
- Preserve the completed `DEC-025` `NEW → IN_PROGRESS → RESOLVED → CLOSED` graph, its confirmed resolve and terminal-state enforcement; do not use the disabled generic status route as a bypass.

#### Explicitly excluded from first slice

- calendar truth и current/next operational night;
- operational-night UI;
- rich club detail и canonical guest home redesign;
- booking/HOLD, payments/deposits, Night Pass и check-in;
- loyalty, music, broadcasts, channel posts и exports;
- registration/profile enrichment beyond the minimal support identity record;
- iBota, Guest Mode и все AI functions;
- capabilities accepted by `DEC-028`–`DEC-035`.

Canonical acceptance boundary: полная нумерованная [acceptance matrix](slices/PRIVATE_SUPPORT_LOOP.md#acceptance-matrix) в slice specification. Она расширяет прежние 13 пунктов accepted category, lifecycle, permission, audit и delivery clauses и не меняет их смысл.

### Previous 13-item crosswalk

| Previous item | Preserved meaning | Canonical acceptance IDs | Preservation result |
|---:|---|---|---|
| 1 | Fresh Telegram guest вызывает `/start` | `PSL-AC-01` | `PASS` |
| 2 | Первый private bare `/start` создаёт/обеспечивает минимальную application identity | `PSL-AC-02`, `PSL-AC-07` | `PASS` |
| 3 | Повторный последовательный `/start` не создаёт вторую row и возвращает ту же identity | `PSL-AC-03`, `PSL-AC-05` | `PASS` |
| 4 | Concurrent/retry обработка `/start` сходится к одной identity без raw unique/SQL error | `PSL-AC-04`–`PSL-AC-06` | `PASS` |
| 5 | Гость вызывает private `/ask` | `PSL-AC-08` | `PASS` |
| 6 | Гость выбирает клуб из production-backed list | `PSL-AC-09` | `PASS` |
| 7 | Вопрос создаёт persisted ticket и initial message | `PSL-AC-11` | `PASS` |
| 8 | Разрешённый staff видит ticket в minimal served inbox | `PSL-AC-13`, `PSL-AC-16`, `PSL-AC-32` | `PASS` |
| 9 | Staff открывает detail и отвечает | `PSL-AC-13`, `PSL-AC-14`, `PSL-AC-16`, `PSL-AC-21` | `PASS` |
| 10 | Historical canonical mapping: persisted reply plus separate guest-delivery acceptance | `PSL-AC-21`–`PSL-AC-24` | `PASS` |
| 11 | Unauthorized staff не видит ticket и не отвечает | `PSL-AC-17`–`PSL-AC-19` | `PASS` |
| 12 | Ticket, initial message и reply переживают restart | `PSL-AC-29` | `PASS` |
| 13 | Staging smoke начинается с unknown user и проверяет sequential/concurrent provisioning и E2E без ручной подмены | [Staging smoke](slices/PRIVATE_SUPPORT_LOOP.md#staging-smoke), `PSL-AC-01`–`PSL-AC-35` | `PASS` |

`PASS` in this crosswalk means that the former item keeps its canonical acceptance mapping; it is not an implementation status. `PSL-AC-01`–`PSL-AC-32` and `PSL-AC-36` have bounded `AS_BUILT` evidence; `PSL-AC-33`–`PSL-AC-35` retain their existing documentary/static/product classifications.

`PSL-AC-29` is `AS_BUILT`: the real two-production-JVM proof preserves exact durable identities, ticket/owner/status, initial/reply IDs and ordered complete thread, delivery result/audit correlation, guest ownership and staff permission behavior without a second Telegram send. `PSL-AC-30` is `AS_BUILT`: staff reply/status/close and delivery-result audits have required fields and do not duplicate the message body. `PSL-AC-36` is `AS_BUILT`: provisioning, ticket/initial-message, guest/staff mutation-audit, delivery-intent and delivery-result-audit failure boundaries return bounded non-success, preserve their transactional state rules and do not leak raw DB detail.

Accepted product authorities: `DEC-003`, `DEC-004`, `DEC-005`, `DEC-007`, `DEC-017`, `DEC-025`, `DEC-036`. Они не являются unresolved blockers первого slice.

The historical CLB-126 evidence closes the local support transport finding; it does not establish a current publication blocker. Successful accepted staging smoke remains the product-slice execution closure, with applicable prerequisites determined from the current checkpoint and separately authorized evidence. Truthful delivery and process-restart proof are complete; deliberate absence of worker, queue/outbox processor and retry architecture is not a gap in this bounded accepted outcome. These choices preserve the accepted contract and do not change the complete-slice status `ACCEPTED_NOT_IMPLEMENTED` by themselves.

## 3. Phases

### Phase 0 — Product contract and architecture choices

- **Category:** Product rework / governance.
- **User outcome:** команда знает, какой продукт и какой runtime path строится; silent parallel implementations не получают новых функций.
- **Included IDs:** `PROD-003`, `RBAC-001`, `RBAC-002`, `UX-001`, `CAL-001`, `PASS-001`, `FIN-002`, `SUP-002`.
- **Dependencies:** review [OPEN_DECISIONS.md](OPEN_DECISIONS.md).
- **Acceptance boundary:** accepted launch model, first-release role mapping, canonical UI strategy, support workflow, repository/source precedence и first product slice записаны явно; public names, operational-night model и booking implementation direction остаются отдельными pending decisions.
- **Excluded scope:** production changes.
- **Staging smoke:** не применяется; review проверяет непротиворечивую decision log и updated traceability.
- **Governance activity:** `classify repository/source conflicts individually`.
- **Activity status:** initial eight item-level decisions accepted; остальные conflicts продолжают требовать собственных решений. Это governance tracking, а не product implementation.
- **Decision status:** `DEC-003`, `DEC-004`, `DEC-005`, `DEC-007`, `DEC-017` и `DEC-025` приняты и больше не являются unresolved blockers Private Support Loop. Pending work этой foundation phase сохраняется для `DEC-001`, `DEC-002`, `DEC-006`, `DEC-008`–`DEC-012`, `DEC-018`; принятый `DEC-026/D` больше не является prerequisite.

### Phase 1 — Private support loop

- **Category:** Reuse with minimal new staff surface.
- **Status:** [`ACCEPTED_NOT_IMPLEMENTED`](slices/PRIVATE_SUPPORT_LOOP.md).
- **User outcome:** fresh guest выбирает клуб и category в private Telegram flow, разрешённый staff отвечает из minimal served inbox, ответ наблюдаемо приходит гостю, а ticket проходит accepted lifecycle.
- **Included IDs:** `PROD-001`, `NET-001`, `RBAC-006`, `SUP-001`, `SUP-002`, `SUP-004`, `SUP-005`, `COM-007`, `SEC-002`.
- **Dependencies:** completed private `/start` minimal identity provisioning, explicit production-backed club/category selection, `PSL-AC-11`/`PSL-AC-36` transaction-failure evidence, owner-safe `PSL-AC-12` guest reads, merged PR #485 exact-permission staff read boundary, merged PR #486 take/reply evidence, merged PR #487 accepted resolve/guest-resume/close lifecycle/status/close audit evidence, merged PR #488 truthful Telegram delivery/delivery-result audit/failure-observability evidence, test-only commit `e331c9991660f5d359aa22c9f73a9a4bcb7bd9af` two-process restart evidence, and guest-surface implementation `b5680a4c992f6f6f25e05e850eac97a0b473f0a4`, present on verified main `376969bbda6307b16caa464195996efa0dea4b4c`, served guest list/detail/thread/continuation plus safe Telegram launch and fail-closed packaging evidence.
- **Remaining dependencies:** complete accepted staging smoke remains unproven; the historical CLB-125/126 transport evidence above does not establish a current publication blocker or completed slice acceptance. Use the current checkpoint/DEC-038 for the latest attributed state and trust basis; exact source/image/schema/health, applicable release gates and execution authorization must be established for any future smoke. Incident reconciliation is required only when supported by current evidence, not by replaying the historical broken-stage snapshot. Phase 2 is not started.
- **Acceptance boundary:** canonical [Private Support Loop acceptance matrix](slices/PRIVATE_SUPPORT_LOOP.md#acceptance-matrix), включая complete previous-item crosswalk выше.
- **Excluded scope:** exact [slice exclusions](slices/PRIVATE_SUPPORT_LOOP.md#explicit-exclusions); `DEC-028`–`DEC-035` capabilities не входят.
- **Staging smoke:** exact bounded [slice smoke](slices/PRIVATE_SUPPORT_LOOP.md#staging-smoke): never-seen Telegram user; first `/start`; sequential repeated `/start`; controlled concurrent/retry `/start`; only then `/ask`; category/ticket/thread; allowed and denied roles/scopes/permissions; lifecycle; truthful delivery; restart; safe failure observability.
- **Accepted authorities:** `DEC-003`, `DEC-004`, `DEC-005`, `DEC-007`, `DEC-017`, `DEC-025`, `DEC-036`; product blockers для этого bounded slice сняты, implementation prerequisites остаются.

### Phase 2 — Deterministic booking core

- **Category:** Product rework.
- **User outcome:** гость выбирает доступный стол и получает одну durable confirmed booking без payment ambiguity.
- **Included IDs:** `CAL-001`–`CAL-005`, `CAT-001`–`CAT-003`, `BKG-001`–`BKG-007`, `HOLD-001`–`HOLD-004`, `TOPS-005`, `RBAC-004`.
- **Dependencies:** first deliver the calendar adapter/API and minimum club/night/table navigation as a bounded prerequisite within this phase; retain or explicitly replace the currently selected DB booking route; reconcile A3/React DTO; one-active-HOLD invariant; lifecycle/cancellation policy; deposit display policy.
- **Acceptance boundary:** one user/one active HOLD; atomic table lock; defined TTL; confirm/cancel/no-show/manager extension; restart durability; one consistent DTO; shadowed A3 registration removed or intentionally reworked after decision.
- **Excluded scope:** online payment unless explicitly selected; iBota; a guest-facing booking QR or mandatory pass.
- **Staging smoke:** two users race one table; one user attempts two holds; TTL expiry; repeat idempotency key; confirm; cancel; manager extension; restart; cutoff boundary across TZ/overnight.
- **Decision prerequisites:** `DEC-008`, `DEC-009`, `DEC-018`.

### Phase 3 — Guest lists, entrance and unified visits

- **Category:** Product rework + new identity consolidation.
- **User outcome:** сотрудник находит бронь по имени или номеру стола, гостя в списке — по ФИО. QR персонального приглашения дополняет поиск. Одно посещение объединяет известные источники.
- **Included IDs:** `GL-001`–`GL-003`, `GL-006`, `PASS-001`–`PASS-004`, `CHK-001`–`CHK-003`, `CHK-005`–`CHK-007`, `LOY-001`, `SEC-004`–`SEC-006`, `UX-002`.
- **Dependencies:** canonical operational night; canonical user identity; optional invitation QR policy; consolidate check-in routes; staff role mapping; eliminate or gate the `TABLE_DEPOSIT` visit creation path until accepted entrance outcome.
- **Acceptance boundary:** names, bookings and invitations resolve to the same internal visit per guest and club night; repeat/alternate-source searches and scans return existing outcome; search and accepted arrival/denied taxonomy work; visit is created once only after accepted entrance check-in; table seating before entrance cannot create stamp/progress; no second QR is displayed.
- **Excluded scope:** AI list import, raffle, full offline sync beyond defined manual journal.
- **Staging smoke:** bulk names; single entry; internal/external invite; booking+list same user; rotating/expired/forwarded token; repeat scans; ARRIVED/LATE/DENIED; table-seat-before-scan produces no visit/stamp; scan-after-table creates one visit; manual search and recovery journal.
- **Decision prerequisites:** `DEC-004`–`DEC-006`, `DEC-010`, `DEC-011`, `DEC-018`, `DEC-020`, `DEC-021`.

### Phase 4 — Table operations and financial close

- **Category:** Product rework.
- **User outcome:** staff seats/frees tables with semantic money operations; finance owner reconciles and freezes the night safely.
- **Included IDs:** `TOPS-001`, `TOPS-002`, `TOPS-004`–`TOPS-006`, `DEP-001`–`DEP-006`, `FIN-001`–`FIN-008`, `UX-003`, `OPS-001`.
- **Dependencies:** canonical night/pass/roles; semantic deposit ledger endpoints; shift lifecycle; audited correction design.
- **Acceptance boundary:** deposit/bill/club modes; INITIAL/TOPUP/SECURITY operations; allocations; stop-sales/Undo; auto-open; finance-only close; reconciliation; freeze; separately authorized correction.
- **Excluded scope:** AI data entry, network analytics, advanced loyalty.
- **Staging smoke:** seat with/without pass; every money operation and retry; allocation totals; free/no-show; stop/Undo; close mismatch; post-close rejection; super correction with reason/audit.
- **Decision prerequisites:** `DEC-004`, `DEC-005`, `DEC-008`, `DEC-012`.

### Phase 5 — Guest retention and content

Витрина V100 опирается на [визуальный пилот карточки ночи](GUEST_SHOWCASE_DESIGN_PROPOSED.md).
Следующий локальный этап CB1 уточняет входы в [гостевой каталог](PRODUCT_SPEC.md#platform-public-guest-catalogue)
и добавляет самостоятельные фотоотчёты. Настройки пилотных квот и допущения
по диску и резервным копиям описаны в [эксплуатационной заметке](../ops/guest-catalogue-photo-reports.md).
Готовность к выпуску проверяется отдельно от локальной реализации.

- **Первый утверждённый объём:** «Мои ночи», клубная дата запуска, один штамп
  за подтверждённую ночь, ранний приход, два первых бейджа; каталог
  опубликованных треков и DJ-сетов, путь загрузки, права и публикация.
- **Данные и полномочия:** check-in привязан к канонической ночи и аккаунту.
  Посадка и старый `TABLE_DEPOSIT` не начисляют штампы. Исправление доступно
  уполномоченному сотруднику и пересчитывает гостевой результат.
- **Локальная приёмка:** два способа входа дают один результат; исправление
  меняет историю и бейджи; чужой клуб и чужие записи недоступны; черновик
  музыкального релиза и снятый релиз закрыты гостю; опубликованный файл
  воспроизводится в гостевой Mini App.
- **Дальнейший объём:** дополнительный музыкальный интерактив, донаты,
  розыгрыши и материальные поощрения требуют отдельных решений.
- **Decision prerequisites:** [DEC-011/013/014/020](OPEN_DECISIONS.md),
  [принятый контракт](PRODUCT_SPEC.md#guest-program-20261129).

### Phase 6 — Communications and role analytics

- **Category:** New implementation on reusable repositories.
- **User outcome:** affected users receive controlled notifications; each role sees its permitted operational summary.
- **Included IDs:** `COM-001`–`COM-005`, `COM-007`, `ANL-001`–`ANL-004`, `CAL-006`, `SEC-004`/`SEC-005`.
- **Dependencies:** subscription/consent model; canonical roles; operational outcomes; wire one campaign/scheduler path.
- **Acceptance boundary:** calendar and lifecycle segments; subscription/quiet-hour/frequency enforcement; preview/confirmation; promoter/manager/finance/Owner views with no cross-scope leakage.
- **Excluded scope:** AI copy/analytics, paid broadcast until platform/cost decision.
- **Staging smoke:** segmentation fixtures; unsubscribed/quiet-hours suppression; rate limiting/retry; calendar cancellation audience; role/club access denial; snapshot caveats.
- **Decision prerequisites:** `DEC-004`–`DEC-006`; paid mode owner decision if included.

### Phase 7 — No-code club onboarding and durable procedures

Минимальный кабинет/заявки/непубличный клуб уже выделены в текущую последовательность выше. Эта phase описывает последующий полный мастер; создание любого нового клуба, включая template/snapshot, подчиняется отдельному одобрению DEC-041.

- **Category:** New implementation + consolidation.
- **User outcome:** Owner configures another club без изменения кода; staff follows durable role procedures.
- **Included IDs:** `ONB-001`–`ONB-008`, `OPS-001`, `OPS-002`, `OPS-004`, `DEG-001`–`DEG-003`.
- **Dependencies:** all canonical config models from prior phases; audited config mutations; versioned validation.
- **Acceptance boundary:** one master creates a usable club/profile/calendar/hall/tables/rules/finance/modules/personnel; configuration audit exists; degraded manual journal can reconcile.
- **Excluded scope:** AI-filled wizard/instructions.
- **Staging smoke:** create second club from empty config; overnight holiday; upload/activate plan; book/scan/seat/close; role isolation; rollback invalid config; Mini App/scanner degraded drills.
- **Decision prerequisites:** `DEC-003`–`DEC-006`, `DEC-008`, `DEC-023`; accepted templates/cloning boundary применяется только через onboarding/network-scaling placement ниже.

### Phase 8 — iBota safe read/draft layer

[Детализация от 03.12.2026](AI_ASSISTANT_DIRECTION_PROPOSED.md) сохраняет
эту фазу и Phase 9. Внутри неё предложены чтение и безопасные переходы,
подбор и подготовка обычных форм, затем подтверждённые разрешённые действия
и рабочие/управленческие ответы. Managed Bots и товарный учёт не становятся
prerequisites первого чтения. Политика данных, провайдер, бюджет, состав
первого slice и открытые решения сохраняют отдельное согласование.

- **Category:** New implementation.
- **User outcome:** selected roles ask questions and receive grounded read-only answers or prefilled drafts; no AI mutation bypasses normal services.
- **Included IDs:** cross-cutting `PROD-002`, `RBAC-003`, `IBCHAT-001`–`IBCHAT-003`, `IBAPP-001`–`IBAPP-003`, `AIFORM-001`–`AIFORM-004`, `AIAN-001`–`AIAN-003`, `AISAFE-001`–`AISAFE-005`; domain assistants `CAL-007`, `CAL-008`, `CAT-004`, `BKG-008`, `BKG-009`, `UX-004`, `UX-005`, `GL-004`, `GL-005`, `GL-007`, `CHK-004`, `TOPS-003`, `TOPS-007`, `DEP-007`, `FIN-009`, `LOY-008`, `SUP-003`, `SUP-006`, `MUS-008`, `COM-006`, `ANL-005`, `ANL-006`, `OPS-003`, `OPS-005`, `ONB-009`, `DEG-004`.
- **Dependencies:** stable deterministic services/forms; identity/RBAC; action registry; grounding/audit/redaction; explicit unresolved `AIAN-003` grounding/explanation policy under `DEC-027`; evaluation set.
- **Acceptance boundary:** read-only assistant first; any draft displays fields/uncertainty; confirmation commits through existing service with idempotency/audit; no PII cross-scope; accuracy is measured, not promised.
- **Excluded scope:** Guest Mode, bot-to-bot, business connection until separate phase.
- **Staging smoke:** role/scope denial; prompt-injection/data-leak fixtures; ambiguous form; amount mismatch; expired proposal; duplicate confirmation; closed shift; broadcast preview; unsupported request.
- **Decision prerequisites:** `DEC-002`, `DEC-016`, `DEC-020`, `DEC-021`, `DEC-024`, `DEC-027` and explicit AI data/provider policy.

### Phase 9 — Deferred advanced Telegram modes

- **Материалы для проектирования:** [аудитория Guest Mode и персональное продолжение](AI_ASSISTANT_DIRECTION_PROPOSED.md#guest-mode-и-аудитория).
- **Category:** Deferred advanced modules.
- **User outcome:** iBota may be invoked safely outside its private chat; optional agents/business accounts operate within strict boundaries.
- **Included IDs:** `GM-001`–`GM-003`, `BTB-001`–`BTB-003`, `BUS-001`–`BUS-003`.
- **Dependencies:** Phase 8 safety/grounding; current official platform verification; public-context privacy; loop controls; business principal mapping.
- **Acceptance boundary:** Guest Mode begins read-only with private handoff; bot-to-bot has dedup/rate/depth/timeout; business mode has explicit policy/templates and audit.
- **Excluded scope:** any autonomous financial/role/broadcast action.
- **Staging smoke:** one guest response; missing history/participant assumptions; three-bot mention handling; malicious loop; business connect/disconnect/right changes; PII redaction and private handoff.
- **Decision prerequisites:** `DEC-015`, explicit bot-to-bot/business enablement decisions.

## 4. Accepted decision placement in future phases

Все placements ниже являются sequencing constraints для будущей работы. Они не меняют status или содержимое accepted Private Support Loop, не означают начало implementation и не объявляют current code соответствующим accepted contract.

### Booking lifecycle phase

- **Included decision:** `DEC-028` — reminder «скоро слетит» (`AMEND`).
- **Prerequisites:** canonical booking/HOLD lifecycle, включая различие HOLD expiry и arrival-retention completion; согласованные lifecycle notifications и anti-spam policy.
- **Acceptance boundary:** сохраняется reminder перед canonical expiry; точный trigger остаётся blocked и не выбирается, пока lifecycle не определит HOLD, arrival retention или оба события вместе с timing, recipients, channel, repeat policy and anti-spam.
- **Excluded scope:** любой преждевременно выбранный trigger, current-code readiness claim и navigation entry до принятия lifecycle.
- **First-slice inclusion:** none; capability не входит в первый product slice.

### Table operations / finance configuration phase

- **Included decisions:** `DEC-029` — staff-only walk-in seating (`AMEND`); `DEC-031` — richer allocation categories (`AMEND`).
- **Prerequisites:** canonical operational night, staff permission matrix, free-table/stop-sales rules, entrance/check-in ordering, financial ledger, table/deposit configuration and audited correction design.
- **Acceptance boundary:** walk-in creates a table session without fictitious booking, uses an explicit deposit/bill/club mode, confirmation/audit and ledger, and never creates check-in/stamp/loyalty progress; allocations use club-configured canonical categories, exact totals, historical snapshots and append-only correcting operations.
- **Excluded scope:** guest walk-in section, check-in bypass, free-text allocation categories, merging allocation categories with financial-shift revenue articles, exposing internal allocations to guests, or selecting the initial category catalogue here.
- **First-slice inclusion:** none; neither capability входит в первый product slice.

### Loyalty phase

- **Included decision:** `DEC-030` — mystery-upgrade (`DEFER`).
- **Prerequisites:** canonical Night Pass/check-in, loyalty ledger, reward catalogue, anti-fraud and audit; a future revisit must separately define upgrade subject, eligibility, probability/selection, budget owner, validity, staff confirmation and abuse prevention.
- **Acceptance boundary:** future hypothesis is preserved only after all prerequisites and a separate revisit.
- **Excluded scope:** current target promise, MVP, navigation, implementation requirement or inference from existing `mysteryEligible`-like fragments; `DEFER` is not deletion/rejection.
- **First-slice inclusion:** none; capability исключена из первого product slice.

### Music phase

- **Included decision:** `DEC-032` — private favourites and curated playlists (`AMEND`).
- **Prerequisites and ordered sequence:** (1) read-only published music catalogue → (2) private favourites → (3) accepted DJ role and authoring contract, which still requires the corresponding explicit accepted decision → (4) curated playlists. Each step follows the preceding step; moderation, access policy and content-rights enforcement apply throughout.
- **Acceptance boundary:** favourites are private bookmarks for published tracks/sets with only aggregated statistics; curated playlists are authored by authorized DJ/admin and are associated with club, event or operational night.
- **Excluded scope:** public user-created playlists, collaborative editing, social catalogue, disclosure of user lists, and importing battles/stems or all current likes/playlists as one accepted contract.
- **First-slice inclusion:** none; no target navigation before the music phase.

### Communications phase

- **Included decision:** `DEC-033` — channel posts (`AMEND`).
- **Prerequisites:** pre-connected allowlisted club/network channels, separate communications permission, content safety/redaction, preview/explicit confirmation and audit of actor/target/confirmed content/result.
- **Acceptance boundary:** iBota may draft but never self-publish; publishing, edit and delete are distinct confirmed actions, and channel posts remain separate from personal notifications and segmented broadcasts.
- **Excluded scope:** authority from arbitrary text channel/chat IDs, PII or staff-only content, and automatic scheduling.
- **First-slice inclusion:** none; capability appears only in this future communications phase.

### Analytics/communications phase

- **Included decision:** `DEC-034` — on-demand exports and scheduled auto-reports (`AMEND`).
- **Prerequisites:** canonical role/scoped reports and metrics; frozen financial reporting and explicit non-final operational semantics; permissions/privacy/audit; accepted communications delivery before scheduling.
- **Acceptance boundary:** authorized on-demand export with fixed filters/period/scope/timezone and versioned metadata is delivered before scheduled reports; scheduled delivery requires allowlisted recipients/channels, test delivery, explicit enablement, result log, bounded retry and deduplication.
- **Excluded scope:** choosing CSV/XLSX/PDF formats in this roadmap, unpermissioned PII, schedule before canonical metrics/delivery contract, or AI narrative before a separately accepted AI-grounding decision; AI text never replaces source numbers.
- **First-slice inclusion:** none; neither capability входит в первый product slice or target navigation before analytics/communications phase.

### Onboarding/network-scaling phase

- **Included decision:** `DEC-035` — versioned configuration templates and create from existing club (`AMEND`).
- **Prerequisites:** canonical allowlisted club configuration categories; creating and publishing a versioned configuration template is authorized only for Owner or an authorized GLOBAL role; independent-ID draft creation, validation, preview, explicit confirmation, audit and content-rights checks. `DEC-035` does not define authority for create-from-existing; it requires a separate accepted permission policy before implementation.
- **Acceptance boundary:** a versioned template or explicitly selected snapshot categories create an independent new club draft; template changes do not mutate existing clubs and create-from-existing never creates a live link.
- **Excluded scope:** guest navigation; copying tokens, secrets, credentials/keys, staff/roles, guests/PII, bookings/HOLD/GuestList/Night Pass/visits/table sessions, financial operations/shifts, audit/idempotency/runtime incident/delivery history; content/media without explicit rights-checked opt-in.
- **First-slice inclusion:** none; capability не входит в первый product slice.

## 5. Sequencing guardrails

- Не начинать AI mutation до deterministic service acceptance и common confirmation contract.
- Не строить loyalty, finance или analytics поверх нескольких definitions of operational night.
- Не добавлять новые features одновременно в static и React Mini App; сначала выбрать canonical packaging.
- Не трактовать duplicate HOLD routes как недетерминированную runtime ambiguity: secured DB branch уже выбирается детерминированно; перед расширением согласовать DTO/owner implementation и удалить либо намеренно адаптировать shadowed A3 path.
- Не включать disputed additions из прежнего `AGENTS.md` snapshot без собственной item-level classification; accepted initial eight реализуются только в своих future-phase boundaries и не считаются соответствующими current code автоматически.
- Не включать campaigns, Guest Mode, paid broadcasts, bot-to-bot или business updates только потому, что код/platform primitive существует.
- Каждая phase заканчивается end-to-end staging smoke с persistence и authorization, а не только render/UI demo.

## Уточнение последовательности: команда клуба, 2026-11-08

`CLB-owner-team`: staff-specific решения по ONB-008/RBAC-001/005/006 прямо приняты
владельцем; [точная матрица и lifecycle](PRODUCT_SPEC.md#owner-team-contract).
Локальный срез продолжает существующий кабинет: owner-only team management,
двухэтапное Telegram invitation, фиксированные client grants, role change/disable
и повторный допуск новым приглашением. Owner configuration, membership и legacy
roles не смешиваются. [Implementation/verification handoff](../ops/owner-team.md).

Следующий delivery gate — независимое review локального кандидата; отдельные
publication/rollout/runtime permissions не следуют из принятия или local PASS.
Операционные пакеты Host/manager/admin, публичный guest cutover, DJ/finance manager,
Managed Bots и disputed modules не становятся выполненными этим outcome.

<a id="owner-manager-sequence"></a>
## Уточнение последовательности: управление и подготовка, 2026-11-09

**Историческая последовательность:** nine-role catalogue и hierarchy ниже
заменены в противоречащей части [уточнением 2026-11-10](#role-model-20261110-sequence).
Существующие implementation/release результаты и незатронутые gates сохраняются.

Основание — [принятое уточнение](OPEN_DECISIONS.md#owner-manager-model-decision)
и [PRODUCT_SPEC §29.17](PRODUCT_SPEC.md#owner-manager-model), без нового DEC/CLB номера.
Новый основной target catalogue содержит ровно девять ролей: Владелец сети,
Владелец клуба, Управляющий сети, Управляющий клуба, Менеджер, Менеджер входа,
Финансовый менеджер, Промоутер, Гость. Исторические placements выше сохраняются;
их устаревшие role names не возвращают Host/DJ/Админа клуба/Менеджера зала в
основной target catalogue и не являются инструкцией мигрировать assignments.

Последовательность outcomes:

1. Сохранить текущую client/club isolation и staff contract PR #566, затем добавить
   сохраняемый процесс подготовки поверх той же authority, без новых permissions.
   Двухэтапное приглашение и выдача полного допустимого CLUB_ADMIN предшествуют
   работе назначенного сотрудника; до owner confirmation grants нет.
2. Разделить контроль владельца и выполнение подготовки: понятный обзор, честные
   данные, короткая навигация, осознанный переход к настройкам и отдельная диагностика.
   Самостоятельная подготовка, делегирование, повторное открытие, возврат с причиной,
   accept, revoke/isolation/concurrency/replay — обязательный сквозной результат.
3. Переработать календарь в рамках прежней domain model: upcoming / weekly / special
   dates, конкретный интервал, сохранение отдельно от формирования. Проверить
   midnight/DST/holiday/protected bookings/config versions и мобильные 320/390 px,
   темы, Back/history/drafts, stale responses и packaged Ktor journeys.
4. После local tests, screenshots и focused review — отдельное решение о публикации
   и rollout. Сообщение пользователя о предыдущем staging deploy не подтверждает
   runtime новой локальной дельты. Commit/push/PR/deploy текущей задачей запрещены.
5. Отдельно спроектировать переход к девяти-role RBAC: точные permission matrices,
   mapping существующих packages, audit/rollback-safe migration и compatibility.
   Ни массовая миграция, ни переименование ENTRY_MANAGER/MANAGER/CLUB_ADMIN не входят
   в текущий этап. Новые operational permissions требуют отдельных решений.
6. Только после отдельной network permission model — кабинет управляющего сети:
   назначенные клубы, реальные сравнимые показатели, контроль подготовки и явно
   ограниченная координация. Без автоматического GLOBAL или полного доступа к настройкам.

Границы: ownership не передаётся; staff packages, legacy assignments, immutable
concept и другие проекты сохраняются; guest cutover, денежные операции, остальные
рабочие кабинеты, Managed Bots и disputed modules не включаются. DEC-006/012/014
и DEC-013/022/031 не закрыты новым catalogue. Acceptance решения, локальный
implementation evidence и runtime release checkpoints учитываются раздельно.

<a id="role-model-20261110-sequence"></a>
## Восемь ролей: направление и следующие gates, 2026-11-10

Основание — [прямо принятое уточнение](OPEN_DECISIONS.md#role-model-20261110-decision)
и [PRODUCT_SPEC §29.18](PRODUCT_SPEC.md#business-role-model-20261110). Владелец бизнеса
един для одного/нескольких клубов; network manager необязателен. Состав — восемь
клиентских ролей, platform authority отдельно. Это AMEND role model, а не новая
миграция или разрешение открыть текущие legacy APIs. DEC-006 теперь accepted для
explicit same-network club assignments/booking; прежние pending формулировки выше
сохраняют состояние на свои даты. Остальные unresolved contracts не принимаются.

1. **Зафиксировать accepted target отдельно от PROPOSED реализации.** В одном
   [проекте контракта](ROLE_WORKSPACES_PROPOSED.md#role-model-20261110) разделить
   owner/network/club delegation, granular manager configuration, strict financial
   scope/capability, promoter booking и attribution. Определить trustworthy own-club/
   network membership без legacy OWNER/GLOBAL или client-membership fallback.
2. **Пересчитать offline shadow на synthetic данных.** Восемь role labels и отдельная
   platform identity; exact assignments/старые packages/tombstones не меняются.
   Показать no-expansion/no-restore, single→multi-club без автоматических прав,
   новый issuer hierarchy против current creator-only API, обе authority systems,
   grant-writer coexistence и независимо financial scope/capability. PASS отчёта не
   равен readiness DB migration или runtime.
3. **До новой выдачи принять exact permission/delegation/writer contract.** Target
   owner appoint/revoke network/club managers; network manager назначает club managers
   своего scope, но не network manager; club manager назначает lower staff и отдельно
   делегирует manager configuration. Конкретные allowlists, issuer limits, confirmation,
   revoke scopes, audit/idempotency/version, expiry и concurrency должны быть проверены
   прежде, чем новый путь получит authority. Existing packages/invitations не backfill.
4. **Перед кабинетами обеспечить read/data boundary.** Owner видит свои клубы и
   закрытые финансовые итоги; network — assigned clubs; club/manager/finance — свои
   exact scopes с отдельными capabilities. Проверить соседние клубы одного client,
   private descendants/exports/analytics и UI stale responses. Финансовый read не
   создаёт shift; configuration delegation не выдаёт staff/finance authority.
5. **Canonical booking и promoter attribution — отдельные завершённые outcomes.**
   Сохраняются DEC-008/009/018, V070/V072 links, empty V073 TEST_ONLY activation и
   quiescence conflicting writers перед разрешённым cutover. Promoter assigned A/B/C
   бронирует только A/B/C с current exact permission и видит own statuses. Attribution
   CLUB/конкретный promoter отдельно от monetary mode, без двойного назначения
   источника через body ID. Data/history/correction UI/rewards — только по отдельно
   принятому техническому/продуктовому контракту, не побочный эффект booking.
6. **Затем самостоятельные operational cabinets по своим gates.** Entrance зависит
   от DEC-010/011/020/021, canonical list/pass/outcome и принятой authoring authority;
   floor — от seating/stop-sales/ledger/entrance-first contract; finance — DEC-012 и
   отдельные денежные capabilities/freeze. Promoter booking не разрешает эти действия.
   Рекомендация конкретного первого кабинета остаётся в PROPOSED-проекте, а не
   объявляется принятым implementation priority этим catalogue.

DoD каждого implementation outcome: meaningful production wiring, exact allow/deny
и client/club isolation, current authorization после revoke/replay, atomic audit,
необходимые Ktor/Postgres checks и packaged/mobile journeys по affected scope.
В этом этапе меняются docs/offline synthetic helper/test, не production RBAC,
grants/schema/routes. Publication, live migration, guest cutover, staging smoke и
deploy требуют отдельной authority. Emergency management recovery, music upload,
attribution correction UI и promoter rewards остаются будущими решениями.

### Приоритет от 27.11.2026

Следующий этап — рабочие кабинеты управляющего клуба и менеджера, включая
команду, делегирование, операции с бронями, быструю посадку и разделённую
отчётность. Утверждённый объём описывает [PRODUCT_SPEC §29.19](PRODUCT_SPEC.md#club-operations-20261127).
[Уточнения §29.20](PRODUCT_SPEC.md#automatic-club-operations-20261127) включают
автоматическую защищённую подготовку новых клиентских клубов, комбинированную
оплату и автоматическое начало финансовой смены. Проверки выстраиваются
от точных назначений и целостности денег к сквозному мобильному сценарию.
Сверка и закрытие смены финансовым менеджером остаются следующим этапом.
Переход legacy-клубов, гостевой cutover, публикация и изменения реального
окружения требуют отдельного разрешения.

<a id="cb2-financial-close-candidate"></a>
### CB2. Сверка и закрытие смены — первый выпуск DEC-012, 2026-12-03

Для клиентского клуба уже предусмотрены автоматическое начало смены,
журнал поступлений и поправка к закрытой смене по отдельному допуску.
Незавершённый пользовательский путь — финансовый менеджер своего клуба
сверяет поступления и подтверждает закрытие. Это ограниченный результат
[Phase 4](#phase-4--table-operations-and-financial-close) по
`FIN-002`, `FIN-007`, `FIN-008`, `DEP-006` и `ANL-003`.
[§29.20](PRODUCT_SPEC.md#automatic-club-operations-20261127) задаёт полномочия
и условия закрытия, [§29.29](PRODUCT_SPEC.md#staff-session-closed-correction-20261201)
задаёт правила исторического итога и поправок.

Приёмка первого сценария охватывает одну операционную ночь. Финансовый
менеджер видит поступления, суммы по способам оплаты и расхождения сверки.
Явное подтверждение фиксирует итог закрытия. Проверяются конфликт с
изменившимися данными, безопасный повтор, отказ для чужого клуба и отказ
в обычной денежной записи после закрытия. Поправка по отдельному допуску
сохраняет исходный итог. Первый шаг задачи — сверить применимость
существующих расчётов, команд закрытия и серверных проверок к клиентскому
клубу и определить минимальную дельту.

Сценарий закрывает разрыв между автоматическим открытием смены и
доказуемым финансовым итогом. Он выполняется независимо от витрины CB1,
медиаполей, AI и Managed Bots. Более широкая ролевая аналитика и рассылки
относятся к Phase 6, интеллектуальные ответы — к Phase 8.
[Граница принятого выпуска](PRODUCT_SPEC.md#client-financial-shift-close).

<a id="season-next-20261228"></a>
## Паспорт сезона · CLB-LOYALTY-04-06 и дальнейшие этапы

28.12.2026 · [Согласованный объём](PRODUCT_SPEC.md#season-passport-20261228)
охватывает автоматический зачёт подтверждённого прихода, настройку, паспорт
и добровольные цифровые карточки. Следующие этапы остаются отдельными.

* 07. Максим принял r6 этапов 04–06. Разрешена локальная реализация
  [самостоятельной отметки](PRODUCT_SPEC.md#season-stations-20261229).
  Сначала защищённые NFC-метки внутри клуба, опционально планшет
  с обновляемым QR. Свежую ссылку или кадр можно переслать. Игровая
  отметка сама по себе не создаёт личный вход, ранний визит или право
  на материальный подарок. Проверить оборудование и переходы в оба бота
  на iPhone и Android отдельно.
* 08. Титул виден только по явному согласию гостя в конкретной подтверждённой
  гостевой группе этого клуба. По умолчанию показ выключен. При первом
  показе, смене и продлении в группе обсуждений использовать текст
  «Титул могут увидеть и в комментариях канала, в том числе люди, которые не вступали в группу. В других чатах ваш профиль не изменится».
  При смене группы и продлении получить новое согласие. Не менять чужие
  подписи, другие чаты и глобальный профиль. Проверить конфликт с подписью
  администратора. Если снятие не подтверждено, явно показать это состояние.
  Максим принял 04–07, оборудование не проверено. На 29.12.2026 для 08
  разрешены [локальная проверка титулов](PRODUCT_SPEC.md#season-community-20261229)
  и независимая [рабочая карточка](PRODUCT_SPEC.md#staff-photo-20261229).
  Реальные операции в Telegram остаются выключены до отдельного решения
  и натурных испытаний. Максим принял локальную программную сборку 04–08
  в проверенных границах. Оборудование и нативные клиенты не проверены.
* 08.1. Для новых заданий «Без пропусков» разрешена локальная реализация
  [выбора срока серии](PRODUCT_SPEC.md#season-series-20261229).
  Условия начатых кругов сохраняются. Режим входит в принятую 04–09 R2.
* 09. Максим согласовал [локальную реализацию наград](PRODUCT_SPEC.md#season-rewards-09).
  Личная ступень открывает право на выбор и резерв. Исполнитель проводит
  передачу, отдельный управляющий разрешает спор. Владелец сверяет фонд,
  журнал и результаты. 30.12.2026 Максим принял [локальную 04–09 R2](../ops/CABINETS_UX.md#loyalty-04-09-r2-acceptance).
  Нативные проверки и решение о развёртывании остаются отдельными.

### Будущие работы · PROPOSED · продолжение записи CB1 02.1

### Клубная карта, предоплата, бонусы и очные покупки

Персональная карта клуба в обоих гостевых входах, позже в браузере.
Apple Wallet и доступные варианты Android рассмотреть после проверки
совместимости и доступности. Постоянный QR карты служит для идентификации.
Для списания нужно отдельное подтверждение конкретной покупки, клуба и суммы.

Разделять деньги гостя, бонусы, депозит стола и продажи. Независимо настраивать
бонус за заблаговременное пополнение и кешбэк за покупку. Определить сроки,
лимиты, округление, совместимость акций, возвраты, блокировку и перевыпуск.
Суммы и проценты открыты.

Начать со сверки в режиме чтения с карточной системой площадки, r_keeper
или другой кассой. Для каждого баланса выбрать один источник учёта, включая
вариант без внешней системы. Исключить повторы чеков и двойную выручку.
По FIN-006 депозитные карты учитываются отдельно и по умолчанию не входят
в выручку. Сохранить [границы финансовой смены](PRODUCT_SPEC.md#financial-interim-reports).

Для допускающих это заданий учитывать завершённую персональную очную покупку
по клубу, гостю, рабочей ночи, каналу и уникальному ID операции без второго
сканирования. Исключить пополнение, предзаказ, копию карты и общий счёт.
Исправления и возвраты привязывать к исходной операции с версией и аудитом.
Отмена и полный возврат снимают только это основание. При частичном возврате
предлагается сохранить зачёт, если осталась оплаченная подходящая позиция.
Остальные основания ночи сохраняются. До реализации отдельно согласовать
денежную, фискальную и правовую модель. Интеграции не подтверждены.
