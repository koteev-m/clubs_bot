package com.example.bot.routes

import com.example.bot.data.client.onboarding.ManagedClubBotPreview
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.withClientContextAuth
import com.example.bot.telegram.managed.ManagedBotAdapter
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.request.queryString
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import java.util.UUID

/** Explicit fixture installation. Ordinary Application.module() has no installation or fallback. */
internal fun Application.managedClubBotPreviewRoutes(
    platform: TrustedBotConnection,
    preview: ManagedClubBotPreview,
    adapter: ManagedBotAdapter,
) {
    routing {
        route("/api/client/clubs/{id}/managed-bot") {
            withClientContextAuth(platform)
            get {
                call.safeOnboarding { preview.state(call.onboardingActor(), call.positiveId("id")) }
            }
            post("/commands") {
                call.safeOnboarding {
                    val key =
                        call.request.headers
                            .getAll("Idempotency-Key")
                            ?.singleOrNull()
                            ?: throw OnboardingFailure("validation_error")
                    preview.command(call.onboardingActor(), call.positiveId("id"), call.onboardingBody(), key)
                }
            }
        }
        get("/api/managed-guest/{entry}") {
            call.ensureMiniAppNoStoreHeaders()
            call.safeOnboarding {
                val entry =
                    call.parameters["entry"]?.takeIf { ENTRY.matches(it) }
                        ?: throw OnboardingFailure("not_found")
                adapter.guest(UUID.fromString(entry), call.managedInitData(), null, null)
            }
        }
    }
}

private fun ApplicationCall.managedInitData(): String {
    val headers = request.headers
    val initData =
        headers
            .getAll("X-Telegram-Init-Data")
            ?.singleOrNull()
            ?.takeIf { it.isNotBlank() && it.length <= MAX_PREVIEW_INIT_DATA && ',' !in it }
    if (initData == null || headers.contains("X-Telegram-InitData") || request.queryString().isNotEmpty()) {
        throw OnboardingFailure("unauthorized")
    }
    return initData
}

private const val MAX_PREVIEW_INIT_DATA = 16_384
private val ENTRY = Regex("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
