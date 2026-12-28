package com.example.bot.routes

import com.example.bot.workers.TelegramBookingReply
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.Clock
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

internal const val TRIAL_BOT = "synthetic_bot"

internal enum class TrialStep(
    val button: String,
    val heading: String,
) {
    GUEST_CONFIRM("Открыть мою бронь", "Бронь подтверждена"),
    TEAM_CONFIRM("Открыть бронь", "Бронь подтверждена"),
    GUEST_CANCEL("Открыть мою бронь", "Бронь отменена"),
    TEAM_CANCEL("Открыть бронь", "Бронь отменена"),
    TICKET("Открыть обращение", "Новое обращение гостя"),
    EVENT("Открыть вечеринку", ""),
    TASK("Открыть поручение", "Вам поручена новая задача"),
    REPORT("Открыть отчёт", "Финансовый отчёт за смену готов"),
}

/** In-memory transport only. The two booking events legitimately share a guest link. */
internal class NotificationTrialGate(
    private val clock: Clock,
    private val start: Instant,
    private val plan: List<Pair<TrialStep, Long>>,
) {
    private var calls = 0
    private var stopped = false

    init {
        require(plan.size in 1..6 && plan.map { it.first }.distinct().size == plan.size)
        require(plan.all { it.second > 0 })
    }

    @Synchronized
    fun accept(
        step: TrialStep,
        target: String,
        payload: JsonObject,
        preview: String? = null,
    ): TelegramBookingReply {
        // Fail closed even when a worker converts an invalid payload exception to UNKNOWN.
        if (stopped) fail("Stopped notification trial")
        stopped = true
        val (expected, chat) = plan.getOrNull(calls) ?: fail("Unexpected extra delivery")
        assertEquals(expected, step)
        assertTrue(clock.instant() in start..<start.plusSeconds(900))
        assertEquals(setOf("chat_id", "text", "reply_markup"), payload.keys)
        assertEquals(JsonPrimitive(chat), payload["chat_id"])
        val markup = payload.getValue("reply_markup").jsonObject
        assertEquals(setOf("inline_keyboard"), markup.keys)
        val button =
            markup
                .getValue("inline_keyboard")
                .jsonArray
                .single()
                .jsonArray
                .single()
                .jsonObject
        assertEquals(setOf("text", "url"), button.keys)
        assertEquals(JsonPrimitive(step.button), button["text"])
        assertEquals(JsonPrimitive("https://t.me/$TRIAL_BOT?startapp=$target"), button["url"])
        val text = payload.getValue("text").jsonPrimitive
        assertTrue(text.isString)
        if (step == TrialStep.EVENT) {
            assertTrue(!preview.isNullOrBlank() && text.content == preview)
        } else {
            assertTrue(template(step).matches(text.content), "Unexpected text for $step")
        }
        calls++
        stopped = false
        return TelegramBookingReply(200, """{"ok":true,"result":{"message_id":$calls}}""")
    }

    fun verifyComplete() {
        assertTrue(!stopped)
        assertEquals(plan.size, calls)
    }

    private fun template(step: TrialStep): Regex {
        val date = """\d{2}\.\d{2}\.\d{4}"""
        val hour = """\d{2}:\d{2}"""
        val title = "${step.heading} · $date $hour"
        val night = "Клубная ночь · $date"
        val table = "First · стол № 1"
        return when (step) {
            TrialStep.GUEST_CONFIRM ->
                Regex("${step.heading}\n$table\nЖдём вас $date в $hour[.](\nЕсли задержитесь, подождём [0-9]+ мин[.])?")
            TrialStep.GUEST_CANCEL -> Regex("${step.heading}\n$table\n$date в $hour")
            TrialStep.TEAM_CONFIRM, TrialStep.TEAM_CANCEL -> Regex("$title\n$table\n$night")
            TrialStep.TICKET -> Regex("$title\nFirst\nКлубная ночь не определена")
            TrialStep.TASK -> Regex("$title\nFirst")
            TrialStep.REPORT -> Regex("$title\nFirst\n$night")
            TrialStep.EVENT -> error("Compare news with the approved preview")
        }
    }
}
