package com.example.bot.workers

import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus
import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus.FAILED
import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus.QUEUED
import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus.SENT
import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus.SUPERSEDED
import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus.UNKNOWN
import com.example.bot.data.client.onboarding.GuestBookingDispatch
import com.example.bot.data.client.onboarding.GuestBookingNotice
import com.example.bot.data.client.onboarding.GuestBookingNoticeDetails
import com.example.bot.data.client.onboarding.GuestBookingNoticeKind
import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.MAX_GUEST_NOTICE_ATTEMPTS
import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO
import io.ktor.client.engine.cio.endpoint
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStarted
import io.ktor.server.application.ApplicationStopped
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import org.slf4j.LoggerFactory
import java.math.BigDecimal
import java.time.Clock
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal data class TelegramBookingReply(
    val status: Int,
    val body: String,
)

internal class GuestBookingNoticeDelivery(
    private val queue: GuestBookingNoticeQueue,
    private val publication: GuestPublication,
    private val enabledFrom: Instant,
    private val botName: String,
    private val clock: Clock,
    private val telegram: suspend (JsonObject) -> TelegramBookingReply,
    private val branded: suspend (
        String,
        Long,
        JsonObject,
        GuestBookingDispatch,
    ) -> TelegramBookingReply? = { _, _, _, _ -> null },
) {
    suspend fun runOnce(): Boolean {
        val notice = queue.claim(enabledFrom) ?: return false
        val outcome =
            try {
                deliver(notice)
            } catch (cancelled: CancellationException) {
                // Lease recovery can reclaim PREPARING. A stranded SENDING must remain unknown.
                throw cancelled
            } catch (temporary: com.example.bot.telegram.managed.ClubBotRetry) {
                retry(notice, temporary.seconds, "BOT_CHECK_TEMPORARY")
            } catch (_: Exception) {
                // Only a still-owned PREPARING may spend this retry. The DB resolves ambiguous commits.
                retry(notice, notice.attempts * RETRY_STEP_SECONDS, "PREPARATION_FAILED")
            }
        if (outcome != null) finish(notice, outcome)
        return true
    }

    private suspend fun finish(
        notice: GuestBookingNotice,
        outcome: Delivery,
    ) {
        // Do not reclassify a failed write of the result as a fresh attempt.
        if (outcome.hasReply) {
            queue.finishAfterReply(notice, outcome.status, outcome.code, outcome.retryAt, outcome.messageId)
        } else {
            queue.finishWithoutReply(notice, outcome.status, outcome.code, outcome.retryAt)
        }
    }

    private suspend fun deliver(notice: GuestBookingNotice): Delivery? {
        val details = queue.prepare(notice)
        return when {
            details == null -> Delivery(SUPERSEDED, "BOOKING_CHANGED")
            notice.club !in publication.clubIds ||
                !publication.allowsClient(details.client) ||
                publication.allowedTelegramIds?.contains(details.chat) == false ->
                Delivery(SUPERSEDED, "NOT_PUBLISHED")
            else -> send(notice, details)
        }
    }

    private suspend fun send(
        notice: GuestBookingNotice,
        details: GuestBookingNoticeDetails,
    ): Delivery? {
        val request =
            try {
                request(notice, details)
            } catch (_: DateTimeException) {
                return Delivery(FAILED, "INVALID_BOOKING_DETAILS")
            }
        val origin = details.origin
        return when {
            origin != null -> {
                val dispatch = GuestBookingDispatch(notice, details)
                response(notice, branded(origin, notice.club, request, dispatch))
            }
            queue.begin(notice, details) -> response(notice, telegram(request))
            else -> null
        }
    }

    private fun response(
        notice: GuestBookingNotice,
        reply: TelegramBookingReply?,
    ): Delivery =
        if (reply == null) {
            Delivery(SUPERSEDED, "BOT_INACTIVE")
        } else {
            classify(notice, reply.status, Json.parseToJsonElement(reply.body) as? JsonObject).copy(hasReply = true)
        }

    private fun classify(
        notice: GuestBookingNotice,
        httpStatus: Int,
        reply: JsonObject?,
    ): Delivery {
        val ok = (reply?.get("ok") as? JsonPrimitive)?.takeUnless(JsonPrimitive::isString)?.booleanOrNull
        val messageId = (reply?.get("result") as? JsonObject)?.number("message_id")?.takeIf { it > 0 }
        val code = reply?.number("error_code")
        return when {
            ok == true && messageId != null && httpStatus in TELEGRAM_SUCCESS ->
                Delivery(SENT, "TELEGRAM_ACCEPTED", messageId = messageId)
            ok != false || code == null -> Delivery(UNKNOWN, "UNRECOGNIZED_RESPONSE")
            code == TOO_MANY_REQUESTS -> {
                val seconds = (reply["parameters"] as? JsonObject)?.number("retry_after")?.takeIf { it > 0 }
                retry(notice, (seconds?.toLong() ?: DEFAULT_RATE_LIMIT_SECONDS), "TELEGRAM_RATE_LIMIT")
            }
            code in TELEGRAM_SERVER_ERRORS -> retry(notice, notice.attempts * RETRY_STEP_SECONDS, "TELEGRAM_TEMPORARY")
            else -> Delivery(FAILED, "TELEGRAM_REJECTED")
        }
    }

    private fun retry(
        notice: GuestBookingNotice,
        seconds: Long,
        outcome: String,
    ): Delivery =
        if (notice.attempts >= MAX_GUEST_NOTICE_ATTEMPTS || seconds > MAX_RETRY_SECONDS) {
            Delivery(FAILED, "RETRY_LIMIT")
        } else {
            Delivery(QUEUED, outcome, retryAt = clock.instant().plusSeconds(seconds))
        }

    private fun request(
        notice: GuestBookingNotice,
        details: GuestBookingNoticeDetails,
    ): JsonObject =
        buildJsonObject {
            put("chat_id", details.chat)
            put("text", bookingNoticeText(notice, details))
            put(
                "reply_markup",
                buildJsonObject {
                    put(
                        "inline_keyboard",
                        buildJsonArray {
                            add(
                                buildJsonArray {
                                    add(
                                        buildJsonObject {
                                            put("text", "Открыть мою бронь")
                                            put(
                                                "url",
                                                "https://t.me/$botName?startapp=gc_${notice.club}_b_${notice.booking}",
                                            )
                                        },
                                    )
                                },
                            )
                        },
                    )
                },
            )
        }

    private data class Delivery(
        val status: GuestBookingDeliveryStatus,
        val code: String,
        val retryAt: Instant? = null,
        val messageId: Int? = null,
        val hasReply: Boolean = false,
    )
}

internal fun Application.installGuestBookingNoticeDelivery(
    queue: GuestBookingNoticeQueue,
    publication: GuestPublication,
    activation: String?,
    username: String?,
    token: String,
    clock: Clock,
    createClient: () -> HttpClient = ::noticeHttpClient,
) {
    if (activation.isNullOrBlank()) return
    val cutoff = runCatching { Instant.parse(activation) }.getOrNull()
    val bot = username?.removePrefix("@")?.takeIf(BOT_NAME::matches)
    if (cutoff == null || bot == null || token.isBlank()) {
        noticeLogger.warn("Guest booking notices inactive because their configuration is incomplete")
        return
    }
    val client = createClient()
    val delivery =
        GuestBookingNoticeDelivery(
            queue,
            publication,
            cutoff,
            bot,
            clock,
            telegramGuestBookingTransport(client, "https://api.telegram.org/bot$token/sendMessage"),
            branded = { entry, club, request, dispatch ->
                attributes.getOrNull(com.example.bot.routes.ClubBotDelivery)?.booking(entry, club, request, dispatch)
            },
        )
    monitor.subscribe(ApplicationStarted) {
        launch {
            while (isActive) {
                try {
                    delivery.runOnce()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    noticeLogger.warn("Guest booking notice poll failed")
                }
                delay(POLL_MILLIS)
            }
        }
    }
    monitor.subscribe(ApplicationStopped) { client.close() }
}

internal fun noticeHttpClient(): HttpClient =
    HttpClient(CIO) {
        followRedirects = false
        expectSuccess = false
        engine {
            requestTimeout = TELEGRAM_TIMEOUT_MS
            endpoint { connectAttempts = 1 }
        }
    }

internal fun telegramGuestBookingTransport(
    client: HttpClient,
    endpoint: String,
): suspend (JsonObject) -> TelegramBookingReply =
    { payload ->
        val response =
            client.post(endpoint) {
                contentType(ContentType.Application.Json)
                setBody(payload.toString())
            }
        TelegramBookingReply(response.status.value, response.bodyAsText())
    }

internal fun JsonObject.number(key: String): Int? =
    (get(key) as? JsonPrimitive)?.takeUnless(JsonPrimitive::isString)?.intOrNull

private fun bookingNoticeText(
    notice: GuestBookingNotice,
    details: GuestBookingNoticeDetails,
): String {
    val zone = ZoneId.of(details.zone)
    val heading =
        when (notice.kind) {
            GuestBookingNoticeKind.CONFIRMED -> "Бронь подтверждена"
            GuestBookingNoticeKind.CANCELLED -> "Бронь отменена"
            GuestBookingNoticeKind.MOVED -> "Условия брони изменились"
        }
    return buildString {
        appendLine("$heading · ${WHEN.format(notice.createdAt.atZone(zone))}")
        appendLine(details.clubName)
        appendLine("Операционная ночь: ${DATE.format(LocalDate.parse(details.businessDate))}")
        appendLine("${WHEN.format(details.start.atZone(zone))} — ${WHEN.format(details.end.atZone(zone))}")
        append("Стол: ${details.table}")
        if (notice.kind != GuestBookingNoticeKind.CANCELLED) {
            details.arrival?.let {
                append("\nЗаявленное время прихода: ${WHEN.format(it.atZone(zone))}")
            }
            details.retentionMinutes?.takeIf { it > 0 }?.let {
                append("\nОжидание после заявленного времени: $it мин.")
            }
            details.agreedMinor?.takeIf { it > 0 }?.let {
                val amount = BigDecimal.valueOf(it, MONEY_SCALE).stripTrailingZeros().toPlainString()
                append("\nСогласованный депозит: $amount ₽")
            }
        }
        append("\nАктуальный статус — в карточке брони.")
    }
}

private val noticeLogger = LoggerFactory.getLogger("GuestBookingNoticeDelivery")
internal val BOT_NAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")
private val DATE = DateTimeFormatter.ofPattern("dd.MM.uuuu")
private val WHEN = DateTimeFormatter.ofPattern("dd.MM.uuuu HH:mm")
internal val TELEGRAM_SUCCESS = 200..299
internal val TELEGRAM_SERVER_ERRORS = 500..599
internal const val TOO_MANY_REQUESTS = 429
internal const val RETRY_STEP_SECONDS = 15L
private const val MAX_RETRY_SECONDS = 86_400L
internal const val DEFAULT_RATE_LIMIT_SECONDS = 30L
private const val TELEGRAM_TIMEOUT_MS = 8_000L
private const val MONEY_SCALE = 2
private const val POLL_MILLIS = 1_000L
