package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.ManagedBotDelivery
import com.example.bot.data.client.onboarding.ManagedBotEvidence
import com.example.bot.data.client.onboarding.ManagedBotPermission
import com.example.bot.data.client.onboarding.ManagedBotPreviewPolicy
import com.example.bot.data.client.onboarding.ManagedBotSendResult
import com.example.bot.data.client.onboarding.ManagedClubBotPreview
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.telegram.managed.ManagedBotAdapter
import com.example.bot.telegram.managed.ManagedBotFixtureTransport
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.webapp.WebAppInitDataTestHelper
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class ManagedClubBotPreviewRoutesTest : ManagedClubBotPreviewFixture() {
    @Test
    fun `upgrade conserves assignments and primary history and reruns empty`() =
        databaseAt("112") { source ->
            prepare(source)
            seedPrimaryUpdate(source)
            val tables = listOf("client_role_assignments", "client_business_owners", "webhook_update_dedup", "clubs")
            val counts = tables.associateWith { source.scalar("SELECT COUNT(*) FROM $it") }
            val dialect =
                if (source.connection.use { it.metaData.databaseProductName } ==
                    "PostgreSQL"
                ) {
                    "postgresql"
                } else {
                    "h2"
                }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "113"))
            assertEquals(
                "113",
                source.scalar("SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"),
            )
            assertEquals(0, migrateBookingRulesFixture(source, dialect, "113"))
            assertEquals(counts, tables.associateWith { source.scalar("SELECT COUNT(*) FROM $it") })
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_club_bots"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_club_bot_grants"))
        }

    @Test
    fun `confirmed private bot reads the same booking and isolates organization token and update namespace`() =
        database { source ->
            val first = prepare(source)
            val second = prepare(source, customer = FOREIGN, eventId = 8901)
            assertEquals(
                source.scalar("SELECT name FROM clubs WHERE id=${first.club}"),
                source.scalar("SELECT name FROM clubs WHERE id=${second.club}"),
            )
            assertEquals(
                "2",
                source.scalar(
                    "SELECT COUNT(DISTINCT client_id) FROM client_clubs WHERE club_id IN (${first.club},${second.club})",
                ),
            )
            assertEquals(
                "1",
                source.scalar(
                    "SELECT COUNT(DISTINCT c.display_name) FROM clients c JOIN client_clubs m ON c.id=m.client_id " +
                        "WHERE m.club_id IN (${first.club},${second.club})",
                ),
            )
            seedPrimaryUpdate(source)
            lateinit var booking: String
            val bookingPath = "/api/guest-cabinet/clubs/${first.club}"
            withGuestApp(source, first) {
                val hold =
                    ok(
                        "$bookingPath/holds",
                        CABINET_GUEST,
                        obj(
                            "nightId" to first.night,
                            "tableId" to first.table,
                        ),
                    )
                booking = ok("$bookingPath/bookings", CABINET_GUEST, confirmation(first, hold, 4)).string("id")
            }
            val harness = Harness(source, setOf(first.club.toLong(), second.club.toLong()))
            withPreview(harness, first.club, second.club) {
                val a = connect(harness, first.club, RECIPIENT, FIRST_BOT, 11)
                val b = connect(harness, second.club, FOREIGN, SECOND_BOT, 12)
                ok("${root(first.club)}/commands", RECIPIENT, command("MENU", "3", "value" to "CLUB_AND_BOOKINGS"))
                val primary = ok("/api/guest-cabinet/entry", CABINET_GUEST)
                assertEquals("true", primary.string("canBrowseCatalogue"))
                assertEquals(
                    setOf(first.club, second.club),
                    primary["clubs"]!!.jsonArray.map { it.jsonObject.string("id") }.toSet(),
                )
                ok(
                    "$C/clubs/${first.club}/profile",
                    RECIPIENT,
                    obj("name" to "Новый клуб", "description" to "О клубе", "expectedVersion" to "1"),
                    HttpMethod.Patch,
                )
                val response = client.get(a.path) { header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT)) }
                assertEquals(HttpStatusCode.OK, response.status, response.bodyAsText())
                assertEquals("no-store", response.headers["Cache-Control"])
                val view = Json.parseToJsonElement(response.bodyAsText()).jsonObject
                assertEquals(first.club, view.string("clubId"))
                assertEquals("Новый клуб", view.string("clubName"))
                assertEquals("О клубе", view.string("clubDescription"))
                assertEquals(
                    booking,
                    view["bookings"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id"),
                )
                assertEquals("false", view.string("publiclyAvailable"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM bookings"))
                for (data in listOf(fixtureInitData(SECOND_BOT), signed(CABINET_GUEST))) {
                    assertEquals(
                        HttpStatusCode.Unauthorized,
                        client.get(a.path) { header("X-Telegram-Init-Data", data) }.status,
                    )
                }
                assertEquals(
                    HttpStatusCode.Unauthorized,
                    client
                        .get(
                            "${a.path}?clubId=${second.club}",
                        ) { header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT)) }
                        .status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    client
                        .get(
                            a.path,
                        ) { header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT, guest = FOREIGN)) }
                        .status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(root(second.club), RECIPIENT).status)
                assertFailsWith<OnboardingFailure> {
                    harness.adapter.receiveGuestUpdate(
                        a.id,
                        fixtureCredential(SECOND_BOT, 1),
                        UPDATE,
                        CABINET_GUEST,
                    )
                }
                val record =
                    coroutineScope {
                        val left =
                            async {
                                harness.adapter.receiveGuestUpdate(
                                    a.id,
                                    fixtureCredential(FIRST_BOT, 1),
                                    UPDATE,
                                    CABINET_GUEST,
                                )
                            }
                        val right =
                            async {
                                harness.adapter.receiveGuestUpdate(
                                    a.id,
                                    fixtureCredential(FIRST_BOT, 1),
                                    UPDATE,
                                    CABINET_GUEST,
                                )
                            }
                        listOf(left.await(), right.await())
                    }
                assertEquals(listOf(false, true), record.sorted())
                assertTrue(
                    harness.adapter.receiveGuestUpdate(b.id, fixtureCredential(SECOND_BOT, 1), UPDATE, CABINET_GUEST),
                )
                val restarted = harness.restart()
                assertTrue(restarted.sendOne(a.id))
                assertTrue(restarted.sendOne(b.id))
                assertFalse(restarted.sendOne(a.id))
                assertEquals(listOf(FIRST_BOT, SECOND_BOT), harness.transport.calls.map { it.first })
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM managed_club_bot_outbox WHERE status='SENT'"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM webhook_update_dedup WHERE update_id=$UPDATE"))
            }
        }

    @Test
    fun `owner directly grants independent rights and readmission cannot resurrect revoked rights`() =
        database { source ->
            val fixture = prepare(source)
            val club = fixture.club
            val roster = "$C/clubs/$club/managers"
            val target = root(club)
            val harness = Harness(source, setOf(club.toLong()))
            withPreview(harness, club) {
                assertEquals(HttpStatusCode.NotFound, requestAs(root(fixture.other), RECIPIENT).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(target, SECOND_MANAGER).status)
                connect(harness, club, RECIPIENT, FIRST_BOT, 20)
                val manager = assignment(roster, RECIPIENT, "CLUB_MANAGER")
                val floor = assignment(roster, SECOND_MANAGER, "FLOOR_MANAGER")
                grant(target, manager, "3", "STATE")
                grant(target, floor, "4", "WELCOME")
                assertEquals("CONNECTED", ok(target, SECOND_MANAGER).string("status"))
                val delegated = ok(target, THIRD_MANAGER)
                assertFalse(delegated.containsKey("status"))
                assertFalse(delegated.containsKey("previewEntry"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$target/commands", THIRD_MANAGER, command("DISABLE", "5")).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$target/commands", SECOND_MANAGER, grantBody(floor, "5", "LINK")).status,
                )
                val key = UUID.randomUUID().toString()
                val welcome = command("WELCOME", "5", "value" to "Рабочее приветствие")
                val saved = ok("$target/commands", THIRD_MANAGER, welcome, key = key)
                assertEquals(saved, ok("$target/commands", THIRD_MANAGER, welcome, key = key))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$target/commands", THIRD_MANAGER, command("WELCOME", "5")).status,
                )
                grant(target, manager, "6", "STATE", false)
                assertEquals(HttpStatusCode.NotFound, requestAs(target, SECOND_MANAGER).status)
                assertEquals("Рабочее приветствие", ok(target, THIRD_MANAGER).string("welcome"))

                val before = ok(roster, SECOND_MANAGER)
                ok(roster, SECOND_MANAGER, revokeSource(before, floor, "revoke_assignment"))
                assertTrue(ok(target, RECIPIENT).getValue("grants").jsonArray.isEmpty())
                assertEquals(HttpStatusCode.NotFound, requestAs(target, THIRD_MANAGER).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$target/commands", THIRD_MANAGER, welcome, key = key).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$target/commands",
                        THIRD_MANAGER,
                        command(
                            "WELCOME",
                            "7",
                            "value" to "Запоздалое изменение",
                        ),
                    ).status,
                )
                claim(invite(roster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
                assertEquals(HttpStatusCode.NotFound, requestAs(target, THIRD_MANAGER).status)
                val renewed = assignment(roster, SECOND_MANAGER, "FLOOR_MANAGER")
                assertFalse(renewed.string("id") == floor.string("id"))
                grant(target, renewed, "7", "LINK")
                val linkOnly = ok(target, THIRD_MANAGER)
                assertTrue(linkOnly.containsKey("qrPayload"))
                assertFalse(linkOnly.containsKey("welcome"))
                grant(target, renewed, "8", "STATE")
                grant(target, renewed, "9", "LINK", false)
                val statusOnly = ok(target, THIRD_MANAGER)
                assertEquals("CONNECTED", statusOnly.string("status"))
                assertFalse(statusOnly.containsKey("qrPayload"))
                assertEquals("6", source.scalar("SELECT COUNT(*) FROM managed_club_bot_events WHERE kind='GRANT'"))
            }
        }

    @Test
    fun `rotation cancels stale work unknown is not repeated and confirmed owner change fences ingress`() =
        database { source ->
            val fixture = prepare(source)
            val target = root(fixture.club)
            val harness = Harness(source, setOf(fixture.club.toLong()))
            withPreview(harness, fixture.club) {
                val link = connect(harness, fixture.club, RECIPIENT, FIRST_BOT, 30)
                assertTrue(
                    harness.adapter.receiveGuestUpdate(link.id, fixtureCredential(FIRST_BOT, 1), 51, CABINET_GUEST),
                )
                val evidence = ManagedBotEvidence(31, link.request, RECIPIENT, FIRST_BOT, "preview_a_bot", 2)
                assertFailsWith<OnboardingFailure> {
                    harness.adapter.receiveManagerUpdate(fixtureCredential(FIRST_BOT, 1), evidence)
                }
                assertFailsWith<OnboardingFailure> {
                    harness.adapter.receiveManagerUpdate(
                        fixtureCredential(MANAGER_BOT, 1),
                        evidence.copy(credentialRevision = 4),
                    )
                }
                harness.adapter.receiveManagerUpdate(fixtureCredential(MANAGER_BOT, 1), evidence)
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM managed_club_bot_outbox WHERE status='CANCELLED'"),
                )
                assertFalse(harness.adapter.sendOne(link.id))
                val rejected = client.get(link.path) { header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT)) }
                assertEquals(HttpStatusCode.Unauthorized, rejected.status)
                val authenticated =
                    client.get(
                        link.path,
                    ) { header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT, 2)) }
                assertEquals(HttpStatusCode.OK, authenticated.status)
                assertTrue(
                    harness.adapter.receiveGuestUpdate(link.id, fixtureCredential(FIRST_BOT, 2), 52, CABINET_GUEST),
                )
                harness.transport.result = ManagedBotSendResult.Unknown
                assertTrue(harness.adapter.sendOne(link.id))
                assertFalse(harness.restart().sendOne(link.id))
                assertEquals(listOf(FIRST_BOT to 2L), harness.transport.calls)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM managed_club_bot_outbox WHERE status='UNKNOWN'"))
                assertTrue(
                    harness.adapter.receiveGuestUpdate(link.id, fixtureCredential(FIRST_BOT, 2), 53, CABINET_GUEST),
                )
                harness.transport.failGuestCredentialLookup = true
                harness.adapter.receiveManagerUpdate(
                    fixtureCredential(MANAGER_BOT, 1),
                    evidence.copy(updateId = 32, ownerTelegramId = FOREIGN),
                )
                assertEquals("DISABLED", ok(target, RECIPIENT).string("status"))
                assertFailsWith<OnboardingFailure> { harness.restart().sendOne(link.id) }
                assertFailsWith<OnboardingFailure> {
                    harness.adapter.receiveGuestUpdate(
                        link.id,
                        fixtureCredential(FIRST_BOT, 2),
                        54,
                        CABINET_GUEST,
                    )
                }
                assertEquals(
                    HttpStatusCode.NotFound,
                    client
                        .get(link.path) {
                            header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT, 2))
                        }.status,
                )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$target/commands", RECIPIENT, command("WELCOME", "4")).status,
                )
            }
        }

    @Test
    fun `expired candidate renews with a new proof and explicit disconnect is replay safe`() =
        database { source ->
            val fixture = prepare(source)
            val target = root(fixture.club)
            val harness = Harness(source, setOf(fixture.club.toLong()))
            withPreview(harness, fixture.club) {
                ok("$target/commands", RECIPIENT, command("REQUEST", "0"))
                val requested = ok(target, RECIPIENT)
                assertEquals("false", requested.string("requestExpired"))
                val first = UUID.fromString(requested.string("requestId"))
                val manager = fixtureCredential(MANAGER_BOT, 1)
                val evidence = ManagedBotEvidence(40, first, RECIPIENT, FIRST_BOT, "preview_a_bot", 1)
                harness.adapter.receiveManagerUpdate(manager, evidence)
                assertEquals("false", ok(target, RECIPIENT).string("requestExpired"))
                source.connection.use { connection ->
                    connection.createStatement().use {
                        it.executeUpdate("UPDATE managed_club_bots SET expires_at=CURRENT_TIMESTAMP")
                    }
                }
                val expired = ok(target, RECIPIENT)
                assertEquals("CANDIDATE", expired.string("status"))
                assertEquals("true", expired.string("requestExpired"))
                assertEquals(listOf("REQUEST"), expired.getValue("actions").jsonArray.map { it.jsonPrimitive.content })
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$target/commands", RECIPIENT, command("CONFIRM", "2")).status,
                )
                ok("$target/commands", RECIPIENT, command("REQUEST", "2"))
                val renewed = UUID.fromString(ok(target, RECIPIENT).string("requestId"))
                assertFalse(first == renewed)
                assertFailsWith<OnboardingFailure> {
                    harness.adapter.receiveManagerUpdate(
                        manager,
                        evidence.copy(updateId = 41),
                    )
                }
                harness.adapter.receiveManagerUpdate(manager, evidence.copy(updateId = 42, requestId = renewed))
                ok("$target/commands", RECIPIENT, command("CONFIRM", "4"))
                val link = apiPath(ok(target, RECIPIENT).string("previewEntry"))
                val disable = command("DISABLE", "5")
                val key = UUID.randomUUID().toString()
                val receipt = ok("$target/commands", RECIPIENT, disable, key = key)
                assertEquals(receipt, ok("$target/commands", RECIPIENT, disable, key = key))
                assertEquals(
                    HttpStatusCode.NotFound,
                    client
                        .get(link) {
                            header("X-Telegram-Init-Data", fixtureInitData(FIRST_BOT))
                        }.status,
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM managed_club_bot_events WHERE kind='DISABLE'"))
            }
        }

    @Test
    fun `forwarded creation proof cannot bind another business owner and observed username is authoritative`() =
        database { source ->
            val first = prepare(source)
            val second = prepare(source, customer = FOREIGN, eventId = 8901)
            val target = root(first.club)
            val harness = Harness(source, setOf(first.club.toLong(), second.club.toLong()))
            withPreview(harness, first.club, second.club) {
                val request = command("REQUEST", "0")
                val key = UUID.randomUUID().toString()
                val initial = ok("$target/commands", RECIPIENT, request, key = key)
                assertEquals(initial, ok("$target/commands", RECIPIENT, request, key = key))
                val nonce = UUID.fromString(ok(target, RECIPIENT).string("requestId"))
                val manager = fixtureCredential(MANAGER_BOT, 1)
                val forwarded = ManagedBotEvidence(60, nonce, FOREIGN, SECOND_BOT, "different_guest_bot", 1)
                assertFailsWith<OnboardingFailure> { harness.adapter.receiveManagerUpdate(manager, forwarded) }
                assertEquals("REQUESTED", ok(target, RECIPIENT).string("status"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$target/commands", FOREIGN, command("CONFIRM", "1")).status,
                )

                val observed = ManagedBotEvidence(61, nonce, RECIPIENT, FIRST_BOT, "chosen_in_telegram_bot", 1)
                harness.adapter.receiveManagerUpdate(manager, observed)
                val candidate = ok(target, RECIPIENT)
                assertEquals("chosen_in_telegram_bot", candidate.string("username"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$target/commands", FOREIGN, command("CONFIRM", "2")).status,
                )
                ok("$target/commands", RECIPIENT, command("CONFIRM", "2"))
                assertEquals("chosen_in_telegram_bot", ok(target, RECIPIENT).string("username"))
                assertEquals(FIRST_BOT.toString(), source.scalar("SELECT bot_id FROM managed_club_bots"))
            }
        }

    @Test
    fun `credential failure and owner disconnect do not fall back or drain pending work`() =
        database { source ->
            val fixture = prepare(source)
            seedPrimaryUpdate(source)
            seedPrimaryQueue(source)
            val legacy = source.scalar("SELECT COUNT(*) FROM telegram_webhook_updates")
            assertEquals("1", legacy)
            val target = root(fixture.club)
            val harness = Harness(source, setOf(fixture.club.toLong()))
            withPreview(harness, fixture.club) {
                val link = connect(harness, fixture.club, RECIPIENT, FIRST_BOT, 70)
                val credential = fixtureCredential(FIRST_BOT, 1)
                assertTrue(harness.adapter.receiveGuestUpdate(link.id, credential, 71, CABINET_GUEST))
                harness.transport.credentialLookups.clear()
                harness.transport.failGuestCredentialLookup = true
                assertTrue(harness.adapter.sendOne(link.id))
                assertEquals(listOf(FIRST_BOT), harness.transport.credentialLookups.toList())
                assertEquals("FAILED", source.scalar("SELECT status FROM managed_club_bot_outbox WHERE update_id=71"))
                assertFalse(harness.restart().sendOne(link.id))
                harness.transport.failGuestCredentialLookup = false
                assertTrue(harness.adapter.receiveGuestUpdate(link.id, credential, 72, CABINET_GUEST))

                val key = UUID.randomUUID().toString()
                val disable = command("DISABLE", "3")
                val receipt = ok("$target/commands", RECIPIENT, disable, key = key)
                assertEquals(receipt, ok("$target/commands", RECIPIENT, disable, key = key))
                assertEquals(
                    "CANCELLED",
                    source.scalar("SELECT status FROM managed_club_bot_outbox WHERE update_id=72"),
                )
                assertEquals("FAILED", source.scalar("SELECT status FROM managed_club_bot_outbox WHERE update_id=71"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM managed_club_bot_events WHERE kind='DISABLE'"))
                assertFailsWith<OnboardingFailure> { harness.restart().sendOne(link.id) }
                assertTrue(harness.transport.calls.isEmpty())
                assertEquals(legacy, source.scalar("SELECT COUNT(*) FROM telegram_webhook_updates"))
                assertEquals(
                    "DONE",
                    source.scalar("SELECT status FROM telegram_webhook_updates WHERE update_id=$UPDATE"),
                )
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM webhook_update_dedup WHERE update_id=$UPDATE"))
            }
        }
}

open class ManagedClubBotPreviewConfigurationTest : ManagedClubBotPreviewFixture() {
    @Test
    fun `settings reject missing and null without clearing and archived receipts cannot restore an old value`() =
        database { source ->
            val club = prepare(source).club
            val target = root(club)
            val commands = "$target/commands"
            val harness = Harness(source, setOf(club.toLong()))
            withPreview(harness, club) {
                connect(harness, club, RECIPIENT, FIRST_BOT, 57)
                val key = UUID.randomUUID().toString()
                val save = command("WELCOME", "3", "value" to "  Здравствуйте!  ")
                val receipt = ok(commands, RECIPIENT, save, key = key)
                assertEquals("Здравствуйте!", ok(target, RECIPIENT).string("welcome"))
                for (action in listOf("WELCOME", "APPEARANCE")) {
                    val missing = command(action, "4")
                    val nullText = JsonObject(missing + ("value" to JsonNull))
                    assertEquals(HttpStatusCode.BadRequest, requestAs(commands, RECIPIENT, missing).status)
                    assertEquals(HttpStatusCode.BadRequest, requestAs(commands, RECIPIENT, nullText).status)
                }
                assertEquals("4", ok(target, RECIPIENT).string("version"))
                assertEquals("Здравствуйте!", ok(target, RECIPIENT).string("welcome"))
                ok(commands, RECIPIENT, command("WELCOME", "4", "value" to ""))
                assertEquals(receipt, ok(commands, RECIPIENT, save, key = key))
                assertEquals(HttpStatusCode.Conflict, requestAs(commands, RECIPIENT, save).status)
                assertEquals("", ok(target, RECIPIENT).string("welcome"))
            }
        }

    @Test
    fun `atomic grant validates the complete batch and updates scoped manager navigation`() =
        database { source ->
            val club = prepare(source).club
            val target = root(club)
            val commands = "$target/commands"
            val profile = "$C/clubs/$club/profile"
            val roster = "$C/clubs/$club/managers"
            val harness = Harness(source, setOf(club.toLong()))
            withPreview(harness, club) {
                assertEquals("true", ok(profile, RECIPIENT).string("managedBotAccess"))
                assertEquals("false", ok(profile, SECOND_MANAGER).string("managedBotAccess"))
                connect(harness, club, RECIPIENT, FIRST_BOT, 58)
                val manager = assignment(roster, RECIPIENT, "CLUB_MANAGER")
                val floor = assignment(roster, SECOND_MANAGER, "FLOOR_MANAGER")
                val permissions = ManagedBotPermission.entries.map { it.name }
                val bad = grantBatch(manager, "3", listOf("STATE", "invalid"), enabled = true)
                assertEquals(HttpStatusCode.BadRequest, requestAs(commands, RECIPIENT, bad).status)
                assertEquals("3", ok(target, RECIPIENT).string("version"))
                assertEquals("false", ok(profile, SECOND_MANAGER).string("managedBotAccess"))

                val recipients = ok(target, RECIPIENT).getValue("recipients").jsonArray
                assertEquals(
                    setOf(manager.string("id"), floor.string("id")),
                    recipients.map { it.jsonObject.string("id") }.toSet(),
                )
                val managerGrant = grantBatch(manager, "3", permissions, enabled = true)
                val key = UUID.randomUUID().toString()
                val managerReceipt = ok(commands, RECIPIENT, managerGrant, key = key)
                val floorReceipt =
                    ok(
                        commands,
                        RECIPIENT,
                        grantBatch(floor, managerReceipt.string("version"), permissions, enabled = true),
                    )
                for (actor in listOf(SECOND_MANAGER, THIRD_MANAGER)) {
                    val view = ok(target, actor)
                    assertEquals("DELEGATE", view.string("actor"))
                    assertEquals(club, view.string("clubId"))
                    assertEquals(
                        permissions.toSet(),
                        view
                            .getValue("permissions")
                            .jsonArray
                            .map { it.jsonPrimitive.content }
                            .toSet(),
                    )
                    assertEquals("true", ok(profile, actor).string("managedBotAccess"))
                    assertFalse(view.containsKey("recipients"))
                    assertEquals(view.string("previewEntry"), view.string("qrPayload"))
                }
                val revokeManager = grantBatch(manager, floorReceipt.string("version"), permissions, enabled = false)
                val afterManager = ok(commands, RECIPIENT, revokeManager)
                assertEquals(managerReceipt, ok(commands, RECIPIENT, managerGrant, key = key))
                assertEquals(HttpStatusCode.Conflict, requestAs(commands, RECIPIENT, managerGrant).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(target, SECOND_MANAGER).status)
                assertEquals("false", ok(profile, SECOND_MANAGER).string("managedBotAccess"))
                assertEquals("true", ok(profile, THIRD_MANAGER).string("managedBotAccess"))
                ok(commands, RECIPIENT, grantBatch(floor, afterManager.string("version"), permissions, enabled = false))
                assertEquals("false", ok(profile, THIRD_MANAGER).string("managedBotAccess"))
            }
        }
}

open class ManagedClubBotPreviewFixture protected constructor() : GuestCabinetRoutesFixture() {
    protected fun withPreview(
        harness: Harness,
        vararg clubs: String,
        block: suspend ApplicationTestBuilder.() -> Unit,
    ) = testApplication {
        application {
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            val source = harness.source
            val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
            clientContextRoutes(
                JdbcClientContextRepository(source),
                platform,
                JdbcClientOnboardingRepository(source, OWNER),
                configuredOwnerId = OWNER,
                botUsername = "synthetic_bot",
                managedBotPreview = harness.preview,
            )
            managedClubBotPreviewRoutes(platform, harness.preview, harness.adapter)
            val cabinet =
                GuestCabinetRepository(
                    source,
                    null,
                    phoneCipher = PhoneCipher("disposable isolated fixture"),
                    publication = GuestPublication(clubs.map(String::toLong).toSet()),
                )
            guestCabinetRoutes(cabinet) { TEST_BOT_TOKEN }
        }
        block()
    }

    protected suspend fun ApplicationTestBuilder.connect(
        harness: Harness,
        club: String,
        owner: Long,
        bot: Long,
        update: Long,
    ): Link {
        val target = root(club)
        val key = UUID.randomUUID().toString()
        val request = command("REQUEST", "0", "suggestedUsername" to "requested_preview")
        val receipt = ok("$target/commands", owner, request, key = key)
        assertEquals(receipt, ok("$target/commands", owner, request, key = key))
        assertEquals(HttpStatusCode.Conflict, requestAs("$target/commands", owner, command("CONFIRM", "1")).status)
        assertEquals(HttpStatusCode.Conflict, requestAs("$target/commands", owner, command("DISABLE", "1")).status)
        val requestId = UUID.fromString(ok(target, owner).string("requestId"))
        val evidence = ManagedBotEvidence(update, requestId, owner, bot, "preview_$bot", 1)
        assertFailsWith<OnboardingFailure> {
            harness.adapter.receiveManagerUpdate(
                fixtureCredential(MANAGER_BOT, 1),
                evidence.copy(ownerTelegramId = OWNER),
            )
        }
        assertFailsWith<OnboardingFailure> {
            harness.adapter.receiveManagerUpdate(fixtureCredential(MANAGER_BOT, 1), evidence.copy(botId = PRIMARY_BOT))
        }
        harness.adapter.receiveManagerUpdate(fixtureCredential(MANAGER_BOT, 1), evidence)
        harness.adapter.receiveManagerUpdate(fixtureCredential(MANAGER_BOT, 1), evidence)
        val candidate = ok(target, owner)
        assertEquals("CANDIDATE", candidate.string("status"))
        assertEquals(evidence.username, candidate.string("username"))
        assertFalse(ok(target, owner).containsKey("previewEntry"))
        val verified = ok("$target/commands", owner, command("CONFIRM", "2"))
        assertEquals("3", verified.string("version"))
        assertEquals("CONNECTED", ok(target, owner).string("status"))
        val path = ok(target, owner).string("previewEntry")
        val api = apiPath(path)
        return Link(UUID.fromString(api.substringAfterLast('/')), requestId, api)
    }

    protected fun apiPath(entry: String): String {
        val prefix = "/app?mode=managed-guest&entry="
        assertTrue(entry.startsWith(prefix))
        val id = UUID.fromString(entry.removePrefix(prefix))
        return "/api/managed-guest/$id"
    }

    protected suspend fun ApplicationTestBuilder.assignment(
        roster: String,
        actor: Long,
        role: String,
    ): JsonObject =
        ok(roster, actor)["assignments"]!!.jsonArray.map { it.jsonObject }.single { it.string("role") == role }

    protected suspend fun ApplicationTestBuilder.grant(
        target: String,
        assignment: JsonObject,
        version: String,
        permission: String,
        enabled: Boolean = true,
    ) {
        ok("$target/commands", RECIPIENT, grantBody(assignment, version, permission, enabled))
    }

    protected fun grantBody(
        assignment: JsonObject,
        version: String,
        permission: String,
        enabled: Boolean = true,
    ) = JsonObject(
        command(
            "GRANT",
            version,
            "assignmentId" to assignment.string("id"),
            "expectedAssignmentVersion" to assignment.string("version"),
            "permission" to permission,
        ) + ("enabled" to JsonPrimitive(enabled)),
    )

    protected fun grantBatch(
        assignment: JsonObject,
        version: String,
        permissions: List<String>,
        enabled: Boolean,
    ) = JsonObject(
        command(
            "GRANT",
            version,
            "assignmentId" to assignment.string("id"),
            "expectedAssignmentVersion" to assignment.string("version"),
        ) + (
            "changes" to
                JsonArray(
                    permissions.map { permission ->
                        buildJsonObject {
                            put("permission", permission)
                            put("enabled", enabled)
                        }
                    },
                )
        ),
    )

    protected fun command(
        action: String,
        version: String,
        vararg fields: Pair<String, String>,
    ) = JsonObject(
        obj("action" to action, "expectedVersion" to version, *fields) + ("confirmed" to JsonPrimitive(true)),
    )

    protected fun root(club: String) = "$C/clubs/$club/managed-bot"

    protected data class Link(
        val id: UUID,
        val request: UUID,
        val path: String,
    )

    protected class Harness(
        val source: DataSource,
        val clubs: Set<Long>,
    ) {
        private val policy = ManagedBotPreviewPolicy(MANAGER_BOT, clubs, clubs.associateWith { setOf(CABINET_GUEST) })
        val preview = ManagedClubBotPreview(source, policy)
        val transport = FixtureTransport()
        internal val adapter = ManagedBotAdapter(preview, MANAGER_BOT, PRIMARY_BOT, transport)

        internal fun restart() =
            ManagedBotAdapter(ManagedClubBotPreview(source, policy), MANAGER_BOT, PRIMARY_BOT, transport)
    }

    protected class FixtureTransport : ManagedBotFixtureTransport {
        val calls = mutableListOf<Pair<Long, Long>>()
        val credentialLookups = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        var failGuestCredentialLookup = false
        var result: ManagedBotSendResult = ManagedBotSendResult.Accepted(120)

        override fun credential(
            bot: Long,
            revision: Long,
        ): String? {
            credentialLookups.add(bot)
            check(!failGuestCredentialLookup || bot == MANAGER_BOT)
            return fixtureCredential(bot, revision).takeIf {
                bot in setOf(FIRST_BOT, SECOND_BOT, MANAGER_BOT) && revision in 1..2
            }
        }

        override fun send(
            bot: Long,
            revision: Long,
            delivery: ManagedBotDelivery,
        ): ManagedBotSendResult {
            calls += bot to revision
            assertEquals(CABINET_GUEST, delivery.recipient)
            return result
        }
    }

    protected fun fixtureInitData(
        bot: Long,
        revision: Long = 1,
        guest: Long = CABINET_GUEST,
    ) = WebAppInitDataTestHelper.createInitData(
        fixtureCredential(bot, revision),
        mapOf(
            "user" to WebAppInitDataTestHelper.encodeUser(guest),
            "auth_date" to Instant.now().epochSecond.toString(),
        ),
    )

    protected fun seedPrimaryUpdate(source: DataSource) {
        source.connection.use { connection ->
            connection.createStatement().use {
                it.executeUpdate(
                    "INSERT INTO webhook_update_dedup(update_id,first_seen_at,last_seen_at) VALUES ($UPDATE,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                )
            }
        }
    }

    protected fun seedPrimaryQueue(source: DataSource) {
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "INSERT INTO telegram_webhook_updates(update_id,payload_json,status) VALUES (?,?,'DONE')",
                ).use { statement ->
                    statement.setLong(1, UPDATE)
                    statement.setString(2, "{}")
                    statement.executeUpdate()
                }
        }
    }

    protected companion object {
        const val PRIMARY_BOT = 111111L
        const val MANAGER_BOT = 821001L
        const val FIRST_BOT = 821002L
        const val SECOND_BOT = 821003L
        const val UPDATE = 300L

        fun fixtureCredential(
            bot: Long,
            revision: Long,
        ) = "$bot:synthetic_revision_${revision}_fixture"
    }
}

@Tag("it")
class ManagedClubBotPreviewPostgresIT : ManagedClubBotPreviewRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

@Tag("it")
class ManagedClubBotPreviewConfigurationPostgresIT : ManagedClubBotPreviewConfigurationTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
