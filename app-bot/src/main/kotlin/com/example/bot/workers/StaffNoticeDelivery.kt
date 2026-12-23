package com.example.bot.workers

import com.example.bot.data.client.onboarding.PersonalNoticePacing
import com.example.bot.data.client.onboarding.StaffNoticeAttempt
import com.example.bot.data.client.onboarding.StaffNoticeCategory
import com.example.bot.data.client.onboarding.StaffNoticeKind
import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.data.client.onboarding.StaffNoticeStatus
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStarted
import io.ktor.server.application.ApplicationStopped
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.slf4j.LoggerFactory
import java.time.Clock
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource

/** One process-wide budget for the new staff and club-news senders. Reserve before their final access check. */
internal class PersonalNoticeSendBudget(
    private val pacing: PersonalNoticePacing? = null,
) {
    private val lock = Mutex()
    private var nextSend: TimeMark? = null
    private var unsavedCooldown: TimeMark? = null

    suspend fun send(action: suspend () -> Boolean): Boolean =
        lock.withLock {
            nextSend?.let { delay(-it.elapsedNow()) }
            if (unsavedCooldown?.hasNotPassedNow() == true || pacing?.ready() == false) return@withLock false
            var used = true
            try {
                action().also { used = it }
            } finally {
                if (used) nextSend = TimeSource.Monotonic.markNow() + 1.seconds
            }
        }

    /** Called from inside send, before the local queue records the reply. */
    suspend fun recordRateLimit(reply: TelegramBookingReply) {
        if (reply.status != TOO_MANY_REQUESTS) return
        val body = runCatching { Json.parseToJsonElement(reply.body) as? JsonObject }.getOrNull() ?: return
        val ok = (body["ok"] as? JsonPrimitive)?.takeUnless(JsonPrimitive::isString)?.booleanOrNull
        if (ok == false && body.number("error_code") == TOO_MANY_REQUESTS) {
            val wait = (body["parameters"] as? JsonObject)?.number("retry_after")?.takeIf { it > 0 }
            val seconds = wait?.toLong() ?: DEFAULT_RATE_LIMIT_SECONDS
            unsavedCooldown = TimeSource.Monotonic.markNow() + seconds.seconds
            if (pacing != null) {
                try {
                    pacing.defer(seconds)
                    unsavedCooldown = null
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    staffNoticeLogger.warn("Shared Telegram cooldown could not be saved")
                }
            }
        }
    }
}

internal class StaffNoticeDelivery(
    private val queue: StaffNoticeQueue,
    private val from: Instant,
    private val bot: String,
    private val clock: Clock,
    private val budget: PersonalNoticeSendBudget,
    private val transport: suspend (JsonObject) -> TelegramBookingReply,
) {
    suspend fun runOnce(): Boolean =
        budget.send {
            val claim = queue.begin(from) ?: return@send false
            val attempt = queue.prepareSend(claim)
            if (attempt == null) {
                queue.finish(claim, StaffNoticeStatus.DISCARDED)
                return@send false
            }
            val message =
                try {
                    attempt.payload(bot)
                } catch (_: DateTimeException) {
                    queue.finish(attempt, StaffNoticeStatus.FAILED)
                    return@send false
                }
            val reply =
                try {
                    transport(message).also { budget.recordRateLimit(it) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    queue.finish(attempt, StaffNoticeStatus.UNKNOWN)
                    return@send true
                }
            finish(attempt, reply)
            true
        }

    private suspend fun finish(
        attempt: StaffNoticeAttempt,
        reply: TelegramBookingReply,
    ) {
        val body = runCatching { Json.parseToJsonElement(reply.body) as? JsonObject }.getOrNull()
        val ok = (body?.get("ok") as? JsonPrimitive)?.takeUnless(JsonPrimitive::isString)?.booleanOrNull
        val id = (body?.get("result") as? JsonObject)?.number("message_id")?.takeIf { it > 0 }
        val error = body?.number("error_code")
        when {
            ok == true && reply.status in TELEGRAM_SUCCESS && id != null ->
                queue.finish(attempt, StaffNoticeStatus.SENT, messageId = id)
            ok != false || error == null || error != reply.status ->
                queue.finish(attempt, StaffNoticeStatus.UNKNOWN)
            attempt.attempt < STAFF_MAX_ATTEMPTS && (error == TOO_MANY_REQUESTS || error in TELEGRAM_SERVER_ERRORS) -> {
                val waitFor =
                    if (error == TOO_MANY_REQUESTS) {
                        (body["parameters"] as? JsonObject)?.number("retry_after")?.takeIf { it > 0 }?.toLong()
                            ?: DEFAULT_RATE_LIMIT_SECONDS
                    } else {
                        attempt.attempt * RETRY_STEP_SECONDS
                    }
                queue.finish(attempt, StaffNoticeStatus.QUEUED, retryAt = clock.instant().plusSeconds(waitFor))
            }
            else -> queue.finish(attempt, StaffNoticeStatus.FAILED)
        }
    }
}

internal fun Application.installStaffNoticeDelivery(
    queue: StaffNoticeQueue,
    activation: String?,
    username: String?,
    token: String,
    clock: Clock,
    budget: PersonalNoticeSendBudget,
) {
    val from = activation?.let { runCatching { Instant.parse(it) }.getOrNull() }
    val bot = username?.removePrefix("@")?.takeIf(BOT_NAME::matches)
    if (from == null || bot == null || token.isBlank()) return
    val client = noticeHttpClient()
    val worker =
        StaffNoticeDelivery(
            queue,
            from,
            bot,
            clock,
            budget,
            telegramGuestBookingTransport(client, "https://api.telegram.org/bot$token/sendMessage"),
        )
    monitor.subscribe(ApplicationStarted) {
        launch {
            while (isActive) {
                try {
                    if (!worker.runOnce()) delay(STAFF_POLL_MILLIS)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    staffNoticeLogger.warn("Staff notification processing failed")
                    delay(STAFF_ERROR_POLL_MILLIS)
                }
            }
        }
    }
    monitor.subscribe(ApplicationStopped) { client.close() }
}

internal fun StaffNoticeAttempt.noticeText(): String {
    val label =
        when (kind) {
            StaffNoticeKind.CONFIRMED -> "Бронь подтверждена"
            StaffNoticeKind.CANCELLED -> "Бронь отменена"
            StaffNoticeKind.MOVED -> "Изменён стол или время прихода"
            StaffNoticeKind.CHANGED -> "Бронь изменена"
            StaffNoticeKind.SEATED -> "Гости за столом"
            StaffNoticeKind.LATE -> "Гости пришли с опозданием"
            StaffNoticeKind.RELEASED -> "Стол освобождён"
            StaffNoticeKind.SHIFT_OPENED -> "Смена открыта"
            StaffNoticeKind.SHIFT_CLOSED -> "Смена закрыта"
            StaffNoticeKind.REPORT_READY -> "Финансовый отчёт за смену готов"
            StaffNoticeKind.TASK_ASSIGNED -> "Вам поручена новая задача"
            StaffNoticeKind.TICKET_CREATED -> "Новое обращение гостя"
            StaffNoticeKind.GUEST_MESSAGE -> "Новое сообщение гостя"
        }
    val local = occurredAt.atZone(ZoneId.of(zone))
    return buildString {
        appendLine("$label · ${staffNoticeTime.format(local)}")
        append(clubName)
        if (kind == StaffNoticeKind.TASK_ASSIGNED) return@buildString
        if (table != null) append(" · стол № $table")
        appendLine()
        val date = businessDate?.let { staffNoticeDate.format(LocalDate.parse(it)) }
        append(if (date == null) "Клубная ночь не определена" else "Клубная ночь · $date")
    }
}

private fun StaffNoticeAttempt.payload(bot: String): JsonObject =
    buildJsonObject {
        put("chat_id", telegram)
        put("text", noticeText())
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
                                        put(
                                            "text",
                                            when (kind.category) {
                                                StaffNoticeCategory.BOOKINGS -> "Открыть бронь"
                                                StaffNoticeCategory.TABLES ->
                                                    if (kind == StaffNoticeKind.LATE) {
                                                        "Открыть бронь"
                                                    } else {
                                                        "Открыть стол"
                                                    }
                                                StaffNoticeCategory.SHIFTS -> "Состояние смены"
                                                StaffNoticeCategory.REPORTS -> "Открыть отчёт"
                                                StaffNoticeCategory.TASKS -> "Открыть поручение"
                                                StaffNoticeCategory.SUPPORT -> "Открыть обращение"
                                            },
                                        )
                                        put("url", "https://t.me/$bot?startapp=wn_$link")
                                    },
                                )
                            },
                        )
                    },
                )
            },
        )
    }

private val staffNoticeTime = DateTimeFormatter.ofPattern("dd.MM.uuuu HH:mm", Locale.ROOT)
private val staffNoticeDate = DateTimeFormatter.ofPattern("dd.MM.uuuu", Locale.ROOT)
private val staffNoticeLogger = LoggerFactory.getLogger("StaffNoticeDelivery")

private const val STAFF_MAX_ATTEMPTS = 3
private const val STAFF_POLL_MILLIS = 1_500L
private const val STAFF_ERROR_POLL_MILLIS = 5_000L
