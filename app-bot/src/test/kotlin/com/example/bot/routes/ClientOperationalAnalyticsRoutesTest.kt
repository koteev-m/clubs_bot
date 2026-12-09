package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import javax.sql.DataSource
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse

open class ClientOperationalAnalyticsRoutesTest : ClubNightDeskFixture() {
    @Test
    fun `reports independent operational counts and keeps unknown nights out of totals`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val path = desk.path + "/reports"
                val recordedDate = source.scalar("SELECT business_date FROM club_operational_nights WHERE id=8802")
                val date = LocalDate.parse(recordedDate)
                val prior = date.minusDays(1).toString()
                source.seedFacts(desk)
                source.execute(
                    """
                    INSERT INTO club_operational_nights(client_id,club_id,business_date,timezone,start_at,end_at,
                        source,status,created_at,updated_at)
                    SELECT client_id,club_id,'$prior',timezone,'${date.minusDays(1)}T06:00:00Z',
                        '${date.minusDays(1)}T08:00:00Z','EXCEPTION','SCHEDULED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
                    FROM club_operational_nights WHERE id=8802
                    """.trimIndent(),
                )
                val range = obj("period" to "range", "from" to prior, "to" to date.toString())
                val report = ok(path, SECOND_MANAGER, range)
                val summary = report.getValue("summary").jsonObject
                assertEquals("2", summary.string("nights"))
                assertEquals("1", summary.string("verifiedNights"))
                assertEquals("true", summary.string("preliminary"))
                val nights = report.getValue("nights").jsonArray
                assertEquals(JsonNull, nights.last().jsonObject["metrics"])
                val counters = summary.getValue("metrics").jsonObject
                val expected =
                    mapOf(
                        "bookings" to "3",
                        "selfBookings" to "1",
                        "promoterBookings" to "1",
                        "unknownBookings" to "1",
                        "cancelledBookings" to "1",
                        "noShowBookings" to "1",
                        "entrants" to "4",
                        "usedTables" to "1",
                        "sessions" to "1",
                        "sessionsWithKnownCount" to "0",
                    )
                expected.forEach { (field, value) -> assertEquals(value, counters.string(field), field) }
                assertEquals(JsonNull, counters["knownSeatedGuests"])
                assertEquals("0", counters.string("phoneBookings"))
                assertEquals(JsonNull, report.getValue("previousPeriod").jsonObject["metrics"])
                assertEquals("BOOKED", source.scalar("SELECT status FROM bookings WHERE id='$SELF'"))
                assertFalse(counters.containsKey("revenueMinor"))
                val csv =
                    requestAs("$path/export", SECOND_MANAGER, range.withExportVersion(report))
                        .csv("operations-${desk.club}.csv")
                assertContains(csv, "Предварительно, неполные данные")
                assertContains(csv, "\"Ночи с полученными данными\";1")
                assertContains(csv, "\"Зарегистрированные приходы\";4")
                assertContains(csv, "\"Учтённые гости за столами\";\"Недоступно\"")
                assertContains(csv, "\"Брони по телефону\";0")
                assertFalse(SELF in csv || PROMOTER in csv || UNKNOWN in csv)
                val finance = desk.path + "/financial-reports"
                assertEquals(HttpStatusCode.NotFound, requestAs(finance, SECOND_MANAGER, range).status)
            }
        }

    @Test
    fun `comparison is restricted to the same business and each exact management assignment`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val path = desk.path + "/reports"
                val roster = "$C/clubs/${desk.club}/managers"
                val current = obj("period" to "current")
                val compare = JsonObject(current + obj("comparisonClubId" to desk.other))
                val ownerReport = ok(path, RECIPIENT, compare)
                val ownerComparison = ownerReport.getValue("comparison").jsonObject
                assertEquals(desk.other, ownerComparison.string("clubId"))
                assertEquals(JsonArray(emptyList()), ok(path, SECOND_MANAGER, current)["comparisonClubs"])
                assertComparisonUnavailable(ok(path, SECOND_MANAGER, compare))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, current).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, OWNER, current).status)
                val invitation = invite(roster, RECIPIENT, "NETWORK_MANAGER")
                claim(invitation, FOREIGN)
                assertEquals(JsonArray(emptyList()), ok(path, FOREIGN, current)["comparisonClubs"])
                assertComparisonUnavailable(ok(path, FOREIGN, compare))
                val second = "$C/clubs/${desk.other}/managers"
                val foreignAssignment = invite(second, RECIPIENT, "NETWORK_MANAGER")
                claim(foreignAssignment, FOREIGN)
                val networkReport = ok(path, FOREIGN, compare)
                val networkComparison = networkReport.getValue("comparison").jsonObject
                assertEquals(desk.other, networkComparison.string("clubId"))
                val export = compare.withExportVersion(networkReport)
                val csv = requestAs("$path/export", FOREIGN, export).csv("operations-${desk.club}.csv")
                assertContains(csv, "Клуб для сравнения")
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/export", SECOND_MANAGER, export).status)
                val secondRoster = ok(second, RECIPIENT)
                val assignments = secondRoster.getValue("assignments").jsonArray
                val networkAssignment = assignments.single().jsonObject
                ok(second, RECIPIENT, revokeSource(secondRoster, networkAssignment, "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/export", FOREIGN, export).status)
                assertComparisonUnavailable(ok(path, FOREIGN, compare))
                val secondReport = "$C/clubs/${desk.other}/operations/reports"
                assertEquals(HttpStatusCode.NotFound, requestAs(secondReport, FOREIGN, current).status)
                val invalid = JsonObject(current + obj("comparisonClubId" to "88002"))
                assertComparisonUnavailable(ok(path, RECIPIENT, invalid))
            }
        }

    @Test
    fun `week remains anchored to the operating date after local midnight`() =
        database { source ->
            withApp(source) {
                val desk = setup(source, openShift = false)
                val now = Instant.now()
                val offset = ZoneOffset.ofHours(Math.floorMod(13 - now.atOffset(ZoneOffset.UTC).hour, 24) - 12)
                val businessDate = now.atOffset(offset).toLocalDate().minusDays(1)
                val start = businessDate.atTime(23, 0).toInstant(offset)
                val end = now.plusSeconds(3600)
                source.execute(
                    "UPDATE clubs SET timezone='$offset' WHERE id=${desk.club}",
                    "UPDATE events SET start_at='$start',end_at='$end' WHERE id=8801",
                    "UPDATE club_operational_nights SET timezone='$offset',business_date='$businessDate'," +
                        "start_at='$start',end_at='$end' WHERE id=8802",
                    "UPDATE canonical_night_event_links SET legacy_start_at='$start',legacy_end_at='$end' " +
                        "WHERE event_id=8801",
                )
                val path = desk.path + "/reports"
                val week = obj("period" to "week")
                val report = ok(path, RECIPIENT, week)
                val summary = report.getValue("summary").jsonObject
                assertEquals(businessDate.toString(), summary.string("to"))
                assertEquals(businessDate.minusDays(6).toString(), summary.string("from"))
                assertEquals("1", summary.string("verifiedNights"))
                val csv =
                    requestAs(
                        "$path/export",
                        RECIPIENT,
                        week.withExportVersion(report),
                    ).csv("operations-${desk.club}.csv")
                assertContains(csv, "\"Конец периода\";\"$businessDate\"")
                assertContains(csv, "Предварительно")
            }
        }

    private fun assertComparisonUnavailable(report: JsonObject) {
        assertEquals("true", report.string("comparisonUnavailable"))
        assertFalse(report.containsKey("comparison"))
    }

    private fun DataSource.seedFacts(desk: DeskFixture) {
        val slot = scalar("SELECT booking_table_id FROM hall_tables WHERE id=${desk.table}")
        val owner = scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT")
        val manager = scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        val floor = scalar("SELECT id FROM users WHERE telegram_user_id=$THIRD_MANAGER")
        val bookings =
            listOf(
                "('$SELF',$owner,NULL,'BOOKED','MINI_APP','self')",
                "('$PROMOTER',NULL,$manager,'CANCELLED','PROMOTER','promoter')",
                "('$UNKNOWN',NULL,NULL,'NO_SHOW',NULL,'old')",
            ).joinToString(",")
        execute(
            """
            INSERT INTO bookings (id,club_id,event_id,table_id,table_number,guest_user_id,promoter_user_id,guests_count,
                min_deposit,total_deposit,status,booking_channel,qr_secret,idempotency_key,slot_start,slot_end)
            SELECT CAST(b.id AS UUID),${desk.club},e.id,$slot,1,b.guest_id,b.promoter_id,2,
                0,0,b.status,b.channel,b.synthetic,b.synthetic,e.start_at,e.end_at
            FROM events e CROSS JOIN (VALUES $bookings) AS b(id,guest_id,promoter_id,status,channel,synthetic)
            WHERE e.id=8801
            """.trimIndent(),
            """
            INSERT INTO club_visits (club_id,event_id,night_start_utc,user_id,first_checkin_at,
                actor_user_id,entry_type,is_early)
            SELECT ${desk.club},id,start_at,$owner,start_at,$manager,'BOOKING',FALSE FROM events WHERE id=8801
            UNION ALL
            SELECT ${desk.club},id,start_at,$floor,start_at,$manager,'TABLE_DEPOSIT',FALSE FROM events WHERE id=8801
            """.trimIndent(),
            """
            INSERT INTO checkins (club_id,event_id,subject_type,subject_id,checked_by,method,result_status)
            VALUES (${desk.club},8801,'BOOKING','$SELF',$manager,'NAME','ARRIVED'),
                   (${desk.club},8801,'BOOKING','$UNKNOWN',$manager,'NAME','LATE')
            """.trimIndent(),
            """
            INSERT INTO guest_lists (id,club_id,event_id,owner_type,owner_user_id,title,capacity,status)
            VALUES (8860,${desk.club},8801,'MANAGER',$manager,'Исторический список',20,'ACTIVE')
            """.trimIndent(),
            """
            INSERT INTO guest_list_entries (id,guest_list_id,full_name,display_name,status,
                telegram_user_id,anonymized_at)
            VALUES (8861,8860,'Known','Known','ARRIVED',$RECIPIENT,NULL),
                   (8862,8860,'Legacy','Legacy','ARRIVED',NULL,CURRENT_TIMESTAMP),
                   (8863,8860,'Deposit','Deposit','ARRIVED',$THIRD_MANAGER,NULL)
            """.trimIndent(),
            """
            INSERT INTO checkins (club_id,event_id,subject_type,subject_id,checked_by,method,result_status)
            VALUES (${desk.club},8801,'GUEST_LIST_ENTRY','8861',$manager,'NAME','ARRIVED'),
                   (${desk.club},8801,'GUEST_LIST_ENTRY','8862',$manager,'NAME','ARRIVED'),
                   (${desk.club},8801,'GUEST_LIST_ENTRY','8863',$manager,'NAME','ARRIVED')
            """.trimIndent(),
            """
            INSERT INTO table_sessions (club_id,night_start_utc,table_id,status,open_marker,opened_at,opened_by)
            SELECT ${desk.club},start_at,$slot,'OPEN',1,start_at,$floor FROM events WHERE id=8801
            """.trimIndent(),
        )
    }

    private companion object {
        const val SELF = "e2000000-0000-4000-8000-000000000001"
        const val PROMOTER = "e2000000-0000-4000-8000-000000000002"
        const val UNKNOWN = "e2000000-0000-4000-8000-000000000003"
    }
}

@Tag("it")
class ClientOperationalAnalyticsPostgresIT : ClientOperationalAnalyticsRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
