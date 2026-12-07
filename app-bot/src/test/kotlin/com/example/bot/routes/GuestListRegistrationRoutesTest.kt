package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestPublication
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class GuestListRegistrationRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `open is read only and first registration wins without altering a self booking`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(90)) {
                val first = establish(fixture, A, "First")
                val second = establish(fixture, B, "Second")
                val root = registrationRoot(fixture.club)
                val firstLink = open(first, A)
                val secondLink = open(second, B)
                val preview = ok("$root/preview", CABINET_GUEST, obj("token" to firstLink))
                assertEquals("false", preview.string("registered"))
                assertEquals("Вход по имени", preview.string("conditions"))
                assertEquals(fixture.night, preview.getValue("night").jsonObject.string("id"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs("$root/confirm", CABINET_GUEST, obj("token" to firstLink, "name" to "Анна -")).status,
                )

                val manual =
                    JsonObject(
                        obj("action" to "add", "listId" to first.id, "expectedVersion" to "1") +
                            ("names" to JsonArray(listOf(JsonPrimitive(NAME)))),
                    )
                ok(first.path, A, manual)

                val bookingRoot = "/api/guest-cabinet/clubs/${fixture.club}"
                val hold =
                    ok(
                        "$bookingRoot/holds",
                        CABINET_GUEST,
                        obj(
                            "nightId" to fixture.night,
                            "tableId" to fixture.table,
                        ),
                    )
                val booking =
                    ok(
                        "$bookingRoot/bookings",
                        CABINET_GUEST,
                        confirmation(fixture.copy(arrival = fixture.arrival.plusSeconds(180)), hold, 2),
                    )
                val results =
                    coroutineScope {
                        listOf(firstLink, secondLink)
                            .map { token ->
                                async { confirm(root, CABINET_GUEST, token) }
                            }.awaitAll()
                    }
                assertEquals(results[0], results[1])
                assertEquals("ACCEPTED", results[0].string("status"))
                assertTrue(results[0].string("qr").startsWith("gc-invite:"))
                assertEquals(results[0], confirm(root, CABINET_GUEST, secondLink))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM guest_list_entries WHERE telegram_user_id=$CABINET_GUEST"),
                )
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM guest_list_entries WHERE telegram_user_id IS NULL"),
                )
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_visits WHERE first_checkin_at IS NOT NULL"))
                assertEquals(
                    "1",
                    source.scalar(
                        "SELECT COUNT(*) FROM bookings WHERE booking_channel='MINI_APP' AND promoter_user_id IS NULL " +
                            "AND id='${booking.string("id")}'",
                    ),
                )

                val invitations = "/api/guest-cabinet-invitations"
                val cards = ok("$invitations/clubs/${fixture.club}", CABINET_GUEST)["invitations"]!!.jsonArray
                assertEquals(1, cards.size)
                val staff = "$invitations/staff/clubs/${fixture.club}"
                val managerToken = issueToken(fixture, SECOND_MANAGER, scope = "")
                val managerCard =
                    ok("$invitations/clubs/${fixture.club}/accept", CABINET_GUEST, obj("token" to managerToken))
                ok("$staff/scan", SECOND_MANAGER, obj("token" to managerCard.string("qr")))
                val listEntries =
                    listOf(first to A, second to B).flatMap { (list, promoter) ->
                        ok("${list.path}/${list.id}", promoter).getValue("entries").jsonArray.map { it.jsonObject }
                    }
                assertEquals("ARRIVED", listEntries.single { it.string("registered") == "true" }.string("status"))
                val qr = obj("token" to results[0].string("qr"))
                ok("$staff/scan", SECOND_MANAGER, qr)
                ok("$staff/scan", SECOND_MANAGER, qr)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits WHERE first_checkin_at IS NOT NULL"))
            }
        }

    @Test
    fun `entrance converges manual and QR arrivals and promoter sees the selected records`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(90)) {
                val list = establish(fixture, A, "First list")
                val roster = "$C/clubs/${fixture.club}/managers"
                claim(invite(roster, SECOND_MANAGER, "ENTRANCE_MANAGER"), ENTRANCE)
                val invitations = "/api/guest-cabinet-invitations/staff/clubs"
                val entrance = "$invitations/${fixture.club}/entrance"
                val other = "$invitations/${fixture.other}/entrance"
                val token = open(list, A)
                val root = registrationRoot(fixture.club)
                val accepted = confirm(root, CABINET_GUEST, token)
                val revoked = confirm(root, NEW_GUEST, token)
                val version = ok("${list.path}/${list.id}", A).string("version")
                val add = obj("action" to "add", "listId" to list.id, "expectedVersion" to version)
                val sameName = "names" to JsonArray(listOf(JsonPrimitive(NAME), JsonPrimitive(NAME)))
                ok(list.path, A, JsonObject(add + sameName + ("allowDuplicates" to JsonPrimitive(true))))
                ok("$invitations/${fixture.club}/${revoked.string("id")}/revoke", SECOND_MANAGER, obj())
                val lookup = obj("nightId" to fixture.night, "query" to NAME)
                val found = ok("$entrance/search", ENTRANCE, lookup)
                assertTrue(found.getValue("invitations").jsonArray.isEmpty())
                val results = guestMatches(found)
                assertEquals(4, results.size)
                assertEquals(4, results.map { it.string("id") }.distinct().size)
                assertTrue(results.all { it.string("list") == "First list" })
                val validId = entryId(source, accepted)
                val revokedId = entryId(source, revoked)
                val electronic = results.single { it.string("id") == validId }
                val blocked = results.single { it.string("id") == revokedId }
                assertEquals("false", blocked.string("canAdmit"))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$entrance/guests/$revokedId/arrive", ENTRANCE, arrival(fixture, blocked)).status,
                )
                val unknown = results.first { it.string("id") !in setOf(validId, revokedId) }
                val unknownPath = "$entrance/guests/${unknown.string("id")}/arrive"
                assertEquals("true", ok(unknownPath, ENTRANCE, arrival(fixture, unknown)).string("arrived"))
                assertEquals(HttpStatusCode.NotFound, requestAs("$other/search", ENTRANCE, lookup).status)
                val qr = obj("nightId" to fixture.night, "token" to accepted.string("qr"))
                val (manual, scanned) =
                    coroutineScope {
                        val fromList =
                            async { ok("$entrance/guests/$validId/arrive", ENTRANCE, arrival(fixture, electronic)) }
                        val fromQr = async { ok("$entrance/scan", ENTRANCE, qr) }
                        fromList.await() to fromQr.await()
                    }
                assertEquals(manual.string("arrivedAt"), scanned.getValue("invitation").jsonObject.string("arrivedAt"))
                assertEquals("true", ok("$entrance/scan", ENTRANCE, qr).string("already"))
                val detail = ok("${list.path}/${list.id}", A).getValue("entries").jsonArray.map { it.jsonObject }
                assertEquals(
                    setOf(validId, unknown.string("id")),
                    detail.filter { it.string("status") == "ARRIVED" }.map { it.string("id") }.toSet(),
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits WHERE first_checkin_at IS NOT NULL"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM checkins WHERE subject_type='GUEST_LIST_ENTRY'"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM table_sessions"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM payments"))
            }
        }

    private fun guestMatches(result: JsonObject): List<JsonObject> =
        result.getValue("guests").jsonArray.map { it.jsonObject }

    private fun arrival(
        fixture: Fixture,
        entry: JsonObject,
    ): JsonObject =
        JsonObject(
            obj("nightId" to fixture.night, "expectedUpdatedAt" to entry.string("updatedAt")) +
                ("expectedInvitationUpdatedAt" to entry.getValue("invitationUpdatedAt")),
        )

    private fun entryId(
        source: DataSource,
        invitation: JsonObject,
    ): String {
        val id = invitation.getValue("id").jsonPrimitive.content
        return source.scalar("SELECT entry_id FROM guest_invitation_attributions WHERE invitation_id='$id'")
    }

    @Test
    fun `closing or revoking prevents new entries and different nights and clubs are independent`() =
        database { source ->
            val fixture = prepare(source)
            val sameNightOtherClub = prepare(source, customer = OTHER_OWNER, eventId = 8811)
            val additionalNight = addNight(source, fixture)
            val clubs = setOf(fixture.club.toLong(), sameNightOtherClub.club.toLong())
            withGuestApp(
                source,
                fixture,
                guestTime = Instant.now().plusSeconds(90),
                publication = GuestPublication(clubs),
            ) {
                val list = establish(fixture, A, "First")
                val other = establish(sameNightOtherClub, A, "Other club")
                val next = makeList(fixture.club, additionalNight, A, "Next night")
                val root = registrationRoot(fixture.club)
                val firstOpenKey = UUID.randomUUID().toString()
                val redundantOpenKey = UUID.randomUUID().toString()
                val token = open(list, A, firstOpenKey)
                assertEquals(token, open(list, A, redundantOpenKey))
                val otherToken = open(other, A)
                val nextToken = open(next, A)
                assertEquals(HttpStatusCode.NotFound, requestAs(list.staff, B).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$root/confirm",
                        B,
                        obj(
                            "token" to otherToken,
                            "name" to NAME,
                        ),
                    ).status,
                )
                val existing = confirm(root, CABINET_GUEST, token)
                confirm(root, B, token)
                confirm(root, CABINET_GUEST, nextToken)
                confirm(registrationRoot(sameNightOtherClub.club), CABINET_GUEST, otherToken)
                assertEquals("4", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
                val link = ok(list.staff, A)
                ok(list.staff, A, obj("action" to "close", "id" to link.string("id")))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$root/preview", NEW_GUEST, obj("token" to token)).status,
                )
                assertEquals(existing, confirm(root, CABINET_GUEST, token))
                for (key in listOf(firstOpenKey, redundantOpenKey)) {
                    val reopen = obj("action" to "open", "conditions" to "Вход по имени")
                    assertTrue(ok(list.staff, A, reopen, key = key).isEmpty())
                }
                revoke(fixture.club, A)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$root/confirm",
                        NEW_GUEST,
                        obj(
                            "token" to nextToken,
                            "name" to NAME,
                        ),
                    ).status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(next.staff, A).status)
                assertEquals("4", source.scalar("SELECT COUNT(*) FROM guest_personal_invitations"))
            }
        }

    @Test
    fun `V104 preserves an accepted V103 personal invitation when a list link is followed`() =
        databaseAt("103") { source ->
            val fixture = prepare(source)
            lateinit var direct: JsonObject
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(90)) {
                establish(fixture, B, "Other promoter")
                val invitations = "/api/guest-cabinet-invitations"
                val token = issueToken(fixture, B, scope = "?scope=promoter")
                direct =
                    ok(
                        "$invitations/clubs/${fixture.club}/accept",
                        CABINET_GUEST,
                        obj(
                            "token" to token,
                        ),
                    )
            }
            upgradeClubFixture(source)
            withGuestApp(source, fixture, guestTime = Instant.now().plusSeconds(90)) {
                val list = establish(fixture, A, "List")
                val result = confirm(registrationRoot(fixture.club), CABINET_GUEST, open(list, A))
                assertEquals(direct, result)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_list_entries"))
                assertEquals(
                    B.toString(),
                    source.scalar(
                        "SELECT u.telegram_user_id FROM guest_invitation_attributions a " +
                            "JOIN users u ON u.id=a.promoter_id",
                    ),
                )
            }
        }

    private fun addNight(
        source: DataSource,
        fixture: Fixture,
    ): String {
        val club = fixture.club
        val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val zone = source.scalar("SELECT timezone FROM clubs WHERE id=$club")
        val start = fixture.start.plusSeconds(86400)
        val end = start.plusSeconds(6 * 3600)
        val date = start.atZone(ZoneId.of(zone)).toLocalDate()
        source.connection.use { connection ->
            connection.createStatement().use { statement ->
                listOf(
                    "INSERT INTO events(id,club_id,start_at,end_at) VALUES (8891,$club,'$start','$end')",
                    "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone,start_at,end_at," +
                        "source,status,created_at,updated_at) " +
                        "VALUES (8892,$client,$club,'$date','$zone','$start','$end'," +
                        "'EXCEPTION','SCHEDULED','$start','$start')",
                    "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id,legacy_start_at," +
                        "legacy_end_at) VALUES ($club,8892,8891,'$start','$end')",
                    "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,8892,8891)",
                ).forEach(statement::executeUpdate)
            }
        }
        return "8892"
    }

    private suspend fun ApplicationTestBuilder.establish(
        fixture: Fixture,
        actor: Long,
        title: String,
    ): ListKey {
        val roster = "$C/clubs/${fixture.club}/managers"
        claim(invite(roster, SECOND_MANAGER, "PROMOTER"), actor)
        val (current, target) = assignment(roster, actor)
        val change =
            obj(
                "action" to "delegate",
                "permission" to "client.club.promoter.guest_lists",
                "expectedVersion" to current.string("version"),
                "assignmentId" to target.string("id"),
                "expectedAssignmentVersion" to target.string("version"),
            )
        ok(roster, SECOND_MANAGER, JsonObject(change + ("confirmed" to JsonPrimitive(true))))
        return makeList(fixture.club, fixture.night, actor, title)
    }

    private suspend fun ApplicationTestBuilder.makeList(
        club: String,
        night: String,
        actor: Long,
        title: String,
    ): ListKey {
        val path = "$C/clubs/$club/promoter/guest-lists"
        val id = ok(path, actor, obj("action" to "create", "title" to title, "nightId" to night)).string("id")
        return ListKey(path, id)
    }

    private suspend fun ApplicationTestBuilder.revoke(
        club: String,
        actor: Long,
    ) {
        val roster = "$C/clubs/$club/managers"
        val (current, target) = assignment(roster, actor)
        val grant =
            target
                .getValue("delegations")
                .jsonArray
                .single()
                .jsonObject
        val change =
            obj(
                "action" to "revoke_delegation",
                "expectedVersion" to current.string("version"),
                "assignmentId" to target.string("id"),
                "expectedAssignmentVersion" to target.string("version"),
                "delegationId" to grant.string("id"),
                "expectedDelegationVersion" to grant.string("version"),
            )
        ok(roster, SECOND_MANAGER, JsonObject(change + ("confirmed" to JsonPrimitive(true))))
    }

    private suspend fun ApplicationTestBuilder.assignment(
        roster: String,
        actor: Long,
    ): Pair<JsonObject, JsonObject> {
        val current = ok(roster, SECOND_MANAGER)
        return current to
            current
                .getValue("assignments")
                .jsonArray
                .map { it.jsonObject }
                .single { it.string("telegramUserId") == actor.toString() }
    }

    private suspend fun ApplicationTestBuilder.open(
        list: ListKey,
        actor: Long,
        key: String = UUID.randomUUID().toString(),
    ): String =
        ok(
            list.staff,
            actor,
            obj("action" to "open", "conditions" to "Вход по имени"),
            key = key,
        ).string("link").substringAfter("_s_")

    private suspend fun ApplicationTestBuilder.confirm(
        root: String,
        user: Long,
        token: String,
    ) = ok("$root/confirm", user, obj("token" to token, "name" to NAME))

    private suspend fun ApplicationTestBuilder.issueToken(
        fixture: Fixture,
        issuer: Long,
        scope: String,
    ): String {
        val issued =
            requestAs(
                "/api/guest-cabinet-invitations/staff/clubs/${fixture.club}$scope",
                issuer,
                obj("nightId" to fixture.night, "name" to NAME),
            )
        assertEquals(HttpStatusCode.Created, issued.status)
        return kotlinx.serialization.json.Json
            .parseToJsonElement(issued.bodyAsText())
            .jsonObject
            .string("link")
            .substringAfter("_i_")
    }

    private fun registrationRoot(club: String) = "/api/guest-list-registration/clubs/$club"

    private data class ListKey(
        val path: String,
        val id: String,
    ) {
        val staff get() = "$path/$id/registration"
    }

    private companion object {
        const val A = 998120L
        const val B = 998121L
        const val OTHER_OWNER = 998122L
        const val NEW_GUEST = 998123L
        const val ENTRANCE = 998124L
        const val NAME = "Анна Иванова"
    }
}

@Tag("it")
class GuestListRegistrationPostgresIT : GuestListRegistrationRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
