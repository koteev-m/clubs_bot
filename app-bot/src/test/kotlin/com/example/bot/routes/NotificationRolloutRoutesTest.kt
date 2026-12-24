package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus
import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestNewsOutcome
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.PersonalNoticePacing
import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.data.client.onboarding.StaffNoticeStatus
import com.example.bot.workers.GuestBookingNoticeDelivery
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.StaffNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.SQLException
import java.time.Instant
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal open class NotificationRolloutRoutesTest : GuestClubNewsFixture() {
    @Test
    fun `rollout isolates fresh work and frozen leases across clubs even when all three workers run`() =
        scenario(twoClubs = true, activated = false) { source, fixture, news, time ->
            val club = fixture.club
            val other = fixture.other
            val clubs = setOf(club.toLong(), other.toLong())
            val calls = mutableListOf<JsonObject>()
            val capture: suspend (JsonObject) -> TelegramBookingReply = { message ->
                calls += message
                TelegramBookingReply(200, """{"ok":true,"result":{"message_id":99}}""")
            }

            suspend fun poll(): List<Boolean> {
                val bookings =
                    GuestBookingNoticeDelivery(
                        GuestBookingNoticeQueue(source, time),
                        GuestPublication(clubs),
                        Instant.EPOCH,
                        "synthetic_bot",
                        time,
                        capture,
                    )
                val staff =
                    StaffNoticeDelivery(
                        StaffNoticeQueue(source, clubs, time),
                        Instant.EPOCH,
                        "synthetic_bot",
                        time,
                        PersonalNoticeSendBudget(),
                        capture,
                    )
                return listOf(bookings.runOnce(), staff.runOnce(), worker(news, capture).runOnce())
            }

            val none = listOf(false, false, false)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_notification_rollout"))
            subscribeTeam(fixture)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS", "MUSIC")).first)
            val old = makeBooking(fixture)
            val root = "/api/guest-cabinet/clubs/$club"
            ok("$root/bookings/${old.string("id")}/cancel", CABINET_GUEST, obj())
            val author = staffPath(club)
            time.time = time.time.plusSeconds(5)
            val draft = preview(author, addRelease(source, fixture, time), "MUSIC")
            val saved = source.queueSnapshot()
            time.time = time.time.plusSeconds(3)
            assertEquals(none, poll())
            assertEquals(saved, source.queueSnapshot())
            // Even a future-dated preview and events scheduled later than activation must stay excluded by ID.
            for (stream in streams.keys) source.switchStream(club, stream, "enable")
            time.time = time.time.plusSeconds(3)
            confirm(author, draft.string("id"))
            val before = streams.mapValues { (_, table) -> source.scalar("SELECT MAX(id) FROM $table") }
            val existing = source.queueSnapshot()
            assertEquals(none, poll())
            assertEquals(existing, source.queueSnapshot())

            // A real second club in the same network has a pending news delivery, including an abandoned lease.
            assertEquals(HttpStatusCode.OK, settings("/api/guest-club-news/clubs/$other", 0, listOf("MUSIC")).first)
            val foreignPath = staffPath(other)
            val foreignMaterial = addRelease(source, fixture, time, other, "65432")
            confirm(foreignPath, preview(foreignPath, foreignMaterial, "MUSIC").string("id"))
            source.seedForeignLeases(other)
            val untouched = source.queueSnapshot("club_id=$other")
            check(untouched.values.all { it.isNotEmpty() })
            val booking = makeBooking(fixture)
            confirm(author, preview(author, fixture.night).string("id"))
            time.time = fixture.start
            assertEquals(listOf(true, true, true), poll())
            val recipients = listOf("$CABINET_GUEST", "$THIRD_MANAGER", "$CABINET_GUEST")
            assertEquals(recipients, calls.map { it.string("chat_id") })
            assertTrue(calls[0].toString().contains("gc_${club}_b_${booking.string("id")}"))
            assertTrue(calls[2].toString().contains("gc_${club}_e_${fixture.night}"))
            time.time = time.time.plusSeconds(7200)
            assertEquals(none, poll())
            assertEquals(3, calls.size)
            assertEquals(untouched, source.queueSnapshot("club_id=$other"))
            for ((stream, id) in before) {
                val unchanged = source.queueSnapshot("club_id=$club AND id<=$id")
                assertEquals(existing.getValue(stream), unchanged.getValue(stream))
            }
        }

    @Test
    fun `pause between claim and transport closes each stream independently and resume leaves the gap frozen`() =
        scenario(activated = false) { source, fixture, news, time ->
            val club = fixture.club
            val clubs = setOf(club.toLong())
            for (stream in streams.keys) source.switchStream(club, stream, "enable")
            time.time = time.time.plusSeconds(3)
            subscribeTeam(fixture)
            makeBooking(fixture)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS", "MUSIC")).first)
            val path = staffPath(club)
            confirm(path, preview(path, fixture.night).string("id"))
            // Booking fixtures sit on the next operational night. Keep the news author's session on today's clock.
            val night = DeskClock().also { it.time = fixture.start }
            val bookings = GuestBookingNoticeQueue(source, night)
            val staff = StaffNoticeQueue(source, clubs, night)
            val first = checkNotNull(bookings.claim(Instant.EPOCH))
            val details = checkNotNull(bookings.prepare(first))
            source.switchStream(club, "BOOKING", "pause")
            assertFalse(bookings.begin(first, details))
            val team = checkNotNull(staff.begin(Instant.EPOCH))
            source.switchStream(club, "STAFF", "pause")
            assertEquals(null, staff.prepareSend(team))
            val send = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            source.switchStream(club, "NEWS", "pause")
            assertFalse(news.queue.canStart(send))
            val paused = source.queueSnapshot()
            bookings.finishWithoutReply(first, GuestBookingDeliveryStatus.SUPERSEDED, "BOOKING_CHANGED")
            staff.finish(team, StaffNoticeStatus.DISCARDED)
            assertEquals(0, source.scalar("SELECT attempts FROM guest_news_deliveries").toInt())
            night.time = night.time.plusSeconds(600)
            for (op in listOf("pause", "resume:1")) {
                for (stream in streams.keys) source.switchStream(club, stream, op)
                assertEquals(null, bookings.claim(Instant.EPOCH))
                assertEquals(null, staff.begin(Instant.EPOCH))
                assertEquals(null, reopen(source, fixture, night).queue.claim(Instant.EPOCH))
                assertEquals(paused, source.queueSnapshot())
            }
            time.time = time.time.plusSeconds(3)
            confirm(path, preview(path, addRelease(source, fixture, time), "MUSIC").string("id"))
            var calls = 0
            val sender =
                worker(news) {
                    calls++
                    source.switchStream(club, "NEWS", "pause")
                    TelegramBookingReply(200, """{"ok":true,"result":{"message_id":321}}""")
                }
            assertTrue(sender.runOnce())
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE telegram_message_id=321"))
            assertFalse(sender.runOnce())
            assertEquals(1, calls)
        }

    @Test
    fun `news admission stops at the initial lease and a late rate limit still protects the next club`() =
        scenario(twoClubs = true) { source, fixture, news, time ->
            val a = fixture.club
            val b = fixture.other
            for ((club, id) in listOf(a to "65431", b to "65432")) {
                val path = "/api/guest-club-news/clubs/$club"
                assertEquals(HttpStatusCode.OK, settings(path, 0, listOf("MUSIC")).first)
                val staff = staffPath(club)
                confirm(staff, preview(staff, addRelease(source, fixture, time, club, id), "MUSIC").string("id"))
            }
            val queue = news.queue
            val first = checkNotNull(queue.begin(checkNotNull(queue.claim(Instant.EPOCH))))
            assertTrue(queue.canStart(first))
            assertFalse(queue.canStart(first))
            source.switchStream(a, "NEWS", "pause")
            time.time = time.time.plusSeconds(2)
            val second = checkNotNull(queue.begin(checkNotNull(queue.claim(Instant.EPOCH))))
            assertEquals(b.toLong(), second.clubId)
            queue.finish(first, GuestNewsOutcome.RETRY, retrySeconds = 900, throttleBot = true)
            assertFalse(queue.canStart(second))
            time.time = time.time.plusSeconds(899)
            assertEquals(null, queue.claim(Instant.EPOCH))
            time.time = time.time.plusSeconds(2)
            val lease = checkNotNull(queue.claim(Instant.EPOCH))
            time.time = time.time.plusSeconds(59)
            val late = checkNotNull(queue.begin(lease))
            time.time = time.time.plusSeconds(2)
            assertFalse(queue.canStart(late))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries WHERE club_id=$b"))
        }

    @Test
    fun `booking and staff record authorized replies across a pause without resending`() =
        scenario { source, fixture, _, time ->
            val club = fixture.club
            subscribeTeam(fixture)
            makeBooking(fixture)
            time.time = fixture.start
            val bookings = GuestBookingNoticeQueue(source, time)
            val staff = StaffNoticeQueue(source, setOf(club.toLong()), time)
            val first = checkNotNull(bookings.claim(Instant.EPOCH))
            assertTrue(bookings.begin(first, checkNotNull(bookings.prepare(first))))
            val team = checkNotNull(staff.begin(Instant.EPOCH))
            checkNotNull(staff.prepareSend(team))
            source.switchStream(club, "BOOKING", "pause")
            source.switchStream(club, "STAFF", "pause")
            bookings.finishAfterReply(first, GuestBookingDeliveryStatus.SENT, "OK", messageId = 711)
            staff.finish(team, StaffNoticeStatus.SENT, messageId = 712)
            assertEquals("711", source.scalar("SELECT telegram_message_id FROM guest_booking_notices"))
            assertEquals("712", source.scalar("SELECT telegram_message_id FROM staff_notices"))
            assertEquals(null, bookings.claim(Instant.EPOCH))
            assertEquals(null, staff.begin(Instant.EPOCH))
        }

    @Test
    fun `shared cooldown recorded after preparation blocks the next external send`() =
        scenario { source, fixture, news, time ->
            val path = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(path, preview(path, fixture.night).string("id"))
            val queue = news.queue
            val send = checkNotNull(queue.begin(checkNotNull(queue.claim(Instant.EPOCH))))
            PersonalNoticePacing(source, time).defer(900)
            assertFalse(queue.canStart(send))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))
            time.time = time.time.plusSeconds(899)
            assertEquals(null, queue.claim(Instant.EPOCH))
            time.time = time.time.plusSeconds(2)
            val next = checkNotNull(queue.begin(checkNotNull(queue.claim(Instant.EPOCH))))
            assertTrue(queue.canStart(next))
            assertEquals("1", source.scalar("SELECT attempts FROM guest_news_deliveries"))
        }

    protected suspend fun ApplicationTestBuilder.subscribeTeam(fixture: Fixture) {
        ok(
            "$C/clubs/${fixture.club}/staff-notices/settings",
            THIRD_MANAGER,
            JsonObject(obj("category" to "BOOKINGS") + ("enabled" to JsonPrimitive(true))),
        )
    }

    protected suspend fun ApplicationTestBuilder.makeBooking(fixture: Fixture): JsonObject {
        val root = "/api/guest-cabinet/clubs/${fixture.club}"
        val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to fixture.night, "tableId" to fixture.table))
        return ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 2))
    }
}

@Tag("it")
internal class NotificationRolloutPostgresIT : NotificationRolloutRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)

    @Test
    fun `an operator can pause while news waits for a concurrent subscription change`() =
        scenario { source, fixture, news, time ->
            val path = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(path, preview(path, fixture.night).string("id"))
            time.time = time.time.plusSeconds(2)
            val claim = checkNotNull(news.queue.claim(Instant.EPOCH))
            val sql =
                "SELECT COUNT(*) FROM pg_stat_activity WHERE wait_event_type='Lock' " +
                    "AND datname=current_database() AND query LIKE '%guest_news_preferences%'"
            coroutineScope {
                source.connection.use { lock ->
                    lock.autoCommit = false
                    try {
                        lock.createStatement().use {
                            it.execute("SELECT club_id FROM guest_news_preferences FOR UPDATE")
                        }
                        val blocked = async { news.queue.begin(claim) }
                        withTimeout(5_000) {
                            while (source.scalar(sql) == "0") delay(20)
                        }
                        source.switchStream(fixture.club, "NEWS", "pause")
                        lock.commit()
                        assertEquals(null, blocked.await())
                    } finally {
                        lock.rollback()
                    }
                }
            }
            assertEquals("PREPARING", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))
        }

    @Test
    fun `pause wins over a booking claim and a news dispatch waiting for their own queue row`() =
        scenario { source, fixture, news, time ->
            val path = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(path, preview(path, fixture.night).string("id"))
            makeBooking(fixture)
            time.time = fixture.start
            val queue = news.queue
            val send = checkNotNull(queue.begin(checkNotNull(queue.claim(Instant.EPOCH))))
            val saved = source.queueSnapshot()
            val bookings = GuestBookingNoticeQueue(source, time)
            source.whileBlocked(fixture.club, "BOOKING") { assertEquals(null, bookings.claim(Instant.EPOCH)) }
            source.whileBlocked(fixture.club, "NEWS") { assertFalse(queue.canStart(send)) }
            assertEquals(saved, source.queueSnapshot())
        }

    @Test
    fun `news checks the actual recipient again after waiting for the delivery row`() =
        scenario { source, fixture, news, _ ->
            val path = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(path, preview(path, fixture.night).string("id"))
            val send = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            val replace = "UPDATE users SET telegram_user_id=765432109 WHERE telegram_user_id=$CABINET_GUEST"
            val change: suspend () -> Unit = {
                source.connection.use { db ->
                    db.createStatement().use { check(it.executeUpdate(replace) == 1) }
                }
            }
            source.whileBlocked(fixture.club, "NEWS", change) { assertFalse(news.queue.canStart(send)) }
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))
        }

    @Test
    fun `news skips an author whose assignment expires while waiting for the delivery row`() =
        scenario { source, fixture, news, time ->
            val path = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(path, preview(path, fixture.night).string("id"))
            val expiry =
                "UPDATE client_role_assignments SET expires_at='${time.time.plusSeconds(5)}' " +
                    "WHERE club_id=${fixture.club} AND role_code='CLUB_MANAGER' AND revoked_at IS NULL"
            source.connection.use { db ->
                db.createStatement().use { check(it.executeUpdate(expiry) == 1) }
            }
            val send = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            source.whileBlocked(fixture.club, "NEWS", { time.time = time.time.plusSeconds(6) }) {
                assertFalse(news.queue.canStart(send))
            }
            assertTrue(time.time < send.validUntil)
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))
        }

    @Test
    fun `shared 429 received while waiting for the news row prevents an external attempt`() =
        scenario { source, fixture, news, time ->
            val path = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(path, preview(path, fixture.night).string("id"))
            val send = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            val pacing = PersonalNoticePacing(withShortLockTimeout(source), time)
            source.whileBlocked(fixture.club, "NEWS", { pacing.defer(900) }) {
                assertFalse(news.queue.canStart(send))
            }
            assertEquals("QUEUED", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))
        }

    @Test
    fun `recovery does not wait on the rollout of a different club`() =
        scenario(twoClubs = true) { source, fixture, _, time ->
            val clubs = GuestPublication(setOf(fixture.club.toLong(), fixture.other.toLong()))
            val queue = GuestClubNews(withShortLockTimeout(source), clubs, time).queue
            for ((club, id) in listOf(fixture.club to "65431", fixture.other to "65432")) {
                val path = "/api/guest-club-news/clubs/$club"
                assertEquals(HttpStatusCode.OK, settings(path, 0, listOf("MUSIC")).first)
                val staff = staffPath(club)
                confirm(staff, preview(staff, addRelease(source, fixture, time, club, id), "MUSIC").string("id"))
            }
            val expired = "UPDATE guest_news_deliveries SET status='PREPARING',started_at='2001-01-01 00:00:00+00'"
            source.connection.use { db ->
                db.createStatement().use { check(it.executeUpdate(expired) == 2) }
                db.autoCommit = false
                try {
                    val other = fixture.other
                    db.createStatement().use {
                        it.execute("SELECT club_id FROM club_notification_rollout WHERE club_id=$other FOR UPDATE")
                    }
                    val statusQuery = "SELECT status FROM guest_news_deliveries WHERE club_id="
                    withTimeout(5_000) { assertEquals(null, queue.claim(Instant.EPOCH)) }
                    assertEquals("QUEUED", source.scalar(statusQuery + fixture.club))
                    assertEquals("PREPARING", source.scalar(statusQuery + other))
                    source.switchStream(fixture.club, "NEWS", "pause")
                } finally {
                    db.rollback()
                }
            }
        }

    private suspend fun DataSource.whileBlocked(
        club: String,
        stream: String,
        intervene: suspend () -> Unit = { switchStream(club, stream, "pause") },
        operation: suspend () -> Unit,
    ) = coroutineScope {
        val table = streams.getValue(stream)
        val waiting =
            "SELECT COUNT(*) FROM pg_stat_activity WHERE datname=current_database() " +
                "AND wait_event_type='Lock' AND query LIKE '%$table%'"
        connection.use { lock ->
            lock.autoCommit = false
            try {
                lock.createStatement().use { it.execute("SELECT id FROM $table FOR UPDATE") }
                val blocked = async { operation() }
                withTimeout(5_000) {
                    while (scalar(waiting) == "0") delay(20)
                }
                intervene()
                lock.commit()
                blocked.await()
            } finally {
                lock.rollback()
            }
        }
    }

    @Test
    fun `operator rejects another network and cannot resurrect a paused stream by retrying enable`() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                val different = business(source, customer = FOREIGN).first
                val wrong = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$different")
                assertFailsWith<SQLException> { source.switchStream(club, "STAFF", "enable", wrong) }
                source.switchStream(club, "STAFF", "enable")
                val first = source.scalar("SELECT enabled_at FROM club_notification_rollout")
                source.switchStream(club, "STAFF", "enable")
                assertEquals(first, source.scalar("SELECT enabled_at FROM club_notification_rollout"))
                source.switchStream(other, "STAFF", "enable")
                source.switchStream(club, "STAFF", "pause")
                assertFailsWith<SQLException> { source.switchStream(club, "STAFF", "enable") }
                val live = "FROM club_notification_rollout WHERE paused_at IS NULL"
                assertEquals(other, source.scalar("SELECT club_id $live"))
                source.switchStream(club, "STAFF", "resume:1")
                assertEquals("2", source.scalar("SELECT COUNT(*) $live"))
                source.switchStream(club, "STAFF", "pause")
                assertFailsWith<SQLException> { source.switchStream(club, "STAFF", "resume:1") }
                assertEquals(other, source.scalar("SELECT club_id $live"))
                source.switchStream(club, "STAFF", "resume:2")
                assertEquals("2", source.scalar("SELECT COUNT(*) $live"))
                source.switchStream(club, "NEWS", "enable")
                source.switchStream(club, "BOOKING", "enable")
                source.switchStream(club, "ALL", "pause")
                assertEquals(other, source.scalar("SELECT club_id $live"))
                assertEquals("1", source.scalar("SELECT COUNT(*) $live"))
                assertFailsWith<SQLException> { source.switchStream(club, "ALL", "enable") }
            }
        }
}
