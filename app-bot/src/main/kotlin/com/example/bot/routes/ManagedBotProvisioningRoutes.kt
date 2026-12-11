package com.example.bot.routes

import com.example.bot.data.client.onboarding.ManagedBotPermission
import com.example.bot.data.client.onboarding.ManagedBotProvisioning
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.PilotAction
import com.example.bot.data.client.onboarding.PilotCommand
import com.example.bot.data.client.onboarding.PilotField
import com.example.bot.data.client.onboarding.PilotGrant
import com.example.bot.data.client.onboarding.PilotOwnershipVerifier
import com.example.bot.data.client.onboarding.PilotState
import com.example.bot.data.client.onboarding.SHOWCASE_SOURCE_BYTES
import com.example.bot.data.client.onboarding.prepareManagedPilotAvatar
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.withClientContextAuth
import com.example.bot.telegram.managed.PilotProvisioningTransport
import com.example.bot.telegram.managed.pilotAvatarDigest
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.plugins.requestsize.RequestSizeLimit
import io.ktor.server.plugins.requestsize.maxRequestSize
import io.ktor.server.request.queryString
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

/** Only an explicitly configured pilot host can install these routes. */
internal fun Application.managedBotProvisioningRoutes(
    platform: TrustedBotConnection,
    service: ManagedBotProvisioning,
    transport: PilotProvisioningTransport,
    dispatcher: CoroutineDispatcher = Dispatchers.IO,
    nativeLinks: Boolean = false,
    ownership: PilotOwnershipVerifier,
) {
    routing {
        post("/telegram/managed-bot-pilot/{entry}/{epoch}") {
            call.pilotResponse {
                val secret = call.pilotHeader("X-Telegram-Bot-Api-Secret-Token", MAX_WEBHOOK_SECRET)
                val (id, epoch) = call.pilotEntry()
                transport.ingress(id, epoch, secret, call.onboardingBody(MAX_CHILD_PAYLOAD))
                buildJsonObject { put("ok", true) }
            }
        }
        get("/api/managed-bot-pilot/guest/{entry}/{epoch}") {
            call.pilotResponse {
                val (id, epoch) = call.pilotEntry()
                transport.guest(id, epoch, call.pilotHeader("X-Telegram-Init-Data", MAX_INIT_DATA))
            }
        }
        route("/api/client/clubs/{id}/managed-bot-pilot/connection") {
            withClientContextAuth(platform)
            get {
                call.pilotResponse {
                    val state = service.state(call.onboardingActor(), call.positiveId("id"))
                    val entry = state.guestEntry
                    if (!nativeLinks || entry == null) return@pilotResponse state.json()
                    val native = transport.nativeLink(entry)
                    val current = service.state(call.onboardingActor(), call.positiveId("id"))
                    val permitted = native != null && current.guestEntry == state.guestEntry
                    current.json(native.takeIf { permitted }, publishLink = permitted)
                }
            }
            post("/command") { call.pilotResponse { call.lifecycleCommand(service, transport, ownership) } }
            post("/webhook") {
                call.pilotResponse {
                    if (call.onboardingBody().isNotEmpty()) invalidPilotCommand()
                    val actor = call.onboardingActor()
                    val club = call.positiveId("id")
                    transport.webhook(actor, club)
                    service.state(actor, club).json()
                }
            }
            route("/avatar/{version}") {
                install(RequestSizeLimit) { maxRequestSize = SHOWCASE_SOURCE_BYTES + PILOT_MULTIPART_OVERHEAD }
                post {
                    call.ensureMiniAppNoStoreHeaders()
                    call.onboardingResponse { call.updatePilotAvatar(service, transport, dispatcher) }
                }
            }
            post("/grants") { call.pilotResponse { call.changePilotGrant(service) } }
            post("/settings/{field}") { call.pilotResponse { call.changePilotSetting(service, transport, false) } }
            post(
                "/settings/{field}/readback",
            ) { call.pilotResponse { call.changePilotSetting(service, transport, true) } }
        }
    }
}

private suspend fun ApplicationCall.lifecycleCommand(
    service: ManagedBotProvisioning,
    transport: PilotProvisioningTransport,
    ownership: PilotOwnershipVerifier,
): JsonObject {
    val body = onboardingBody()
    body.confirmedKeys("action", "version")
    val actor = onboardingActor()
    val club = positiveId("id")
    val action = pilotEnum<PilotAction>(body.pilotText("action"))
    val version = pilotVersion(body.pilotText("version"))
    val command = PilotCommand(action, version, pilotHeader("Idempotency-Key", 100))
    val state = service.state(actor, club)
    val current = state.version == version && action in state.actions
    if (current && action == PilotAction.FINISH) transport.webhook(actor, club, install = false)
    val proof = if (current && action in OWNERSHIP_ACTIONS) ownership.verify(state.binding) else null
    return receipt(service.command(actor, club, command, proof))
}

private suspend fun ApplicationCall.changePilotGrant(service: ManagedBotProvisioning): JsonObject {
    val body = onboardingBody()
    body.confirmedKeys("version", "assignmentId", "assignmentVersion", "permission", "enabled")
    val enabled =
        (body["enabled"] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: invalidPilotCommand()
    val grant =
        PilotGrant(
            pilotUuid(body.pilotText("assignmentId")),
            pilotVersion(body.pilotText("assignmentVersion")),
            pilotEnum<ManagedBotPermission>(body.pilotText("permission")),
            enabled,
        )
    val version = pilotVersion(body.pilotText("version"))
    return receipt(
        service.grant(onboardingActor(), positiveId("id"), version, grant, pilotHeader("Idempotency-Key", 100)),
    )
}

private suspend fun ApplicationCall.changePilotSetting(
    service: ManagedBotProvisioning,
    transport: PilotProvisioningTransport,
    readback: Boolean,
): JsonObject {
    val field = pilotEnum<PilotField>(parameters["field"] ?: invalidPilotCommand())
    val actor = onboardingActor()
    val club = positiveId("id")
    val body = onboardingBody()
    val work =
        if (readback) {
            if (body.isNotEmpty()) invalidPilotCommand()
            service.readback(actor, club, field)
        } else {
            if (field == PilotField.AVATAR) invalidPilotCommand()
            body.confirmedKeys("version", "value")
            val value = body.pilotText("value")
            val version = pilotVersion(body.pilotText("version"))
            service.setting(actor, club, field, value, version, pilotHeader("Idempotency-Key", 100))
        }
    if (work != null) transport.setting(work)
    return service.state(actor, club).json()
}

private suspend fun ApplicationCall.updatePilotAvatar(
    service: ManagedBotProvisioning,
    transport: PilotProvisioningTransport,
    dispatcher: CoroutineDispatcher,
) {
    if (request.queryString().isNotEmpty()) throw OnboardingFailure("not_found")
    val actor = onboardingActor()
    val club = positiveId("id")
    val version = pilotVersion(parameters["version"] ?: invalidPilotCommand())
    val key = pilotHeader("Idempotency-Key", 100)
    val field = PilotField.AVATAR
    if (field.permission !in service.state(actor, club).rights) throw OnboardingFailure("not_found")
    withShowcaseUpload { upload ->
        val image =
            withContext(dispatcher) {
                prepareManagedPilotAvatar(upload.tempFile, upload.contentType.withoutParameters().toString())
            }
        val work = service.setting(actor, club, field, pilotAvatarDigest(image), version, key)
        if (work != null) transport.setting(work, image)
        respond(service.state(actor, club).json())
    }
}

private fun PilotState.json(
    nativeLaunch: String? = null,
    publishLink: Boolean = true,
) = buildJsonObject {
    put("version", version.toString())
    put("rights", JsonArray(rights.map { JsonPrimitive(it.name) }))
    put("actions", JsonArray(actions.map { JsonPrimitive(it.name) }))
    if (status != null) {
        put("status", status)
        put("botId", binding.bot.toString())
        put("webhookReady", webhookReady)
        put("signedEntry", signedEntry)
        put("replyProven", replyProven)
        put("verifiedUntil", verifiedUntil?.toString())
    }
    if (guestEntry != null && publishLink) {
        put("guestEntry", guestEntry)
        put("linkExpiresAt", linkExpiresAt?.toString())
        if (nativeLaunch != null) put("nativeLaunch", nativeLaunch)
    }
    assignments?.let { entries ->
        put(
            "assignments",
            JsonArray(
                entries.map { entry ->
                    buildJsonObject {
                        put("id", entry.id.toString())
                        put("version", entry.version.toString())
                        put("name", entry.name)
                        put("role", entry.role)
                        put("rights", JsonArray(entry.rights.map { JsonPrimitive(it.name) }))
                    }
                },
            ),
        )
    }
    put(
        "settings",
        JsonArray(
            settings.map {
                buildJsonObject {
                    put("field", it.field.name)
                    put("status", it.status)
                    put("appliedValue", it.appliedValue)
                }
            },
        ),
    )
}

private suspend fun ApplicationCall.pilotResponse(block: suspend () -> JsonObject) {
    ensureMiniAppNoStoreHeaders()
    safeOnboarding {
        if (request.queryString().isNotEmpty()) throw OnboardingFailure("not_found")
        block()
    }
}

private fun ApplicationCall.pilotEntry() =
    pilotUuid(parameters["entry"] ?: invalidPilotCommand()) to
        pilotVersion(parameters["epoch"] ?: invalidPilotCommand())

private fun ApplicationCall.pilotHeader(
    name: String,
    limit: Int,
) = request.headers
    .getAll(name)
    ?.singleOrNull()
    ?.takeIf { it.isNotBlank() && it.length <= limit }
    ?: invalidPilotCommand()

private fun receipt(version: Long) = buildJsonObject { put("version", version.toString()) }

internal fun JsonObject.confirmedKeys(vararg keys: String) {
    if (this.keys != keys.toSet() + "confirmed" || this["confirmed"] != JsonPrimitive(true)) invalidPilotCommand()
}

internal fun pilotUuid(value: String) = if (PILOT_ID.matches(value)) UUID.fromString(value) else invalidPilotCommand()

internal fun pilotVersion(value: String) = value.toLongOrNull()?.takeIf { it >= 0 } ?: invalidPilotCommand()

internal fun invalidPilotCommand(): Nothing = throw OnboardingFailure("validation_error")

private fun JsonObject.pilotText(key: String) =
    (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: invalidPilotCommand()

private inline fun <reified T : Enum<T>> pilotEnum(value: String): T =
    enumValues<T>().singleOrNull { it.name == value } ?: invalidPilotCommand()

private val OWNERSHIP_ACTIONS = setOf(PilotAction.START, PilotAction.RESUME, PilotAction.ROTATE)
private val PILOT_ID = Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
private const val MAX_CHILD_PAYLOAD = 32_768L
private const val MAX_WEBHOOK_SECRET = 256
private const val MAX_INIT_DATA = 8192

private const val PILOT_MULTIPART_OVERHEAD = 16_384L
