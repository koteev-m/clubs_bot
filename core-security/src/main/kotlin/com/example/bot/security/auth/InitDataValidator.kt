package com.example.bot.security.auth

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.time.Clock
import java.time.Duration
import java.time.Instant
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Validates Telegram Mini App init data according to official algorithm.
 */
object InitDataValidator {
    private val json = Json { ignoreUnknownKeys = true }
    private val webAppKey = "WebAppData".toByteArray(StandardCharsets.UTF_8)
    private val defaultMaxAge: Duration = Duration.ofHours(24)
    private val defaultMaxFutureSkew: Duration = Duration.ofMinutes(2)
    private val EXCLUDED_KEYS = setOf("hash")

    /**
     * Parses and validates raw init data. Returns user information if valid, or null otherwise.
     */
    fun validate(
        initData: String,
        botToken: String,
        clock: Clock = Clock.systemUTC(),
        maxAge: Duration = defaultMaxAge,
        maxFutureSkew: Duration = defaultMaxFutureSkew,
    ): TelegramUser? = validateWithMetadata(initData, botToken, clock, maxAge, maxFutureSkew)?.user

    fun validateWithMetadata(
        initData: String,
        botToken: String,
        clock: Clock = Clock.systemUTC(),
        maxAge: Duration = defaultMaxAge,
        maxFutureSkew: Duration = defaultMaxFutureSkew,
    ): ValidatedTelegramInitData? {
        val params = parseParameters(initData).orEmpty()
        val authenticatedAt =
            params["auth_date"]?.toLongOrNull()?.let { epochSeconds ->
                runCatching { Instant.ofEpochSecond(epochSeconds) }.getOrNull()
            }
        val userJson = params["user"]
        val hash = params["hash"]
        if (authenticatedAt == null || userJson == null || hash == null) return null
        return if (validTimestamp(authenticatedAt, clock.instant(), maxAge, maxFutureSkew) &&
            validSignature(params, hash, botToken)
        ) {
            runCatching {
                ValidatedTelegramInitData(json.decodeFromString(TelegramUser.serializer(), userJson), authenticatedAt)
            }.getOrNull()
        } else {
            null
        }
    }

    private fun parseParameters(initData: String): Map<String, String>? =
        runCatching {
            initData
                .split('&')
                .asSequence()
                .filter { it.isNotEmpty() }
                .associate { part ->
                    val separator = part.indexOf('=')
                    if (separator == -1) {
                        part to ""
                    } else {
                        val value = URLDecoder.decode(part.substring(separator + 1), StandardCharsets.UTF_8)
                        part.substring(0, separator) to value
                    }
                }
        }.getOrNull()

    private fun validTimestamp(
        authenticatedAt: Instant,
        now: Instant,
        maxAge: Duration,
        maxFutureSkew: Duration,
    ): Boolean {
        val tooOld = !maxAge.isNegative && !maxAge.isZero && authenticatedAt.isBefore(now.minus(maxAge))
        return !tooOld && (maxFutureSkew.isNegative || !authenticatedAt.isAfter(now.plus(maxFutureSkew)))
    }

    private fun validSignature(
        params: Map<String, String>,
        hash: String,
        botToken: String,
    ): Boolean {
        val provided = hash.decodeHexOrNull() ?: return false
        // Bot-token HMAC covers signature too; excluding it belongs to third-party Ed25519 validation.
        val dataCheckString =
            params
                .asSequence()
                .filter { it.key !in EXCLUDED_KEYS }
                .sortedBy { it.key }
                .joinToString("\n") { "${it.key}=${it.value}" }
        val secretKey = hmacSha256(webAppKey, botToken.toByteArray(StandardCharsets.UTF_8))
        val expected = hmacSha256(secretKey, dataCheckString.toByteArray(StandardCharsets.UTF_8))
        return provided.size == expected.size && MessageDigest.isEqual(expected, provided)
    }

    private fun hmacSha256(
        key: ByteArray,
        data: ByteArray,
    ): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    private fun String.decodeHexOrNull(): ByteArray? {
        val s = trim()
        if (s.length % 2 != 0) return null
        val out = ByteArray(s.length / 2)
        var i = 0
        while (i < s.length) {
            val hi = s[i].digitToIntOrNull(16) ?: return null
            val lo = s[i + 1].digitToIntOrNull(16) ?: return null
            out[i / 2] = ((hi shl 4) or lo).toByte()
            i += 2
        }
        return out
    }
}

/**
 * Minimal representation of Telegram user contained in init data.
 */
@Serializable
data class TelegramUser(
    val id: Long,
    val username: String? = null,
    @SerialName("first_name") val firstName: String? = null,
    @SerialName("last_name") val lastName: String? = null,
)

data class ValidatedTelegramInitData(
    val user: TelegramUser,
    val authenticatedAt: Instant,
)
