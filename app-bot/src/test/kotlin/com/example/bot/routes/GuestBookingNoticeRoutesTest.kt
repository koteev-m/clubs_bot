package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.workers.GuestBookingNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import com.example.bot.workers.telegramGuestBookingTransport
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.call
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondText
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.io.IOException
import java.time.Instant
import java.time.OffsetDateTime
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class GuestBookingNoticeRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `canonical confirmation and cancellation dispatch to the verified booking owner after persistence`() =
        database { source ->
            val fixture = prepare(source)
            source.enableTestStream(fixture.club, "BOOKING")
            val clock = DeskClock()
            withGuestApp(source, fixture) {
                val sent = mutableListOf<JsonObject>()
                mockTelegram(sent)
                val root = guestRoot(fixture)
                val hold = hold(fixture)
                val key = UUID.randomUUID().toString()
                val request = confirmation(fixture, hold, 2)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$root/bookings", FOREIGN, request, key = key).status,
                )
                assertEquals("0", source.noticeCount())
                source.execute(
                    "ALTER TABLE guest_booking_notices ADD CONSTRAINT reject_notice_test CHECK (kind<>'CONFIRMED')",
                )
                assertEquals(
                    HttpStatusCode.InternalServerError,
                    requestAs("$root/bookings", CABINET_GUEST, request, key = key).status,
                )
                assertEquals("0", source.noticeCount())
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM bookings"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM booking_holds"))
                source.execute("ALTER TABLE guest_booking_notices DROP CONSTRAINT reject_notice_test")
                val booked = ok("$root/bookings", CABINET_GUEST, request, key = key)
                assertEquals(booked, ok("$root/bookings", CABINET_GUEST, request, key = key))
                assertEquals("QUEUED", source.status("CONFIRMED"))

                clock.time = fixture.start
                val transport = telegramGuestBookingTransport(client, TELEGRAM)
                val processed =
                    coroutineScope {
                        List(4) { async { worker(source, fixture, clock, transport).runOnce() } }.awaitAll()
                    }
                assertEquals(1, processed.count { it })
                val confirmation = sent.single()
                assertEquals(CABINET_GUEST.toString(), confirmation.string("chat_id"))
                assertTrue(confirmation.string("text").contains("Бронь подтверждена"))
                assertTrue(confirmation.toString().contains("gc_${fixture.club}_b_${booked.string("id")}"))
                assertEquals("SENT", source.status("CONFIRMED"))
                assertEquals("513", source.scalar("SELECT telegram_message_id FROM guest_booking_notices"))

                val cancel = "$root/bookings/${booked.string("id")}/cancel"
                assertEquals(HttpStatusCode.NotFound, requestAs(cancel, FOREIGN, obj()).status)
                val receipt =
                    client.get("$root/booking-result") {
                        header("X-Telegram-Init-Data", signed(FOREIGN))
                        header("Idempotency-Key", key)
                    }
                assertEquals(HttpStatusCode.NotFound, receipt.status)
                assertTrue(ok("/api/guest-cabinet", FOREIGN).getValue("bookings").jsonArray.isEmpty())
                ok(cancel, CABINET_GUEST, obj())
                ok(cancel, CABINET_GUEST, obj())
                assertEquals("2", source.noticeCount())
                assertTrue(worker(source, fixture, clock, transport).runOnce())
                assertEquals("SENT", source.status("CANCELLED"))
                assertTrue(sent.last().string("text").contains("Бронь отменена"))
                assertFalse(sent.last().string("text").contains("Гость отменил"))
            }
        }

    @Test
    fun `staff move and cancel use the same recipient and suppress stale pending notices`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "BOOKING")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                val hold = hold(fixture)
                val booked = ok("${guestRoot(fixture)}/bookings", CABINET_GUEST, confirmation(fixture, hold, 2))
                val staff = "$C/clubs/${fixture.club}/operations"
                val bookingId = booked.string("id")
                val change =
                    obj(
                        "action" to "move_booking",
                        "nightId" to fixture.night,
                        "tableId" to fixture.table,
                        "destinationTableId" to fixture.otherTable,
                        "bookingId" to bookingId,
                        "expectedUpdatedAt" to updatedAt(staff, fixture),
                    )
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, FOREIGN, change).status)
                val key = UUID.randomUUID().toString()
                ok(staff, THIRD_MANAGER, change, key = key)
                ok(staff, THIRD_MANAGER, change, key = key)
                assertEquals("SUPERSEDED", source.status("CONFIRMED"))
                assertEquals("QUEUED", source.status("MOVED"))
                val cancel =
                    obj(
                        "action" to "cancel_booking",
                        "nightId" to fixture.night,
                        "tableId" to fixture.otherTable,
                        "bookingId" to bookingId,
                        "reason" to "Служебная причина",
                        "expectedUpdatedAt" to updatedAt(staff, fixture),
                    )
                ok(staff, THIRD_MANAGER, cancel)
                val clock = DeskClock()
                val messages = mutableListOf<JsonObject>()
                val worker =
                    worker(source, fixture, clock) { request ->
                        messages += request
                        success()
                    }
                assertTrue(worker.runOnce())
                assertFalse(worker.runOnce())
                assertEquals("SUPERSEDED", source.status("MOVED"))
                assertEquals("SENT", source.status("CANCELLED"))
                assertEquals(CABINET_GUEST.toString(), messages.single().string("chat_id"))
                assertFalse(messages.single().toString().contains("Служебная причина"))
            }
        }

    @Test
    fun `explicit Telegram errors retry with a budget, lost responses and abandoned leases do not retry`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "BOOKING")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                val hold = hold(fixture)
                val root = guestRoot(fixture)
                val booked = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 2))
                val clock = DeskClock().apply { time = time.truncatedTo(ChronoUnit.SECONDS).plusNanos(123_456_789) }
                val from = Instant.EPOCH
                val worker =
                    worker(source, fixture, clock) {
                        TelegramBookingReply(
                            429,
                            """{"ok":false,"error_code":429,"parameters":{"retry_after":45}}""",
                        )
                    }
                assertTrue(worker.runOnce())
                assertEquals("QUEUED", source.status("CONFIRMED"))
                assertFalse(worker.runOnce())
                val unrounded = clock.time.plusSeconds(45)
                val retryAt = source.nextConfirmationAttempt()
                assertEquals(unrounded.truncatedTo(ChronoUnit.MICROS).plusNanos(1_000), retryAt)
                if (source.connection.use { it.metaData.databaseProductName } == "H2") {
                    clock.time = unrounded
                    assertFalse(worker.runOnce())
                }
                clock.time = retryAt.minusNanos(1_000)
                assertFalse(worker.runOnce())
                clock.time = retryAt
                assertTrue(worker(source, fixture, clock) { TelegramBookingReply(503, TEMPORARY) }.runOnce())
                assertEquals("QUEUED", source.status("CONFIRMED"))
                val finalAttempt = source.nextConfirmationAttempt()
                assertEquals(retryAt.plusSeconds(30), finalAttempt)
                clock.time = finalAttempt.minusNanos(1_000)
                assertFalse(worker.runOnce())
                clock.time = finalAttempt
                assertTrue(worker(source, fixture, clock) { TelegramBookingReply(403, REJECTED) }.runOnce())
                assertEquals("FAILED", source.status("CONFIRMED"))
                assertEquals(
                    "TELEGRAM_REJECTED",
                    source.scalar("SELECT outcome FROM guest_booking_notices WHERE kind='CONFIRMED'"),
                )

                val cancel = "$root/bookings/${booked.string("id")}/cancel"
                ok(cancel, CABINET_GUEST, obj())
                assertTrue(worker(source, fixture, clock) { throw IOException("synthetic lost response") }.runOnce())
                assertEquals("UNKNOWN", source.status("CANCELLED"))
                val queue = GuestBookingNoticeQueue(source, clock)
                clock.time = clock.time.plusSeconds(120)
                assertEquals(null, queue.claim(from))

                val hold2 = hold(fixture)
                ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold2, 2))
                val abandoned = checkNotNull(queue.claim(from))
                clock.time = clock.time.plusSeconds(61)
                val restartedQueue = GuestBookingNoticeQueue(source, clock)
                val resumed = checkNotNull(restartedQueue.claim(from))
                assertEquals(abandoned.id, resumed.id)
                assertEquals(abandoned.attempts, resumed.attempts)
                assertFalse(queue.begin(abandoned))
                assertTrue(restartedQueue.begin(resumed))
                clock.time = clock.time.plusSeconds(61)
                assertEquals(null, restartedQueue.claim(from))
                assertEquals(
                    "UNKNOWN",
                    source.scalar("SELECT status FROM guest_booking_notices WHERE id=${abandoned.id}"),
                )
            }
        }

    @Test
    fun `activation leaves older events untouched and malformed success is never sent or retried`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "BOOKING")
            val time = fixture.start.plusSeconds(135)
            withGuestApp(source, fixture, guestTime = time) {
                val root = guestRoot(fixture)
                val hold = hold(fixture)
                val booked = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 2))
                val clock = DeskClock()
                clock.time = time.plusSeconds(1)
                val queue = GuestBookingNoticeQueue(source, clock)
                assertEquals(null, queue.claim(clock.time))
                assertEquals("QUEUED", source.status("CONFIRMED"))
                ok("$root/bookings/${booked.string("id")}/cancel", CABINET_GUEST, obj())
                val worker =
                    worker(source, fixture, clock) {
                        TelegramBookingReply(200, """{"ok":true,"result":{}}""")
                    }
                assertTrue(worker.runOnce())
                assertEquals("UNKNOWN", source.status("CANCELLED"))
                clock.time = clock.time.plusSeconds(120)
                assertFalse(worker.runOnce())
            }
        }

    @Test
    fun `platform sender retries the booking lock but cannot retry a failure after sending starts`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "BOOKING")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                val booking =
                    ok("${guestRoot(fixture)}/bookings", CABINET_GUEST, confirmation(fixture, hold(fixture), 2))
                val clock = DeskClock()
                var calls = 0
                val delivery =
                    worker(withShortLockTimeout(source), fixture, clock) {
                        calls++
                        throw java.sql.SQLException("lost after send", "55P03")
                    }
                source.connection.use { other ->
                    other.autoCommit = false
                    try {
                        other.prepareStatement("SELECT id FROM bookings WHERE id=? FOR UPDATE").use {
                            it.setObject(1, UUID.fromString(booking.string("id")))
                            it.executeQuery().use { rows -> assertTrue(rows.next()) }
                        }
                        assertTrue(delivery.runOnce())
                        assertEquals("QUEUED", source.status("CONFIRMED"))
                        assertEquals(0, calls)
                    } finally {
                        other.rollback()
                    }
                }
                assertFalse(delivery.runOnce())
                clock.time = clock.time.plusSeconds(90)
                assertTrue(delivery.runOnce())
                assertEquals(1, calls)
                assertEquals("UNKNOWN", source.status("CONFIRMED"))
                clock.time = clock.time.plusSeconds(90)
                assertFalse(delivery.runOnce())
                assertEquals(1, calls)
            }
        }

    @Test
    fun `temporary Telegram errors stop at the retry budget`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "BOOKING")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                ok("${guestRoot(fixture)}/bookings", CABINET_GUEST, confirmation(fixture, hold(fixture), 2))
                val clock = DeskClock().apply { time = time.truncatedTo(ChronoUnit.MICROS) }
                val delivery = worker(source, fixture, clock) { TelegramBookingReply(503, TEMPORARY) }
                for (attempt in 1..4) {
                    assertTrue(delivery.runOnce())
                    assertEquals(attempt.toString(), source.scalar("SELECT attempts FROM guest_booking_notices"))
                    if (attempt < 4) {
                        assertEquals("QUEUED", source.status("CONFIRMED"))
                        val retryAt = source.nextConfirmationAttempt()
                        assertEquals(clock.time.plusSeconds(attempt * 15L), retryAt)
                        clock.time = retryAt
                    }
                }
                assertEquals("FAILED", source.status("CONFIRMED"))
                assertEquals("RETRY_LIMIT", source.scalar("SELECT outcome FROM guest_booking_notices"))
                assertFalse(delivery.runOnce())
            }
        }

    private fun DataSource.nextConfirmationAttempt(): Instant =
        connection.use { jdbc ->
            jdbc.createStatement().use { statement ->
                val query = "SELECT next_attempt_at FROM guest_booking_notices WHERE kind='CONFIRMED'"
                statement.executeQuery(query).use { rows ->
                    check(rows.next())
                    rows.getObject(1, OffsetDateTime::class.java).toInstant()
                }
            }
        }

    private suspend fun ApplicationTestBuilder.updatedAt(
        staff: String,
        fixture: Fixture,
    ): String =
        ok("$staff/nights/${fixture.night}", THIRD_MANAGER)
            .getValue("bookings")
            .jsonArray
            .single()
            .jsonObject
            .string("updatedAt")

    private fun ApplicationTestBuilder.mockTelegram(sent: MutableList<JsonObject>) {
        externalServices {
            hosts(TELEGRAM_HOST) {
                routing {
                    post("/sendMessage") {
                        sent += Json.parseToJsonElement(call.receiveText()).jsonObject
                        call.respondText(success().body, ContentType.Application.Json)
                    }
                }
            }
        }
    }

    private suspend fun ApplicationTestBuilder.hold(fixture: Fixture): JsonObject =
        ok(
            "${guestRoot(fixture)}/holds",
            CABINET_GUEST,
            obj("nightId" to fixture.night, "tableId" to fixture.table),
        )

    private fun worker(
        source: DataSource,
        fixture: Fixture,
        clock: DeskClock,
        transport: suspend (JsonObject) -> TelegramBookingReply,
    ) = GuestBookingNoticeDelivery(
        GuestBookingNoticeQueue(source, clock),
        GuestPublication(setOf(fixture.club.toLong())),
        Instant.EPOCH,
        "synthetic_bot",
        clock,
        transport,
    )

    private fun guestRoot(fixture: Fixture) = "/api/guest-cabinet/clubs/${fixture.club}"

    private fun DataSource.status(kind: String) = scalar("SELECT status FROM guest_booking_notices WHERE kind='$kind'")

    private fun DataSource.noticeCount() = scalar("SELECT COUNT(*) FROM guest_booking_notices")

    private fun DataSource.execute(command: String) {
        connection.use { jdbc -> jdbc.createStatement().use { it.execute(command) } }
    }

    private companion object {
        const val TELEGRAM_HOST = "https://telegram-reply.test"
        const val TELEGRAM = "$TELEGRAM_HOST/sendMessage"
        const val TEMPORARY = """{"ok":false,"error_code":503}"""
        const val REJECTED = """{"ok":false,"error_code":403}"""

        fun success() = TelegramBookingReply(200, """{"ok":true,"result":{"message_id":513}}""")
    }
}

@Tag("it")
class GuestBookingNoticePostgresIT : GuestBookingNoticeRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
