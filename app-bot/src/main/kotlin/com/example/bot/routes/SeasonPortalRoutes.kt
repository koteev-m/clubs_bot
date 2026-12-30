package com.example.bot.routes

import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.SeasonPortal
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import io.ktor.http.ContentType
import io.ktor.http.Cookie
import io.ktor.http.CookieEncoding
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.request.header
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private const val SCREEN_COOKIE = "__Secure-NcScreen"
private const val DISPLAY_PATH = "/season/api/display"
private const val SCREEN_YEAR = 31536000
private const val MAX_PORTAL_BODY = 512L

@Serializable
private class StationBody(
    val value: String,
)

/** NFC and frame data stay in the URL fragment and a bounded POST body, never a path or query string. */
fun Application.seasonPortalRoutes(portal: SeasonPortal) {
    val loader = environment.classLoader
    rejectMiniAppInitDataQuery("/season/api")
    routing {
        route("/season") {
            listOf("tap", "screen").forEach { path ->
                get("/$path") {
                    call.privateStation()
                    call.respondMiniAppResource(loader, "webapp/app/react/station.html", ContentType.Text.Html)
                }
            }
        }
        route("/season/api") {
            intercept(ApplicationCallPipeline.Setup) { call.privateStation() }
            post("/exchange") {
                call.guestReply {
                    checkStationPost()
                    respond(portal.exchange(guestBody<StationBody>().value))
                }
            }
            post("/display/pair") {
                call.guestReply {
                    checkStationPost()
                    val value = portal.pair(guestBody<StationBody>().value)
                    response.cookies.append(
                        Cookie(
                            SCREEN_COOKIE,
                            value,
                            encoding = CookieEncoding.RAW,
                            path = DISPLAY_PATH,
                            secure = true,
                            httpOnly = true,
                            maxAge = SCREEN_YEAR,
                            extensions =
                                mapOf(
                                    "SameSite" to "Strict",
                                ),
                        ),
                    )
                    respond(buildJsonObject { put("ok", true) })
                }
            }
            post("/display/status") {
                call.guestReply {
                    checkStationPost()
                    respond(portal.screen(request.cookies[SCREEN_COOKIE].orEmpty()))
                }
            }
        }
    }
}

private fun ApplicationCall.checkStationPost() {
    val size = request.header("Content-Length")?.toLongOrNull()
    val wrongOrigin = request.header("Sec-Fetch-Site")?.let { it != "same-origin" && it != "none" } == true
    val wrongPage = request.header("X-Season-Page") != "1" || request.queryParameters.names().isNotEmpty()
    val bounded = size != null && size in 0..MAX_PORTAL_BODY
    if (wrongPage || wrongOrigin || !bounded) throw OnboardingFailure("validation_error")
}

private fun ApplicationCall.privateStation() {
    ensureMiniAppNoStoreHeaders()
    response.headers.append("Referrer-Policy", "no-referrer")
    response.headers.append("X-Content-Type-Options", "nosniff")
    response.headers.append("X-Robots-Tag", "noindex, nofollow")
    response.headers.append(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
            "connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    )
}
