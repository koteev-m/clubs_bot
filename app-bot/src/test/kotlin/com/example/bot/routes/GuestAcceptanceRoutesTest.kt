package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClientWorkingNightMaintenance
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.ZoneOffset
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class GuestAcceptanceRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `closed guest policy covers direct API requests without blocking the floor desk`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture, allowedTelegramIds = setOf(CABINET_GUEST)) {
                val club = fixture.club
                val guest = "/api/guest-cabinet/clubs/$club"
                val music = "/api/guest-club-music/$club"
                val invitations = "/api/guest-cabinet-invitations/clubs/$club"
                val support = "/api/guest-cabinet-support/tickets"
                for (path in listOf(
                    "/api/guest-cabinet",
                    "$guest/nights/8802",
                    "$guest/visits",
                    "$guest/loyalty",
                    music,
                    "$music/1/audio",
                    invitations,
                    "$support/my",
                    "$support/my/1",
                )) {
                    val outsider = if (path.startsWith(support)) THIRD_MANAGER else FOREIGN
                    assertEquals(HttpStatusCode.NotFound, requestAs(path, outsider).status, path)
                }
                val acceptanceToken = obj("token" to "a".repeat(32))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$invitations/resolve", FOREIGN, acceptanceToken).status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs("$invitations/accept", FOREIGN, acceptanceToken).status)
                val message = requestAs("$support/1/messages", THIRD_MANAGER, obj("text" to "Test")).status
                assertEquals(HttpStatusCode.NotFound, message)
                assertEquals(HttpStatusCode.NotFound, requestAs(support, THIRD_MANAGER, obj("text" to "Test")).status)
                assertEquals(HttpStatusCode.Forbidden, requestAs("$support/my", FOREIGN).status)
                ok("/api/guest-cabinet", CABINET_GUEST)
                assertEquals(HttpStatusCode.OK, requestAs(music, CABINET_GUEST).status)
                assertEquals(HttpStatusCode.OK, requestAs(invitations, CABINET_GUEST).status)
                assertEquals(HttpStatusCode.OK, requestAs("$support/my", CABINET_GUEST).status)
                ok("$C/clubs/$club/operations/nights/8802", THIRD_MANAGER)
            }
        }

    @Test
    fun `floor booking can omit party and arrival and validates current promoter assignment`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val root = "$C/clubs/${fixture.club}"
            val desk = "$root/operations"
            val roster = "$root/managers"
            withApp(source) {
                claim(invite(roster, SECOND_MANAGER, "PROMOTER"), FOREIGN)
            }
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(30)) {
                val create =
                    obj(
                        "action" to "create_booking",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "guestName" to "Гость проверки",
                        "bookingDepositMinor" to "0",
                    )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(
                        desk,
                        THIRD_MANAGER,
                        JsonObject(
                            create - "bookingDepositMinor",
                        ),
                    ).status,
                )
                val id = ok(desk, THIRD_MANAGER, create).string("bookingId")

                suspend fun snapshot() = ok(desk, THIRD_MANAGER)

                suspend fun booking() = snapshot()["bookings"]!!.jsonArray.single().jsonObject
                val emptyBooking = booking()
                assertEquals("null", emptyBooking.string("guests"))
                assertEquals("null", emptyBooking.string("arrivalBy"))
                assertEquals("null", emptyBooking.string("waitUntil"))
                assertEquals("null", emptyBooking.string("source"))
                val promoter = snapshot()["promoters"]!!.jsonArray.single().jsonObject
                val update =
                    obj(
                        "action" to "update_booking",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to id,
                        "expectedUpdatedAt" to emptyBooking.string("updatedAt"),
                        "arrivalBy" to fixture.arrival.toString(),
                        "source" to "PROMOTER",
                        "promoterId" to promoter.string("id"),
                    )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(desk, THIRD_MANAGER, JsonObject(update + ("guests" to JsonPrimitive(7)))).status,
                )
                val invalidPromoter = JsonObject(update + ("promoterId" to JsonPrimitive("999999")))
                assertEquals(HttpStatusCode.NotFound, requestAs(desk, THIRD_MANAGER, invalidPromoter).status)
                ok(desk, THIRD_MANAGER, JsonObject(update + ("guests" to JsonPrimitive(3))))
                val completed = booking()
                assertEquals("3", completed.string("guests"))
                assertEquals("PROMOTER", completed.string("source"))
                assertEquals(promoter.string("id"), completed.string("promoterId"))
                val move =
                    obj(
                        "action" to "move_booking",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to id,
                        "expectedUpdatedAt" to completed.string("updatedAt"),
                        "destinationTableId" to fixture.otherTable,
                    )
                ok(desk, THIRD_MANAGER, move)
                assertEquals(promoter.string("id"), booking().string("promoterId"))
                val staff = ok(roster, SECOND_MANAGER)
                val assignment =
                    staff["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                        it.string("role") == "PROMOTER"
                    }
                ok(roster, SECOND_MANAGER, revokeSource(staff, assignment, "revoke_assignment"))
                assertTrue(snapshot()["promoters"]!!.jsonArray.isEmpty())
                assertEquals(promoter.string("id"), booking().string("promoterId"))
                val seat =
                    obj(
                        "action" to "seat",
                        "nightId" to "8802",
                        "tableId" to fixture.otherTable,
                        "bookingId" to id,
                        "mode" to "BILL",
                    )
                ok(
                    desk,
                    THIRD_MANAGER,
                    JsonObject(
                        seat + ("expectedLastSessionId" to JsonNull) + ("guests" to JsonPrimitive(2)),
                    ),
                )
                assertEquals("3", booking().string("guests"))
                assertEquals("2", source.scalar("SELECT seated_guests FROM table_sessions"))
                assertEquals("0", source.scalar("SELECT count(*) FROM payments"))
            }
        }

    @Test
    fun `staff reservation without arrival expires only at the end of the night`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val desk = "$C/clubs/${fixture.club}/operations"
            withGuestApp(source, fixture) {
                ok(
                    desk,
                    THIRD_MANAGER,
                    obj(
                        "action" to "create_booking",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "guestName" to "Без времени",
                        "bookingDepositMinor" to "0",
                    ),
                )
            }
            val close = fixture.start.plusSeconds(6 * 3600L)
            runBlocking {
                ClientWorkingNightMaintenance(source, Clock.fixed(close.minusSeconds(1), ZoneOffset.UTC)).refresh()
                assertEquals("BOOKED", source.scalar("SELECT status FROM bookings"))
                ClientWorkingNightMaintenance(source, Clock.fixed(close, ZoneOffset.UTC)).refresh()
            }
            assertEquals("NO_SHOW", source.scalar("SELECT status FROM bookings"))
        }

    @Test
    fun `manager can change an encrypted contact without exposing it as plain phone`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to "8802", "tableId" to fixture.table))
                val initial = JsonObject(confirmation(fixture, hold, 3) + ("phone" to JsonPrimitive("+79990000001")))
                val id = ok("$root/bookings", CABINET_GUEST, initial).string("id")
                val desk = "$C/clubs/${fixture.club}/operations"

                suspend fun requestBody(phone: String): JsonObject {
                    val row = ok(desk, THIRD_MANAGER)["bookings"]!!.jsonArray.single().jsonObject
                    return obj(
                        "action" to "update_booking",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to id,
                        "expectedUpdatedAt" to row.string("updatedAt"),
                        "guestName" to "Подтверждённый гость",
                        "bookingDepositMinor" to "0",
                        "phone" to phone,
                    )
                }
                ok(desk, THIRD_MANAGER, requestBody("+79990000002"))
                assertEquals("0", source.scalar("SELECT count(*) FROM bookings WHERE phone_e164 IS NOT NULL"))
                assertEquals(
                    "1",
                    source.scalar(
                        "SELECT count(*) FROM bookings WHERE encrypted_phone IS NOT NULL AND phone_hash IS NOT NULL",
                    ),
                )
                ok(desk, THIRD_MANAGER, requestBody(""))
                assertEquals(
                    "0",
                    source.scalar(
                        "SELECT count(*) FROM bookings WHERE encrypted_phone IS NOT NULL OR phone_hash IS NOT NULL",
                    ),
                )
                source.connection.use { connection ->
                    connection.createStatement().use {
                        it.executeUpdate(
                            "UPDATE bookings SET anonymized_at=CURRENT_TIMESTAMP",
                        )
                    }
                }
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(desk, THIRD_MANAGER, requestBody("+79990000003")).status,
                )
            }
        }

    @Test
    fun `V094 keeps legacy rows and marks only receipt backed Mini App bookings`() =
        databaseAt("93") { source ->
            val fixture = prepare(source)
            source.connection.use { connection ->
                val receiptBooking = UUID.randomUUID()
                val legacyBooking = UUID.randomUUID()
                val insert =
                    """
                    INSERT INTO bookings(id,event_id,club_id,table_id,table_number,guest_name,guests_count,
                        min_deposit,total_deposit,slot_start,slot_end,status,qr_secret,idempotency_key,created_at,updated_at)
                    SELECT ?,e.id,e.club_id,t.id,t.table_number,'Сохранённая бронь',3,0,0,e.start_at,e.end_at,
                        'CANCELLED',?,?,e.start_at,e.start_at
                    FROM events e JOIN tables t ON t.club_id=e.club_id WHERE e.id=8801 AND t.table_number=1
                    """.trimIndent()
                for (id in listOf(receiptBooking, legacyBooking)) {
                    connection.prepareStatement(insert).use { statement ->
                        statement.setObject(1, id)
                        statement.setString(2, id.toString())
                        statement.setString(3, id.toString())
                        assertEquals(1, statement.executeUpdate())
                    }
                }
                connection
                    .prepareStatement(
                        "INSERT INTO guest_booking_commands(club_id,operation,key_hash,request_hash,result_id) " +
                            "VALUES (?,'CONFIRM','migration-test','migration-test',?)",
                    ).use { statement ->
                        statement.setLong(1, fixture.club.toLong())
                        statement.setObject(2, receiptBooking)
                        statement.executeUpdate()
                    }
            }
            upgradeClubFixture(source)
            assertEquals(
                "2",
                source.scalar("SELECT count(*) FROM bookings WHERE guests_count=3 AND status='CANCELLED'"),
            )
            assertEquals("1", source.scalar("SELECT count(*) FROM bookings WHERE booking_channel='MINI_APP'"))
            assertEquals("1", source.scalar("SELECT count(*) FROM bookings WHERE booking_channel IS NULL"))
        }
}

@Tag("it")
class GuestAcceptanceRoutesPostgresIT : GuestAcceptanceRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
