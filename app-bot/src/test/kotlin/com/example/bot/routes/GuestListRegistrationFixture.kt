package com.example.bot.routes

import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals

open class GuestListRegistrationFixture : GuestCabinetRoutesFixture() {
    protected fun existingClub(
        source: DataSource,
        currentNight: Boolean = false,
        customer: Long = RECIPIENT,
        eventId: Long = 8801,
    ) = prepare(source, currentNight, customer, eventId).also { seedPreviousCalendar(source, it.club) }

    protected fun guestMatches(result: JsonObject): List<JsonObject> =
        result.getValue("guests").jsonArray.map { it.jsonObject }

    protected fun arrival(
        fixture: Fixture,
        entry: JsonObject,
    ): JsonObject =
        JsonObject(
            obj("nightId" to fixture.night, "expectedUpdatedAt" to entry.string("updatedAt")) +
                ("expectedInvitationUpdatedAt" to entry.getValue("invitationUpdatedAt")),
        )

    protected fun entryId(
        source: DataSource,
        invitation: JsonObject,
    ): String {
        val id = invitation.getValue("id").jsonPrimitive.content
        return source.scalar("SELECT entry_id FROM guest_invitation_attributions WHERE invitation_id='$id'")
    }

    protected fun addNight(
        source: DataSource,
        fixture: Fixture,
        offset: Long = 1,
    ): String {
        val event = 8889 + offset * 2
        val night = event + 1
        val club = fixture.club
        val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val zone = source.scalar("SELECT timezone FROM clubs WHERE id=$club")
        val start = fixture.start.plusSeconds(86400 * offset)
        val end = start.plusSeconds(6 * 3600)
        val date = start.atZone(ZoneId.of(zone)).toLocalDate()
        source.connection.use { connection ->
            connection.createStatement().use { statement ->
                listOf(
                    "INSERT INTO events(id,club_id,start_at,end_at) VALUES ($event,$club,'$start','$end')",
                    "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone,start_at,end_at," +
                        "source,status,created_at,updated_at) " +
                        "VALUES ($night,$client,$club,'$date','$zone','$start','$end'," +
                        "'EXCEPTION','SCHEDULED','$start','$start')",
                    "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id,legacy_start_at," +
                        "legacy_end_at) VALUES ($club,$night,$event,'$start','$end')",
                    "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,$night,$event)",
                ).forEach(statement::executeUpdate)
            }
        }
        return night.toString()
    }

    protected suspend fun ApplicationTestBuilder.establish(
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

    protected suspend fun ApplicationTestBuilder.makeList(
        club: String,
        night: String,
        actor: Long,
        title: String,
    ): ListKey {
        val path = "$C/clubs/$club/promoter/guest-lists"
        val id = ok(path, actor, obj("action" to "create", "title" to title, "nightId" to night)).string("id")
        return ListKey(path, id)
    }

    protected suspend fun ApplicationTestBuilder.assignment(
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

    protected suspend fun ApplicationTestBuilder.open(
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

    protected suspend fun ApplicationTestBuilder.confirm(
        root: String,
        user: Long,
        token: String,
    ) = ok("$root/confirm", user, obj("token" to token, "name" to NAME))

    protected suspend fun ApplicationTestBuilder.issueToken(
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

    protected fun registrationRoot(club: String) = "/api/guest-list-registration/clubs/$club"

    protected data class ListKey(
        val path: String,
        val id: String,
    ) {
        val staff get() = "$path/$id/registration"
    }

    protected companion object {
        const val A = 998120L
        const val B = 998121L
        const val OTHER_OWNER = 998122L
        const val NEW_GUEST = 998123L
        const val ENTRANCE = 998124L
        const val NAME = "Анна Иванова"
    }
}
