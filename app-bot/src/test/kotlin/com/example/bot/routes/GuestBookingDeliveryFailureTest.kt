package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestBookingDeliveryStatus
import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.support.retryClubReply
import com.example.bot.workers.GuestBookingNoticeDelivery
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.Connection
import java.sql.PreparedStatement
import java.sql.SQLException
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal open class GuestBookingDeliveryFailureTest : CheckedClubBotFixture() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = super.databaseAt(target) { block(withShortLockTimeout(it)) }

    private suspend fun ApplicationTestBuilder.book(
        test: Fixture,
        http: ClubBotHttpFixture,
    ): UUID {
        val entry = open(test.club, http)
        val visit = visitKey(start(http, entry))
        clock.advance(1)
        val path = root(test.club)
        ok("$path/sync", RECIPIENT, obj("version" to ok(path, RECIPIENT).string("version")))
        val guest = "/api/branded/$entry/guest-cabinet"
        val auth = http.sign(bot, RECIPIENT)
        val page =
            client.get("$guest?club=${test.club}") {
                header("X-Telegram-Init-Data", auth)
                header("X-Club-Visit", visit)
            }
        assertEquals(HttpStatusCode.OK, page.status)
        val state = ok(path, RECIPIENT)
        assertEquals("CHECK", state.string("status"))
        assertEquals("true", state.string("visited"))

        suspend fun post(
            action: String,
            data: JsonObject,
            id: UUID = UUID.randomUUID(),
        ): JsonObject {
            val response =
                client.post("$guest/clubs/${test.club}/$action") {
                    header("X-Telegram-Init-Data", auth)
                    header("Content-Type", "application/json")
                    header("Idempotency-Key", id.toString())
                    setBody(data.toString())
                }
            assertEquals(HttpStatusCode.OK, response.status, response.bodyAsText())
            return Json.parseToJsonElement(response.bodyAsText()).jsonObject
        }
        val hold = post("holds", obj("nightId" to test.night, "tableId" to test.table))
        val body = confirmation(test, hold, 2)
        val key = UUID.randomUUID()
        val created = post("bookings", body, key)
        assertEquals(created, post("bookings", body, key))
        return UUID.fromString(created.string("id"))
    }

    private inner class Attempt(
        val db: DataSource,
        val test: Fixture,
        val http: ClubBotHttpFixture,
        val booking: UUID,
    ) {
        val queue = GuestBookingNoticeQueue(db, clock)
        val errors = mutableListOf<String>()
        val delivery =
            GuestBookingNoticeDelivery(
                queue,
                GuestPublication(setOf(test.club.toLong())),
                Instant.EPOCH,
                "main",
                clock,
                { error("unexpected platform fallback") },
            ) { entry, club, payload, dispatch ->
                try {
                    http.service.booking(entry, club, payload, dispatch)
                } catch (failure: SQLException) {
                    errors.add(checkNotNull(failure.sqlState))
                    assertEquals("PREPARING", status())
                    throw failure
                }
            }

        fun status(
            kind: String = "CONFIRMED",
            field: String = "status",
        ) = db.scalar("SELECT $field FROM guest_booking_notices WHERE kind='$kind'")

        fun sends() = http.calls.count { it == "sendMessage" }

        private fun lockBooking(other: Connection) {
            other.prepareStatement("SELECT id FROM bookings WHERE id=? FOR UPDATE").use {
                it.setObject(1, booking)
                it.executeQuery().use { rows -> assertTrue(rows.next()) }
            }
        }

        suspend fun blockConfirmation() {
            db.connection.use { other ->
                other.autoCommit = false
                try {
                    lockBooking(other)
                    val before = errors.size
                    assertTrue(delivery.runOnce())
                    assertEquals(before + 1, errors.size)
                    assertEquals(
                        if (other.metaData.databaseProductName ==
                            "PostgreSQL"
                        ) {
                            "55P03"
                        } else {
                            "HYT00"
                        },
                        errors.last(),
                    )
                    assertEquals(0, sends())
                } finally {
                    other.rollback()
                }
            }
        }
    }

    private fun checked(block: suspend Attempt.() -> Unit) =
        fixture { db, test, http -> Attempt(db, test, http, book(test, http)).block() }

    @Test
    fun `cancellation while waiting suppresses the old confirmation and an ambiguous cancel is not repeated`() =
        checked {
            blockConfirmation()
            assertEquals("QUEUED", status())
            val club = test.club.toLong()
            GuestCabinetRepository(db, club, clock, PhoneCipher("disposable cancellation"))
                .cancel(OnboardingActor(RECIPIENT, "platform"), club, booking)
            assertEquals("SUPERSEDED", status())
            assertEquals("NEWER_CHANGE", status(field = "outcome"))
            clock.advance(90)
            http.loseReply = "sendMessage"
            assertTrue(delivery.runOnce())
            assertTrue(
                http.sent
                    .single()
                    .second
                    .string("text")
                    .startsWith("Бронь отменена"),
            )
            assertEquals("UNKNOWN", status("CANCELLED"))
            clock.advance(90)
            assertFalse(delivery.runOnce())
            assertEquals(1, sends())
        }

    @Test
    fun `expiry before retry closes the same entry without falling back`() =
        checked {
            blockConfirmation()
            assertEquals("QUEUED", status())
            clock.advance(3601)
            assertTrue(delivery.runOnce())
            assertEquals("SUPERSEDED", status())
            assertEquals("BOT_INACTIVE", status(field = "outcome"))
            assertEquals(
                "PAUSED",
                http.service.store
                    .state(owner(), test.club.toLong())
                    .string("status"),
            )
            assertEquals(0, sends())
        }

    @Test
    fun `repeated rolled back preparations stop on the fourth attempt`() =
        checked {
            repeat(4) { index ->
                blockConfirmation()
                assertEquals((index + 1).toString(), status(field = "attempts"))
                assertEquals(if (index < 3) "QUEUED" else "FAILED", status())
                assertFalse(delivery.runOnce())
                clock.advance(90)
            }
            assertEquals("RETRY_LIMIT", status(field = "outcome"))
            assertFalse(delivery.runOnce())
            assertEquals(0, sends())
        }

    @Test
    fun `lost acknowledgement of SENDING commit before HTTP is not evidence of rollback`() =
        checked {
            val interrupted =
                GuestBookingNoticeDelivery(
                    queue,
                    GuestPublication(setOf(test.club.toLong())),
                    Instant.EPOCH,
                    "main",
                    clock,
                    { error("unexpected platform fallback") },
                ) { entry, _, _, dispatch ->
                    val store = http.service.store
                    assertTrue(store.enter(store.current(entry), RECIPIENT, dispatch))
                    assertEquals("SENDING", status())
                    throw SQLException("synthetic lost commit response", "08006")
                }
            assertTrue(interrupted.runOnce())
            assertEquals("UNKNOWN", status())
            assertEquals("1", status(field = "attempts"))
            assertEquals(0, sends())
            clock.advance(90)
            assertFalse(delivery.runOnce())
            assertEquals(0, sends())
        }

    @Test
    fun `a stale selection cannot steal the backoff or roll back the attempt count`() =
        checked {
            var competingClaims = 0
            val source =
                beforeClaim(db) {
                    runBlocking {
                        val winner = checkNotNull(queue.claim(Instant.EPOCH))
                        competingClaims++
                        assertEquals(competingClaims, winner.attempts)
                        val delay = if (competingClaims == 1) 15L else 0L
                        queue.finishWithoutReply(
                            winner,
                            GuestBookingDeliveryStatus.QUEUED,
                            "PREPARATION_FAILED",
                            clock.now.plusSeconds(delay),
                        )
                    }
                }
            val racing = GuestBookingNoticeQueue(source, clock)
            assertEquals(null, racing.claim(Instant.EPOCH))
            assertEquals(1, competingClaims)
            assertEquals(null, queue.claim(Instant.EPOCH))
            clock.advance(15)
            assertEquals(null, racing.claim(Instant.EPOCH))
            assertEquals(2, competingClaims)
            assertTrue(delivery.runOnce())
            assertEquals("3", status(field = "attempts"))
            assertEquals(1, sends())
        }

    @Test
    fun `failed reconciliation leaves a bounded preparation lease even across restarts`() =
        checked {
            repeat(4) { index ->
                val restarted = GuestBookingNoticeQueue(db, clock)
                val claim = checkNotNull(restarted.claim(Instant.EPOCH))
                assertEquals(index + 1, claim.attempts)
                checkNotNull(restarted.prepare(claim))
                // The process lost DB access before the rollback could be recorded.
                clock.advance(61)
                restarted.finishWithoutReply(claim, GuestBookingDeliveryStatus.QUEUED, "LATE", clock.now)
                assertEquals("PREPARING", status())
            }
            assertFalse(delivery.runOnce())
            assertEquals("FAILED", status())
            assertEquals("RETRY_LIMIT", status(field = "outcome"))
            assertEquals("4", status(field = "attempts"))
            assertEquals(0, sends())
        }

    @Test
    fun `a late exception cannot undo a replacement claim or retry a delivered message`() =
        checked {
            val stale = checkNotNull(queue.claim(Instant.EPOCH))
            clock.advance(61)
            val current = checkNotNull(queue.claim(Instant.EPOCH))
            assertTrue(stale.claim != current.claim)
            queue.finishWithoutReply(stale, GuestBookingDeliveryStatus.QUEUED, "PREPARATION_FAILED", clock.now)
            assertEquals("PREPARING", status())
            val details = checkNotNull(queue.prepare(current))
            assertTrue(queue.begin(current, details))
            queue.finishWithoutReply(stale, GuestBookingDeliveryStatus.QUEUED, "PREPARATION_FAILED", clock.now)
            assertEquals("SENDING", status())
            queue.finishAfterReply(current, GuestBookingDeliveryStatus.SENT, "TELEGRAM_ACCEPTED", messageId = 123)
            queue.finishWithoutReply(current, GuestBookingDeliveryStatus.QUEUED, "PREPARATION_FAILED", clock.now)
            assertEquals("SENT", status())
            clock.advance(90)
            assertFalse(delivery.runOnce())
        }

    @Test
    fun `transient database error before a support reply uses its bounded retry and sends once`() =
        checked {
            val club = test.club.toLong()
            var waits = 0
            db.connection.use { other ->
                other.autoCommit = false
                try {
                    other
                        .prepareStatement(
                            "SELECT club_id FROM club_bot_installations WHERE club_id=? FOR UPDATE",
                        ).use {
                            it.setLong(1, club)
                            it.executeQuery().use { rows -> assertTrue(rows.next()) }
                        }
                    val result =
                        retryClubReply({
                            assertEquals(0, sends())
                            waits++
                            other.rollback()
                        }) {
                            http.service.supportReply(http.entry(bot), club, RECIPIENT, "Подтверждаем")
                        }
                    assertEquals(true, result)
                } finally {
                    other.rollback()
                }
            }
            assertEquals(1, waits)
            assertEquals(1, sends())
            assertEquals(bot, http.sent.single().first)
        }

    @Test
    fun `lock timeout before send keeps a bounded retry and delivers exactly once after release`() =
        checked {
            blockConfirmation()
            val after = status()
            val reason = status(field = "outcome")
            assertFalse(delivery.runOnce())
            clock.advance(90)
            val worked = delivery.runOnce()
            assertEquals(
                "QUEUED",
                after,
                "${errors.single()} PREPARING -> $after/$reason retry=$worked calls=${sends()}",
            )
            assertEquals("PREPARATION_FAILED", reason)
            assertTrue(worked)
            assertEquals("SENT", status())
            assertEquals("2", status(field = "attempts"))
            assertEquals(1, sends())
            assertEquals(bot, http.sent.single().first)
            assertEquals(
                RECIPIENT.toString(),
                http.sent
                    .single()
                    .second
                    .string("chat_id"),
            )
            clock.advance(90)
            assertFalse(delivery.runOnce())
            assertEquals(1, sends())
        }
}

@Tag("it")
internal class GuestBookingDeliveryFailurePostgresIT : GuestBookingDeliveryFailureTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target) { block(withShortLockTimeout(it)) }
}

internal fun withShortLockTimeout(db: DataSource) =
    object : DataSource by db {
        override fun getConnection(): Connection =
            db.connection.apply {
                val postgres = metaData.databaseProductName == "PostgreSQL"
                createStatement().use {
                    it.execute(
                        if (postgres) "SET lock_timeout = '900ms'" else "SET LOCK_TIMEOUT 250",
                    )
                }
            }
    }

// Insert the other real transaction after the candidate SELECT and immediately before the claim CAS.
private fun beforeClaim(
    source: DataSource,
    compete: () -> Unit,
): DataSource =
    object : DataSource by source {
        override fun getConnection(): Connection {
            val connection = source.connection
            return object : Connection by connection {
                override fun prepareStatement(sql: String): PreparedStatement {
                    if (sql.startsWith("UPDATE guest_booking_notices SET status='PREPARING'")) compete()
                    return connection.prepareStatement(sql)
                }
            }
        }
    }
