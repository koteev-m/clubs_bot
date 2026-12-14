package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestInvitationCommand
import com.example.bot.data.client.onboarding.GuestInvitationIssue
import com.example.bot.data.client.onboarding.GuestInvitationIssued
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import com.example.bot.support.SupportReplyTelegramGateway
import com.pengrad.telegrambot.request.SendMessage
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.request.header
import io.ktor.server.request.receiveChannel
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.utils.io.readRemaining
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.io.readByteArray
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.HexFormat
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private const val INVITATION_API = "/api/guest-cabinet-invitations"
private const val MAX_INVITATION_BODY = 8192L
private const val TELEGRAM_SEND_TIMEOUT_MS = 5000L

fun interface GuestInvitationTelegramDelivery {
    suspend fun send(
        recipient: Long,
        link: String,
    ): String
}

fun telegramGuestInvitationDelivery(gateway: SupportReplyTelegramGateway): GuestInvitationTelegramDelivery =
    GuestInvitationTelegramDelivery { recipient, link ->
        if (!gateway.isConfigured) {
            "failed"
        } else {
            try {
                val response =
                    withTimeoutOrNull(TELEGRAM_SEND_TIMEOUT_MS) {
                        gateway.send(SendMessage(recipient, "Клуб прислал вам персональное приглашение.\n$link"))
                    }
                when {
                    response == null -> "unconfirmed"
                    response.isOk -> "delivered"
                    else -> "failed"
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                "unconfirmed"
            }
        }
    }

fun Application.guestInvitationRoutes(
    repository: GuestInvitationRepository,
    guestCabinet: GuestCabinetRepository,
    botUsername: String?,
    delivery: GuestInvitationTelegramDelivery? = null,
    botTokenProvider: () -> String,
) {
    rejectMiniAppInitDataQuery(INVITATION_API)
    val links = InvitationLinks(botUsername?.removePrefix("@").orEmpty(), delivery, botTokenProvider, repository)
    routing {
        route(INVITATION_API) {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = botTokenProvider)
            route("/clubs/{club}") { invitationGuestEndpoints(repository, guestCabinet) }
            route("/staff/clubs/{club}") {
                invitationStaffEndpoints(repository, links)
                route("/entrance") { entranceEndpoints(repository) }
            }
        }
    }
}

internal fun Route.invitationGuestEndpoints(
    repository: GuestInvitationRepository,
    guestCabinet: GuestCabinetRepository,
) {
    get {
        call.invitationReply {
            val actor = guestActor()
            val club = invitationClub()
            guestCabinet.requirePublishedClub(actor, club)
            respond(repository.own(actor, club))
        }
    }
    post("/resolve") {
        call.invitationReply { resolveGuestInvitation(repository, guestCabinet, false) }
    }
    post("/accept") {
        call.invitationReply { resolveGuestInvitation(repository, guestCabinet, true) }
    }
}

private suspend fun ApplicationCall.resolveGuestInvitation(
    repository: GuestInvitationRepository,
    guestCabinet: GuestCabinetRepository,
    accept: Boolean,
) {
    val actor = guestActor()
    val club = invitationClub()
    val token = invitationBody<InvitationToken>().token
    if (!LINK_TOKEN.matches(token)) invalidInvitation()
    guestCabinet.requirePublishedClub(actor, club)
    respond(repository.resolve(actor, club, token, accept))
}

private fun Route.invitationStaffEndpoints(
    repository: GuestInvitationRepository,
    links: InvitationLinks,
) {
    get { call.invitationReply { respond(repository.staff(guestActor(), invitationClub(), null, promoterOnly())) } }
    post("/search") {
        call.invitationReply {
            respond(
                repository.staff(
                    guestActor(),
                    invitationClub(),
                    invitationBody<InvitationSearch>().query,
                    promoterOnly(),
                ),
            )
        }
    }
    post { call.invitationReply { createGuestInvitation(repository, links) } }
    post("/{id}/revoke") {
        call.invitationReply {
            val result =
                repository.manage(
                    guestActor(),
                    invitationClub(),
                    invitationUuid(parameters["id"]),
                    null,
                    null,
                    promoterOnly(),
                )
            respond(result.invitation)
        }
    }
    post("/{id}/reissue") { call.invitationReply { reissueGuestInvitation(repository, links) } }
    post("/{id}/admit") {
        call.invitationReply {
            requireInvitationAdmissionScope()
            val result = repository.admit(guestActor(), invitationClub(), invitationUuid(parameters["id"]), false)
            respond(result)
        }
    }
    post("/{id}/readmit") {
        call.invitationReply {
            requireInvitationAdmissionScope()
            val version = invitationId(invitationBody<InvitationReadmission>().expectedVersion)
            val result =
                repository.admit(
                    guestActor(),
                    invitationClub(),
                    invitationUuid(parameters["id"]),
                    false,
                    version,
                )
            respond(result)
        }
    }
    post("/scan") {
        call.invitationReply {
            requireInvitationAdmissionScope()
            val qr = invitationQr(invitationBody<InvitationToken>().token)
            respond(repository.admit(guestActor(), invitationClub(), qr, true))
        }
    }
}

private fun Route.entranceEndpoints(repository: GuestInvitationRepository) {
    get { call.invitationReply { respond(repository.entrance(guestActor(), invitationClub())) } }
    post("/search") {
        call.invitationReply {
            val body = invitationBody<EntranceSearch>()
            respond(repository.entranceSearch(guestActor(), invitationClub(), invitationId(body.nightId), body.query))
        }
    }
    post("/scan") {
        call.invitationReply {
            val body = invitationBody<EntranceScan>()
            respond(
                repository.entranceScan(
                    guestActor(),
                    invitationClub(),
                    invitationId(body.nightId),
                    invitationQr(body.token),
                ),
            )
        }
    }
    post("/invitations/{id}/arrive") {
        call.invitationReply {
            val body = invitationBody<EntranceInvitationArrival>()
            respond(
                repository.entranceInviteArrival(
                    guestActor(),
                    invitationClub(),
                    invitationId(body.nightId),
                    invitationUuid(parameters["id"]),
                    body.expectedVersion?.let(::invitationId),
                    invitationInstant(body.expectedUpdatedAt),
                    body.expectedAttendanceVersion?.let(::invitationId),
                ),
            )
        }
    }
    post("/guests/{id}/arrive") {
        call.invitationReply {
            val body = invitationBody<EntranceGuestArrival>()
            respond(
                repository.entranceGuestArrival(
                    guestActor(),
                    invitationClub(),
                    invitationId(body.nightId),
                    invitationId(parameters["id"]),
                    invitationInstant(body.expectedUpdatedAt),
                    body.expectedAttendanceVersion?.let(::invitationId),
                    body.expectedInvitationUpdatedAt?.let(::invitationInstant),
                ),
            )
        }
    }
    post("/bookings/{id}/arrive") {
        call.invitationReply {
            val body = invitationBody<EntranceArrival>()
            respond(
                repository.entranceBookingArrival(
                    guestActor(),
                    invitationClub(),
                    invitationId(body.nightId),
                    invitationUuid(parameters["id"]),
                    invitationInstant(body.expectedUpdatedAt),
                    body.expectedAttendanceVersion?.let(::invitationId),
                ),
            )
        }
    }
}

private fun invitationQr(token: String): UUID {
    if (!token.startsWith(QR_PREFIX)) invalidInvitation()
    return invitationUuid(token.removePrefix(QR_PREFIX))
}

private fun ApplicationCall.requireInvitationAdmissionScope() {
    if (promoterOnly()) throw OnboardingFailure("not_found")
}

private fun ApplicationCall.promoterOnly(): Boolean = request.queryParameters["scope"] == "promoter"

private suspend fun ApplicationCall.createGuestInvitation(
    repository: GuestInvitationRepository,
    links: InvitationLinks,
) {
    val actor = guestActor()
    val club = invitationClub()
    val body = invitationBody<InvitationIssueBody>().toIssue()
    val command = links.command(club, actor.telegramUserId, invitationKey(), "issue")
    respond(HttpStatusCode.Created, links.response(club, repository.issue(actor, club, body, command, promoterOnly())))
}

private suspend fun ApplicationCall.reissueGuestInvitation(
    repository: GuestInvitationRepository,
    links: InvitationLinks,
) {
    val actor = guestActor()
    val club = invitationClub()
    val earlier = invitationBody<InvitationExpiration>().earlierExpiry?.let(::invitationInstant)
    val command = links.command(club, actor.telegramUserId, invitationKey(), "reissue")
    val result = repository.manage(actor, club, invitationUuid(parameters["id"]), earlier, command, promoterOnly())
    respond(links.response(club, result))
}

private class InvitationLinks(
    private val username: String,
    private val delivery: GuestInvitationTelegramDelivery?,
    private val tokenProvider: () -> String,
    private val repository: GuestInvitationRepository,
) {
    fun command(
        club: Long,
        actor: Long,
        key: UUID,
        action: String,
    ): GuestInvitationCommand {
        val secret = tokenProvider()
        if (!BOT_USERNAME.matches(username) || secret.isBlank()) throw OnboardingFailure("invitation_link_unavailable")
        val signer = Mac.getInstance("HmacSHA256")
        signer.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        val scope = "guest-personal-invitation:$club:$actor:$action:$key"
        val token = HexFormat.of().formatHex(signer.doFinal(scope.toByteArray(Charsets.UTF_8))).take(LINK_TOKEN_LENGTH)
        return GuestInvitationCommand(key, token)
    }

    suspend fun response(
        club: Long,
        result: GuestInvitationIssued,
    ): JsonObject {
        val link = result.token?.let { "https://t.me/$username?startapp=gc_${club}_i_$it" }
        val status =
            result.recipientTelegramId?.let { recipient ->
                val outcome = delivery?.send(recipient, checkNotNull(link)) ?: "failed"
                repository.recordDelivery(club, checkNotNull(result.receipt), outcome)
                outcome
            } ?: result.delivery
        return buildJsonObject {
            put("invitation", result.invitation)
            put("link", link)
            put("delivery", status)
        }
    }
}

private suspend fun ApplicationCall.invitationReply(block: suspend ApplicationCall.() -> Unit) {
    try {
        block()
    } catch (failure: OnboardingFailure) {
        val status =
            when (failure.code) {
                "not_found" -> HttpStatusCode.NotFound
                "unauthorized" -> HttpStatusCode.Unauthorized
                "invalid_json", "validation_error", "missing_idempotency_key" -> HttpStatusCode.BadRequest
                "invitation_link_unavailable" -> HttpStatusCode.ServiceUnavailable
                else -> HttpStatusCode.Conflict
            }
        respondError(status, failure.code)
    }
}

private suspend inline fun <reified T : Any> ApplicationCall.invitationBody(): T {
    val bytes = receiveChannel().readRemaining(MAX_INVITATION_BODY + 1).readByteArray()
    if (bytes.size > MAX_INVITATION_BODY) invalidInvitation()
    return runCatching { Json.decodeFromString<T>(bytes.decodeToString(throwOnInvalidSequence = true)) }
        .getOrElse { throw OnboardingFailure("invalid_json") }
}

private fun ApplicationCall.invitationClub(): Long = invitationId(parameters["club"])

private fun ApplicationCall.invitationKey(): UUID =
    invitationUuid(request.header("Idempotency-Key") ?: throw OnboardingFailure("missing_idempotency_key"))

private fun invitationId(value: String?): Long =
    value?.takeIf(INVITE_ID::matches)?.toLongOrNull() ?: invalidInvitation()

private fun invitationUuid(value: String?): UUID =
    value?.takeIf(INVITE_UUID::matches)?.let(UUID::fromString) ?: invalidInvitation()

private fun invitationInstant(value: String): Instant =
    runCatching { Instant.parse(value) }.getOrElse { invalidInvitation() }

private fun invalidInvitation(): Nothing = throw OnboardingFailure("validation_error")

@Serializable
private data class InvitationToken(
    val token: String,
)

@Serializable
private data class InvitationSearch(
    val query: String,
)

@Serializable
private data class EntranceSearch(
    val nightId: String,
    val query: String,
)

@Serializable
private data class EntranceScan(
    val nightId: String,
    val token: String,
)

@Serializable
private data class EntranceInvitationArrival(
    val nightId: String,
    val expectedUpdatedAt: String,
    val expectedAttendanceVersion: String? = null,
    val expectedVersion: String? = null,
)

@Serializable
private data class EntranceGuestArrival(
    val nightId: String,
    val expectedUpdatedAt: String,
    val expectedAttendanceVersion: String? = null,
    val expectedInvitationUpdatedAt: String? = null,
)

@Serializable
private data class EntranceArrival(
    val nightId: String,
    val expectedUpdatedAt: String,
    val expectedAttendanceVersion: String? = null,
)

@Serializable
private data class InvitationReadmission(
    val expectedVersion: String,
)

@Serializable
private data class InvitationExpiration(
    val earlierExpiry: String? = null,
)

@Serializable
private data class InvitationIssueBody(
    val nightId: String,
    val name: String,
    val conditions: String = "",
    val earlierExpiry: String? = null,
    val recipientTelegramId: String? = null,
    val sendTelegram: Boolean = false,
    val recipientConsented: Boolean = false,
) {
    fun toIssue(): GuestInvitationIssue {
        if (sendTelegram && !recipientConsented) invalidInvitation()
        return GuestInvitationIssue(
            invitationId(nightId),
            name,
            conditions,
            earlierExpiry?.let(::invitationInstant),
            recipientTelegramId?.let(::invitationId),
            sendTelegram,
        )
    }
}

private const val QR_PREFIX = "gc-invite:"
private const val LINK_TOKEN_LENGTH = 32
private val LINK_TOKEN = Regex("[0-9a-f]{$LINK_TOKEN_LENGTH}")
private val INVITE_ID = Regex("[1-9][0-9]{0,18}")
private val INVITE_UUID = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
private val BOT_USERNAME = Regex("[A-Za-z0-9_]{5,32}")
