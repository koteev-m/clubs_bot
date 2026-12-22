# AS_BUILT: repository snapshot

## Шаблоны заведений · DEC-035 · локальный кандидат V119

Владелец сети создаёт и публикует версии настроек. Подтверждённый предпросмотр
позволяет создать новый непубличный клуб с независимой конфигурацией.
[Состав, проверки и границы первого выпуска](../ops/club-config-templates.md).
Копирование действующего клуба и новые полномочия в этот срез не входят.

## Control-head operator correction — local, unwired, 2026-11-12

[Standalone P1 fix/evidence](../ops/role-target-db-control-head-foundation.md#role_target_control_operator_p1_fix--local-correction-2026-11-12)
pins catalog-first transaction-local SQL resolution in lease/publisher independently
of guarded maintenance. Metadata SELECT checks the persisted UUID; publisher checks
exact RETURNING identity/fence and complete canonical poststate before commit.
Original ordinary-role false lease and wrong-target UPDATE probes reproduce RED→GREEN.
No migration, current authorization, runtime registration or TARGET activation changes.


## DB maintenance control head — local, unwired, 2026-11-12

[V079 implementation/evidence](../ops/role-target-db-control-head-foundation.md)
adds empty control-head/publication-history storage, exact transaction-bound
PostgreSQL SHARE lease (H2 exclusive parity), synthetic fence-first publisher and
finite protected-bundle composition for existing inactive PLATFORM maintenance.
The original signed verifier/actor/root/CAS/audit/receipt path is reused; the new
receipt domain binds the admitted publication. Bare evidence writers refuse a
controlled root. No current authorization, V077/V078, grants, active bot or staff
state changes automatically. ENABLED is a metadata publication gate, not ACTIVE
or user authority. Real config/intent/credential sources, multi-replica updater
participation and runtime adoption remain blocked; default providers deny.

## Production maintenance providers — design only, 2026-11-11

[Lease/intent contract §10](ROLE_TARGET_TRUSTED_BINDING_CONTRACT_PROPOSED.md#production-lease-intent)
is **PROPOSED**, not implemented: maintenance-purpose DB control head, explicit
transaction-bound context port, finite trusted manifest and fence-first config
publication. Separate-process disposable probes verify DB primitives plus unchanged
V078 guards with a test model; they do not establish live provider/updater coverage.
Production lease/intent/credential providers remain absent. Current authorization,
NightConcierge connection, migrations and all activation boundaries are unchanged.

## Commit-time TARGET maintenance — local, unwired, 2026-11-11

[Adapter/evidence](../ops/role-target-commit-time-maintenance.md) connects the existing
platform-only Disable/Revoke/selected-material retirement writer to fresh signed
maintenance checks under a required shared authority/context lease and actor/root
DB locks. Canonical snapshot/expected fence, audit, post-state and durable receipt
share one transaction; retry reacquires/rechecks everything without refreshing pins.
Read pins do not authorize writes. Production lease/intent providers are absent;
no production DI/routes/jobs or credentials. Create/Replace/AttachReference/BRANDED,
ACTIVE and TARGET issuance remain blocked. V077/V078 and old RBAC writers unchanged.


## TARGET maintenance selector — local, unwired, 2026-11-11

[Selector and evidence](../ops/role-target-maintenance-selector.md) compose strict
TARGET maintenance authentication on the separate live platform channel with
current server context, exact configured platform owner or independent business
proof and two read-only V078 snapshots. A selected immutable metadata pin is not
write authorization. Business/auth-context/server-intent providers have no runtime
adapter and default deny; no ownership is inferred from creator/membership/roles.
Read-only core-data type visibility is exported only for backend composition.
V077/V078/writers, normal Mini App/platform-owner paths and DI/routes are unchanged;
ACTIVE, credentials, TARGET grants/invitations and mutation integration stay off.

## Durable TARGET binding source — local, unwired, 2026-11-11

[Read-only source/evidence](../ops/role-target-durable-binding-source.md) reads one
coherent qualified V078 root/incarnation/credential/mapping snapshot from exact
server pins. Inactive/revoked metadata never grants TARGET identity/audience or
permissions. Aggregate root version/generation and exact mapping high-water are
checked; PostgreSQL operators use a transaction-local pg_catalog-first path.
No schema/writer/legacy auth changes or production selector/resolver/DI/route/job.
ACTIVE remains SQL/service-denied; future mutations need locked revalidation.

## TARGET binding P1/P2 correction — local, 2026-11-11

[Focused fix/evidence](../ops/role-target-binding-p1-p2-fix.md) corrects unpublished
V078 schema masking and unfenced child mutations. PostgreSQL functions use the
trusted Flyway schema/pg_catalog, explicit pg_temp-last configuration and invoker
security. H2/PG child guards lock exact roots NOWAIT and advance storage revisions
atomically; service input CAS and final receipt pins are preserved. Composite
commands may advance multiple revisions. Prior foundation evidence is historical
for these two properties. No production authorization/provider/route activation.

## Inactive TARGET binding foundation — local, 2026-11-11

[V078 and implementation evidence](../ops/role-target-binding-foundation.md) add
empty root/incarnation/reference/material/receipt/scope tables plus a durable
per-client mapping high-water mark. Metadata-only triggers cover client predicate
changes, exact mapping DML and FK club-delete cascades; client-ID reuse preserves
the fence. Previous migration bytes, grants and runtime authorization are unchanged.
Internal platform lifecycle supports PENDING/DISABLED/terminal REVOKED, monotonic
CAS/version/generation, independent maintenance evidence, actor/root locks,
transactional audit/current-only receipts and credential-reference retirement.
H2 trigger quoting follows JDBC identifier case; row-label normalization stays
inside the new binding package, leaving the old OnboardingSql unchanged.
ACTIVE is deliberately blocked in SQL and operations. No actual bot/credential
is adopted, no resolver or production evidence provider exists, no DI/route/job
calls it. NightConcierge/current Mini App/platform-owner flow is unchanged;
TARGET identity/audience readers and V077 remain unwired. This is a local inactive
foundation, not deployed RBAC or a usable branded-bot registry. Privileged schema
bypass/restore, actual credential invalidation, proof v2 and future activation
need separately reviewed adapters/contracts.

## Canonical TARGET audience — local, unwired, 2026-11-11

[Read-only provider and evidence](../ops/role-target-canonical-audience-provider.md)
combine an explicitly pinned/current canonical server binding with one-statement
`clients`/`client_clubs`/`clubs` snapshots. Active/unarchived client, exact finite
mapping set and lifecycle version are checked. Private clubs remain eligible
resources; no membership/grants are inferred. Current binding defaults deny, with
exact connection-object and revision checks. No persisted bot registry is claimed.
The existing verifier compares immutable canonical snapshots across its reads;
this is not a transaction fence, durable mapping epoch or user authority.
No production DI/route, grant writer, migration or TARGET activation was added.

## TARGET identity verifier — local, unwired, 2026-11-11

Bounded unpublished follow-up on `5550b944990d8c1c93c0a5012d31db209f93ea6d`.
[Internal read-only verifier](../../app-bot/src/main/kotlin/com/example/bot/plugins/target/TargetIdentityVerifier.kt)
reuses existing Telegram HMAC with strict TARGET parsing, 0≤age<300с/zero future
skew and explicit finite server audience snapshots. It returns only typed identity
metadata. Default audience provider denies; no real registry/DI/route or RBAC reader
is connected. Legacy Mini App24h/future/duplicate semantics are unchanged.
[Evidence/remaining boundaries](../ops/role-target-identity-verifier.md).
Invitation issue/claim/confirm, nonce/proof v2, business ownership and TARGET
admissions are not implemented by this follow-up. V077/platform adapter preserved.


## Role assignment foundation — local, inactive, 2026-11-10

Bounded unpublished candidate on `5550b944990d8c1c93c0a5012d31db209f93ea6d`.
The owner accepted the five architecture directions in the
[assignment contract §0](ROLE_ASSIGNMENT_CONTRACT_PROPOSED.md#0-локальная-реализация-и-граница-активации)
for local implementation only. This is repository/test evidence, not deployed RBAC.

[V077](../../core-data/src/main/resources/db/migration/postgresql/V077__client_role_assignment_foundation.sql)
and its H2 counterpart add three empty tables: scoped role sources, limited
delegations and admission fences. No old migration or actual grant is changed.
[JdbcRoleAssignmentFoundation](../../core-data/src/main/kotlin/com/example/bot/data/client/assignments/JdbcRoleAssignmentFoundation.kt)
provides isolated issue/revoke/delegate/disable/readmit operations and evaluates
virtual provenance under active membership/version, exact scope, epoch, pinned
registered policy, dependency and expiry checks. Actor/client locks serialize
writers; CAS, transactional audit/receipts and current-state replay are persisted.
Providers default deny. There is no DI/route/evaluator wiring to existing authorization.

[LegacyClientAuthorityWrites](../../core-data/src/main/kotlin/com/example/bot/data/client/onboarding/LegacyClientAuthorityWrites.kt)
fences incompatible old writers before mutation for new controlled/mixed subjects;
empty additive tables preserve old behavior. Mapped legacy promoter writes acquire
the same client lock. A local [source-aware platform adapter](../ops/role-platform-revoke-adapter.md)
now terminates role/delegation authority and disables subject admissions before
legacy cleanup in the existing platform membership transaction. Restore never
revives sources/epochs and rejects flat club-grant restoration in controlled scopes.
No-state legacy behavior and existing explicit restore protections are retained.
Per-tuple cutover and real staff materialization remain unauthorized.
Internal full disable rejects active opaque legacy authority instead of partially
disabling it. Existing grants/readers, invitations and operational routes remain
their earlier contracts. No actual user was migrated.

Disposable H2/PostgreSQL tests and bounded security review are recorded in
[foundation evidence](../ops/role-assignment-foundation.md), including exact checks
and remaining verification limits. No production policy catalog, ownership or
TARGET-invitation adapter, compatibility import, mounted API/UI or real activation
is claimed. The following older snapshot sections retain their historical scope.

## Bounded local refresh: owner club setup

The unpublished candidate over `aeb80259f7208deee78c38dd5e68ebd899c2aa96`
continues [private owner setup](PRODUCT_SPEC.md#owner-club-setup).
`ClubProfile` renders `ClubSetup` from the existing signed, no-store profile,
layout, calendar, booking-rules and owner booking-preview reads. It counts
placed tables only on saved plans, and counts materialized nights within
the calendar response. Rule version 1 denotes initial values. Night checks
compare business dates and actual time windows across reads and compare
canonical IDs for event links. A mismatch withholds readiness and offers a
retry. A temporary preview read failure preserves an authorized entry point.

`ClubLayoutViews` now returns `bookingLinkStatus` for tables in the existing
layout response. It shares booking link validation with
`ClubTableAvailability`. `ClubBookingPreview` includes the materialized
`nightId` used to check the event link so the preview can request the existing
availability snapshot for that night and hall. Projected nights without a
stored ID never issue an availability request. Neither projection grants
guest access. The profile and its setup actions use the existing exact
client and club grants and the preview also requires owner identity.

In client mode, `ClubHallsScreen` edits the selected card and renders the
snapshot from the same layout adapter that owns the versioned mutation and
its retry. An image 404 is checked against authorized metadata. Temporary
errors and concurrent replacement preserve access to the layout. Profile
drafts keep their original version. The owner can explicitly reapply edits
to unchanged fields after a conflict. Calendar, rules and preview return
through the cabinet history, and dated rules with inherited hours refer to
the server preview. A profile denial increments an authority epoch and cancels
the active read. Old command results remain fenced after a later authorized
read. An unresolved command retains its payload and key across that recovery.
Profile results and hall command results cannot replace a known newer version.
The setup view remounts on saved timezone changes and checks response timezones.
Preview entry uses the confirmed profile permission and remembers explicit
refusal through temporary reads. Image bytes must match the saved SHA-256 and
the hall revision is checked before and after loading. A preview mismatch
refreshes the full snapshot once, then keeps an explicit retry. The dated-hours
draft preserves inherited opening days as null and requires an explicit day
when converting to complete custom hours. Admin hall editing retains its
existing flow. This is source and local-test evidence for a private cabinet. See the
[repository checkpoint](../ops/PROJECT_STATUS.md) for verification and limits.

## Bounded local refresh: booking cutover fence

V073 is empty on migration. A row reserves an exact club, canonical night
and booking table for exclusive protected admission. Composite foreign keys
bind both the V070 event link and V072 table link to that club. The only
activation helper lives in test sources. It requires an already mapped
private club, current grants and verified links, and refuses active
obligations. This does not activate the table or route guest traffic.

Legacy DB HOLD, direct booking, confirm, HOLD prolong/consume, active status
writes and legacy session opens check admission before acquiring slot or
child locks. The lock is on the existing client-club mapping. A legacy
writer holds it until commit. Test activation takes that lock first, then
the protected client/club and linked-event locks. It reads under
READ COMMITTED and rechecks the obligations after waiting. Protected
writers retain their club lock and V071 replay. Legacy seating checks the
stored booking ID and the explicit layout reference because the old route
can supply the latter. A malformed overlap is refused without inferring a
new relationship from table numbers.

A3 and the direct promoter assignment use the same uncached ownership guard
inside BookingState. The optional legacy WebApp raw INSERT also excludes
mapped clubs in its transaction. Application onboarding only creates client
mappings with new clubs. The verified boundary assumes this existing
containment and a fleet running the guards. A legacy process without these
checks, raw SQL, or adoption of an existing A3 club with in-flight memory
state is outside this local proof. A future activation must prove that those
writers are quiescent before enabling any guest route.

## Bounded local refresh: protected booking and table occupancy

New protected DB HOLD and confirm resolve their booking-table ID through
the unique, active V072 hall-table link. They read open table sessions using
the saved V070 legacy UTC start in the same transaction as the obligation.
The protected booking and seating writers serialize on the club row. New
reservation commands check occupancy before the slot lock and again before
writing. An occupied table blocks confirm without consuming its HOLD.
Closed sessions leave the other booking and HOLD checks in force.
On PostgreSQL the protected booking club lock and the shared linked-event
lock exclude row updates while allowing legacy foreign-key checks from a
writer that already owns the slot lock.

Authorized V071 replay still precedes occupancy checks. A live HOLD can
replay its existing result and a completed confirm returns the stored booking
even if a session appeared later. A changed payload or revoked grant still
prevents replay. No new migration or guest wiring is involved.

The legacy `BookingHoldRepository.createHold` and
`BookingRepository.confirmFromHold` paths reached from `SecuredBookingRoutes`
do not take the club lock or check sessions. `AdminTableOpsRoutes` also uses
the independent legacy session writer. A disposable PostgreSQL control
demonstrated that direct legacy HOLD can commit after a competing protected
seat and leave both rows. The private-club boundary remains in place. Sharing
a table and night with those writers requires an explicit cutover contract.

## Bounded local refresh: canonical table availability

The private owner booking preview requests one club, canonical night and
hall through the existing client namespace. It checks current
`client.club.read`, active membership and client mapping, and the recorded
creator boundary. The route reads a single repeatable-read snapshot without
locking for update. It projects layout IDs and status codes only. The
snapshot shows the sampled time in the club's timezone.

V070 verifies the scheduled night and both event boundaries. V072 verifies
the table identity. The projection uses unexpired HOLDs, BOOKED and SEATED
bookings, and OPEN sessions keyed by the saved legacy UTC start. Conflicting
evidence produces an unknown status. An open session alongside a booking
also stays unknown until the records have a proven shared identity. An
inactive booking row produces unavailable. The map, table list and card use the same result. A refresh
failure clears the previous statuses. Guest booking remains disconnected.

Proposed staff permission matrix for separate approval

| Capability | Proposed scope |
| --- | --- |
| View table statuses | Exact club-scoped occupancy read |
| Seat and release tables | Separate exact club-scoped session write |
| Record or adjust deposits | Separate exact club-scoped finance write |
| Configure halls and tables | Existing exact `client.club.layout.write` |

The proposal assigns no grants. Runtime authorization must resolve a current
actor, client and club, with operation-specific permission checks. A role
name alone conveys no permission in this proposal.

## Bounded local refresh: linked table sessions and deposits

The disconnected table-operations adapter resolves a physical table using its
client, club, hall and layout identity. It requires an active hall and both
active table rows, plus their same-club V072 link. Under the club lock it
verifies the V070 event and uses the link's saved legacy UTC start for all
session, deposit and shift keys.

Seating, the optional initial deposit and their audit records commit in one
transaction. Repeating seating for an occupied table writes nothing. A
request based on an earlier session also cannot reseat a freed table.
Inspection checks active sessions, recorded deposits, live HOLDs and
overlapping bookings. Closing a session and adjusting a deposit match the
resolved booking table and the supplied session identity. Deposit adjustments
append to the existing ledger.

Writes require a pre-existing draft shift and hold its row lock until commit.
The existing shift-close operation uses that same row. The adapter has no
route or DI binding. Staff authorization must join the transaction before
the club lock when a caller is wired. Stop-sales and linked-table activation
remain separate. Guest availability and HOLD still need to account for open
table sessions before a shared runtime can be enabled.

## Bounded local refresh: unified physical tables

The client hall editor starts with its saved table list. Single and atomic
batch creation work before an image is uploaded. The plan adds markers for
existing unplaced tables. Moving or clearing a marker preserves the table,
and replacing a plan preserves normalized marker coordinates.
The API returns null coordinates while the saved placement flag is clear.

V072 pairs new cabinet tables with one inactive DB booking row. Composite
foreign keys enforce the club and hall parents. The booking row owns the
number and capacity, and an update cascade keeps the linked layout fields
consistent. The booking decimal is edited in its own representation.
The closed guest preview shows confirmed links and omits monetary amounts.
Existing rows keep their IDs, raw monetary values and previously displayed
positions. Their links remain unset until a separately authorized process.

Existing legacy layout writers exclude mapped clubs. The table-operations
route still reads legacy layout IDs and uses them as session table keys,
whose database foreign key points to booking tables. Mapped private clubs
remain fenced from those operations. A future cutover must resolve the
explicit link before session, deposit or guest writes. No automatic
activation, historical backfill or physical deletion runs in this slice.

## Bounded local refresh: owner guest booking preview

The club cabinet offers a read-only mobile preview for the recorded club
creator with current exact `client.club.read`. The read uses saved halls,
images and table details, the canonical calendar, saved arrival rules, and
V070 link verification. It shows the business date and actual wall times.
The existing hall viewer handles interactive markers and the table list.

The preview reports `TABLE_MAPPING_REQUIRED`. Layout `hall_tables` and
booking `tables` have separate identities. Display properties and matching
numeric IDs do not prove a relationship. Availability stays unknown and
HOLD, confirm and guest booking history stay inaccessible in this preview.
The V071 write path remains internal with cabinet authorization. The guest
routes, A3, payments, QR, check-in and Telegram wiring keep their prior paths.

## Bounded local refresh: protected night check-in, 2026-11-03

The local core-data command handles manual Host admission for a DB booking
with a known guest in a mapped private club. It requires current client
membership, the exact `client.club.read` grant and an existing club-scoped
Entry Manager, Manager or Club Admin role. Both registered check-in
families and Telegram still use their existing wiring.

The command locks the client and club before locking the legacy event and
booking. It verifies the scheduled canonical night, the unique V070 link,
both saved UTC boundaries and the booking slot. New admission is limited to
the linked interval, including the start and excluding the end.
Admission and replay use timestamps at database precision.

The booking transition to `SEATED`, check-in, visit and success audit share
one transaction. The visit keeps the legacy `event_id` and the verified
`night_start_utc`. The existing visit uniqueness constraint and the audit
fingerprint distinguish a replay from a conflicting or historical partial
admission. This slice uses the existing schema through V071. Reward delivery
is outside the local command and requires a replay-safe contract before
runtime adoption.

## Bounded local refresh: protected night HOLD and confirm, 2026-11-03

The core-data repositories have explicit internal methods for the cabinet
prototype. The running application's booking routes and DI use the existing
legacy methods. The prototype checks the current exact cabinet grants and
accepts private mapped clubs with a versioned, uniquely linked night.

Writes acquire the client and club row locks before the legacy slot lock.
They verify the canonical and legacy UTC windows on the write connection.
Confirm checks and locks its original HOLD before inserting a booking,
consuming the HOLD and committing its command result.

V071 stores scoped command hashes, result IDs and original HOLD expiration.
An expired or cleaned-up HOLD cannot be recreated by replay. Confirm can
replay the existing booking after consuming its HOLD. The H2 migration also
removes the obsolete V1 status check while retaining V7's booking statuses.
Guest enablement still requires a common contract for the other writers,
guest authorization and resolution of the applicable open decisions.

## Bounded local refresh: canonical night event links, 2026-11-03

V070 adds an empty, one-to-one bridge between existing canonical nights and
legacy events. Both foreign keys enforce the same club and restrict deletion.
The link retains the exact UTC boundaries of the legacy event. No legacy
references, times or rows are rewritten by the migration.

- GET `/api/client/calendar/nights/{id}/legacy-event` classifies candidates
  using the stored business date, zone and UTC window. Several plausible
  events make the link ambiguous while each event retains its own identity.
- POST to the same private API path requires current `client.club.read` and
  `client.club.calendar.write` grants, a
  scheduled night, the current calendar version and an exact, unique match.
  The command shares the calendar's client and club locks. Link, version,
  audit and durable command receipt commit together. Calendar reconciliation
  refuses to change the interval or cancel a linked night.
- Guest readers and writers still use their existing paths in the local
  source. Deployment, validation against Stage and a shared lock contract
  with booking, finance and A3 are separate steps.

## Bounded local refresh: canonical operational nights, 2026-11-03

Local candidate in `/private/tmp/clubs-table-editor-ux-20261103` at
`9d4f54ce1da8796572e705af2bd16fee2392b5a5`. The accepted target and runtime
boundary are recorded in [DEC-008](OPEN_DECISIONS.md#dec-008--canonical-operational-night-definition).

- V069 adds the opening-day flag to the existing calendar rules. The shared
  schedule resolver interprets both wall-clock boundaries in the club's IANA
  zone. A DST gap moves the wall time forward, and an overlap uses the earlier
  offset.
- The cabinet registry assigns a stable ID to `(club_id, business_date)`.
  Calendar save and explicit reconciliation write under the shared client and
  club locks. They reconcile the next 56 business dates, future dated rules
  and already materialized future nights. GET projects unmaterialized dates
  from saved rules and uses stored windows for dates with a canonical record.
- A safe cancellation stores a tombstone and the last window. Safe reopening
  uses the same ID. Audit keeps before and after values. Started windows and
  legacy commitments are protected. The same resolver feeds the existing
  booking-rule preview.
- Legacy `events` feed public and booking readers. Bookings, HOLDs, lists and
  check-in can reference event IDs, and several operations use
  `(club_id, night_start_utc)`. The cabinet keeps this legacy data separate.
  Legacy events and dependent operational records in the business date or
  actual interval block the transaction. Event adoption, reference migration
  and verification against the deployed guest runtime are separate steps.

Verification and open integration work are tracked in [PROJECT_STATUS](../ops/PROJECT_STATUS.md).

## Bounded local refresh: owner UX and saved layout preview, 2026-11-02

Local candidate from `ab8bfaa6bbb80c1fd5fa6c91ffdb2ca12ba7e729`, branch
`codex/owner-ux-map`, isolated copy `/private/tmp/clubs-owner-ux-map-20261102`.
This is source wiring evidence, not a deployed revision. Accepted boundary:
[PRODUCT_SPEC §29.13](PRODUCT_SPEC.md#owner-ux-and-map).

- Owner summary and mapped clubs use separate exact-owner reads. Organization
  archive uses paired V066, lifecycle version, durable command/audit transaction,
  fresh emptiness checks and shared client lock. Archived clients are excluded
  from authority and invitation acceptance; restore does not restore grants.
- React owner navigation now has three real sections. The shared cabinet Shell
  scrolls content separately from bottom navigation, handles current Telegram
  viewport and safe-area; a single accessible club opens directly with an
  explicit organization path. User access and organization states are labelled
  separately. Private clubs say «Не опубликован» with the guest/booking boundary.
- HallPlanViewer reuses HallPlanStage and the canonical saved layout/image; table
  tap/list opens saved number/name/capacity, with 44px markers and 100–300% zoom.
  It has no mutation API or guest publication. Access-loss removes private UI.

Current checks, review and unverified device/runtime boundaries are recorded in
[PROJECT_STATUS](../ops/PROJECT_STATUS.md); earlier evidence below is historical.

<a id="client-layout-local"></a>
## Bounded local refresh: client club layout, 2026-10-31

Local uncommitted implementation from `main dbdbd2987298178ea22c06d8fe26302d1668ddec`
in `/private/tmp/clubs-layout-worktree`; this is not a deployed-revision claim or
a whole-repository audit. [Accepted scope](PRODUCT_SPEC.md#client-club-layout)
is the bounded client-cabinet part of `ONB-004`.

- `ClientOnboardingRoutes` registers `ClientLayoutRoutes` under the existing fresh
  signed client guard. `ClubLayoutOperations`, `ClubLayoutViews`, `ClubLayoutTables`
  and `ClubLayoutPlans` use the existing hall/zone/table/plan storage, client lifecycle
  lock, command ledger and audit. Read and write have separate exact grants; parent
  checks and current authority apply to every resource and replay.
- Direct and historical approved creation include the creator grant atomically.
  Paired V065 performs only the bounded active-prerequisite creator bootstrap,
  rejecting ambiguous provenance and preserving inactive-grant tombstones. Explicit
  revoke/restore behavior remains; no legacy role receives client authority.
- `ClientAccess` → `ClubProfile` → `ClubLayout` injects the client API into the
  existing `ClubHallsScreen`, `HallEditorScreen` and `HallPlanStage`. It supports
  name-only halls, images, table metadata/coordinates, conflict/retry/Back handling
  and access-loss cleanup. BIGINT IDs remain strings in the client path.
- Legacy containment and administrative/public access boundaries are unchanged.
  Calendar, booking, payments, staff, Managed Bots and publication are excluded.

Commands, test counts, focused review and remaining unverified boundaries are
recorded in the [local technical report](../ops/client-club-layout.md). Acceptance,
source wiring and locally passing tests do not establish Stage/prod or real Telegram
behavior. The historical snapshot below retains its original provenance.

Аудит выполнен read-only по production/test source на branch `codex/product-rebaseline-audit`, HEAD `df7685facb52a6e5731a520669dfa2c73f6ccf24`, синхронному exact `origin/main`, 2026-08-17. Внешний deployment, VPS, Telegram configuration, runtime data и secrets не проверялись; фактическая доступность уже развёрнутого экземпляра поэтому `UNKNOWN`.

Bounded refreshes: historical baseline audit above is preserved. After merged PR #479, only the private-`/start` identity boundary was selectively revalidated against current `main` commit `20aced05258ab8972b455c59b8038e9a4361f34e`. After merged PR #481, only the directly affected private-`/ask` club/category-selection and prompt-trust boundary was selectively revalidated against current `main` commit `249dedc0c511ea27308bbe57ebf4612c0a68ed09`. Merged PR #483 (production commit `f54426090b88f34963106533349cf6b81ad9bf32`, documentation commit `8d6578046e6c0923ca7f65fba15b1ea9c9658afe`, merge commit `09dfb37b9714dc3e4094278744e0b76baa8942d6`) received a bounded support-persistence refresh covering only ticket creation, status migration and legacy-mutation containment. Merged PR #484 (production commit `6c18a4041ee431f0fa5a86db3d516d6b4034a867`, documentation commit `20a3a6f99f67ceb45fb875b7933bdd709af376ce`, merge commit `f96b32de6a5e8d7e371bf0d7d5dde3e176a345f8`) received a bounded guest-ownership read refresh. Merged PR #485 (production commit `cfb77b3a9df3291038f0b2792d2185af12bf2aa3`, documentation commit `6b06cdea52a7ced43ddef5fd2cab177ff0e1190a`, merge commit `4146af8817a31d841df4ff51a4d2a4cb0929414c`) received the bounded staff read-surface and explicit-support-permission refresh below. Merged PR #486 (production commit `6de082b93d6e9ada9a857b3e5d953f8d56581693`, documentation commit `45b435b3d2bf65128a64632c7c5fdb48c2edb11f`, merge commit `4a1bc5aac2f5b491ddc608f3fa02d375f8633eae`) received the bounded take-and-reply refresh below. Merged PR #487 (production commit `63084ac39224359601f978f7a9bebf4d22f5fc3d`, documentation commit `bde4318b8f5896acd2e61642309dc107e8fd65d7`, merge commit `ce87a5a34fa7a077bcd9fa945901e72c13445822`) received the separate resolve/guest-resume/close refresh below. Merged PR #488 (implementation commit `fa62ef835348768c05b7ddf8ba224a6a8edfa805`, documentation commit `a44d5de9d0c5f86af5e2813245637ed1b0d4e308`, merge commit `9cffa3e8361f42b9a3c469ceebbff4fb0d0f3fe7`) received the truthful-delivery refresh below. Immutable test-only commit `e331c9991660f5d359aa22c9f73a9a4bcb7bd9af` receives the separate process-restart evidence refresh below; it changes no production source, migration or runtime endpoint, and no PR or merge commit is claimed for it. Guest-surface implementation `b5680a4c992f6f6f25e05e850eac97a0b473f0a4` is an ancestor of verified main `376969bbda6307b16caa464195996efa0dea4b4c` (CLB-126 preflight); its bounded implementation is present there. CLB-126 adds the separate local unpublished support transport refresh in §4.13. None of these refreshes is a whole-repository re-audit at its commit.

## 1. Repository inventory и метод

Проверены root `README*`, `AGENTS.md`, `docs/**`, `reports/**`, application entrypoint/wiring, Telegram webhook/router/handlers, Ktor routes, services/repositories/DTO, migrations PostgreSQL/H2, роли и security plugins, Mini App source/tracked dist/static assets, packaging/Docker path и relevant tests в:

- `app-bot/src/main/**`, `app-bot/src/test/**`;
- `core-domain/**`, `core-data/**`, `core-security/**`, `core-telemetry/**`, `core-testing/**`;
- `miniapp/**`;
- `Dockerfile`, `docker-compose*.yml`, Gradle resource packaging и operational docs только там, где они влияют на product availability.

Generated `build/**` не использовался как product evidence. Для важных утверждений проверялась цепочка `entrypoint → registered route/router → service/repository → persistence → response/UI`; наличие отдельного файла без вызова из `Application.module` отмечается как `PRESENT_UNWIRED`.

## 2. Production runtime spine

| Layer | Status | Evidence | Что доказано |
|---|---|---|---|
| Ktor entrypoint | `AS_BUILT` | `app-bot/src/main/resources/application.conf:6-14`, symbol `modules`; `app-bot/build.gradle.kts:160-171`, `ktorEngineMainClass`; `Dockerfile:40-59` | Packaged process запускает Netty `EngineMain`, который вызывает `ApplicationKt.module`; это не polling main. |
| Application bootstrap | `AS_BUILT` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:163-181`, `module`; `app-bot/src/main/kotlin/com/example/bot/Application.kt:513-562`, `bootstrap*` | Plugins, DB migrations, security, Koin, routes и seed-if-empty включены в основной module. |
| HTTP route registry | `AS_BUILT` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:334-503` | Здесь находится фактический перечень подключённых product routes; эта регистрация использована как граница wiring. |
| Telegram ingress | `AS_BUILT` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:275-320`; `app-bot/src/main/kotlin/com/example/bot/routes/TelegramWebhookRoutes.kt:26-98`; `app-bot/src/main/kotlin/com/example/bot/telegram/webhook/TelegramWebhookIngressWorker.kt:18-121` | Webhook кладёт update в DB ingress queue, worker передаёт его production router. |
| Telegram command router | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramCallbackRouter.kt:5-38`; `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:41-89` | Router обрабатывает payments, invitation/support callback и bounded private commands; iBota, Guest Mode и business updates не маршрутизируются. |
| Polling entry | `PRESENT_UNWIRED` | `app-bot/src/main/kotlin/com/example/bot/polling/PollingMain.kt:44-55`, `main`; `app-bot/build.gradle.kts:160-171`; `Dockerfile:58-59` | Отдельный polling entry существует, но packaged launcher — Ktor EngineMain; handler polling entry не выполняет product flow. |

## 3. Что реально открывается на `/app`

### 3.1. Canonical packaged surface

`/app` и `/app/` по умолчанию остаются `AS_BUILT` статической витриной «Куда пойдём?». Отдельно, `/app?mode=support` — `AS_BUILT` bounded React entry для staff list/detail/thread/take/reply/resolve/close, а `/app?mode=guest-support` — `AS_BUILT` bounded React entry для own-ticket guest list/detail/thread/continuation. Ни один mode не делает React role shell canonical surface:

- `app-bot/src/main/kotlin/com/example/bot/routes/WebAppRoutes.kt:16-49`, `webAppRoutes`, отвечает legacy `webapp/app/index.html` на `/app` и `/app/`, а вложенный compiled React index выбирает только для exact `mode=support` или `mode=guest-support`; `/app/react/index.html` не раздаётся, а публикуются только его assets;
- `app-bot/src/main/kotlin/com/example/bot/Application.kt:559-577` всегда вызывает этот route, а отдельный legacy booking WebApp включается только feature flag с default `false`;
- `app-bot/build.gradle.kts:137-158`, task `copyMiniAppDist`, сохраняет static source и `robots.txt` в legacy root, а tracked React dist пакует вложенно в `webapp/app/react`;
- `Dockerfile:21-25` не собирает React/Vite: tracked React dist входит в production Docker context, а fail-closed `scripts/validate-miniapp-dist.sh` проверяет его exact local flat JS/CSS references до `installDist`;
- `miniapp/src/main/resources/miniapp/index.html:1-95` задаёт `<title>Куда пойдём?</title>`, фильтры, список клубов и events;
- `app-bot/src/test/kotlin/com/example/bot/routes/WebAppRoutesTest.kt` проверяет legacy `/app`/`/app/`, bounded `/app?mode=support` и `/app?mode=guest-support` с `/app/react/assets`, и 404 для direct React index even when another mode is supplied.

Отдельный `app-bot/src/main/kotlin/com/example/bot/webapp/WebAppRoutes.kt:23-65`, symbol `com.example.bot.webapp.webAppRoutes`, также определяет `/app` и `/miniapp/me`, но не импортирован и не вызван production `Application.module`. `app-bot/src/main/kotlin/com/example/bot/Application.kt:559-562` вызывает только `com.example.bot.routes.webAppRoutes`; альтернативный symbol имеет статус `PRESENT_UNWIRED` и не создаёт второй доступный production entry.

Legacy runtime flow остаётся `/app` → static `index.html` → `miniapp/src/main/resources/miniapp/assets/js/browse.js:71-102,213-247` → authenticated `GET /api/clubs` и `GET /api/events` → `clubsRoutes` → DB repositories → cards/list. Эта legacy page не содержит role switch, бронирование, QR, вопросы, staff operations или iBota.

### 3.2. Bounded served React support modes and remaining React source

The bounded React modes are `AS_BUILT` only for their separately served support surfaces:

- `/app?mode=support` → nested tracked React index → `miniapp/src/app/App.tsx:15-53` → `SupportShell`; `/app?mode=guest-support` reaches the same nested index and then `GuestSupportShell`. Both wait until authenticated initData is installed before their first request. Query `mode` selects presentation only and never supplies identity, role, permission or club authority;
- `miniapp/src/modules/support/api/support.api.ts:1-230` has secured permitted-club/list/detail GETs plus `/assign`, `/reply`, `/resolve` and `/close`; `SupportShell.tsx:81-750` renders a permitted-club selector, optional status filter, list, minimal detail, complete thread, loading/empty/error/forbidden states, back navigation and server-capability-driven mutations;
- take appears only for a `NEW` ticket with `canTakeInWork`; reply appears only for `NEW`/`IN_PROGRESS` with `canReply` and trims non-blank text to 2,000 characters. Resolve appears only for `IN_PROGRESS` with the server-derived status-management capability and opens separate Confirm/Cancel state before sending `{"confirmed": true}`. Close appears only for `RESOLVED` with that capability and has no body. Mutations block duplicate submission; `403` clears pending/confirmation state and refreshes capabilities; `404` clears the selected thread. `RESOLVED` and `CLOSED` have no reply form; `CLOSED` has no mutation controls. Agent-thread messages render only the public delivery status: `Доставлено`, `Не доставлено`, `Результат доставки не подтверждён`, `Доставка выполняется`, or legacy `Статус доставки не зафиксирован`. Only confirmed `delivered` reply success says «Ответ доставлен»; failed, unconfirmed and generic delivery persistence errors refresh the thread/list and do not claim success. There is no reopen control, generic status selector, retry control or permission-management UI;
- `miniapp/src/modules/guest/pages/GuestSupportShell.tsx:1-465` presents only the authenticated guest's list, bounded load/empty/error/retry/refresh states, back/detail refresh, complete ordered thread and guest-facing sender labels. It permits a non-blank continuation of at most 2,000 characters only for `NEW`, `IN_PROGRESS` and `RESOLVED`, blocks duplicate submit, and authoritatively reloads both detail and list after success. `RESOLVED` reloads as `IN_PROGRESS`; `CLOSED`, legacy and unsupported states have no composer. `403` clears the guest surface, `404` clears the selected ticket, and request IDs isolate stale and cross-ticket responses;
- `miniapp/src/modules/guest/api/support.api.ts` uses validated initData with server-side identity and owner-scoped guest APIs; it exposes no application/Telegram/agent IDs, internal delivery ID, failure code, audit fingerprint, raw response, initData or token. The supplied backend preserves no-store headers, detail-free public errors and foreign/missing non-enumeration;
- `WebAppRoutes.kt:40-48` exposes React assets only beneath `/app/react/assets`; direct React index and `mode=admin`/other non-support attempts do not expose a new canonical role shell.

The remaining React role surfaces are `PRESENT_UNWIRED` relative to canonical `/app`:

- `miniapp/src/app/App.tsx:17-53`, `App`, still contains `admin`, `promoter`, `entry`, `my-nights` and `guest` source branches; only the bounded `support` and `guest-support` branches are served by `WebAppRoutes`;
- `miniapp/src/modules/guest/pages/GuestShell.tsx:9-128` имеет только «Забронировать», «Моя бронь», «Профиль клуба», «Мои ночи», «Музыка»; canonical source navigation из восьми guest sections и iBota отсутствует;
- `miniapp/src/modules/entry/pages/EntryConsole.tsx:9-73` содержит entry/scanner/waitlist/checklist, но требует ручного ввода club/event ID;
- `miniapp/src/modules/admin/pages/AdminShell.tsx:5-64` и `miniapp/src/modules/promoter/pages/PromoterShell.tsx:4-64` содержат role-like sections, но не являются served canonical entry;
- `miniapp/src/modules/common/components/ClubPicker.tsx:7-26` вызывает `/api/clubs` без filter, а `app-bot/src/main/kotlin/com/example/bot/routes/ClubsRoutes.kt:91-109` на такой запрос возвращает пустой list;
- `miniapp/src/modules/common/components/NightPicker.tsx:18-90` вызывает `/api/clubs/{clubId}/nights`, но defining route `app-bot/src/main/kotlin/com/example/bot/routes/AvailabilityApiRoutes.kt:39-75` не зарегистрирован в `app-bot/src/main/kotlin/com/example/bot/Application.kt:334-503`.

Следствие: only the explicitly packaged bounded staff lifecycle mode and bounded guest-support mode are UI evidence. Remaining React screens do not establish a canonical guest/admin role surface, and the guest/admin night-selection chain still reaches an unwired API.

## 4. Key flow audit

| Flow | Status | Production wiring | Persistence | Tests | UI/Telegram exposure и availability |
|---|---|---|---|---|---|
| Private bare `/start` / configured bot mention → minimal identity → welcome | `AS_BUILT` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:296-320` → `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramCallbackRouter.kt:5-38` → `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:47-128,350-359` | `ExposedUserRepository.ensureMinimalIdentity` ensures one existing-schema `users` row keyed by `message.from().id()` (`core-data/src/main/kotlin/com/example/bot/data/security/ExposedUserRepositories.kt:42-67`) | Telegram handler tests `app-bot/src/test/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandlerTest.kt:46-343`; H2 `core-data/src/test/kotlin/com/example/bot/data/security/ExposedUserIdentityProvisionerTest.kt:60-105`; PostgreSQL concurrency IT `core-data/src/test/kotlin/com/example/bot/data/security/ExposedUserIdentityProvisionerIT.kt:71-98` | Private bare `/start` and only the configured mention provision the minimal identity, then send the welcome. The Mini App button is optional (`TelegramGuestFallbackHandler.kt:116-126`; `TelegramGuestFallbackHandlerTest.kt:195-220`). Persistence failure returns a bounded response and `CancellationException` is rethrown (`96-114`). Provisioning creates no role, permission, booking, payment, membership or club scope. Text still calls the product Night Concierge; external deployed URL/config remains `UNKNOWN`. |
| `/app` → catalogue/events | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:559-562` → `app-bot/src/main/kotlin/com/example/bot/routes/WebAppRoutes.kt:15-29` → static browse JS → `app-bot/src/main/kotlin/com/example/bot/routes/ClubsRoutes.kt:81-249` | Clubs/events DB tables and repositories | `app-bot/src/test/kotlin/com/example/bot/routes/WebAppRoutesTest.kt:20-77`; `app-bot/src/test/kotlin/com/example/bot/routes/ClubsRoutesTest.kt:1-500` | Catalogue list/filter работает по source wiring; нет club detail/content/CTA и role surfaces. |
| Club → operational nights → free tables | `PRESENT_UNWIRED` | React calls are in `miniapp/src/modules/common/components/NightPicker.tsx:37-53` and `miniapp/src/modules/guest/pages/HallMap.tsx:7-42`; route definitions are `app-bot/src/main/kotlin/com/example/bot/routes/AvailabilityApiRoutes.kt:39-75`, but absent from `app-bot/src/main/kotlin/com/example/bot/Application.kt:334-503` | Events/tables persist; weekly/holiday/exception adapter returns empty lists | `core-domain/src/test/kotlin/com/example/bot/time/OperatingRulesResolverTest.kt:16` | Domain resolver tests не делают endpoint production-wired. Canonical static `/app` этот flow не использует. |
| Guest HOLD/confirm | `PARTIAL` | Both families are registered at `app-bot/src/main/kotlin/com/example/bot/Application.kt:339-349,499-503`. Secured branch adds `authorize` + `clubScoped` Constant selectors (`core-security/src/main/kotlin/com/example/bot/security/rbac/RbacPlugin.kt:228-260`) and is deterministically selected by pinned Ktor 3.3.1 (`gradle/libs.versions.toml:4`) | Actual selected path uses DB `BookingService`; A3 memory path is not selected for the conflicting methods | `app-bot/src/test/kotlin/com/example/bot/routes/BookingA3RoutesTest.kt:60`; `app-bot/src/test/kotlin/com/example/bot/routes/SecuredBookingRoutesTest.kt:224` test each family separately | A3/React sends `tableId,eventId,guestCount` and numeric `bookingId` (`app-bot/src/main/kotlin/com/example/bot/routes/BookingA3Routes.kt:60-68`; `miniapp/src/modules/guest/components/BookingFlow.tsx:240-306`), while selected DB handler expects slot/TTL and UUID `holdId` (`app-bot/src/main/kotlin/com/example/bot/booking/dto/Requests.kt:9-38`), so current client gets `invalid_payload`. A3 handlers are registered but shadowed/unreachable; the secured handler is selected deterministically. |
| Guest booking cancellation/payment | `PRESENT_UNWIRED` | Definitions: `app-bot/src/main/kotlin/com/example/bot/routes/PaymentsCancelRefundRoutes.kt:70-300`, `app-bot/src/main/kotlin/com/example/bot/routes/PaymentsFinalizeRoutes.kt:50-281`, `app-bot/src/main/kotlin/com/example/bot/routes/BookingFinalizeRoutes.kt:23-68`, `app-bot/src/main/kotlin/com/example/bot/routes/ConfirmRoutes.kt:19-29`; none called by `app-bot/src/main/kotlin/com/example/bot/Application.kt:334-503` | Payment/refund tables/repositories exist | Route/repository tests exist | Telegram router handles pre-checkout/success messages, but no production caller sends invoice/finalizes this guest flow. |
| GuestList name/bulk/invitation | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:337,359-374,447-448` → promoter/list/invitation routes | DB-backed guest lists, entries, invitations | `app-bot/src/test/kotlin/com/example/bot/routes/PromoterGuestListRoutesTest.kt:80-900`; `app-bot/src/test/kotlin/com/example/bot/routes/GuestListInvitationCheckinE2ETest.kt:67`; Postgres ITs | API supports single/bulk names and invitation links/QR; canonical `/app` has no promoter UI and AI import is absent. |
| QR/check-in | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:354-358,496` → two check-in route families → `CheckinServiceImpl`/repositories | `checkin_records` unique per subject; `club_visits` unique per club/night/user | `app-bot/src/test/kotlin/com/example/bot/routes/HostCheckinRoutesTest.kt:58`; `app-bot/src/test/kotlin/com/example/bot/routes/PromoterInviteCheckinIntegrationTest.kt:65`; `core-data/src/test/kotlin/com/example/bot/data/club/CheckinDbRepositoryTest.kt:24` | Scanner/search React is unwired; Telegram `/qr` emits booking QR only. Multiple QR codecs prevent one proven Night Pass contract. Separately, table seating can create the same user/night visit before entrance (`app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829`), so visit ordering is not entrance-only. |
| Table seat/deposit/free | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:383-400` → `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:122-618` → table session/deposit repositories; seating calls `markHasTableIfPossible` at `301-314,442-455,792-829` | DB session + append-only operations ledger; helper also persists a `TABLE_DEPOSIT` visit through `VisitRepository.tryCheckIn` | `app-bot/src/test/kotlin/com/example/bot/routes/AdminTableOpsRoutesTest.kt:69` | API supports seat/free/deposit adjustment, but canonical UI absent; modes/top-up/security/stop-sales are incomplete. The visit side effect bypasses the source entrance-before-stamp boundary. |
| Financial shift | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:395-401` → `app-bot/src/main/kotlin/com/example/bot/routes/AdminFinanceShiftRoutes.kt:190-316` → shift repositories | DB reports/templates; closed update rejected | `app-bot/src/test/kotlin/com/example/bot/routes/AdminFinanceShiftRoutesTest.kt:51` | Draft is lazily created by GET, not auto-opened; close role set differs; no super-role correction path. React screen is unwired. |
| Gamification | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:350-353,407-413` → guest/admin routes → `GamificationEngine`; table seating independently calls `VisitRepository.tryCheckIn` with `TABLE_DEPOSIT` (`app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829`) | Visits/badges/coupons/fingerprints persisted; visit counts feed progress at `core-data/src/main/kotlin/com/example/bot/data/visits/VisitRepositories.kt:139-209` | `app-bot/src/test/kotlin/com/example/bot/routes/GuestGamificationRoutesTest.kt:51`; `app-bot/src/test/kotlin/com/example/bot/routes/AdminGamificationRoutesTest.kt:58` | Visits/early/badges/reward ladder exist, but visit/stamp progress may appear before accepted entrance check-in. Source raffles and complete table-loyalty journeys do not; `mysteryEligible` has no end-to-end journey. React exposure unwired. |
| Support | `PARTIAL` | Private `/ask`, guest-owned reads, the bounded staff list/filter/detail/thread/take/reply/resolve/close surface and the separately served `/app?mode=guest-support` own-ticket list/detail/thread/continuation surface are production-wired. Merged PR #487 supplies the accepted lifecycle; merged PR #488 supplies truthful reply delivery. | V058 PostgreSQL/H2 grants attach to one `user_roles.id`; V059 preserves legacy lifecycle rows; paired V060 creates one delivery row per persisted `AGENT` reply with `pending`, `sending`, `delivered`, `failed` or `unconfirmed`. The exact `MANAGER` or `CLUB_ADMIN` + CLUB scope + matching ticket club + attached permission is rechecked inside each staff mutation transaction. Ticket/message/reply-status audits and delivery intent commit atomically; one post-commit claim permits one synchronous Telegram attempt, and terminal result/audit commit atomically. Guest continuation is owner-scoped, visibly resumes `RESOLVED → IN_PROGRESS` after authoritative reload and leaves `CLOSED` read-only. | H2/PostgreSQL migration, rollback, ownership, result-audit and concurrency evidence; Ktor delivery-route tests; and Mini App component/browser tests cover truthful staff delivery and bounded guest-surface states. Test-only commit `e331c9991660f5d359aa22c9f73a9a4bcb7bd9af` proves the same retained database across two production JVMs and no reply replay. Bounded functional behavior is complete in repository evidence; §4.13 separately closes support query transport locally. Accepted staging smoke remains unperformed and operational release gates remain separate; the complete Private Support Loop remains `ACCEPTED_NOT_IMPLEMENTED`. |
| Music | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:414,423-446` → admin/public/likes/battles/track routes | DB items/assets/playlists/likes/votes/stems | `app-bot/src/test/kotlin/com/example/bot/routes/AdminMusicRoutesTest.kt:65`; `app-bot/src/test/kotlin/com/example/bot/routes/MusicRoutesTest.kt:48-700` | Backend exposes substantial music functions; no DJ role, donations or canonical served React UI. |
| Campaign communications | `PRESENT_UNWIRED` | `app-bot/src/main/kotlin/com/example/bot/routes/NotifyRoutes.kt:314-345`, `app-bot/src/main/kotlin/com/example/bot/routes/OutboxAdminRoutes.kt:103-300`, `app-bot/src/main/kotlin/com/example/bot/workers/SchedulerModule.kt:87-135` exist but are not called from `app-bot/src/main/kotlin/com/example/bot/Application.kt:334-503` | Campaign/outbox repositories exist | Unit/route tests exist | Operational Telegram notifications are separately wired (`app-bot/src/main/kotlin/com/example/bot/Application.kt:316-320`); source guest campaigns/subscriptions/quiet hours are not production-wired. |
| Analytics | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:402-406` → `app-bot/src/main/kotlin/com/example/bot/routes/AdminAnalyticsRoutes.kt:111-209` → `app-bot/src/main/kotlin/com/example/bot/analytics/AdminAnalyticsSnapshotService.kt:99-214` | Cached snapshots + source repositories | `app-bot/src/test/kotlin/com/example/bot/routes/AdminAnalyticsRoutesTest.kt:45` | Owner/global/head-manager club/night snapshot exists; role-specific promoter/finance/network comparisons, export and AI queries do not. |

### 4.1. Identity boundary for the first support slice

Bounded refresh at `20aced05258ab8972b455c59b8038e9a4361f34e` after merged PR #479:

- Private bare `/start` and the configured `/start@botUsername` invoke `UserIdentityProvisioner.ensureMinimalIdentity`; other payloads/mentions and non-private chats do not (`app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:55-58,350-359`; `app-bot/src/test/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandlerTest.kt:223-276`).
- The authoritative persisted Telegram identity is `message.from().id()`, not the chat ID (`TelegramGuestFallbackHandler.kt:96-103`; regression test `TelegramGuestFallbackHandlerTest.kt:279-297`). `ExposedUserRepository` uses database-enforced `telegram_user_id` uniqueness, `insertIgnore`, then read-back to ensure one existing-schema `users` row (`core-data/src/main/kotlin/com/example/bot/data/security/ExposedUserRepositories.kt:42-67`).
- The production path owns its writer: the same DI singleton is exposed as both `UserRepository` and `UserIdentityProvisioner` (`app-bot/src/main/kotlin/com/example/bot/di/BookingModules.kt:240-243`), and is injected into the production fallback handler (`app-bot/src/main/kotlin/com/example/bot/Application.kt:296-320`). The disabled legacy booking-WebApp writer is not relied on.
- The provisioner stores no role, permission, booking, payment, membership or club scope. H2 tests show one minimal row across sequential calls, null optional profile fields and preservation of existing fields (`core-data/src/test/kotlin/com/example/bot/data/security/ExposedUserIdentityProvisionerTest.kt:60-105`); PostgreSQL integration tests show controlled concurrent calls converge to one row/identity (`ExposedUserIdentityProvisionerIT.kt:71-98`).
- On persistence failure the handler sends a bounded non-success response without raw SQL/constraint detail, and explicitly rethrows `CancellationException` (`TelegramGuestFallbackHandler.kt:96-114`; `TelegramGuestFallbackHandlerTest.kt:124-148,322-343`). The Mini App button remains optional (`TelegramGuestFallbackHandler.kt:116-126`; `TelegramGuestFallbackHandlerTest.kt:195-220`).
- A never-seen user can now `/start → /ask` (`TelegramGuestFallbackHandlerTest.kt:151-169`), while `/ask` continues to defensively read `UserRepository` and asks an unknown identity to start (`TelegramGuestFallbackHandler.kt:185-206,354-370`). `PSL-AC-01`–`PSL-AC-08` are `AS_BUILT` with bounded production/test evidence. At that PR #479 boundary, accepted lifecycle/status migration, a served staff inbox/detail/thread/actions, audit/truthful delivery, restart proof, staging smoke and the complete Private Support Loop were incomplete; later bounded refreshes record their subsequent evidence separately.

### 4.2. Private `/ask` club/category and prompt-trust boundary

Bounded refresh after merged PR #481 (feature commit `f625a1a1645edda5d7b6b7ab31972b9fea7af6ba`, merge commit `249dedc0c511ea27308bbe57ebf4612c0a68ed09`). This selectively verifies the directly affected private Telegram flow; it is not a full repository re-audit.

- `/ask` defensively resolves the existing application user and always lists positive-ID clubs from production-backed `ClubsRepository`; the active booking is no longer a selection shortcut (`TelegramGuestFallbackHandler.kt:185-205`). Empty, stale, malformed, non-positive and overflowed choices fail safely (`208-274,409-458,529-533`). No pilot club is hardcoded.
- A selected club leads to exactly seven visible accepted categories: `Адрес / как добраться`/`address`/`ADDRESS`, `Правила / дресс-код`/`dresscode`/`DRESSCODE`, `Списки / вход`/`invite`/`INVITE`, `Брони / депозит`/`booking`/`BOOKING`, `Потерял вещь`/`lost_found`/`LOST_FOUND`, `Жалоба / сервис`/`complaint`/`COMPLAINT`, and `Другое`/`other`/`OTHER` (`TelegramGuestFallbackHandler.kt:239-271,493-510`; `core-domain/src/main/kotlin/com/example/bot/support/SupportModels.kt:6-17`). The established enum and PostgreSQL/H2 DB wire checks already cover these values, so no category migration was added (`core-data/src/main/resources/db/migration/postgresql/V022__support_tickets.sql:1-26`; `core-data/src/main/resources/db/migration/h2/V022__support_tickets.sql:1-26`). `OTHER` is now only the legitimate «Другое» selection, not a universal default.
- Ticket creation occurs only after the guest sends a non-blank question; it receives the explicitly selected `clubId` and `TicketTopic`, application `userId`, trimmed text, and null booking/list-entry/attachments (`TelegramGuestFallbackHandler.kt:303-337`). `PSL-AC-09` and `PSL-AC-10` are `AS_BUILT`; the directly following bounded persistence evidence is recorded separately below.
- The reply target must be authored by the exact numeric current bot ID, obtained lazily through Bot API `getMe`; only a successful positive ID is safely cached (`Application.kt:297-305`; `TelegramClient.kt:26-70`). Another bot, forwarded message, business/inline and other unsupported-origin reply targets are rejected (`TelegramGuestFallbackHandler.kt:277-296,539-548`). The handler parses only the final versioned context line, reconstructs the canonical prompt from current club/category data, and compares the complete text before ticket creation (`298-326,442-458,517-537`).
- Regression tests prove explicit club selection with and without an active booking; the seven literal label/wire/topic mappings and all seven resulting ticket topics; all `Long.MAX_VALUE` callback payloads within Telegram's 64-byte bound; unrelated-bot and forwarded-message rejection; marker-like/newline club names; strict callback/context parsing; and exact ticket arguments (`TelegramGuestFallbackHandlerTest.kt:539-589,946-1510`). `TelegramClientTest.kt:22-114` proves successful `getMe`, safe sequential and controlled-concurrent caching, failed lookup retry, invalid-ID failure, and cancellation propagation.
- At the PR #481 refresh, `TicketStatus.NEW` and its PostgreSQL/H2 migration existed but did not yet prove the accepted lifecycle, staff actions, RBAC, audit or delivery. The later staff read and take/reply evidence is recorded in §§4.5–4.6; resolve, close, `RESOLVED`, terminal enforcement, truthful delivery, broader restart proof and staging remain incomplete. The complete Private Support Loop remains `ACCEPTED_NOT_IMPLEMENTED`.
- This bounded refresh adds no payment, ledger, financial-identity or Mini App purchase architecture.

### 4.3. Bounded durable ticket creation

Bounded refresh after merged PR #483 (production commit `f54426090b88f34963106533349cf6b81ad9bf32`, documentation commit `8d6578046e6c0923ca7f65fba15b1ea9c9658afe`, merge commit `09dfb37b9714dc3e4094278744e0b76baa8942d6`). This selectively verifies directly affected support evidence; it is not a whole-repository re-audit.

- The selected club, selected category and normalized non-blank question reach `SupportService.createTicket`; `SupportRepository` inserts one `TicketStatus.NEW` ticket and its initial `GUEST` message in one transaction (`TelegramGuestFallbackHandler.kt:303-337`; `core-data/src/main/kotlin/com/example/bot/data/support/SupportRepository.kt:34-89`). The Mini App status vocabulary contains `new` / `Новое` (`miniapp/src/modules/guest/api/support.api.ts:16-22`).
- H2 and PostgreSQL tests prove that ticket-insert and initial-message-insert failures leave no partial ticket/message state. `SupportServiceImpl` converts ordinary persistence failures to detail-free `PersistenceFailure`, rethrows `CancellationException`, and the HTTP route returns the shared bounded 500 envelope; the Telegram guest flow returns its bounded failure message without success/raw database detail (`SupportServiceImpl.kt:24-44`; `SupportRoutes.kt:131-159,518-527`; `TelegramGuestFallbackHandler.kt:328-379`; `SupportServiceH2Test.kt:256-331`; `SupportTicketCreationIT.kt:342-445`; `SupportGuestTicketCreationRoutesTest.kt:50-164`).
- PostgreSQL and H2 V057 accept `new` while preserving legacy statuses and ticket/message relationships. PostgreSQL V057 deliberately fails closed if the expected legacy status constraint was renamed; the H2 proof retains the status check, NOT NULL, index, topic constraint and ticket-message foreign key (`core-data/src/main/resources/db/migration/postgresql/V057__support_ticket_new_status.sql:1-6`; `core-data/src/main/resources/db/migration/h2/V057__support_ticket_new_status.sql:1-17`; `SupportTicketCreationIT.kt:135-338`; `SupportTicketStatusMigrationH2Test.kt:23-375`).
- At the PR #483 refresh, legacy status values remained readable and legacy assign/reply/status mutations rejected `NEW`. Commit `6de082b93d6e9ada9a857b3e5d953f8d56581693` supersedes those mutation conclusions with the bounded take/reply behavior in §4.6; legacy status readability remains preserved.
- `PSL-AC-01`–`PSL-AC-10` remain `AS_BUILT`; `PSL-AC-11` is `AS_BUILT`; and the ticket-creation/initial-message portion of `PSL-AC-36` has `AS_BUILT` evidence. The separate ownership refresh below records `PSL-AC-12`; this bounded creation evidence does not claim later support writes, staff surface/permissions, accepted lifecycle and `RESOLVED`, audit, truthful delivery, broader restart or staging validation. The complete Private Support Loop remains `ACCEPTED_NOT_IMPLEMENTED`.

### 4.4. Bounded guest-owned ticket read boundary

Bounded refresh after merged PR #484 (production commit `6c18a4041ee431f0fa5a86db3d516d6b4034a867`, documentation commit `20a3a6f99f67ceb45fb875b7933bdd709af376ce`, merge commit `f96b32de6a5e8d7e371bf0d7d5dde3e176a345f8`). This selectively verifies directly affected guest ownership evidence; it is not a full repository re-audit.

- `GET /api/support/tickets/my` and `GET /api/support/tickets/my/{ticketId}` run under validated Mini App initData (`SupportRoutes.kt:153-156`). Their only owner source is `MiniAppUserKey`, resolved server-side through `UserRepository.getByTelegramId` (`455-461`); neither guest endpoint accepts a client-provided user ID, role, club scope or client mode. Unknown application identity remains `403 / forbidden` (`220-231`).
- The list repository query filters by authenticated `TicketsTable.userId`, orders `updatedAt DESC, ticket ID DESC`, and builds previews only from that already owner-scoped ticket set (`SupportRepository.kt:104-113,394-424`). Detail executes one transaction whose ticket predicate contains both `ticket.id` and authenticated `ticket.user_id`; only after that owned row is found does it read messages for that ticket, ordered `createdAt ASC, message ID ASC` (`115-151`). An owned ticket without a persisted thread returns no misleading partial success.
- Guest detail returns only ticket `id`, `clubId`, `topic`, `status`, `createdAt`, `updatedAt` and message `id`, `senderType`, `text`, `attachments`, `createdAt` (`SupportRoutes.kt:82-105,508-529`). Foreign and missing reads share `404 / support_ticket_not_found`; malformed/non-canonical IDs fail before repository access with `400 / validation_error`; ordinary read failures return generic `500 / internal_error`; `CancellationException` is rethrown (`227-245,475-487`; `SupportServiceImpl.kt:50-62`). No message body or database detail is logged or returned, and existing no-store headers remain in force.
- H2, PostgreSQL Testcontainers and Ktor tests prove distinct owner/foreign tickets, preview and complete-thread isolation, sender/text/attachments correctness, deterministic tie-breaking, fresh-repository readback, foreign/missing equivalence, canonical-ID rejection, unknown-identity `403`, generic read failure and cancellation propagation (`SupportGuestOwnershipH2Test.kt:87-265`; `SupportGuestOwnershipIT.kt:480-600`; `SupportGuestOwnershipRoutesTest.kt:81-380`). `miniapp/src/modules/guest/api/support.api.ts:45-85` adds only owner-safe detail/thread types and `getMySupportTicket(ticketId)`; no served UI, navigation, staff surface, lifecycle, audit or delivery work is added.
- `PSL-AC-12` is `AS_BUILT`. The following bounded refresh records `PSL-AC-13` and only the read/authorization/denial portions of later staff acceptance; it does not claim staff mutations, lifecycle/`RESOLVED`, audit, truthful delivery, broader restart proof or staging smoke.

### 4.5. Explicit staff permission and read-only support boundary (merged PR #485)

Bounded refresh after merged PR #485 (production commit `cfb77b3a9df3291038f0b2792d2185af12bf2aa3`, documentation commit `6b06cdea52a7ced43ddef5fd2cab177ff0e1190a`, merge commit `4146af8817a31d841df4ff51a4d2a4cb0929414c`). This selectively verifies the explicit permission foundation and served staff read surface; it is not a full repository re-audit.

- PostgreSQL/H2 V058 create `permissions` and `user_role_permissions` (`core-data/src/main/resources/db/migration/{postgresql,h2}/V058__user_role_permissions.sql`). Each grant references one concrete `user_roles.id`, cascades when that assignment is deleted and is unique by `(user_role_id, permission_code)`; existing roles/assignments survive and the seeded catalog (`support.view`, `support.reply`, `support.status.manage`) contains no default grants. `ExposedUserRolePermissionRepository` joins that same assignment to its user, accepted role, `CLUB` scope, requested club and exact permission (`core-data/src/main/kotlin/com/example/bot/data/security/ExposedUserRolePermissionRepository.kt:16-83`).
- Operational support authority is fail-closed: the application user must have one `MANAGER` or `CLUB_ADMIN` assignment scoped to the requested club and carrying the exact permission. Role, scope or permission alone grants nothing. The accepted role without grant, permission on another assignment/user, wrong club/GLOBAL scope, `ENTRY_MANAGER`, role-only `OWNER`, `GLOBAL_ADMIN`, `HEAD_MANAGER`, `PROMOTER` and `GUEST` are denied. `support.view` cannot mutate; `support.reply` implies neither view nor status; `support.status.manage` implies neither view nor reply. Legacy reply requires `support.reply`; assign/status require `support.status.manage`, preserving their legacy result only when that exact permission is present.
- Authenticated Mini App staff routes expose only `GET /api/support/staff/clubs`, `GET /api/support/tickets?clubId=...&status=...`, and `GET /api/support/tickets/{ticketId}` (`SupportRoutes.kt:337-412`). Permitted clubs contain only `id`/`name`; list/filter reads only the authorized selected club; detail predicates ticket ID and permitted club set before reading its complete ordered thread (`SupportRepository.kt:154-212`). Responses expose only the bounded ticket/message fields, not owner/Telegram/booking/list-entry/agent/rating data. Lists order `updatedAt DESC, id DESC`; previews choose `createdAt DESC, id DESC`; thread messages order `createdAt ASC, id ASC`.
- A selected-list club without `support.view` receives `403 / support_ticket_forbidden`. Missing and foreign staff detail are externally identical `404 / support_ticket_not_found`; strict positive canonical IDs yield `400 / validation_error`; ordinary persistence failures yield `500 / internal_error`; `CancellationException` rethrows. Denial responses/logs contain neither ticket/message bodies nor raw database detail.
- At the PR #485 refresh, `/app?mode=support` served the bounded React list/filter/detail/thread shell with only server-returned permitted clubs, loading/empty/error/forbidden states and back navigation. The later take/reply controls are recorded separately in §4.6; no permission management or canonical AdminShell/global-navigation redesign was added.
- H2 permission migration/repository tests, PostgreSQL permission/access IT, H2 scoped read tests, Ktor role/scope/permission/privacy/error matrix, WebApp route tests and Mini App component tests cover the boundary. The implementation also passed Mini App typecheck/lint/production build, full tests and quality gates.
- `PSL-AC-13` is `AS_BUILT`.
- At this PR #485 boundary, `PSL-AC-16`–`PSL-AC-19` and `PSL-AC-32` had only bounded read/denial evidence; the later mutation evidence is recorded separately in §4.6.

### 4.6. Bounded staff take-and-reply lifecycle refresh

Bounded refresh after merged PR #486 (production commit `6de082b93d6e9ada9a857b3e5d953f8d56581693`, documentation commit `45b435b3d2bf65128a64632c7c5fdb48c2edb11f`, merge commit `4a1bc5aac2f5b491ddc608f3fa02d375f8633eae`). It selectively verifies the reviewed take/reply lifecycle, mutation authorization, audit and served-surface evidence; it is not a full repository re-audit.

- `POST /api/support/tickets/{ticketId}/assign` requires `support.status.manage`. Only a current `NEW` ticket changes to `IN_PROGRESS`; the acting application user becomes `lastAgentId`, `updatedAt` advances, and exactly one `SUPPORT_STATUS_CHANGE` audit is inserted. `IN_PROGRESS`, `OPENED`, `ANSWERED`, `CLOSED` and unsupported stored statuses return `InvalidState` without ticket or audit writes.
- `POST /api/support/tickets/{ticketId}/reply` requires `support.reply`. On `NEW`, exactly one `AGENT` message persists, the ticket becomes `IN_PROGRESS`, and one `SUPPORT_REPLY` plus one `SUPPORT_STATUS_CHANGE` audit is inserted. On `IN_PROGRESS`, exactly one `AGENT` message and one `SUPPORT_REPLY` audit persist while status stays `IN_PROGRESS`; no status-change audit is added.
- For current `OPENED`, `ANSWERED`, `CLOSED` or unsupported statuses, both take and staff reply reject without message, ticket or audit writes.
- The authoritative mutation transaction locks the ticket and verifies one exact role assignment: acting application user, `MANAGER` or `CLUB_ADMIN`, `CLUB` scope, ticket club and the requested permission attached to that same `user_roles.id`. Role, scope, permission, another assignment, another user, another club, `GLOBAL` scope or route precheck alone cannot grant authority. `ENTRY_MANAGER`, `OWNER`, `GLOBAL_ADMIN`, `HEAD_MANAGER`, `PROMOTER`, `GUEST`, wrong-club, split-assignment and revoked-permission attempts remain denied.
- No accepted assignment with the required permission anywhere returns `403 / support_ticket_forbidden`; a permission elsewhere with a foreign or missing ticket is the identical `404 / support_ticket_not_found`; an authorized rejected state is `409 / invalid_state`; persistence or audit failure is generic `500 / internal_error`. Cancellation rethrows.
- Ticket mutation, reply message and required audit inserts share one Exposed transaction. Audits use entity `SUPPORT_TICKET` and actions `SUPPORT_REPLY` and `SUPPORT_STATUS_CHANGE`; status metadata is only `old_status`/`new_status`, reply metadata only `message_id`. Reply text, attachments, previews, Telegram data, initData, tokens, SQL and exception detail are excluded. Forced audit failure rolls back status, `lastAgentId`, `updatedAt`, message and earlier audit inserts.
- PostgreSQL evidence covers two concurrent first replies (two messages, two reply audits and exactly one `NEW → IN_PROGRESS` audit) and concurrent take with first reply (safe serialization, final `IN_PROGRESS`, exactly one transition audit and no partial writes).
- `POST /api/support/tickets/{ticketId}/status` is deliberately unavailable for lifecycle mutation. After authentication, strict ID parsing, exact `support.status.manage` authorization and scoped-ticket verification, every body returns `409 / invalid_state`; it is not parsed, `setStatus` is not called, and no ticket or audit write occurs.
- At the historical PR #486 boundary the public reply response exposed only `ticketId`, `clubId`, `replyMessageId`, `replyCreatedAt` and `ticketStatus`, so success meant persisted rather than Telegram delivered. That earlier response contract is superseded by the delivery result recorded in §4.8. The PR #486 served shell used server capabilities for take only on `NEW` plus `canTakeInWork`, and reply only on `NEW`/`IN_PROGRESS` plus `canReply`, with bounded input, duplicate-submit protection and reload/denial handling. The later resolve/close controls are recorded in §4.7; no reopen, generic status selector or permission-management UI was added at that boundary.
- At the historical PR #486 boundary, `PSL-AC-01`–`PSL-AC-14`, `PSL-AC-17`–`PSL-AC-22` had `AS_BUILT` evidence; `PSL-AC-15`, `PSL-AC-16` and `PSL-AC-32` had remaining lifecycle portions. The bounded mutation/audit rollback portion of `PSL-AC-36` was already evidenced. The later PR #487, §4.8 and §4.9 refreshes cover lifecycle, delivery and process-restart evidence; accepted staging smoke remains the first-slice completion boundary.

### 4.7. Bounded resolve, guest-resume and close lifecycle refresh

Bounded refresh after merged PR #487 (production commit `63084ac39224359601f978f7a9bebf4d22f5fc3d`, documentation commit `bde4318b8f5896acd2e61642309dc107e8fd65d7`, merge commit `ce87a5a34fa7a077bcd9fa945901e72c13445822`). It selectively verifies the accepted resolve/guest-resume/close lifecycle, status migration, transactional authority, audit, concurrency and served controls; it is not a full repository re-audit.

- `TicketStatus.RESOLVED("resolved")` and paired PostgreSQL/H2 `V059__support_ticket_resolved_status.sql` preserve readable legacy rows and constrain stored values to exactly `new`, `opened`, `in_progress`, `answered`, `resolved`, `closed`. `waiting` and every other value fail the CHECK. PostgreSQL drops the expected `tickets_status_check` without `IF EXISTS` before adding it deterministically, so the renamed-constraint drift fixture fails closed; H2 and PostgreSQL migration tests preserve rows, relationships and fresh repository readback (`SupportModels.kt:19-27`; `core-data/src/main/resources/db/migration/{postgresql,h2}/V059__support_ticket_resolved_status.sql`; `SupportTicketStatusMigrationH2Test.kt`; `SupportTicketResolvedStatusMigrationIT.kt:48-341`).
- `POST /api/support/tickets/{ticketId}/resolve` requires an explicit JSON `{"confirmed": true}` and exact `support.status.manage`. Only `IN_PROGRESS → RESOLVED` succeeds: it stores the acting application user as `lastAgentId`, advances `updatedAt`, and inserts exactly one `SUPPORT_STATUS_CHANGE` whose only metadata is `old_status=in_progress` and `new_status=resolved`. Missing/false confirmation is bounded validation failure, malformed JSON is bounded invalid JSON, and every other current or legacy/unsupported state returns `409 / invalid_state` without writes or audit (`SupportRoutes.kt:468-504`; `SupportMutationPersistence.kt:70-90,249-259,609-635`).
- A guest owner message remains `NEW` on `NEW` and `IN_PROGRESS` on `IN_PROGRESS`; from `RESOLVED` it persists the message and atomically resumes `RESOLVED → IN_PROGRESS`, advances `updatedAt`, and inserts one status audit with the owner application user and server-derived `GUEST` role. `CLOSED` returns `409 / support_ticket_closed` with no write; `OPENED`, `ANSWERED` and unsupported values return `409 / invalid_state` with no write. Ownership, row lock, message and audit share the transaction (`SupportRoutes.kt:293-337`; `SupportMutationPersistence.kt:121-168,398-442`).
- `POST /api/support/tickets/{ticketId}/close` is body-independent and permits only `RESOLVED → CLOSED` with exact `support.status.manage`; it advances `updatedAt`, records the acting application user as `lastAgentId`, and inserts exactly one `SUPPORT_CLOSE` plus exactly one `SUPPORT_STATUS_CHANGE` with only `old_status=resolved` and `new_status=closed`. All other states, including repeat close, reject `409 / invalid_state` with no write or audit (`SupportRoutes.kt:506-528`; `AuditLogRepository.kt:96-101`; `SupportMutationPersistence.kt:93-113,261-271,628-655`).
- Resolve and close recheck inside the locked mutation transaction the acting application user, one exact `user_roles.id`, `MANAGER` or `CLUB_ADMIN`, `CLUB` scope, matching ticket club and the attached requested permission. Authority cannot be composed from a different assignment/user/club, `GLOBAL` scope or route precheck. No valid status permission anywhere returns `403 / support_ticket_forbidden`; permission elsewhere with a foreign/missing ticket is identical `404 / support_ticket_not_found`; persistence/audit failure is generic `500 / internal_error`; cancellation rethrows. The disabled generic `/status` route still performs its prechecks then always returns `409 / invalid_state` without reading its body, calling `setStatus` or writing (`SupportMutationPersistence.kt:463-531`; `SupportRoutes.kt:455-533`).
- Ticket/message/audit writes commit in one transaction. Status metadata contains only old/new status; close metadata is empty; audit rows contain no message text, attachments, preview, Telegram data, initData, token, SQL or exception detail. Forced audit failures roll back status, `lastAgentId`, `updatedAt`, guest message and all earlier audit rows (`SupportMutationPersistence.kt:398-442,609-655`; `SupportLifecycleFailureH2Test.kt`; `SupportResolvedLifecycleIT.kt:238-296`).
- PostgreSQL evidence proves two concurrent resolves yield one success, one `InvalidState`, final `RESOLVED` and one status audit; reply versus resolve serializes without a partial state; two concurrent closes yield one success, one `InvalidState`, final `CLOSED`, one close audit and one status audit; guest message versus close serializes without lost writes or duplicate audits (`SupportResolvedLifecycleIT.kt:31-234`). H2 lifecycle tests, Ktor `SupportLifecycleRoutesTest`/`SupportResolveCloseRoutesTest`, and Mini App `supportShell.test.tsx` cover accepted/rejected states, confirmation, permission/non-enumeration errors, cancellation, privacy, fresh readback and controls.
- `/app?mode=support` exposes Resolve only for `IN_PROGRESS` plus server-derived status capability, with separate Confirm/Cancel and a confirmed API call. Close appears only for `RESOLVED` plus that capability. Success reloads detail/list and says «Обращение решено» or «Обращение закрыто»; `403` clears pending state and refreshes capabilities, `404` clears selection. `RESOLVED` and `CLOSED` have no reply form, take is only `NEW`, there is no generic status selector, and `CLOSED` has no mutation controls (`miniapp/src/modules/support/api/support.api.ts:200-230`; `SupportShell.tsx:349-467,668-750`; `supportShell.test.tsx:216-547`).
- At this PR #487 boundary, `PSL-AC-01`–`PSL-AC-22`, `PSL-AC-25`–`PSL-AC-28`, `PSL-AC-31` and `PSL-AC-32` are `AS_BUILT`. The next bounded refresh records delivery evidence separately.

### 4.8. Bounded truthful Telegram reply-delivery refresh

Bounded refresh after merged PR #488 (implementation commit `fa62ef835348768c05b7ddf8ba224a6a8edfa805`, documentation commit `a44d5de9d0c5f86af5e2813245637ed1b0d4e308`, merge commit `9cffa3e8361f42b9a3c469ceebbff4fb0d0f3fe7`). It selectively verifies persisted support-reply delivery, result audit and truthful staff presentation; it is not a full repository re-audit.

- Paired PostgreSQL/H2 `V060__support_reply_delivery.sql` migrations add `support_reply_deliveries`: one row per persisted `AGENT` reply, with foreign keys to the reply message and ticket; deterministic status/failure checks; and no reply body, attachments, Telegram response, token or initData. The statuses are `pending`, `sending`, `delivered`, `failed` and `unconfirmed`. Existing messages remain unchanged: a legacy `AGENT` message without a row means its delivery result was not recorded, not that it was delivered.
- The authoritative staff reply transaction writes the lifecycle mutation, `AGENT` message, `SUPPORT_REPLY` audit, required first-reply `SUPPORT_STATUS_CHANGE` audit and `PENDING` delivery intent atomically. Intent insertion failure returns detail-free `PersistenceFailure`, rolls back every preceding mutation/audit/message and prevents any Telegram attempt. The row is server-derived from the persisted reply, ticket owner, exact acting assignment and club; no client reply text, recipient, club, actor or outcome selects delivery.
- After commit a conditional claim changes only `PENDING → SENDING`; only the successful claimer loads the persisted reply, server-owned recipient/ticket/actor data and rating keyboard, then makes one synchronous Telegram request. There is no delivery worker, queue/outbox processor, polling, automatic/manual retry, retry endpoint or idempotency policy for a repeat send.
- Only Telegram `isOk == true` finalizes `delivered`, writes one `SUPPORT_DELIVERY_RESULT` audit and permits HTTP `200` with `deliveryStatus=delivered`. Missing/invalid recipient, unavailable client and Telegram rejection finalize `failed` with a bounded failure code and return `502 / support_delivery_failed`; timeout, transport exception, cancellation after claim and other ambiguous post-attempt results finalize `unconfirmed` when possible and return `502 / support_delivery_unconfirmed`. A finalization/result-audit persistence error returns `500 / internal_error`, never success, while the persisted reply remains and the delivery row stays observably non-terminal (normally `SENDING`). Cancellation performs bounded best-effort `UNCONFIRMED` cleanup, then rethrows the same `CancellationException`; failed cleanup leaves observable `SENDING` and no HTTP success.
- Finalization locks a `SENDING` row, changes it once to the terminal result and inserts one `SUPPORT_DELIVERY_RESULT` audit in the same transaction. The audit entity is `SUPPORT_TICKET`; top-level fields are club, acting user, exact acting role, ticket entity and server fingerprint. Metadata is allowlisted to `result`, `reply_message_id`, and non-success `failure_code`; it contains no reply body/attachments, Telegram ID/raw response, exception/SQL, token or initData. Duplicate finalization neither changes the terminal result nor adds an audit; audit failure rolls the status update back.
- The staff thread exposes only `deliveryStatus`: `pending`, `sending`, `delivered`, `failed`, `unconfirmed`, or `null` for a legacy agent reply without a delivery row; `GUEST`/`SYSTEM` messages are `null`. The served Mini App maps those states to `Доставка выполняется`, `Доставлено`, `Не доставлено`, `Результат доставки не подтверждён` and `Статус доставки не зафиксирован`; it refreshes after bounded non-success responses and never styles them as delivered. It exposes no failure code, recipient Telegram ID, internal delivery ID, actor ID, audit fingerprint or retry control.
- H2 persistence/migration tests, PostgreSQL Testcontainers migration/concurrency/privacy tests, Ktor fake-gateway route tests and focused `SupportShell` tests cover PENDING creation/rollback, one claim/attempt, terminal result/audit cardinality and atomicity, durable fresh reads, cancellation, bounded errors and truthful UI.
- `PSL-AC-23`, `PSL-AC-24` and `PSL-AC-30` are `AS_BUILT`. The separate test-only refresh below records their retained delivery-result/audit correlation through a real process restart.

### 4.9. Bounded process-restart E2E refresh

Bounded refresh at immutable test-only commit `e331c9991660f5d359aa22c9f73a9a4bcb7bd9af`. It proves existing production behavior and is not a repository re-audit: no production source, migration or runtime endpoint changed, and no PR, merge or documentation commit is claimed for this test commit.

- The proof retains one PostgreSQL Testcontainer database and one test-owned fake Telegram Bot API server while launching production `io.ktor.server.netty.EngineMain` with `com.example.bot.ApplicationKt.module` in child JVM process A, completely terminating it, and launching child JVM process B on a different application HTTP port. A is confirmed dead before B reaches readiness, and the two OS/JVM PIDs differ; this is neither two application objects in one JVM nor database reconstruction.
- Through A's real Telegram webhook route, private bare `/start` provisions the guest and staff identities with no direct user insert. Direct JDBC is used only to attach one exact `MANAGER` or `CLUB_ADMIN` CLUB assignment and `support.view`/`support.reply` for the already provisioned staff identity because no management API is in scope. Authenticated production-signed Mini App HTTP APIs then create the guest ticket and initial `GUEST` message and persist the staff `AGENT` reply. The fake Bot API confirms delivery, so the ticket is `IN_PROGRESS`, the delivery is `delivered`, and exactly one `SUPPORT_REPLY`, `SUPPORT_STATUS_CHANGE` (`NEW → IN_PROGRESS`) and `SUPPORT_DELIVERY_RESULT` audit are committed with allowlisted delivery-result metadata.
- Through B's real runtime APIs, repeated guest `/start` resolves the same logical identity; guest list/detail and staff clubs/list/detail return the same owned/permitted ticket and deterministic two-message thread. Durable inspection and API snapshots preserve the same guest and staff application-user IDs, one row per Telegram ID, ticket ID/owner/club/topic/`IN_PROGRESS` status, initial and reply message IDs/text/order, delivery ID/status and reply-message/ticket correlation, and audit IDs/actions/fingerprints/counts. The exact staff assignment still authorizes the permitted staff surface and the guest ownership boundary remains enforced.
- The post-restart public thread exposes `deliveryStatus=delivered` only for the `AGENT` reply and none for the `GUEST` message. It does not expose a recipient, actor, failure code, internal delivery ID or audit fingerprint. Across A and B the retained fake records exactly one support-reply attempt, to the authoritative guest Telegram ID with the persisted reply text; B neither replays it at startup nor on reads.
- Child startup, requests and shutdown use bounded deadlines and durable/readiness polling rather than fixed sleeps. Cleanup asserts no surviving `EngineMain` JVM; separate stdout/stderr logs are checked for bot token, raw initData, webhook secret, database password, message bodies and SQL exception detail. The focused E2E passed twice for process/port cleanup stability, with the already validated full test and quality suites inherited unchanged.
- `PSL-AC-29` is now `AS_BUILT`: actual process restart preserves durable identity, ticket, initial message, staff reply, complete thread, lifecycle status, truthful delivery result/audit correlation, ownership and staff-permission behavior. `PSL-AC-01`–`PSL-AC-32` and `PSL-AC-36` are `AS_BUILT`; `PSL-AC-33`–`PSL-AC-35` retain their existing documentary/static/product classifications. No further production implementation is required for `PSL-AC-29`. Accepted staging smoke remains unperformed; support transport is addressed separately in §4.13 and operational release gates remain separate, so the complete Private Support Loop remains `ACCEPTED_NOT_IMPLEMENTED`; any smoke-discovered defect is a separate bounded task.

### 4.10. Bounded served guest-support surface refresh

Bounded implementation evidence originated at `b5680a4c992f6f6f25e05e850eac97a0b473f0a4`. CLB-126 verifies that commit is an ancestor of main `376969bbda6307b16caa464195996efa0dea4b4c` and the served implementation is present there; “local pre-PR” is no longer its current provenance. This is not a whole-repository re-audit or a new staging claim.

- `WebAppRoutes.kt` serves the tracked nested React index for exact `/app?mode=guest-support`. Default `/app` and `/app/` still serve the legacy static Mini App, `/app?mode=support` remains the separately bounded staff support surface, direct `/app/react/index.html` remains unavailable, and `mode` grants no authority. The bounded route tests retain all those default/staff/direct-index assertions while adding the guest-support mode.
- After a successfully persisted `/ask`, `TelegramGuestFallbackHandler` may add the `Мои обращения` WebApp button. It is server-built from configured `MINI_APP_URL`, preserves safe query parameters and fragment, replaces any existing mode with exactly `mode=guest-support`, and rejects a null, malformed or unsafe URL or one containing identity, ticket, club/authority, initData, token or secret material. URL rejection does not undo the already persisted-ticket confirmation, and its failure/cancellation contract stays bounded.
- `GuestSupportShell` is a served owner-only guest list/detail/thread surface, not the broader `GuestShell` or canonical guest navigation. It shows loading, empty, bounded error, retry and refresh states; a complete persisted ordered thread; back/reopen-detail/refresh actions; and guest-facing sender labels. It makes a continuation control available only for `NEW`, `IN_PROGRESS` and `RESOLVED`, bounded to 2,000 characters and protected against duplicate submit. Authoritative success reloads detail and list: `NEW` and `IN_PROGRESS` stay unchanged, `RESOLVED` visibly returns as `IN_PROGRESS`, and `CLOSED` is read-only with no composer. Legacy or unsupported statuses likewise expose no mutation control.
- The served guest API continues to derive identity from validated Telegram initData on the server and applies owner-scoped list/detail/thread predicates. Foreign and missing records remain non-enumerating; responses retain no-store headers and detail-free public errors. `403` clears guest state, `404` clears the selected ticket, and abort/request-ID guards isolate stale or cross-ticket responses. The guest UI never exposes application, Telegram or agent IDs, internal delivery ID, failure code, audit fingerprint, raw backend response, initData/token or foreign metadata.
- The mode remains strictly bounded: it adds no staff lifecycle control, permission management, delivery retry, manual reopen, SLA/priority/auto-assignment/escalation, booking, payments, loyalty, music, broadcasts, AI/iBota or staff/admin/promoter/entry navigation. It is not a canonical guest-shell cutover under `DEC-007`/`DEC-017`.
- Tracked React dist is now included in the production Docker context. `Dockerfile` invokes the shared `validate-miniapp-dist.sh` before `installDist`, and `selfcheck-quality-gates.sh` invokes the same validator. The validator fails closed unless `index.html` references exact local flat nonempty JS/CSS assets; it rejects external, nested, traversal, stale, empty, missing and symlink assets, and recursively rejects unreferenced hashed predecessors. The current index references only the current JS/CSS files. Volatile Playwright output is outside tracked repository state. The browser smoke passed through the available Chrome; absence of bundled local Chromium is an environment limitation, not a CI-coverage claim.
- Kotlin route/Telegram tests, frontend API/component tests, browser smoke, tracked-dist validator tests, production build evidence and the quality self-check cover this bounded change. `PSL-AC-12`, `PSL-AC-26`, `PSL-AC-28`, `PSL-AC-33` and `PSL-AC-34` therefore gain served-surface evidence; `PSL-AC-01`–`PSL-AC-32` and `PSL-AC-36` stay `AS_BUILT`. Accepted staging smoke remains unperformed, so the complete Private Support Loop remains `ACCEPTED_NOT_IMPLEMENTED`.

### 4.11. Bounded release-state resilience refresh

Repository-only refresh at implementation commit `b86f69dfea8715c9eec24214230fc837cf9a74fb` (`feat(deploy): harden release state resilience`). The accepted independent review verdict is `PASS_TO_COMMIT`. This is evidence for the release protocol in source and its executable suite, not a merge, push, candidate deployment or runtime observation.

- Release authority is durable and environment-scoped under the Compose path rather than volatile `/tmp`. It records bounded checkpoints, operation/result records and `migration_started`/`migration_completed` ledgers. Authoritative writes use file fsync, atomic rename and parent-directory fsync; cleanup is exact-name, allowlisted and non-recursive, while public result/status records are bounded and redacted.
- The remote helper establishes one coherent mount identity from a bounded `findmnt` record, accepts only the approved persistent filesystem allowlist, validates every actual authoritative subtree and rejects volatile, unsupported or nested mounts. A durable application binding makes one Compose application belong to one environment, and a shared cross-environment lock excludes concurrent conflicting operations.
- Migration authority is durable: an unresolved `migration_started` ledger blocks a second invocation after process loss or reboot, while a completed ledger supports exactly-once protection. Cold re-entry and same-candidate rerun tests prove that migration is not repeated. A durable active-candidate anchor binds the completed candidate to its ledger/receipt and keeps that authority through bounded retention.
- Mutating transport results distinguish confirmed success/failure from ambiguous acknowledgement loss. There is no automatic mutating retry: an ambiguous loss permits exactly one bounded read-only status reconciliation. Status validates the full root chain and performs no filesystem writes for an invalid root; it exposes only guarded abort/resume permissions. Abort is pre-migration only, and resume is explicit and target-specific.
- The executable production-script suite reported `73 passed, 0 failed, 0 skipped`; selfcheck, integration tests, ktlint and detekt passed for the implementation review. This adds repository resilience evidence relevant to `PSL-AC-29`, `PSL-AC-34`, `PSL-AC-35` and `PSL-AC-36` without changing their product acceptance boundary.
- Historical runtime/operational evidence at this refresh was separate and incomplete: staging was running revision `df7685facb52a6e5731a520669dfa2c73f6ccf24` with old digest `sha256:236c11cad4015cd6817c04a9fea0a3155eab77eb72164ab6c554f0c870c55cb6`, which differs from this candidate. Public support surfaces still serve the legacy bundle; staging schema permissions/delivery are not confirmed, and staging smoke remains `NOT_RUN`/`GAP`. The complete Private Support Loop remains `ACCEPTED_NOT_IMPLEMENTED`.

### 4.12. Deployment-principal read-only release-status channel

Repository implementation commit `cfe7794df859a135c9825dcd251298ef920577ac` (`feat(deploy): add read-only release status channel`) was committed and published on feature branch `codex/deployment-principal-read-only-status`, reviewed independently with verdict `PASS_TO_COMMIT`, taken through Draft PR #492 and merged into `main` at merge commit `b86dd3b35cde463193d8cfab3337cca5d4567559` (parents `44497dcd28139cef865c3f98ac3f2c4a5afac636` and `16f8d9142da3958f39813919522b13a8b3cbfc95`). That merge commit is the bounded PR #492 merge/post-merge CI evidence snapshot. The feature branch has been deleted both remotely and locally. Automatic PR-head checks for the implementation/test-fix head `b5c4c3b0c830b2a3c782af4d5933b90735fc56b3` passed before merge. This is repository, merge and ordinary CI evidence; it is not evidence of protected-environment configuration, manual status-workflow execution, trusted stage response, incident reconciliation or recovery authorization.

- `.github/workflows/release-status.yml` is a separate manual-only workflow. Its unprivileged `validate` job requires `main` (`refs/heads/main`, branch ref and default branch), validates and sanitizes every input, and is the sole source of the protected environment selected by the read-only `status` job. Both workflow and jobs have only `contents: read`; the non-cancelling `payments-schema-${{ inputs.environment }}` group is the same concurrency boundary as deploy for that environment.
- The workflow makes independent credential-free checkouts: implementation is `refs/heads/main` whose HEAD must equal `GITHUB_SHA`; the sanitized exact incident tag must resolve to the validated exact revision. The incident checkout is then only a Git object database: the helper identity is the raw SHA-256 of the one exact `scripts/deploy/remote-compose-release.sh` regular Git blob at that revision, never an implementation path, incident worktree path or owner assumption. The channel therefore neither needs nor performs server ownership repair.
- Each protected environment still requires separately provisioned pinned `SSH_KNOWN_HOSTS`; the runner requires strict host-key checking and has no `ssh-keyscan`, DNS-derived or alternate trust source. Repository code does not prove that the secret has been provisioned.
- The retained helper is opened defensively, captured once, hash-verified and invoked exactly once in literal `status` mode through one SSH call. There is no retry, deploy, prepare, publish, quiesce, migrate, start, cleanup, abort, resume, retention, helper replacement, registry login or image-pull path. A trusted channel result requires simultaneous exact `status_available`, owner, revision and digest matches; even then it is evidence only and never authorizes recovery.
- The executable status suite contains exactly 80 methods and 322 runtime subtests with all non-pass counters at zero, and structural workflow/capability validation is wired into the quality gate. The automatic PR-head checks and both required checks passed before merge. For merge commit `b86dd3b35cde463193d8cfab3337cca5d4567559`, the post-merge workflow set ultimately finished 15/15 successful, with zero failed, pending, cancelled or timed-out final runs. Tests run #1461 (run `33729780140`) attempt 1 stopped during external dependency resolution with HTTP 429 before integration tests; no application test failure was observed. Tests run #1461, attempt 2, completed successfully on the same merge SHA, so no post-merge code correction was required. That rerun was neither a `Release Status (read-only)` dispatch nor a deployment or stage operation. This strengthens bounded repository evidence for `PSL-AC-29`, `PSL-AC-34`, `PSL-AC-35` and `PSL-AC-36`, without changing their accepted product boundary or any stage/runtime state.
- Runtime and operational evidence remains explicitly separate: PR #492 being merged and ordinary post-merge CI being green do not prove runtime execution. The manual `Release Status (read-only)` workflow has not been dispatched and its run count is zero; protected-environment and pinned `SSH_KNOWN_HOSTS` provisioning are unproven; no trusted deployment-principal stage status has been received; the candidate-start root cause and stage incident remain unresolved; stage remains fail-closed; and resume, recovery and rollback remain unauthorized. Controlled setup and Telegram/Mini App staging smoke remain separate and unperformed. Repository implementation and merge, manual status-workflow execution, trusted stage evidence and stage recovery authorization are distinct evidence and authority boundaries.

### 4.13. CLB-126 local support-auth transport boundary

Base: verified remote main `376969bbda6307b16caa464195996efa0dea4b4c`; branch `codex/clb126-support-auth-transport`. This refresh describes a local unpublished diff, not deployed behavior. CLB-125's functional bounded evidence (`PSL-AC-01`–`PSL-AC-32`, `PSL-AC-36`) remains distinct from its SEC-002 support transport finding.

- `app-bot/src/main/kotlin/com/example/bot/plugins/InitDataAuth.kt:134-143,161-188` adds reusable opt-in `rejectMiniAppInitDataQuery(pathPrefix)` before routing: every raw query key is checked with the existing URL decoder, without decoding values or limiting the key count. Presence of `initData` (including an encoded key) or an undecodable key aborts before credential extraction, token lookup or validator invocation; decoder exceptions are consumed without logging their content. `SupportRoutes.kt:180-195` alone enables it for decoded `/api/support` path segments using the existing `ProfileDetection.kt:5-10` / `APP_PROFILE` then `APP_ENV` resolution for PROD/PRODUCTION/STAGE/STAGING.
- Guest and staff `/api/support` reject signed query-only, valid header plus query, bare/blank/malformed/repeated/late query presence with the existing `401 / unauthorized` auth envelope and fixed public reason. Both `X-Telegram-Init-Data` and `X-Telegram-InitData` header-only paths remain valid. No-store/Vary and existing body behavior are unchanged; non-prod support retains query fallback. Other Mini App routes retain their previous policy, so broad `SEC-002` remains `PARTIAL`.
- Ktor evidence: `app-bot/src/test/kotlin/com/example/bot/routes/SupportAuthTransportRoutesTest.kt` exercises actual support wiring with signed credentials, guest-owned tickets and explicitly permitted staff; it checks all four prod-like profiles via both environment keys, non-prod compatibility, query/response sentinels, validator non-invocation and captured application logs with production request logging. Raw malformed value/key and late-key cases are injected at test-host ingress because HttpClient validates/normalizes URI input; a raw malformed-value negative control exposed Ktor’s eager parameter decoding before route-scoped auth; the pre-routing guard requires bounded 401 and a neighboring `/api/support-other` control retains query authentication. This is a support-specific transport gate, not a second authentication implementation. `plugins/ProfileDetectionTest.kt` retains profile precedence/normalization; `plugins/MiniAppAuthTest.kt` preserves unrelated default query/body behavior. Existing guest ownership, staff exact-permission/scope/non-enumeration, lifecycle and delivery suites remain regression evidence.
- `PSL-AC-34` remains its separate privacy criterion: the new query-transport tests do not retroactively change the scope of earlier privacy evidence. No persistence, audit schema, permission, lifecycle, delivery, UI, Telegram entrypoint or Phase-2 capability changes. Accepted staging smoke is still `NOT_RUN`; historical stage observations above are not fresh runtime verification. Publication, operational release prerequisites and smoke authorization remain separate.

<a id="managed-bots-direction-evidence"></a>
### Managed Bots direction: адресное source уточнение, 2026-10-28

В worktree `client-invitation-fix/clubs_bot`, HEAD/base `71d0beda4ab2897f668f63f9a67b552d4214d863`,
проверены relevant Telegram connection paths. `di/OpsNotificationsModule.kt:13–26`
содержит один TelegramBot/TelegramClient; `Application.kt:368–379` передаёт platform
token в client onboarding; `routes/TelegramWebhookRoutes.kt:39–79` принимает один
webhook secret и enqueue без bot context;
`core-data/src/main/kotlin/com/example/bot/data/security/webhook/WebhookSecurityTables.kt:23–53`
имеет глобальный update_id. Пути кроме core-data относятся к
`app-bot/src/main/kotlin/com/example/bot/`. Managed lifecycle, purpose registry и
несколько входящих/исходящих connections остаются `GAP`.

[Каталог специализаций](MANAGED_BOTS_DIRECTION.md#bounded-evidence-существующих-основ)
различает доменные foundations и `PROPOSED` bot products; ни один дополнительный
специализированный бот не получает `AS_BUILT`. Старые срезы ниже сохраняют свои даты;
А/Б дельты описаны отдельно. Эта docs-only задача не меняет и не перепроверяет
Stage/runtime, SDK или прежние successful tests.

### 4.14. Bounded platform identity / client-and-bot delta (2026-10-27)

Исследованы bytes existing worktree `clb91-initdata-hmac/clubs_bot`, branch `codex/clb91-initdata-hmac-fix`, HEAD `7b9a5d565e48f36a42c26e015aa54845ddbc6b4c`; bounded GitHub compare с user-confirmed main `4c34696e3b526893c7753cbababe7f8c5a5dd2a9` показывает один merge commit без файловой дельты. Это не обновление всего baseline.

- `routes/PlatformOwnerRoutes.kt:23-43` и `Application.kt:349-352` в `app-bot/src/main/kotlin/com/example/bot/` подключают header-only `GET /api/platform/access`, подписанную Telegram identity и exact positive configured owner ID. Это read-only check без выдачи ролей. `miniapp/src/modules/platform-owner/PlatformOwnerScreens.tsx:25-119,128-180` содержит overview/invite presentation; invitation copy не доказывает delivery или club-creation backend.
- Пользователь сообщил: PR #550 исправил initData HMAC, deploy `40557355498` SUCCESS для main `4c34696…`, «Управление платформой» открывается на настоящем iPhone. Это attributed evidence владельческого входа, не новая проверка сервера и не end-to-end onboarding/client isolation/multi-bot evidence.
- В проверенном wiring один `TelegramBot`/`TelegramClient` (`di/OpsNotificationsModule.kt:13-26`), один webhook/secret (`routes/TelegramWebhookRoutes.kt:28-81`), update queue уникальна по update_id без connection (`core-data/src/main/kotlin/com/example/bot/data/security/webhook/WebhookSecurityTables.kt:23-53`). Pengrad version `9.2.0` не содержит Managed Bot classes в проверенном cached artifact. Подробные locators/границы — [delta review](CONCEPT_CODE_GAP.md#client-bot-delta).
- Клиентская membership, заявки/одобрения, одноразовое разрешение на клуб, непубличный draft lifecycle и Managed Bots binding не реализованы этим wiring. Legacy club CRUD и guest-list invitations не являются готовым клиентским onboarding. `isActive=false` не доказывает непубличность всех связанных direct reads.

Принятые `DEC-040`–`DEC-042` остаются target `ACCEPTED_NOT_IMPLEMENTED`. Действующий guest entry сохранён; никакой миграции, назначения, подключения бота или runtime действия этой правкой не выполнено.


<a id="client-read-local"></a>
### 4.15. Local client read boundary (2026-10-27–28)

Локальная реализация на `codex/client-context-read`, base/main `4c34696e3b526893c7753cbababe7f8c5a5dd2a9`; незакоммиченный candidate, не deployed state. Прямое разрешение владельца — [§28](PRODUCT_SPEC.md#client-context-technical-contract). `CLNT-001/002/006/009` покрыты только в части read context; end-to-end `DEC-040`–`DEC-042` остаётся `ACCEPTED_NOT_IMPLEMENTED`.

- `core-data/src/main/resources/db/migration/{postgresql,h2}/V061__client_context.sql`: четыре пустые additive-таблицы, один каталоговый code, positive BIGINT, exact PK/UNIQUE/composite FK, default inactive и CASCADE только производных access rows. Старые migrations не редактируются; автоматического mapping/GLOBAL grant нет.
- `app-bot/src/main/kotlin/com/example/bot/Application.kt` (`clientContextRoutes`) → `plugins/ClientContextAuth.kt` (`installClientContextAuth`, `withClientContextAuth`) → `routes/ClientContextRoutes.kt`: один platform connection из `AppConfig.bot.token`, ранняя header-only validation через неизменный `InitDataValidator`; приватная request identity связана с конкретным connection. Raw query values не декодируются до auth; повторные/объединённые headers и alias запрещены. Legacy attributes не участвуют в решении.
- `core-data/src/main/kotlin/com/example/bot/data/client/JdbcClientContextRepository.kt` (`select`): один параметризованный SELECT в read-only READ COMMITTED transaction. Активные client/membership и exact active grant связываются по user/client/club/action; audience только ограничивает. Context сохраняет membership с пустым clubs; detail сразу фильтруется authority. Нет existence lookup, user provisioning, cache или записей.
- Wire IDs — строки; club card содержит только name/id/read permission, detail также clientId. Foreign/missing/unmapped/revoked дают одинаковый `404 not_found`; новые auth/validation/provider/DB ошибки используют `ApiError`, все ответы no-store. Snapshot соответствует началу SELECT: уже выполняющийся запрос может закончиться после commit отзыва; следующий SELECT видит отзыв.
- Синтетические Ktor tests `ClientContextAuthTest` / `ClientContextRoutesDataTest` и data `ClientContextContract` / `ClientContextReadBoundaryTest` / `ClientContextPostgresIT` проверяют новые boundaries и соседние legacy routes. Фактические команды, результаты, независимое review и ограничения — [current checkpoint](../ops/PROJECT_STATUS.md).

В scope этого исторического read-snapshot нет UI, приглашений, заявок, approval/creation/publish, реальных клиентских записей, Managed Bots/дополнительного production ingress, SDK changes или live migration. Последующая локальная дельта А описана отдельно ниже. Ни одна из них не доказывает полную tenant isolation старых API/файлов/очередей и не разрешает runtime-активацию клиентов.

<a id="client-onboarding-a-local"></a>
### 4.16. Local onboarding A source delta (2026-10-28)

Bounded local candidate от `main 90b772ef117baa07b203ec6bad056873f51f8979`, worktree `client-onboarding-a/clubs_bot`, branch `codex/client-onboarding-a`; HEAD остаётся исходным, изменения не опубликованы. Authority — прямое решение владельца и [§29 PRODUCT_SPEC](PRODUCT_SPEC.md#client-onboarding-ab-technical-contract). Эта секция фиксирует добавленную source chain; итоговый verdict, фактически выполненные tests, independent review и hashes **финальных bytes** — только [checkpoint](../ops/PROJECT_STATUS.md). Само наличие кода не объявляет локальную приёмку завершённой.

| Участок | Bounded source evidence | Реальная граница |
|---|---|---|
| Schema | `core-data/src/main/resources/db/migration/{postgresql,h2}/V062__client_onboarding_a.sql`: таблицы `client_membership_grants`, `client_invitations`, `client_club_applications`, `client_commands`, version membership, catalog permission | Additive А после V061; старые миграции и legacy grants не переписываются, `client_club_onboarding`/profile permission Б отсутствуют |
| Runtime registration/auth | `app-bot/src/main/kotlin/com/example/bot/Application.kt` → `routes/ClientContextRoutes.kt::clientOnboardingRoutes` → `plugins/ClientContextAuth.kt::installClientContextAuth/withPlatformOnboardingAuth` → `routes/ClientOnboardingRoutes.kt::registerClientOnboardingRoutes` | Общий trusted platform connection, fresh canonical header-only Telegram identity; exact platform owner для нового platform namespace, legacy roles не authority |
| Persistence/service | `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/JdbcClientOnboardingRepository.kt::read/mutate/transaction`, `InvitationOperations.kt`, `ClientAccessOperations.kt`, `ApplicationOperations.kt`, `OnboardingSql.kt::provision/audit` | Claim и выдача прав разделены; scoped revoke/restore; сохранённые заявки/переходы/коммерческое решение; command hashes и audit используют transaction connection |
| UI/entry | `miniapp/src/app/App.tsx`, `miniapp/src/modules/client/ClientAccess.tsx`, `PlatformOnboarding.tsx`, `onboarding.api.ts` (последние два в том же module); `app-bot/src/main/kotlin/com/example/bot/routes/WebAppRoutes.kt::respondMiniAppIndex`; static `miniapp/src/main/resources/miniapp/assets/js/client-entry.js` | Client и platform экраны используют API; canonical mode/strict start parameter выбирают presentation, не права. Source и generated `miniapp/dist` проверяются отдельно |
| Telegram reopening | `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt::handleBareStart/clientCabinetUrl`; injection `hasClientMembership` в Application | Private sender membership добавляет «Мои клубы»; прежняя гостевая кнопка и guest invitation router сохраняются. Реальных Telegram вызовов для приёмки не выполнено |
| Secret handling/ingress | `LoggingAndRequestId.kt::configureLoggingAndRequestId`; `Caddyfile`; `scripts/tests/check_client_onboarding_ingress.py`; `miniapp/src/shared/telegramLaunchPrivacy.ts`; `modules/client/clientEntry.ts` | HTTP logging исключает query/body/credentials, включая proxy error metadata; PATCH разрешён только точному application endpoint. Клиентская entry/privacy граница удаляет credential-bearing optional cache/address state, сохраняя несекретные SDK settings. Подписанная initData нужна для server auth; Telegram infrastructure не под контролем приложения |

`CLNT-001/002/003/004/006/009` получают bounded локальную реализацию А; `CLNT-005` покрыт только запретом creation до отдельного этапа и независимостью refusal/access от существующих клубов. Полный `CLNT-010` A×2/B/Managed Bots outcome, создание private club, профиль, publication и multi-bot ingress/outbound **не реализованы А**. Нет stage/prod migration, live client/club mapping, real invitation или переноса владельца. Accepted decision — отдельное от source wiring, completed checks и deployed state измерение.

<a id="client-onboarding-b-local"></a>
### 4.17. Local onboarding Б source delta (2026-10-28)

Continuation on exact main `600f9b34d65abc07dfc38e86fb4c724469268827`, isolated
`client-onboarding-b/clubs_bot`, branch `codex/client-onboarding-b`. The earlier A
section is its historical scope, not the current publication state. User reports
PR #552 merged and 15 post-merge workflows successful; this task does not rerun or
independently reassert CI/runtime acceptance. The following describes local source;
test results, review and final file hashes are in [PROJECT_STATUS](../ops/PROJECT_STATUS.md).

| Surface | Bounded source evidence | Effect and limit |
|---|---|---|
| Durable ownership | `core-data/src/main/resources/db/migration/{postgresql,h2}/V063__client_onboarding_b.sql` | One association per approval and per club, composite FK to client/author/approved snapshot and mapping, immutable association/delete guard; profile version/save time mutable. No backfill or publication. |
| Create/profile API | `app-bot/src/main/kotlin/com/example/bot/routes/ClientOnboardingRoutes.kt::clientApplicationEndpoints`; `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/ClubOnboardingOperations.kt::create/get/update` | POST application club, GET/PATCH profile share fresh signed identity; exact manage/author for create, exact read plus write for PATCH. Payload cannot assign owner/client/publication. |
| Transaction and replay | `JdbcClientOnboardingRepository.kt::mutate/replay/transaction`, `ClubOnboardingOperations.kt::lockedApplication/replayCreate`, `ApplicationOperations.kt::transition`, `ClientAccessOperations.kt::change` in the same data/onboarding package | Actor → client → resource locks, existing client serialization with revoke/cancel; one connection for club, ownership, grants, consumption, audit and command result. Repeat rechecks authority and returns same club. |
| Private boundary | `app-bot/src/main/kotlin/com/example/bot/Application.kt::module` → `plugins/PrivateClubContainment.kt::installPrivateClubContainment`; `core-data/src/main/kotlin/com/example/bot/data/privacy/{LegacyClubAccess,ClientClubContainment}.kt` | Ownership-only checks before legacy handlers/cached responses; query predicates remove mapped clubs/descendants from lists. Client APIs are separately authorized; legacy GLOBAL does not open onboarding ownership. |
| Legacy switch and collection caches | `deprecated/legacy/web/BookingWebAppRoutes.kt::installLegacyBookingWebApp`; `routes/ClubsRoutes.kt`; `music/MusicService.kt`, all under `app-bot/src/main/kotlin/com/example/bot` | The supported legacy booking feature flag also filters private lists/own bookings and rejects private body IDs before persistence/notification. Collection validators include the current allowed membership, so a changed result cannot reuse an earlier private response through 304. |
| Support and outbound | `core-data/src/main/kotlin/com/example/bot/data/support/{SupportRepository,SupportMutationPersistence,SupportReplyDeliveryPersistence}.kt`; `data/club/ClubOpsChatConfigRepositoryImpl.kt::getByClubId/upsert` | Private tickets/messages excluded before content reads and mutations; pending replies cannot be claimed; operations queue cannot resolve private destination. `/ask` uses the contained club repository; rating callback uses contained persistence. |
| UI and packaging | `miniapp/src/modules/client/{ClientAccess,ClubProfile}.tsx`, `onboarding.hooks.ts`; existing `routes/WebAppRoutes.kt`, `app-bot/build.gradle.kts::copyMiniAppDist/processResources/installDist`, `Dockerfile` | My clubs → create/open → private profile; approved address immutable, save status/version and explicit club selection. Production React dist is copied into the served JAR path. Actual byte verification is separate evidence. |
| Ingress | `Caddyfile`, `scripts/tests/check_client_onboarding_ingress.py` | Local exact PATCH allowlist includes positive-ID profile and draft routes; all other method restrictions remain. No server Caddy change. |

Creation does not connect a bot or enable guest bookings. Profile edits do not change
the approved submitted snapshot. Full master, staff management, publication,
Managed Bots and universal multi-bot isolation remain outside Б. No deployed
revision, live schema, real Telegram interaction or customer migration is asserted.

## 5. Domain-by-domain state

### Local simplified onboarding delta — 2026-10-29

Base: `c0df96b520e4e1f6bfe97a27ce7b17546d694505`. This is local source evidence,
not a new deployed revision. The owner-supplied real Telegram check establishes
that the previous claim/code/confirm path worked but was too complex; it supplies
no HTTP status for the reported submit-button symptom.

- `InvitationOperations` persists a policy on each invitation. New issue creates
  a client with explicit allowance (default 1); explicit claim accepts only a new
  empty cabinet. Old pending invitations retain owner confirmation. Signed identity,
  client lock, expiry/revoke/reissue, hash-only token and current-authority replay remain.
- New paired V064 leaves V001–V063 unchanged, adds nullable `clients.allowed_clubs`,
  `limit_version`, invitation policy and `client_direct_club_profiles`. It does not
  backfill existing client limits or rewrite applications/approvals/audit. Direct
  creation does not fabricate an approved application.
- `ClientLimitOperations`, `DirectClubOperations` and the old `ClubOnboardingOperations`
  creation path share the client lock and count every `client_clubs` mapping. Limit
  updates require exact owner/version and transactional audit. Stable city ID and
  normalized venue/address fingerprint distinguish identically named cities and
  prevent exact duplicate creation. Profile ownership/location are immutable; FK/trigger
  protection prevents freeing capacity by deleting a direct mapping/profile.
- `ClientOnboardingRoutes` adds direct create, owner limit and authenticated location
  search. `OnboardingLocations` loads a pinned 34,193-row GeoNames cities15000 derivative,
  with source hashes/license in `app-bot/src/main/resources/locations/`. Runtime
  filters unsupported JVM zones/countries, requires explicit city/region selection,
  and rejects client-supplied timezone/region. No existing city resolver was found;
  prior source used manual IANA input and legacy Moscow defaults.
- `CabinetEntry`, static `client-entry.js`, `ClientAccess`, `NewClub` and owner client
  card implement the simplified route and visible states; Telegram handler prepares
  default and per-chat `MenuButtonWebApp` using installed pengrad SDK 9.2.0, with fake
  API tests. Default registration is best-effort on application startup; per-chat
  registration accompanies `/start`. Both target the signed-authority cabinet entry.
  No real Telegram API/BotFather call or menu change is evidence here. Guest entry
  remains for users without management authority; `mode` is never authorization.
- Old submit symptom has a local explanation candidate: command errors were after
  the long form and workspace refresh remounted pending state. The new creation
  intent belongs to the authenticated workspace and errors are beside the action.
  This is not a claim about Stage's actual response.

Final checks, review, remaining unverified behavior and exact local change boundary
are recorded in [PROJECT_STATUS](../ops/PROJECT_STATUS.md). Historical A/B snapshots
above remain valid for their revisions; current target is
[§29.10](PRODUCT_SPEC.md#simplified-client-onboarding).

### Local profile UX delta — 2026-10-31

Uncommitted candidate on `2ab62b042d3ca392733e52a1de15b0df7acce227`:
`miniapp/src/modules/client/profilePresentation.ts`, `ClubProfile.tsx` and `NewClub.tsx`
hide equivalent city/region and empty unit rows while retaining source names/data.
The location API has no language-tagged aliases; no guessed Russian translation was
added. The saved IANA zone drives readable current-offset display; explicit correction
uses the existing versioned profile PATCH. Location mutation/API/schema are unchanged.
`ClientAccess.tsx` returns to the profile's server-authorized client space and remounts
its fresh read; no shared name cache was found or introduced. Client/club labels differ;
bot status is still an honest static absence of lifecycle, with platform-entry context.
Frontend/browser evidence and limits are in [checkpoint](../ops/PROJECT_STATUS.md).
Managed Bots research is a [proposal](MANAGED_BOTS_DIRECTION.md#first-managed-bot-contract),
not new production wiring, SDK support, migration or live connection evidence.

| # | Domain | Status | Evidence | Wired/persistence/UI/missing summary |
|---:|---|---|---|---|
| 1 | Product identity and naming | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:345-346`; `miniapp/src/main/resources/miniapp/index.html:7-14`; `docker-compose.yml:20-28` | Runtime surfaces say Night Concierge and «Куда пойдём?», while source says Telegram Club OS/iBota. No single canonical identity. |
| 2 | Multi-club / network model | `PARTIAL` | `core-data/src/main/kotlin/com/example/bot/data/db/Tables.kt:8-27`; `app-bot/src/main/kotlin/com/example/bot/routes/ClubsRoutes.kt:81-249`; `core-security/src/main/kotlin/com/example/bot/security/rbac/RbacPlugin.kt:127-169` | Club IDs/TZ/content fields, filtered catalogue and club scope exist; network product flow and first-release policy remain unresolved. |
| 3 | Roles and RBAC | `PARTIAL` | `core-data/src/main/kotlin/com/example/bot/data/security/Role.kt:6-15`; `core-security/src/main/kotlin/com/example/bot/security/rbac/RbacPlugin.kt:94-194`; `core-security/src/main/kotlin/com/example/bot/security/rbac/RbacHelpers.kt:5-10` | Enforced role/club scope exists, but role enum lacks floor manager, financial manager and DJ; promoter is not a distinct global role model. |
| 4 | Club calendar and operational night | `PARTIAL` | `core-domain/src/main/kotlin/com/example/bot/time/OperatingRulesResolver.kt:16-35,156-320`; `core-data/src/main/kotlin/com/example/bot/availability/DefaultAvailabilityService.kt:48-99`; `core-domain/src/main/kotlin/com/example/bot/policy/CutoffPolicy.kt:10-31` | Resolver understands TZ/overnight/rule precedence, but production adapter supplies no hours/holidays/exceptions and cutoff is 60 min before start, not configurable end-minus-2h. |
| 5 | Club catalogue/content | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/ClubsRoutes.kt:41-79,81-249`; `miniapp/src/main/resources/miniapp/index.html:19-89` | List/events are wired; API DTO has no description/address/posters/photos/music detail or booking/question CTA. |
| 6 | Guest table booking | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:339-349,499-503`; `core-security/src/main/kotlin/com/example/bot/security/rbac/RbacPlugin.kt:228-260`; `app-bot/src/main/kotlin/com/example/bot/routes/SecuredBookingRoutes.kt:26-149`; `app-bot/src/main/kotlin/com/example/bot/routes/BookingA3Routes.kt:60-68` | Secured DB branch is deterministically selected; A3 branch is shadowed for conflicting methods. Full guest data/rules/deposit/cancel/payment journey is absent and A3/React DTO fails against selected handler. |
| 7 | Table HOLD and lifecycle | `PARTIAL` | Selected DB path `app-bot/src/main/kotlin/com/example/bot/routes/SecuredBookingRoutes.kt:26-149` → `app-bot/src/main/kotlin/com/example/bot/booking/BookingService.kt:69-230`; shadowed A3 state `app-bot/src/main/kotlin/com/example/bot/booking/a3/BookingState.kt:27-213` | DB TTL/idempotency foundation exists; no proven one-active-HOLD-per-user invariant, 30-min post-arrival lifecycle or manager extension, and current client DTO is incompatible. |
| 8 | Mini App navigation/role surfaces | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/WebAppRoutes.kt:16-49`; `app-bot/src/test/kotlin/com/example/bot/routes/WebAppRoutesTest.kt`; `miniapp/src/app/App.tsx:15-53`; `miniapp/src/modules/support/pages/SupportShell.tsx:81-750`; `miniapp/src/modules/guest/pages/GuestSupportShell.tsx:1-465` | Legacy `/app` remains catalogue-only; `/app?mode=support` is the separately served bounded staff list/detail/thread/take/reply/resolve/close surface, and `/app?mode=guest-support` is the separately served owner-only guest list/detail/thread/continuation surface. Other guest/staff/admin React role shells remain unserved and incomplete against source navigation; this is not canonical guest navigation. |
| 9 | Guest lists | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/PromoterGuestListRoutes.kt:628-797`; `core-data/src/main/resources/db/migration/postgresql/V017__guest_list_invites_checkins.sql:1-83` | Bulk/single/list/invitation APIs persist; canonical role UI and AI cleanup/draft are missing. |
| 10 | Invitations and Night Pass | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/GuestListInviteRoutes.kt:30-115`; `app-bot/src/main/kotlin/com/example/bot/routes/PromoterInvitesRoutes.kt:63-118`; `app-bot/src/main/kotlin/com/example/bot/routes/MeBookingsRoutes.kt:122-214` | Invitation and booking-specific QR flows exist, but they are separate codecs/tokens, not one Night Pass per user/night. |
| 11 | Check-in and QR | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/HostCheckinRoutes.kt:98-243`; `core-data/src/main/kotlin/com/example/bot/data/checkin/CheckinServiceImpl.kt:995-1124`; table bypass `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829`; DB constraints `core-data/src/main/resources/db/migration/postgresql/V017__guest_list_invites_checkins.sql:70-83`, `core-data/src/main/resources/db/migration/postgresql/V034__operational_night_overrides_club_visits.sql:10-24` | Scan/search/deny/idempotent-by-subject and unique visit exist; unique check-in per user/night across all subjects is not enforced, and seating can create visit before entrance. |
| 12 | Table operations | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:117-166,168-618`; `app-bot/src/main/kotlin/com/example/bot/routes/SecuredBookingRoutes.kt:125-148` | Seat/free/no-show and table state APIs exist; no deposit/by-bill/by-club modes or stop-sales/Undo. |
| 13 | Deposits/top-ups/services | `PARTIAL` | `core-data/src/main/kotlin/com/example/bot/data/booking/BookingTables.kt:131-136`; `core-data/src/main/kotlin/com/example/bot/data/booking/TableSessionDepositRepositories.kt:214-340`; `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:515-618` | INITIAL plus append-only ADJUSTMENT is wired; TOPUP/SECURITY enums exist but no production use, and allocation/guard service semantics are incomplete. |
| 14 | Financial shift | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/AdminFinanceShiftRoutes.kt:190-316`; `core-data/src/main/kotlin/com/example/bot/data/finance/ShiftReportRepositories.kt:424-559,588-633` | People/bracelets/revenue/flags/reconciliation/close freeze exist; auto-open, finance-only close and super-role correction are missing. |
| 15 | Loyalty/gamification | `PARTIAL` | `core-domain/src/main/kotlin/com/example/bot/gamification/GamificationTypes.kt:5-36`; `core-domain/src/main/kotlin/com/example/bot/gamification/GamificationEngine.kt:7-125`; `core-data/src/main/kotlin/com/example/bot/data/visits/VisitRepositories.kt:139-209`; table seating bypass `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829` | Unique fingerprints and visit progress exist, but seating may create/count a visit before entrance check-in; raffles and complete table-loyalty source model do not. |
| 16 | Club support/questions | `PARTIAL` | `core-domain/src/main/kotlin/com/example/bot/support/SupportModels.kt:6-171`; `app-bot/src/main/kotlin/com/example/bot/routes/SupportRoutes.kt:337-607`; exact-assignment permission query `core-data/src/main/kotlin/com/example/bot/data/security/ExposedUserRolePermissionRepository.kt:16-83`; transactional support/delivery persistence `core-data/src/main/kotlin/com/example/bot/data/support/SupportMutationPersistence.kt:47-655`, `SupportReplyDeliveryPersistence.kt:1-286`; `app-bot/src/main/kotlin/com/example/bot/support/SupportReplyDeliveryService.kt:1-226`; `miniapp/src/modules/support/pages/SupportShell.tsx:62-750`; guest surface at `miniapp/src/modules/guest/pages/GuestSupportShell.tsx:1-465` | Private `/ask`, guest-owned reads, served owner-only guest list/detail/thread/continuation, explicit permission-gated staff surface and the accepted `NEW → IN_PROGRESS → RESOLVED → CLOSED` lifecycle are wired. V060 durable reply delivery makes confirmed, failed and unconfirmed Telegram outcomes observable and audited without body duplication; staff shows only public truthful delivery state. Guest continuation makes `RESOLVED → IN_PROGRESS` visible after authoritative reload and leaves `CLOSED` read-only. Test-only process-restart E2E preserves the exact identity/ticket/thread/delivery/audit state and does not replay the reply; accepted staging smoke remains unperformed. |
| 17 | DJ/music/files/interactions | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/AdminMusicRoutes.kt:122-207,300-463`; `app-bot/src/main/kotlin/com/example/bot/routes/MusicRoutes.kt:36-210`; `app-bot/src/main/kotlin/com/example/bot/routes/MusicBattleRoutes.kt:88-183`; `app-bot/src/main/kotlin/com/example/bot/routes/TrackOfNightRoutes.kt:25-90` | Files, publish/unpublish, playlists, likes, battles/votes and track-of-night are wired; DJ role, donations and complete role UI are absent. |
| 18 | Communications/broadcasts | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/Application.kt:316-320`; `app-bot/src/main/kotlin/com/example/bot/notifications/TelegramOperationalNotificationService.kt:169-324`; `app-bot/src/main/kotlin/com/example/bot/routes/NotifyRoutes.kt:314-345`; `app-bot/src/main/kotlin/com/example/bot/workers/SchedulerModule.kt:87-135` | Staff operational notifications run; guest campaign stack is `PRESENT_UNWIRED`, and subscriptions/quiet hours/calendar segmentation are missing. |
| 19 | Analytics/reports | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/AdminAnalyticsRoutes.kt:69-80,111-209`; `app-bot/src/main/kotlin/com/example/bot/analytics/AdminAnalyticsSnapshotService.kt:99-214` | Club/night attendance/deposit/shift/segment snapshot with caveats exists for global roles; source’s four role views/network trends/AI queries are incomplete. |
| 20 | Role checklists/procedures | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/host/ShiftChecklistService.kt:8-48`; `app-bot/src/main/kotlin/com/example/bot/routes/HostChecklistRoutes.kt:36-134` | Fixed Host checklist API is wired but ephemeral/in-memory; other roles, golden rules and broad operating procedure integration are absent. |
| 21 | Club onboarding without code | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/routes/AdminClubsRoutes.kt:57-165`; `app-bot/src/main/kotlin/com/example/bot/routes/AdminHallsRoutes.kt:59-260`; `app-bot/src/main/kotlin/com/example/bot/routes/AdminTablesRoutes.kt:101-460`; `app-bot/src/main/kotlin/com/example/bot/routes/AdminFinanceTemplateRoutes.kt:73-350` | CRUD/config fragments exist for club/hall/table/plan/finance and modules, but no single wizard, calendar rule editor, full role/module setup or audited end-to-end onboarding. |
| 22 | Failure/degraded modes | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandler.kt:41-175`; `docs/ops/degraded-mode-sop.md:1-41` | Private `/my`, `/qr`, `/ask` fallback is wired; scanner→manual journal, map→list switch and recovery are predominantly `DOC_ONLY`. |
| 23 | Audit/fraud/security | `PARTIAL` | `app-bot/src/main/kotlin/com/example/bot/plugins/RbacStartupGuard.kt:24-82`; `core-security/src/main/kotlin/com/example/bot/security/auth/InitDataValidator.kt:17-94`; `core-security/src/main/kotlin/com/example/bot/security/webhook/WebhookSecurityPlugin.kt:44-170`; `core-data/src/main/kotlin/com/example/bot/data/audit/AuditLogRepositoryImpl.kt:97-139`; `app-bot/src/main/kotlin/com/example/bot/plugins/InitDataAuth.kt:140-153` | Webhook secret/security, initData HMAC/age, RBAC, audit and redaction exist. Query-string `initData` remains accepted without prod/stage gate; fraud controls are fragmentary. |
| 24 | iBota in private bot chat | `GAP` | — | No iBota/LLM intent router, button or assistant service found; current commands are fixed `/start`, `/qr`, `/my`, `/invites`, `/ask`. |
| 25 | iBota in Mini App | `GAP` | — | No assistant button, panel, screen-context contract or AI endpoint in served or React source. |
| 26 | Guest Mode | `GAP` | — | Router does not consume `guest_message`/`guest_query_id` and no `answerGuestQuery` client path exists. |
| 27 | AI form filling/confirmation | `GAP` | — | No NLP-to-form draft pipeline or AI confirmation state exists. |
| 28 | Role-scoped AI analytics | `GAP` | — | Deterministic analytics endpoints exist, but no AI query/grounding/role-scoped response path. |
| 29 | AI safety/critical confirmation | `GAP` | — | RBAC/audit primitives are reusable, but no AI action layer exists to enforce the source contract. |
| 30 | Bot-to-bot/business-connected readiness | `GAP` | — | No routing for bot-originated/private bot communication or Telegram business connection/message update types. |

### 5.1. Requirement-level status corrections

Эти rows фиксируют границы, которые нельзя считать complete production availability; они синхронны с [CONCEPT_CODE_GAP.md](CONCEPT_CODE_GAP.md).

| Requirement | Status | Production evidence | Missing boundary |
|---|---|---|---|
| `RBAC-003` | `PARTIAL` | Reusable production role/scope primitives `core-security/src/main/kotlin/com/example/bot/security/rbac/RbacPlugin.kt:94-194`; fixed Telegram router `app-bot/src/main/kotlin/com/example/bot/telegram/TelegramCallbackRouter.kt:5-38` | Foundation exists, but no iBota layer integrates it; the bounded iBota role/scope contract is absent end-to-end. |
| `GL-003` | `PARTIAL` | Production registrations `app-bot/src/main/kotlin/com/example/bot/Application.kt:359-374,447-448`; creation `app-bot/src/main/kotlin/com/example/bot/routes/PromoterGuestListRoutes.kt:761-797`; separate QR routes `app-bot/src/main/kotlin/com/example/bot/routes/GuestListInviteRoutes.kt:30-115`, `app-bot/src/main/kotlin/com/example/bot/routes/PromoterInvitesRoutes.kt:63-118` | Invitation link/QR exists; unified Night Pass contract отсутствует. |
| `CHK-007` | `PARTIAL` | Entrance path `core-data/src/main/kotlin/com/example/bot/data/checkin/CheckinServiceImpl.kt:995-1124`; seating path `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829` | `TABLE_DEPOSIT` seating can create visit before entrance acceptance. |
| `LOY-001` | `PARTIAL` | Unique visit/counts `core-data/src/main/kotlin/com/example/bot/data/visits/VisitRepositories.kt:139-209`; table-seating bypass `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829` | One row/night is enforced, but entrance-first stamp/progress ordering is not. |
| `SUP-004` | `AS_BUILT` | Production registration `app-bot/src/main/kotlin/com/example/bot/Application.kt:467-485`; exact-assignment permission query `core-data/src/main/kotlin/com/example/bot/data/security/ExposedUserRolePermissionRepository.kt:16-83`; secured staff reads/mutations `app-bot/src/main/kotlin/com/example/bot/routes/SupportRoutes.kt:337-607`; transactional persistence `core-data/src/main/kotlin/com/example/bot/data/support/SupportMutationPersistence.kt:47-655`, `SupportReplyDeliveryPersistence.kt:1-286`; synchronous delivery `app-bot/src/main/kotlin/com/example/bot/support/SupportReplyDeliveryService.kt:1-226`; served shell `miniapp/src/modules/support/pages/SupportShell.tsx:62-750` | Bounded staff inbox/list/filter/detail/thread/reply/take/resolve/close and their accepted lifecycle/denial behavior are served and persisted with atomic reply/status/close/delivery-result audit evidence. Only confirmed Telegram `delivered` is reported as successful; failed and unconfirmed outcomes remain visible without a success claim. Test-only process-restart E2E retains exact staff authority and truthful reply-delivery/audit evidence; accepted staging smoke remains outside the complete Private Support Loop. |
| `MUS-001` | `PARTIAL` | Registered admin backend `app-bot/src/main/kotlin/com/example/bot/Application.kt:414`; upload `app-bot/src/main/kotlin/com/example/bot/routes/AdminMusicRoutes.kt:355-463`; `core-data/src/main/kotlin/com/example/bot/data/security/Role.kt:6-15` | Current role model has no DJ and no DJ-specific served journey. |
| `ONB-006` | `PARTIAL` | Production registrations `app-bot/src/main/kotlin/com/example/bot/Application.kt:383-401`; finance template `app-bot/src/main/kotlin/com/example/bot/routes/AdminFinanceTemplateRoutes.kt:73-350`; per-operation allocation `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:200-296,515-618` | No Add Club master and no reusable deposit-allocation configuration model. |

## 6. Important persistence findings

- `PARTIAL`: operational-night schema exists (`core-data/src/main/resources/db/migration/postgresql/V1__init.sql:24-75`), but `core-data/src/main/kotlin/com/example/bot/availability/DefaultAvailabilityService.kt:61-73` ignores weekly/holiday/exception rows.
- `PARTIAL`: guest check-in record has `UNIQUE(subject_type, subject_id)` (`core-data/src/main/resources/db/migration/postgresql/V017__guest_list_invites_checkins.sql:70-83`), while visit has `UNIQUE(club_id, night_start_utc, user_id)` (`core-data/src/main/resources/db/migration/postgresql/V034__operational_night_overrides_club_visits.sql:10-24`). Это защищает один visit row, но не исключает несколько check-in records через разные subjects. Кроме того, `app-bot/src/main/kotlin/com/example/bot/routes/AdminTableOpsRoutes.kt:301-314,442-455,792-829` создаёт `TABLE_DEPOSIT` visit до entrance check-in; он учитывается `core-data/src/main/kotlin/com/example/bot/data/visits/VisitRepositories.kt:139-209` в progress metrics.
- `AS_BUILT`: deposit repository appends operation delta rather than silently overwriting history (`core-data/src/main/kotlin/com/example/bot/data/booking/TableSessionDepositRepositories.kt:214-340`); however only INITIAL/ADJUSTMENT are wired.
- `AS_BUILT`: closed shift rejects ordinary draft/deposit mutations (`core-data/src/main/kotlin/com/example/bot/data/finance/ShiftReportRepositories.kt:478-559`; `core-data/src/main/kotlin/com/example/bot/data/booking/TableSessionDepositRepositories.kt:676-696`). No authorized correction-after-close flow exists.
- `PARTIAL`: A3 booking state is process memory (`app-bot/src/main/kotlin/com/example/bot/booking/a3/BookingState.kt:27-61`), but for conflicting `/hold` and `/confirm` methods its registered handler is shadowed by the more-specific secured route. Production deterministically reaches `app-bot/src/main/kotlin/com/example/bot/routes/SecuredBookingRoutes.kt:26-149` and DB `BookingService`; persistence for those methods is deterministically DB-backed. The remaining failure is the incompatible A3/React DTO, which returns `invalid_payload` at the selected handler.

## 7. Tests versus production

| Area | Test evidence | Interpretation |
|---|---|---|
| RBAC/initData/webhook | `core-security/src/test/kotlin/com/example/bot/security/rbac/RbacPluginTest.kt:31`; `core-security/src/test/kotlin/com/example/bot/security/auth/InitDataValidatorTest.kt:20-330`; `core-security/src/test/kotlin/com/example/bot/security/webhook/WebhookSecurityPluginTest.kt:36-172` | Strong tests for primitives; they do not negate query-transport exposure in `InitDataAuth`. |
| Calendar | `core-domain/src/test/kotlin/com/example/bot/time/OperatingRulesResolverTest.kt:16` | Resolver logic is tested; production data adapter and route remain incomplete/unwired. |
| Booking | `app-bot/src/test/kotlin/com/example/bot/routes/BookingA3RoutesTest.kt:60`; `app-bot/src/test/kotlin/com/example/bot/routes/SecuredBookingRoutesTest.kt:224` | Each implementation is tested in isolation. Deterministic secured-branch selection follows the registered selector topology and pinned Ktor resolver; tests do not make the shadowed A3 path production-available. |
| Guest list/check-in | `app-bot/src/test/kotlin/com/example/bot/routes/GuestListInvitationCheckinE2ETest.kt:67`; `app-bot/src/test/kotlin/com/example/bot/routes/PromoterInviteCheckinIntegrationTest.kt:65`; Postgres `core-data/src/test/kotlin/com/example/bot/data/club/CheckinDbRepositoryTest.kt:24` | DB flows have test evidence; unified Night Pass/user-night uniqueness does not. |
| Table/finance | `app-bot/src/test/kotlin/com/example/bot/routes/AdminTableOpsRoutesTest.kt:69`; `app-bot/src/test/kotlin/com/example/bot/routes/AdminFinanceShiftRoutesTest.kt:51` | Wired APIs are protected; missing source modes/roles/correction flow remain missing. |
| `/app` and bounded support modes | `app-bot/src/test/kotlin/com/example/bot/routes/WebAppRoutesTest.kt`; `miniapp/src/app/App.test.tsx`; `miniapp/src/modules/support/pages/__tests__/supportShell.test.tsx`; `miniapp/src/modules/guest/pages/__tests__/guestSupportShell.test.tsx`; `miniapp/tests/guest-support.spec.ts` | Proves legacy catalogue packaging, separately served `/app?mode=support` staff and `/app?mode=guest-support` owner-only guest entries, plus unmounted direct React index. Staff component tests cover server capability-gated lifecycle controls; guest component/browser tests cover list/detail/thread, loading/empty/error/retry/refresh, sender labels, 2,000-character continuation, duplicate protection, `RESOLVED → IN_PROGRESS` reload and `CLOSED` read-only behavior. Browser smoke uses available Chrome; no bundled local Chromium is treated only as an environment limitation. |
| Private Telegram `/ask`, guest-owned reads, guest continuation, staff lifecycle and reply-delivery boundary | `app-bot/src/test/kotlin/com/example/bot/telegram/TelegramGuestFallbackHandlerTest.kt`; merged PR #484 ownership tests; merged PR #485 H2/PostgreSQL/Ktor permission/access tests; PR #486 take/reply tests; PR #487 H2/PostgreSQL/Ktor lifecycle tests; merged PR #488 H2 `SupportReplyDeliveryH2Test`/migration tests, PostgreSQL `SupportReplyDeliveryPostgresIT`, Ktor `SupportReplyDeliveryRoutesTest`; test-only `SupportProcessRestartE2EIT` at `e331c9991660f5d359aa22c9f73a9a4bcb7bd9af`; `b5680a4c992f6f6f25e05e850eac97a0b473f0a4` (present on verified main) Telegram/guest API/component/browser/validator tests | Covers persisted-ticket confirmation with fail-safe `Мои обращения` launch URL, guest creation/owner-scoped list/detail/thread/continuation and staff exact assignment/CLUB/permission checks, non-enumeration, all accepted lifecycle transitions, V059/V060 safety, atomic audit/rollback/privacy, one-claim/one-attempt delivery, terminal result audit, cancellation, bounded failed/unconfirmed outcomes and truthful UI. The two-production-JVM E2E adds retained-database identity/ticket/thread/delivery/audit evidence and no-replay proof; only accepted staging smoke remains unperformed. |

## 8. Dead, unwired and legacy paths

Detailed disposition is in [CONCEPT_CODE_GAP.md](CONCEPT_CODE_GAP.md). The material `PRESENT_UNWIRED` set is:

- availability API variants: `app-bot/src/main/kotlin/com/example/bot/routes/AvailabilityApiRoutes.kt:39-75`, `app-bot/src/main/kotlin/com/example/bot/routes/AvailabilityRoutes.kt:15-31`, `app-bot/src/main/kotlin/com/example/bot/routes/GuestFlowRoutes.kt:14-22`;
- booking/payment variants: `app-bot/src/main/kotlin/com/example/bot/routes/BookingRoutes.kt:21-71`, `app-bot/src/main/kotlin/com/example/bot/routes/BookingFinalizeRoutes.kt:23-68`, `app-bot/src/main/kotlin/com/example/bot/routes/ConfirmRoutes.kt:19-29`, `app-bot/src/main/kotlin/com/example/bot/routes/PaymentsFinalizeRoutes.kt:50-281`, `app-bot/src/main/kotlin/com/example/bot/routes/PaymentsCancelRefundRoutes.kt:70-300`;
- campaigns/outbox/scheduler: `app-bot/src/main/kotlin/com/example/bot/routes/NotifyRoutes.kt:314-345`, `app-bot/src/main/kotlin/com/example/bot/routes/OutboxAdminRoutes.kt:103-300`, `app-bot/src/main/kotlin/com/example/bot/workers/SchedulerModule.kt:87-135`;
- non-support React role shells relative to canonical packaged `/app`; the separately packaged `mode=support` staff shell and `mode=guest-support` owner-only guest shell are not part of this unwired set;
- alternative `app-bot/src/main/kotlin/com/example/bot/webapp/WebAppRoutes.kt:23-65`, whose `webAppRoutes` symbol is not called; production calls `com.example.bot.routes.webAppRoutes` at `app-bot/src/main/kotlin/com/example/bot/Application.kt:559-562`;
- A3 `/hold` and `/confirm` handlers in `app-bot/src/main/kotlin/com/example/bot/routes/BookingA3Routes.kt:70-430`, registered but shadowed by the secured branch for those conflicting methods;
- polling entry `app-bot/src/main/kotlin/com/example/bot/polling/PollingMain.kt:44-55` relative to Docker/Gradle launcher;
- secondary `core-security/src/main/kotlin/com/example/bot/security/Security.kt:11-38` role/access model (`USER`, `ADMIN`) relative to canonical `core-data` RBAC.

## 9. Existing docs reconciliation

Это классификация старых документов, не product statuses из основного enum.

| Document | Reconciliation status | Причина |
|---|---|---|
| `README.md` | `CURRENT_BUT_PARTIAL` | Полезный engineering/API overview и описание static Mini App, но не canonical product contract и не раскрывает все wiring conflicts. |
| `AGENTS.md` | `CONFLICTS_WITH_SOURCE` | Действующая repository instruction, не historical document. `AGENTS.md:9,12,14,16-18,20` добавляет или иначе формулирует product promises, которых `CONCEPT_SOURCE.md` не устанавливает полностью; precedence остаётся `DEC-026`. Файл не изменяется и не superseded proposed governance. |
| `CONTRIBUTING.md` | `CURRENT_AND_COMPATIBLE` | Действующая engineering policy по repositories, dependency verification/version pinning и supply chain (`CONTRIBUTING.md:3-43`); product conflict не найден, runtime capability она не доказывает. |
| `README_pilot_QR.md` | `HISTORICAL` | Pilot-era QR entry; не описывает текущий multi-route state. |
| `docs/README_pilot_QR.md` | `HISTORICAL` | Дублирует pilot контекст. |
| `docs/CHECKLIST_pilot_QR.md` | `HISTORICAL` | Point-in-time release checklist. |
| `miniapp/README.md` | `CONFLICTS_WITH_CODE` | Описывает React dev/build flow, тогда как production Docker не запускает frontend build и `/app` закреплён static test. |
| `docs/RBAC.md` | `CURRENT_BUT_PARTIAL` | Совместим с RBAC primitives, но canonical role catalogue уже не покрывает source roles. |
| `docs/SEC02_LOG_AUDIT.md` | `CURRENT_BUT_PARTIAL` | Актуален для log/audit hardening, но не покрывает product audit register целиком. |
| `docs/WEBHOOK_SECURITY.md` | `CURRENT_AND_COMPATIBLE` | Соответствует wired webhook guard/ingress; остаётся operational reference. |
| `docs/alerts.md` | `CURRENT_BUT_PARTIAL` | Operational alert reference, не product analytics/communications contract. |
| `docs/audit_p25_notes.md` | `HISTORICAL` | Старый audit snapshot; отдельные выводы, включая finance availability, больше не совпадают с code. |
| `docs/concept_gap_review.md` | `OVERLAPS_NEW_SYSTEM` | Предыдущая gap review без нынешней полной ID traceability и exact runtime baseline. |
| `docs/dr.md` | `CURRENT_BUT_PARTIAL` | Disaster-recovery reference; не доказывает source degraded product UX. |
| `docs/error-registry.md` | `CURRENT_AND_COMPATIBLE` | Engineering error reference; не продуктовая спецификация. |
| `docs/headers-and-cache.md` | `CURRENT_AND_COMPATIBLE` | Совместим с current HTTP/static behavior. |
| `docs/invariants.md` | `CURRENT_BUT_PARTIAL` | Важные engineering invariants, но не полная нормализация source и часть product invariants не enforced end-to-end. |
| `docs/music.md` | `CURRENT_BUT_PARTIAL` | Полезен для music backend; содержит transport/history assumptions, которые нельзя считать canonical product truth. |
| `docs/observability-slo.md` | `CURRENT_AND_COMPATIBLE` | Operational SLO reference вне product priority. |
| `docs/observability.md` | `CURRENT_AND_COMPATIBLE` | Telemetry reference, совместимый с wiring. |
| `docs/ops/degraded-mode-sop.md` | `CURRENT_BUT_PARTIAL` | SOP полезен как manual procedure, но значительная часть заявленных fallbacks не wired. |
| `docs/ops/ingress.md` | `CURRENT_AND_COMPATIBLE` | Соответствует DB webhook ingress path. |
| `docs/ops/release-rollback.md` | `CURRENT_AND_COMPATIBLE` | Operational process, не product availability evidence. |
| `docs/ops/secrets-rotation.md` | `CURRENT_AND_COMPATIBLE` | Operational security reference. |
| `docs/p2.4-discovery-bot-fallbacks.md` | `OVERLAPS_NEW_SYSTEM` | Полезная discovery/history; current source и runtime audit имеют более широкий scope. |
| `docs/privacy.md` | `CURRENT_BUT_PARTIAL` | Privacy primitives есть, но Guest Mode/AI policy пока только target. |
| `docs/qr-rotation.md` | `CURRENT_BUT_PARTIAL` | Описывает rotation отдельных QR codecs, не единый Night Pass. |
| `docs/runtime-db-resiliency.md` | `CURRENT_AND_COMPATIBLE` | DB operational reference. |
| `docs/runtime-security.md` | `CURRENT_BUT_PARTIAL` | Security hardening в основном wired; query-string initData остаётся конфликтом guardrail. |
| `docs/security.md` | `CURRENT_BUT_PARTIAL` | Обзор безопасности, но не полная product security baseline. |
| `docs/supply-chain.md` | `CURRENT_AND_COMPATIBLE` | Build/dependency reference вне product spec. |
| `reports/00_quality_gates.md` | `HISTORICAL` | Point-in-time audit artifact. |
| `reports/00_repo_map.md` | `HISTORICAL` | Repository snapshot, не canonical current inventory. |
| `reports/00_risks_first_look.md` | `HISTORICAL` | Point-in-time risks. |
| `reports/01_block_01_rbac.md` | `HISTORICAL` | Block audit superseded by current baseline. |
| `reports/02_block_02_calendar.md` | `HISTORICAL` | Block audit superseded; adapter/wiring assessed here. |
| `reports/03_block_03_club_showcase.md` | `HISTORICAL` | Block audit superseded. |
| `reports/04_block_04_booking_flow.md` | `HISTORICAL` | Does not replace current duplicate-route finding. |
| `reports/05_block_05_miniapp_map.md` | `HISTORICAL` | Does not represent canonical static `/app` baseline. |
| `reports/06_block_06_entry_guestlists.md` | `HISTORICAL` | Block audit superseded. |
| `reports/07_block_07_tables_ops.md` | `HISTORICAL` | Block audit superseded. |
| `reports/08_block_08_shift_finance.md` | `HISTORICAL` | Block audit superseded. |
| `reports/09_block_09_gamification.md` | `HISTORICAL` | Block audit superseded. |
| `reports/10_block_10_support.md` | `HISTORICAL` | Block audit superseded. |
| `reports/11_block_11_music_dj.md` | `HISTORICAL` | Block audit superseded. |
| `reports/12_block_12_comms.md` | `HISTORICAL` | Campaign code existence must not be mistaken for wiring. |
| `reports/13_block_13_analytics.md` | `HISTORICAL` | Block audit superseded. |
| `reports/14_block_14_ops_playbook.md` | `HISTORICAL` | Point-in-time procedures assessment. |
| `reports/15_block_15_admin_scaling.md` | `HISTORICAL` | CRUD fragments do not constitute current end-to-end wizard. |
| `reports/16_block_16_failure_modes.md` | `HISTORICAL` | Point-in-time failure-mode audit. |
| `reports/17_block_17_security_spec.md` | `HISTORICAL` | Security block snapshot; current issues recorded here. |
| `reports/Q1_security_deep_review.md` | `HISTORICAL` | Point-in-time specialist audit. |
| `reports/Q2_arch_clean_senior_review.md` | `HISTORICAL` | Point-in-time architecture review. |
| `reports/Q3_ci_detekt_clean.md` | `HISTORICAL` | CI snapshot, not current product state. |
| `reports/Q4_performance_scalability.md` | `HISTORICAL` | Point-in-time quality review. |
| `reports/Q5_db_schema_integrity.md` | `HISTORICAL` | Schema audit snapshot. |
| `reports/Q6_telegram_surface_review.md` | `HISTORICAL` | Telegram surface snapshot predating this product baseline. |
| `reports/Q7_concurrency_consistency.md` | `HISTORICAL` | Concurrency snapshot; does not resolve duplicate booking route. |
| `reports/Q8_observability_slo.md` | `HISTORICAL` | Point-in-time telemetry review. |
| `reports/Q9_tests_quality_plan.md` | `HISTORICAL` | Test plan, not execution/product evidence. |
| `reports/Q10_privacy_data_governance.md` | `HISTORICAL` | Privacy audit snapshot. |
| `reports/Q11_payments_audit.md` | `HISTORICAL` | Payment code audit; current routes remain unwired. |
| `reports/Q12_deploy_ops_readiness.md` | `HISTORICAL` | Deployment readiness snapshot; no deployment checked in this task. |

## 10. Documentation migration proposal

Статус предложения: `DECISION_REQUIRED`.

- После review сделать `PRODUCT_SPEC.md` canonical target, `AS_BUILT.md` canonical dated implementation snapshot, `CONCEPT_CODE_GAP.md` canonical traceability, `OPEN_DECISIONS.md` decision queue и `PRODUCT_ROADMAP.md` sequencing view.
- `CONCEPT_SOURCE.md` оставить immutable source of intent.
- `AGENTS.md` и `CONTRIBUTING.md` оставить current repository instructions; proposed product governance их не supersede. `README.md`, `docs/RBAC.md`, security/ops/runbook документы оставить granular engineering references и добавить позже backlinks на product requirement IDs.
- Pilot/readiness/reports оставить historical и позднее переместить в явно названный archive без удаления audit history.
- `docs/concept_gap_review.md`, `docs/audit_p25_notes.md` и block reports не использовать как current status после принятия новой системы; добавить banner/cross-link в отдельной docs migration задаче.
- Не архивировать/редактировать старые документы до отдельного решения и scope-authorized изменения.

<a id="owner-cabinet-config-local"></a>
## Локальная дельта кабинета владельца, 2026-11-07

`CLB-owner-cabinet-config`, base `019793d187cf5e95672308bf2d696e73cf376677`,
ветка `codex/owner-cabinet-config`: локальный source candidate, не новый runtime
snapshot. Цепочка зон: `ClientLayoutRoutes` → `ClubLayoutOperations`/
`ClubLayoutZones` → существующие `hall_zones`/`hall_tables`. Цепочка финансов и
модулей: `ClientOnboardingRoutes` → `JdbcClientOnboardingRepository` →
`ClubFinanceOperations`/`ClubModuleSettingsOperations` → канонические финансовые
таблицы и `club_gamification_settings`. V074 добавляет только версии и exact grants;
нового хранилища финансовых/модульных данных нет.

`ClientAccess`/`ClubProfile`/`ClubSetup` открывают `ClubLayout`/`ClubZones`,
`ClubFinance` и `ClubModules` в клиентском контексте. Legacy admin API не являются
путём авторизации. Общий hook конфигурации и layout adapter не принимают старые
ответы после отзыва полномочий; неизвестные команды сохраняют intent/key.
Caddy пропускает только точные owner configuration PATCH paths; это transport,
а не выдача прав. Границы, инвентаризация, команды и результаты проверок —
[owner-cabinet-config](../ops/owner-cabinet-config.md) и
[checkpoint](../ops/PROJECT_STATUS.md). Deploy и реальные данные не затрагивались.

<a id="owner-team-local"></a>
## Локальная дельта команды клуба, 2026-11-08

`CLB-owner-team`, base `81c2822e6a3d6d53e863e106d4a34cf24720ac8a`, worktree
`/private/tmp/clb-owner-team-worktree-20261108`, ветка `codex/clb-owner-team-20261108`.
Это локальный source/packaged-test candidate, не новый deployed snapshot.
Authority — прямое принятие [§29.16 PRODUCT_SPEC](PRODUCT_SPEC.md#owner-team-contract)
и [staff-контракта](../ops/owner-team-contract.md).

| Цепочка | Bounded evidence | Фактическая граница |
|---|---|---|
| Owner API | `app-bot/src/main/kotlin/com/example/bot/routes/ClientOnboardingRoutes.kt:91-94`, `clientApplicationEndpoints`; `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/ClubTeamOperations.kt:9-74`, `get/update/receipt` | GET/POST team в существующем защищённом client namespace; owner = immutable creator + exact read/team.manage, не legacy role |
| Authority и revoke | `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/ClubStaffAccess.kt:33-220`, `owner/protectTarget/replace/platformRevoke`; `OnboardingSql.kt`, `requireClubGrant` | Fresh DB grants, shared client lock, явные fixed packages, защита владельцев, platform revoke без обходного staff restore |
| Invitation | `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/StaffInvitationOperations.kt:12-255`, `issue/recipient/claim/ownerAction/confirm`; `InvitationOperations.kt`, staff-purpose dispatch | Hash-only secret, один кандидат, семь суток, отдельное owner confirmation, атомарные grants/command/audit; старые ссылки до disable не возвращают доступ |
| Persistence | `core-data/src/main/resources/db/migration/{h2,postgresql}/V075__client_club_staff.sql` | Existing invitations/grants/commands/audit; role/version metadata в client_club_staff, invitation-purpose/FKs, team_version; bounded unique-creator bootstrap без revival tombstones |
| UI | `miniapp/src/modules/client/ClientAccess.tsx:65-75,375-455,520-710`; `ClubTeam.tsx`, `TeamEditor`; `ClubSetup.tsx:740-770` | Команда в выбранном клубе, одноразовая ссылка, code/confirmation, role preview/reason, disable/fresh invitation; saved summary без требования обязательной команды |
| Authorization regression | `ClubOnboardingOperations.kt`, profile `get`; `JdbcClientOnboardingRepository.kt`, read transaction policy; `ClientOnboardingPostgresIT.kt`, `profile read waiting on client lock` | Profile GET не авторизует из RR snapshot до committed revoke; frontend authority epochs не возвращают старые permissions |

Production registration переиспользует существующий `clientOnboardingRoutes`/server-selected
platform connection; нет параллельного auth service, bot registry, role catalogue или
операционной выдачи. Roles metadata не авторизуют endpoints. Финансовые и module grants
дают только существующие configuration APIs. Публикация/guest cutover, деньги/смены,
QR/check-in, rewards/contests/music и Managed Bots этим кандидатом не запускаются.

Точные итоговые команды, results, final bytes, self-review findings и unverified —
[handoff](../ops/owner-team.md) и его manifest/evidence. Реальный Telegram WebView,
физический iPhone, hosted CI и stage/prod отдельно не проверялись.

<a id="owner-manager-local"></a>
## Локальная дельта управления и подготовки, 2026-11-09

Новая задача `CLB-owner-manager-ux`, registered worktree
`/private/tmp/clb-owner-manager-ux-20261109`, ветка
`codex/owner-manager-ux-20261109`, base/fetched `origin/main`
`16761e43887036688028358524847db1af0e5326` (merged PR #566).
`PROJECT_IDENTITY_OK`; active repo/task instructions clubs_bot, active foreign = 0.
Ни main baseline, ни сообщение пользователя об успешном прежнем staging deploy
не доказывают runtime этой новой локальной дельты. Ниже — source wiring candidate;
фактические checks/screenshots/review/непроверенное — в
[итоговом handoff](../ops/owner-manager-ux.md) и [checkpoint](../ops/PROJECT_STATUS.md).

Authority — [принятое решение 2026-11-09](PRODUCT_SPEC.md#owner-manager-model) и
[контракт](../ops/owner-manager-contract.md). Прежний staff-контракт сохранён.

| Цепочка | Bounded source evidence | Фактический предел |
|---|---|---|
| Client entry → кабинет | `miniapp/src/modules/client/ClientAccess.tsx:33–89,244–271,360–370,459–491`, `Screen`/`savedScreen`/`preparation-choice`/`ClubCabinet`; `miniapp/src/modules/client/ClubCabinet.tsx:33–108,110–190,200–273,303–341,415–441`, `Cabinet`/`Settings`/`NextNight` | В existing client routes добавлены overview/settings/readiness/choice. Владелец видит контроль и отдельный вход в настройки; сотрудник — разрешённую конфигурацию. `ClubSetup` сохранён отдельной диагностикой, не главной страницей |
| Preparation API → repository | `app-bot/src/main/kotlin/com/example/bot/routes/ClientOnboardingRoutes.kt:92–93`, GET/PATCH `/api/client/clubs/{id}/preparation`; `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/JdbcClientOnboardingRepository.kt:31–41,74,222–223,255–259`, `CLUB_PREPARATION_GET/UPDATE`/`replay`; `Caddyfile:24–29`, exact PATCH allowlist | Existing verified client identity/error envelope/command adapter; transport path не выдаёт permissions. Все reads используют fresh client lock, без RR authorization snapshot |
| Process → persistence → response | `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/ClubPreparationOperations.kt:15–108,110–173,206–251`, `get/update/transition/save/receipt`; `core-data/src/main/resources/db/migration/{h2,postgresql}/V076__club_preparation.sql:1–28`, `client_club_preparation` | Шесть сохраняемых состояний, task version, client/club/member/invitation FKs, reason, submitted configuration hash. Команда/audit/transition в прежней transaction; task record не хранит grants |
| Делегирование → Telegram → confirm | `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/ClubPreparationOperations.kt:98–108,175–204,274–297`, `invite/confirmed/assignedActive`; `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/StaffInvitationOperations.kt:262–264`, `confirm` → `ClubPreparationOperations.confirmed`; `miniapp/src/modules/client/ClubPreparation.tsx:36–160,267–389`, `Preparation` | Только полный existing CLUB_ADMIN через прежний two-step staff flow. После confirm атомарно привязывается совпадающий pending task; текущие membership/grants/staff admission проверяются заново. Старый assignee после disable/re-admission не получает task authority автоматически |
| Review и конфликты | `core-data/src/main/kotlin/com/example/bot/data/client/onboarding/ClubPreparationOperations.kt:80–95,142–170,262–297,333–350`, `configuration/changed/transition/receipt`; `miniapp/src/modules/client/ClubPreparation.tsx:123–145,406–504`, `run`/accept/return/unassign; `miniapp/src/modules/client/configuration.hooks.ts:53–81,108–131`, `authorityFields` | Submitted config digest сверяется с сохранёнными versions профиля/календаря/заловых layouts/booking rules/finance/modules. Текущие изменения требуют повторной передачи; accept/return доступны creator authority, return сохраняет причину. Unassign не меняет staff grants |
| Calendar UI → existing calendar API | `miniapp/src/modules/client/ClubCalendar.tsx:36–152,162–300,447–510`, `areas`/`CalendarPreview`/`ClubCalendarSession`; `miniapp/src/modules/client/CalendarRulesEditor.tsx:24–130,287–369`, `NightHours`/`CalendarRulesEditor`; `miniapp/src/modules/client/calendar.ts:261–387,406–447`, `wallTimeOptions/calendarPlan` | Default upcoming, weekly и special dates; реальные даты открытия/закрытия, preview/confirm перед отдельными save и materialize. Бизнес-дата, IANA TZ, exception > holiday > weekly и backend protected-data checks не менялись |
| DST boundary | `miniapp/src/modules/client/calendar.ts:261–387,406–447`, `wallTimeOptions/calendarPlan`; `miniapp/src/modules/client/ClubCalendar.tsx:554–608,646–668`, overlap choice/gap confirmation; `core-domain/src/main/kotlin/com/example/bot/time/CalendarRulePreview.kt:154–176`, `CalendarWindow.resolve` | Новый UI останавливает gap и просит изменить часы, overlap требует явного выбора первого canonical вхождения. Выбор второго вхождения current backend contract не поддерживает; UI не обещает его. Серверный resolver и старые callers не изменены |

Это не nine-role RBAC migration: technical ENTRY_MANAGER/MANAGER/CLUB_ADMIN,
legacy assignments и packages сохраняются. Новый target catalogue принят отдельно
и не превращает configuration permissions в QR/check-in/деньги/сеть. Network manager
cabinet, network grants и GLOBAL authority не добавлены; метрики/отчёты без
подтверждённого источника показывают отсутствие данных. Состояние подготовки не
смешивается с публичностью и не авторизует guest booking.

Local source и disposable tests не подтверждают real Telegram WebView/iPhone,
hosted CI, live migrations, stage/prod или guest cutover. Публикация и deploy не
разрешены; immutable concept, реальные данные и другие проекты не затронуты.


### OWNER_MANAGER_UX — локальная P2-дельта, 2026-11-09

После внешнего review 69-path candidate исправлены cross-request revocation fence
и DST business-date lookback. `ClubCabinet` теперь владеет request scope
(`clubRequestScope.tsx`), `useRemote/useCommand` проверяют scope/lifetime до late
callbacks, а `onboardingRequest.isCurrent` — до глобального authority-события.
Закрытый клуб очищается целиком; explicit retry требует нового profile GET.
`calendarPlan` проверяет club today−3…today+55 и dated rules в lookback, включая
opening/closing текущего дня от прежней business date. Backend resolver, permissions,
V076 и server frozen/dependency safeguards не менялись. Это local source/package
candidate, не runtime rollout и не новый accepted permission contract.
[Exact delta, RED/GREEN evidence и review boundary](../ops/owner-manager-p2-fix.md).


## Локальная календарная P2-дельта OWNER_MANAGER_UX — 2026-11-09

Существующий кандидат на base `16761e43887036688028358524847db1af0e5326`, worktree
`/private/tmp/clb-owner-manager-ux-20261109`, без публикации/развёртывания. После
внешнего review78-path snapshot calendar planner учитывает полный finite server
candidate set: horizon−3…+55, previous/new dated rules, explicit changed/remove keys
и все stored dates (включая отменённые, скрытые за preview8). Для этого GET `/calendar`
additive возвращает `reconciliation:{businessDate,storedDates}` под прежней authority/
client lock; optional PATCH `reconciliationDate` отвергает stale clubday до apply
существующим `version_conflict`. Нет новой persistence/grants/ролей.

DST approval связан с rules/affected dates/instants/TZ/version/day/operation ID;
source change синхронно очищает approval ref, dispatch пересчитывает план, unknown
retry не переносит consent. Более высокая calendar version допускает только replay
старого receipt/conflict; иные same-version расхождения блокируют retry, сохраняя
original body/key. Partial legacy hours и expiry (включая full-day Apia gap) согласованы
с прежним resolver/V067, без дополнительного поля closing-day override.

Local evidence: Vitest448/448, browser70/70, packaged10/10, H2/Ktor8/8,
full JVM1503 passed/1 skipped, PostgreSQL145/145, affected lint/static и package checks.
Это snapshot локального wiring и evidence, не product reprioritization, publication
approval или runtime proof. [Дельта и ограничения](../ops/owner-manager-calendar-fix.md).


## Локальная unknown recovery дельта OWNER_MANAGER_UX — 2026-11-09

Тот же unpublished worktree/base `16761e43887036688028358524847db1af0e5326`.
POST `/api/client/clubs/{id}/calendar/commands/resolve` — business read с original
body/Idempotency-Key header, shared fresh Telegram guard и current read+calendar.write
authority. Existing client_commands receipt/reference используется без миграций:
completed возвращает confirmed committed outcome и current authorized calendar;
actor busy → indeterminate; отсутствие под serialization lock → только
not_committed_at_snapshot, без execute/new command/audit/config writes.

UI read-only resolution отделён от guarded immutable-body retry. Retry рассчитывает
DST от fresh refs/body, а не React render; A→B→A не восстанавливает consent. Scoped
calendar option сохраняет unknown/body/key при retry4xx/409 или непринятом retry
payload до read-only completion/safe monotonic obsolete proof. Current view не
выдаётся за historical JSON, отсутствие не означает отмену delayed original.

Local checks: Vitest461/461, mobile84/84, packaged12/12 (реальный no-op lost response),
new Ktor/H2 recovery8/8, full JVM1511 passed/1 skipped, PostgreSQL153/153,
affected lint/static/package checks. Grants, 9-role target, preparation, V076,
calendar/DST resolver и protected context cleanup прежние. Это local wiring/evidence,
не production rollout/approval. [Handoff/границы](../ops/owner-manager-unknown-recovery-fix.md).
