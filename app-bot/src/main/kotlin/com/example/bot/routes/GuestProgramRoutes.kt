package com.example.bot.routes

import com.example.bot.data.client.onboarding.CommunityEdit
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.GuestVisitAdministration
import com.example.bot.data.client.onboarding.GuestVisitCorrection
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.SeasonCommand
import com.example.bot.data.client.onboarding.StationCommand
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate

private const val STAFF_GUEST_PROGRAM = "/api/guest-program/staff/clubs"

fun Application.guestProgramRoutes(
    authority: GuestProgramAuthority,
    botTokenProvider: () -> String,
) {
    val visits = GuestVisitAdministration(authority)
    authority.community?.let { startTitleChecks(it) }
    startRewardReconciliation(authority.rewards)
    rejectMiniAppInitDataQuery(STAFF_GUEST_PROGRAM)
    routing {
        route("$STAFF_GUEST_PROGRAM/{club}") {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = botTokenProvider)
            get("/access") {
                call.guestReply {
                    val permissions = authority.capabilities(guestActor(), guestClub())
                    respond(
                        buildJsonObject { put("permissions", JsonArray(permissions.sorted().map(::JsonPrimitive))) },
                    )
                }
            }
            get("/visits") {
                call.guestReply {
                    val date = request.queryParameters["date"]?.let(::requireProgramDate)
                    val before = request.queryParameters["before"]?.let(::guestId)
                    respond(visits.visits(guestActor(), guestClub(), date, before))
                }
            }
            post("/visits/{visit}/correction") {
                call.guestReply {
                    val body = guestBody<VisitCorrectionBody>()
                    respond(visits.correct(guestActor(), guestClub(), body.toCommand(guestId(parameters["visit"]))))
                }
            }
            rewardOffice(authority.rewards)
            get("/passport") {
                call.guestReply { respond(authority.season(guestActor(), guestClub())) }
            }
            post("/passport") {
                call.guestReply {
                    val command = guestBody<SeasonCommand>()
                    respond(authority.season(guestActor(), guestClub(), command))
                }
            }
            authority.community?.let { community ->
                get("/passport/community") {
                    call.guestReply { respond(community.owner(guestActor(), guestClub(), null)) }
                }
                post("/passport/community") {
                    call.guestReply { respond(community.owner(guestActor(), guestClub(), guestBody<CommunityEdit>())) }
                }
            }
            post("/passport/points") {
                call.guestReply {
                    respond(authority.season(guestActor(), guestClub(), station = guestBody<StationCommand>()))
                }
            }
            get("/loyalty") {
                call.guestReply { respond(visits.configuration(guestActor(), guestClub())) }
            }
            post("/loyalty") {
                call.guestReply {
                    val body = guestBody<LoyaltyLaunchBody>()
                    val previous = body.expectedStartsOn?.let(::requireProgramDate)
                    respond(visits.setLaunch(guestActor(), guestClub(), requireProgramDate(body.startsOn), previous))
                }
            }
        }
    }
}

@Serializable
private data class LoyaltyLaunchBody(
    val startsOn: String,
    val expectedStartsOn: String? = null,
)

@Serializable
private data class VisitCorrectionBody(
    val version: String,
    val action: String,
    val reason: String,
    val arrivedAt: String? = null,
) {
    fun toCommand(id: Long): GuestVisitCorrection {
        val instant =
            try {
                arrivedAt?.let(Instant::parse)
            } catch (_: DateTimeException) {
                throw OnboardingFailure("validation_error")
            }
        return GuestVisitCorrection(id, guestId(version), action, reason.trim(), instant)
    }
}

private fun requireProgramDate(value: String): LocalDate =
    try {
        if (!programDate.matches(value)) throw OnboardingFailure("validation_error")
        LocalDate.parse(value)
    } catch (_: DateTimeException) {
        throw OnboardingFailure("validation_error")
    }

private val programDate = Regex("[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}")
