package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClientOnboardingRepository
import com.example.bot.data.client.onboarding.ClubExportKind
import com.example.bot.data.client.onboarding.ManagedClubBotPreview
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.OnboardingMutation
import com.example.bot.data.client.onboarding.OnboardingRead
import com.example.bot.data.client.onboarding.SHOWCASE_SOURCE_BYTES
import com.example.bot.data.client.onboarding.StaffCardRepository
import com.example.bot.data.client.onboarding.StaffTaskPhotoUpload
import com.example.bot.http.ErrorCodes
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.verifiedClientIdentity
import com.example.bot.plugins.withPlatformOnboardingAuth
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.plugins.requestsize.RequestSizeLimit
import io.ktor.server.plugins.requestsize.RequestTooLargeException
import io.ktor.server.plugins.requestsize.maxRequestSize
import io.ktor.server.request.receiveChannel
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.patch
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.utils.io.readRemaining
import kotlinx.coroutines.CancellationException
import kotlinx.io.readByteArray
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** HTTP only: identity comes from the shared early signature guard; persistence rechecks authority. */
internal fun Application.registerClientOnboardingRoutes(
    repository: ClientOnboardingRepository,
    connection: TrustedBotConnection,
    botUsername: String?,
    configuredOwnerId: Long?,
    managedBotPreview: ManagedClubBotPreview? = null,
) {
    val api = OnboardingHttp(repository, botUsername, managedBotPreview)
    registerClientLayoutRoutes(repository)
    routing {
        route("/api/client") {
            // The shared /api/client route receives its single guard in clientContextRoutes.
            clientInvitationEndpoints(api)
            clientApplicationEndpoints(api)
            staffTaskEndpoints(repository)
            if (repository is StaffCardRepository) staffCardEndpoint(repository)
        }
        route("/api/platform/onboarding") {
            withPlatformOnboardingAuth(connection, configuredOwnerId)
            platformInvitationEndpoints(api)
            platformApplicationEndpoints(api)
        }
    }
}

private const val STAFF_CARD_LIMIT = 2_800_000L

private fun Route.staffCardEndpoint(repository: StaffCardRepository) {
    route("/clubs/{id}/staff-card") {
        install(RequestSizeLimit) { maxRequestSize = STAFF_CARD_LIMIT }
        post {
            call.ensureMiniAppNoStoreHeaders()
            call.safeOnboarding {
                repository.staffCard(
                    call.onboardingActor(),
                    call.positiveId("id"),
                    call.onboardingBody(STAFF_CARD_LIMIT),
                )
            }
        }
    }
}

private fun Route.staffTaskEndpoints(repository: ClientOnboardingRepository) {
    route("/clubs/{id}/staff-tasks") {
        get {
            call.safeOnboarding { repository.staffTasks(call.onboardingActor(), call.positiveId("id"), null) }
        }
        post {
            call.safeOnboarding {
                repository.staffTaskCommand(
                    call.onboardingActor(),
                    call.positiveId("id"),
                    null,
                    call.onboardingBody(),
                    call.taskKey(),
                )
            }
        }
        route("/{task}") {
            get {
                call.safeOnboarding {
                    repository.staffTasks(call.onboardingActor(), call.positiveId("id"), call.positiveId("task"))
                }
            }
            post {
                call.safeOnboarding {
                    repository.staffTaskCommand(
                        call.onboardingActor(),
                        call.positiveId("id"),
                        call.positiveId("task"),
                        call.onboardingBody(),
                        call.taskKey(),
                    )
                }
            }
            route("/photos") {
                install(RequestSizeLimit) { maxRequestSize = SHOWCASE_SOURCE_BYTES + MULTIPART_OVERHEAD_BYTES }
                post {
                    call.onboardingResponse {
                        val actor = call.onboardingActor()
                        val club = call.positiveId("id")
                        val task = call.positiveId("task")
                        val key = call.taskKey()
                        repository.authorizeStaffTaskUpload(actor, club, task)
                        call.withShowcaseUpload {
                            call.respond(
                                repository.uploadStaffTaskPhoto(
                                    actor,
                                    club,
                                    task,
                                    StaffTaskPhotoUpload(
                                        key,
                                        it.contentType.withoutParameters().toString(),
                                        it.sha256,
                                        it.tempFile,
                                    ),
                                ),
                            )
                        }
                    }
                }
            }
            get("/photos/{photo}") {
                call.onboardingResponse {
                    val bytes =
                        repository.staffTaskPhoto(
                            call.onboardingActor(),
                            call.positiveId("id"),
                            call.positiveId("task"),
                            call.parameters["photo"] ?: invalidOnboardingInput(),
                        )
                    call.response.headers.append(HttpHeaders.CacheControl, "private, no-store")
                    call.response.headers.append("X-Content-Type-Options", "nosniff")
                    call.respondBytes(bytes, ContentType.Image.JPEG)
                }
            }
        }
    }
}

private fun ApplicationCall.taskKey(): String =
    request.headers
        .getAll("Idempotency-Key")
        ?.singleOrNull()
        ?.takeIf(COMMAND_KEY::matches) ?: invalidOnboardingInput()

private fun Route.clientInvitationEndpoints(api: OnboardingHttp) {
    post("/manager-invitations/resolve") { api.read(call, OnboardingRead.MANAGER_INVITATION_RESOLVE, body = true) }
    get("/manager-invitations/{id}") { api.read(call, OnboardingRead.MANAGER_INVITATION_STATUS, "id") }
    post("/manager-invitations/{id}/claim") { api.mutate(call, OnboardingMutation.MANAGER_INVITATION_CLAIM, "id") }
    get("/locations") { call.safeOnboarding { OnboardingLocations.countries() } }
    post("/locations/search") { call.safeOnboarding { OnboardingLocations.search(call.onboardingBody()) } }
    post("/invitations/resolve") { api.read(call, OnboardingRead.INVITATION_RESOLVE, body = true) }
    get("/invitations/{id}") { api.read(call, OnboardingRead.INVITATION_STATUS, "id") }
    post("/invitations/{id}/claim") { api.mutate(call, OnboardingMutation.INVITATION_CLAIM, "id") }
    get("/clients/{id}/onboarding") { api.read(call, OnboardingRead.CLIENT_ONBOARDING, "id") }
}

private fun Route.clientApplicationEndpoints(api: OnboardingHttp) {
    patch("/clients/{id}/profile") { api.mutate(call, OnboardingMutation.CLIENT_PROFILE_UPDATE, "id") }
    route("/clients/{id}/templates") {
        get { api.read(call, OnboardingRead.CONFIG_TEMPLATES, "id") }
        post { api.mutate(call, OnboardingMutation.CONFIG_SAVE, "id") }
        post("/publish") { api.mutate(call, OnboardingMutation.CONFIG_PUBLISH, "id") }
        post("/preview") { api.mutate(call, OnboardingMutation.CONFIG_PREVIEW, "id") }
        post("/apply") { api.mutate(call, OnboardingMutation.CONFIG_APPLY, "id") }
    }
    post("/clients/{id}/clubs") { api.mutate(call, OnboardingMutation.CLUB_CREATE, "id") }
    post("/clients/{id}/applications") { api.mutate(call, OnboardingMutation.APPLICATION_CREATE, "id") }
    post("/clients/{id}/applications/search") {
        api.read(call, OnboardingRead.CLIENT_APPLICATION_SEARCH, "id", body = true)
    }
    get("/applications/{id}") { api.read(call, OnboardingRead.CLIENT_APPLICATION_GET, "id") }
    patch("/applications/{id}") { api.mutate(call, OnboardingMutation.APPLICATION_UPDATE, "id") }
    post("/applications/{id}/submit") { api.mutate(call, OnboardingMutation.APPLICATION_SUBMIT, "id") }
    post("/applications/{id}/cancel") { api.mutate(call, OnboardingMutation.APPLICATION_CANCEL, "id") }
    post("/applications/{id}/club") { api.mutate(call, OnboardingMutation.APPLICATION_CREATE_CLUB, "id") }
    get("/clubs/{id}/modules-settings") { api.read(call, OnboardingRead.CLUB_MODULE_SETTINGS_GET, "id") }
    patch("/clubs/{id}/modules-settings") { api.mutate(call, OnboardingMutation.CLUB_MODULE_SETTINGS_UPDATE, "id") }
    clubOperationsEndpoints(api)
    get("/clubs/{id}/staff-notices/settings") { api.read(call, OnboardingRead.STAFF_NOTICE_SETTINGS_GET, "id") }
    post(
        "/clubs/{id}/staff-notices/settings",
    ) { api.mutate(call, OnboardingMutation.STAFF_NOTICE_SETTINGS_UPDATE, "id") }
    get("/staff-notices/{notice}") { api.read(call, OnboardingRead.STAFF_NOTICE_OPEN, pathStrings = listOf("notice")) }
    get("/clubs/{id}/business-overview") { api.read(call, OnboardingRead.CLUB_BUSINESS_OVERVIEW, "id") }
    get("/clubs/{id}/finance/template") { api.read(call, OnboardingRead.CLUB_FINANCE_GET, "id") }
    post("/clubs/{id}/finance/template") { api.mutate(call, OnboardingMutation.CLUB_FINANCE_UPDATE, "id") }
    get("/clubs/{id}/finance/shifts") { api.read(call, OnboardingRead.CLUB_FINANCIAL_SHIFT, "id") }
    get("/clubs/{id}/finance/shifts/{nightId}") {
        api.read(call, OnboardingRead.CLUB_FINANCIAL_SHIFT, "id", pathIds = listOf("nightId"))
    }
    post("/clubs/{id}/finance/shifts") { api.mutate(call, OnboardingMutation.CLUB_FINANCIAL_SHIFT_UPDATE, "id") }
    get("/clubs/{id}/booking-rules") { api.read(call, OnboardingRead.CLUB_BOOKING_RULES_GET, "id") }
    patch("/clubs/{id}/booking-rules") { api.mutate(call, OnboardingMutation.CLUB_BOOKING_RULES_UPDATE, "id") }
    get("/clubs/{id}/calendar") { api.read(call, OnboardingRead.CLUB_CALENDAR_GET, "id") }
    patch("/clubs/{id}/calendar") { api.mutate(call, OnboardingMutation.CLUB_CALENDAR_UPDATE, "id") }
    post("/clubs/{id}/calendar/commands/resolve") { api.resolveCalendar(call) }
    get("/calendar/nights/{id}/legacy-event") { api.read(call, OnboardingRead.CLUB_NIGHT_EVENT_CANDIDATE, "id") }
    post("/calendar/nights/{id}/legacy-event") { api.mutate(call, OnboardingMutation.CLUB_NIGHT_EVENT_LINK, "id") }
    get("/clubs/{id}/booking-preview") { api.read(call, OnboardingRead.CLUB_BOOKING_PREVIEW_GET, "id") }
    get("/clubs/{id}/booking-preview/nights/{nightId}/halls/{hallId}/availability") {
        api.read(call, OnboardingRead.CLUB_TABLE_AVAILABILITY_GET, "id", pathIds = listOf("nightId", "hallId"))
    }
    get("/clubs/{id}/preparation") { api.read(call, OnboardingRead.CLUB_PREPARATION_GET, "id") }
    patch("/clubs/{id}/preparation") { api.mutate(call, OnboardingMutation.CLUB_PREPARATION_UPDATE, "id") }
    get("/clubs/{id}/managers") { api.read(call, OnboardingRead.CLUB_MANAGERS_GET, "id") }
    post("/clubs/{id}/managers") { api.mutate(call, OnboardingMutation.CLUB_MANAGERS_UPDATE, "id") }
    get("/clubs/{id}/team") { api.read(call, OnboardingRead.CLUB_TEAM_GET, "id") }
    post("/clubs/{id}/team") { api.mutate(call, OnboardingMutation.CLUB_TEAM_UPDATE, "id") }
    get("/clubs/{id}/profile") { api.read(call, OnboardingRead.CLUB_PROFILE_GET, "id") }
    patch("/clubs/{id}/profile") { api.mutate(call, OnboardingMutation.CLUB_PROFILE_UPDATE, "id") }
}

private fun Route.clubOperationsEndpoints(api: OnboardingHttp) {
    post("/clubs/{id}/promoter/analytics") { api.read(call, OnboardingRead.PROMOTER_ANALYTICS_GET, "id", body = true) }
    get("/clubs/{id}/promoter/guest-lists") { api.read(call, OnboardingRead.PROMOTER_GUEST_LIST_GET, "id") }
    get("/clubs/{id}/promoter/guest-lists/{listId}") {
        api.read(call, OnboardingRead.PROMOTER_GUEST_LIST_GET, "id", pathIds = listOf("listId"))
    }
    post("/clubs/{id}/promoter/guest-lists") { api.mutate(call, OnboardingMutation.PROMOTER_GUEST_LIST_CHANGE, "id") }
    get("/clubs/{id}/promoter") { api.read(call, OnboardingRead.PROMOTER_WORKSPACE_GET, "id") }
    get("/clubs/{id}/promoter/nights/{nightId}") {
        api.read(call, OnboardingRead.PROMOTER_WORKSPACE_GET, "id", pathIds = listOf("nightId"))
    }
    post("/clubs/{id}/promoter/bookings") { api.mutate(call, OnboardingMutation.PROMOTER_BOOKING_CREATE, "id") }
    get("/clubs/{id}/operations") { api.read(call, OnboardingRead.CLUB_OPERATIONS_GET, "id") }
    get("/clubs/{id}/operations/nights/{nightId}") {
        api.read(call, OnboardingRead.CLUB_OPERATIONS_GET, "id", pathIds = listOf("nightId"))
    }
    post("/clubs/{id}/operations") { api.mutate(call, OnboardingMutation.CLUB_OPERATIONS_UPDATE, "id") }
    get("/clubs/{id}/deposit-configuration") { api.read(call, OnboardingRead.CLUB_DEPOSIT_CONFIG_GET, "id") }
    patch("/clubs/{id}/deposit-configuration") { api.mutate(call, OnboardingMutation.CLUB_DEPOSIT_CONFIG_UPDATE, "id") }
    post("/clubs/{id}/operations/reports") { api.read(call, OnboardingRead.CLUB_OPERATING_REPORTS, "id", body = true) }
    post("/clubs/{id}/operations/reports/export") { api.export(call, ClubExportKind.OPERATIONS) }
    get("/clubs/{id}/operations/financial-reports") { api.read(call, OnboardingRead.CLUB_FINANCIAL_REPORTS, "id") }
    post("/clubs/{id}/operations/financial-reports") {
        api.read(call, OnboardingRead.CLUB_FINANCIAL_REPORT_PERIOD, "id", body = true)
    }
    get("/clubs/{id}/operations/financial-reports/{reportId}") {
        api.read(call, OnboardingRead.CLUB_CLOSED_SHIFT_REPORT, "id", pathIds = listOf("reportId"))
    }
    post("/clubs/{id}/operations/financial-reports/export") { api.export(call, ClubExportKind.FINANCE_PERIOD) }
    post("/clubs/{id}/operations/financial-reports/{reportId}/export") {
        api.export(call, ClubExportKind.FINANCE_SHIFT, call.parameters["reportId"])
    }
    get(
        "/clubs/{id}/operations/financial-report-access",
    ) { api.read(call, OnboardingRead.CLUB_REPORT_ACCESS_GET, "id") }
    get("/clubs/{id}/operations/closed-correction-access") {
        api.read(call, OnboardingRead.CLOSED_CORRECTION_ACCESS_GET, "id")
    }
    patch("/clubs/{id}/operations/closed-correction-access") {
        api.mutate(call, OnboardingMutation.CLOSED_CORRECTION_ACCESS_UPDATE, "id")
    }
    patch("/clubs/{id}/operations/financial-report-access") {
        api.mutate(call, OnboardingMutation.CLUB_REPORT_ACCESS_UPDATE, "id")
    }
}

private fun Route.platformInvitationEndpoints(api: OnboardingHttp) {
    post("/invitations") { api.mutate(call, OnboardingMutation.INVITATION_ISSUE) }
    get("/invitations/{id}") { api.read(call, OnboardingRead.PLATFORM_INVITATION_GET, "id") }
    post("/invitations/{id}/confirm") { api.mutate(call, OnboardingMutation.INVITATION_CONFIRM, "id") }
    post("/invitations/{id}/revoke") { api.mutate(call, OnboardingMutation.INVITATION_REVOKE, "id") }
    post("/invitations/{id}/reissue") { api.mutate(call, OnboardingMutation.INVITATION_REISSUE, "id") }
    get("/summary") { api.read(call, OnboardingRead.PLATFORM_SUMMARY) }
    post("/clubs/search") { api.read(call, OnboardingRead.PLATFORM_CLUB_SEARCH, body = true) }
    post("/clients/{id}/archive") { api.mutate(call, OnboardingMutation.CLIENT_ARCHIVE, "id") }
    post("/clients/{id}/restore") { api.mutate(call, OnboardingMutation.CLIENT_RESTORE, "id") }
    post("/clients/search") { api.read(call, OnboardingRead.PLATFORM_CLIENT_SEARCH, body = true) }
    get("/clients/{id}") { api.read(call, OnboardingRead.PLATFORM_CLIENT_GET, "id") }
    post("/clients/{id}/members/{userId}/business-owner") {
        api.mutate(call, OnboardingMutation.BUSINESS_OWNER_CONFIRM, "id")
    }
    post("/clients/{id}/members/{userId}/business-clubs/{clubId}") {
        api.mutate(call, OnboardingMutation.BUSINESS_CLUB_CONFIRM, "id")
    }
    post("/clients/{id}/limit") { api.mutate(call, OnboardingMutation.CLIENT_LIMIT_UPDATE, "id") }
    post("/clients/{id}/members/{userId}/revoke") { api.mutate(call, OnboardingMutation.MEMBER_REVOKE, "id") }
    post("/clients/{id}/members/{userId}/restore") { api.mutate(call, OnboardingMutation.MEMBER_RESTORE, "id") }
}

private fun Route.platformApplicationEndpoints(api: OnboardingHttp) {
    post("/applications/search") { api.read(call, OnboardingRead.PLATFORM_APPLICATION_SEARCH, body = true) }
    get("/applications/{id}") { api.read(call, OnboardingRead.PLATFORM_APPLICATION_GET, "id") }
    post("/applications/{id}/review") { api.mutate(call, OnboardingMutation.APPLICATION_REVIEW, "id") }
    post("/applications/{id}/approve") { api.mutate(call, OnboardingMutation.APPLICATION_APPROVE, "id") }
    post("/applications/{id}/reject") { api.mutate(call, OnboardingMutation.APPLICATION_REJECT, "id") }
    post("/applications/{id}/cancel") { api.mutate(call, OnboardingMutation.PLATFORM_APPLICATION_CANCEL, "id") }
}

private class OnboardingHttp(
    private val repository: ClientOnboardingRepository,
    botUsername: String?,
    private val managedBotPreview: ManagedClubBotPreview?,
) {
    private val username = botUsername?.removePrefix("@")?.takeIf { BOT_USERNAME.matches(it) }

    suspend fun export(
        call: ApplicationCall,
        kind: ClubExportKind,
        reportId: String? = null,
    ) = call.onboardingResponse {
        val body = call.onboardingBody()
        val request =
            if (reportId == null) {
                body
            } else {
                if ("reportId" in body) invalidOnboardingInput()
                JsonObject(body + ("reportId" to JsonPrimitive(call.positiveId("reportId").toString())))
            }
        val file = repository.exportReport(call.onboardingActor(), call.positiveId("id"), kind, request)
        call.response.headers.append(HttpHeaders.CacheControl, "private, no-store")
        call.response.headers.append(HttpHeaders.ContentDisposition, "attachment; filename=\"${file.name}\"")
        call.response.headers.append("X-Content-Type-Options", "nosniff")
        call.respondBytes(file.bytes, ContentType.parse("text/csv; charset=utf-8"))
    }

    suspend fun read(
        call: ApplicationCall,
        operation: OnboardingRead,
        idParameter: String? = null,
        body: Boolean = false,
        pathIds: List<String> = emptyList(),
        pathStrings: List<String> = emptyList(),
    ) = call.safeOnboarding {
        val actor = call.onboardingActor(operation in MANAGER_READS)
        val id = idParameter?.let { call.positiveId(it) }
        val data =
            repository.read(
                actor,
                operation,
                id,
                if (body) {
                    call.onboardingBody()
                } else {
                    buildJsonObject {
                        pathIds.forEach { put(it, call.positiveId(it).toString()) }
                        pathStrings.forEach { put(it, call.parameters[it]) }
                    }
                },
            )
        if (operation == OnboardingRead.CLUB_PROFILE_GET) {
            val published = data["guestPublished"] == JsonPrimitive(true)
            val preview = managedBotPreview
            val profileFields = data.toMutableMap()
            profileFields["guestPublished"] = JsonPrimitive(published)
            if (preview != null && id != null) {
                profileFields["managedBotAccess"] = JsonPrimitive(preview.navigationAvailable(actor, id))
            }
            val service = call.application.attributes.getOrNull(ClubBotAccess)
            if (service != null && id != null) {
                profileFields["clubBotService"] = JsonPrimitive(service.navigation(actor, id))
            }
            val profile = JsonObject(profileFields)
            if (username != null && id != null && published) {
                JsonObject(profile + ("guestLink" to JsonPrimitive("https://t.me/$username?startapp=gc_$id")))
            } else {
                profile
            }
        } else {
            data
        }
    }

    suspend fun resolveCalendar(call: ApplicationCall) =
        call.safeOnboarding {
            val key =
                call.request.headers
                    .getAll("Idempotency-Key")
                    ?.singleOrNull()
            if (key == null || !COMMAND_KEY.matches(key)) throw OnboardingFailure("validation_error")
            val request = call.onboardingBody(CALENDAR_BODY_BYTES)
            repository.read(
                call.onboardingActor(),
                OnboardingRead.CLUB_CALENDAR_COMMAND_RESOLVE,
                call.positiveId("id"),
                buildJsonObject {
                    put("request", request)
                    put("key", key)
                },
            )
        }

    suspend fun mutate(
        call: ApplicationCall,
        operation: OnboardingMutation,
        idParameter: String? = null,
    ) = call.safeOnboarding {
        val key =
            call.request.headers
                .getAll("Idempotency-Key")
                ?.singleOrNull()
        if (key == null || !COMMAND_KEY.matches(key)) throw OnboardingFailure("validation_error")
        var body =
            call.onboardingBody(
                if (operation ==
                    OnboardingMutation.CLUB_CALENDAR_UPDATE
                ) {
                    CALENDAR_BODY_BYTES
                } else {
                    MAX_BODY_BYTES
                },
            )
        val issuesLink =
            operation in invitationIssuers ||
                (
                    operation in
                        setOf(
                            OnboardingMutation.CLUB_MANAGERS_UPDATE,
                            OnboardingMutation.CLUB_TEAM_UPDATE,
                            OnboardingMutation.CLUB_PREPARATION_UPDATE,
                        ) &&
                        (body["action"] as? JsonPrimitive)?.content == "invite"
                )
        if (issuesLink && username == null) throw OnboardingFailure(ErrorCodes.INVITATION_LINK_UNAVAILABLE)
        if (operation == OnboardingMutation.CLUB_CREATE) body = OnboardingLocations.creationBody(body)
        if (operation == OnboardingMutation.CONFIG_PREVIEW || operation == OnboardingMutation.CONFIG_APPLY) {
            val venue = body["venue"] as? JsonObject ?: invalidOnboardingInput()
            if ("applicationId" in venue) invalidOnboardingInput()
            body = JsonObject(body + ("venue" to OnboardingLocations.creationBody(venue)))
        }
        if (operation == OnboardingMutation.BUSINESS_CLUB_CONFIRM) {
            val clubId = JsonPrimitive(call.positiveId("clubId").toString())
            if (body["clubId"] != null && body["clubId"] != clubId) throw OnboardingFailure("validation_error")
            body = JsonObject(body + ("clubId" to clubId))
        }
        if (operation in memberMutations) {
            val userId = call.positiveId("userId").toString()
            if (body["userId"] != null && body["userId"] != JsonPrimitive(userId)) {
                throw OnboardingFailure("validation_error")
            }
            body = JsonObject(body + ("userId" to JsonPrimitive(userId)))
        }
        val result =
            repository.mutate(
                call.onboardingActor(operation.requiresFreshStaffAuthorization),
                operation,
                idParameter?.let { call.positiveId(it) },
                body,
                key,
            )
        val token = result["token"]?.jsonPrimitive?.content
        if (issuesLink && token != null) {
            val prefix = if (operation == OnboardingMutation.CLUB_MANAGERS_UPDATE) "cm" else "ci"
            JsonObject(result + ("invitationLink" to JsonPrimitive("https://t.me/$username?startapp=${prefix}_$token")))
        } else {
            result
        }
    }
}

private val MANAGER_READS =
    setOf(
        OnboardingRead.MANAGER_INVITATION_RESOLVE,
        OnboardingRead.MANAGER_INVITATION_STATUS,
    )

internal fun ApplicationCall.onboardingActor(manager: Boolean = false): OnboardingActor {
    val identity = verifiedClientIdentity()
    if (manager && identity.managerAuthenticatedAt == null) {
        throw OnboardingFailure(if (identity.workSession == null) "unauthorized" else "manager_step_up_required")
    }
    return OnboardingActor(
        identity.telegramUserId,
        identity.connectionKey,
        displayName = identity.displayName,
        username = identity.username,
        managerAuthenticatedAt = identity.managerAuthenticatedAt,
        workSession = identity.workSession,
    )
}

internal fun ApplicationCall.positiveId(parameter: String): Long =
    parameters[parameter]?.takeIf { POSITIVE_ID.matches(it) }?.toLongOrNull()
        ?: throw OnboardingFailure("validation_error")

internal suspend fun ApplicationCall.onboardingBody(limit: Long = MAX_BODY_BYTES): JsonObject {
    val bytes = receiveChannel().readRemaining(limit + 1).readByteArray()
    if (bytes.size > limit) invalidOnboardingInput()
    return try {
        Json.parseToJsonElement(bytes.decodeToString(throwOnInvalidSequence = true)) as? JsonObject
            ?: invalidOnboardingInput()
    } catch (_: SerializationException) {
        invalidOnboardingInput()
    } catch (_: CharacterCodingException) {
        invalidOnboardingInput()
    }
}

private fun invalidOnboardingInput(): Nothing = throw OnboardingFailure("validation_error")

internal suspend fun ApplicationCall.safeOnboarding(block: suspend () -> JsonObject) =
    onboardingResponse {
        respond(block())
    }

internal suspend fun ApplicationCall.onboardingResponse(block: suspend () -> Unit) {
    try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: RequestTooLargeException) {
        respondError(HttpStatusCode.PayloadTooLarge, "payload_too_large")
    } catch (failure: OnboardingFailure) {
        val status =
            when (failure.code) {
                "unauthorized", "manager_step_up_required" -> HttpStatusCode.Unauthorized
                "not_found" -> HttpStatusCode.NotFound
                "forbidden" -> HttpStatusCode.Forbidden
                "validation_error", "finance_correction_reason_required" -> HttpStatusCode.BadRequest
                "image_limit" -> HttpStatusCode.TooManyRequests
                "task_photo_limit", "invalid_showcase_image" -> HttpStatusCode.BadRequest
                "payload_too_large" -> HttpStatusCode.PayloadTooLarge
                "unsupported_media_type" -> HttpStatusCode.UnsupportedMediaType
                "showcase_busy" -> HttpStatusCode.ServiceUnavailable
                "location_required" -> HttpStatusCode.BadRequest
                ErrorCodes.INVITATION_LINK_UNAVAILABLE -> HttpStatusCode.ServiceUnavailable
                in conflictCodes -> HttpStatusCode.Conflict
                else -> HttpStatusCode.InternalServerError
            }
        val code = if (status == HttpStatusCode.InternalServerError) ErrorCodes.internal_error else failure.code
        respondError(status, code, details = failure.details)
    } catch (_: Exception) {
        // No exception text/body/credential is logged or returned.
        respondError(HttpStatusCode.InternalServerError, ErrorCodes.internal_error)
    }
}

private const val CALENDAR_BODY_BYTES = 65_536L
private const val MAX_BODY_BYTES = 16_384L
private val POSITIVE_ID = Regex("[1-9][0-9]*")
private val BOT_USERNAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")
private val COMMAND_KEY = Regex("[A-Za-z0-9._:-]{8,128}")
private val invitationIssuers = setOf(OnboardingMutation.INVITATION_ISSUE, OnboardingMutation.INVITATION_REISSUE)
private val memberMutations =
    setOf(
        OnboardingMutation.MEMBER_REVOKE,
        OnboardingMutation.MEMBER_RESTORE,
        OnboardingMutation.BUSINESS_OWNER_CONFIRM,
        OnboardingMutation.BUSINESS_CLUB_CONFIRM,
    )
private val conflictCodes =
    setOf(
        ErrorCodes.VERSION_CONFLICT,
        ErrorCodes.INVALID_TRANSITION,
        ErrorCodes.shift_report_closed,
        "shift_not_open",
        "operations_table_not_enabled",
        "booking_cutoff_passed",
        "entry_denied",
        ErrorCodes.idempotency_conflict,
        ErrorCodes.DUPLICATE_APPLICATION,
        "client_not_empty",
        "finance_group_in_use",
        "calendar_timezone_locked",
        "guest_list_duplicate_names",
        "guest_list_full",
        "calendar_night_dependencies",
        "calendar_night_started",
        "calendar_night_invalid",
        "calendar_night_overlap",
        "calendar_night_cutover_required",
        "calendar_night_event_conflict",
        "club_limit_unset",
        "club_limit_reached",
        "club_limit_below_usage",
    )
