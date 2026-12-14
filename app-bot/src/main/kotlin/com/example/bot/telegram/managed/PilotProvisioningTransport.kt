package com.example.bot.telegram.managed

import com.example.bot.data.client.onboarding.ManagedBotProvisioning
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.PilotField
import com.example.bot.data.client.onboarding.PilotLease
import com.example.bot.data.client.onboarding.PilotSettingWork
import com.example.bot.security.auth.InitDataValidator
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.time.Clock
import java.time.Duration
import java.util.UUID

/** Values are resolved by immutable epoch. The shared test provider holds only synthetic material. */
internal interface PilotCredentialSource {
    fun manager(id: Long): PilotSecret?

    suspend fun child(lease: PilotLease): PilotSecret?

    fun bindingActive(lease: PilotLease): Boolean = true

    // A null verdict selects the legacy fixture comparison. Live credentials compare before HTTP.
    fun webhookMatch(
        lease: PilotLease,
        supplied: String,
    ): Boolean? = null
}

internal class PilotSecret(
    val token: String,
    val webhookSecret: String,
) {
    override fun toString() = "PilotSecret(redacted)"
}

/** Explicit JSON port. No default real implementation or registration. */
internal interface PilotTelegramWire {
    suspend fun call(
        secret: PilotSecret,
        method: String,
        body: JsonObject,
    ): PilotTelegramResponse

    /** Synthesizes or transfers the documented multipart body using the same Telegram identity. */
    suspend fun multipart(
        secret: PilotSecret,
        method: String,
        contentType: String,
        body: ByteArray,
    ): PilotTelegramResponse

    /** Return the bounded photo contents, via Telegram getFile, in an explicitly authorized transport. */
    suspend fun profilePhoto(
        secret: PilotSecret,
        fileId: String,
    ): ByteArray?
}

internal sealed interface PilotTelegramResponse {
    data class Reply(
        val result: kotlinx.serialization.json.JsonElement,
    ) : PilotTelegramResponse

    data object Rejected : PilotTelegramResponse

    data object Unknown : PilotTelegramResponse
}

internal class PilotProvisioningTransport(
    private val service: ManagedBotProvisioning,
    private val credentials: PilotCredentialSource,
    private val wire: PilotTelegramWire,
    private val base: String,
    private val clock: Clock = Clock.systemUTC(),
) {
    init {
        // Accept only an HTTPS origin for the isolated host.
        val origin = java.net.URI.create(base)
        require(origin.scheme == "https" && origin.host != null && origin.rawAuthority == origin.host)
        require(origin.rawPath.isEmpty() && origin.rawQuery == null && origin.rawFragment == null)
    }

    suspend fun webhook(
        actor: OnboardingActor,
        club: Long,
        install: Boolean = true,
    ) {
        val lease = service.ownerLease(actor, club)
        val managerId = service.scope.managerBotId
        val manager = credentials.manager(managerId).checked(managerId)
        val child = child(lease)
        val separate = manager != null && child != null && manager.webhookSecret != child.webhookSecret
        val ready = if (separate) verifiedWebhook(lease, checkNotNull(manager), checkNotNull(child), install) else false
        if (lease.operatorBinding != null && child(lease) == null) notFound()
        service.webhookResult(lease, ready)
    }

    private suspend fun verifiedWebhook(
        lease: PilotLease,
        manager: PilotSecret,
        child: PilotSecret,
        install: Boolean,
    ): Boolean {
        if (!verifiedIdentities(lease, manager, child)) return false
        val expected = "$base/telegram/managed-bot-pilot/${lease.id}/${lease.epoch}"
        val current = read(child, "getWebhookInfo")
        val needsInstall = current != null && !webhookMatches(current, expected)
        val authority = if (install && needsInstall) child(lease) else null
        val sameAuthority = authority?.token == child.token && authority.webhookSecret == child.webhookSecret
        if (sameAuthority && service.reserveWebhook(lease)) {
            invoke(
                child,
                "setWebhook",
                buildJsonObject {
                    put("url", expected)
                    put("secret_token", child.webhookSecret)
                    put("allowed_updates", MESSAGE_UPDATES)
                },
            )
        }
        return current != null && webhookMatches(read(child, "getWebhookInfo"), expected)
    }

    private suspend fun verifiedIdentities(
        lease: PilotLease,
        manager: PilotSecret,
        child: PilotSecret,
    ): Boolean {
        val managerIdentity = read(manager, "getMe")
        return matchesBot(managerIdentity, service.scope.managerBotId) &&
            managerIdentity?.get("can_manage_bots") == JsonPrimitive(true) &&
            matchesBot(read(child, "getMe"), lease.bot) &&
            restricted(manager, lease.bot)
    }

    private fun webhookMatches(
        info: JsonObject?,
        url: String,
    ) = info?.get("url") == JsonPrimitive(url) && info["allowed_updates"] == MESSAGE_UPDATES

    private suspend fun restricted(
        manager: PilotSecret,
        bot: Long,
    ): Boolean {
        val payload = buildJsonObject { put("user_id", bot) }
        val settings = read(manager, "getManagedBotAccessSettings", payload)
        val users = settings?.get("added_users") ?: JsonArray(emptyList())
        val ids = (users as? JsonArray)?.map { (it as? JsonObject)?.get("id").number() } ?: return false
        return settings?.get("is_access_restricted") == JsonPrimitive(true) &&
            ids.size == ids.toSet().size &&
            ids.toSet() == service.audience - service.scope.ownerTelegramId
    }

    suspend fun guest(
        id: UUID,
        epoch: Long,
        signed: String,
    ): JsonObject {
        val lease = service.resolve(id, epoch)
        val secret = child(lease) ?: notFound()
        val identity =
            InitDataValidator.validateWithMetadata(
                signed,
                secret.token,
                clock,
                SIGNATURE_LIFETIME,
                Duration.ZERO,
            ) ?: notFound()
        if (identity.authenticatedAt.epochSecond <= lease.startedAt.epochSecond) notFound()
        return service.signedEntry(lease, identity.user.id)
    }

    suspend fun nativeLink(entry: String): String? {
        val match = PILOT_ENTRY.matchEntire(entry) ?: return null
        val lease = service.resolve(UUID.fromString(match.groupValues[1]), match.groupValues[2].toLong())
        val identity = child(lease)?.let { read(it, "getMe") }
        val username = identity?.get("username").text()?.takeIf(PILOT_BOT_NAME::matches)
        if (child(lease) == null) notFound()
        return username
            ?.takeIf {
                matchesBot(
                    identity,
                    lease.bot,
                )
            }?.let { "https://t.me/$it?start=${startPayload(lease)}" }
    }

    suspend fun ingress(
        id: UUID,
        epoch: Long,
        header: String,
        update: JsonObject,
    ) {
        val lease = service.resolve(id, epoch)
        if (credentials.webhookMatch(lease, header) == false) {
            fenceInactiveProof(lease)
            notFound()
        }
        val secret = child(lease) ?: notFound()
        if (!MessageDigest.isEqual(secret.webhookSecret.toByteArray(), header.toByteArray())) notFound()
        val start = parsePilotStart(update, lease, clock)
        if (start != null) {
            val welcome = service.claimReply(lease, start.user, start.update)
            if (welcome != null) sendWelcome(lease, secret, start, welcome)
        }
    }

    private suspend fun sendWelcome(
        lease: PilotLease,
        secret: PilotSecret,
        start: PilotStart,
        welcome: String,
    ) {
        service.resolve(lease.id, lease.epoch)
        val result =
            invoke(
                secret,
                "sendMessage",
                buildJsonObject {
                    put("chat_id", start.user)
                    put("text", welcome)
                    put(
                        "reply_markup",
                        buildJsonObject {
                            val button =
                                buildJsonObject {
                                    put("text", "Открыть гостевой кабинет")
                                    put("web_app", buildJsonObject { put("url", appUrl(lease)) })
                                }
                            put("inline_keyboard", JsonArray(listOf(JsonArray(listOf(button)))))
                        },
                    )
                },
            )
        service.replyResult(lease, start.update, replyOutcome(result, start.user))
    }

    suspend fun setting(
        work: PilotSettingWork,
        avatar: ByteArray? = null,
    ) {
        val lease = work.lease
        service.assertSetting(work)
        val secret = child(lease) ?: notFound()
        service.assertSetting(work)
        val method = SETTING_METHODS.getValue(work.field)
        val outcome = if (work.apply) applySetting(secret, work, method, avatar) else PilotTelegramResponse.Unknown
        val actual = readSetting(secret, work, method)
        service.settingResult(work, actual, outcome == PilotTelegramResponse.Rejected)
    }

    private suspend fun applySetting(
        secret: PilotSecret,
        work: PilotSettingWork,
        method: ProfileMethod,
        avatar: ByteArray?,
    ): PilotTelegramResponse {
        if (work.field == PilotField.AVATAR) {
            require(avatar != null && pilotAvatarDigest(avatar) == work.expected)
            val upload = PilotAvatarMultipart(avatar)
            return safeWire { wire.multipart(secret, method.setter, upload.contentType, upload.body) }
        }
        return invoke(
            secret,
            method.setter,
            buildJsonObject {
                if (work.field == PilotField.OPEN_BUTTON) {
                    put(
                        "menu_button",
                        buildJsonObject {
                            put("type", "web_app")
                            put("text", work.expected)
                            put("web_app", buildJsonObject { put("url", appUrl(work.lease)) })
                        },
                    )
                } else {
                    put(method.value, work.expected)
                }
            },
        )
    }

    private suspend fun readSetting(
        secret: PilotSecret,
        work: PilotSettingWork,
        method: ProfileMethod,
    ): String? {
        val actual =
            when (work.field) {
                PilotField.AVATAR ->
                    read(
                        secret,
                        method.getter,
                        buildJsonObject {
                            put("user_id", work.lease.bot)
                            put("limit", 1)
                        },
                    )
                else -> read(secret, method.getter)
            } ?: return null
        return when (work.field) {
            PilotField.AVATAR -> avatarDigest(secret, actual)
            PilotField.OPEN_BUTTON ->
                actual[method.value].text().takeIf {
                    actual["type"] == JsonPrimitive("web_app") &&
                        (actual["web_app"] as? JsonObject)?.get("url") == JsonPrimitive(appUrl(work.lease))
                }
            else -> actual[method.value].text()
        }
    }

    private suspend fun avatarDigest(
        secret: PilotSecret,
        result: JsonObject,
    ): String? {
        val group = (result["photos"] as? JsonArray)?.firstOrNull() as? JsonArray
        val file = group?.mapNotNull { (it as? JsonObject)?.get("file_id").text() }?.lastOrNull() ?: return null
        val verified =
            safeWire {
                val uploaded = wire.profilePhoto(secret, file) ?: return@safeWire PilotTelegramResponse.Unknown
                if (uploaded.size !in 1..MAX_AVATAR_READBACK) return@safeWire PilotTelegramResponse.Unknown
                PilotTelegramResponse.Reply(JsonPrimitive(pilotAvatarDigest(uploaded)))
            }
        return (verified as? PilotTelegramResponse.Reply)?.result.text()
    }

    private suspend fun child(lease: PilotLease): PilotSecret? {
        val secret = credentials.child(lease).checked(lease.bot)
        if (secret == null) fenceInactiveProof(lease)
        return secret
    }

    private suspend fun fenceInactiveProof(lease: PilotLease) {
        if (lease.operatorBinding != null && !credentials.bindingActive(lease)) {
            service.webhookResult(lease, verified = false, terminalFence = true)
        }
    }

    private fun appUrl(lease: PilotLease) = "$base/managed-bot-pilot/app?entry=${lease.id}&epoch=${lease.epoch}"

    private suspend fun read(
        secret: PilotSecret,
        method: String,
        body: JsonObject = EMPTY,
    ): JsonObject? = (invoke(secret, method, body) as? PilotTelegramResponse.Reply)?.result as? JsonObject

    private suspend fun invoke(
        secret: PilotSecret,
        method: String,
        body: JsonObject,
    ): PilotTelegramResponse = safeWire { wire.call(secret, method, body) }

    private suspend fun safeWire(block: suspend () -> PilotTelegramResponse): PilotTelegramResponse =
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            PilotTelegramResponse.Unknown
        }

    private fun matchesBot(
        identity: JsonObject?,
        expected: Long,
    ) = identity?.get("id").number() == expected && identity?.get("is_bot") == JsonPrimitive(true)
}

private data class PilotStart(
    val user: Long,
    val update: Long,
)

private fun startPayload(lease: PilotLease) = "pilot_${lease.id.toString().replace("-", "")}_${lease.epoch}"

private fun parsePilotStart(
    body: JsonObject,
    lease: PilotLease,
    clock: Clock,
): PilotStart? {
    val message = body["message"] as? JsonObject ?: return null
    val chat = message["chat"] as? JsonObject
    val sender = message["from"] as? JsonObject
    val user = sender?.get("id").number()
    val date = message["date"].number()
    val update = body["update_id"].number()
    val validChat =
        sender?.get("is_bot") == JsonPrimitive(false) &&
            chat?.get("type") == JsonPrimitive("private") &&
            chat["id"].number() == user
    val validTime = date != null && date > lease.startedAt.epochSecond && date <= clock.instant().epochSecond
    val text = message["text"].text()
    val directStart = (text == "/start" || text == "/start ${startPayload(lease)}") && "forward_origin" !in message
    val trustedStart = validChat && validTime && directStart
    return if (trustedStart && user != null && update != null) PilotStart(user, update) else null
}

private fun replyOutcome(
    result: PilotTelegramResponse,
    user: Long,
): String =
    when (result) {
        is PilotTelegramResponse.Reply -> {
            val reply = result.result as? JsonObject
            val chat = reply?.get("chat") as? JsonObject
            if ((reply?.get("message_id").number() ?: 0) > 0 && chat?.get("id").number() == user) "SENT" else "UNKNOWN"
        }
        PilotTelegramResponse.Rejected -> "FAILED"
        PilotTelegramResponse.Unknown -> "UNKNOWN"
    }

internal data class ProfileMethod(
    val setter: String,
    val getter: String,
    val value: String,
)

internal val SETTING_METHODS =
    mapOf(
        PilotField.NAME to ProfileMethod("setMyName", "getMyName", "name"),
        PilotField.SHORT_DESCRIPTION to
            ProfileMethod(
                "setMyShortDescription",
                "getMyShortDescription",
                "short_description",
            ),
        PilotField.DESCRIPTION to ProfileMethod("setMyDescription", "getMyDescription", "description"),
        PilotField.AVATAR to ProfileMethod("setMyProfilePhoto", "getUserProfilePhotos", "file_unique_id"),
        PilotField.OPEN_BUTTON to ProfileMethod("setChatMenuButton", "getChatMenuButton", "text"),
    )

private fun kotlinx.serialization.json.JsonElement?.number() =
    (this as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull

private fun kotlinx.serialization.json.JsonElement?.text() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun PilotSecret?.checked(id: Long) =
    this?.takeIf {
        SECRET.matches(it.webhookSecret) && TOKEN.matches(it.token) && it.token.substringBefore(':') == id.toString()
    }

private fun notFound(): Nothing = throw OnboardingFailure("not_found")

private val MESSAGE_UPDATES = JsonArray(listOf(JsonPrimitive("message")))
private val EMPTY = JsonObject(emptyMap())
private val SECRET = Regex("[A-Za-z0-9_-]{32,256}")
private val TOKEN = Regex("[0-9]+:[A-Za-z0-9_-]+")
private val SIGNATURE_LIFETIME = Duration.ofMinutes(5)

private const val MAX_AVATAR_READBACK = 384 * 1024

private val PILOT_ENTRY = Regex("/managed-bot-pilot/app\\?entry=([0-9a-f-]{36})&epoch=([1-9][0-9]{0,17})")
private val PILOT_BOT_NAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")
