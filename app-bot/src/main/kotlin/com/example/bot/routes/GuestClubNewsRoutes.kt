package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestNewsPreference
import com.example.bot.data.client.onboarding.GuestNewsTopic
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.http.ErrorCodes
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.hasForbiddenInitDataQuery
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.Serializable
import java.util.UUID

internal fun Application.guestClubNewsRoutes(
    news: GuestClubNews,
    token: () -> String,
) {
    rejectMiniAppInitDataQuery(NEWS)
    routing {
        route("$NEWS/clubs/{club}") {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = token)
            guestNewsEndpoints(news)
        }
        route("/api/client/clubs/{club}/news") {
            intercept(ApplicationCallPipeline.Setup) {
                call.ensureMiniAppNoStoreHeaders()
                if (call.hasForbiddenInitDataQuery()) {
                    call.respondError(HttpStatusCode.Unauthorized, ErrorCodes.unauthorized)
                    finish()
                }
            }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = token)
            get("/{topic}") {
                call.guestReply {
                    respond(
                        news.materials(showcaseActor(), guestClub(), newsTopic(parameters["topic"])),
                    )
                }
            }
            post("/preview") {
                call.guestReply {
                    val body = guestBody<PreviewBody>()
                    val revision = body.expectedMusicRevision?.let(::guestId)
                    respond(news.preview(showcaseActor(), guestClub(), newsTopic(body.topic), body.material, revision))
                }
            }
            get("/receipt/{id}") {
                call.guestReply { respond(news.delivery(showcaseActor(), guestClub(), newsUuid(parameters["id"]))) }
            }
            post("/confirm") {
                call.guestReply {
                    respond(news.confirm(showcaseActor(), guestClub(), newsUuid(guestBody<ConfirmBody>().id)))
                }
            }
        }
    }
}

private fun newsUuid(raw: String?): UUID =
    raw?.let { runCatching { UUID.fromString(it) }.getOrNull() }?.takeIf { it.toString() == raw }
        ?: throw OnboardingFailure("validation_error")

private fun newsTopic(raw: String?): GuestNewsTopic =
    GuestNewsTopic.entries.firstOrNull { it.name == raw } ?: throw OnboardingFailure("validation_error")

@Serializable
private data class PreferenceBody(
    val version: String,
    val topics: Set<String>,
    val quietMode: String? = null,
    val quietStart: Int? = null,
    val quietEnd: Int? = null,
) {
    fun input() =
        GuestNewsPreference(
            version.toLongOrNull() ?: throw OnboardingFailure("validation_error"),
            topics.map(::newsTopic).toSet(),
            quietMode,
            quietStart,
            quietEnd,
        )
}

@Serializable
private data class PreviewBody(
    val topic: String,
    val material: String,
    val expectedMusicRevision: String? = null,
)

@Serializable
private data class ConfirmBody(
    val id: String,
)

private const val NEWS = "/api/guest-club-news"

internal fun Route.guestNewsEndpoints(news: GuestClubNews) {
    get { call.guestReply { respond(news.preferences(guestActor(), guestClub())) } }
    put {
        call.guestReply { respond(news.save(guestActor(), guestClub(), guestBody<PreferenceBody>().input())) }
    }
}
