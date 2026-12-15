package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestListRegistrationRepository
import com.example.bot.data.client.onboarding.ManagedBotPilotSignal
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.prepareManagedPilotAvatar
import com.example.bot.data.music.GuestMusicRepository
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.music.MusicAssetRepository
import com.example.bot.plugins.MiniAppAuthAbort
import com.example.bot.plugins.TelegramMiniUser
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.hasForbiddenInitDataQuery
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withClientContextAuth
import com.example.bot.plugins.withClubBotAuth
import com.example.bot.telegram.managed.ClubBotTelegram
import com.example.bot.telegram.managed.parseManagedBotPilotUpdate
import com.example.bot.telegram.managed.pilotAvatarDigest
import io.ktor.http.ContentType
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.request.queryString
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.intercept
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.util.AttributeKey
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal val ClubBotDelivery = AttributeKey<ClubBotTelegram>("club.bot.delivery")
internal val ClubBotAccess = AttributeKey<ClubBotStore>("club.bot.cabinet")
internal val BrandedClub = AttributeKey<Long>("club.bot.club")
internal val BrandedMenu = AttributeKey<Boolean>("club.bot.menu")
internal val BrandedEntry = AttributeKey<String>("club.bot.entry")
private const val UPDATE_LIMIT = 65536L

private fun ApplicationCall.requiredHeader(name: String) =
    request.headers.getAll(name)?.singleOrNull() ?: throw OnboardingFailure("unauthorized")

private fun ApplicationCall.checkHook(
    telegram: ClubBotTelegram,
    entry: String?,
) {
    if (request.queryString().isNotEmpty()) unknownClubBot()
    telegram.authenticate(entry, requiredHeader("X-Telegram-Bot-Api-Secret-Token"))
}

internal fun Application.clubBotRoutes(
    platform: TrustedBotConnection,
    telegram: ClubBotTelegram,
    guests: GuestCabinetRepository,
    invitations: GuestInvitationRepository,
    lists: GuestListRegistrationRepository,
    news: GuestClubNews,
    music: GuestMusicRepository? = null,
    assets: MusicAssetRepository? = null,
    imageDispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.IO,
) {
    val store = telegram.store
    val loader = environment.classLoader
    attributes.put(ClubBotAccess, store)
    attributes.put(ClubBotDelivery, telegram)
    rejectMiniAppInitDataQuery("/api/branded")
    routing {
        post("/telegram/club-manager") {
            call.safeOnboarding {
                call.checkHook(telegram, null)
                val body = call.onboardingBody(UPDATE_LIMIT)
                val signal = parseManagedBotPilotUpdate(body)
                if (signal is ManagedBotPilotSignal.Observed) {
                    val bot = (body["managed_bot"] as? JsonObject)?.get("bot") as? JsonObject
                    val handle = (bot?.get("username") as? JsonPrimitive)?.content.orEmpty()
                    store.observe(signal.updateId, signal.userId, signal.botId, handle)
                }
                buildJsonObject { put("ok", true) }
            }
        }
        post("/telegram/club-bot/{entry}") {
            call.safeOnboarding {
                val entry = call.parameters["entry"] ?: invalidPilotCommand()
                call.checkHook(telegram, entry)
                telegram.start(entry, call.onboardingBody(UPDATE_LIMIT))
            }
        }
        route("/api/client/clubs/{id}/telegram-bot") {
            withClientContextAuth(platform)
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            get {
                call.safeOnboarding {
                    val state = store.state(call.onboardingActor(), call.positiveId("id"))
                    JsonObject(state + ("manager" to JsonPrimitive(telegram.username)))
                }
            }
            post("/commands") {
                call.safeOnboarding {
                    val actor = call.onboardingActor()
                    val club = call.positiveId("id")
                    val body = call.onboardingBody()
                    store.command(actor, club, body)
                }
            }
            post("/sync") {
                call.safeOnboarding {
                    val actor = call.onboardingActor()
                    val club = call.positiveId("id")
                    val state = store.forSync(actor, club)
                    if (call.onboardingBody()["version"] != JsonPrimitive(state.version.toString())) {
                        throw OnboardingFailure("version_conflict")
                    }
                    telegram.progress(state, actor)
                    buildJsonObject { put("ok", true) }
                }
            }
            post("/avatar/{version}") {
                call.onboardingResponse {
                    val actor = call.onboardingActor()
                    val club = call.positiveId("id")
                    val permissions = store.state(actor, club)["permissions"] as? JsonArray
                    if (permissions?.contains(JsonPrimitive("APPEARANCE")) != true) unknownClubBot()
                    call.withShowcaseUpload { upload ->
                        val image =
                            withContext(imageDispatcher) {
                                prepareManagedPilotAvatar(
                                    upload.tempFile,
                                    upload.contentType.withoutParameters().toString(),
                                )
                            }
                        val body =
                            buildJsonObject {
                                put("action", "SAVE")
                                put("field", "AVATAR")
                                put("value", pilotAvatarDigest(image))
                                put("commandId", call.requiredHeader("Idempotency-Key"))
                                put("version", call.parameters["version"])
                            }
                        call.respond(store.command(actor, club, body, image))
                    }
                }
            }
        }
        get("/club-bot/{entry}") {
            call.ensureMiniAppNoStoreHeaders()
            call.respondMiniAppResource(loader, "webapp/app/react/index.html", ContentType.Text.Html)
        }
        route("/api/branded/{entry}") {
            requireClubBot(telegram)
            route("/guest-cabinet") { guestCabinetEndpoints(guests) }
            route("/guest-cabinet-invitations/clubs/{club}") { invitationGuestEndpoints(invitations, guests) }
            route("/guest-list-registration") { guestRegistrationEndpoints(lists, guests) }
            route("/guest-club-news/clubs/{club}") { guestNewsEndpoints(news) }
            if (music != null && assets != null) {
                route("/guest-club-music/{club}") { guestMusicEndpoints(music, assets, guests::requireGuestAccess) }
            }
        }
    }
}

private fun unknownClubBot(): Nothing = throw OnboardingFailure("not_found")

internal fun io.ktor.server.routing.Route.requireClubBot(
    telegram: ClubBotTelegram,
    expectedClub: Long? = null,
) {
    withClubBotAuth { call ->
        call.ensureMiniAppNoStoreHeaders()
        var admitted: TelegramMiniUser? = null
        call.onboardingResponse {
            val entry = call.parameters["entry"] ?: invalidPilotCommand()
            val query = call.request.queryParameters
            val reserved = setOf("network", "entry", "clientId", "clubId", "connection")
            if (call.hasForbiddenInitDataQuery() || reserved.any { it in query.names() }) unknownClubBot()
            val (state, user) = telegram.guest(entry, call.requiredHeader("X-Telegram-Init-Data"))
            if (call.parameters
                    .getAll(
                        "club",
                    ).orEmpty()
                    .any { it != state.club.toString() }
            ) {
                unknownClubBot()
            }
            if (expectedClub != null && expectedClub != state.club) unknownClubBot()
            call.attributes.put(BrandedEntry, entry)
            call.attributes.put(BrandedMenu, state.desired["GUEST_MENU"] == "CLUB_AND_BOOKINGS")
            call.attributes.put(BrandedClub, state.club)
            admitted = user
        }
        admitted ?: throw MiniAppAuthAbort()
    }
}
