package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestConfirmation
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.SeasonClaim
import com.example.bot.data.client.onboarding.ShowcaseScope
import com.example.bot.data.client.onboarding.TitleChoice
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.MiniAppUserKey
import com.example.bot.plugins.clientWorkSession
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.request.header
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.DateTimeException
import java.time.Instant
import java.util.UUID

private const val GUEST_API = "/api/guest-cabinet"

fun Application.guestCabinetRoutes(
    repository: GuestCabinetRepository,
    botTokenProvider: () -> String,
) {
    rejectMiniAppInitDataQuery(GUEST_API)
    routing {
        route(GUEST_API) {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = botTokenProvider)
            guestCabinetEndpoints(repository)
        }
    }
}

internal fun ApplicationCall.guestActor(): OnboardingActor {
    val user = attributes[MiniAppUserKey]
    val displayName = listOfNotNull(user.firstName, user.lastName).joinToString(" ").ifBlank { null }
    return OnboardingActor(
        user.id,
        attributes.getOrNull(BrandedEntry) ?: "platform",
        displayName = displayName,
        username = user.username,
        managerAuthenticatedAt = user.authenticatedAt,
        workSession = clientWorkSession(user.id),
    )
}

internal suspend fun ApplicationCall.guestReply(block: suspend ApplicationCall.() -> Unit) {
    try {
        block()
    } catch (failure: OnboardingFailure) {
        val status =
            when (failure.code) {
                "not_found" -> HttpStatusCode.NotFound
                "unauthorized" -> HttpStatusCode.Unauthorized
                "forbidden" -> HttpStatusCode.Forbidden
                "invalid_json", "validation_error", "missing_idempotency_key", "outside_arrival_window",
                "capacity_exceeded",
                ->
                    HttpStatusCode.BadRequest
                else -> HttpStatusCode.Conflict
            }
        respondError(status, failure.code)
    }
}

internal suspend inline fun <reified T : Any> ApplicationCall.guestBody(): T =
    receiveSupportRequestOrNull { receive<T>() } ?: throw OnboardingFailure("invalid_json")

internal fun ApplicationCall.guestClub(): Long = guestId(parameters["club"])

private fun ApplicationCall.guestKey(): UUID =
    guestUuid(request.header("Idempotency-Key") ?: throw OnboardingFailure("missing_idempotency_key"))

internal fun guestId(value: String?): Long =
    value?.takeIf(POSITIVE_ID::matches)?.toLongOrNull() ?: throw OnboardingFailure("validation_error")

private fun guestUuid(value: String?): UUID =
    value?.takeIf(CANONICAL_UUID::matches)?.let(UUID::fromString) ?: throw OnboardingFailure("validation_error")

@Serializable
private data class SeasonCardBody(
    val key: String,
)

@Serializable
private data class GuestHoldRequest(
    val nightId: String,
    val tableId: String,
)

@Serializable
private data class GuestConfirmRequest(
    val nightId: String,
    val holdId: String,
    val guests: Int,
    val arrivalAt: String,
    val phone: String? = null,
    val depositVersion: String,
    val expectedDepositMinor: String,
) {
    fun toConfirmation(): GuestConfirmation {
        val arrival =
            try {
                Instant.parse(arrivalAt)
            } catch (_: DateTimeException) {
                throw OnboardingFailure("validation_error")
            }
        val expected =
            expectedDepositMinor.toLongOrNull()?.takeIf {
                it >= 0 && it.toString() == expectedDepositMinor && PLAN_DIGEST.matches(depositVersion)
            } ?: throw OnboardingFailure("validation_error")
        return GuestConfirmation(guestId(nightId), guestUuid(holdId), guests, arrival, phone, depositVersion, expected)
    }
}

private val POSITIVE_ID = Regex("[1-9][0-9]{0,18}")
private val CANONICAL_UUID = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
private val PLAN_DIGEST = Regex("[0-9a-f]{64}")

internal fun Route.guestCabinetEndpoints(repository: GuestCabinetRepository) {
    get("/entry") {
        call.guestReply {
            val network = request.queryParameters["network"]?.let(::guestId)
            val bound = attributes.getOrNull(BrandedClub)
            respond(repository.entry(guestActor(), network, bound))
        }
    }
    get {
        call.guestReply {
            val club = request.queryParameters["club"]?.let(::guestId)
            val actor = guestActor()
            val home = repository.home(actor, attributes.getOrNull(BrandedClub) ?: club)
            val entry = attributes.getOrNull(BrandedEntry)
            if (entry == null) {
                respond(home)
            } else {
                application.attributes[ClubBotAccess].recordVisit(
                    entry,
                    actor.telegramUserId,
                    request.headers["X-Club-Visit"],
                    actor.managerAuthenticatedAt?.epochSecond,
                )
                respond(JsonObject(home + ("bookingShortcut" to JsonPrimitive(attributes[BrandedMenu]))))
            }
        }
    }
    route("/clubs/{club}") {
        guestPhotoReportEndpoints(repository.photoReports)
        get("/showcase/{scope}/{asset}/{variant}") {
            call.guestReply {
                val scope = parameters["scope"].takeUnless { it == "0" }?.let(::guestId)
                val image =
                    repository.showcase.image(
                        guestActor(),
                        ShowcaseScope(guestClub(), scope),
                        showcaseRouteKey(parameters["asset"]),
                        showcaseRouteVariant(parameters["variant"]),
                    )
                respondShowcaseImage(image)
            }
        }

        get("/visits") {
            call.guestReply {
                val before = request.queryParameters["before"]?.let(::guestId)
                respond(repository.visits(guestActor(), guestClub(), before))
            }
        }
        rewardWallet(repository.rewards)
        get("/passport") {
            call.guestReply { respond(repository.seasons.passport(guestActor(), guestClub())) }
        }
        get("/passport/title") {
            call.guestReply { respond(repository.titles(guestActor(), guestClub())) }
        }
        post("/passport/title") {
            call.guestReply { respond(repository.titles(guestActor(), guestClub(), guestBody<TitleChoice>())) }
        }
        post("/passport/claim") {
            call.guestReply {
                respond(repository.claims.answer(guestActor(), guestClub(), guestBody<SeasonClaim>()))
            }
        }
        post("/passport/share") {
            call.guestReply {
                val request = guestBody<SeasonCardBody>()
                respond(repository.seasons.prepareCard(guestActor(), guestClub(), request.key))
            }
        }
        get("/loyalty") {
            call.guestReply { respond(repository.loyalty(guestActor(), guestClub())) }
        }
        get("/nights/{night}") {
            call.guestReply {
                respond(
                    repository.floor(guestActor(), guestClub(), guestId(parameters["night"])),
                )
            }
        }
        get("/halls/{hall}/plan") {
            call.guestReply {
                val digest =
                    request.queryParameters["sha256"]?.takeIf(PLAN_DIGEST::matches)
                        ?: throw OnboardingFailure("validation_error")
                val plan =
                    repository.plan(
                        guestActor(),
                        guestClub(),
                        guestId(parameters["hall"]),
                        guestId(request.queryParameters["revision"]),
                        digest,
                    )
                response.headers.append("X-Content-Type-Options", "nosniff")
                respondBytes(plan.bytes, ContentType.parse(plan.contentType))
            }
        }
        post("/holds") {
            call.guestReply {
                val body = guestBody<GuestHoldRequest>()
                respond(
                    repository.hold(
                        guestActor(),
                        guestClub(),
                        guestId(body.nightId),
                        guestId(body.tableId),
                        guestKey(),
                    ),
                )
            }
        }
        post("/holds/{hold}/release") {
            call.guestReply {
                repository.release(guestActor(), guestClub(), guestUuid(parameters["hold"]))
                respond(HttpStatusCode.NoContent)
            }
        }
        get("/booking-result") {
            call.guestReply { respond(repository.confirmed(guestActor(), guestClub(), guestKey())) }
        }
        post("/bookings") {
            call.guestReply {
                val body = guestBody<GuestConfirmRequest>()
                respond(repository.confirm(guestActor(), guestClub(), body.toConfirmation(), guestKey()))
            }
        }
        post("/bookings/{booking}/cancel") {
            call.guestReply {
                respond(repository.cancel(guestActor(), guestClub(), guestUuid(parameters["booking"])))
            }
        }
    }
}
