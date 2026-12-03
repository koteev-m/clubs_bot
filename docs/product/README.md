# Product rebaseline: как читать документы

<a id="proposals-20261203"></a>
## Материалы следующего этапа — PROPOSED, 2026-12-03

[Гостевая витрина и дизайн-ресурсы](GUEST_SHOWCASE_DESIGN_PROPOSED.md) описывают
пилот CB1 на общей теме Night Concierge и будущие медиаполя клуба и ночи.
[Интеллектуальный помощник](AI_ASSISTANT_DIRECTION_PROPOSED.md) детализирует
сценарии, зависимости и приёмку в рамках §22 и Phase 8/9. Открытые вопросы
привязаны к [существующим решениям](OPEN_DECISIONS.md#proposal-decisions-20261203).

Следующий узкий [trusted TARGET binding contract](ROLE_TARGET_TRUSTED_BINDING_CONTRACT_PROPOSED.md)
имеет статус **PROPOSED**: multi-client platform entry, single-client branded scope,
terminal binding incarnations, durable generation/mapping epoch и commit-time
revalidation. Registry/credentials/runtime activation этим не реализуются.

Локально реализован [read-only TARGET identity/audience verifier](../ops/role-target-identity-verifier.md).
Он не подключён к production authorization и не выдаёт assignments. Invitation
protocol/ownership/proof v2 и activation остаются отдельными PROPOSED границами.


Следующий проект технического протокола:
[SIGNED TARGET identity/admission](ROLE_TARGET_IDENTITY_CONTRACT_PROPOSED.md) —
**PROPOSED**, separate ownership/audience proof, two-stage invitation, typed
unclaimed-invitation cutoffs, atomic Confirm и explicit regrant. Он дополняет
assignment contract; не является activation или новой принятой permission matrix.
[Source-aware platform adapter](../ops/role-platform-revoke-adapter.md) реализован
локально; identity/invitation markers и proof v2 требуют будущего отдельного этапа.


Технический следующий этап после принятой восьмиролевой модели:
[ROLE_ASSIGNMENT_CONTRACT_PROPOSED](ROLE_ASSIGNMENT_CONTRACT_PROPOSED.md) — один
контракт source-based assignments/delegations/effective permissions, scoped
revoke/full disable, all-writer compatibility и migration gates. Пять направлений
приняты для [локальной inactive foundation](../ops/role-assignment-foundation.md);
production policy/activation/cutover остаются закрыты. Existing grants и рабочая
авторизация не переходят на новую модель автоматически.

Текущая role model принята 2026-11-10: **восемь ролей и один Владелец бизнеса** —
[PRODUCT_SPEC §29.18](PRODUCT_SPEC.md#business-role-model-20261110),
[решение](OPEN_DECISIONS.md#role-model-20261110-decision). Девять ролей 2026-11-09
сохраняют историю; технические варианты находятся в
[PROPOSED-контракте](ROLE_WORKSPACES_PROPOSED.md#role-model-20261110).

Этот каталог отделяет исходный продуктовый замысел от целевого контракта и от фактически подключённого поведения repository. Первая базовая линия снята на commit `df7685facb52a6e5731a520669dfa2c73f6ccf24` 2026-08-17. Проценты готовности не используются: у требований нет согласованной весовой формулы.

## Порядок чтения

1. [PRODUCT_SPEC.md](PRODUCT_SPEC.md) — нормализованный целевой контракт с устойчивыми requirement IDs.
2. [OPEN_DECISIONS.md](OPEN_DECISIONS.md) — pending choices и явно принятые пользователем decision records.
3. [AS_BUILT.md](AS_BUILT.md) — доказанное состояние production wiring на зафиксированном commit.
4. [CONCEPT_CODE_GAP.md](CONCEPT_CODE_GAP.md) — полная трассировка требований к коду, gaps и bounded evidence.
5. [slices/PRIVATE_SUPPORT_LOOP.md](slices/PRIVATE_SUPPORT_LOOP.md) — canonical specification первого accepted product slice после прочтения target decisions и current/gap evidence.
6. [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) — dependency-aware последовательность, а не календарный план.
7. [CONCEPT_SOURCE.md](CONCEPT_SOURCE.md) — неизменяемый первичный источник намерения.

Для будущих Telegram-подключений после target/decisions читать
[MANAGED_BOTS_DIRECTION.md](MANAGED_BOTS_DIRECTION.md): направление владельца,
каталог восьми специализаций, официальные возможности Telegram, source evidence
и открытые вопросы. Каталог не дублирует DEC-042, не добавляет decision record
и не делает предложенные продукты/архитектуру принятыми. `PROPOSED` внутри него —
метка предложения, а не новый статус requirement rows.

## Управление документами

`DEC-026`, option D, принят пользователем 2026-08-17. Принята ровно следующая governance policy:

1. [CONCEPT_SOURCE.md](CONCEPT_SOURCE.md) остаётся неизменяемым источником исходного замысла.
2. [PRODUCT_SPEC.md](PRODUCT_SPEC.md) является target product specification после применения явно принятых решений.
3. Каждое расхождение между concept, `AGENTS.md`, repository docs и code классифицируется отдельно как `KEEP`, `AMEND`, `DEFER` или `REJECT`.
4. Наличие требования в прежнем `AGENTS.md`, legacy docs или implementation в code не даёт capability автоматического product acceptance или priority.
5. До отдельного item-level решения disputed capability нельзя удалять, объявлять обязательной/принятой или выводить в пользовательскую navigation.
6. `AGENTS.md` служит короткой navigation/instruction map для repository, product docs, engineering rules и обязательных проверок, а не второй полной product spec.

Initial eight repository/source conflict items классифицированы пользователем 2026-08-18: семь `AMEND`, один `DEFER`. Classification не означает `AS_BUILT`, соответствие текущего кода или завершённую implementation. [PRODUCT_SPEC.md](PRODUCT_SPEC.md) содержит отдельный accepted-decision overlay layer, не смешанный со 170 immutable-source requirement rows.

Первый accepted product slice — [Private Support Loop](slices/PRIVATE_SUPPORT_LOOP.md), authority `DEC-036`, status `ACCEPTED_NOT_IMPLEMENTED`. Acceptance/classification задаёт target boundary и не является `AS_BUILT`: production code меняется только отдельной implementation-задачей с tests, review и обязательными delivery gates.

Следующие baseline proposals не приняты `DEC-026` и остаются `DECISION_REQUIRED` там, где требуют выбора пользователя:

- решения пользователя только после их явного принятия и записи в decision log;
- [AS_BUILT.md](AS_BUILT.md) как снимок текущей реализации;
- production code и tests как доказательство исполнения;
- существующие repository documents — по granular reconciliation status из [AS_BUILT.md](AS_BUILT.md), а не с blanket-ярлыком historical.

## Статусы

| Статус | Значение |
|---|---|
| `SOURCE` | Прямо следует из неизменяемого `CONCEPT_SOURCE.md`. |
| `AS_BUILT` | Подтверждено production-кодом, фактическим wiring и runtime path. |
| `TEST_ONLY` | Поведение присутствует только в test code или test fixture. |
| `DOC_ONLY` | Утверждение существует только в старом документе/SOP. |
| `PRESENT_UNWIRED` | Код или asset существует, но не включён в production runtime path. |
| `PARTIAL` | Подтверждена только часть заявленного capability либо flow обрывается. |
| `GAP` | Требуемого поведения в relevant production path не найдено. |
| `UNKNOWN` | Repository не даёт достаточного доказательства. |
| `DECISION_REQUIRED` | Нужен явный выбор пользователя. |
| `ACCEPTED_DECISION` | Прямо принято пользователем и записано в decision record. |
| `ACCEPTED_NOT_IMPLEMENTED` | Product slice принят как target boundary, но его end-to-end production implementation не выполнена. |

Decision log содержит 42 records: 32 `ACCEPTED_DECISION` и 10 `DECISION_REQUIRED`. 16 records, принятых до `DEC-037`, сохраняют историю принятия (датированные уточнения `DEC-003/005/007/017` внесены 2026-10-27) (`DEC-003`, `DEC-004`, `DEC-005`, `DEC-007`, `DEC-017`, `DEC-025`, `DEC-026`, `DEC-028`–`DEC-036`), а `DEC-001`, `DEC-002` и `DEC-027` остаются pending. `DEC-006` принят 2026-11-10 для explicit same-network club assignments/promoter booking; analytics/quotas/rewards этим scope-решением не принимаются. `DEC-037` — seventeenth accepted record и отдельное operational security/governance decision; `DEC-038` — eighteenth accepted record и отдельное operational security/governance decision, узко заменяющее provider/VNC host-authentication prerequisite только для exact stage endpoint/Ed25519 fingerprint при сохранении strict checking и всех остальных execution gates. Эти два operational records не входят в product overlay. `DEC-039` — nineteenth accepted record: Telegram identity владельца платформы, read-only доступ к кабинету и изоляция будущих владельцев клубов; он добавлен в overlay `PRODUCT_SPEC.md` без изменения 170 immutable source requirements и прежних legacy OWNER/GLOBAL semantics. `DEC-040`–`DEC-042`, принятые 2026-10-27, добавляют клиентскую изоляцию, отдельные заявки на клубы и брендированные Managed Bots подключения; новая функциональность `ACCEPTED_NOT_IMPLEMENTED`. Target/UX/acceptance находятся в [PRODUCT_SPEC](PRODUCT_SPEC.md#client-onboarding-contract), адресная дельта кода — в [CONCEPT_CODE_GAP](CONCEPT_CODE_GAP.md#client-bot-delta), первая задача — в [roadmap](PRODUCT_ROADMAP.md#client-first-implementation). Узкий read-contract §28 отдельно принят владельцем 2026-10-27; его локальная реализация описана в [bounded AS_BUILT delta](AS_BUILT.md#client-read-local) и не завершает onboarding/multi-bot outcome. Рекомендации имеют отдельные dispositions/defaults и не становятся принятым выбором через wording, dependency или существование кода.

Уточнение от 2026-11-28 приняло выбор по DEC-010 и DEC-011. Поиск по имени
ведёт к единому внутреннему посещению, а QR остаётся дополнительным для
персонального приглашения. Подробности ротации и доставки открыты в DEC-020.
[Гостевой контракт](PRODUCT_SPEC.md#guest-entry-support-20261128).

Сводный count сверяет актуальный `Status` всех 42 records: учитывает ранее принятые
2026-11-03 DEC-008/009/018 и принятое 2026-11-10 уточнение DEC-006. Прежние
исторические ordinal/count формулировки не создают новых решений.

## Правила доказательности

Уточнение от 2026-11-29 приняло первые выпуски музыкальных релизов,
персональных приглашений, истории подтверждённого входа и лояльности. См.
[§29.24](PRODUCT_SPEC.md#guest-program-20261129) и DEC-011/013/014/020.

**Датированное уточнение, 2026-10-28:** владелец принял [технический контракт А/Б, §29](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract), уточняющий `DEC-039`–`DEC-042` без новых decision/card IDs. В пределах А отдельно разрешены local implementation/tests/docs; club creation/minimal profile относятся к Б, Managed Bots и tenant isolation всех legacy surfaces остаются отдельными outcomes. Прежние формулировки read-only scope §28 и решения от 2026-10-27 сохраняют историю, а не отменяют новое разрешение. [Bounded local delta](AS_BUILT.md#client-onboarding-a-local) не является runtime evidence; фактические проверки/final review/final-byte hashes находятся в [checkpoint](../ops/PROJECT_STATUS.md).

- `SOURCE` не означает `AS_BUILT`, а наличие класса, route, repository или asset само по себе не означает production availability.
- Для `AS_BUILT`, `PARTIAL` и `PRESENT_UNWIRED` указывается относительный path, ограниченный диапазон строк, symbol/route/test и объяснение фактического runtime значения.
- Для ключевого flow проверяется цепочка `entrypoint → route/router → handler/service → repository → persistence → response/UI`.
- Tests подтверждают контракт или регрессионную защиту, но не заменяют production wiring.
- Generated build output не используется как источник продукта; tracked source/assets и build packaging рассматриваются отдельно.
- Отсутствие найденного кода фиксируется как `GAP`, а не как доказательство того, что capability невозможно реализовать.
- Platform claims из source не считаются вечными фактами. В `PRODUCT_SPEC.md` они отделены как `SOURCE_PLATFORM_CLAIM`; проверенное на дату состояние либо необходимость повторной проверки отмечены отдельно.
- Каждый requirement в `PRODUCT_SPEC.md` имеет собственный bounded line locator в immutable source; family-level coverage не заменяет per-ID mapping.

## Неизменяемость source

`CONCEPT_SOURCE.md` — byte-for-byte копия attachment: SHA-256 `f44b72055694f4762ff1f1d935e9e3889e035acc598b487daf487fb42f8db027`, 36928 bytes, 702 строки. В нём нельзя исправлять формулировки, противоречия, ссылки или даты проверки. Нормализация, текущая проверка фактов и выводы аудита находятся только в соседних документах.

## Область первой базовой линии

Документы описывают repository на exact `origin/main` commit, а не развёрнутую внешнюю среду. VPS, Telegram API, реальные secrets, runtime data и deployment не проверялись. Поэтому утверждения о фактически запущенном экземпляре остаются `UNKNOWN`, если их нельзя доказать packaging и application wiring.

## Историческое уточнение модели управления, 2026-11-09

Прямо принят новый основной набор из девяти ролей и ограниченный процесс
делегирования подготовки: [PRODUCT_SPEC §29.17](PRODUCT_SPEC.md#owner-manager-model),
[decision addendum](OPEN_DECISIONS.md#owner-manager-model-decision),
[контракт](../ops/owner-manager-contract.md),
[последовательность](PRODUCT_ROADMAP.md#owner-manager-sequence).
Он заменяет конфликтующие target названия/обязанности DEC-004/005 и сохраняет
технические пакеты и исторический staff-контракт 2026-11-08. Это target acceptance,
не автоматическая миграция RBAC, не новые network/GLOBAL grants и не runtime evidence.
Источник `CONCEPT_SOURCE.md` и прежние решения не переписываются.

## Исторический проект девяти рабочих кабинетов — PROPOSED, 2026-11-09

[Матрица прав, evidence, кабинеты и безопасный переход](ROLE_WORKSPACES_PROPOSED.md)
подготовлены на main после PR #567. Это проект для отдельного принятия, не overlay
утверждённых permissions. Существующие staff packages, grants и статусы решений
не меняются. В документе отдельно указаны блокеры полного операционного кабинета
и первый безопасный local этап без выдачи новых прав.

## Актуальное уточнение: восемь ролей, 2026-11-10

[Прямое решение](OPEN_DECISIONS.md#role-model-20261110-decision) объединяет прежних
владельцев сети/клуба в одну роль Владелец бизнеса, принимает target hierarchy
owner → необязательный network manager → club manager → lower staff и отдельное
configuration delegation менеджеру. Scope и финансовая capability проверяются
независимо на сервере. DEC-006 принят для explicit same-network club assignments
и own promoter bookings; attribution CLUB/конкретный promoter отделяется от
financial mode. Подробности не дублируются: [target](PRODUCT_SPEC.md#business-role-model-20261110),
[gaps](CONCEPT_CODE_GAP.md#role-model-20261110-gap),
[последовательность](PRODUCT_ROADMAP.md#role-model-20261110-sequence).

Exact permission/delegation/writer/schema/migration, attribution corrections/UI,
финансовые режимы, rewards, music upload и emergency recovery остаются PROPOSED/
открытыми в своих границах. Accepted product direction не изменяет existing grants,
packages/legacy assignments, production RBAC или runtime. Новых DEC ID нет;
immutable concept и 170 source rows сохранены.

### Inactive TARGET binding foundation

[Local V078/lifecycle/mapping evidence](../ops/role-target-binding-foundation.md)
records the bounded accepted implementation of the
[trusted-binding contract](ROLE_TARGET_TRUSTED_BINDING_CONTRACT_PROPOSED.md#0-accepted-local-foundation--2026-11-11).
No actual connection, credential resolver or TARGET authorization is activated.
