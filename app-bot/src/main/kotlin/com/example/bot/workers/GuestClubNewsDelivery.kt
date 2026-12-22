package com.example.bot.workers

import com.example.bot.data.client.onboarding.GuestNewsOutcome
import com.example.bot.data.client.onboarding.GuestNewsQueue
import com.example.bot.data.client.onboarding.GuestNewsSend
import com.example.bot.data.client.onboarding.GuestNewsTopic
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
import kotlinx.serialization.json.put
import org.slf4j.LoggerFactory
import java.time.Instant

internal class GuestClubNewsDelivery(
    private val queue: GuestNewsQueue,
    private val cutoff: Instant,
    private val botName: String,
    private val budget: PersonalNoticeSendBudget,
    private val telegram: suspend (JsonObject) -> TelegramBookingReply,
) {
    suspend fun runOnce(): Boolean =
        budget.send {
            val claim = queue.claim(cutoff)
            val send = claim?.let { queue.begin(it) } ?: return@send false
            val ready = queue.canStart(send)
            if (ready) dispatch(send)
            ready
        }

    private suspend fun dispatch(send: GuestNewsSend) {
        val result =
            try {
                classify(telegram(payload(send)).also { budget.recordRateLimit(it) }, send.attempt)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                Result(GuestNewsOutcome.UNKNOWN)
            }
        queue.finish(send, result.outcome, result.messageId, result.wait, result.throttled)
    }

    private fun payload(send: GuestNewsSend): JsonObject {
        val button = if (send.topic == GuestNewsTopic.EVENTS) "Открыть вечеринку" else "Открыть в Night Concierge"
        return buildJsonObject {
            put("chat_id", send.chat)
            put("text", send.text)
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
                                            put("text", button)
                                            put("url", "https://t.me/$botName?startapp=${send.startParam}")
                                        },
                                    )
                                },
                            )
                        },
                    )
                },
            )
        }
    }
}

private data class Result(
    val outcome: GuestNewsOutcome,
    val messageId: Int? = null,
    val wait: Long = 0,
    val throttled: Boolean = false,
)

private fun classify(
    reply: TelegramBookingReply,
    attempt: Int,
): Result {
    val body = Json.parseToJsonElement(reply.body) as? JsonObject
    val ok = (body?.get("ok") as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
    val messageId = (body?.get("result") as? JsonObject)?.number("message_id")?.takeIf { it > 0 }
    val error = body?.number("error_code")
    return when {
        reply.status in TELEGRAM_SUCCESS && ok == true && messageId != null -> Result(GuestNewsOutcome.SENT, messageId)
        ok != false || error != reply.status -> Result(GuestNewsOutcome.UNKNOWN)
        error == TOO_MANY_REQUESTS -> {
            val wait = (body["parameters"] as? JsonObject)?.number("retry_after")?.takeIf { it > 0 }
            Result(GuestNewsOutcome.RETRY, wait = wait?.toLong() ?: 30L, throttled = true)
        }
        error in TELEGRAM_SERVER_ERRORS -> Result(GuestNewsOutcome.RETRY, wait = attempt * 30L)
        error in TELEGRAM_CLIENT_ERRORS -> Result(GuestNewsOutcome.FAILED)
        else -> Result(GuestNewsOutcome.UNKNOWN)
    }
}

internal fun Application.installGuestClubNewsDelivery(
    queue: GuestNewsQueue,
    activation: String?,
    botUsername: String?,
    token: String,
    budget: PersonalNoticeSendBudget,
) {
    if (activation.isNullOrBlank()) return
    val cutoff = runCatching { Instant.parse(activation) }.getOrNull()
    val bot = botUsername?.removePrefix("@")?.takeIf(NEWS_BOT_NAME::matches)
    if (cutoff == null || bot == null || token.isBlank()) {
        newsLogger.warn("Guest club news delivery is disabled because configuration is incomplete")
        return
    }
    val client = noticeHttpClient()
    val transport = telegramGuestBookingTransport(client, "https://api.telegram.org/bot$token/sendMessage")
    val worker = GuestClubNewsDelivery(queue, cutoff, bot, budget, transport)
    monitor.subscribe(ApplicationStarted) {
        launch {
            while (isActive) {
                try {
                    worker.runOnce()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    newsLogger.warn("Guest club news dispatch failed")
                }
                delay(1_000)
            }
        }
    }
    monitor.subscribe(ApplicationStopped) { client.close() }
}

private val newsLogger = LoggerFactory.getLogger("GuestClubNewsDelivery")
private val NEWS_BOT_NAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")

private val TELEGRAM_CLIENT_ERRORS = 400..499
