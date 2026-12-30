package com.example.bot.routes

import com.example.bot.data.client.onboarding.SeasonCommand
import com.example.bot.data.client.onboarding.SeasonRule
import com.example.bot.data.client.onboarding.SeasonStep
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class SeasonPassportRoutesTest : GuestCabinetRoutesFixture() {
    private fun command(
        action: String,
        version: Long,
        date: String? = null,
    ): JsonObject {
        val rule =
            date?.let {
                SeasonRule(
                    "count",
                    "Свой человек",
                    "Одна ночь",
                    "local",
                    "range",
                    it,
                    it,
                    1,
                    listOf("8801"),
                    "8801",
                    "visit",
                    null,
                    false,
                    listOf(SeasonStep(1, "title", "Свой человек", 10)),
                )
            }
        return Json.encodeToJsonElement(SeasonCommand(action, version, UUID.randomUUID().toString(), rule)).jsonObject
    }

    @Test
    fun `unlinked party creates one booking checkin without a personal visit`() =
        databaseAt(null) { source ->
            val fixture = prepare(source, currentNight = true)
            val desk = "/api/client/clubs/${fixture.club}/operations"
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(15)) {
                val fields =
                    obj(
                        "action" to "create_booking",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "guestName" to "Анна",
                        "source" to "CLUB",
                        "bookingDepositMinor" to "0",
                    )
                val booking = ok(desk, THIRD_MANAGER, JsonObject(fields + ("guests" to JsonPrimitive(3))))
                val row =
                    ok(desk, THIRD_MANAGER)
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals("false", row.string("guestAccountLinked"))
                val mark =
                    obj(
                        "action" to "mark_arrived",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to booking.string("bookingId"),
                        "expectedUpdatedAt" to row.string("updatedAt"),
                    )
                repeat(2) { ok(desk, THIRD_MANAGER, mark) }
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM checkins"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_visits"))
            }
        }

    @Test
    fun `populated V125 remains opt in after V126 and concurrent publication is scoped and idempotent`() =
        databaseAt("125") { source ->
            val fixture = prepare(source, currentNight = true)
            val club = fixture.club
            val guest = "/api/guest-cabinet/clubs/$club"
            val staff = "/api/guest-program/staff/clubs/$club"
            val date = source.scalar("SELECT business_date FROM club_operational_nights WHERE id=8802")
            // Keep the clock just before the next database microsecond across the write and the next request.
            val time =
                Instant
                    .now()
                    .plusSeconds(15)
                    .truncatedTo(ChronoUnit.MICROS)
                    .plusNanos(999)
            withGuestApp(source, fixture, guestTime = time) {
                ok("$staff/loyalty", SECOND_MANAGER, obj("startsOn" to date))
                admitGuestBooking(fixture, guest)
                val desk = ok("/api/client/clubs/$club/operations", THIRD_MANAGER)
                val booked =
                    desk
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals("true", booked.string("guestAccountLinked"))
                assertTrue("guestUserId" !in booked)
                assertEquals("1", ok("$guest/loyalty", CABINET_GUEST).string("stamps"))
            }
            val dialect = source.connection.use { if (it.metaData.databaseProductName == "H2") "h2" else "postgresql" }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            withGuestApp(source, fixture, guestTime = time) {
                val editor = "$staff/passport"
                val view = "$guest/passport"
                assertEquals(HttpStatusCode.NotFound, requestAs(view, CABINET_GUEST).status)
                val draft = command("draft", 0, date)
                assertEquals(HttpStatusCode.NotFound, requestAs(editor, THIRD_MANAGER, draft).status)
                assertEquals("1", ok(editor, RECIPIENT, draft).string("version"))
                assertTrue("passportAvailable" !in ok("/api/guest-cabinet", CABINET_GUEST))
                val publish = command("publish", 1, date)
                val versions =
                    coroutineScope { List(2) { async { ok(editor, RECIPIENT, publish).string("version") } }.awaitAll() }
                assertEquals(listOf("2", "2"), versions)
                assertEquals(HttpStatusCode.Conflict, requestAs(editor, RECIPIENT, command("publish", 1, date)).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-program/staff/clubs/${fixture.other}/passport", SECOND_MANAGER).status,
                )
                assertEquals("true", ok("/api/guest-cabinet", CABINET_GUEST).string("passportAvailable"))
                val results = coroutineScope { List(2) { async { ok(view, CABINET_GUEST) } }.awaitAll() }
                assertEquals(results.first(), results.last())
                val award =
                    results
                        .first()
                        .getValue("awards")
                        .jsonArray
                        .single()
                assertTrue(ok(view, FOREIGN).getValue("awards").jsonArray.isEmpty())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-cabinet/clubs/${fixture.other}/passport", CABINET_GUEST).status,
                )
                val visit =
                    ok("$staff/visits", SECOND_MANAGER)
                        .getValue("visits")
                        .jsonArray
                        .single()
                        .jsonObject
                val path = "$staff/visits/${visit.string("id")}/correction"
                val void = obj("action" to "void", "reason" to "Ошибка входа", "version" to visit.string("version"))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, RECIPIENT, void).status)
                val revoked = ok(path, SECOND_MANAGER, void)
                assertTrue(ok(view, CABINET_GUEST).getValue("awards").jsonArray.isEmpty())
                ok(
                    path,
                    SECOND_MANAGER,
                    obj(
                        "action" to "restore",
                        "reason" to "Сверили вход",
                        "version" to revoked.string("version"),
                    ),
                )
                assertEquals(award, ok(view, CABINET_GUEST).getValue("awards").jsonArray.single())
                assertEquals("true", ok(editor, SECOND_MANAGER, command("pause", 2)).string("paused"))
                assertEquals("true", ok(view, CABINET_GUEST).string("paused"))
                assertEquals("false", ok(editor, RECIPIENT, command("resume", 3)).string("paused"))
                assertEquals("false", ok(view, CABINET_GUEST).string("paused"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM season_passport_awards"))
                assertEquals("1", ok("$guest/loyalty", CABINET_GUEST).string("stamps"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits"))
            }
        }
}

@Tag("it")
class SeasonPassportRoutesPostgresIT : SeasonPassportRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
