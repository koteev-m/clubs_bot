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
import java.time.ZoneOffset
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class JointManagementAnalyticsRoutesTest : GuestListRegistrationFixture() {
    @Test
    fun `promoter and club analytics agree on V104 facts from the same overnight admissions`() =
        database { source ->
            val fixture = existingClub(source, currentNight = true)
            val date = source.moveAcrossMidnight(fixture)
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(10)) {
                val first = establish(fixture, A, "First promoter")
                establish(fixture, B, "Second promoter")
                val roster = "$C/clubs/${fixture.club}/managers"
                delegateAnalyticsBooking(roster)
                claim(invite(roster, SECOND_MANAGER, "ENTRANCE_MANAGER"), ENTRANCE)
                val link = open(first, A)
                val registered = confirm(registrationRoot(fixture.club), CABINET_GUEST, link)
                val invites = "/api/guest-cabinet-invitations"
                val laterToken = issueToken(fixture, B, scope = "?scope=promoter")
                val later = ok("$invites/clubs/${fixture.club}/accept", CABINET_GUEST, obj("token" to laterToken))
                assertEquals(registered.string("id"), later.string("id"))
                val personalToken = issueToken(fixture, A, scope = "?scope=promoter")
                val personal = ok("$invites/clubs/${fixture.club}/accept", NEW_GUEST, obj("token" to personalToken))
                assertEquals(
                    listOf(A.toString(), A.toString()),
                    listOf(registered, personal).map { source.attribution(it) },
                )
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
                assertEquals(
                    "2",
                    source.scalar("SELECT COUNT(*) FROM guest_personal_invitations WHERE accepted_at IS NOT NULL"),
                )

                createAnalyticsBookings(fixture)
                val matches = markAnalyticsArrivals(fixture, first, registered, personal, source)
                assertEquals(3, matches.size)
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM club_visits"))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM club_visits WHERE guest_admission_voided_at IS NOT NULL"),
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM checkins WHERE subject_type='GUEST_LIST_ENTRY'"))

                val firstA = source.scalar("SELECT id FROM users WHERE telegram_user_id=$A")
                val firstB = source.scalar("SELECT id FROM users WHERE telegram_user_id=$B")
                val reports = "$C/clubs/${fixture.club}/operations/reports"
                val analytics = "$C/clubs/${fixture.club}/promoter/analytics"
                for (period in listOf("current", "week")) {
                    val query = obj("period" to period)
                    val selected = JsonObject(query + obj("promoterId" to firstA))
                    val manager = ok(reports, SECOND_MANAGER, selected)
                    val own = ok(analytics, A, query)
                    assertEquals(own, manager.getValue("promoter").jsonObject["outcomes"])
                    val summary = manager.getValue("summary").jsonObject
                    assertEquals(date.toString(), summary.string("to"))
                    assertEquals(
                        if (period ==
                            "week"
                        ) {
                            date.minusDays(6).toString()
                        } else {
                            date.toString()
                        },
                        summary.string("from"),
                    )
                    assertEquals("true", summary.string("preliminary"))
                    assertEquals("1", summary.string("verifiedNights"))
                    val counters = summary.getValue("metrics").jsonObject
                    mapOf(
                        "entrants" to "2",
                        "bookings" to "2",
                        "promoterBookings" to "1",
                        "selfBookings" to "1",
                        "sessions" to "0",
                    ).forEach { (key, expected) -> assertEquals(expected, counters.string(key), key) }
                    val metrics = own.getValue("totals").jsonObject
                    mapOf("manual" to "2", "registrations" to "1", "personal" to "1", "arrivals" to "2")
                        .forEach { (key, expected) -> assertEquals(expected, metrics.string(key), key) }
                    assertEquals("1", metrics.getValue("bookings").jsonObject.string("BOOKED"))
                    if (period == "week") {
                        assertEquals("true", own.string("partial"))
                        val dates = own.getValue("nights").jsonArray
                        assertEquals(JsonNull, dates.last().jsonObject["metrics"])
                        assertEquals("2", summary.string("nights"))
                        assertEquals(summary["from"], own["from"])
                        assertEquals(summary["to"], own["to"])
                    }
                }
                val future = addNight(source, fixture)
                val futureDate = source.scalar("SELECT business_date FROM club_operational_nights WHERE id=$future")
                val planning = obj("period" to "range", "from" to date.toString(), "to" to futureDate)
                val ownPlanning = ok(analytics, A, planning).getValue("nights").jsonArray
                assertEquals(future, ownPlanning.first().jsonObject.string("id"))
                val operating = ok(reports, SECOND_MANAGER, JsonObject(planning + obj("promoterId" to firstA)))
                val result =
                    operating
                        .getValue("promoter")
                        .jsonObject
                        .getValue("outcomes")
                        .jsonObject
                assertEquals(
                    fixture.night,
                    result
                        .getValue("nights")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id"),
                )
                assertEquals(
                    operating
                        .getValue("nights")
                        .jsonArray
                        .single()
                        .jsonObject["id"],
                    JsonPrimitive(fixture.night),
                )

                val query = obj("period" to "week")
                val other = ok(analytics, B, query)
                assertEquals("0", other.getValue("totals").jsonObject.string("arrivals"))
                val manager = ok(reports, RECIPIENT, JsonObject(query + obj("promoterId" to firstB)))
                assertEquals(other, manager.getValue("promoter").jsonObject["outcomes"])
                assertEquals(HttpStatusCode.NotFound, requestAs(reports, A, query).status)
                val foreign = "$C/clubs/${fixture.other}/operations/reports"
                val unavailable = ok(foreign, RECIPIENT, JsonObject(query + obj("promoterId" to firstA)))
                assertEquals("true", unavailable.string("promoterUnavailable"))
                assertTrue(unavailable.getValue("promoterOptions").jsonArray.isEmpty())
            }
        }

    private suspend fun ApplicationTestBuilder.delegateAnalyticsBooking(roster: String) {
        val (current, target) = assignment(roster, A)
        val change =
            obj(
                "action" to "delegate",
                "permission" to "client.club.promoter.booking",
                "expectedVersion" to current.string("version"),
                "assignmentId" to target.string("id"),
                "expectedAssignmentVersion" to target.string("version"),
            )
        ok(roster, SECOND_MANAGER, JsonObject(change + ("confirmed" to JsonPrimitive(true))))
    }

    private suspend fun ApplicationTestBuilder.createAnalyticsBookings(fixture: Fixture) {
        val path = "/api/guest-cabinet/clubs/${fixture.club}"
        val hold = ok("$path/holds", CABINET_GUEST, obj("nightId" to fixture.night, "tableId" to fixture.table))
        val body = confirmation(fixture.copy(arrival = Instant.now().plusSeconds(180)), hold, 2)
        ok("$path/bookings", CABINET_GUEST, body)
        val promoter =
            obj(
                "action" to "promoter_create_booking",
                "nightId" to fixture.night,
                "tableId" to fixture.otherTable,
                "guestName" to "Promoter booking",
            )
        ok(
            "$C/clubs/${fixture.club}/promoter/bookings",
            A,
            JsonObject(promoter + mapOf("guests" to JsonPrimitive(2), "confirmed" to JsonPrimitive(true))),
        )
    }

    private suspend fun ApplicationTestBuilder.markAnalyticsArrivals(
        fixture: Fixture,
        list: ListKey,
        registered: JsonObject,
        personal: JsonObject,
        source: DataSource,
    ): List<JsonObject> {
        val version = ok("${list.path}/${list.id}", A).string("version")
        val add = obj("action" to "add", "listId" to list.id, "expectedVersion" to version)
        val names = JsonArray(List(2) { JsonPrimitive(NAME) })
        ok(list.path, A, JsonObject(add + mapOf("names" to names, "allowDuplicates" to JsonPrimitive(true))))
        val entrance = "/api/guest-cabinet-invitations/staff/clubs/${fixture.club}/entrance"
        val found = ok("$entrance/search", ENTRANCE, obj("nightId" to fixture.night, "query" to NAME))
        val matches = guestMatches(found)
        val entry = entryId(source, registered)
        val manual = matches.first { it.string("id") != entry }
        val electronic = matches.single { it.string("id") == entry }
        ok("$entrance/guests/${manual.string("id")}/arrive", ENTRANCE, arrival(fixture, manual))
        val qr = obj("nightId" to fixture.night, "token" to registered.string("qr"))
        val scanned = ok("$entrance/scan", ENTRANCE, qr)
        assertEquals("true", ok("$entrance/scan", ENTRANCE, qr).string("already"))
        val after = ok("$entrance/guests/$entry/arrive", ENTRANCE, arrival(fixture, electronic))
        assertEquals(scanned.getValue("invitation").jsonObject.string("arrivedAt"), after.string("arrivedAt"))
        val separateQr = obj("nightId" to fixture.night, "token" to personal.string("qr"))
        ok("$entrance/scan", ENTRANCE, separateQr)
        val visits = "/api/guest-program/staff/clubs/${fixture.club}/visits"
        val voidId =
            source.scalar(
                "SELECT v.id FROM club_visits v JOIN users u ON u.id=v.user_id WHERE u.telegram_user_id=$NEW_GUEST",
            )
        val record =
            ok(visits, SECOND_MANAGER)
                .getValue("visits")
                .jsonArray
                .map { it.jsonObject }
                .single { it.string("id") == voidId }
        val correction =
            obj(
                "action" to "void",
                "reason" to "Уточнили отметку",
                "version" to record.string("version"),
            )
        ok("$visits/$voidId/correction", SECOND_MANAGER, correction)
        return matches
    }

    private fun DataSource.attribution(invitation: JsonObject): String {
        val id = invitation.string("id")
        return scalar(
            "SELECT u.telegram_user_id FROM guest_invitation_attributions a " +
                "JOIN users u ON u.id=a.promoter_id WHERE a.invitation_id='$id'",
        )
    }

    private fun DataSource.moveAcrossMidnight(fixture: Fixture): LocalDate {
        val now = Instant.now()
        val zone = ZoneOffset.ofHours(Math.floorMod(13 - now.atOffset(ZoneOffset.UTC).hour, 24) - 12)
        val date = now.atOffset(zone).toLocalDate().minusDays(1)
        val start = date.atTime(23, 0).toInstant(zone)
        val end = now.plusSeconds(6 * 3600)
        connection.use { connection ->
            connection.createStatement().use { statement ->
                val club = fixture.club
                val night = fixture.night
                val prior = date.minusDays(1)
                val from = prior.atTime(23, 0).toInstant(zone)
                val to = date.atTime(4, 0).toInstant(zone)
                listOf(
                    "UPDATE clubs SET timezone='$zone' WHERE id=$club",
                    "UPDATE events SET start_at='$start',end_at='$end' WHERE id=${night.toLong() - 1}",
                    "UPDATE canonical_night_event_links SET legacy_start_at='$start',legacy_end_at='$end' " +
                        "WHERE club_id=$club AND canonical_night_id=$night",
                    "UPDATE club_operational_nights SET business_date='$date',timezone='$zone'," +
                        "start_at='$start',end_at='$end' WHERE id=$night",
                    "INSERT INTO club_operational_nights (client_id,club_id,business_date,timezone,start_at,end_at," +
                        "source,status,created_at,updated_at) " +
                        "SELECT client_id,club_id,'$prior',timezone,'$from','$to'," +
                        "'EXCEPTION','SCHEDULED',created_at,updated_at FROM club_operational_nights WHERE id=$night",
                ).forEach { statement.executeUpdate(it) }
            }
        }
        return date
    }
}

@Tag("it")
class JointManagementAnalyticsPostgresIT : JointManagementAnalyticsRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
