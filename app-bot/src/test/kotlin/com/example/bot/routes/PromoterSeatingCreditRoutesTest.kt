package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

open class PromoterSeatingCreditRoutesTest : ClubNightDeskFixture() {
    private val current = obj("period" to "current")
    private val DeskFixture.stats get() = "$C/clubs/$club/promoter/analytics"
    private val DeskFixture.reports get() = "$path/reports"
    private val DeskFixture.roster get() = "$C/clubs/$club/managers"

    private suspend fun ApplicationTestBuilder.promoter(
        d: DeskFixture,
        db: DataSource,
        telegram: Long,
        booking: Boolean = false,
    ): String {
        claim(invite(d.roster, SECOND_MANAGER, "PROMOTER"), telegram)
        if (booking) {
            val roster = ok(d.roster, SECOND_MANAGER)
            val grant =
                obj(
                    "action" to "delegate",
                    "permission" to "client.club.promoter.booking",
                    "expectedVersion" to roster.string("version"),
                    "assignmentId" to roster.person(telegram).string("id"),
                    "expectedAssignmentVersion" to roster.person(telegram).string("version"),
                )
            ok(d.roster, SECOND_MANAGER, JsonObject(grant + ("confirmed" to JsonPrimitive(true))))
        }
        return db.scalar("SELECT id FROM users WHERE telegram_user_id=$telegram")
    }

    private fun JsonObject.person(telegram: Long) =
        getValue("assignments").jsonArray.map { it.jsonObject }.single { it.string("telegramUserId") == "$telegram" }

    private fun DeskFixture.walkIn(
        promoter: String,
        previous: String? = null,
    ) = JsonObject(
        seat(this, table, "250000", "CASH") +
            ("seatingSource" to obj("kind" to "PROMOTER", "promoterId" to promoter)) +
            ("expectedLastSessionId" to JsonPrimitive(previous)),
    )

    private fun DeskFixture.edit(
        id: String,
        promoter: String?,
        version: String = "0",
        choose: Boolean = true,
    ) = JsonObject(
        obj(
            "action" to "correct_seating",
            "sessionId" to id,
            "nightId" to night,
            "tableId" to table,
            "expectedVersion" to version,
            "reason" to "Verified at table",
            "note" to "Test $version",
        ) + ("guests" to JsonPrimitive(3)) + ("promoterId" to JsonPrimitive(promoter)) +
            (if (choose) obj("sourceAction" to "CHOOSE") else emptyMap()),
    )

    private fun JsonObject.totals() = getValue("totals").jsonObject

    private fun JsonObject.checkCredit(
        count: Int,
        partial: Boolean = false,
    ) {
        val expected = JsonObject(mapOf("count" to JsonPrimitive(count), "partial" to JsonPrimitive(partial)))
        assertEquals(expected, totals()["creditedSeatings"])
        val night = getValue("nights").jsonArray.single().jsonObject
        assertEquals(expected, night.getValue("metrics").jsonObject["creditedSeatings"])
    }

    @Test
    fun `after release and reuse the first session alone moves and the earlier export expires`() =
        database { db ->
            val clock = DeskClock()
            withApp(db, clock) {
                val d = setup(db, durationSeconds = 120, number = 5)
                val anna = promoter(d, db, ANNA)
                val boris = promoter(d, db, BORIS)
                val lev = promoter(d, db, LEV)
                db.execute("UPDATE users SET display_name='Same name' WHERE id IN ($anna,$lev)")
                val key = UUID.randomUUID().toString()
                val first = ok(d.path, THIRD_MANAGER, d.walkIn(anna), key = key)
                val id = first.string("sessionId")
                val release =
                    obj(
                        "action" to "release",
                        "nightId" to d.night,
                        "tableId" to d.table,
                        "sessionId" to id,
                        "expectedLastSessionId" to id,
                    )
                ok(d.path, THIRD_MANAGER, release)
                val second = ok(d.path, THIRD_MANAGER, d.walkIn(boris, id)).string("sessionId")
                val query = JsonObject(current + obj("promoterId" to anna))
                val initial = ok(d.reports, SECOND_MANAGER, query)
                val mine = ok(d.stats, ANNA, current)
                mine.checkCredit(1)
                assertEquals(setOf("personal", "arrivals", "creditedSeatings"), mine.totals().keys)
                assertEquals(mine, initial.getValue("promoter").jsonObject["outcomes"])
                val editKey = UUID.randomUUID().toString()
                val change = d.edit(id, lev)
                val edit = ok(d.path, THIRD_MANAGER, change, key = editKey)
                assertEquals(edit, ok(d.path, THIRD_MANAGER, change, key = editKey))
                assertEquals(first, ok(d.path, THIRD_MANAGER, d.walkIn(anna), key = key))
                assertEquals(HttpStatusCode.Conflict, requestAs(d.path, THIRD_MANAGER, d.edit(id, null)).status)
                ok(d.stats, ANNA, current).checkCredit(0)
                ok(d.stats, LEV, current).checkCredit(1)
                ok(d.stats, BORIS, current).checkCredit(1)
                val stale = requestAs("${d.reports}/export", SECOND_MANAGER, query.withExportVersion(initial))
                assertEquals(HttpStatusCode.Conflict, stale.status)
                val latest = ok(d.reports, SECOND_MANAGER, query)
                assertNotEquals(initial.string("exportVersion"), latest.string("exportVersion"))
                val summary =
                    latest
                        .getValue("summary")
                        .jsonObject
                        .getValue("metrics")
                        .jsonObject
                assertEquals("2", summary.string("sessions"))
                assertEquals("1", summary.string("usedTables"))
                assertEquals(second, db.scalar("SELECT id FROM table_sessions WHERE status='OPEN'"))
                assertEquals(boris, db.scalar("SELECT initial_promoter_user_id FROM table_sessions WHERE id=$second"))
                assertEquals(anna, db.scalar("SELECT initial_promoter_user_id FROM table_sessions WHERE id=$id"))
                assertEquals("500000", db.scalar("SELECT SUM(amount_minor) FROM table_deposit_operations"))
                assertEquals("2", db.scalar("SELECT COUNT(*) FROM table_deposit_operations"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM client_seating_corrections"))
                assertEquals(HttpStatusCode.NotFound, requestAs(d.reports, ANNA, query).status)
                assertEquals(HttpStatusCode.BadRequest, requestAs(d.stats, LEV, query).status)
                val foreign = "$C/clubs/${d.other}/promoter/analytics"
                assertEquals(HttpStatusCode.NotFound, requestAs(foreign, ANNA, current).status)
                clock.time = clock.time.plusSeconds(130)
                val old = obj("period" to "previous")
                val changed = ok(d.path, THIRD_MANAGER, d.edit(id, null, edit.string("correctionId")))
                ok(d.stats, LEV, old).checkCredit(0)
                ok(d.path, THIRD_MANAGER, d.edit(id, anna, changed.string("correctionId")))
                ok(d.stats, ANNA, old).checkCredit(1)
                ok(d.stats, BORIS, old).checkCredit(1)
            }
        }

    @Test
    fun `personal booking and actual credit are independent across manager view and export`() =
        database { db ->
            withApp(db) {
                val d = setup(db, number = 5)
                val anna = promoter(d, db, ANNA, booking = true)
                val lev = promoter(d, db, LEV, booking = true)
                val booking =
                    obj(
                        "action" to "promoter_create_booking",
                        "nightId" to d.night,
                        "tableId" to d.table,
                        "guestName" to "Private guest",
                    )
                val command =
                    JsonObject(
                        booking + mapOf("guests" to JsonPrimitive(2), "confirmed" to JsonPrimitive(true)),
                    )
                val id = ok("$C/clubs/${d.club}/promoter/bookings", LEV, command).string("bookingId")
                val row =
                    ok(d.path, THIRD_MANAGER)
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject
                val version = obj("bookingId" to id, "expectedBookingUpdatedAt" to row.string("updatedAt"))
                ok(d.path, THIRD_MANAGER, JsonObject(d.walkIn(anna) + version))
                for ((telegram, person, seated) in listOf(Triple(LEV, lev, 1), Triple(ANNA, anna, 0))) {
                    val mine = ok(d.stats, telegram, current)
                    mine.checkCredit(1 - seated)
                    val statuses = mine.totals().getValue("bookings").jsonObject
                    assertEquals(setOf("BOOKED", "CONFIRMED", "SEATED", "CANCELLED", "NO_SHOW"), statuses.keys)
                    assertEquals(seated, statuses.string("SEATED").toInt())
                    assertEquals(seated, statuses.values.sumOf { it.toString().toInt() })
                    val query = JsonObject(current + obj("promoterId" to person))
                    val report = ok(d.reports, SECOND_MANAGER, query)
                    assertEquals(mine, report.getValue("promoter").jsonObject["outcomes"])
                    val csv =
                        requestAs("${d.reports}/export", SECOND_MANAGER, query.withExportVersion(report))
                            .csv("operations-${d.club}.csv")
                    assertEquals(2, csv.lines().count { it.endsWith("\"Брони с посадкой\";$seated") })
                    assertEquals(2, csv.lines().count { it.endsWith("\"Зачтённые посадки\";${1 - seated}") })
                    assertContains(csv, "Предварительно")
                    assertFalse("Private guest" in csv || "Private guest" in mine.toString() || id in csv)
                }
                assertEquals(lev, db.scalar("SELECT promoter_user_id FROM bookings WHERE id='$id'"))
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM checkins"))
                val query = JsonObject(current + obj("promoterId" to anna))
                val report = ok(d.reports, SECOND_MANAGER, query)
                val roster = ok(d.roster, SECOND_MANAGER)
                ok(d.roster, SECOND_MANAGER, revokeSource(roster, roster.person(ANNA), "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs(d.stats, ANNA, current).status)
                val blocked = ok(d.reports, SECOND_MANAGER, query)
                assertEquals("true", blocked.string("promoterUnavailable"))
                assertFalse("promoter" in blocked)
                val file = requestAs("${d.reports}/export", SECOND_MANAGER, query.withExportVersion(report))
                assertEquals(HttpStatusCode.NotFound, file.status)
                assertEquals(anna, db.scalar("SELECT initial_promoter_user_id FROM table_sessions"))
                ok(d.stats, LEV, current).checkCredit(0)
            }
        }

    @Test
    fun `unknown stays partial through migration and comment edits until a deliberate choice`() =
        databaseAt("124") { db ->
            withApp(db) {
                val d = setup(db)
                val anna = promoter(d, db, ANNA)
                val old = seat(d, d.table, "250000", "CASH")
                val id = ok(d.path, THIRD_MANAGER, old).string("sessionId")
                val pre = ok(d.path, THIRD_MANAGER, d.edit(id, null, choose = false)).string("correctionId")
                assertEquals(JsonNull, ok(d.stats, ANNA, current).totals()["creditedSeatings"])
                upgradeClubFixture(db)
                ok(d.stats, ANNA, current).checkCredit(0, partial = true)
                val query = JsonObject(current + obj("promoterId" to anna))
                val report = ok(d.reports, SECOND_MANAGER, query)
                val csv =
                    requestAs("${d.reports}/export", SECOND_MANAGER, query.withExportVersion(report))
                        .csv("operations-${d.club}.csv")
                assertEquals(2, csv.lines().count { it.endsWith("неполные данные\";\"Зачтённые посадки\";0") })
                val note = ok(d.path, THIRD_MANAGER, d.edit(id, null, pre, false)).string("correctionId")
                ok(d.stats, ANNA, current).checkCredit(0, partial = true)
                val club = ok(d.path, THIRD_MANAGER, d.edit(id, null, note)).string("correctionId")
                ok(d.stats, ANNA, current).checkCredit(0)
                val given = ok(d.path, THIRD_MANAGER, d.edit(id, anna, club)).string("correctionId")
                ok(d.path, THIRD_MANAGER, d.edit(id, anna, given, false))
                ok(d.stats, ANNA, current).checkCredit(1)
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM table_sessions WHERE initial_source_kind IS NULL"))
            }
        }

    @Test
    fun `after midnight the 93 date range includes all session ids without a history page limit`() =
        database { db ->
            val clock = DeskClock()
            val zone =
                ZoneId
                    .getAvailableZoneIds()
                    .asSequence()
                    .filter { it.startsWith("Etc/") }
                    .map(ZoneId::of)
                    .first { clock.time.atZone(it).hour == 0 }
            val date =
                clock.time
                    .atZone(zone)
                    .toLocalDate()
                    .minusDays(1)
            val start = date.atTime(23, 0).atZone(zone).toInstant()
            withApp(db, clock) {
                val d = setup(db, zone = zone, opensAt = start, durationSeconds = 7 * 3600)
                val anna = promoter(d, db, ANNA)
                val lev = promoter(d, db, LEV)
                val slot = db.scalar("SELECT booking_table_id FROM hall_tables WHERE id=${d.table}")
                val rows =
                    List(512) { index ->
                        val person = if (index % 2 == 0) anna else lev
                        "(${d.club},'$start',$slot,'CLOSED','${clock.time}',$anna,'${clock.time}',$anna,'AUTO',$person)"
                    }
                db.execute(
                    "INSERT INTO table_sessions(club_id,night_start_utc,table_id,status,opened_at,opened_by," +
                        "closed_at,closed_by,initial_source_kind,initial_promoter_user_id) VALUES " +
                        rows.joinToString(","),
                )

                fun range(from: LocalDate) =
                    obj("period" to "range", "from" to from.toString(), "to" to date.toString())
                ok(d.stats, ANNA, current).checkCredit(256)
                val report = ok(d.stats, ANNA, range(date.minusDays(92)))
                report.checkCredit(256)
                assertEquals(date.toString(), report.string("to"))
                assertEquals(
                    date.toString(),
                    report
                        .getValue("nights")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("date"),
                )
                assertEquals(HttpStatusCode.BadRequest, requestAs(d.stats, ANNA, range(date.minusDays(93))).status)
                ok(d.stats, LEV, obj("period" to "month")).checkCredit(256)
                assertTrue(ok(d.stats, ANNA, obj("period" to "previous")).getValue("nights").jsonArray.isEmpty())
            }
        }

    private companion object {
        const val ANNA = 998107L
        const val BORIS = 998108L
        const val LEV = 998109L
    }
}

@Tag("it")
class PromoterSeatingCreditPostgresIT : PromoterSeatingCreditRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
