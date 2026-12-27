package com.example.bot.routes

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
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Simulate the explicit preserved V123 policy in fixtures creating their club after migration. */
internal fun seedPreviousCalendar(
    source: DataSource,
    club: String,
) {
    source.connection.use { c ->
        c.prepareStatement("INSERT INTO promo_calendar(club_id,weekdays) VALUES (?,'1234567')").use {
            it.setLong(1, club.toLong())
            it.executeUpdate()
        }
    }
}

open class PromoCollectionsFixture : GuestListRegistrationFixture() {
    protected fun path(f: Fixture) = "$C/clubs/${f.club}/promo"

    protected suspend fun ApplicationTestBuilder.policy(
        f: Fixture,
        rule: String,
        team: String? = null,
        quota: String = "1",
    ): JsonObject {
        val v = ok(path(f), SECOND_MANAGER)
        val slot =
            if (team == null) {
                emptyList()
            } else {
                listOf(
                    JsonObject(obj("team" to team, "quota" to quota) + ("enabled" to JsonPrimitive(true))),
                )
            }
        return JsonObject(
            obj(
                "action" to "date",
                "revision" to v.string("revision"),
                "rule" to rule,
                "night" to f.night,
                "cutoff" to f.start.plusSeconds(3600).toString(),
                "until" to f.start.plusSeconds(7200).toString(),
                "conditions" to "Вход до двух",
            ) + ("slots" to JsonArray(slot)),
        )
    }

    protected suspend fun ApplicationTestBuilder.connect(f: Fixture): Pair<String, String> {
        val path = path(f)
        val head =
            ok(
                path,
                SECOND_MANAGER,
                obj(
                    "action" to "connect",
                    "revision" to "1",
                    "label" to "Ритм",
                    "recipient" to A.toString(),
                ),
            )
        val join = obj("action" to "join", "code" to head.string("joinLink").substringAfterLast('_'))
        assertEquals(HttpStatusCode.NotFound, requestAs(path, B, join).status)
        val preview = JsonObject(join + ("action" to JsonPrimitive("resolve")))
        assertEquals(HttpStatusCode.NotFound, requestAs(path, B, preview).status)
        assertEquals("false", ok(path, A, preview).string("joined"))
        ok(path, A, join)
        assertEquals("true", ok(path, A, preview).string("joined"))
        val team = ok(path, A)["teams"]!!.jsonArray.single().jsonObject
        val code = ok(path, A, obj("action" to "invite", "team" to team.string("id"), "recipient" to B.toString()))
        ok(path, B, obj("action" to "join", "code" to code.string("joinLink").substringAfterLast('_')))
        return team.string("id") to team.string("member")
    }

    protected suspend fun ApplicationTestBuilder.anotherTeam(f: Fixture): JsonObject {
        val p = path(f)
        val join =
            ok(
                p,
                SECOND_MANAGER,
                obj(
                    "action" to "connect",
                    "revision" to ok(p, SECOND_MANAGER).string("revision"),
                    "label" to "Вторая команда",
                    "recipient" to B.toString(),
                ),
            )
        ok(p, B, obj("action" to "join", "code" to join.string("joinLink").substringAfterLast('_')))
        return ok(p, B)["teams"]!!
            .jsonArray
            .single { it.jsonObject.string("name") == "Вторая команда" }
            .jsonObject
    }

    protected suspend fun ApplicationTestBuilder.allowEditor(
        path: String,
        team: String,
        enabled: Boolean,
    ) {
        val data = ok(path, SECOND_MANAGER)
        val editor = data["editors"]!!.jsonArray.single().jsonObject
        ok(
            path,
            SECOND_MANAGER,
            JsonObject(
                obj(
                    "action" to "editor",
                    "revision" to data.string("revision"),
                    "assignment" to editor.string("id"),
                    "version" to editor.string("version"),
                ) +
                    mapOf(
                        "enable" to JsonPrimitive(enabled),
                        "teams" to JsonArray(listOf(JsonPrimitive(team))),
                    ),
            ),
        )
    }

    protected fun collection(block: suspend ApplicationTestBuilder.(Fixture, DataSource) -> Unit) =
        database { source ->
            val f = prepare(source, currentNight = true)
            withGuestApp(source, f, guestTime = f.start.plusSeconds(180)) { block(f, source) }
        }
}

open class PromoCollectionsTest : PromoCollectionsFixture() {
    @Test
    fun `new club stays opt in and issued QR survives closing without reopening old links`() =
        database { source ->
            val f = prepare(source, currentNight = true)
            withGuestApp(source, f, guestTime = f.start.plusSeconds(180)) {
                val desk = path(f)
                val view = ok(desk, SECOND_MANAGER)
                assertEquals("false", view["focus"]!!.jsonObject.string("enabled"))
                assertEquals(HttpStatusCode.NotFound, requestAs(desk, NEW_GUEST).status)
                val change = policy(f, "OPEN")
                ok(desk, SECOND_MANAGER, change)
                assertEquals(HttpStatusCode.Conflict, requestAs(desk, SECOND_MANAGER, change).status)
                val list = establish(f, A, "Пятница")
                val link = open(list, A)
                val root = registrationRoot(f.club)
                val card = confirm(root, CABINET_GUEST, link)
                assertEquals(f.start.plusSeconds(7200).toString(), card.string("expiresAt"))
                ok(desk, SECOND_MANAGER, policy(f, "CLOSED"))
                assertEquals(card.string("qr"), confirm(root, CABINET_GUEST, link).string("qr"))
                ok(desk, SECOND_MANAGER, policy(f, "OPEN"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$root/confirm",
                        NEW_GUEST,
                        obj(
                            "token" to link,
                            "name" to NAME,
                        ),
                    ).status,
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
            }
        }

    @Test
    fun `shared quota serializes two sources and losing response replays one QR`() =
        database { source ->
            val f = prepare(source, currentNight = true)
            withGuestApp(source, f, guestTime = f.start.plusSeconds(180)) {
                val path = path(f)
                val (team, head) = connect(f)
                ok(path, SECOND_MANAGER, policy(f, "OPEN", team))
                val member =
                    ok(path, B)["teams"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("member")
                val cmd = obj("action" to "source", "member" to head, "night" to f.night)
                val shared = JsonObject(cmd + ("shared" to JsonPrimitive(true)))
                val key = UUID.randomUUID().toString()
                val link = ok(path, A, shared, key = key)
                assertEquals(link, ok(path, A, shared, key = key))
                assertEquals("Ритм", link.string("author"))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, B, shared).status)
                val second = ok(path, B, obj("action" to "source", "member" to member, "night" to f.night))
                val registrations = listOf(CABINET_GUEST to link, NEW_GUEST to second)
                val root = registrationRoot(f.club)
                val statuses =
                    coroutineScope {
                        registrations
                            .map { (guest, item) ->
                                async {
                                    requestAs(
                                        "$root/confirm",
                                        guest,
                                        obj(
                                            "token" to item.string("link").substringAfter("_s_"),
                                            "name" to NAME,
                                        ),
                                    ).status
                                }
                            }.awaitAll()
                    }
                assertEquals(listOf(200, 409), statuses.map { it.value }.sorted())
                val (winner, item) = registrations[statuses.indexOf(HttpStatusCode.OK)]
                val card = confirm(root, winner, item.string("link").substringAfter("_s_"))
                assertTrue(card.string("qr").startsWith("gc-invite:"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_list_entries"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
                assertEquals(
                    "1",
                    ok(path, A)["teams"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("used"),
                )
                assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/${f.club}/promoter", B).status)
            }
        }

    @Test
    fun batchRequiresPersonalAssignmentAndIsAtomic() =
        collection { f, source ->
            val path = path(f)
            val calendar = "$C/clubs/" + f.club + "/calendar"
            assertEquals("true", ok(calendar, SECOND_MANAGER).string("promoDesk"))
            val (team, head) = connect(f)
            val roster = "$C/clubs/" + f.club + "/managers"
            val promoter = "$C/clubs/" + f.club + "/promoter"
            val member =
                ok(path, B)["teams"]!!
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("member")

            suspend fun batch(grant: Boolean): JsonObject {
                val data = ok(path, SECOND_MANAGER)
                return JsonObject(
                    obj(
                        "action" to "batch",
                        "team" to team,
                        "revision" to data.string("revision"),
                        "roster" to data.string("roster"),
                    ) +
                        mapOf(
                            "confirmed" to JsonPrimitive(true),
                            "grant" to JsonPrimitive(grant),
                            "people" to JsonArray(listOf(head, member).map { JsonPrimitive(it) }),
                        ),
                )
            }
            ok(path, SECOND_MANAGER, obj("action" to "sales", "team" to team, "sales" to "ALL", "revision" to "2"))
            claim(invite(roster, SECOND_MANAGER, "PROMOTER"), A)
            assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER, batch(true)).status)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM promo_booking_grants"))
            claim(invite(roster, SECOND_MANAGER, "PROMOTER"), B)
            assertEquals("false", ok(promoter, B).string("canBook"))
            val grant = batch(true)
            assertEquals(HttpStatusCode.NotFound, requestAs(path, A, grant).status)
            val key = UUID.randomUUID().toString()
            repeat(2) { ok(path, SECOND_MANAGER, grant, key = key) }
            assertEquals("2", source.scalar("SELECT COUNT(*) FROM promo_booking_grants"))
            for (who in listOf(A, B)) assertEquals("true", ok(promoter, who).string("canBook"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM promo_slots"))
            val booking =
                JsonObject(
                    obj(
                        "action" to "promoter_create_booking",
                        "nightId" to f.night,
                        "tableId" to f.table,
                        "guestName" to NAME,
                        "member" to member,
                    ) +
                        mapOf("guests" to JsonPrimitive(2), "confirmed" to JsonPrimitive(true)),
                )
            val bookingKey = UUID.randomUUID().toString()
            val bookings = "$promoter/bookings"
            assertEquals(HttpStatusCode.NotFound, requestAs(bookings, A, booking).status)
            val first = ok(bookings, B, booking, key = bookingKey)
            assertEquals(first, ok(bookings, B, booking, key = bookingKey))
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM promo_booking_sources"))
            assertEquals(1, ok(promoter, B)["bookings"]!!.jsonArray.size)

            suspend fun automaticSource(): String {
                val desk = ok("$C/clubs/${f.club}/operations", THIRD_MANAGER)
                val row =
                    desk
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(ok(promoter, B).string("selfPromoterId"), row.string("promoterId"))
                return row.string("autoSourceAvailable")
            }
            assertEquals("true", automaticSource())
            for (scope in listOf("SHOW", "ALL")) {
                val revision = ok(path, SECOND_MANAGER).string("revision")
                ok(
                    path,
                    SECOND_MANAGER,
                    obj(
                        "action" to "sales",
                        "team" to team,
                        "sales" to scope,
                        "revision" to revision,
                    ),
                )
                val visible = scope == "ALL"
                assertEquals(if (visible) 1 else 0, ok(promoter, B)["bookings"]!!.jsonArray.size)
                if (!visible) {
                    assertEquals(
                        HttpStatusCode.NotFound,
                        requestAs(bookings, B, booking, key = bookingKey).status,
                    )
                }
            }
            ok(path, SECOND_MANAGER, batch(false))
            for (who in listOf(A, B)) assertEquals("false", ok(promoter, who).string("canBook"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM promo_booking_grants"))
            assertEquals("false", automaticSource())
            ok(path, SECOND_MANAGER, batch(true))
            assertEquals("true", automaticSource())
            ok(path, A, obj("action" to "remove", "team" to team, "member" to member))
            assertEquals("false", automaticSource())
            assertEquals("false", ok(promoter, B).string("canBook"))
            assertEquals("true", ok(promoter, A).string("canBook"))
            val (current, target) = assignment(roster, B)
            val independent =
                obj(
                    "action" to "delegate",
                    "expectedVersion" to current.string("version"),
                    "assignmentId" to target.string("id"),
                    "expectedAssignmentVersion" to target.string("version"),
                    "permission" to "client.club.promoter.booking",
                )
            ok(roster, SECOND_MANAGER, JsonObject(independent + ("confirmed" to JsonPrimitive(true))))
            assertEquals("true", ok(promoter, B).string("canBook"))
            assertEquals(0, ok(promoter, B)["bookings"]!!.jsonArray.size)
            assertEquals(HttpStatusCode.NotFound, requestAs(bookings, B, booking, key = bookingKey).status)
        }

    @Test
    fun namedReservationCannotBeForwardedOrChargedTwice() =
        collection { f, source ->
            val path = path(f)
            val (team, head) = connect(f)
            ok(path, SECOND_MANAGER, policy(f, "OPEN", team))
            val cmd = obj("action" to "source", "night" to f.night, "member" to head, "recipient" to B.toString())
            val first = ok(path, A, cmd)
            val root = registrationRoot(f.club)
            val token = first.string("link").substringAfter("_s_")
            assertEquals(HttpStatusCode.NotFound, requestAs("$root/preview", NEW_GUEST, obj("token" to token)).status)
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$root/confirm", NEW_GUEST, obj("token" to token, "name" to NAME)).status,
            )
            assertEquals(
                "1",
                ok(path, A)["teams"]!!
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("used"),
            )
            assertTrue(requestAs(path, A, cmd).status.value in 400..499)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
            val invitation = confirm(root, B, token)
            assertEquals(invitation.string("qr"), confirm(root, B, token).string("qr"))
            val report = ok(path, A)["teams"]!!.jsonArray.single().jsonObject
            assertEquals("1", report.string("used"))
            assertEquals("1", report["report"]!!.jsonObject.string("named"))
            ok(path, SECOND_MANAGER, obj("action" to "disconnect", "team" to team, "revision" to "3"))
            assertEquals(invitation.string("qr"), confirm(root, B, token).string("qr"))
            assertEquals(HttpStatusCode.NotFound, requestAs(path, A).status)
        }

    @Test
    fun theFirstConfirmedTeamSurvivesAChangeOfMembership() =
        collection { f, source ->
            val p = path(f)
            val (first, _) = connect(f)
            val member =
                ok(p, B)["teams"]!!
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("member")
            val second = anotherTeam(f)
            ok(p, SECOND_MANAGER, policy(f, "OPEN", first, "3"))
            ok(p, SECOND_MANAGER, policy(f, "OPEN", second.string("id"), "3"))

            suspend fun link(id: String): String {
                val value = ok(p, B, obj("action" to "source", "night" to f.night, "member" to id))
                return value.string("link").substringAfter("_s_")
            }
            val older = link(member)
            val newer = link(second.string("member"))
            val root = registrationRoot(f.club)
            ok("$root/preview", CABINET_GUEST, obj("token" to newer))
            val firstCard = confirm(root, CABINET_GUEST, older)
            assertEquals(firstCard.string("qr"), confirm(root, CABINET_GUEST, newer).string("qr"))
            ok(p, A, obj("action" to "remove", "team" to first, "member" to member))
            val retry = obj("token" to older, "name" to NAME)
            assertTrue(requestAs("$root/confirm", NEW_GUEST, retry).status.value in 400..499)
            assertEquals(firstCard.string("qr"), confirm(root, CABINET_GUEST, newer).string("qr"))
            confirm(root, NEW_GUEST, newer)
            assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
            val totals = ok(p, SECOND_MANAGER)["teams"]!!.jsonArray.map { it.jsonObject.string("used") }
            assertEquals(listOf("1", "1"), totals)
        }

    @Test
    fun oldCommandCannotChangeOrPrepareReplacementLink() =
        collection { f, _ ->
            val path = path(f)
            val (team, head) = connect(f)
            ok(path, SECOND_MANAGER, policy(f, "OPEN", team))
            val cmd = obj("action" to "source", "night" to f.night, "member" to head)
            val key = UUID.randomUUID().toString()
            val link = ok(path, A, cmd, key = key)

            fun using(action: String) =
                obj(
                    "action" to action,
                    "list" to link.string("list"),
                    "linkId" to link.string("linkId"),
                )
            ok(path, A, using("revoke"))
            val current = ok(path, A, cmd)
            assertTrue(current.string("link") != link.string("link"))
            assertEquals(409, requestAs(path, A, cmd, key = key).status.value)
            for (action in listOf(
                "revoke",
                "prepare",
            )) {
                assertEquals(409, requestAs(path, A, using(action)).status.value)
            }
            confirm(registrationRoot(f.club), NEW_GUEST, current.string("link").substringAfter("_s_"))
        }

    @Test
    fun sameTeamReservationCanBeClaimedFromTheCommonLinkWithoutLosingFirstAttribution() =
        collection { f, source ->
            val path = path(f)
            val (team, head) = connect(f)
            ok(path, SECOND_MANAGER, policy(f, "OPEN", team))
            val cmd = obj("action" to "source", "night" to f.night, "member" to head)
            val shared =
                ok(
                    path,
                    A,
                    JsonObject(cmd + ("shared" to JsonPrimitive(true))),
                ).string("link").substringAfter("_s_")
            val named =
                ok(
                    path,
                    A,
                    JsonObject(cmd + ("recipient" to JsonPrimitive(B.toString()))),
                ).string("link").substringAfter("_s_")
            val root = registrationRoot(f.club)
            assertEquals("false", ok("$root/preview", B, obj("token" to shared)).string("full"))
            assertEquals("true", ok("$root/preview", NEW_GUEST, obj("token" to shared)).string("full"))
            val first = confirm(root, B, shared)
            assertEquals(first.string("qr"), confirm(root, B, named).string("qr"))
            assertEquals(
                "0",
                source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions WHERE promoter_id IS NOT NULL"),
            )
            val roster = "$C/clubs/" + f.club + "/managers"
            claim(invite(roster, SECOND_MANAGER, "ENTRANCE_MANAGER"), ENTRANCE)
            val entrance = "/api/guest-cabinet-invitations/staff/clubs/" + f.club + "/entrance"
            val lookup = obj("nightId" to f.night, "query" to NAME)
            val match = guestMatches(ok("$entrance/search", ENTRANCE, lookup)).single()
            val qr = obj("nightId" to f.night, "token" to first.string("qr"))
            ok("$entrance/guests/" + match.string("id") + "/arrive", ENTRANCE, arrival(f, match))
            assertEquals("true", ok("$entrance/scan", ENTRANCE, qr).string("already"))
            val totals = ok(path, A)["teams"]!!.jsonArray.single().jsonObject
            assertEquals("1", totals.string("used"))
            assertEquals("1", totals["common"]!!.jsonObject.string("arrivals"))
            assertEquals("0", totals["mine"]!!.jsonObject.string("arrivals"))
        }

    @Test
    fun editorOnlyChangesAllowedTeamUntilRevoked() =
        collection { f, source ->
            val path = path(f)
            val (team, _) = connect(f)

            allowEditor(path, team, true)
            val staffBefore = source.scalar("SELECT COUNT(*) FROM client_role_assignments")
            repeat(19) { index ->
                val who = 798300L + index
                val link = ok(path, A, obj("action" to "invite", "team" to team, "recipient" to who.toString()))
                val join = obj("action" to "join", "code" to link.string("joinLink").substringAfterLast('_'))
                ok(path, who, join)
            }
            assertEquals(staffBefore, source.scalar("SELECT COUNT(*) FROM client_role_assignments"))
            assertEquals("21", source.scalar("SELECT COUNT(*) FROM promo_people WHERE user_id IS NOT NULL"))
            for (offset in 1L..2L) {
                val day = f.copy(night = addNight(source, f, offset), start = f.start.plusSeconds(86400 * offset))
                ok(path, THIRD_MANAGER, policy(day, "OPEN", team, "5"))
            }
            val policy = policy(f, "OPEN", team, "5")
            val attempted =
                JsonObject(
                    policy + (
                        "slots" to
                            JsonArray(
                                listOf(
                                    JsonObject(
                                        policy["slots"]!!.jsonArray.single().jsonObject +
                                            ("team" to JsonPrimitive("987654")),
                                    ),
                                ),
                            )
                    ),
                )
            assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, attempted).status)
            ok(path, THIRD_MANAGER, policy)
            assertEquals("3", source.scalar("SELECT COUNT(*) FROM promo_slots WHERE enabled=TRUE"))
            val desk = ok(path, SECOND_MANAGER)
            assertEquals("false", desk["focus"]!!.jsonObject.string("enabled"))
            assertEquals(
                "true",
                desk["teams"]!!
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("open"),
            )
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs(
                    path,
                    THIRD_MANAGER,
                    obj(
                        "action" to "regular",
                        "days" to "1234567",
                        "revision" to desk.string("revision"),
                    ),
                ).status,
            )
            allowEditor(path, team, false)
            assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, policy(f, "CLOSED", team)).status)
            assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/" + f.other + "/promo", A).status)
        }

    @Test
    fun manualNamesPreserveWholeBatchAndCloseRacesWithOneRegistration() =
        collection { f, source ->
            val path = path(f)
            val (team, head) = connect(f)
            ok(path, SECOND_MANAGER, policy(f, "OPEN", team, "3"))
            val body = obj("action" to "manual", "member" to head, "night" to f.night)

            fun names(n: Int) =
                JsonObject(
                    body +
                        mapOf(
                            "names" to JsonArray(List(n) { JsonPrimitive(NAME) }),
                            "allowDuplicates" to JsonPrimitive(true),
                        ),
                )
            assertEquals(409, requestAs(path, A, names(4)).status.value)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_list_entries"))
            val key = UUID.randomUUID().toString()
            repeat(2) { ok(path, A, names(2), key = key) }
            assertEquals(409, requestAs(path, SECOND_MANAGER, policy(f, "OPEN", team, "1")).status.value)
            val link =
                ok(
                    path,
                    A,
                    obj("action" to "source", "member" to head, "night" to f.night),
                ).string("link").substringAfter("_s_")
            val close = policy(f, "CLOSED", team, "3")
            val root = registrationRoot(f.club)
            val result =
                coroutineScope {
                    val accept =
                        async {
                            requestAs(
                                "$root/confirm",
                                NEW_GUEST,
                                obj("token" to link, "name" to NAME),
                            ).status.value
                        }
                    ok(path, SECOND_MANAGER, close)
                    accept.await()
                }
            assertTrue(result in listOf(200, 404, 409))
            assertEquals(if (result == 200) "3" else "2", source.scalar("SELECT COUNT(*) FROM guest_list_entries"))
            assertEquals(
                "0",
                source.scalar("SELECT COUNT(*) FROM promoter_guest_registration_links WHERE closed_at IS NULL"),
            )
            assertTrue(requestAs(path, A, names(1)).status.value in 400..499)
        }

    @Test
    fun separateDeadlinesApplyToNewAdmissionsByNameAndQrAndDoNotRewriteIssuedCards() =
        database { source ->
            val f = prepare(source, currentNight = true)
            val path = path(f)
            val entrance = "/api/guest-cabinet-invitations/staff/clubs/" + f.club + "/entrance"
            lateinit var qr: JsonObject
            lateinit var old: JsonObject
            lateinit var manual: JsonObject
            val lookup = obj("nightId" to f.night, "query" to NAME)
            withGuestApp(source, f, guestTime = f.start.plusSeconds(180)) {
                val (team, head) = connect(f)
                claim(invite("$C/clubs/" + f.club + "/managers", SECOND_MANAGER, "ENTRANCE_MANAGER"), ENTRANCE)
                val rule = policy(f, "OPEN", team, "5")
                ok(
                    path,
                    SECOND_MANAGER,
                    JsonObject(
                        rule +
                            obj(
                                "cutoff" to f.start.plusSeconds(195).toString(),
                                "until" to f.start.plusSeconds(220).toString(),
                            ),
                    ),
                )
                val cmd = obj("action" to "source", "member" to head, "night" to f.night)
                val root = registrationRoot(f.club)
                val token = ok(path, A, cmd).string("link").substringAfter("_s_")
                old = obj("token" to token, "name" to NAME)
                val invite = confirm(root, B, token)
                qr = obj("nightId" to f.night, "token" to invite.string("qr"))
                val batch = obj("action" to "manual", "night" to f.night, "member" to head)
                val duplicate = JsonObject(batch + ("names" to JsonArray(listOf(JsonPrimitive(NAME)))))
                assertEquals(409, requestAs(path, A, duplicate).status.value)
                ok(path, A, JsonObject(duplicate + ("allowDuplicates" to JsonPrimitive(true))))
                manual =
                    guestMatches(ok("$entrance/search", ENTRANCE, lookup)).single {
                        it["invitationUpdatedAt"] == kotlinx.serialization.json.JsonNull
                    }
            }
            withGuestApp(source, f, guestTime = f.start.plusSeconds(200)) {
                val root = registrationRoot(f.club)
                assertEquals(409, requestAs("$root/confirm", NEW_GUEST, old).status.value)
                assertTrue(
                    guestMatches(ok("$entrance/search", ENTRANCE, lookup)).all { it.string("canAdmit") == "true" },
                )
                val team =
                    ok(path, A)["teams"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id")
                ok(path, SECOND_MANAGER, policy(f, "OPEN", team, "5"))
            }
            withGuestApp(source, f, guestTime = f.start.plusSeconds(221)) {
                assertTrue(
                    guestMatches(ok("$entrance/search", ENTRANCE, lookup)).none { it.string("canAdmit") == "true" },
                )
                assertTrue(requestAs("$entrance/scan", ENTRANCE, qr).status.value in 400..499)
                val endpoint = "$entrance/guests/" + manual.string("id") + "/arrive"
                assertTrue(requestAs(endpoint, ENTRANCE, arrival(f, manual)).status.value in 400..499)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_visits WHERE first_checkin_at IS NOT NULL"))
            }
        }

    @Test
    fun personalRegistrationCanRotateWithinBoundButTeamSourceCannot() =
        collection { f, _ ->
            val (team, head) = connect(f)
            val path = path(f)
            ok(path, SECOND_MANAGER, policy(f, "OPEN", team, "4"))
            val token = open(establish(f, A, "Личный список"), A)
            val root = registrationRoot(f.club)
            val personal = confirm(root, CABINET_GUEST, token)
            val staff = "/api/guest-cabinet-invitations/staff/clubs/" + f.club
            val rotate = "$staff/" + personal.string("id") + "/reissue"
            val longer = obj("earlierExpiry" to f.start.plusSeconds(7500).toString())
            assertEquals(409, requestAs(rotate, SECOND_MANAGER, longer).status.value)
            val replacement = ok(rotate, SECOND_MANAGER, obj())["invitation"]!!.jsonObject
            assertEquals(personal.string("expiresAt"), replacement.string("expiresAt"))
            val link = ok(path, A, obj("action" to "source", "night" to f.night, "member" to head))
            val card = confirm(root, NEW_GUEST, link.string("link").substringAfter("_s_"))
            val teamPath = "$staff/" + card.string("id") + "/reissue"
            assertEquals(HttpStatusCode.NotFound, requestAs(teamPath, SECOND_MANAGER, obj()).status)
            assertEquals(HttpStatusCode.NotFound, requestAs("$teamPath?scope=promoter", A, obj()).status)
        }

    @Test
    fun migrationFromV123PreservesExistingRegistrationsWithoutNewGrants() =
        databaseAt("123") { source ->
            val f = prepare(source, currentNight = true)
            lateinit var token: String
            val root = registrationRoot(f.club)
            withGuestApp(source, f, guestTime = f.start.plusSeconds(180)) {
                token = open(establish(f, A, "Старый список"), A)
                confirm(root, CABINET_GUEST, token)
            }
            repeat(2) { upgradeClubFixture(source) }
            withGuestApp(source, f, guestTime = f.start.plusSeconds(180)) {
                assertEquals("1234567", ok(path(f), SECOND_MANAGER).string("days"))
                assertEquals("true", ok(path(f), A).string("personal"))
                assertEquals(0, ok(path(f), A)["teams"]!!.jsonArray.size)
                val original = confirm(root, CABINET_GUEST, token)
                confirm(root, NEW_GUEST, token)
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_invitation_attributions"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM promo_booking_grants"))
                val staff = "/api/guest-cabinet-invitations/staff/clubs/" + f.club
                val rotate = "$staff/" + original.string("id") + "/reissue"
                val replacement = ok(rotate, SECOND_MANAGER, obj())["invitation"]!!.jsonObject
                assertEquals(original.string("expiresAt"), replacement.string("expiresAt"))
            }
        }
}

@Tag("it")
class PromoCollectionsPostgresIT : PromoCollectionsTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
