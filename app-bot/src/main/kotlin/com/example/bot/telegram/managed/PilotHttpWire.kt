package com.example.bot.telegram.managed

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.Locale

/** Fixed host in the executable. The explicit loopback origin is for protocol tests. */
internal class PilotHttpWire(
    private val origin: URI = TELEGRAM,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val timeout: Duration = Duration.ofMillis(DEFAULT_TIMEOUT),
    private val client: HttpClient =
        HttpClient
            .newBuilder()
            .followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(timeout)
            .build(),
) : PilotTelegramWire,
    ManagedTelegramHttpTransport {
    init {
        val loopback = origin.scheme == "http" && origin.host == "127.0.0.1" && origin.port > 0
        require(origin == TELEGRAM || loopback)
        require(origin.rawUserInfo == null && origin.rawQuery == null)
        require(origin.rawFragment == null && origin.path.isEmpty())
        require(client.followRedirects() == HttpClient.Redirect.NEVER && timeout.toMillis() in 1..MAX_TIMEOUT)
    }

    override suspend fun post(
        method: ManagedTelegramMethod,
        token: String,
        payload: JsonObject,
    ): JsonElement? =
        request(token, method.wireName, JSON, payload.toString().toByteArray())?.let(::envelope)?.takeIf {
            it["ok"] == JsonPrimitive(true)
        }

    override suspend fun call(
        secret: PilotSecret,
        method: String,
        body: JsonObject,
    ): PilotTelegramResponse = toReply(request(secret.token, method, JSON, body.toString().toByteArray()))

    suspend fun detailed(
        secret: PilotSecret,
        method: String,
        body: JsonObject,
    ): Pair<PilotTelegramResponse, Long> {
        val response = request(secret.token, method, JSON, body.toString().toByteArray())
        val delay =
            if (response?.status == RATE_LIMIT_CODE) {
                val data = parseEnvelope(response.bytes)?.get("parameters") as? JsonObject
                (data?.get("retry_after") as? JsonPrimitive)?.intOrNull?.coerceAtLeast(1)?.toLong() ?: 60L
            } else {
                0L
            }
        return toReply(response) to delay
    }

    override suspend fun multipart(
        secret: PilotSecret,
        method: String,
        contentType: String,
        body: ByteArray,
    ): PilotTelegramResponse =
        if (method == "setMyProfilePhoto" && MULTIPART.matches(contentType)) {
            toReply(request(secret.token, method, contentType, body))
        } else {
            PilotTelegramResponse.Unknown
        }

    override suspend fun profilePhoto(
        secret: PilotSecret,
        fileId: String,
    ): ByteArray? {
        val path = fileId.takeIf(FILE_ID::matches)?.let { verifiedPhotoPath(secret, it) } ?: return null
        val downloaded = exchange("file/bot${secret.token}/$path", JSON, null, PHOTO_LIMIT)
        return downloaded?.bytes?.takeIf { downloaded.status == HTTP_OK && downloaded.mediaType in IMAGE_TYPES }
    }

    internal suspend fun bookingMessage(
        secret: PilotSecret,
        data: JsonObject,
    ): com.example.bot.workers.TelegramBookingReply {
        val response = request(secret.token, "sendMessage", JSON, data.toString().toByteArray())
        return com.example.bot.workers.TelegramBookingReply(
            response?.status ?: 0,
            response?.takeIf { it.mediaType == JSON }?.bytes?.decodeToString() ?: "{}",
        )
    }

    private suspend fun verifiedPhotoPath(
        secret: PilotSecret,
        fileId: String,
    ): String? {
        val payload = JsonObject(mapOf("file_id" to JsonPrimitive(fileId))).toString().toByteArray()
        val result = (toReply(request(secret.token, "getFile", JSON, payload)) as? PilotTelegramResponse.Reply)?.result
        val path = (result as? JsonObject)?.get("file_path") as? JsonPrimitive
        return path?.takeIf { it.isString }?.content?.takeIf(SAFE_PHOTO_PATH::matches)
    }

    private suspend fun request(
        token: String,
        method: String,
        content: String,
        bytes: ByteArray,
    ): PilotHttpResponse? =
        if (METHODS.contains(method) && WIRE_TOKEN.matches(token) && bytes.size <= TRANSFER_LIMIT) {
            exchange("bot$token/$method", content, bytes, JSON_LIMIT)
        } else {
            null
        }

    private suspend fun exchange(
        path: String,
        type: String,
        bytes: ByteArray?,
        limit: Int,
    ): PilotHttpResponse? =
        try {
            withTimeoutOrNull(timeout.toMillis()) {
                runInterruptible(dispatcher) {
                    val builder = HttpRequest.newBuilder(origin.resolve("/$path")).timeout(timeout)
                    val request =
                        if (bytes == null) {
                            builder.GET().build()
                        } else {
                            builder
                                .header(
                                    "Content-Type",
                                    type,
                                ).POST(HttpRequest.BodyPublishers.ofByteArray(bytes))
                                .build()
                        }
                    val response = client.send(request, HttpResponse.BodyHandlers.ofInputStream())
                    response.body().use { input ->
                        val body = input.readNBytes(limit + 1)
                        val media =
                            response
                                .headers()
                                .firstValue("Content-Type")
                                .orElse("")
                                .substringBefore(';')
                                .trim()
                                .lowercase(Locale.ROOT)
                        body.takeIf { it.size <= limit }?.let { PilotHttpResponse(response.statusCode(), media, it) }
                    }
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // URLs and response bodies can hold credentials. Do not surface transport exceptions.
            null
        }
}

private class PilotHttpResponse(
    val status: Int,
    val mediaType: String,
    val bytes: ByteArray,
)

private fun envelope(response: PilotHttpResponse): JsonObject? =
    if (response.mediaType == JSON && response.status == HTTP_OK) parseEnvelope(response.bytes) else null

private fun parseEnvelope(bytes: ByteArray): JsonObject? =
    runCatching {
        Json.parseToJsonElement(
            bytes.decodeToString(throwOnInvalidSequence = true),
        ) as? JsonObject
    }.getOrNull()

private fun toReply(response: PilotHttpResponse?): PilotTelegramResponse {
    val payload = response?.takeIf { it.mediaType == JSON }?.let { parseEnvelope(it.bytes) }
    val result = payload?.get("result")
    val error = (payload?.get("error_code") as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
    return when {
        response?.status == HTTP_OK &&
            payload?.get(
                "ok",
            ) == JsonPrimitive(true) &&
            result != null &&
            result != JsonNull ->
            PilotTelegramResponse.Reply(result)
        error != null &&
            error in CLIENT_ERROR_CODES &&
            error == response.status &&
            payload["ok"] == JsonPrimitive(false) -> PilotTelegramResponse.Rejected
        else -> PilotTelegramResponse.Unknown
    }
}

private val TELEGRAM = URI.create("https://api.telegram.org")
internal val WIRE_TOKEN = Regex("[1-9][0-9]{0,15}:[A-Za-z0-9_-]{1,240}")
private val MULTIPART = Regex("multipart/form-data; boundary=pilot-[0-9a-f-]{36}")
private val FILE_ID = Regex("[A-Za-z0-9_-]{1,256}")
private val SAFE_PHOTO_PATH = Regex("photos/[A-Za-z0-9_-]{1,128}\\.(?:jpe?g|png|webp)")
private val IMAGE_TYPES = setOf("image/jpeg", "image/png", "image/webp", "application/octet-stream")
private val CLIENT_ERROR_CODES = 400..499
private const val JSON = "application/json"
private const val HTTP_OK = 200
private const val DEFAULT_TIMEOUT = 5_000L
private const val MAX_TIMEOUT = 10_000L
private const val PHOTO_LIMIT = 384 * 1024
private const val JSON_LIMIT = 64 * 1024
private const val TRANSFER_LIMIT = 500 * 1024
private val METHODS =
    setOf(
        "getMe",
        "getManagedBotAccessSettings",
        "getManagedBotToken",
        "setManagedBotAccessSettings",
        "replaceManagedBotToken",
        "getWebhookInfo",
        "setWebhook",
        "sendMessage",
        "getFile",
        "getMyName",
        "setMyName",
        "getMyShortDescription",
        "setMyShortDescription",
        "getMyDescription",
        "setMyDescription",
        "setMyProfilePhoto",
        "getUserProfilePhotos",
        "setChatMenuButton",
        "getChatMenuButton",
    )

private const val RATE_LIMIT_CODE = 429
