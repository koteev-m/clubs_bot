package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.PersonalNoticePacing
import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.workers.GuestBookingNoticeDelivery
import com.example.bot.workers.GuestClubNewsDelivery
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.StaffNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.fail

internal class TrialWorkers(
    private val source: DataSource,
    private val club: String,
    private val time: DeskClock,
    private val start: Instant,
) {
    private val clubs = setOf(club.toLong())
    private val publication = GuestPublication(clubs)
    private val budget = PersonalNoticeSendBudget(PersonalNoticePacing(source, time))

    fun booking(send: suspend (JsonObject) -> TelegramBookingReply) =
        GuestBookingNoticeDelivery(GuestBookingNoticeQueue(source, time), publication, start, TRIAL_BOT, time, send)

    fun staff(send: suspend (JsonObject) -> TelegramBookingReply): StaffNoticeDelivery {
        // Support and finance enqueue against UTC. Catch up after the command, without rewinding a simulated restart.
        val now = Instant.now().plusMillis(1).truncatedTo(ChronoUnit.MICROS)
        time.time = maxOf(time.instant(), now)
        return StaffNoticeDelivery(StaffNoticeQueue(source, clubs, time), start, TRIAL_BOT, time, budget, send)
    }

    fun news(send: suspend (JsonObject) -> TelegramBookingReply) =
        GuestClubNewsDelivery(GuestClubNews(source, publication, time).queue, start, TRIAL_BOT, budget, send)

    suspend fun staffLink(
        trial: NotificationTrialGate,
        step: TrialStep,
        kind: String,
    ): String {
        val sql = "SELECT link_id FROM staff_notices WHERE club_id=? AND kind=? AND status='QUEUED' AND attempts=0"
        val link =
            source.connection.use { db ->
                db.prepareStatement(sql).use { query ->
                    query.setLong(1, club.toLong())
                    query.setString(2, kind)
                    query.executeQuery().use { rows ->
                        assertTrue(rows.next(), "Expected queued $step")
                        rows.getString(1).also { assertFalse(rows.next()) }
                    }
                }
            }
        assertTrue(staff { trial.accept(step, "wn_$link", it) }.runOnce())
        return link
    }

    suspend fun verifyRestart() {
        val before = source.queueSnapshot()
        time.time = time.time.plusSeconds(180)
        val next = TrialWorkers(source, club, time, start)
        val unexpected: suspend (JsonObject) -> TelegramBookingReply = { fail("Delivery repeated after restart") }
        assertFalse(next.booking(unexpected).runOnce())
        assertFalse(next.staff(unexpected).runOnce())
        assertFalse(next.news(unexpected).runOnce())
        assertEquals(before, source.queueSnapshot())
    }
}
