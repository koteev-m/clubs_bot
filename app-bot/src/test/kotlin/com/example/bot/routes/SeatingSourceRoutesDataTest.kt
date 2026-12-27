package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.SQLException
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

open class SeatingSourceRoutesDataTest : ClubNightDeskFixture() {
    private suspend fun ApplicationTestBuilder.promoter(
        desk: DeskFixture,
        db: DataSource,
        telegram: Long,
    ): String {
        val roster = "$C/clubs/${desk.club}/managers"
        claim(invite(roster, SECOND_MANAGER, "PROMOTER"), telegram)
        return db.scalar("SELECT id FROM users WHERE telegram_user_id=$telegram")
    }

    private fun JsonObject.origin(
        kind: String,
        id: String? = null,
    ): JsonObject {
        val fields = obj("kind" to kind) + id?.let { obj("promoterId" to it) }.orEmpty()
        return JsonObject(this + ("seatingSource" to JsonObject(fields)))
    }

    private fun edit(
        d: DeskFixture,
        sid: String,
        version: String,
        person: String?,
        note: String,
        explicit: Boolean = true,
    ) = JsonObject(
        obj(
            "action" to "correct_seating",
            "sessionId" to sid,
            "nightId" to d.night,
            "tableId" to d.table,
            "reason" to "Guest confirmed",
            "expectedVersion" to version,
            "note" to note,
        ) + ("guests" to JsonNull) + ("promoterId" to JsonPrimitive(person)) +
            (if (explicit) obj("sourceAction" to "CHOOSE") else emptyMap()),
    )

    private fun JsonObject.details(id: String) =
        getValue(
            "seatings",
        ).jsonArray.single { it.jsonObject.string("id") == id }.jsonObject.getValue("details").jsonObject

    @Test
    fun `original receipt survives reuse, edits, old comment and closed night`() =
        database { db ->
            val clock = DeskClock()
            withApp(db, clock) {
                val d = setup(db, durationSeconds = 70)
                val anna = promoter(d, db, 998107L)
                val boris = promoter(d, db, 998108L)
                val lev = promoter(d, db, 998109L)
                db.execute("UPDATE users SET display_name='Анна Орлова', username='north_demo' WHERE id=$anna")
                db.execute("UPDATE users SET display_name='  АННА  орлова', username='dj_demo' WHERE id=$boris")
                db.execute("UPDATE users SET display_name='Лев', username='lev_demo' WHERE id=$lev")
                val people =
                    ok(d.path, THIRD_MANAGER).getValue("promoters").jsonArray.associate {
                        it.jsonObject.string("id") to it.jsonObject
                    }
                assertEquals("north_demo", people.getValue(anna).string("username"))
                assertEquals("dj_demo", people.getValue(boris).string("username"))
                assertTrue("username" !in people.getValue(lev))
                val key = UUID.randomUUID().toString()
                val first = seat(d, d.table, "250000", "CASH").origin("PROMOTER", anna)
                val receipt = ok(d.path, THIRD_MANAGER, first, key = key)
                val id = receipt.string("sessionId")
                assertEquals(anna, receipt.getValue("initialSource").jsonObject.string("promoterId"))
                assertEquals(anna, ok(d.path, THIRD_MANAGER).details(id).string("promoterId"))
                val old = edit(d, id, "0", anna, "Keep", explicit = false)
                val v = ok(d.path, THIRD_MANAGER, old).string("correctionId")
                assertEquals(anna, ok(d.path, THIRD_MANAGER).details(id).string("promoterId"))
                val correction = edit(d, id, v, lev, "Keep")
                val fixKey = UUID.randomUUID().toString()
                val fixed = ok(d.path, THIRD_MANAGER, correction, key = fixKey)
                assertEquals(receipt, ok(d.path, THIRD_MANAGER, first, key = key))
                assertEquals(lev, ok(d.path, THIRD_MANAGER).details(id).string("promoterId"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM table_sessions"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM table_deposit_operations"))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(d.path, THIRD_MANAGER, first.origin("CLUB"), key = key).status,
                )
                assertEquals(HttpStatusCode.Conflict, requestAs(d.path, THIRD_MANAGER, correction).status)
                val release =
                    obj(
                        "action" to "release",
                        "nightId" to d.night,
                        "tableId" to d.table,
                        "sessionId" to id,
                        "expectedLastSessionId" to id,
                    )
                ok(d.path, THIRD_MANAGER, release)
                val second = JsonObject(first.origin("PROMOTER", boris) + obj("expectedLastSessionId" to id))
                val next = ok(d.path, THIRD_MANAGER, second).string("sessionId")
                val toClub = edit(d, id, fixed.string("correctionId"), null, "Keep")
                val version = ok(d.path, THIRD_MANAGER, toClub).string("correctionId")
                val view = ok(d.path, THIRD_MANAGER)
                assertEquals("CLUB", view.details(id).string("sourceKind"))
                assertEquals(boris, view.details(next).string("promoterId"))
                assertEquals(next, db.scalar("SELECT id FROM table_sessions WHERE status='OPEN'"))
                assertEquals(fixed, ok(d.path, THIRD_MANAGER, correction, key = fixKey))
                assertEquals(receipt, ok(d.path, THIRD_MANAGER, first, key = key))
                clock.time = clock.time.plusSeconds(75)
                ok(d.path, THIRD_MANAGER, edit(d, id, version, lev, "Keep"))
                val history = ok("${d.path}/nights/${d.night}", THIRD_MANAGER)
                assertEquals(lev, history.details(id).string("promoterId"))
                assertEquals("Keep", history.details(id).string("note"))
                assertEquals(boris, history.details(next).string("promoterId"))
                assertEquals("500000", db.scalar("SELECT SUM(amount_minor) FROM table_deposit_operations"))
                assertFailsWith<SQLException> {
                    db.execute("UPDATE table_sessions SET initial_promoter_user_id=$lev WHERE id=$id")
                }
            }
        }

    @Test
    fun `booking version, active promoter and explicit override are independent`() =
        database { db ->
            withApp(db) {
                val d = setup(db)
                val id = promoter(d, db, 998107L)
                val command =
                    obj(
                        "action" to "create_booking",
                        "nightId" to d.night,
                        "tableId" to d.table,
                        "guestName" to "Guest",
                        "source" to "PROMOTER",
                        "promoterId" to id,
                        "bookingDepositMinor" to "0",
                    )
                val booking = ok(d.path, THIRD_MANAGER, command).string("bookingId")
                val row =
                    ok(d.path, THIRD_MANAGER)
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject
                val old = JsonObject(seat(d, d.table, "250000", "CASH") + obj("bookingId" to booking))
                assertEquals(HttpStatusCode.Conflict, requestAs(d.path, THIRD_MANAGER, old.origin("AUTO")).status)
                val current = JsonObject(old + obj("expectedBookingUpdatedAt" to row.string("updatedAt")))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(d.path, THIRD_MANAGER, current.origin("AUTO", id)).status,
                )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(d.path, THIRD_MANAGER, current.origin("PROMOTER", "999999")).status,
                )
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM table_sessions"))
                val receipt = ok(d.path, THIRD_MANAGER, current.origin("AUTO"))
                assertEquals(id, receipt.getValue("initialSource").jsonObject.string("promoterId"))
                assertEquals("AUTO", db.scalar("SELECT initial_source_kind FROM table_sessions"))
            }
        }

    private suspend fun ApplicationTestBuilder.destination(
        d: DeskFixture,
        db: DataSource,
        number: Int,
        capacity: Int,
        minimum: Int,
    ): String {
        val root = "$C/clubs/${d.club}"
        val hall =
            ok("$root/layout", SECOND_MANAGER)
                .getValue("halls")
                .jsonArray
                .single()
                .jsonObject
        val layout =
            ok(
                "$root/halls/${hall.string("id")}/tables",
                SECOND_MANAGER,
                JsonObject(
                    obj(
                        "label" to "Стол $number",
                        "expectedVersion" to hall.string("layoutRevision"),
                        "minDeposit" to "$minimum",
                    ) +
                        ("tableNumber" to JsonPrimitive(number)) + ("capacity" to JsonPrimitive(capacity)),
                ),
            )
        val tables =
            layout
                .getValue("halls")
                .jsonArray
                .single()
                .jsonObject
                .getValue("tables")
                .jsonArray
        val id = tables.single { it.jsonObject.string("label") == "Стол $number" }.jsonObject.string("id")
        val slot = db.scalar("SELECT booking_table_id FROM hall_tables WHERE id=$id")
        db.execute(
            "UPDATE tables SET active=TRUE,staff_capacity=${maxOf(6,capacity)} WHERE id=$slot",
            "INSERT INTO booking_cutover_fences(club_id,canonical_night_id,booking_table_id) " +
                "VALUES (${d.club},${d.night},$slot)",
        )
        return id
    }

    @Test
    fun `one agreement crosses midnight with extended wait and different destination minima`() =
        database { db ->
            val clock = DeskClock()
            // Start a real local 22–06 night within the fixture's current authorization window.
            val zone =
                ZoneId
                    .getAvailableZoneIds()
                    .asSequence()
                    .filter { it.startsWith("Etc/") }
                    .map(ZoneId::of)
                    .first { clock.time.atZone(it).hour == 22 }
            val day = clock.time.atZone(zone).toLocalDate()
            val start = day.atTime(22, 0).atZone(zone).toInstant()
            val close = start.plusSeconds(8 * 3600)
            withApp(db, clock) {
                val d = setup(db, opensAt = start, durationSeconds = 8 * 3600, number = 5, zone = zone)
                val wide = destination(d, db, 16, 6, 10000)
                val narrow = destination(d, db, 12, 4, 15000)
                val premium = destination(d, db, 18, 8, 15000)
                val path = d.path
                val create =
                    obj(
                        "action" to "create_booking",
                        "nightId" to d.night,
                        "tableId" to d.table,
                        "guestName" to "Ева Лесная",
                        "bookingDepositMinor" to "1200000",
                        "arrivalBy" to start.plusSeconds(6900).toString(),
                    )
                val id =
                    ok(
                        path,
                        THIRD_MANAGER,
                        JsonObject(create + ("guests" to JsonPrimitive(5))),
                    ).string("bookingId")

                suspend fun read() =
                    ok(path, THIRD_MANAGER)
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject

                suspend fun command(action: String): JsonObject {
                    val row = read()
                    clock.time = clock.time.plusSeconds(1)
                    return obj(
                        "action" to action,
                        "nightId" to d.night,
                        "bookingId" to id,
                        "tableId" to row.string("tableId"),
                        "expectedUpdatedAt" to row.string("updatedAt"),
                    )
                }
                val extend = JsonObject(command("extend_wait") + obj("waitUntil" to close.toString()))
                ok(path, THIRD_MANAGER, extend)
                val move = command("move_booking")
                val blocked =
                    JsonObject(
                        move + obj("destinationTableId" to narrow) +
                            ("capacityExceptionConfirmed" to JsonPrimitive(true)),
                    )
                assertEquals(HttpStatusCode.BadRequest, requestAs(path, THIRD_MANAGER, blocked).status)
                val next = start.plusSeconds(8400).toString()
                ok(path, THIRD_MANAGER, JsonObject(move + obj("destinationTableId" to wide, "arrivalBy" to next)))
                assertEquals(next, read().string("arrivalBy"))
                assertEquals(wide, read().string("tableId"))
                assertEquals(close.toString(), read().string("waitUntil"))
                ok(path, THIRD_MANAGER, JsonObject(command("move_booking") + obj("destinationTableId" to premium)))
                assertEquals(premium, read().string("tableId"))
                val timeOnly = start.plusSeconds(9000).toString()
                ok(path, THIRD_MANAGER, JsonObject(command("move_booking") + obj("arrivalBy" to timeOnly)))
                val saved = read()
                assertEquals(id, saved.string("id"))
                assertEquals(premium, saved.string("tableId"))
                assertEquals(timeOnly, saved.string("arrivalBy"))
                assertEquals("1200000", saved.string("bookingDepositMinor"))
                assertEquals(close.toString(), saved.string("waitUntil"))
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM table_deposit_operations"))
            }
        }

    @Test
    fun `V124 unknown and legacy snapshots survive upgrading with data`() =
        databaseAt("124") { db ->
            withApp(db) {
                val d = setup(db)
                val anna = promoter(d, db, 998107L)
                val old = seat(d, d.table, "250000", "CARD")
                val sid = ok(d.path, THIRD_MANAGER, old).string("sessionId")
                val first = edit(d, sid, "0", null, "Before", explicit = false)
                val version = ok(d.path, THIRD_MANAGER, first).string("correctionId")
                val dialect = db.connection.use { if (it.metaData.databaseProductName == "H2") "h2" else "postgresql" }
                Flyway
                    .configure()
                    .dataSource(
                        db,
                    ).locations("classpath:db/migration/common", "classpath:db/migration/$dialect")
                    .load()
                    .migrate()
                assertEquals("UNKNOWN", ok(d.path, THIRD_MANAGER).details(sid).string("sourceKind"))
                val comment = edit(d, sid, version, null, "After", explicit = false)
                val v = ok(d.path, THIRD_MANAGER, comment).string("correctionId")
                assertEquals("UNKNOWN", ok(d.path, THIRD_MANAGER).details(sid).string("sourceKind"))
                val club = ok(d.path, THIRD_MANAGER, edit(d, sid, v, null, "After"))
                assertEquals("CLUB", ok(d.path, THIRD_MANAGER).details(sid).string("sourceKind"))
                val assign = edit(d, sid, club.string("correctionId"), anna, "After")
                val rev = ok(d.path, THIRD_MANAGER, assign).string("correctionId")
                val clear = ok(d.path, THIRD_MANAGER, edit(d, sid, rev, null, "After", explicit = false))
                ok(d.path, THIRD_MANAGER, edit(d, sid, clear.string("correctionId"), null, "Final", explicit = false))
                assertEquals("CLUB", ok(d.path, THIRD_MANAGER).details(sid).string("sourceKind"))
                assertTrue(db.scalar("SELECT COUNT(*) FROM table_sessions WHERE initial_source_kind IS NULL") == "1")
            }
        }
}

@Tag("it")
class SeatingSourcePostgresIT : SeatingSourceRoutesDataTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
