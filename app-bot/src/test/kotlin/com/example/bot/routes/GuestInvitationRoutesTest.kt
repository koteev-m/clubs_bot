package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.ClientWorkSessions
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installClientContextAuth
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.webapp.TEST_BOT_TOKEN
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

open class GuestInvitationRoutesTest : ClubNightDeskFixture() {
    @Test
    fun `entrance manager searches current club and concurrent arrival records attendance only`() =
        database { source ->
            lateinit var desk: DeskFixture
            lateinit var booking: String
            withApp(source) {
                desk = setup(source, openShift = false)
                claim(invite("$C/clubs/${desk.club}/managers", SECOND_MANAGER, "ENTRANCE_MANAGER"), ENTRANCE_MANAGER)
                assertEquals(
                    "ENTRANCE_MANAGER",
                    ok("$C/clubs/${desk.club}/profile", ENTRANCE_MANAGER).string("businessRole"),
                )
                val created =
                    ok(
                        desk.path,
                        THIRD_MANAGER,
                        JsonObject(
                            obj("action" to "create_booking", "nightId" to desk.night, "tableId" to desk.table) +
                                obj("guestName" to "Анна Иванова", "bookingDepositMinor" to "0") +
                                ("guests" to JsonPrimitive(2)),
                        ),
                    )
                booking = created.string("bookingId")
            }
            val fixture = Fixture(desk.club, desk.other, Instant.now().plusSeconds(3600))
            source.exec(
                "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES (${desk.club},8802,8801)",
            )
            withInvites(source, fixture) { routes ->
                val issued = create(routes.staff, SECOND_MANAGER)
                val accepted = ok(routes.guest + "/accept", GUEST, issued.link())
                val guest = source.scalar("SELECT id FROM users WHERE telegram_user_id=$GUEST")
                source.exec("UPDATE bookings SET guest_user_id=$guest WHERE id='$booking'")
                val entrance = routes.staff + "/entrance"
                val other = routes.staff.substringBeforeLast('/') + "/${desk.other}/entrance"
                assertEquals(desk.night, ok(entrance, ENTRANCE_MANAGER).getValue("night").jsonObject.string("id"))
                for (user in listOf(SECOND_MANAGER, THIRD_MANAGER, FOREIGN)) {
                    assertEquals(HttpStatusCode.NotFound, requestAs(entrance, user).status)
                }
                assertEquals(HttpStatusCode.NotFound, requestAs(other, ENTRANCE_MANAGER).status)
                val search = obj("nightId" to desk.night, "query" to "№ 1")
                val hit = ok(entrance + "/search", ENTRANCE_MANAGER, search).bookings().single()
                assertEquals(booking, hit.string("id"))
                assertEquals(
                    hit,
                    ok(
                        entrance + "/search",
                        ENTRANCE_MANAGER,
                        obj(
                            "nightId" to desk.night,
                            "query" to "иванова",
                        ),
                    ).bookings().single(),
                )
                val entranceFields = setOf("id", "name", "table", "hall", "promoter", "updatedAt", "attendanceVersion")
                assertEquals(entranceFields + setOf("arrived", "canAdmit"), hit.keys)
                val promoter = source.scalar("SELECT id FROM users WHERE telegram_user_id=$THIRD_MANAGER")
                source.exec(
                    "UPDATE bookings SET booking_channel='PROMOTER',promoter_user_id=$promoter WHERE id='$booking'",
                )
                val arrival = obj("nightId" to desk.night, "expectedUpdatedAt" to hit.string("updatedAt"))
                val path = "$entrance/bookings/$booking/arrive"
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(
                        path,
                        ENTRANCE_MANAGER,
                        JsonObject(
                            arrival + obj("nightId" to "99999"),
                        ),
                    ).status,
                )
                val (first, replay) =
                    coroutineScope {
                        val one = async { ok(path, ENTRANCE_MANAGER, arrival) }
                        val two = async { ok(path, ENTRANCE_MANAGER, arrival) }
                        one.await() to two.await()
                    }
                assertEquals(first, replay)
                assertEquals("true", first.string("arrived"))
                assertEquals(first, ok(entrance + "/search", ENTRANCE_MANAGER, search).bookings().single())
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM checkins WHERE subject_type='BOOKING'"))
                assertEquals("BOOKED", source.scalar("SELECT status FROM bookings WHERE id='$booking'"))
                assertEquals("PROMOTER", source.scalar("SELECT booking_channel FROM bookings WHERE id='$booking'"))
                assertEquals(promoter, source.scalar("SELECT promoter_user_id FROM bookings WHERE id='$booking'"))
                assertTrue(first.string("arrivedAt").isNotBlank())
                val qr = obj("nightId" to desk.night, "token" to accepted.string("qr"))
                val linked = ok(entrance + "/scan", ENTRANCE_MANAGER, qr)
                assertEquals("true", linked.string("already"))
                assertEquals(first.string("arrivedAt"), linked.card().string("arrivedAt"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits WHERE entry_type='BOOKING'"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM table_sessions"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM payments"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM table_deposit_operations"))
                source.exec(
                    "UPDATE client_role_assignments SET expires_at=CURRENT_TIMESTAMP WHERE role_code='ENTRANCE_MANAGER'",
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(path, ENTRANCE_MANAGER, arrival).status)
            }
        }

    @Test
    fun `entrance scan validates and registers once while same names remain distinct`() =
        database { source ->
            val fixture = prepare(source)
            withApp(source) {
                claim(invite("$C/clubs/${fixture.club}/managers", SECOND_MANAGER, "ENTRANCE_MANAGER"), ENTRANCE_MANAGER)
            }
            withInvites(source, fixture) { routes ->
                val entrance = routes.staff + "/entrance"
                val original = create(routes.staff, SECOND_MANAGER)
                val id = original.card().string("id")
                val initial =
                    ok(entrance + "/search", ENTRANCE_MANAGER, obj("nightId" to "8802", "query" to "Иванова"))
                        .invitations()
                        .single()
                val command = obj("nightId" to "8802", "expectedUpdatedAt" to initial.string("updatedAt"))
                val path = "$entrance/invitations/$id/arrive"
                val rotated = ok(routes.staff + "/$id/reissue", SECOND_MANAGER, obj())
                assertEquals(HttpStatusCode.Conflict, requestAs(path, ENTRANCE_MANAGER, command).status)
                val accepted = ok(routes.guest + "/accept", GUEST, rotated.link())
                val qr = obj("nightId" to "8802", "token" to accepted.string("qr"))
                val namesake = create(routes.staff, SECOND_MANAGER)
                val namesakeId = namesake.card().string("id")
                val lookup = obj("nightId" to "8802", "query" to "Анна Иванова")
                val matches = ok(entrance + "/search", ENTRANCE_MANAGER, lookup).invitations()
                assertEquals(setOf(id, namesakeId), matches.map { it.string("id") }.toSet())
                val scan = "$entrance/scan"
                val differentNight = JsonObject(qr + obj("nightId" to "8803"))
                assertEquals(HttpStatusCode.Conflict, requestAs(scan, ENTRANCE_MANAGER, differentNight).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(scan, THIRD_MANAGER, qr).status)
                val other = routes.staff.substringBeforeLast('/') + "/${fixture.other}/entrance/scan"
                assertEquals(HttpStatusCode.NotFound, requestAs(other, ENTRANCE_MANAGER, qr).status)
                val expired = create(routes.staff, SECOND_MANAGER)
                val expiredId = expired.card().string("id")
                val expiredQr = ok(routes.guest + "/accept", FOREIGN, expired.link()).string("qr")
                source.exec("UPDATE guest_personal_invitations SET expires_at=CURRENT_TIMESTAMP WHERE id='$expiredId'")
                val expiredScan = obj("nightId" to "8802", "token" to expiredQr)
                assertEquals(HttpStatusCode.Conflict, requestAs(scan, ENTRANCE_MANAGER, expiredScan).status)
                val namesakeQr = ok(routes.guest + "/accept", FOREIGN, namesake.link()).string("qr")
                val invalid = obj("nightId" to "8802", "token" to namesakeQr)
                ok(routes.staff + "/$namesakeId/revoke", SECOND_MANAGER, obj())
                assertEquals(HttpStatusCode.Conflict, requestAs(scan, ENTRANCE_MANAGER, invalid).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_visits"))
                val responses =
                    coroutineScope {
                        val a = async { ok(scan, ENTRANCE_MANAGER, qr) }
                        val b = async { ok(scan, ENTRANCE_MANAGER, qr) }
                        listOf(a.await(), b.await())
                    }
                assertEquals(setOf("true", "false"), responses.map { it.string("already") }.toSet())
                val arrival = responses.map { it.card() }.distinct().single()
                assertEquals(id, arrival.string("id"))
                assertEquals("USED", arrival.string("status"))
                assertTrue(arrival.string("arrivedAt").isNotBlank())
                assertEquals(arrival, ok(scan, ENTRANCE_MANAGER, qr).card())
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_visits WHERE entry_type='GUEST_LIST_ENTRY'"))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM guest_personal_invitation_audit WHERE action='admit'"),
                )
                assertEquals(
                    "QR",
                    source.scalar("SELECT admission_method FROM guest_personal_invitations WHERE id='$id'"),
                )
                val visitId = source.scalar("SELECT id FROM club_visits")
                ok(
                    "/api/guest-program/staff/clubs/${fixture.club}/visits/$visitId/correction",
                    SECOND_MANAGER,
                    obj("version" to "1", "action" to "void", "reason" to "Duplicate attendance"),
                )
                assertEquals(HttpStatusCode.Conflict, requestAs(scan, ENTRANCE_MANAGER, qr).status)
                val search = obj("nightId" to "8802", "query" to "Иванова")
                val corrected =
                    ok(entrance + "/search", ENTRANCE_MANAGER, search).invitations().single { it.string("id") == id }
                assertEquals("CORRECTED", corrected.string("status"))
                val correctedArrival =
                    obj(
                        "nightId" to "8802",
                        "expectedUpdatedAt" to corrected.string("updatedAt"),
                        "expectedAttendanceVersion" to corrected.string("attendanceVersion"),
                        "expectedVersion" to corrected.string("readmitVersion"),
                    )
                assertEquals("USED", ok(path, ENTRANCE_MANAGER, correctedArrival).string("status"))
                val activeVisits =
                    source.scalar("SELECT COUNT(*) FROM club_visits WHERE guest_admission_voided_at IS NULL")
                assertEquals("1", activeVisits)
            }
        }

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
    fun `promoter reads discard a work session revoked after resolving the caller`() =
        database { source ->
            val fixture = prepare(source)
            withApp(source) {
                val user = THIRD_MANAGER
                claim(invite("$C/clubs/${fixture.club}/managers", SECOND_MANAGER, "PROMOTER"), user)
                val sessions = ClientWorkSessions(source)
                val at = Instant.now()
                val proof = UUID.randomUUID().toString()
                val cookie = checkNotNull(sessions.open(user, proof, at))
                val session = checkNotNull(sessions.use(cookie, user, active = false))
                val actor = OnboardingActor(user, "platform", workSession = session)
                val invitations = GuestInvitationRepository(source, GuestProgramAuthority(source, Clock.systemUTC()))
                val club = fixture.club.toLong()
                assertEquals("true", invitations.staff(actor, club, null, promoterOnly = true).string("canIssue"))
                sessions.end(cookie, user, proof, at)
                val failure =
                    assertFailsWith<OnboardingFailure> {
                        invitations.staff(actor, club, null, promoterOnly = true)
                    }
                assertEquals("unauthorized", failure.code)
            }
        }

    @Test
    fun `working session accepts only the personal invitation selector with fresh club authority`() =
        database { source ->
            val fixture = prepare(source)
            withApp(source) {
                claim(invite("$C/clubs/${fixture.club}/managers", SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
            }
            withInvites(source, fixture, sessions = true) { routes ->
                val staff = routes.staff
                val scope = "?scope=promoter"
                val personal = staff + scope
                val user = THIRD_MANAGER
                assertEquals(HttpStatusCode.Unauthorized, client.get(personal).status)
                assertEquals(HttpStatusCode.Unauthorized, requestAs("$personal&initData=invalid", user).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(personal, SECOND_MANAGER).status)
                val foreign = staff.substringBeforeLast('/') + "/${fixture.other}$scope"
                assertEquals(HttpStatusCode.NotFound, requestAs(foreign, user).status)
                val invalid =
                    listOf(
                        "$personal&scope=promoter",
                        "$personal&other=1",
                        "$staff?scope=club",
                        "$staff/entrance$scope",
                        "$C/context$scope",
                    )
                for (path in invalid) assertEquals(HttpStatusCode.BadRequest, requestAs(path, user).status)
                val manager = create(staff, SECOND_MANAGER)
                val issued = create(personal, user)
                val view = ok(personal, user)
                assertEquals("false", view.string("canDeliver"))
                assertEquals("false", view.string("canAdmit"))
                assertEquals(issued.card().string("id"), view.invitations().single().string("id"))
                assertEquals(1, ok("$staff/search$scope", user, obj("query" to "Анна")).invitations().size)
                val other = "$staff/${manager.card().string("id")}"
                assertEquals(HttpStatusCode.NotFound, requestAs("$other/revoke$scope", user, obj()).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$other/reissue$scope", user, obj()).status)
                val mine = "$staff/${issued.card().string("id")}"
                assertEquals(HttpStatusCode.BadRequest, requestAs("$mine/admit$scope", user, obj()).status)
                val replacement = ok("$mine/reissue$scope", user, obj())
                assertTrue(issued.link() != replacement.link())
                val replacementId = replacement.card().string("id")
                assertEquals("REVOKED", ok("$staff/$replacementId/revoke$scope", user, obj()).string("status"))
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

    private fun JsonObject.bookings() = getValue("bookings").jsonArray.map { it.jsonObject }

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
        sessions: Boolean = false,
        block: suspend ApplicationTestBuilder.(Routes) -> Unit,
    ) = testApplication {
        application {
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            val clock = Clock.systemUTC()
            if (sessions) {
                installClientContextAuth(
                    TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN },
                    workSessions = ClientWorkSessions(source, clock),
                )
            }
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
        const val ENTRANCE_MANAGER = 998113L
    }
}

@Tag("it")
class GuestInvitationRoutesPostgresIT : GuestInvitationRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
