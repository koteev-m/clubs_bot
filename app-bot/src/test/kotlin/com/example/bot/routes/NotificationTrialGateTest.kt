package com.example.bot.routes

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonArray
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.junit.jupiter.api.Test
import kotlin.test.assertFailsWith

internal class NotificationTrialGateTest {
    private val clock = DeskClock()
    private val step = TrialStep.REPORT
    private val plan = listOf(step to 42L)
    private val report = "Финансовый отчёт за смену готов · 01.01.2026 12:00\nFirst\nКлубная ночь · 31.12.2025"

    private fun payload(
        chat: Long = 42,
        link: String = "wn_report",
        text: String = report,
    ) = buildJsonObject {
        put("chat_id", chat)
        put("text", text)
        putJsonObject("reply_markup") {
            putJsonArray("inline_keyboard") {
                addJsonArray {
                    addJsonObject {
                        put("text", "Открыть отчёт")
                        put("url", "https://t.me/$TRIAL_BOT?startapp=$link")
                    }
                }
            }
        }
    }

    @Test
    fun `wrong recipient link private text and extra fields stop the trial permanently`() {
        val invalid =
            listOf(
                payload(chat = 43),
                payload(link = "wn_other"),
                payload(text = report.replace("First", "Second")),
                payload(text = "$report\nВыручка 100 ₽"),
                JsonObject(payload() + ("caption" to JsonPrimitive("Частное сообщение"))),
            )
        for (body in invalid) {
            val gate = NotificationTrialGate(clock, clock.instant(), plan)
            assertFailsWith<AssertionError> { gate.accept(step, "wn_report", body) }
            assertFailsWith<AssertionError> { gate.accept(step, "wn_report", payload()) }
            assertFailsWith<AssertionError> { gate.verifyComplete() }
        }
    }

    @Test
    fun `duplicate step nonprivate target wrong order expired or extra call cannot pass`() {
        val start = clock.instant()
        assertFailsWith<IllegalArgumentException> { NotificationTrialGate(clock, start, plan + plan) }
        assertFailsWith<IllegalArgumentException> { NotificationTrialGate(clock, start, listOf(step to -1L)) }
        val ordered = NotificationTrialGate(clock, start, listOf(TrialStep.TASK to 43L) + plan)
        assertFailsWith<AssertionError> { ordered.accept(step, "wn_report", payload()) }
        val trial = NotificationTrialGate(clock, start, plan)
        trial.accept(step, "wn_report", payload())
        trial.verifyComplete()
        assertFailsWith<AssertionError> { trial.accept(step, "wn_report", payload()) }
        clock.time = start.plusSeconds(900)
        val expired = NotificationTrialGate(clock, start, plan)
        assertFailsWith<AssertionError> { expired.accept(step, "wn_report", payload()) }
    }
}
