package com.example.bot.routes

import io.ktor.client.request.header
import io.ktor.client.request.patch
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.SQLException
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

open class GuestDepositRulesRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `night rule requires fresh confirmation without extending or duplicating hold`() =
        database { source ->
            val fixture = prepare(source)
            addAdjacentNight(source, fixture)
            withGuestApp(source, fixture) {
                val guest = "/api/guest-cabinet/clubs/${fixture.club}"
                val holdBody = obj("nightId" to fixture.night, "tableId" to fixture.table)
                val holdKey = UUID.randomUUID().toString()
                val confirmKey = UUID.randomUUID().toString()
                val ordinary = rate("3000000", "500000")
                val special = rate("2000000", "300000")
                updateRule(
                    source,
                    fixture,
                    JsonObject(
                        mapOf(
                            "capacity" to JsonPrimitive(8),
                            "recommendedCapacity" to JsonPrimitive(6),
                            "staffCapacity" to JsonPrimitive(10),
                            "depositRule" to ordinary,
                        ),
                    ),
                )
                val hold = ok("$guest/holds", CABINET_GUEST, holdBody, key = holdKey)
                assertEquals(
                    Instant.parse(hold.string("expiresAt")).minusSeconds(300),
                    fixture.start.minusSeconds(60),
                )
                assertEquals("3000000", confirmation(fixture, hold, 5).string("expectedDepositMinor"))
                assertEquals("3500000", confirmation(fixture, hold, 6).string("expectedDepositMinor"))
                assertEquals("4000000", confirmation(fixture, hold, 7).string("expectedDepositMinor"))
                assertEquals("4500000", confirmation(fixture, hold, 8).string("expectedDepositMinor"))
                val unsafe = JsonObject(confirmation(fixture, hold, 7) + ("expectedDepositMinor" to JsonPrimitive("1")))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$guest/bookings", CABINET_GUEST, unsafe, key = confirmKey).status,
                )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(
                        "$guest/bookings",
                        CABINET_GUEST,
                        confirmation(fixture, hold, 9),
                        key = confirmKey,
                    ).status,
                )
                val override = JsonObject(obj("nightId" to fixture.night) + ("depositRule" to special))
                assertEquals(HttpStatusCode.NotFound, patchRule(source, fixture, override, THIRD_MANAGER).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    patchRule(
                        source,
                        fixture,
                        JsonObject(override + ("nightId" to JsonPrimitive("123456"))),
                        SECOND_MANAGER,
                    ).status,
                )
                updateRule(source, fixture, override)
                val adjacent = ok("$guest/nights/9802", CABINET_GUEST)
                val adjacentHall =
                    adjacent
                        .getValue("halls")
                        .jsonArray
                        .single()
                        .jsonObject
                val adjacentTable =
                    adjacentHall
                        .getValue("tables")
                        .jsonArray
                        .first()
                        .jsonObject
                val adjacentRule = adjacentTable.getValue("depositRule").jsonObject
                assertEquals("3000000", adjacentRule.string("baseMinor"))
                assertEquals("false", adjacentRule.string("special"))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(
                        "$guest/bookings",
                        CABINET_GUEST,
                        confirmation(fixture, hold, 7),
                        key = confirmKey,
                    ).status,
                )
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM bookings"))
                val refreshed = ok("$guest/holds", CABINET_GUEST, holdBody, key = holdKey)
                assertEquals(hold.string("id"), refreshed.string("id"))
                assertEquals(hold.string("expiresAt"), refreshed.string("expiresAt"))
                val confirmation = confirmation(fixture, refreshed, 7)
                assertEquals("2600000", confirmation.string("expectedDepositMinor"))
                val booking = ok("$guest/bookings", CABINET_GUEST, confirmation, key = confirmKey)
                assertEquals("2600000", booking.string("agreementMinor"))
                assertEquals("0", booking.string("receivedMinor"))
                assertEquals("true", booking.getValue("depositRule").jsonObject.string("special"))

                updateRule(source, fixture, JsonObject(override + ("depositRule" to JsonNull)))
                val floor = ok("$guest/nights/${fixture.night}", CABINET_GUEST)
                val tables =
                    floor
                        .getValue("halls")
                        .jsonArray
                        .single()
                        .jsonObject
                        .getValue("tables")
                        .jsonArray
                val byId =
                    tables.associate {
                        it.jsonObject.string("id") to
                            it.jsonObject.getValue("depositRule").jsonObject
                    }
                assertEquals("3000000", byId.getValue(fixture.table).string("baseMinor"))
                assertEquals("800000", byId.getValue(fixture.otherTable).string("baseMinor"))
                assertEquals(
                    booking.string("id"),
                    ok("$guest/bookings", CABINET_GUEST, confirmation, key = confirmKey).string("id"),
                )
                assertEquals("2600000", source.scalar("SELECT staff_booking_deposit_minor FROM bookings"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM payments"))
                assertEquals(
                    "3",
                    source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='client.club.booking_deposit.update'"),
                )
            }
        }

    @Test
    fun `floor manager can change only settings delegated for this club`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val rule = JsonObject(mapOf("depositRule" to rate("3000000", "500000")))
                val path = "$C/clubs/${fixture.club}/managers"
                assertEquals(HttpStatusCode.NotFound, patchRule(source, fixture, rule, THIRD_MANAGER).status)
                val current = ok(path, SECOND_MANAGER)
                val floor =
                    current
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                val common =
                    obj(
                        "assignmentId" to floor.string("id"),
                        "expectedAssignmentVersion" to floor.string("version"),
                    )
                val grant =
                    JsonObject(
                        common +
                            obj(
                                "action" to "delegate",
                                "expectedVersion" to current.string("version"),
                                "permission" to "client.club.layout.write",
                            ) + ("confirmed" to JsonPrimitive(true)),
                    )
                val granted = ok(path, SECOND_MANAGER, grant)
                assertEquals(HttpStatusCode.OK, patchRule(source, fixture, rule, THIRD_MANAGER).status)
                val grantView =
                    granted
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                val delegation =
                    grantView
                        .getValue("delegations")
                        .jsonArray
                        .single()
                        .jsonObject
                val revoke =
                    JsonObject(
                        obj(
                            "action" to "revoke_delegation",
                            "expectedVersion" to granted.string("version"),
                            "assignmentId" to grantView.string("id"),
                            "expectedAssignmentVersion" to grantView.string("version"),
                            "delegationId" to delegation.string("id"),
                            "expectedDelegationVersion" to delegation.string("version"),
                        ) +
                            ("confirmed" to JsonPrimitive(true)),
                    )
                ok(path, SECOND_MANAGER, revoke)
                assertEquals(HttpStatusCode.NotFound, patchRule(source, fixture, rule, THIRD_MANAGER).status)
            }
        }

    @Test
    fun `V095 through V101 leave fixed table capacity price and historical booking unchanged`() =
        databaseAt("94") { source ->
            val fixture = prepare(source)
            source.connection.use { connection ->
                connection
                    .prepareStatement(
                        """
                        INSERT INTO bookings(id,event_id,club_id,table_id,table_number,guest_name,guests_count,
                            min_deposit,total_deposit,slot_start,slot_end,status,qr_secret,
                            idempotency_key,created_at,updated_at)
                        SELECT ?,e.id,e.club_id,t.id,t.table_number,
                            'Сохранённая бронь',NULL,8000,0,e.start_at,e.end_at,
                            'CANCELLED',?,?,e.start_at,e.start_at
                        FROM events e JOIN tables t ON t.club_id=e.club_id WHERE e.id=8801 AND t.table_number=2
                        """.trimIndent(),
                    ).use { statement ->
                        val id = UUID.randomUUID()
                        statement.setObject(1, id)
                        statement.setString(2, id.toString())
                        statement.setString(3, id.toString())
                        assertEquals(1, statement.executeUpdate())
                    }
            }
            val dialect =
                source.connection.use {
                    if (it.metaData.databaseProductName == "PostgreSQL") "postgresql" else "h2"
                }
            assertEquals(3, migrateBookingRulesFixture(source, dialect, "97"))
            val historical = "SELECT min_deposit FROM bookings WHERE guest_name='Сохранённая бронь'"
            val amount = source.scalar(historical)
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "98"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "99"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "100"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "101"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "102"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "103"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "104"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "105"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "106"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "107"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "108"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "109"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "110"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "111"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "112"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "113"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "114"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "115"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "116"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "117"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "118"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "119"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "120"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "121"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "122"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "123"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "124"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "125"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            assertEquals(amount, source.scalar(historical))
            source.connection.use { connection ->
                connection.createStatement().use { statement ->
                    assertFailsWith<SQLException> {
                        statement.executeUpdate("UPDATE tables SET recommended_capacity=capacity+1")
                    }
                    assertFailsWith<SQLException> {
                        statement.executeUpdate("UPDATE tables SET staff_capacity=capacity-1")
                    }
                }
            }
            assertEquals(
                "1",
                source.scalar(
                    "SELECT COUNT(*) FROM bookings WHERE min_deposit=8000 " +
                        "AND guests_count IS NULL AND deposit_rule_snapshot IS NULL",
                ),
            )
            withGuestApp(source, fixture) {
                val floor = ok("/api/guest-cabinet/clubs/${fixture.club}/nights/${fixture.night}", CABINET_GUEST)
                val tables =
                    floor
                        .getValue("halls")
                        .jsonArray
                        .single()
                        .jsonObject
                        .getValue("tables")
                        .jsonArray
                val table = tables.last().jsonObject
                assertEquals("6", table.string("capacity"))
                assertEquals("6", table.string("recommendedCapacity"))
                val deposit = table.getValue("depositRule").jsonObject
                assertEquals("FIXED", deposit.string("mode"))
                assertEquals("800000", deposit.string("baseMinor"))
                assertTrue(deposit["includedGuests"] == JsonNull)
            }
        }

    private fun addAdjacentNight(
        source: DataSource,
        fixture: Fixture,
    ) {
        val club = fixture.club
        val start = fixture.start.plusSeconds(86400)
        val end = start.plusSeconds(36000)
        val date = start.atZone(java.time.ZoneOffset.UTC).toLocalDate()
        source.connection.use { connection ->
            connection.createStatement().use { statement ->
                listOf(
                    "INSERT INTO events(id,club_id,start_at,end_at) VALUES (9801,$club,'$start','$end')",
                    "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone,start_at,end_at," +
                        "source,status,created_at,updated_at) SELECT 9802,n.client_id,$club,'$date',n.timezone," +
                        "'$start','$end','EXCEPTION','SCHEDULED',n.created_at,n.updated_at " +
                        "FROM club_operational_nights n WHERE n.id=${fixture.night}",
                    "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                        "legacy_start_at,legacy_end_at) VALUES ($club,9802,9801,'$start','$end')",
                    "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,9802,9801)",
                    "INSERT INTO booking_cutover_fences(club_id,canonical_night_id,booking_table_id) " +
                        "SELECT $club,9802,id FROM tables WHERE club_id=$club",
                ).forEach(statement::executeUpdate)
            }
        }
    }

    private suspend fun ApplicationTestBuilder.updateRule(
        source: DataSource,
        fixture: Fixture,
        fields: JsonObject,
    ) {
        val response = patchRule(source, fixture, fields, SECOND_MANAGER)
        assertEquals(HttpStatusCode.OK, response.status, response.bodyAsText())
    }

    private suspend fun ApplicationTestBuilder.patchRule(
        source: DataSource,
        fixture: Fixture,
        fields: JsonObject,
        actor: Long,
    ) = client.patch(
        "$C/clubs/${fixture.club}/halls/${source.scalar(
            "SELECT hall_id FROM hall_tables WHERE id=${fixture.table}",
        )}/tables/${fixture.table}",
    ) {
        header("X-Telegram-Init-Data", signed(actor))
        header("Idempotency-Key", UUID.randomUUID().toString())
        contentType(ContentType.Application.Json)
        val revision = source.scalar("SELECT layout_revision FROM halls WHERE club_id=${fixture.club}")
        setBody(JsonObject(fields + ("expectedVersion" to JsonPrimitive(revision))).toString())
    }

    private fun rate(
        base: String,
        extra: String,
    ) = JsonObject(
        obj("mode" to "PER_GUEST", "baseMinor" to base, "extraMinor" to extra) + ("includedGuests" to JsonPrimitive(5)),
    )
}

@Tag("it")
class GuestDepositRulesRoutesPostgresIT : GuestDepositRulesRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
