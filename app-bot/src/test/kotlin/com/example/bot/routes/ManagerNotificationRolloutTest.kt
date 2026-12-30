package com.example.bot.routes

import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.data.client.onboarding.StaffNoticeStatus
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.StaffNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

internal open class ManagerNotificationRolloutTest : GuestClubNewsFixture() {
    private val personal = "client.club.notices.personal"
    private val entrance = "client.club.entrance.work"

    // H2 and PostgreSQL store microseconds. A frozen nanosecond clock can lag a rounded-up next_attempt_at.
    private fun queueClock() = DeskClock().apply { time = time.truncatedTo(ChronoUnit.MICROS) }

    private fun afterActivation() = Instant.now().plusSeconds(60).truncatedTo(ChronoUnit.MICROS)

    private fun settings(fixture: Fixture) = "$C/clubs/${fixture.club}/staff-notices/settings"

    private val consentCommand = JsonObject(obj("category" to "BOOKINGS") + ("enabled" to JsonPrimitive(true)))

    private suspend fun ApplicationTestBuilder.subscribe(fixture: Fixture) {
        assertEquals("true", ok(settings(fixture), THIRD_MANAGER, consentCommand).string("BOOKINGS"))
    }

    private suspend fun ApplicationTestBuilder.book(
        fixture: Fixture,
        second: Boolean = false,
    ) {
        val body =
            obj(
                "action" to "create_booking",
                "nightId" to fixture.night,
                "tableId" to if (second) fixture.otherTable else fixture.table,
                "guestName" to "Synthetic",
                "bookingDepositMinor" to if (second) "800000" else "0",
            )
        ok("$C/clubs/${fixture.club}/operations", THIRD_MANAGER, body)
    }

    private suspend fun ApplicationTestBuilder.edit(
        fixture: Fixture,
        code: String,
        grant: Boolean,
    ) {
        val path = "$C/clubs/${fixture.club}/managers"
        val roster = ok(path, SECOND_MANAGER)
        val row =
            roster
                .getValue("assignments")
                .jsonArray
                .single()
                .jsonObject
        val delta = JsonObject(obj("permission" to code) + ("enabled" to JsonPrimitive(grant)))
        val command =
            buildJsonObject {
                put("action", "access_set")
                put("confirmed", true)
                put("expectedVersion", roster.string("version"))
                put("assignmentId", row.string("id"))
                put("expectedAssignmentVersion", row.string("version"))
                put("managerSources", obj(row.string("id") to row.string("version")))
                put("positionTitle", "Координатор зала")
                put("changes", JsonArray(listOf(delta)))
            }
        ok(path, SECOND_MANAGER, command)
    }

    private fun worker(
        queue: StaffNoticeQueue,
        clock: DeskClock,
        sent: MutableList<String>,
    ) = StaffNoticeDelivery(queue, Instant.EPOCH, "synthetic_bot", clock, PersonalNoticeSendBudget()) { payload ->
        sent.add(payload.string("chat_id"))
        TelegramBookingReply(200, """{"ok":true,"result":{"message_id":28}}""")
    }

    @Test
    fun `V121 consent and backlog survive V122 rollout and V123 direction edits without replay`() =
        databaseAt("121") { source ->
            val fixture = prepare(source, currentNight = true)
            val clock = queueClock()
            withGuestApp(source, fixture, deskClock = clock) {
                subscribe(fixture)
                book(fixture)
            }
            val preferences = "SELECT opt_in FROM staff_notice_preferences"
            val original = source.scalar(preferences)
            val saved = source.queueSnapshot()
            assertEquals(1, saved.getValue("STAFF").size)
            val product = source.connection.use { it.metaData.databaseProductName }
            val dialect = if (product == "PostgreSQL") "postgresql" else "h2"
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "122"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_notification_rollout"))
            assertEquals(saved, source.queueSnapshot())
            assertEquals(original, source.scalar(preferences))
            source.switchStream(fixture.club, "STAFF", "enable")
            val boundary = source.scalar("SELECT after_id FROM club_notification_rollout")
            assertEquals(source.scalar("SELECT id FROM staff_notices"), boundary)
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "123"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "124"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "125"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            val sent = mutableListOf<String>()
            val worker = worker(StaffNoticeQueue(source, setOf(fixture.club.toLong()), clock), clock, sent)
            withGuestApp(source, fixture, deskClock = clock) {
                edit(fixture, entrance, true)
                edit(fixture, entrance, false)
                assertEquals("true", ok(settings(fixture), THIRD_MANAGER).string("BOOKINGS"))
                assertEquals(original, source.scalar(preferences))
                val cutoff = source.scalar("SELECT after_id FROM club_notification_rollout WHERE stream='STAFF'")
                assertEquals(boundary, cutoff)
                assertFalse(worker.runOnce())
                assertTrue(sent.isEmpty())
                assertEquals(saved, source.queueSnapshot())
            }
        }

    @Test
    fun `new staff work requires its own stream and survives unrelated grants exactly once`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val producer = queueClock()
            val clock = queueClock()
            val sent = mutableListOf<String>()
            val worker = worker(StaffNoticeQueue(source, setOf(fixture.club.toLong()), clock), clock, sent)
            source.switchStream(fixture.club, "NEWS", "enable")
            source.switchStream(fixture.other, "STAFF", "enable")
            withGuestApp(source, fixture, deskClock = producer) {
                subscribe(fixture)
                book(fixture)
                val saved = source.queueSnapshot()
                assertEquals(1, saved.getValue("STAFF").size)
                edit(fixture, entrance, true)
                assertFalse(worker.runOnce())
                assertEquals(saved, source.queueSnapshot())
                source.switchStream(fixture.club, "STAFF", "enable")
                assertFalse(worker.runOnce())
                producer.time = afterActivation()
                book(fixture, second = true)
                edit(fixture, entrance, false)
                val queued = source.queueSnapshot()
                assertEquals(2, queued.getValue("STAFF").size)
                clock.time = producer.time.minus(1, ChronoUnit.MICROS)
                assertFalse(worker.runOnce())
                assertEquals(queued, source.queueSnapshot())
                clock.time = producer.time
                assertTrue(worker.runOnce())
                assertFalse(worker.runOnce())
                assertEquals(listOf(THIRD_MANAGER.toString()), sent)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices WHERE status='SENT'"))
                val pending = "SELECT COUNT(*) FROM staff_notices WHERE status='QUEUED' AND attempts=0"
                assertEquals("1", source.scalar(pending))
            }
        }

    @Test
    fun `event news needs both poster and sending rights until the last delivery check`() =
        scenario(activated = false) { source, fixture, news, time ->
            val path = staffPath(fixture.club)
            val material = obj("topic" to "EVENTS", "material" to fixture.night)
            val posters = "client.club.posters.write"
            val send = "club.news.send"
            source.switchStream(fixture.club, "NEWS", "enable")
            time.time = afterActivation()
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            edit(fixture, posters, true)
            assertEquals(HttpStatusCode.NotFound, requestAs("$path/preview", THIRD_MANAGER, material).status)
            edit(fixture, send, true)
            val preview = ok("$path/preview", THIRD_MANAGER, material)
            ok("$path/confirm", THIRD_MANAGER, obj("id" to preview.string("id")))
            time.time = time.time.plusSeconds(1)
            val claim = checkNotNull(news.queue.claim(Instant.EPOCH))
            val prepared = checkNotNull(news.queue.begin(claim))
            edit(fixture, posters, false)
            assertFalse(news.queue.canStart(prepared))
            assertFalse(worker(news).runOnce())
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals(HttpStatusCode.NotFound, requestAs("$path/preview", THIRD_MANAGER, material).status)
        }

    @Test
    fun `revocation after claim fences the old opt in even after regrant and new consent`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.switchStream(fixture.club, "STAFF", "enable")
            val clock = queueClock()
            val queue = StaffNoticeQueue(source, setOf(fixture.club.toLong()), clock)
            withGuestApp(source, fixture, deskClock = clock) {
                subscribe(fixture)
                book(fixture)
                val claim = checkNotNull(queue.begin(Instant.EPOCH))
                val consent = "SELECT opt_in FROM staff_notice_preferences"
                val before = source.scalar(consent)
                edit(fixture, personal, false)
                assertTrue(ok(settings(fixture), THIRD_MANAGER).isEmpty())
                val attempt = requestAs(settings(fixture), THIRD_MANAGER, consentCommand)
                assertEquals(HttpStatusCode.NotFound, attempt.status)
                assertNull(queue.prepareSend(claim))
                edit(fixture, personal, true)
                assertEquals("false", ok(settings(fixture), THIRD_MANAGER).string("BOOKINGS"))
                subscribe(fixture)
                assertNotEquals(before, source.scalar(consent))
                assertNull(queue.prepareSend(claim))
                queue.finish(claim, StaffNoticeStatus.DISCARDED)
                assertEquals("DISCARDED", source.scalar("SELECT status FROM staff_notices"))
                source.switchStream(fixture.club, "STAFF", "pause")
                val current = source.scalar(consent)
                book(fixture, second = true)
                val saved = source.queueSnapshot()
                assertEquals(2, saved.getValue("STAFF").size)
                edit(fixture, entrance, true)
                assertNull(queue.begin(Instant.EPOCH))
                source.switchStream(fixture.club, "STAFF", "resume:1")
                assertNull(queue.begin(Instant.EPOCH))
                assertEquals(saved, source.queueSnapshot())
                assertEquals(current, source.scalar(consent))
            }
        }
}

@Tag("it")
internal class ManagerNotificationRolloutPostgresIT : ManagerNotificationRolloutTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
