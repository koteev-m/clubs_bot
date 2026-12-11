package com.example.bot.telegram.managed

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

internal fun interface ManagedTelegramIdentity {
    /** The observed username after management and restricted-access checks, or no usable evidence. */
    suspend fun verifyCandidate(botId: Long): String?
}

internal enum class ManagedTelegramMethod(
    val wireName: String,
) {
    GET_ME("getMe"),
    GET_MANAGED_BOT_TOKEN("getManagedBotToken"),
    GET_MANAGED_BOT_ACCESS_SETTINGS("getManagedBotAccessSettings"),
}

internal fun interface ManagedTelegramHttpTransport {
    suspend fun post(
        method: ManagedTelegramMethod,
        token: String,
        payload: JsonObject,
    ): JsonElement?
}

/** Read-only proof for the pilot. It neither mutates Telegram nor returns or stores its credentials. */
internal class ManagedTelegramApi(
    private val managerBotId: Long,
    private val platformBotId: Long,
    private val managerToken: () -> String?,
    private val transport: ManagedTelegramHttpTransport = JdkManagedTelegramHttpTransport(),
    allowedAdditionalUsers: Set<Long> = emptySet(),
) : ManagedTelegramIdentity {
    private val permittedUsers = allowedAdditionalUsers.toSet()

    init {
        require(managerBotId in 1..MAX_TELEGRAM_ID && platformBotId in 1..MAX_TELEGRAM_ID)
        require(managerBotId != platformBotId)
        require(permittedUsers.size <= MAX_ADDITIONAL_USERS && permittedUsers.all { it in 1..MAX_TELEGRAM_ID })
    }

    override suspend fun verifyCandidate(botId: Long): String? =
        try {
            verifyRestrictedCandidate(botId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // A provider or transport exception can include the token or raw response. No exception escapes.
            null
        }

    private suspend fun verifyRestrictedCandidate(botId: Long): String? {
        val credential = verifiedManager(botId)?.let { restrictedCandidateCredential(it, botId) }
        return credential?.let { botIdentity(it, botId) }?.let(::canonicalUsername)
    }

    suspend fun restrictedToken(botId: Long): String? =
        verifiedManager(botId)
            ?.let { restrictedCandidateCredential(it, botId) }
            ?.takeIf { botIdentity(it, botId) != null }

    private suspend fun verifiedManager(candidateId: Long): String? {
        val distinctBot = candidateId != platformBotId && candidateId != managerBotId
        if (!distinctBot || candidateId !in 1..MAX_TELEGRAM_ID) return null
        val manager = managerToken()?.takeIf { it.belongsToBot(managerBotId) }
        return manager?.takeIf { botIdentity(it, managerBotId)?.get("can_manage_bots") == JsonPrimitive(true) }
    }

    private suspend fun restrictedCandidateCredential(
        manager: String,
        botId: Long,
    ): String? {
        val candidate = buildJsonObject { put("user_id", botId) }
        val access = call(ManagedTelegramMethod.GET_MANAGED_BOT_ACCESS_SETTINGS, manager, candidate) as? JsonObject
        if (access?.let(::restricted) != true) return null

        return call(ManagedTelegramMethod.GET_MANAGED_BOT_TOKEN, manager, candidate)
            .stringValue()
            ?.takeIf { it.belongsToBot(botId) }
    }

    private suspend fun botIdentity(
        token: String,
        expectedId: Long,
    ): JsonObject? {
        val identity = call(ManagedTelegramMethod.GET_ME, token, EMPTY_PAYLOAD) as? JsonObject ?: return null
        return identity.takeIf { it["id"].telegramId() == expectedId && it["is_bot"] == JsonPrimitive(true) }
    }

    private suspend fun call(
        method: ManagedTelegramMethod,
        token: String,
        payload: JsonObject,
    ): JsonElement? {
        val envelope = transport.post(method, token, payload) as? JsonObject ?: return null
        return envelope["result"]?.takeIf { envelope["ok"] == JsonPrimitive(true) && it != JsonNull }
    }

    private fun restricted(access: JsonObject): Boolean {
        if (access["is_access_restricted"] != JsonPrimitive(true)) return false
        return when (val rawUsers = access["added_users"]) {
            null -> true
            is JsonArray -> allowedAdditionalUsers(rawUsers)
            else -> false
        }
    }

    private fun allowedAdditionalUsers(users: JsonArray): Boolean {
        if (users.size > MAX_ADDITIONAL_USERS) return false
        val ids = users.mapNotNull { (it as? JsonObject)?.get("id").telegramId() }.toSet()
        return ids.size == users.size && permittedUsers.containsAll(ids)
    }

    private fun canonicalUsername(identity: JsonObject): String? {
        val username = identity["username"].stringValue()?.takeIf(BOT_USERNAME::matches) ?: return null
        return when (val active = identity["active_usernames"]) {
            null -> username
            is JsonArray -> {
                val listed = active.mapNotNull { it.stringValue()?.takeIf(BOT_USERNAME::matches) }
                val canonicalActive = listed.any { it.equals(username, ignoreCase = true) }
                username.takeIf { listed.size == active.size && canonicalActive }
            }
            else -> null
        }
    }
}

/** No redirects, credentials in the request path only, and no diagnostics with URLs or response bodies. */
internal class JdkManagedTelegramHttpTransport(
    private val client: HttpClient =
        HttpClient
            .newBuilder()
            .followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(Duration.ofMillis(HTTP_TIMEOUT_MILLIS))
            .build(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) : ManagedTelegramHttpTransport {
    init {
        require(client.followRedirects() == HttpClient.Redirect.NEVER)
    }

    override suspend fun post(
        method: ManagedTelegramMethod,
        token: String,
        payload: JsonObject,
    ): JsonElement? =
        try {
            if (!BOT_TOKEN.matches(token)) {
                null
            } else {
                withTimeoutOrNull(HTTP_TIMEOUT_MILLIS) {
                    runInterruptible(dispatcher) { execute(method, token, payload) }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }

    private fun execute(
        method: ManagedTelegramMethod,
        token: String,
        payload: JsonObject,
    ): JsonElement? {
        val request =
            HttpRequest
                .newBuilder(URI.create("https://api.telegram.org/bot$token/${method.wireName}"))
                .timeout(Duration.ofMillis(HTTP_TIMEOUT_MILLIS))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(payload.toString()))
                .build()

        val response = client.send(request, HttpResponse.BodyHandlers.ofInputStream())
        return response.body().use { body ->
            val mediaType =
                response
                    .headers()
                    .firstValue("Content-Type")
                    .orElse("")
                    .substringBefore(';')
                    .trim()
            if (response.statusCode() != SUCCESS_STATUS || !mediaType.equals("application/json", ignoreCase = true)) {
                return@use null
            }
            val bytes = body.readNBytes(MAX_RESPONSE_BYTES + 1)
            bytes
                .takeIf { it.size <= MAX_RESPONSE_BYTES }
                ?.let { Json.parseToJsonElement(it.decodeToString(throwOnInvalidSequence = true)) }
        }
    }
}

private fun JsonElement?.telegramId(): Long? =
    (this as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull?.takeIf { it in 1..MAX_TELEGRAM_ID }

private fun JsonElement?.stringValue(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun String.belongsToBot(botId: Long): Boolean =
    BOT_TOKEN.matches(this) && substringBefore(':') == botId.toString()

private val EMPTY_PAYLOAD = JsonObject(emptyMap())
private val BOT_USERNAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")
private val BOT_TOKEN = Regex("[1-9][0-9]{0,15}:[A-Za-z0-9_-]{1,240}")
private const val MAX_TELEGRAM_ID = 4_503_599_627_370_495L
private const val MAX_ADDITIONAL_USERS = 10
private const val HTTP_TIMEOUT_MILLIS = 5_000L
private const val MAX_RESPONSE_BYTES = 64 * 1024
private const val SUCCESS_STATUS = 200
