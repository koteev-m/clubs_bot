package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.SQLException
import java.time.Clock
import javax.sql.DataSource

/**
 * Every mutation, command result, and audit event uses one connection and transaction.
 * The actor row serializes idempotency; the client row serializes all authority/lifecycle changes.
 */
class JdbcClientOnboardingRepository(
    private val dataSource: DataSource,
    private val configuredOwnerId: Long?,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val phoneCipher: com.example.bot.data.privacy.PhoneCipher? = null,
    private val publishedGuestClubId: Long? = null,
    private val publishedGuestClubIds: Set<Long> = setOfNotNull(publishedGuestClubId),
) : ClientOnboardingRepository,
    StaffCardRepository by JdbcStaffCards(dataSource, configuredOwnerId, clock, dispatcher),
    ClubStaffTaskRepository by JdbcClubStaffTaskRepository(dataSource, clock, dispatcher) {
    override suspend fun read(
        actor: OnboardingActor,
        operation: OnboardingRead,
        resourceId: Long?,
        body: JsonObject,
    ): JsonObject =
        withContext(dispatcher) {
            validateActor(actor)
            transaction(
                beforeCommit = {
                    if (it.usedTargetIdentity ||
                        actor.workSession != null
                    ) {
                        it.requireWorkingIdentity(actor, clock.instant())
                    }
                },
                readOnly =
                    operation !in
                        setOf(
                            OnboardingRead.CONFIG_TEMPLATES,
                            OnboardingRead.CLUB_MANAGERS_GET,
                            OnboardingRead.MANAGER_INVITATION_RESOLVE,
                            OnboardingRead.MANAGER_INVITATION_STATUS,
                            OnboardingRead.CLUB_PROFILE_GET,
                            OnboardingRead.CLUB_BUSINESS_OVERVIEW,
                            OnboardingRead.CLUB_OPERATIONS_GET,
                            OnboardingRead.STAFF_NOTICE_SETTINGS_GET,
                            OnboardingRead.STAFF_NOTICE_OPEN,
                            OnboardingRead.CLUB_DEPOSIT_CONFIG_GET,
                            OnboardingRead.CLUB_FINANCIAL_REPORTS,
                            OnboardingRead.CLUB_FINANCIAL_REPORT_PERIOD,
                            OnboardingRead.CLUB_CLOSED_SHIFT_REPORT,
                            OnboardingRead.CLUB_FINANCIAL_SHIFT,
                            OnboardingRead.CLUB_REPORT_ACCESS_GET,
                            OnboardingRead.CLOSED_CORRECTION_ACCESS_GET,
                            OnboardingRead.CLUB_TEAM_GET,
                            OnboardingRead.CLUB_PREPARATION_GET,
                            OnboardingRead.INVITATION_RESOLVE,
                            OnboardingRead.INVITATION_STATUS,
                            OnboardingRead.CLUB_LAYOUT_GET,
                            OnboardingRead.CLUB_FINANCE_GET,
                            OnboardingRead.CLUB_MODULE_SETTINGS_GET,
                            OnboardingRead.CLUB_PLAN_GET,
                            OnboardingRead.CLUB_CALENDAR_GET,
                            OnboardingRead.CLUB_CALENDAR_COMMAND_RESOLVE,
                            OnboardingRead.CLUB_NIGHT_EVENT_CANDIDATE,
                            OnboardingRead.CLUB_BOOKING_RULES_GET,
                            OnboardingRead.CLUB_BOOKING_PREVIEW_GET,
                        ),
            ) { sql ->
                val snapshotAt = if (operation == OnboardingRead.CLUB_TABLE_AVAILABILITY_GET) clock.instant() else null
                val session =
                    OnboardingSession(
                        sql,
                        actor,
                        sql.user(actor.telegramUserId)?.long("id"),
                        configuredOwnerId,
                        clock,
                        phoneCipher = phoneCipher,
                        publishedGuestClubIds = publishedGuestClubIds,
                    )
                val invitations = InvitationOperations(session)
                val applications = ApplicationOperations(session)
                val clients = ClientAccessOperations(session)
                when (operation) {
                    OnboardingRead.CLUB_MANAGERS_GET -> ClubManagers(session).roster(required(resourceId))
                    OnboardingRead.MANAGER_INVITATION_STATUS -> ClubManagers(session).status(required(resourceId))
                    OnboardingRead.MANAGER_INVITATION_RESOLVE -> ClubManagers(session).resolve(body)
                    OnboardingRead.INVITATION_RESOLVE -> invitations.resolve(body)
                    OnboardingRead.INVITATION_STATUS -> invitations.get(required(resourceId), platform = false)
                    OnboardingRead.CONFIG_TEMPLATES -> ClubTemplates(session, required(resourceId)).library()
                    OnboardingRead.CLIENT_ONBOARDING -> clients.onboarding(required(resourceId))
                    OnboardingRead.CLIENT_APPLICATION_SEARCH ->
                        applications.search(
                            required(resourceId),
                            platform = false,
                            body,
                        )
                    OnboardingRead.CLIENT_APPLICATION_GET -> applications.get(required(resourceId), platform = false)
                    OnboardingRead.CLUB_PREPARATION_GET -> ClubPreparationOperations(session).get(required(resourceId))
                    OnboardingRead.CLUB_TEAM_GET -> ClubTeamOperations(session).get(required(resourceId))
                    OnboardingRead.CLUB_PROFILE_GET -> clubProfile(session, required(resourceId))
                    OnboardingRead.CLUB_BOOKING_RULES_GET ->
                        ClubBookingRulesOperations(session).get(required(resourceId))
                    OnboardingRead.CLUB_BOOKING_PREVIEW_GET -> ClubBookingPreview(session).get(required(resourceId))
                    OnboardingRead.CLUB_TABLE_AVAILABILITY_GET ->
                        ClubTableAvailability(session).get(
                            required(resourceId),
                            body.id("nightId"),
                            body.id("hallId"),
                            checkNotNull(snapshotAt),
                        )
                    OnboardingRead.CLUB_CALENDAR_GET -> ClubCalendarOperations(session).get(required(resourceId))
                    OnboardingRead.CLUB_CALENDAR_COMMAND_RESOLVE ->
                        resolveCalendarCommand(session, required(resourceId), body)
                    OnboardingRead.CLUB_NIGHT_EVENT_CANDIDATE ->
                        ClubNightEventLinks(
                            session,
                        ).classify(required(resourceId))
                    OnboardingRead.CLUB_MODULE_SETTINGS_GET ->
                        ClubModuleSettingsOperations(
                            session,
                        ).get(required(resourceId))
                    OnboardingRead.CLUB_FINANCE_GET -> ClubFinanceOperations(session).get(required(resourceId))
                    OnboardingRead.CLUB_LAYOUT_GET -> ClubLayoutOperations(session).get(required(resourceId))
                    OnboardingRead.CLUB_PLAN_GET -> ClubLayoutOperations(session).plan(required(resourceId), body)
                    OnboardingRead.PLATFORM_INVITATION_GET -> invitations.get(required(resourceId), platform = true)
                    OnboardingRead.PLATFORM_CLIENT_SEARCH -> clients.search(body)
                    OnboardingRead.PLATFORM_CLUB_SEARCH -> clients.searchClubs(body)
                    OnboardingRead.PLATFORM_SUMMARY -> clients.platformSummary()
                    OnboardingRead.CLUB_BUSINESS_OVERVIEW -> BusinessOverview(session).get(required(resourceId))
                    OnboardingRead.PROMOTER_GUEST_LIST_GET ->
                        PromoterGuestLists(
                            session,
                            required(resourceId),
                        ).read(body)
                    OnboardingRead.PROMOTER_WORKSPACE_GET -> PromoterWorkspace(session, required(resourceId)).get(body)
                    OnboardingRead.PROMOTER_ANALYTICS_GET -> PromoterAnalytics(session, required(resourceId)).read(body)
                    OnboardingRead.CLUB_OPERATIONS_GET -> ClubNightDesk(session, required(resourceId)).read(body)
                    OnboardingRead.STAFF_NOTICE_SETTINGS_GET ->
                        StaffNoticeSettings(
                            session,
                            required(resourceId),
                        ).read()
                    OnboardingRead.STAFF_NOTICE_OPEN -> session.openStaffNotice(body)
                    OnboardingRead.CLUB_DEPOSIT_CONFIG_GET ->
                        ClubDepositConfiguration(session, required(resourceId)).get(includeInactive = true)
                    OnboardingRead.CLUB_OPERATING_REPORTS ->
                        ClubExportKind.OPERATIONS.preview(session, required(resourceId), body)
                    OnboardingRead.CLUB_FINANCIAL_REPORTS ->
                        ClubOperationalReports(
                            session,
                            required(resourceId),
                        ).financial()
                    OnboardingRead.CLUB_FINANCIAL_REPORT_PERIOD ->
                        ClubExportKind.FINANCE_PERIOD.preview(session, required(resourceId), body)
                    OnboardingRead.CLUB_CLOSED_SHIFT_REPORT ->
                        ClubExportKind.FINANCE_SHIFT.preview(session, required(resourceId), body)
                    OnboardingRead.CLOSED_CORRECTION_ACCESS_GET ->
                        ClubReportAccess(session, required(resourceId), corrections = true).list()
                    OnboardingRead.CLUB_FINANCIAL_SHIFT ->
                        ClubFinancialShift(session, required(resourceId)).read(body)
                    OnboardingRead.CLUB_REPORT_ACCESS_GET -> ClubReportAccess(session, required(resourceId)).list()
                    OnboardingRead.PLATFORM_CLIENT_GET -> clients.get(required(resourceId))
                    OnboardingRead.PLATFORM_APPLICATION_SEARCH -> applications.search(null, platform = true, body)
                    OnboardingRead.PLATFORM_APPLICATION_GET -> applications.get(required(resourceId), platform = true)
                }
            }
        }

    override suspend fun exportReport(
        actor: OnboardingActor,
        clubId: Long,
        kind: ClubExportKind,
        body: JsonObject,
    ): ClubExportFile =
        withContext(dispatcher) {
            validateActor(actor)
            transaction(
                readOnly = false,
                beforeCommit = {
                    if (it.usedTargetIdentity || actor.workSession != null) {
                        it.requireWorkingIdentity(actor, clock.instant())
                    }
                },
            ) { sql ->
                val session =
                    OnboardingSession(sql, actor, sql.user(actor.telegramUserId)?.long("id"), configuredOwnerId, clock)
                kind.export(session, clubId, body)
            }
        }

    override suspend fun mutate(
        actor: OnboardingActor,
        operation: OnboardingMutation,
        resourceId: Long?,
        body: JsonObject,
        idempotencyKey: String,
    ): JsonObject =
        withContext(dispatcher) {
            validateActor(actor)
            if (!Regex("[A-Za-z0-9._:-]{8,128}").matches(idempotencyKey)) fail("validation_error")
            val requestHash = commandRequestHash(operation, resourceId, body)
            val keyHash = digest(idempotencyKey)
            val mutationContext = currentCoroutineContext()
            val memberMutation =
                operation == OnboardingMutation.MEMBER_REVOKE || operation == OnboardingMutation.MEMBER_RESTORE
            var attempt = 0
            while (true) {
                try {
                    return@withContext transaction(
                        readOnly = false,
                        beforeCommit = {
                            if (memberMutation ||
                                operation.requiresFreshStaffAuthorization
                            ) {
                                mutationContext.ensureActive()
                            }
                            it.invitationDeadline?.let { until ->
                                if (!clock.instant().isBefore(until)) fail("invalid_transition")
                            }
                            it.workingNightDeadline?.let { until ->
                                if (!clock.instant().isBefore(until)) fail("invalid_transition")
                            }
                            if (it.usedTargetIdentity ||
                                actor.workSession != null ||
                                operation.requiresFreshStaffAuthorization
                            ) {
                                it.requireWorkingIdentity(
                                    actor,
                                    clock.instant(),
                                    lock = true,
                                    afterLock = clock::instant,
                                )
                            }
                            if (operation.requiresFreshStaffAuthorization) {
                                actor.requireFreshTelegramAuthorization(
                                    clock.instant(),
                                )
                            }
                        },
                    ) { sql ->
                        if (operation.requiresFreshStaffAuthorization) {
                            actor.requireFreshTelegramAuthorization(
                                clock.instant(),
                            )
                        }
                        val ownerOperation = operation in OWNER_OPERATIONS
                        if (ownerOperation && configuredOwnerId?.takeIf { it > 0 } != actor.telegramUserId) {
                            fail("forbidden")
                        }
                        val userId =
                            if (ownerOperation ||
                                operation in
                                setOf(
                                    OnboardingMutation.INVITATION_CLAIM,
                                    OnboardingMutation.MANAGER_INVITATION_CLAIM,
                                )
                            ) {
                                sql.provision(actor)
                            } else {
                                sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                            }
                        sql.lockActor(userId)
                        val session =
                            OnboardingSession(
                                sql,
                                actor,
                                userId,
                                configuredOwnerId,
                                clock,
                                keyHash,
                                phoneCipher,
                                publishedGuestClubIds,
                            )
                        val existing =
                            sql.row(
                                "SELECT * FROM client_commands WHERE actor_user_id=? AND " +
                                    "connection_key=? AND key_hash=?",
                                userId,
                                actor.connectionKey,
                                keyHash,
                            )
                        if (existing != null) {
                            if (operation == OnboardingMutation.CLUB_MANAGERS_UPDATE &&
                                body.string("action") == "access_set"
                            ) {
                                if (existing["request_hash"] != requestHash) fail("idempotency_conflict")
                                ClubManagers(session).accessReceipt(required(resourceId), body)
                            } else {
                                val current = replay(session, existing, ownerOperation, body)
                                if (existing["request_hash"] != requestHash) fail("idempotency_conflict")
                                current
                            }
                        } else {
                            if (operation == OnboardingMutation.CLUB_MANAGERS_UPDATE &&
                                body.string("action") == "confirm"
                            ) {
                                return@transaction ClubManagers(
                                    session,
                                ).confirm(required(resourceId), body, requestHash)
                            }
                            if (operation == OnboardingMutation.MANAGER_INVITATION_CLAIM) {
                                return@transaction ClubManagers(session).claim(required(resourceId), body, requestHash)
                            }
                            if (operation == OnboardingMutation.CLUB_MANAGERS_UPDATE &&
                                body.string("action") == "delegate"
                            ) {
                                return@transaction ClubManagers(
                                    session,
                                ).delegate(required(resourceId), body, requestHash)
                            }
                            if (operation == OnboardingMutation.CLUB_MANAGERS_UPDATE &&
                                body.string("action") == "access_set"
                            ) {
                                return@transaction ClubManagers(
                                    session,
                                ).changeAccess(required(resourceId), body, requestHash)
                            }
                            val result = execute(session, operation, resourceId, body)
                            sql.update(
                                "INSERT INTO client_commands(actor_user_id,connection_key," +
                                    "key_hash,request_hash,result_type,result_id,client_id,created_at) " +
                                    "VALUES (?,?,?,?,?,?,?,?)",
                                userId,
                                actor.connectionKey,
                                keyHash,
                                requestHash,
                                result.type,
                                result.id,
                                result.clientId,
                                session.now,
                            )
                            result.response
                        }
                    }
                } catch (failure: SQLException) {
                    if (failure.sqlState !in setOf("40001", "40P01") || attempt >= 2) throw failure
                    attempt++
                    delay(10L * attempt)
                }
            }
            @Suppress("UNREACHABLE_CODE")
            error("Unreachable transaction retry")
        }

    /** Read-only business resolution: absence never executes or cancels a delayed command. */
    private fun resolveCalendarCommand(
        session: OnboardingSession,
        clubId: Long,
        body: JsonObject,
    ): JsonObject {
        body.only(listOf("request", "key"))
        val request = body["request"] as? JsonObject ?: fail("validation_error")
        val key = body.string("key")?.takeIf { Regex("[A-Za-z0-9._:-]{8,128}").matches(it) } ?: fail("validation_error")
        val calendar = ClubCalendarOperations(session)
        val formation = calendarRequestFormsNights(request)
        val clientId = calendar.commandAccess(clubId, formation)
        val userId = session.userId ?: fail("not_found")
        // The client lock establishes fresh authority first. Unlike mutations,
        // resolution never waits for the actor lock, so this order cannot cycle.
        if (!session.sql.tryLockActor(userId)) {
            return buildJsonObject { put("status", "indeterminate") }
        }
        val existing =
            session.sql.row(
                "SELECT * FROM client_commands WHERE actor_user_id=? AND connection_key=? AND key_hash=?",
                userId,
                session.actor.connectionKey,
                digest(key),
            )
        if (existing != null) {
            val sameScope =
                existing["result_type"] in setOf("club_calendar", "club_night_formation") &&
                    existing.long("result_id") == clubId &&
                    existing.long("client_id") == clientId
            val expectedHash = commandRequestHash(OnboardingMutation.CLUB_CALENDAR_UPDATE, clubId, request)
            if (!sameScope || existing["request_hash"] != expectedHash) fail("idempotency_conflict")
        }
        return buildJsonObject {
            put("status", if (existing == null) "not_committed_at_snapshot" else "completed")
            // client_commands stores only the resource pointer, not historical JSON.
            put("calendar", calendar.receipt(clubId, formation))
        }
    }

    private fun clubProfile(
        session: OnboardingSession,
        clubId: Long,
    ): JsonObject {
        val profile = session.staffTaskProfile(clubId, ClubOnboardingOperations(session).get(clubId))
        val categories = StaffNoticeSettings(session, clubId).profileCategories()
        val view =
            if (categories.isEmpty()) {
                profile
            } else {
                JsonObject(
                    profile + (
                        "staffNoticeCategories" to
                            kotlinx.serialization.json.JsonArray(
                                categories.map(::JsonPrimitive),
                            )
                    ),
                )
            }
        return if (session.isPublishedWorkingClub(profile.id("clientId"), clubId)) {
            JsonObject(view + ("guestPublished" to JsonPrimitive(true)))
        } else {
            view
        }
    }

    private fun commandRequestHash(
        operation: OnboardingMutation,
        resourceId: Long?,
        body: JsonObject,
    ): String = digest(operation.name + ":" + resourceId + ":" + canonical(body).toString())

    private fun execute(
        session: OnboardingSession,
        operation: OnboardingMutation,
        resourceId: Long?,
        body: JsonObject,
    ): MutationResult {
        val invitations = InvitationOperations(session)
        val applications = ApplicationOperations(session)
        return when (operation) {
            OnboardingMutation.INVITATION_ISSUE -> invitations.issue(body)
            OnboardingMutation.INVITATION_CLAIM -> invitations.claim(required(resourceId), body)
            OnboardingMutation.INVITATION_CONFIRM, OnboardingMutation.INVITATION_REVOKE,
            OnboardingMutation.INVITATION_REISSUE,
            -> invitations.action(required(resourceId), operation, body)
            OnboardingMutation.MEMBER_REVOKE, OnboardingMutation.MEMBER_RESTORE ->
                ClientAccessOperations(session).change(required(resourceId), operation, body)
            OnboardingMutation.BUSINESS_OWNER_CONFIRM, OnboardingMutation.BUSINESS_CLUB_CONFIRM ->
                BusinessOwnership(session).confirm(
                    required(resourceId),
                    body,
                    operation == OnboardingMutation.BUSINESS_CLUB_CONFIRM,
                )
            OnboardingMutation.CLIENT_PROFILE_UPDATE -> NetworkProfile(session).update(required(resourceId), body)
            OnboardingMutation.CLIENT_LIMIT_UPDATE -> ClientLimitOperations(session).update(required(resourceId), body)
            OnboardingMutation.CLIENT_ARCHIVE, OnboardingMutation.CLIENT_RESTORE ->
                ClientLifecycleOperations(session).change(required(resourceId), operation, body)
            OnboardingMutation.CONFIG_SAVE -> ClubTemplates(session, required(resourceId)).save(body)
            OnboardingMutation.CONFIG_PUBLISH -> ClubTemplates(session, required(resourceId)).publish(body)
            OnboardingMutation.CONFIG_PREVIEW -> ClubTemplates(session, required(resourceId)).preview(body)
            OnboardingMutation.CONFIG_APPLY -> ClubTemplates(session, required(resourceId)).applyPreview(body)
            OnboardingMutation.CLUB_CREATE -> DirectClubOperations(session).create(required(resourceId), body)
            OnboardingMutation.CLUB_BOOKING_RULES_UPDATE ->
                ClubBookingRulesOperations(session).update(required(resourceId), body)
            OnboardingMutation.CLUB_CALENDAR_UPDATE ->
                ClubCalendarOperations(
                    session,
                ).update(required(resourceId), body)
            OnboardingMutation.CLUB_NIGHT_EVENT_LINK -> ClubNightEventLinks(session).link(required(resourceId), body)
            OnboardingMutation.CLUB_MODULE_SETTINGS_UPDATE ->
                ClubModuleSettingsOperations(session).update(required(resourceId), body)
            OnboardingMutation.CLUB_FINANCE_UPDATE -> ClubFinanceOperations(session).update(required(resourceId), body)
            OnboardingMutation.CLUB_FINANCIAL_SHIFT_UPDATE ->
                ClubFinancialShift(
                    session,
                    required(resourceId),
                ).mutate(body)
            OnboardingMutation.CLUB_ZONE_CREATE, OnboardingMutation.CLUB_ZONE_UPDATE,
            OnboardingMutation.CLUB_ZONE_REMOVE,
            OnboardingMutation.CLUB_HALL_CREATE, OnboardingMutation.CLUB_HALL_UPDATE,
            OnboardingMutation.CLUB_TABLE_CREATE, OnboardingMutation.CLUB_TABLE_BATCH_CREATE,
            OnboardingMutation.CLUB_TABLE_UPDATE,
            OnboardingMutation.CLUB_PLAN_UPLOAD, OnboardingMutation.CLUB_PLAN_REMOVE,
            -> ClubLayoutOperations(session).mutate(required(resourceId), operation, body)
            OnboardingMutation.APPLICATION_CREATE -> applications.create(required(resourceId), body)
            OnboardingMutation.APPLICATION_UPDATE -> applications.update(required(resourceId), body)
            OnboardingMutation.APPLICATION_CREATE_CLUB ->
                ClubOnboardingOperations(
                    session,
                ).create(required(resourceId), body)
            OnboardingMutation.CLUB_PREPARATION_UPDATE ->
                ClubPreparationOperations(
                    session,
                ).update(required(resourceId), body)
            OnboardingMutation.CLUB_MANAGERS_UPDATE -> ClubManagers(session).update(required(resourceId), body)
            OnboardingMutation.PROMOTER_GUEST_LIST_CHANGE ->
                PromoterGuestLists(
                    session,
                    required(resourceId),
                ).mutate(body)
            OnboardingMutation.PROMOTER_BOOKING_CREATE ->
                ClubNightDesk(
                    session,
                    required(resourceId),
                ).mutate(body, promoter = true)
            OnboardingMutation.CLUB_OPERATIONS_UPDATE -> ClubNightDesk(session, required(resourceId)).mutate(body)
            OnboardingMutation.STAFF_NOTICE_SETTINGS_UPDATE ->
                StaffNoticeSettings(
                    session,
                    required(resourceId),
                ).change(body)
            OnboardingMutation.CLUB_DEPOSIT_CONFIG_UPDATE ->
                ClubDepositConfiguration(
                    session,
                    required(resourceId),
                ).write(body)
            OnboardingMutation.CLOSED_CORRECTION_ACCESS_UPDATE ->
                ClubReportAccess(session, required(resourceId), corrections = true).change(body)
            OnboardingMutation.CLUB_REPORT_ACCESS_UPDATE -> ClubReportAccess(session, required(resourceId)).change(body)
            OnboardingMutation.CLUB_TEAM_UPDATE -> ClubTeamOperations(session).update(required(resourceId), body)
            OnboardingMutation.CLUB_PROFILE_UPDATE ->
                ClubOnboardingOperations(
                    session,
                ).update(required(resourceId), body)
            else -> applications.transition(required(resourceId), operation, body)
        }
    }

    private fun replay(
        session: OnboardingSession,
        command: DbRow,
        platform: Boolean,
        body: JsonObject,
    ): JsonObject {
        // Re-read under current authority; a lost response cannot restore access or leak a stored secret.
        session.client(command.long("client_id"), lock = true)
        return when (command["result_type"]) {
            "invitation" -> InvitationOperations(session).get(command.long("result_id"), platform)
            "application" -> ApplicationOperations(session).get(command.long("result_id"), platform)
            "client_profile" -> NetworkProfile(session).read(command.long("client_id"))
            "client_limit", "client_lifecycle" -> ClientAccessOperations(session).get(command.long("client_id"))
            "member" -> ClientAccessOperations(session).memberView(command.long("client_id"), command.long("result_id"))
            "config_revision", "config_preview", "config_create" ->
                ClubTemplates(session, command.long("client_id")).receipt(command, body)
            "club_create" -> ClubOnboardingOperations(session).replayCreate(command.long("result_id"))
            "club_profile" -> {
                val clubId = command.long("result_id")
                if (session.requireProfileEdit(clubId, body) != command.long("client_id")) fail("not_found")
                ClubOnboardingOperations(session).get(clubId)
            }
            "club_booking_rules" -> ClubBookingRulesOperations(session).get(command.long("result_id"), write = true)
            "club_calendar", "club_night_formation" ->
                ClubCalendarOperations(session).receipt(
                    command.long("result_id"),
                    formation = command["result_type"] == "club_night_formation",
                )
            "club_night_event_link" -> ClubNightEventLinks(session).receipt(command.long("result_id"))
            "club_module_settings" -> ClubModuleSettingsOperations(session).get(command.long("result_id"), write = true)
            "manager_claim" -> ClubManagers(session).status(command.long("result_id"))
            "manager_issue" -> ClubManagers(session).issueReceipt(command.long("result_id"))
            "manager_roster" -> ClubManagers(session).roster(command.long("result_id"))
            "staff_invitation" -> ClubTeamOperations(session).receipt(command.long("result_id"))
            "promoter_guest_list" -> {
                val id = command.long("result_id")
                val club = session.sql.row("SELECT club_id FROM guest_lists WHERE id=?", id) ?: fail("not_found")
                PromoterGuestLists(session, club.long("club_id")).receipt(command.long("client_id"), id)
            }
            "staff_notice_settings" -> StaffNoticeSettings(session, command.long("result_id")).read()
            "club_operations" -> {
                val id = command.long("result_id")
                val client = command.long("client_id")
                val record =
                    session.sql.row(
                        "SELECT club_id FROM client_table_operation_receipts WHERE client_id=? AND id=?",
                        client,
                        id,
                    ) ?: fail("not_found")
                ClubNightDesk(session, record.long("club_id")).receipt(client, id)
            }
            "club_deposit_config" ->
                ClubDepositConfiguration(
                    session,
                    command.long("result_id"),
                ).get(includeInactive = true)
            "closed_correction_grant" -> ClubReportAccess(session, command.long("result_id"), corrections = true).list()
            "club_report_grant" -> ClubReportAccess(session, command.long("result_id")).list()
            "club_team" -> ClubTeamOperations(session).get(command.long("result_id"))
            "club_preparation", "prep_invite", "prep_submit" ->
                ClubPreparationOperations(session).receipt(
                    command.long("result_id"),
                    command["result_type"] == "prep_submit",
                )
            "club_finance" -> ClubFinanceOperations(session).get(command.long("result_id"), write = true)
            "club_financial_interim" ->
                ClubFinancialShift.replayInterim(session, command.long("result_id"), command.long("client_id"))
            "club_financial_shift" ->
                ClubFinancialShift.replay(
                    session,
                    command.long("result_id"),
                    command.long("client_id"),
                )
            "club_layout" -> ClubLayoutOperations(session).get(command.long("result_id"), write = true)
            else -> error("Invalid stored command result")
        }
    }

    private fun <T> transaction(
        readOnly: Boolean,
        beforeCommit: (OnboardingSql) -> Unit = {},
        block: (OnboardingSql) -> T,
    ): T = dataSource.onboardingTransaction(readOnly, beforeCommit, block)

    private fun validateActor(actor: OnboardingActor) {
        if (actor.telegramUserId <= 0 || actor.connectionKey != "platform") fail("forbidden")
    }

    private fun required(id: Long?): Long = id?.takeIf { it > 0 } ?: fail("validation_error")

    private companion object {
        val OWNER_OPERATIONS =
            setOf(
                OnboardingMutation.CLIENT_LIMIT_UPDATE,
                OnboardingMutation.BUSINESS_OWNER_CONFIRM,
                OnboardingMutation.BUSINESS_CLUB_CONFIRM,
                OnboardingMutation.CLIENT_ARCHIVE,
                OnboardingMutation.CLIENT_RESTORE,
                OnboardingMutation.INVITATION_ISSUE,
                OnboardingMutation.INVITATION_CONFIRM,
                OnboardingMutation.INVITATION_REVOKE,
                OnboardingMutation.INVITATION_REISSUE,
                OnboardingMutation.MEMBER_REVOKE,
                OnboardingMutation.MEMBER_RESTORE,
                OnboardingMutation.APPLICATION_REVIEW,
                OnboardingMutation.APPLICATION_APPROVE,
                OnboardingMutation.APPLICATION_REJECT,
                OnboardingMutation.PLATFORM_APPLICATION_CANCEL,
            )
    }
}
