package com.example.bot.routes

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class PromoterTeamCreditRoutesTest : PromoCollectionsFixture() {
    @Test
    fun `actual credit stays personal after leaving one of two teams`() =
        collection { f, source ->
            val teams = path(f)
            val roster = "$C/clubs/${f.club}/managers"
            val promoter = "$C/clubs/${f.club}/promoter"
            val operations = "$C/clubs/${f.club}/operations"
            val (team, _) = connect(f)
            val member =
                ok(teams, B)
                    .getValue("teams")
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("member")
            ok(teams, SECOND_MANAGER, obj("action" to "sales", "team" to team, "sales" to "ALL", "revision" to "2"))
            anotherTeam(f)
            claim(invite(roster, SECOND_MANAGER, "PROMOTER"), B)
            val state = ok(teams, SECOND_MANAGER)
            val batch =
                obj(
                    "action" to "batch",
                    "team" to team,
                    "revision" to state.string("revision"),
                    "roster" to state.string("roster"),
                ) +
                    mapOf(
                        "confirmed" to JsonPrimitive(true),
                        "grant" to JsonPrimitive(true),
                        "people" to JsonArray(listOf(JsonPrimitive(member))),
                    )
            ok(teams, SECOND_MANAGER, JsonObject(batch))
            val create =
                obj(
                    "action" to "promoter_create_booking",
                    "nightId" to f.night,
                    "tableId" to f.table,
                    "guestName" to NAME,
                    "member" to member,
                ) + mapOf("guests" to JsonPrimitive(2), "confirmed" to JsonPrimitive(true))
            val id = ok("$promoter/bookings", B, JsonObject(create)).string("bookingId")
            val booking =
                ok(operations, THIRD_MANAGER)
                    .getValue("bookings")
                    .jsonArray
                    .single()
                    .jsonObject
            val seat =
                obj(
                    "action" to "seat",
                    "mode" to "BILL",
                    "nightId" to f.night,
                    "tableId" to f.table,
                    "bookingId" to id,
                    "expectedBookingUpdatedAt" to booking.string("updatedAt"),
                ) + ("expectedLastSessionId" to JsonNull) + ("seatingSource" to obj("kind" to "AUTO"))
            ok(operations, THIRD_MANAGER, JsonObject(seat))
            val stats = "$promoter/analytics"
            val request = obj("period" to "current")
            for (before in listOf(true, false)) {
                if (!before) ok(teams, A, obj("action" to "remove", "team" to team, "member" to member))
                val metrics = ok(stats, B, request).getValue("totals").jsonObject
                assertEquals("1", metrics.getValue("creditedSeatings").jsonObject.string("count"))
                assertTrue("bookings" !in metrics)
                assertEquals(
                    member,
                    source.scalar("SELECT member_id FROM promo_booking_sources WHERE booking_id='$id'"),
                )
            }
            assertEquals("false", ok(promoter, B).string("canBook"))
        }
}

@Tag("it")
class PromoterTeamCreditPostgresIT : PromoterTeamCreditRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
