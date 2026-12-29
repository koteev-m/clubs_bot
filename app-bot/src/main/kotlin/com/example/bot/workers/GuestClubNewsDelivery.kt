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
import kotlinx.serialization.json.JsonObject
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
                val reply = telegram(payload(send)).classifyNotice()
                budget.recordRateLimit(reply)
                when (reply) {
                    is NoticeReply.Sent -> Result(GuestNewsOutcome.SENT, reply.messageId)
                    is NoticeReply.RateLimited ->
                        Result(
                            GuestNewsOutcome.RETRY,
                            wait = reply.retryAfterSeconds,
                            throttled = true,
                        )
                    NoticeReply.Temporary -> Result(GuestNewsOutcome.RETRY, wait = send.attempt * 30L)
                    NoticeReply.Rejected -> Result(GuestNewsOutcome.FAILED)
                    NoticeReply.Unknown -> Result(GuestNewsOutcome.UNKNOWN)
                }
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
