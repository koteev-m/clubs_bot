package com.example.bot.routes

import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class GuestVisitProgramRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `verified visits drive scoped loyalty and audited corrections`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(10)) {
                val guest = "/api/guest-cabinet/clubs/${fixture.club}"
                val staff = "/api/guest-program/staff/clubs/${fixture.club}"
                val roster = "$C/clubs/${fixture.club}/managers"
                val date =
                    checkNotNull(source.scalar("SELECT business_date FROM club_operational_nights WHERE id=8802"))
                assertEquals(HttpStatusCode.NotFound, requestAs("$guest/loyalty", CABINET_GUEST).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$staff/loyalty", THIRD_MANAGER, obj("startsOn" to date)).status,
                )
                ok("$staff/loyalty", SECOND_MANAGER, obj("startsOn" to date))
                assertEquals("true", ok("/api/guest-cabinet", CABINET_GUEST).string("loyaltyAvailable"))
                seedNonAdmission(source, fixture)
                assertTrue(ok("$guest/visits", CABINET_GUEST)["visits"]!!.jsonArray.isEmpty())
                assertEquals("0", ok("$guest/loyalty", CABINET_GUEST).string("stamps"))
                val id = admitGuestBooking(fixture, guest)
                seedAcceptedInvitationVisit(source, fixture)
                val visit = ok("$guest/visits", CABINET_GUEST)["visits"]!!.jsonArray.single().jsonObject
                assertEquals(date, visit.string("businessDate"))
                assertEquals(source.scalar("SELECT name FROM clubs WHERE id=${fixture.club}"), visit.string("club"))
                assertTrue(ok("$guest/visits", FOREIGN)["visits"]!!.jsonArray.isEmpty())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$guest/visits?before=${visit.string("id")}", FOREIGN).status,
                )
                assertEquals("1", ok("$guest/loyalty", CABINET_GUEST).string("stamps"))
                assertEquals(date, ok("$guest/loyalty", CABINET_GUEST).string("firstVisitOn"))

                val rosterView = ok(roster, SECOND_MANAGER)
                val assignment =
                    rosterView["assignments"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id")

                fun grant(
                    view: JsonObject,
                    enabled: Boolean,
                ) = JsonObject(
                    obj(
                        "action" to "guest_program_access",
                        "expectedVersion" to view.string("version"),
                        "assignmentId" to assignment,
                        "permission" to "visits.correct",
                    ) + ("enabled" to JsonPrimitive(enabled)),
                )

                assertEquals(HttpStatusCode.NotFound, requestAs("$staff/visits", THIRD_MANAGER).status)
                ok(roster, SECOND_MANAGER, grant(rosterView, true))
                val record = ok("$staff/visits", THIRD_MANAGER)["visits"]!!.jsonArray.single().jsonObject
                assertEquals(visit.string("id"), record.string("id"))
                val correction = "$staff/visits/${record.string("id")}/correction"
                val adjust =
                    obj(
                        "action" to "adjust",
                        "reason" to "Уточнили фактическое время",
                        "version" to record.string("version"),
                        "arrivedAt" to fixture.start.plusSeconds(30).toString(),
                    )
                val stale =
                    client.get("$staff/visits") {
                        header("X-Telegram-Init-Data", signed(THIRD_MANAGER, Instant.now().minusSeconds(420)))
                    }
                assertEquals(HttpStatusCode.Unauthorized, stale.status)
                val adjusted = ok(correction, THIRD_MANAGER, adjust)
                assertEquals(date, ok("$guest/loyalty", CABINET_GUEST).string("firstEarlyOn"))
                ok(roster, SECOND_MANAGER, grant(ok(roster, SECOND_MANAGER), false))
                val void =
                    obj(
                        "action" to "void",
                        "reason" to "Отметили другого гостя",
                        "version" to adjusted.string("version"),
                    )
                assertEquals(HttpStatusCode.NotFound, requestAs(correction, THIRD_MANAGER, void).status)
                val invalidated = ok(correction, SECOND_MANAGER, void)
                assertEquals(HttpStatusCode.Conflict, requestAs(correction, SECOND_MANAGER, void).status)
                assertTrue(ok("$guest/visits", CABINET_GUEST)["visits"]!!.jsonArray.isEmpty())
                assertEquals("0", ok("$guest/loyalty", CABINET_GUEST).string("stamps"))
                assertTrue(
                    ok("/api/guest-cabinet", CABINET_GUEST)["bookings"]!!
                        .jsonArray
                        .single { it.jsonObject.string("id") == id }
                        .jsonObject["entryStatus"] == JsonNull,
                )
                val restore =
                    obj(
                        "action" to "restore",
                        "reason" to "Сверили факт входа",
                        "version" to invalidated.string("version"),
                    )
                ok(correction, SECOND_MANAGER, restore)
                assertEquals("2", source.scalar("SELECT admitted_visit_generation FROM guest_personal_invitations"))
                assertEquals("1", ok("$guest/loyalty", CABINET_GUEST).string("stamps"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits"))
                assertEquals(
                    "3",
                    source.scalar("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'client.club.visits.%'"),
                )
                seedStaffVisitPage(source, fixture)
                val page = ok("$staff/visits?date=$date", SECOND_MANAGER)
                assertEquals(60, page["visits"]!!.jsonArray.size)
                val earlier = ok("$staff/visits?date=$date&before=${page.string("next")}", SECOND_MANAGER)
                assertEquals(
                    visit.string("id"),
                    earlier["visits"]!!
                        .jsonArray
                        .last()
                        .jsonObject
                        .string("id"),
                )
            }
        }

    private suspend fun ApplicationTestBuilder.admitGuestBooking(
        fixture: Fixture,
        guest: String,
    ): String {
        val hold =
            ok(
                "$guest/holds",
                CABINET_GUEST,
                obj("nightId" to "8802", "tableId" to fixture.table),
                key = UUID.randomUUID().toString(),
            )
        val booked =
            ok(
                "$guest/bookings",
                CABINET_GUEST,
                confirmation(fixture, hold, 3),
                key = UUID.randomUUID().toString(),
            )
        val desk = "$C/clubs/${fixture.club}/operations"
        val record = ok(desk, THIRD_MANAGER)["bookings"]!!.jsonArray.single().jsonObject
        val mark =
            obj(
                "action" to "mark_arrived",
                "nightId" to "8802",
                "tableId" to fixture.table,
                "bookingId" to booked.string("id"),
                "expectedUpdatedAt" to record.string("updatedAt"),
            )
        ok(desk, THIRD_MANAGER, mark)
        ok(desk, THIRD_MANAGER, mark)
        return booked.string("id")
    }

    private fun seedNonAdmission(
        source: DataSource,
        fixture: Fixture,
    ) {
        val guest = source.scalar("SELECT id FROM users WHERE telegram_user_id=$CABINET_GUEST")
        val staff = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        source.connection.use { connection ->
            connection.createStatement().use { statement ->
                statement.executeUpdate(
                    "INSERT INTO club_visits(club_id,night_start_utc,event_id,user_id,first_checkin_at,actor_user_id," +
                        "entry_type,is_early,has_table) VALUES (${fixture.club},'${fixture.start}',8801," +
                        "$guest,'${fixture.start}',$staff,'TABLE_DEPOSIT',TRUE,TRUE)",
                )
                statement.executeUpdate(
                    "INSERT INTO operational_night_overrides(club_id,night_start_utc,early_cutoff_at) " +
                        "VALUES (${fixture.club},'${fixture.start}','${fixture.start.plusSeconds(120)}')",
                )
            }
        }
    }

    private fun seedAcceptedInvitationVisit(
        source: DataSource,
        fixture: Fixture,
    ) {
        val guest = source.scalar("SELECT id FROM users WHERE telegram_user_id=$CABINET_GUEST")
        val staff = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        source.connection.use { connection ->
            connection.createStatement().use { statement ->
                statement.executeUpdate(
                    "INSERT INTO guest_personal_invitations(id,club_id,night_id,creator_id,guest_name,conditions," +
                        "token_hash,qr_id,accepted_by,accepted_at,expires_at," +
                        "admitted_by,admitted_at,admission_method," +
                        "admitted_visit_generation,created_at,updated_at) VALUES " +
                        "('${UUID.randomUUID()}',${fixture.club},8802,$staff,'Анна','', " +
                        "'${"a".repeat(64)}','${UUID.randomUUID()}',$guest,'${fixture.start}'," +
                        "'${fixture.start.plusSeconds(3600)}',$staff,'${fixture.start}','NAME',1," +
                        "'${fixture.start}','${fixture.start}')",
                )
            }
        }
    }

    private fun seedStaffVisitPage(
        source: DataSource,
        fixture: Fixture,
    ) {
        val users = 997200..997260
        val staff = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        source.connection.use { connection ->
            connection.createStatement().use { statement ->
                users.forEach { statement.addBatch("INSERT INTO users(telegram_user_id) VALUES ($it)") }
                statement.executeBatch()
                statement.executeUpdate(
                    "INSERT INTO club_visits(club_id,night_start_utc,event_id,user_id,first_checkin_at,actor_user_id," +
                        "entry_type,is_early) " +
                        "SELECT ${fixture.club},'${fixture.start}',8801,id,'${fixture.start}',$staff," +
                        "'GUEST_LIST_ENTRY',FALSE FROM users " +
                        "WHERE telegram_user_id BETWEEN ${users.first} AND ${users.last}",
                )
            }
        }
    }
}

@Tag("it")
class GuestVisitProgramRoutesPostgresIT : GuestVisitProgramRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
