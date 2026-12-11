package com.example.bot.routes

import com.example.bot.data.client.onboarding.ManagedBotPilot
import com.example.bot.data.client.onboarding.ManagedBotPilotSignal
import com.example.bot.data.client.onboarding.ManagedBotPilotState
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.withClientContextAuth
import com.example.bot.telegram.managed.ManagedTelegramIdentity
import com.example.bot.telegram.managed.parseManagedBotPilotUpdate
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.request.queryString
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.util.UUID

/** Installed only by an explicit pilot host. No fallback to the platform bot or its webhook. */
internal fun Application.managedBotPilotRoutes(
    platform: TrustedBotConnection,
    pilot: ManagedBotPilot,
    identity: ManagedTelegramIdentity,
    webhookSecret: String,
    managerUsername: String,
    activeWebhookSecret: (() -> String?)? = null,
) {
    require(PILOT_USERNAME.matches(managerUsername))
    require(PILOT_SECRET.matches(webhookSecret))
    val credentialActive = { activeWebhookSecret == null || activeWebhookSecret() != null }
    routing {
        post("/telegram/managed-bot-pilot") {
            call.ensureMiniAppNoStoreHeaders()
            call.safeOnboarding {
                val supplied =
                    call.request.headers
                        .getAll("X-Telegram-Bot-Api-Secret-Token")
                        ?.singleOrNull()
                val expected = if (activeWebhookSecret == null) webhookSecret else activeWebhookSecret()
                val authenticated =
                    expected != null &&
                        supplied?.takeIf(PILOT_SECRET::matches)?.let {
                            MessageDigest.isEqual(expected.toByteArray(), it.toByteArray())
                        } == true
                if (!authenticated || call.request.queryString().isNotEmpty()) {
                    throw OnboardingFailure("not_found")
                }
                val signal = parseManagedBotPilotUpdate(call.onboardingBody(MAX_PILOT_UPDATE))
                val accepted = signal != null && pilot.receive(signal)
                if (accepted && signal is ManagedBotPilotSignal.Start) {
                    managedBotCreationKeyboard(signal.userId)
                } else {
                    buildJsonObject { put("ok", true) }
                }
            }
        }
        route("/api/client/clubs/{id}/managed-bot-pilot") {
            withClientContextAuth(platform)
            get {
                call.ensureMiniAppNoStoreHeaders()
                call.safeOnboarding {
                    val state = pilot.state(call.onboardingActor(), call.positiveId("id"))
                    state?.json(managerUsername) ?: buildJsonObject { put("status", "NOT_REQUESTED") }
                }
            }
            post("/begin") {
                call.ensureMiniAppNoStoreHeaders()
                call.safeOnboarding {
                    if (call.onboardingBody().isNotEmpty()) throw OnboardingFailure("validation_error")
                    pilot.begin(call.onboardingActor(), call.positiveId("id"), credentialActive).json(managerUsername)
                }
            }
            post("/cancel") {
                call.ensureMiniAppNoStoreHeaders()
                call.safeOnboarding {
                    val body = call.onboardingBody()
                    body.confirmedKeys("intent", "version")
                    pilot
                        .cancel(
                            call.onboardingActor(),
                            call.positiveId("id"),
                            pilotUuid(body.text("intent")),
                            pilotVersion(body.text("version")),
                        ).json(managerUsername)
                }
            }
            post("/candidate") {
                call.ensureMiniAppNoStoreHeaders()
                call.safeOnboarding {
                    call.checkCandidate(
                        pilot,
                        identity,
                        managerUsername,
                        false,
                        credentialActive,
                    )
                }
            }
            post("/confirm") {
                call.ensureMiniAppNoStoreHeaders()
                call.safeOnboarding { call.checkCandidate(pilot, identity, managerUsername, true, credentialActive) }
            }
        }
    }
}

private suspend fun ApplicationCall.checkCandidate(
    pilot: ManagedBotPilot,
    identity: ManagedTelegramIdentity,
    managerUsername: String,
    confirm: Boolean,
    credentialActive: () -> Boolean,
): JsonObject {
    val body = onboardingBody()
    val expectedKeys = setOf("intent", "version", "botId") + if (confirm) setOf("username", "confirmed") else emptySet()
    if (body.keys != expectedKeys) invalidPilotSelection()
    if (confirm && body["confirmed"] != JsonPrimitive(true)) invalidPilotSelection()
    val intent =
        body.text("intent").takeIf { PILOT_UUID.matches(it) }?.let(UUID::fromString)
            ?: invalidPilotSelection()
    val version = body.text("version").toLongOrNull()?.takeIf { it > 0 } ?: invalidPilotSelection()
    val bot = body.text("botId").toLongOrNull()?.takeIf { it > 0 } ?: invalidPilotSelection()
    val actor = onboardingActor()
    val club = positiveId("id")
    val existing = pilot.confirmationCandidate(actor, club, intent, version, bot)
    return if (existing != null) {
        if (!confirm || existing.username != body.text("username")) changedPilotCandidate()
        existing.json(managerUsername)
    } else {
        val username = identity.verifyCandidate(bot) ?: invalidPilotCredential()
        if (!credentialActive()) invalidPilotCredential()
        if (confirm) {
            if (body.text("username") != username) changedPilotCandidate()
            pilot.confirm(actor, club, intent, version, bot, username, credentialActive).json(managerUsername)
        } else {
            pilot.confirmationCandidate(actor, club, intent, version, bot)
            buildJsonObject {
                put("intent", intent.toString())
                put("version", version.toString())
                put("botId", bot.toString())
                put("username", username)
            }
        }
    }
}

private fun invalidPilotCredential(): Nothing = throw OnboardingFailure("invalid_transition")

private fun invalidPilotSelection(): Nothing = throw OnboardingFailure("validation_error")

private fun changedPilotCandidate(): Nothing = throw OnboardingFailure("version_conflict")

private fun ManagedBotPilotState.json(managerUsername: String) =
    buildJsonObject {
        put("intent", id.toString())
        put("version", version.toString())
        put("status", status)
        put("expiresAt", expiresAt.toString())
        put("candidates", JsonArray(candidates.map { JsonPrimitive(it.toString()) }))
        if (status == "AWAITING_START" || status == "ARMED" && candidates.isEmpty()) {
            put("managerStartUrl", "https://t.me/$managerUsername?start=mb_$id")
        }
        if (boundBotId != null) put("botId", boundBotId.toString())
        if (username != null) put("username", username)
    }

/** Webhook reply is best-effort. Receiving creation evidence is the only way forward. */
private fun managedBotCreationKeyboard(owner: Long) =
    buildJsonObject {
        put("method", "sendMessage")
        put("chat_id", owner)
        put("text", "Создайте тестового бота и вернитесь в кабинет, чтобы подтвердить привязку.")
        put(
            "reply_markup",
            buildJsonObject {
                val button =
                    buildJsonObject {
                        put("text", "Создать тестового бота")
                        // Unique within this keyboard message. Telegram does not echo it in the proof.
                        put("request_managed_bot", buildJsonObject { put("request_id", 1) })
                    }
                put("keyboard", JsonArray(listOf(JsonArray(listOf(button)))))
                put("one_time_keyboard", true)
            },
        )
    }

private fun JsonObject.text(key: String): String =
    (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw OnboardingFailure("validation_error")

private const val MAX_PILOT_UPDATE = 32_768L
private val PILOT_SECRET = Regex("[A-Za-z0-9_-]{32,256}")
private val PILOT_USERNAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")
private val PILOT_UUID = Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
