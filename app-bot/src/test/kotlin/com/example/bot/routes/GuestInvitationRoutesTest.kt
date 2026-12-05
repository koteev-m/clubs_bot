package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.webapp.TEST_BOT_TOKEN
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

open class GuestInvitationRoutesTest : ClientManagerRoutesFixture() {
    @Test
    fun `rotated link binds once and name or QR admission creates one visit`() =
        database { source ->
            val fixture = prepare(source)
            withInvites(source, fixture) { routes ->
                val issued = create(routes.staff, SECOND_MANAGER)
                val oldLink = issued.link()
                assertEquals(fixture.end.toString(), issued.card().string("expiresAt"))
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.staff, FOREIGN, issueBody()).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.otherGuest + "/resolve", GUEST, oldLink).status)

                val id = issued.card().string("id")
                val rotated = ok(routes.staff + "/$id/reissue", SECOND_MANAGER, obj())
                val link = rotated.link()
                assertNotEquals(oldLink, link)
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.guest + "/resolve", GUEST, oldLink).status)
                assertEquals("ISSUED", ok(routes.guest + "/resolve", GUEST, link).string("status"))
                val accepted = ok(routes.guest + "/accept", GUEST, link)
                assertEquals("ACCEPTED", accepted.string("status"))
                assertEquals(accepted, ok(routes.guest + "/accept", GUEST, link))
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.guest + "/accept", FOREIGN, link).status)
                assertTrue(ok(routes.guest, FOREIGN).invitations().isEmpty())
                assertEquals(id, ok(routes.guest, GUEST).invitations().single().string("id"))

                val searched = ok(routes.staff + "/search", SECOND_MANAGER, obj("query" to "ивано"))
                assertEquals(id, searched.invitations().single().string("id"))
                val used = ok(routes.staff + "/$id/admit", SECOND_MANAGER, obj())
                assertEquals("USED", used.string("status"))
                assertEquals(used, ok(routes.staff + "/scan", SECOND_MANAGER, obj("token" to accepted.string("qr"))))
                val another = create(routes.staff, SECOND_MANAGER)
                val second = ok(routes.guest + "/accept", GUEST, another.link())
                assertEquals(
                    "USED",
                    ok(routes.staff + "/scan", SECOND_MANAGER, obj("token" to second.string("qr"))).string("status"),
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits"))
                assertEquals("GUEST_LIST_ENTRY", source.scalar("SELECT entry_type FROM club_visits"))
                assertEquals(
                    "2",
                    source.scalar("SELECT COUNT(*) FROM guest_personal_invitation_audit WHERE action='admit'"),
                )
                assertFalse(ok(routes.guest, GUEST).invitations().any { "qr" in it })
            }
        }

    @Test
    fun `assigned promoter issues a personal invitation and Telegram delivery requires a separate grant`() =
        database { source ->
            val fixture = prepare(source)
            withApp(source) {
                claim(invite("$C/clubs/${fixture.club}/managers", SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
            }
            val sent = mutableListOf<Long>()
            withInvites(
                source,
                fixture,
                GuestInvitationTelegramDelivery { recipient, _ ->
                    sent.add(recipient)
                    "delivered"
                },
            ) { routes ->
                val promoter = ok(routes.staff, THIRD_MANAGER)
                assertEquals("true", promoter.string("canIssue"))
                assertEquals("false", promoter.string("canDeliver"))
                assertEquals("false", promoter.string("canAdmit"))
                val foreignStaff = routes.staff.substringBeforeLast('/') + "/${fixture.other}"
                assertEquals(HttpStatusCode.NotFound, requestAs(foreignStaff, THIRD_MANAGER, issueBody()).status)

                val issued = create(routes.staff, THIRD_MANAGER)
                assertTrue(ok(routes.guest, GUEST).invitations().isEmpty())
                val accepted = ok(routes.guest + "/accept", GUEST, issued.link())
                assertEquals("ACCEPTED", accepted.string("status"))
                assertTrue(accepted.string("qr").startsWith("gc-invite:"))
                assertEquals(accepted, ok(routes.guest, GUEST).invitations().single())
                assertTrue(ok(routes.guest, FOREIGN).invitations().isEmpty())

                val telegram =
                    JsonObject(
                        issueBody() + ("sendTelegram" to JsonPrimitive(true)) +
                            ("recipientTelegramId" to JsonPrimitive(GUEST.toString())) +
                            ("recipientConsented" to JsonPrimitive(true)),
                    )
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.staff, THIRD_MANAGER, telegram).status)
                assertTrue(sent.isEmpty())
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_personal_invitations"))

                source.exec(
                    "INSERT INTO client_club_guest_program_access(assignment_id,permission_code) " +
                        "SELECT id,'invitations.deliver' FROM client_role_assignments " +
                        "WHERE club_id=${fixture.club} AND role_code='PROMOTER'",
                )
                assertEquals("true", ok(routes.staff, THIRD_MANAGER).string("canDeliver"))
                assertEquals("delivered", create(routes.staff, THIRD_MANAGER, telegram).string("delivery"))
                assertEquals(listOf(GUEST), sent)
                val managerInvite = create(routes.staff, SECOND_MANAGER)
                source.exec(
                    "INSERT INTO client_club_guest_program_access(assignment_id,permission_code) " +
                        "SELECT id,'invitations.checkin' FROM client_role_assignments " +
                        "WHERE club_id=${fixture.club} AND role_code='PROMOTER'",
                )
                val scoped = routes.staff + "?scope=promoter"
                val scopedView = ok(scoped, THIRD_MANAGER)
                assertEquals("false", scopedView.string("canDeliver"))
                assertEquals("false", scopedView.string("canAdmit"))
                assertEquals(2, scopedView.invitations().size)
                assertEquals(3, ok(routes.staff, THIRD_MANAGER).invitations().size)
                assertEquals(HttpStatusCode.NotFound, requestAs(scoped, SECOND_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(scoped, THIRD_MANAGER, telegram).status)
                val otherRevoke = routes.staff + "/${managerInvite.card().string("id")}/revoke?scope=promoter"
                assertEquals(HttpStatusCode.NotFound, requestAs(otherRevoke, THIRD_MANAGER, obj()).status)
            }
        }

    @Test
    fun `Telegram delivery requires granted permission and an existing consented recipient`() =
        database { source ->
            val fixture = prepare(source)
            val sent = mutableListOf<Pair<Long, String>>()
            withInvites(
                source,
                fixture,
                GuestInvitationTelegramDelivery { recipient, link ->
                    sent.add(recipient to link)
                    "delivered"
                },
            ) { routes ->
                ok(routes.guest, GUEST)
                val request =
                    JsonObject(
                        issueBody() + ("sendTelegram" to JsonPrimitive(true)) +
                            ("recipientTelegramId" to JsonPrimitive(GUEST.toString())) +
                            ("recipientConsented" to JsonPrimitive(true)),
                    )
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.staff, SECOND_MANAGER, request).status)
                source.exec(
                    "INSERT INTO client_club_guest_program_access(assignment_id,permission_code) " +
                        "SELECT id,'invitations.deliver' FROM client_role_assignments " +
                        "WHERE club_id=${fixture.club} AND role_code='CLUB_MANAGER'",
                )
                val unconsented = JsonObject(request + ("recipientConsented" to JsonPrimitive(false)))
                assertEquals(HttpStatusCode.BadRequest, requestAs(routes.staff, SECOND_MANAGER, unconsented).status)
                val commandKey = UUID.randomUUID().toString()
                val issued = create(routes.staff, SECOND_MANAGER, request, commandKey)
                assertEquals("delivered", issued.string("delivery"))
                assertEquals(issued, create(routes.staff, SECOND_MANAGER, request, commandKey))
                assertEquals(listOf(GUEST to issued.string("link")), sent)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(routes.guest + "/resolve", FOREIGN, issued.link()).status,
                )
                val earlier = fixture.end.minusSeconds(120).toString()
                val rotated =
                    ok(
                        routes.staff + "/${issued.card().string("id")}/reissue",
                        SECOND_MANAGER,
                        obj("earlierExpiry" to earlier),
                    )
                assertEquals(earlier, rotated.card().string("expiresAt"))
                val sameDeadline = ok(routes.staff + "/${issued.card().string("id")}/reissue", SECOND_MANAGER, obj())
                assertEquals(earlier, sameDeadline.card().string("expiresAt"))
                assertEquals(
                    "REVOKED",
                    ok(routes.staff + "/${rotated.card().string("id")}/revoke", SECOND_MANAGER, obj()).string("status"),
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(routes.guest + "/accept", GUEST, sameDeadline.link()).status,
                )
            }
        }

    @Test
    fun `issuance and rotation replay one receipt and reject changed or superseded commands`() =
        database { source ->
            val fixture = prepare(source)
            withInvites(source, fixture) { routes ->
                val issueKey = UUID.randomUUID().toString()
                val issued = create(routes.staff, SECOND_MANAGER, key = issueKey)
                assertEquals(issued, create(routes.staff, SECOND_MANAGER, key = issueKey))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_personal_invitations"))
                val changed = JsonObject(issueBody() + ("name" to JsonPrimitive("Другая запись")))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(routes.staff, SECOND_MANAGER, changed, key = issueKey).status,
                )
                val rotateKey = UUID.randomUUID().toString()
                val route = routes.staff + "/${issued.card().string("id")}/reissue"
                val rotated = ok(route, SECOND_MANAGER, obj(), key = rotateKey)
                assertEquals(rotated, ok(route, SECOND_MANAGER, obj(), key = rotateKey))
                assertNotEquals(issued.link(), rotated.link())
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(routes.staff, SECOND_MANAGER, issueBody(), key = issueKey).status,
                )
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_personal_invitation_receipts"))
            }
        }

    @Test
    fun `a void is visible and a stale scan never restores attendance`() =
        database { source ->
            val fixture = prepare(source)
            withInvites(source, fixture) { routes ->
                val issued = create(routes.staff, SECOND_MANAGER)
                val invite = ok(routes.guest + "/accept", GUEST, issued.link())
                val staffInvite = routes.staff + "/${invite.string("id")}"
                val qr = obj("token" to invite.string("qr"))
                assertEquals("USED", ok(routes.staff + "/scan", SECOND_MANAGER, qr).string("status"))
                val visitId = source.scalar("SELECT id FROM club_visits")
                val correction = "/api/guest-program/staff/clubs/${fixture.club}/visits/$visitId/correction"
                val adjusted =
                    obj(
                        "version" to "1",
                        "action" to "adjust",
                        "reason" to "Уточнили время",
                        "arrivedAt" to fixture.end.minusSeconds(3650).toString(),
                    )
                ok(correction, SECOND_MANAGER, adjusted)
                assertEquals("USED", ok(routes.guest, GUEST).invitations().single().string("status"))
                val void = obj("version" to "2", "action" to "void", "reason" to "Ошибочная отметка")
                ok(correction, SECOND_MANAGER, void)
                val corrected = ok(routes.guest, GUEST).invitations().single()
                assertEquals("CORRECTED", corrected.string("status"))
                assertFalse("qr" in corrected)
                assertEquals("CORRECTED", ok(routes.staff + "/scan", SECOND_MANAGER, qr).string("status"))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM club_visits WHERE guest_admission_voided_at IS NOT NULL"),
                )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(staffInvite + "/readmit", SECOND_MANAGER, obj("expectedVersion" to "1")).status,
                )
                val fresh = obj("expectedVersion" to "3")
                val used = ok(staffInvite + "/readmit", SECOND_MANAGER, fresh)
                assertEquals("USED", used.string("status"))
                assertEquals(used, ok(staffInvite + "/readmit", SECOND_MANAGER, fresh))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM club_visits WHERE guest_admission_voided_at IS NULL"),
                )
                assertEquals(
                    "2",
                    source.scalar("SELECT COUNT(*) FROM guest_personal_invitation_audit WHERE action='admit'"),
                )
                val voidAgain = obj("version" to "4", "action" to "void", "reason" to "Дублирующая отметка")
                ok(correction, SECOND_MANAGER, voidAgain)
                val rotated = ok(staffInvite + "/reissue", SECOND_MANAGER, obj())
                assertEquals("ACCEPTED", rotated.card().string("status"))
                assertEquals(HttpStatusCode.NotFound, requestAs(routes.staff + "/scan", SECOND_MANAGER, qr).status)
            }
        }

    private suspend fun ApplicationTestBuilder.create(
        path: String,
        user: Long,
        body: JsonObject = issueBody(),
        key: String = UUID.randomUUID().toString(),
    ): JsonObject {
        val response = requestAs(path, user, body, key = key)
        val text = response.bodyAsText()
        assertEquals(HttpStatusCode.Created, response.status, text)
        return Json.parseToJsonElement(text).jsonObject
    }

    private fun issueBody() = obj("nightId" to "8802", "name" to "Анна Иванова", "conditions" to "Вход по имени")

    private fun JsonObject.card() = getValue("invitation").jsonObject

    private fun JsonObject.link() = obj("token" to string("link").substringAfterLast("_i_"))

    private fun JsonObject.invitations() = getValue("invitations").jsonArray.map { it.jsonObject }

    private fun prepare(source: DataSource): Fixture {
        lateinit var result: Fixture
        withApp(source) {
            val (club, other) = business(source)
            val roster = "$C/clubs/$club/managers"
            claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
            val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
            val zone = source.scalar("SELECT timezone FROM clubs WHERE id=$club")
            val now = Instant.now().truncatedTo(ChronoUnit.SECONDS)
            val start = now.minusSeconds(120)
            val end = now.plusSeconds(3600)
            val date = start.atZone(ZoneId.of(zone)).toLocalDate()
            source.exec(
                "INSERT INTO events(id,club_id,start_at,end_at) VALUES (8801,$club,'$start','$end')",
                "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone," +
                    "start_at,end_at,source,status,created_at,updated_at) VALUES (8802,$client,$club,'$date','$zone'," +
                    "'$start','$end','EXCEPTION','SCHEDULED','$start','$start')",
                "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                    "legacy_start_at,legacy_end_at) VALUES ($club,8802,8801,'$start','$end')",
                "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,8802,8801)",
            )
            result = Fixture(club, other, end)
        }
        return result
    }

    private fun withInvites(
        source: DataSource,
        fixture: Fixture,
        delivery: GuestInvitationTelegramDelivery? = null,
        block: suspend ApplicationTestBuilder.(Routes) -> Unit,
    ) = testApplication {
        application {
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            val clock = Clock.systemUTC()
            val authority = GuestProgramAuthority(source, clock)
            val cabinet =
                GuestCabinetRepository(
                    source,
                    fixture.club.toLong(),
                    clock,
                    PhoneCipher("disposable invitation fixture"),
                )
            guestProgramRoutes(authority) { TEST_BOT_TOKEN }
            guestInvitationRoutes(
                GuestInvitationRepository(source, authority, clock),
                cabinet,
                "synthetic_bot",
                delivery,
            ) {
                TEST_BOT_TOKEN
            }
        }
        val root = "/api/guest-cabinet-invitations"
        block(
            Routes("$root/clubs/${fixture.club}", "$root/staff/clubs/${fixture.club}", "$root/clubs/${fixture.other}"),
        )
    }

    private fun DataSource.exec(vararg statements: String) {
        connection.use { sql ->
            sql.createStatement().use { command -> statements.forEach { command.executeUpdate(it) } }
        }
    }

    private data class Fixture(
        val club: String,
        val other: String,
        val end: Instant,
    )

    private data class Routes(
        val guest: String,
        val staff: String,
        val otherGuest: String,
    )

    private companion object {
        const val GUEST = 998112L
    }
}

@Tag("it")
class GuestInvitationRoutesPostgresIT : GuestInvitationRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
