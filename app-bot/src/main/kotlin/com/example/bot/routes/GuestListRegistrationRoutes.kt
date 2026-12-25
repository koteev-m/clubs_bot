package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestListRegistrationRepository
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.request.receiveChannel
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.utils.io.readRemaining
import kotlinx.io.readByteArray
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.HexFormat
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private const val REGISTRATION_API = "/api/guest-list-registration"
private const val STAFF_REGISTRATION_API = "/api/client/clubs"
private const val REGISTRATION_TOKEN_LENGTH = 32
private const val MAX_REGISTRATION_BODY_BYTES = 8192L

fun Application.guestListRegistrationRoutes(
    repository: GuestListRegistrationRepository,
    guestCabinet: GuestCabinetRepository,
    username: String?,
    prepareCard: (suspend (Long, String, String) -> String?)? = null,
    tokenProvider: () -> String,
) {
    rejectMiniAppInitDataQuery(REGISTRATION_API)
    val name = username?.removePrefix("@")?.takeIf { Regex("[A-Za-z0-9_]{5,32}").matches(it) }
    routing {
        route(STAFF_REGISTRATION_API) {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = tokenProvider)
            route("/{club}/promo") {
                get { call.guestReply { promo(repository, name, tokenProvider, null) } }
                post {
                    call.guestReply {
                        val body = registrationBody()
                        if (body.field("action") in setOf("source", "prepare")) {
                            guestCabinet.requirePublishedClub(guestActor(), registrationId("club"))
                        }
                        promo(repository, name, tokenProvider, body, prepareCard)
                    }
                }
            }
            route("/{club}/promoter/guest-lists/{list}/registration") {
                get { call.guestReply { registrationStaff(repository, name, tokenProvider, null) } }
                post { call.guestReply { registrationStaff(repository, name, tokenProvider, registrationBody()) } }
            }
        }
        route(REGISTRATION_API) {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = tokenProvider)
            guestRegistrationEndpoints(repository, guestCabinet)
        }
    }
}

private fun ApplicationCall.registrationKey(error: String): UUID =
    request.headers["Idempotency-Key"]?.let {
        runCatching { UUID.fromString(it) }.getOrNull()?.takeIf { uuid -> uuid.toString() == it }
    } ?: throw OnboardingFailure(error)

private suspend fun ApplicationCall.promo(
    repository: GuestListRegistrationRepository,
    username: String?,
    tokenProvider: () -> String,
    body: JsonObject?,
    prepareCard: (suspend (Long, String, String) -> String?)? = null,
) {
    val club = registrationId("club")
    val night =
        request.queryParameters["night"]?.let {
            it.toLongOrNull()?.takeIf { n -> n > 0 }
                ?: throw OnboardingFailure("validation_error")
        }
    val key =
        if (body == null || body.field("action") == "resolve") {
            null
        } else {
            registrationKey("missing_idempotency_key")
        }
    if (username == null && body?.field("action") in setOf("connect", "invite", "replace", "source", "prepare")) {
        throw OnboardingFailure("invalid_transition")
    }
    val view = repository.promo(guestActor(), club, night, key, body) { registrationToken(tokenProvider(), club, it) }
    val prepared =
        if (body?.field("action") == "prepare" &&
            username != null &&
            view["named"] == JsonPrimitive(false)
        ) {
            val link = "https://t.me/$username?startapp=gc_${club}_s_${view.field("token")}"
            prepareCard?.invoke(guestActor().telegramUserId, promoMessage(view), link)
        } else {
            null
        }
    respond(
        buildJsonObject {
            prepared?.let { put("prepared", it) }
            view.forEach { (field, value) -> if (field != "token" && field != "join") put(field, value) }
            if (username != null) {
                put("bot", username)
                if ("token" in view) put("link", "https://t.me/$username?startapp=gc_${club}_s_${view.field("token")}")
                if ("join" in view) put("joinLink", "https://t.me/$username?startapp=pm_${club}_${view.field("join")}")
            }
        },
    )
}

internal fun promoMessage(view: JsonObject): String {
    val formatter =
        java.time.format.DateTimeFormatter
            .ofPattern("d MMMM yyyy · HH:mm", java.util.Locale.forLanguageTag("ru"))
            .withZone(java.time.ZoneId.of(view.field("timezone")))

    fun time(field: String) = formatter.format(java.time.Instant.parse(view.field(field)))
    return listOf(
        view.field("title"),
        view.field("club"),
        time("start"),
        "Приглашает " + view.field("author"),
        view.field("conditions"),
        "Запись до " + time("cutoff"),
        "Вход до " + time("until"),
    ).filter(String::isNotBlank).joinToString("\n")
}

private suspend fun ApplicationCall.registrationStaff(
    repository: GuestListRegistrationRepository,
    username: String?,
    tokenProvider: () -> String,
    change: JsonObject?,
) {
    val bot = username ?: throw OnboardingFailure("not_found")
    val club = registrationId("club")
    val command =
        if (change != null) {
            registrationKey("validation_error")
        } else {
            null
        }
    val view =
        repository.staff(guestActor(), club, registrationId("list"), change, command) { id ->
            registrationToken(tokenProvider(), club, id)
        }
    respond(
        buildJsonObject {
            view["id"]?.let { put("id", it) }
            view["conditions"]?.let { put("conditions", it) }
            if ("token" in view) put("link", "https://t.me/$bot?startapp=gc_${club}_s_${view.field("token")}")
        },
    )
}

private fun registrationToken(
    secret: String,
    club: Long,
    id: UUID,
): String {
    if (secret.isBlank()) throw OnboardingFailure("not_found")
    val signer = Mac.getInstance("HmacSHA256")
    signer.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
    return HexFormat
        .of()
        .formatHex(
            signer.doFinal("guest-list-registration:$club:$id".toByteArray(Charsets.UTF_8)),
        ).take(REGISTRATION_TOKEN_LENGTH)
}

private fun ApplicationCall.registrationId(key: String): Long =
    parameters[key]?.toLongOrNull()?.takeIf { it > 0 } ?: throw OnboardingFailure("not_found")

private suspend fun ApplicationCall.registrationBody(): JsonObject {
    val bytes = receiveChannel().readRemaining(MAX_REGISTRATION_BODY_BYTES + 1).readByteArray()
    if (bytes.size > MAX_REGISTRATION_BODY_BYTES) throw OnboardingFailure("validation_error")
    val body =
        try {
            Json.parseToJsonElement(bytes.decodeToString(throwOnInvalidSequence = true)) as? JsonObject
        } catch (_: SerializationException) {
            null
        } catch (_: java.nio.charset.CharacterCodingException) {
            null
        }
    return body ?: throw OnboardingFailure("validation_error")
}

private fun JsonObject.exact(expected: Set<String>) {
    if (keys != expected) throw OnboardingFailure("validation_error")
}

private fun JsonObject.field(name: String): String =
    (get(name) as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw OnboardingFailure("validation_error")

internal fun Route.guestRegistrationEndpoints(
    repository: GuestListRegistrationRepository,
    guestCabinet: GuestCabinetRepository,
) {
    route("/clubs/{club}") {
        post("/preview") {
            call.guestReply {
                val actor = guestActor()
                val club = registrationId("club")
                val payload = registrationBody()
                payload.exact(setOf("token"))
                guestCabinet.requirePublishedClub(actor, club)
                respond(repository.preview(actor, club, payload.field("token")))
            }
        }
        post("/confirm") {
            call.guestReply {
                val actor = guestActor()
                val club = registrationId("club")
                val payload = registrationBody()
                payload.exact(setOf("token", "name"))
                guestCabinet.requirePublishedClub(actor, club)
                respond(repository.confirm(actor, club, payload.field("token"), payload.field("name")))
            }
        }
    }
}
