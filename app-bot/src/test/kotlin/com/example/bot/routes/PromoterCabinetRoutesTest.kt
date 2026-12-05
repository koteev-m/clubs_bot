package com.example.bot.routes

import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class PromoterCabinetRoutesTest : ClientManagerRoutesFixture() {
    @Test
    fun `promoter needs explicit club delegation and shares the canonical booking fence`() =
        database { source ->
            val clock = DeskClock()
            withApp(source, clock) {
                val (club, neighbor) = business(source)
                val base = "$C/clubs/$club"
                val managers = "$base/managers"
                val path = "$base/promoter"
                claim(invite(managers, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(managers, SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
                claim(invite(managers, SECOND_MANAGER, "PROMOTER"), FOREIGN)
                assertEquals("false", ok(path, THIRD_MANAGER).string("canBook"))
                assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/$neighbor/promoter", THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/operations", THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/finance", THIRD_MANAGER).status)

                val permission = "client.club.promoter.booking"
                val roster = ok(managers, SECOND_MANAGER)
                val assignments = roster["assignments"]!!.jsonArray.map { it.jsonObject }
                val promoter = assignments.single { it.string("telegramUserId") == THIRD_MANAGER.toString() }
                val delegate =
                    JsonObject(
                        obj(
                            "action" to "delegate",
                            "expectedVersion" to roster.string("version"),
                            "assignmentId" to promoter.string("id"),
                            "expectedAssignmentVersion" to promoter.string("version"),
                            "permission" to permission,
                        ) + ("confirmed" to JsonPrimitive(true)),
                    )
                val granted = ok(managers, SECOND_MANAGER, delegate)
                val grantedPromoter =
                    granted["assignments"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("id") == promoter.string("id") }
                val grant = grantedPromoter["delegations"]!!.jsonArray.single().jsonObject
                assertEquals(permission, grant.string("permission"))
                assertEquals("false", ok(path, FOREIGN).string("canBook"))

                val hall =
                    ok(
                        "$base/halls",
                        SECOND_MANAGER,
                        obj("name" to "Main"),
                    )["halls"]!!.jsonArray.single().jsonObject
                val hallId = hall.string("id")
                val layout =
                    ok(
                        "$base/halls/$hallId/tables",
                        SECOND_MANAGER,
                        JsonObject(
                            obj(
                                "label" to "Table",
                                "expectedVersion" to hall.string("layoutRevision"),
                                "minDeposit" to "30000",
                            ) +
                                mapOf("tableNumber" to JsonPrimitive(1), "capacity" to JsonPrimitive(6)),
                        ),
                    )
                val table =
                    layout["halls"]!!
                        .jsonArray
                        .single()
                        .jsonObject["tables"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string(
                            "id",
                        )
                val calendar = ok("$base/calendar", SECOND_MANAGER)
                val zone = ZoneId.of(calendar.string("timezone"))
                val start = clock.instant().plusSeconds(75).truncatedTo(ChronoUnit.MINUTES)
                val end = start.plusSeconds(6 * 3600)
                ok("$base/calendar", SECOND_MANAGER, calendarChange(calendar, start, end, zone), HttpMethod.Patch)
                val night =
                    ok(path, THIRD_MANAGER)["nights"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id")
                val tables = "$path/nights/$night"
                assertEquals(
                    "true",
                    ok(tables, THIRD_MANAGER)["tables"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("available"),
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(tables, FOREIGN).status)

                val booking =
                    JsonObject(
                        obj(
                            "action" to "promoter_create_booking",
                            "nightId" to night,
                            "tableId" to table,
                            "guestName" to "Guest",
                        ) +
                            mapOf("guests" to JsonPrimitive(2), "confirmed" to JsonPrimitive(true)),
                    )
                val bookings = "$path/bookings"
                assertEquals(HttpStatusCode.NotFound, requestAs(bookings, FOREIGN, booking).status)
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(
                        bookings,
                        THIRD_MANAGER,
                        JsonObject(booking + ("promoterId" to JsonPrimitive("42"))),
                    ).status,
                )
                val liveHold = "guest-live-hold"
                source.connection.use { connection ->
                    connection
                        .prepareStatement(
                            "INSERT INTO booking_holds(event_id,table_id,guests_count,min_deposit,expires_at," +
                                "idempotency_key,slot_start,slot_end) " +
                                "SELECT w.event_id,ht.booking_table_id,2,30000,?,?,?,? " +
                                "FROM client_working_night_events w CROSS JOIN hall_tables ht " +
                                "WHERE w.club_id=? AND w.night_id=? AND ht.id=?",
                        ).use { statement ->
                            statement.setObject(1, clock.instant().plusSeconds(30).atOffset(ZoneOffset.UTC))
                            statement.setString(2, liveHold)
                            statement.setObject(3, start.atOffset(ZoneOffset.UTC))
                            statement.setObject(4, end.atOffset(ZoneOffset.UTC))
                            statement.setLong(5, club.toLong())
                            statement.setLong(6, night.toLong())
                            statement.setLong(7, table.toLong())
                            assertEquals(1, statement.executeUpdate())
                        }
                }
                val held = ok(tables, THIRD_MANAGER)["tables"]!!.jsonArray.single().jsonObject
                assertEquals("false", held.string("available"))
                assertEquals(HttpStatusCode.Conflict, requestAs(bookings, THIRD_MANAGER, booking).status)
                clock.time = clock.instant().plusSeconds(31)

                val key = UUID.randomUUID().toString()
                val results =
                    coroutineScope {
                        List(2) { async { ok(bookings, THIRD_MANAGER, booking, key = key) } }.awaitAll()
                    }
                assertEquals(results[0], results[1])
                assertEquals(HttpStatusCode.Conflict, requestAs(bookings, THIRD_MANAGER, booking).status)
                val confirmed = ok(path, THIRD_MANAGER)["bookings"]!!.jsonArray.single().jsonObject
                assertEquals(results[0].string("bookingId"), confirmed.string("id"))
                assertEquals("BOOKED", confirmed.string("status"))
                assertEquals(
                    "false",
                    ok(tables, THIRD_MANAGER)["tables"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("available"),
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM bookings WHERE booking_channel='PROMOTER'"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM table_deposit_operations"))

                val secondPromoter = assignments.single { it.string("telegramUserId") == FOREIGN.toString() }
                val secondGrant =
                    JsonObject(
                        delegate +
                            mapOf(
                                "expectedVersion" to JsonPrimitive(ok(managers, SECOND_MANAGER).string("version")),
                                "assignmentId" to JsonPrimitive(secondPromoter.string("id")),
                                "expectedAssignmentVersion" to JsonPrimitive(secondPromoter.string("version")),
                            ),
                    )
                ok(managers, SECOND_MANAGER, secondGrant)
                val otherWorkspace = ok(path, FOREIGN)
                assertEquals("true", otherWorkspace.string("canBook"))
                assertTrue(otherWorkspace["bookings"]!!.jsonArray.isEmpty())

                val current = ok(managers, SECOND_MANAGER)
                val revoke =
                    JsonObject(
                        obj(
                            "action" to "revoke_delegation",
                            "expectedVersion" to current.string("version"),
                            "assignmentId" to promoter.string("id"),
                            "expectedAssignmentVersion" to grantedPromoter.string("version"),
                            "delegationId" to grant.string("id"),
                            "expectedDelegationVersion" to grant.string("version"),
                        ) + ("confirmed" to JsonPrimitive(true)),
                    )
                ok(managers, SECOND_MANAGER, revoke)
                assertEquals("false", ok(path, THIRD_MANAGER).string("canBook"))
                assertFalse("bookings" in ok(path, THIRD_MANAGER))
                assertEquals(HttpStatusCode.NotFound, requestAs(bookings, THIRD_MANAGER, booking, key = key).status)
            }
        }
}

@Tag("it")
class PromoterCabinetPostgresIT : PromoterCabinetRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
