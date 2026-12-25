package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class PromoterAnalyticsRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `counts first electronic source and actual arrivals separately from bookings and foreign outcomes`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            seedPreviousCalendar(source, fixture.club)
            val club = fixture.club
            val night = fixture.night
            val event = (night.toLong() - 1).toString()
            val root = "$C/clubs/$club/promoter"
            val report = "$root/analytics"
            val current = obj("period" to "current")
            withApp(source, DeskClock()) {
                assign(club, A)
                assign(club, B)
                val bookingPermission = "client.club.promoter.booking"
                val listPermission = "client.club.promoter.guest_lists"
                grant(club, A, bookingPermission)
                grant(club, A, listPermission)
                grant(club, B, listPermission)
                val list = "$root/guest-lists"
                val own = ok(list, A, obj("action" to "create", "nightId" to night, "title" to "My list"))
                ok(list, B, obj("action" to "create", "nightId" to night, "title" to "Other list"))
                val names = JsonArray(List(3) { JsonPrimitive("Анна Иванова") })
                val saved =
                    ok(
                        list,
                        A,
                        JsonObject(
                            obj("action" to "add", "listId" to own.string("id"), "expectedVersion" to "1") +
                                mapOf("names" to names, "allowDuplicates" to JsonPrimitive(true)),
                        ),
                    )
                val entries = saved.getValue("entries").jsonArray.map { it.jsonObject.string("id") }
                source.mark(club, event, entries[0], "ARRIVED")
                source.mark(club, event, entries[1], "DENIED")
                val actor = source.user(A)
                val other = source.user(B)
                val bookingGuest = source.user(THIRD_MANAGER)
                val registered = source.user(SECOND_MANAGER)
                val depositGuest = source.user(RECIPIENT)
                val linked = source.addElectronicEntry(own.string("id"), SECOND_MANAGER)
                source.invitation(club, night, actor, registered, linked)
                source.invitation(club, night, other, registered, null, first = false)
                source.invitation(club, night, actor, bookingGuest, null)
                source.invitation(club, night, actor, depositGuest, null)
                source.visit(fixture, event, actor, registered)
                source.visit(fixture, event, actor, bookingGuest, voided = true)
                source.visit(fixture, event, actor, depositGuest, type = "TABLE_DEPOSIT")
                source.booking(fixture, event, actor, "BOOKED")
                source.booking(fixture, event, actor, "CANCELLED")
                source.booking(fixture, event, actor, "NO_SHOW")
                source.booking(fixture, event, other, "CANCELLED")
                source.booking(fixture, event, null, "CANCELLED")

                val metrics = ok(report, A, current).totals()
                assertEquals("3", metrics.string("manual"))
                assertEquals("1", metrics.string("registrations"))
                assertEquals("2", metrics.string("personal"))
                assertEquals("2", metrics.string("arrivals"))
                val bookings = metrics.getValue("bookings").jsonObject
                assertEquals("1", bookings.string("BOOKED"))
                assertEquals("1", bookings.string("CANCELLED"))
                assertEquals("1", bookings.string("NO_SHOW"))
                val otherMetrics = ok(report, B, current).totals()
                assertEquals("0", otherMetrics.string("arrivals"))
                assertEquals("0", otherMetrics.string("personal"))
                assertFalse("bookings" in otherMetrics)
                assertEquals(HttpStatusCode.NotFound, requestAs(report, SECOND_MANAGER, current).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/${fixture.other}/promoter/analytics", A, current).status,
                )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(report, A, obj("period" to "current", "promoterId" to other)).status,
                )
                assertEquals(HttpStatusCode.BadRequest, requestAs("$report?period=previous", A, current).status)
                grant(club, A, listPermission, revoke = true)
                val limited = ok(report, A, current).totals()
                assertFalse("manual" in limited)
                assertFalse("registrations" in limited)
                assertEquals("0", limited.string("arrivals"))
                assertEquals("2", limited.string("personal"))
            }
        }

    @Test
    fun `uses operational dates for presets and distinguishes verified zero from missing nights`() =
        database { source ->
            val fixture = prepare(source)
            val clock = DeskClock()
            val now = clock.instant()
            val zone =
                listOf("UTC", "Europe/Moscow", "Asia/Dhaka", "Asia/Tokyo", "Pacific/Auckland", "America/Los_Angeles")
                    .map(ZoneId::of)
                    .minBy { now.atZone(it).hour }
            val date = now.atZone(zone).toLocalDate().minusDays(1)
            source.execute("UPDATE clubs SET timezone='${zone.id}' WHERE id=${fixture.club}")
            source.night(fixture, date, zone, 19910, now.plusSeconds(1800))
            source.night(fixture, date.minusDays(1), zone, 19920)
            source.night(fixture, date.minusDays(2), zone, 19930, linked = false)
            withApp(source, clock) {
                assign(fixture.club, A)
                assign(fixture.club, B)
                val a = source.user(A)
                val b = source.user(B)
                val guest = source.user(SECOND_MANAGER)
                source.invitation(fixture.club, "19910", a, guest, null)
                source.invitation(fixture.club, "19920", b, guest, null)
                val path = "$C/clubs/${fixture.club}/promoter/analytics"
                val current = ok(path, A, obj("period" to "current"))
                val currentNight =
                    current
                        .getValue("nights")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(date.toString(), currentNight.string("date"))
                assertEquals("true", currentNight.string("preliminary"))
                assertEquals("1", current.totals().string("personal"))
                val previous = ok(path, A, obj("period" to "previous"))
                assertEquals("0", previous.totals().string("personal"))
                assertEquals(
                    "false",
                    previous
                        .getValue("nights")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("preliminary"),
                )
                assertEquals("1", ok(path, B, obj("period" to "previous")).totals().string("personal"))
                val week = ok(path, A, obj("period" to "week"))
                assertEquals(date.toString(), week.string("to"))
                assertEquals(date.minusDays(6).toString(), week.string("from"))
                assertEquals("true", week.string("partial"))
                val month = ok(path, A, obj("period" to "month"))
                assertEquals(date.withDayOfMonth(1).toString(), month.string("from"))
                assertEquals(date.toString(), month.string("to"))
                val unavailableDay = date.minusDays(2)
                val unavailable = ok(path, A, range(unavailableDay.toString(), unavailableDay.toString()))
                assertEquals(JsonNull, unavailable["totals"])
                assertEquals(
                    JsonNull,
                    unavailable
                        .getValue("nights")
                        .jsonArray
                        .single()
                        .jsonObject["metrics"],
                )
                assertTrue(
                    ok(path, A, range("2000-01-01", "2000-01-01")).getValue("nights").jsonArray.isEmpty(),
                )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(path, A, range("2000-01-01", "2001-01-01")).status,
                )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(path, A, range("+999999999-01-01", "+999999999-01-01")).status,
                )
            }
        }

    private suspend fun ApplicationTestBuilder.assign(
        club: String,
        telegram: Long,
    ) = claim(invite("$C/clubs/$club/managers", SECOND_MANAGER, "PROMOTER"), telegram)

    private suspend fun ApplicationTestBuilder.grant(
        club: String,
        telegram: Long,
        permission: String,
        revoke: Boolean = false,
    ) {
        val path = "$C/clubs/$club/managers"
        val roster = ok(path, SECOND_MANAGER)
        val assignment =
            roster
                .getValue("assignments")
                .jsonArray
                .map { it.jsonObject }
                .single { it.string("telegramUserId") == telegram.toString() }
        val change =
            obj(
                "action" to if (revoke) "revoke_delegation" else "delegate",
                "expectedVersion" to roster.string("version"),
                "assignmentId" to assignment.string("id"),
                "expectedAssignmentVersion" to assignment.string("version"),
            )
        val fields =
            if (revoke) {
                val item =
                    assignment.getValue("delegations").jsonArray.map { it.jsonObject }.single {
                        it.string("permission") ==
                            permission
                    }
                obj("delegationId" to item.string("id"), "expectedDelegationVersion" to item.string("version"))
            } else {
                obj("permission" to permission)
            }
        ok(path, SECOND_MANAGER, JsonObject(change + fields + ("confirmed" to JsonPrimitive(true))))
    }

    private fun DataSource.night(
        fixture: Fixture,
        date: LocalDate,
        zone: ZoneId,
        id: Long,
        end: Instant =
            date
                .plusDays(1)
                .atTime(6, 0)
                .atZone(zone)
                .toInstant(),
        linked: Boolean = true,
    ) {
        val club = fixture.club
        val client = scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val start = date.atTime(23, 0).atZone(zone).toInstant()
        execute(
            "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone,start_at,end_at," +
                "source,status,created_at,updated_at) " +
                "VALUES ($id,$client,$club,'$date','${zone.id}','$start','$end'," +
                "'EXCEPTION','SCHEDULED','$start','$start')",
        )
        if (!linked) return
        val event = id + 1
        execute("INSERT INTO events(id,club_id,start_at,end_at) VALUES ($event,$club,'$start','$end')")
        execute(
            "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                "legacy_start_at,legacy_end_at) " +
                "VALUES ($club,$id,$event,'$start','$end')",
        )
        execute("INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,$id,$event)")
    }

    private fun DataSource.mark(
        club: String,
        event: String,
        id: String,
        status: String,
    ) = execute(
        "INSERT INTO checkins(club_id,event_id,subject_type,subject_id,method,result_status,deny_reason) " +
            "VALUES ($club,$event,'GUEST_LIST_ENTRY','$id','NAME','$status'," +
            "${if (status == "DENIED") "'other'" else "NULL"})",
    )

    private fun DataSource.addElectronicEntry(
        list: String,
        telegram: Long,
    ): String {
        execute(
            "INSERT INTO guest_list_entries(guest_list_id,display_name,full_name,telegram_user_id,status) " +
                "VALUES ($list,'Анна Иванова','Анна Иванова',$telegram,'CONFIRMED')",
        )
        return scalar("SELECT id FROM guest_list_entries WHERE guest_list_id=$list AND telegram_user_id=$telegram")
    }

    private fun DataSource.invitation(
        club: String,
        night: String,
        promoter: String,
        guest: String,
        entry: String?,
        first: Boolean = true,
    ) {
        val id = UUID.randomUUID()
        execute(
            "INSERT INTO guest_personal_invitations " +
                "(id,club_id,night_id,creator_id,guest_name,conditions,token_hash,qr_id," +
                "accepted_by,accepted_at,expires_at,created_at,updated_at) " +
                "SELECT '$id',$club,$night,$promoter,'Guest','','$id','$id',$guest,start_at,end_at,start_at,start_at " +
                "FROM club_operational_nights WHERE id=$night",
        )
        if (first) {
            execute(
                "INSERT INTO guest_invitation_attributions(club_id,night_id,user_id," +
                    "invitation_id,promoter_id,entry_id) " +
                    "VALUES ($club,$night,$guest,'$id',$promoter,$entry)",
            )
        }
    }

    private fun DataSource.visit(
        fixture: Fixture,
        event: String,
        actor: String,
        guest: String,
        voided: Boolean = false,
        type: String = "BOOKING",
    ) = execute(
        "INSERT INTO club_visits(club_id,night_start_utc,event_id,user_id,first_checkin_at,actor_user_id,entry_type," +
            "is_early,guest_admission_voided_at) VALUES (${fixture.club},'${fixture.start}',$event,$guest," +
            "'${fixture.start}',$actor,'$type',FALSE,${if (voided) "'${fixture.start}'" else "NULL"})",
    )

    private fun DataSource.booking(
        fixture: Fixture,
        event: String,
        promoter: String?,
        status: String,
    ) {
        val key = UUID.randomUUID()
        val channel = if (promoter == null) "MINI_APP" else "PROMOTER"
        execute(
            "INSERT INTO bookings(event_id,club_id,table_id,table_number,guests_count,min_deposit,total_deposit," +
                "slot_start,slot_end,status,qr_secret,idempotency_key,promoter_user_id,booking_channel) " +
                "SELECT $event,${fixture.club},${fixture.table},1,2,0,0,start_at,end_at," +
                "'$status','$key','$key',$promoter,'$channel' " +
                "FROM club_operational_nights WHERE id=${fixture.night}",
        )
    }

    private fun DataSource.user(telegram: Long) = scalar("SELECT id FROM users WHERE telegram_user_id=$telegram")

    private fun DataSource.execute(sql: String) {
        connection.use { connection -> connection.createStatement().use { it.executeUpdate(sql) } }
    }

    private fun range(
        from: String,
        to: String,
    ) = obj("period" to "range", "from" to from, "to" to to)

    private fun JsonObject.totals() = getValue("totals").jsonObject

    private companion object {
        const val A = 998181L
        const val B = 998182L
    }
}

@Tag("it")
class PromoterAnalyticsPostgresIT : PromoterAnalyticsRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
