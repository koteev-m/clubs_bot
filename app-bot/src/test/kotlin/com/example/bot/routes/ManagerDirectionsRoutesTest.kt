package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse

open class ManagerSupportTest : GuestCabinetRoutesFixture() {
    @Test
    fun `support requires a live separate grant on a legacy entrance source without a desk`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val base = "$C/clubs/${fixture.club}"
                val roster = "$base/managers"
                val tickets = "/api/guest-cabinet-support/tickets?clubId=${fixture.club}"
                val entranceUser = 998113L
                claim(invite(roster, SECOND_MANAGER, "ENTRANCE_MANAGER"), entranceUser)
                assertEquals(HttpStatusCode.Forbidden, requestAs(tickets, entranceUser).status)
                val id =
                    ok(roster, SECOND_MANAGER)
                        .getValue("assignments")
                        .jsonArray
                        .single { it.jsonObject.string("role") == "ENTRANCE_MANAGER" }
                        .jsonObject
                        .string("id")

                suspend fun grant(enabled: Boolean) =
                    ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), id, "support.view", enabled))
                grant(true)
                assertEquals("true", ok("$base/profile", entranceUser).string("canViewSupport"))
                assertEquals(HttpStatusCode.OK, requestAs(tickets, entranceUser).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/operations", entranceUser).status)
                grant(false)
                assertEquals(HttpStatusCode.Forbidden, requestAs(tickets, entranceUser).status)
            }
        }
}

@Tag("it")
class ManagerSupportPostgresIT : ManagerSupportTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

open class ManagerPrepaidSeatTest : ClubNightDeskFixture() {
    @Test
    fun `seat only manager sees a captured deposit flag without amounts and cannot collect it twice`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val create =
                    JsonObject(
                        obj(
                            "action" to "create_booking",
                            "nightId" to desk.night,
                            "tableId" to desk.table,
                            "guestName" to "Guest",
                            "bookingDepositMinor" to "340000",
                        ) + ("guests" to JsonPrimitive(2)),
                    )
                val booking = ok(desk.path, THIRD_MANAGER, create).string("bookingId")
                source.execute(
                    "UPDATE client_role_assignments SET manager_actions=" +
                        """'["client.club.operations.read","client.club.operations.seat"]' """ +
                        "WHERE role_code='FLOOR_MANAGER' AND club_id=${desk.club}",
                )
                val command =
                    JsonObject(
                        obj(
                            "action" to "seat",
                            "nightId" to desk.night,
                            "tableId" to desk.table,
                            "mode" to "DEPOSIT",
                            "bookingId" to booking,
                        ) + ("expectedLastSessionId" to JsonNull),
                    )
                assertEquals(HttpStatusCode.NotFound, requestAs(desk.path, THIRD_MANAGER, command).status)
                source.execute(
                    "INSERT INTO payments(id,booking_id,provider,currency,amount_minor,status," +
                        "payload,idempotency_key) " +
                        "VALUES ('${UUID.randomUUID()}','$booking','telegram','RUB'," +
                        "340000,'CAPTURED','fixture','fixture')",
                )

                fun verifyMasked(view: JsonObject) {
                    for (key in listOf("340000", "bookingDepositMinor", "minDeposit", "amountMinor", "payments")) {
                        assertFalse(key in view.toString(), key)
                    }
                }
                val before = ok(desk.path, THIRD_MANAGER)
                verifyMasked(before)
                val hall =
                    before
                        .getValue("halls")
                        .jsonArray
                        .single()
                        .jsonObject
                val table =
                    hall
                        .getValue("tables")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(JsonPrimitive(true), table["hasRecordedPayment"])
                val charge =
                    JsonObject(seat(desk, desk.table, "340000", "CASH") + ("bookingId" to JsonPrimitive(booking)))
                assertEquals(HttpStatusCode.Conflict, requestAs(desk.path, THIRD_MANAGER, charge).status)
                ok(desk.path, THIRD_MANAGER, command)
                verifyMasked(ok(desk.path, THIRD_MANAGER))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM table_sessions WHERE seating_mode='DEPOSIT'"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM table_deposit_operations"))
            }
        }
}

@Tag("it")
class ManagerPrepaidSeatPostgresIT : ManagerPrepaidSeatTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
