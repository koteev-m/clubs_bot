package com.example.bot.routes

import com.example.bot.data.client.onboarding.PersonalNoticePacing
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.workers.TelegramBookingReply
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.io.IOException
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.fail

internal open class NotificationRehearsalTest : GuestClubNewsFixture() {
    private fun rehearse(block: suspend ApplicationTestBuilder.(DataSource, Fixture, DeskClock, Instant) -> Unit) =
        database { source ->
            val f = prepare(source)
            val started = Instant.now().truncatedTo(ChronoUnit.SECONDS)
            assertTrue(source.queueSnapshot().values.all { it.isEmpty() })
            for (stream in streams.keys) source.switchStream(f.club, stream, "enable")
            val time = DeskClock().apply { time = time.truncatedTo(ChronoUnit.MICROS) }
            val news = reopen(source, f, time)
            withGuestApp(
                source,
                f,
                guestTime = time.instant(),
                installExtra = { application { guestClubNewsRoutes(news) { TEST_BOT_TOKEN } } },
            ) { block(source, f, time, started) }
        }

    @Test
    fun `confirmation cancellation support and event reach exactly their authorized cards`() =
        rehearse { source, f, time, start ->
            val trial =
                NotificationTrialGate(
                    time,
                    start,
                    listOf(
                        TrialStep.GUEST_CONFIRM to CABINET_GUEST,
                        TrialStep.TEAM_CONFIRM to SECOND_MANAGER,
                        TrialStep.GUEST_CANCEL to CABINET_GUEST,
                        TrialStep.TEAM_CANCEL to SECOND_MANAGER,
                        TrialStep.TICKET to THIRD_MANAGER,
                        TrialStep.EVENT to CABINET_GUEST,
                    ),
                )
            val workers = TrialWorkers(source, f.club, time, start)
            val roster = "$C/clubs/${f.club}/managers"
            val team = ok(roster, SECOND_MANAGER)
            val floor =
                team
                    .getValue("assignments")
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("id")
            for (permission in listOf("support.view", "support.reply", "support.status.manage")) {
                ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), floor, permission))
            }
            subscribe(f.club, SECOND_MANAGER, "BOOKINGS")
            subscribe(f.club, THIRD_MANAGER, "SUPPORT")
            assertEquals(HttpStatusCode.OK, settings(prefs(f), 0, listOf("EVENTS")).first)
            assertEquals(HttpStatusCode.OK, settings(prefs(f), 0, listOf("MUSIC"), user = FOREIGN).first)

            val booking = book(f)
            val path = "/api/guest-cabinet/clubs/${f.club}/bookings/$booking/cancel"
            bookingCards(f, workers, trial, booking, cancelled = false)
            repeat(2) { assertEquals("CANCELLED", ok(path, CABINET_GUEST, obj()).string("status")) }
            bookingCards(f, workers, trial, booking, cancelled = true)
            support(f, workers, trial, source)
            ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), floor, "support.view", false))
            val ticketLink = source.scalar("SELECT link_id FROM staff_notices WHERE kind='TICKET_CREATED'")
            assertEquals(HttpStatusCode.NotFound, requestAs("$C/staff-notices/$ticketLink", THIRD_MANAGER).status)

            val staff = staffPath(f.club)
            val draft = preview(staff, f.night)
            assertEquals("1", draft.string("audience"))
            repeat(2) { assertEquals("1", confirm(staff, draft.string("id")).string("total")) }
            val target = "gc_${f.club}_e_${f.night}"
            assertTrue(workers.news { trial.accept(TrialStep.EVENT, target, it, draft.string("text")) }.runOnce())
            val home = ok("/api/guest-cabinet?club=${f.club}", CABINET_GUEST)
            assertTrue(home.getValue("nights").jsonArray.any { it.jsonObject.string("id") == f.night })
            trial.verifyComplete()
            assertSent(source, f.club, mapOf("BOOKING" to 2, "STAFF" to 3, "NEWS" to 1))
            workers.verifyRestart()
        }

    private suspend fun ApplicationTestBuilder.subscribe(
        club: String,
        user: Long,
        topic: String,
    ) {
        val path = "$C/clubs/$club/staff-notices/settings"
        val body = JsonObject(obj("category" to topic) + ("enabled" to JsonPrimitive(true)))
        assertEquals("false", ok(path, user).string(topic))
        assertEquals("true", ok(path, user, body).string(topic))
    }

    private suspend fun ApplicationTestBuilder.book(f: Fixture): String {
        val path = "/api/guest-cabinet/clubs/${f.club}"
        val hold = ok("$path/holds", CABINET_GUEST, obj("nightId" to f.night, "tableId" to f.table))
        val key = UUID.randomUUID().toString()
        val body = confirmation(f, hold, 2)
        val result = ok("$path/bookings", CABINET_GUEST, body, key = key)
        assertEquals(result, ok("$path/bookings", CABINET_GUEST, body, key = key))
        return result.string("id")
    }

    private suspend fun ApplicationTestBuilder.bookingCards(
        f: Fixture,
        workers: TrialWorkers,
        trial: NotificationTrialGate,
        booking: String,
        cancelled: Boolean,
    ) {
        val guest = if (cancelled) TrialStep.GUEST_CANCEL else TrialStep.GUEST_CONFIRM
        val staff = if (cancelled) TrialStep.TEAM_CANCEL else TrialStep.TEAM_CONFIRM
        val status = if (cancelled) "CANCELLED" else "BOOKED"
        val address = "gc_${f.club}_b_$booking"
        assertTrue(workers.booking { trial.accept(guest, address, it) }.runOnce())
        val home = "/api/guest-cabinet?club=${f.club}"
        val own =
            ok(home, CABINET_GUEST)
                .getValue("bookings")
                .jsonArray
                .single()
                .jsonObject
        assertEquals(booking, own.string("id"))
        assertEquals(status, own.string("status"))
        assertTrue(ok(home, FOREIGN).getValue("bookings").jsonArray.isEmpty())

        val link = workers.staffLink(trial, staff, if (cancelled) "CANCELLED" else "CONFIRMED")
        val url = "$C/staff-notices/$link"
        assertEquals(HttpStatusCode.NotFound, requestAs(url, THIRD_MANAGER).status)
        val card = ok(url, SECOND_MANAGER)
        assertEquals(f.club, card.string("clubId"))
        assertEquals("BOOKINGS", card.string("category"))
        assertEquals(booking, card.string("subjectId"))
        assertEquals(f.night, card.string("nightId"))
        val night = ok("$C/clubs/${f.club}/operations/nights/${f.night}", SECOND_MANAGER)
        val item =
            night
                .getValue("bookings")
                .jsonArray
                .single()
                .jsonObject
        assertEquals(booking, item.string("id"))
        assertEquals(status, item.string("status"))
    }

    private suspend fun ApplicationTestBuilder.support(
        f: Fixture,
        workers: TrialWorkers,
        trial: NotificationTrialGate,
        source: DataSource,
    ) {
        val root = "/api/guest-club-support/${f.club}/tickets"
        val question = "Закрытый вопрос"
        val body =
            JsonObject(
                obj("topic" to "booking", "text" to question) + ("clubId" to JsonPrimitive(f.club.toLong())),
            )
        val key = UUID.randomUUID().toString()
        val response = requestAs(root, CABINET_GUEST, body, key = key)
        assertEquals(HttpStatusCode.Created, response.status)
        assertEquals(response.bodyAsText(), requestAs(root, CABINET_GUEST, body, key = key).bodyAsText())
        val url = "$C/staff-notices/" + workers.staffLink(trial, TrialStep.TICKET, "TICKET_CREATED")
        assertEquals(HttpStatusCode.NotFound, requestAs(url, SECOND_MANAGER).status)
        val card = ok(url, THIRD_MANAGER)
        assertEquals(f.club, card.string("clubId"))
        assertEquals("SUPPORT", card.string("category"))
        val ticket = source.scalar("SELECT id FROM tickets")
        assertEquals(ticket, card.string("subjectId"))
        val detail = ok("$root/$ticket", THIRD_MANAGER)
        assertEquals(ticket, detail.getValue("ticket").jsonObject.string("id"))
        assertEquals(
            question,
            detail
                .getValue("messages")
                .jsonArray
                .single()
                .jsonObject
                .string("text"),
        )
    }

    @Test
    fun `lost confirmation cannot replay while cancellation and independent consent changes proceed`() =
        rehearse { source, f, time, start ->
            val prefs = prefs(f)
            val author = staffPath(f.club)
            assertEquals(HttpStatusCode.OK, settings(prefs, 0, listOf("EVENTS")).first)
            subscribe(f.club, SECOND_MANAGER, "BOOKINGS")
            val booking = book(f)
            val worker = TrialWorkers(source, f.club, time, start)
            val lost = NotificationTrialGate(time, start, listOf(TrialStep.GUEST_CONFIRM to CABINET_GUEST))
            val entered = CompletableDeferred<Unit>()
            val resume = CompletableDeferred<Unit>()
            val pending =
                worker.booking {
                    lost.accept(TrialStep.GUEST_CONFIRM, "gc_${f.club}_b_$booking", it)
                    entered.complete(Unit)
                    resume.await()
                    throw IOException("synthetic lost reply")
                }
            coroutineScope {
                val first = async { pending.runOnce() }
                try {
                    withTimeout(10_000) { entered.await() }
                    ok("/api/guest-cabinet/clubs/${f.club}/bookings/$booking/cancel", CABINET_GUEST, obj())
                    assertFalse(worker.booking { fail("Concurrent dispatch for the in-flight booking") }.runOnce())
                } finally {
                    resume.complete(Unit)
                }
                assertTrue(first.await())
            }
            lost.verifyComplete()
            val original = "FROM guest_booking_notices WHERE kind='CONFIRMED'"
            assertEquals("UNKNOWN", source.scalar("SELECT status $original"))
            confirm(author, preview(author, f.night).string("id"))
            assertEquals(HttpStatusCode.OK, settings(prefs, 1, emptyList()).first)
            assertEquals(HttpStatusCode.OK, settings(prefs, 2, listOf("EVENTS")).first)
            val reopened = TrialWorkers(source, f.club, time, start)
            assertFalse(reopened.news { fail("Old consent cannot authorize the campaign") }.runOnce())
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))
            val gate = NotificationTrialGate(time, start, listOf(TrialStep.GUEST_CANCEL to CABINET_GUEST))
            assertTrue(
                reopened.booking { gate.accept(TrialStep.GUEST_CANCEL, "gc_${f.club}_b_$booking", it) }.runOnce(),
            )
            gate.verifyComplete()
            assertEquals("SENT", source.scalar("SELECT status FROM guest_booking_notices WHERE kind='CANCELLED'"))
            assertEquals("1", source.scalar("SELECT attempts $original"))
            assertEquals("UNKNOWN", source.scalar("SELECT status $original"))
            val off = JsonObject(obj("category" to "BOOKINGS") + ("enabled" to JsonPrimitive(false)))
            ok("$C/clubs/${f.club}/staff-notices/settings", SECOND_MANAGER, off)
            subscribe(f.club, SECOND_MANAGER, "BOOKINGS")
            repeat(2) { assertFalse(reopened.staff { fail("Old staff opt-in") }.runOnce()) }
            assertEquals(
                "2",
                source.scalar("SELECT COUNT(*) FROM staff_notices WHERE status='DISCARDED' AND attempts=0"),
            )
            reopened.verifyRestart()
        }

    @Test
    fun `conflicting temporary rejection cannot replay a booking after restart`() =
        rehearse { source, f, time, start ->
            book(f)
            var calls = 0

            suspend fun dispatch() =
                TrialWorkers(source, f.club, time, start)
                    .booking {
                        calls++
                        TelegramBookingReply(200, """{"ok":false,"error_code":503}""")
                    }.runOnce()

            assertTrue(dispatch())
            val first = source.scalar("SELECT status FROM guest_booking_notices")
            time.time = time.time.plusSeconds(180)
            val replay = dispatch()
            assertEquals("UNKNOWN", first, "restart dispatched=$replay, transport calls=$calls")
            assertFalse(replay)
            assertEquals(1, calls)
            assertUnknown(source, "guest_booking_notices")
        }

    @Test
    fun `mixed success and error cannot mark sent retry or block other queues`() =
        rehearse { source, f, time, start ->
            subscribe(f.club, SECOND_MANAGER, "BOOKINGS")
            assertEquals(HttpStatusCode.OK, settings(prefs(f), 0, listOf("EVENTS")).first)
            book(f)
            val author = staffPath(f.club)
            confirm(author, preview(author, f.night).string("id"))
            val workers = TrialWorkers(source, f.club, time, start)
            val conflict = TelegramBookingReply(429, """{"ok":false,"error_code":429,"result":{"message_id":7}}""")
            val successWithError =
                TelegramBookingReply(200, """{"ok":true,"error_code":503,"result":{"message_id":7}}""")
            assertTrue(workers.booking { successWithError }.runOnce())
            assertTrue(workers.staff { conflict }.runOnce())
            assertTrue(workers.news { successWithError }.runOnce())
            for (table in streams.values) assertUnknown(source, table)
            workers.verifyRestart()
        }

    @Test
    fun `only a confirmed rate limit persists even on the last staff attempt`() =
        rehearse { source, f, time, start ->
            subscribe(f.club, SECOND_MANAGER, "BOOKINGS")
            assertEquals(HttpStatusCode.OK, settings(prefs(f), 0, listOf("EVENTS")).first)
            book(f)
            val author = staffPath(f.club)
            confirm(author, preview(author, f.night).string("id"))
            val workers = TrialWorkers(source, f.club, time, start)
            assertTrue(workers.booking { TelegramBookingReply(503, """{"ok":false,"error_code":503""") }.runOnce())
            val conflict = TelegramBookingReply(429, """{"ok":false,"error_code":429,"result":{"message_id":7}}""")
            assertTrue(workers.news { conflict }.runOnce())
            assertUnknown(source, "guest_booking_notices")
            assertUnknown(source, "guest_news_deliveries")
            assertTrue(PersonalNoticePacing(source, time).ready())

            repeat(2) { index ->
                val fresh = TrialWorkers(source, f.club, time, start)
                assertTrue(fresh.staff { TelegramBookingReply(503, """{"ok":false,"error_code":503}""") }.runOnce())
                assertEquals("QUEUED", source.scalar("SELECT status FROM staff_notices"))
                time.time = time.time.plusSeconds((index + 1) * 15L)
            }
            val final = TrialWorkers(source, f.club, time, start)
            val limit = TelegramBookingReply(429, """{"ok":false,"error_code":429,"parameters":{"retry_after":45}}""")
            assertTrue(final.staff { limit }.runOnce())
            assertEquals("FAILED", source.scalar("SELECT status FROM staff_notices"))
            assertEquals("3", source.scalar("SELECT attempts FROM staff_notices"))
            time.time = time.time.plusSeconds(44)
            assertFalse(PersonalNoticePacing(source, time).ready())
            time.time = time.time.plusSeconds(1)
            assertTrue(PersonalNoticePacing(source, time).ready())
            final.verifyRestart()
        }

    private fun assertUnknown(
        source: DataSource,
        table: String,
    ) {
        val condition = "status='UNKNOWN' AND attempts=1 AND telegram_message_id IS NULL"
        assertEquals("1", source.scalar("SELECT COUNT(*) FROM $table WHERE $condition"), table)
    }

    private fun assertSent(
        source: DataSource,
        club: String,
        expected: Map<String, Int>,
    ) {
        for ((stream, table) in streams) {
            val count = expected.getValue(stream).toString()
            assertEquals(count, source.scalar("SELECT COUNT(*) FROM $table"))
            val sent = "WHERE club_id=$club AND status='SENT' AND attempts=1"
            assertEquals(count, source.scalar("SELECT COUNT(DISTINCT telegram_message_id) FROM $table $sent"))
        }
    }
}

@Tag("it")
internal class NotificationRehearsalPostgresIT : NotificationRehearsalTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withFreshRoutePostgresDatabase(target, block)
}
