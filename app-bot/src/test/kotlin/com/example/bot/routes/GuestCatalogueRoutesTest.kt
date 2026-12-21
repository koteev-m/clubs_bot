package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.guestPublication
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsBytes
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.security.MessageDigest
import java.util.Base64
import java.util.HexFormat
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val ENTRY = "/api/guest-cabinet/entry"
private const val HOME = "/api/guest-cabinet"
private const val PLAN_PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1sAAAAASUVORK5CYII="

open class GuestCatalogueRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `owner renames network and club independently and readers keep the same links`() =
        database { source ->
            val fixture = prepare(source)
            val foreign = prepare(source, customer = 998207, eventId = 8901)
            val clientId = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=${fixture.club}")
            val root = "$C/clients/$clientId"
            val profile = "$C/clubs/${fixture.club}/profile"
            val network = "$root/profile"
            val publication =
                GuestPublication(setOf(fixture.club.toLong(), fixture.other.toLong(), foreign.club.toLong()))
            val epoch = "SELECT target_mapping_epoch FROM clients WHERE id=$clientId"
            val before = source.scalar(epoch)
            withGuestApp(source, fixture, publication = publication) {
                assertNull(ok("$ENTRY?network=$clientId", CABINET_GUEST)["networkName"])
                val view = ok("$root/onboarding", RECIPIENT)
                val change = obj("expectedVersion" to view.string("nameVersion"), "name" to "  Север  ")
                val link = ok(profile, RECIPIENT).string("guestLink")
                for (actor in listOf(SECOND_MANAGER, THIRD_MANAGER, OWNER, 998207L)) {
                    assertEquals(HttpStatusCode.NotFound, requestAs(network, actor, change, HttpMethod.Patch).status)
                }
                val result = ok(network, RECIPIENT, change, HttpMethod.Patch, key = "network-name")
                assertEquals("Север", result.string("name"))
                assertEquals("2", result.string("nameVersion"))
                assertEquals(result, ok(network, RECIPIENT, change, HttpMethod.Patch, key = "network-name"))
                requestAs(network, RECIPIENT, change, HttpMethod.Patch)
                    .assertClientError(HttpStatusCode.Conflict, "version_conflict")
                val edit = obj("name" to "Спектр", "description" to "Танцы", "expectedVersion" to "1")
                val otherClub = "$C/clubs/${foreign.club}/profile"
                assertEquals(HttpStatusCode.NotFound, requestAs(otherClub, RECIPIENT, edit, HttpMethod.Patch).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(profile, THIRD_MANAGER, edit, HttpMethod.Patch).status)
                val first = ok(profile, RECIPIENT, edit, HttpMethod.Patch, key = "owner-text")
                assertEquals(first, ok(profile, RECIPIENT, edit, HttpMethod.Patch, key = "owner-text"))
                assertEquals("Север", first.string("clientName"))
                assertEquals("Спектр", ok("$HOME?club=${fixture.club}", CABINET_GUEST).string("name"))
                val managerEdit = obj("description" to "Вечеринки", "expectedVersion" to first.string("version"))
                ok(profile, SECOND_MANAGER, managerEdit, HttpMethod.Patch)
                assertEquals(link, ok(profile, SECOND_MANAGER).string("guestLink"))
                assertEquals("Вечеринки", ok("$HOME?club=${fixture.club}", CABINET_GUEST).string("description"))
                assertEquals("Север", ok("$ENTRY?network=$clientId", CABINET_GUEST).string("networkName"))
                assertNull(ok(ENTRY, CABINET_GUEST)["networkName"])
                assertEquals("Second", ok("$C/clubs/${fixture.other}/profile", RECIPIENT).string("name"))
                assertEquals("Север", ok("$root/onboarding", RECIPIENT).string("name"))
                assertEquals(before, source.scalar(epoch))
                source.connection.use { connection ->
                    connection.createStatement().use { statement ->
                        statement.executeUpdate(
                            "UPDATE client_memberships SET is_active=FALSE WHERE client_id=$clientId",
                        )
                    }
                }
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(network, RECIPIENT, change, HttpMethod.Patch, "network-name").status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(profile, RECIPIENT, edit, HttpMethod.Patch, "owner-text").status,
                )
            }
        }

    @Test
    fun `concurrent network edits serialize and do not change limits or grant profile access`() =
        database { source ->
            val fixture = prepare(source)
            val id = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=${fixture.club}")
            val path = "$C/clients/$id/profile"
            withGuestApp(source, fixture) {
                for (value in listOf("", "   ", "x".repeat(256))) {
                    val bad = obj("name" to value, "expectedVersion" to "1")
                    assertEquals(HttpStatusCode.BadRequest, requestAs(path, RECIPIENT, bad, HttpMethod.Patch).status)
                }
                val results =
                    coroutineScope {
                        val names = listOf("Волна", "Орбита")
                        val requests =
                            names.map {
                                async {
                                    val change = obj("name" to it, "expectedVersion" to "1")
                                    requestAs(path, RECIPIENT, change, HttpMethod.Patch).status
                                }
                            }
                        requests.map { it.await() }
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), results.toSet())
                val current = ok("$C/clients/$id/onboarding", RECIPIENT)
                assertEquals("2", current.string("nameVersion"))
                assertEquals("1", current.string("limitVersion"))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM client_commands WHERE result_type='client_profile'"),
                )
            }
        }

    @Test
    fun `stage owner can open the only published working club from the signed catalogue`() =
        database { source ->
            val fixture = prepare(source)
            val publication = guestPublication("OPEN", fixture.other, fixture.club, null, null, "stage", "stage")
            withGuestApp(source, fixture, publication = publication) {
                val directory = ok(ENTRY, OWNER)
                assertEquals("true", directory.string("canBrowseCatalogue"))
                val club = directory.clubIds().single()
                assertEquals(fixture.club, club)
                assertEquals(club, ok("$HOME?club=$club", OWNER).string("clubId"))
                assertEquals(club, ok("$HOME?club=$club", FOREIGN).string("clubId"))
                val profile = ok("$C/clubs/$club/profile", SECOND_MANAGER)
                assertEquals("https://t.me/synthetic_bot?startapp=gc_$club", profile.string("guestLink"))
                assertNull(ok("$C/clubs/${fixture.other}/profile", RECIPIENT)["guestLink"])
                assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/$club/profile", FOREIGN).status)
                assertEquals(HttpStatusCode.Unauthorized, client.get("$HOME?club=$club").status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$HOME?club=${fixture.other}", OWNER).status)
            }
        }

    @Test
    fun `signed hall plan stays bound to its published club and saved revision`() =
        database { source ->
            val fixture = prepare(source)
            val hall = source.scalar("SELECT id FROM halls WHERE club_id=${fixture.club}")
            val revision = source.scalar("SELECT layout_revision FROM halls WHERE id=$hall")
            val image = Base64.getDecoder().decode(PLAN_PNG)
            val sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(image))
            source.connection.use { connection ->
                connection
                    .prepareStatement(
                        "INSERT INTO hall_plans(hall_id,bytes,content_type,sha256,size_bytes) VALUES (?,?,'image/png',?,?)",
                    ).use { insert ->
                        insert.setLong(1, hall.toLong())
                        insert.setBytes(2, image)
                        insert.setString(3, sha256)
                        insert.setInt(4, image.size)
                        insert.executeUpdate()
                    }
            }
            val publication = GuestPublication(setOf(fixture.club.toLong(), fixture.other.toLong()))
            withGuestApp(source, fixture, publication = publication) {
                val plan = "/halls/$hall/plan"
                val original = "$HOME/clubs/${fixture.club}$plan"
                val query = "revision=$revision&sha256=$sha256"
                assertEquals(HttpStatusCode.Unauthorized, client.get("$original?$query").status)
                val response = requestAs("$original?$query", CABINET_GUEST)
                assertEquals(HttpStatusCode.OK, response.status)
                assertContentEquals(image, response.bodyAsBytes())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$HOME/clubs/${fixture.other}$plan?$query", CABINET_GUEST).status,
                )
                val staleRevision = revision.toLong() + 1
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$original?revision=$staleRevision&sha256=$sha256", CABINET_GUEST).status,
                )
            }
        }

    @Test
    fun `signed catalogue spans clients while the direct link and network remain scoped`() =
        database { source ->
            val first = prepare(source)
            val second = prepare(source, customer = 998207, eventId = 8901)
            val clientId = source.scalar("SELECT client_id FROM client_working_clubs WHERE club_id=${first.club}")
            val publication = GuestPublication(setOf(first.club.toLong(), first.other.toLong(), second.club.toLong()))
            withGuestApp(source, first, publication = publication) {
                assertEquals(HttpStatusCode.Unauthorized, client.get(ENTRY).status)
                assertEquals(setOf(first.club, first.other, second.club), ok(ENTRY, CABINET_GUEST).clubIds())
                assertEquals(setOf(first.club, first.other), ok("$ENTRY?network=$clientId", FOREIGN).clubIds())
                assertEquals(first.club, ok("$HOME?club=${first.club}", FOREIGN).string("clubId"))
                assertEquals(second.club, ok("$HOME?club=${second.club}", FOREIGN).string("clubId"))
                assertEquals(HttpStatusCode.NotFound, requestAs("$HOME?club=${second.other}", CABINET_GUEST).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$HOME/clubs/${second.club}/nights/${first.night}", CABINET_GUEST).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-club-music/${second.other}", CABINET_GUEST).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-cabinet-invitations/clubs/${second.other}", CABINET_GUEST).status,
                )
            }
            val brandedClubs = setOf(first.club.toLong(), second.club.toLong())
            val bound = publication.copy(audience = ClientAudience.Client(clientId.toLong(), brandedClubs))
            withGuestApp(source, first, publication = bound) {
                val directory = ok(ENTRY, CABINET_GUEST)
                assertEquals("false", directory.string("canBrowseCatalogue"))
                assertEquals(setOf(first.club), directory.clubIds())
                assertEquals(HttpStatusCode.NotFound, requestAs("$HOME?club=${first.other}", CABINET_GUEST).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$HOME?club=${second.club}", CABINET_GUEST).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-club-music/${second.club}", CABINET_GUEST).status,
                )
                val support = "/api/guest-club-support/${second.club}/tickets/my"
                assertEquals(HttpStatusCode.NotFound, requestAs(support, CABINET_GUEST).status)
            }
            val secondClient = source.scalar("SELECT client_id FROM client_working_clubs WHERE club_id=${second.club}")
            val secondBrand = publication.copy(audience = ClientAudience.Client(secondClient.toLong(), brandedClubs))
            withGuestApp(source, first, publication = secondBrand) {
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-cabinet-support/tickets/my", CABINET_GUEST).status,
                )
                val support = "/api/guest-club-support/${second.club}/tickets/my"
                assertEquals(HttpStatusCode.OK, requestAs(support, CABINET_GUEST).status)
            }
        }

    @Test
    fun `ticket responses and direct IDs stay in the selected club for the same signed guest`() =
        database { source ->
            val fixture = prepare(source)
            val second = prepare(source, customer = 998208, eventId = 8901)
            val publication = GuestPublication(setOf(fixture.club.toLong(), second.club.toLong()))
            withGuestApp(source, fixture, publication = publication) {
                val guest = CABINET_GUEST
                ok("$HOME?club=${fixture.club}", guest)
                ok("$HOME?club=${second.club}", guest)
                val rootA = "/api/guest-club-support/${fixture.club}/tickets"
                val rootB = "/api/guest-club-support/${second.club}/tickets"
                val payload =
                    JsonObject(
                        obj("topic" to "booking", "text" to "Test question") +
                            ("clubId" to JsonPrimitive(fixture.club.toLong())),
                    )
                val roster = "$C/clubs/${fixture.club}/managers"
                val assignment =
                    ok(
                        roster,
                        SECOND_MANAGER,
                    ).getValue("assignments").jsonArray.single().jsonObject.string("id")
                for (permission in listOf("support.view", "support.reply", "support.status.manage")) {
                    ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), assignment, permission))
                }
                assertEquals(HttpStatusCode.Created, requestAs(rootA, guest, payload).status)
                val created = source.scalar("SELECT id FROM tickets")
                assertEquals(HttpStatusCode.OK, requestAs("$rootA/my/$created", guest).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$rootB/my/$created", guest).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$rootB/$created/messages",
                        guest,
                        obj(
                            "text" to "Cross-club",
                        ),
                    ).status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(rootB, guest, payload).status)
                assertEquals(
                    HttpStatusCode.OK,
                    requestAs("/api/guest-cabinet-support/tickets/my/$created", guest).status,
                )
            }
        }

    @Test
    fun `independent accounts compete for one table and holds do not leak across clubs`() =
        database { source ->
            val first = prepare(source)
            val second = prepare(source, customer = 998209, eventId = 8901)
            val publication = GuestPublication(setOf(first.club.toLong(), second.club.toLong()))
            withGuestApp(source, first, publication = publication) {
                val root = "$HOME/clubs/${first.club}"
                val secondRoot = "$HOME/clubs/${second.club}"
                val signedGuests = listOf(CABINET_GUEST, FOREIGN)
                val body = obj("nightId" to first.night, "tableId" to first.table)
                val responses =
                    coroutineScope {
                        signedGuests
                            .map { guest ->
                                async { requestAs("$root/holds", guest, body, key = UUID.randomUUID().toString()) }
                            }.map { it.await() }
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), responses.map { it.status }.toSet())
                val winner = signedGuests[responses.indexOfFirst { it.status == HttpStatusCode.OK }]
                val stranger = signedGuests.first { it != winner }
                val winningResponse = responses.single { it.status == HttpStatusCode.OK }
                val wonHold = Json.parseToJsonElement(winningResponse.bodyAsText()).jsonObject
                val key = UUID.randomUUID().toString()
                val hold =
                    ok(
                        "$secondRoot/holds",
                        winner,
                        obj("nightId" to second.night, "tableId" to second.table),
                        key = key,
                    )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(
                        "$root/holds",
                        winner,
                        obj(
                            "nightId" to first.night,
                            "tableId" to first.otherTable,
                        ),
                        key = UUID.randomUUID().toString(),
                    ).status,
                )
                val competingConfirmations =
                    coroutineScope {
                        signedGuests
                            .map { guest ->
                                async { requestAs("$root/bookings", guest, confirmation(first, wonHold, 2)) }
                            }.map { it.await().status }
                    }
                assertEquals(HttpStatusCode.OK, competingConfirmations[signedGuests.indexOf(winner)])
                assertEquals(HttpStatusCode.Conflict, competingConfirmations[signedGuests.indexOf(stranger)])
                val booking = ok("$secondRoot/bookings", winner, confirmation(second, hold, 2), key = key)
                val replay =
                    client.get("$root/booking-result") {
                        header("X-Telegram-Init-Data", signed(winner))
                        header("Idempotency-Key", key)
                    }
                assertEquals(HttpStatusCode.NotFound, replay.status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$root/bookings/${booking.string("id")}/cancel", winner, obj()).status,
                )
                assertEquals(1, ok("$HOME?club=${first.club}", winner)["bookings"]!!.jsonArray.size)
                assertTrue(ok("$HOME?club=${first.club}", stranger)["bookings"]!!.jsonArray.isEmpty())
                assertTrue(ok("$HOME?club=${second.club}", stranger)["bookings"]!!.jsonArray.isEmpty())
            }
        }

    private fun JsonObject.clubIds(): Set<String> =
        getValue("clubs").jsonArray.map { it.jsonObject.string("id") }.toSet()
}

@Tag("it")
class GuestCatalogueRoutesPostgresIT : GuestCatalogueRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
