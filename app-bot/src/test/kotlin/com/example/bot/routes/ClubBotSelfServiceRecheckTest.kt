package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.ManagedBotPilot
import com.example.bot.data.client.onboarding.ManagedBotPilotScope
import com.example.bot.data.client.onboarding.ManagedBotPilotSignal
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installClientContextAuth
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.webapp.TEST_BOT_TOKEN
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

internal open class ClubBotSelfServiceRecheckTest : CheckedClubBotFixture() {
    // Stop V116 exactly after owner confirmation, before provisioning or registering a child webhook.
    private fun handover(
        bind: Boolean = true,
        block: Session.() -> Unit,
    ) = databaseAt("116") { db ->
        val test = prepare(db)
        val club = test.club.toLong()
        ClubBotHttpFixture(clock).use { http ->
            val scope = ManagedBotPilotScope(http.manager, 111111, club, RECIPIENT)
            val pilot = ManagedBotPilot(db, scope, clock)
            runBlocking {
                clock.advance(-86400)
                val request = pilot.begin(owner(), club)
                assertTrue(pilot.receive(ManagedBotPilotSignal.Start(11, RECIPIENT, request.id, clock.now)))
                clock.advance(2)
                assertTrue(pilot.receive(ManagedBotPilotSignal.Created(12, RECIPIENT, bot, clock.now)))
                assertTrue(pilot.receive(ManagedBotPilotSignal.Observed(13, RECIPIENT, bot)))
                val revision = checkNotNull(pilot.state(owner(), club)).version
                pilot.confirm(owner(), club, request.id, revision, bot, http.handle(bot))
                clock.advance(86400)
            }
            upgradeClubFixture(db)
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM managed_bot_pilot_connections"))
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM club_bot_observations"))
            assertTrue(http.hooks.isEmpty())
            val session = Session(db, test, http)
            if (bind) session.host { session.bind(this) }
            session.block()
            assertEquals("3", db.scalar("SELECT COUNT(*) FROM managed_bot_pilot_updates"))
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM managed_bot_pilot_connections"))
        }
    }

    private inner class Session(
        val db: DataSource,
        private val test: Fixture,
        val http: ClubBotHttpFixture,
    ) {
        val other = test.other.toLong()
        val path = root(test.club)
        val club = test.club.toLong()
        val store get() = http.service.store

        fun host(block: suspend ApplicationTestBuilder.() -> Unit) =
            testApplication {
                application {
                    install(ContentNegotiation) { json() }
                    installJsonErrorPages()
                    val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
                    installClientContextAuth(platform)
                    val clubs = setOf(club, other)
                    val platformCabinet =
                        GuestCabinetRepository(
                            db,
                            null,
                            clock,
                            PhoneCipher("disposable test key"),
                            publication = GuestPublication(clubs),
                        )
                    guestCabinetRoutes(platformCabinet) { TEST_BOT_TOKEN }
                    http.install(this, db, platform, clubs, publicationApproved = false)
                }
                startApplication()
                block()
            }

        suspend fun bind(app: ApplicationTestBuilder) =
            with(app) {
                val initial = ok(path, RECIPIENT)
                assertEquals("false", initial.string("publicationApproved"))
                ok("$path/commands", RECIPIENT, begin(initial))
                val pending = ok(path, RECIPIENT)
                val choice =
                    pending
                        .getValue("candidates")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(http.handle(bot), choice.string("username"))
                val candidate = obj("candidate" to choice.string("key"))
                ok("$path/commands", RECIPIENT, command(pending, "BIND", candidate))
                ok("$path/sync", RECIPIENT, obj("version" to ok(path, RECIPIENT).string("version")))
                assertTrue(store.current(http.entry(bot)).previousHook.isEmpty())
            }

        suspend fun state() = store.state(owner(), club)

        fun changeOne(sql: String) {
            db.connection.use { connection ->
                connection.createStatement().use { assertEquals(1, it.executeUpdate(sql)) }
            }
        }

        suspend fun recheck(
            app: ApplicationTestBuilder,
            expire: Boolean,
        ) {
            val paused = state()
            assertEquals("PAUSED", paused.string("status"))
            val request = command(paused, "RECHECK")
            if (expire) {
                // The simulated clock is now an hour ahead of Ktor's platform authentication clock.
                store.command(owner(), club, request)
            } else {
                app.ok("$path/commands", RECIPIENT, request)
            }
            assertEquals("true", store.command(owner(), club, request).string("replay"))
            assertEquals("PREPARING", state().string("status"))
            sync()
        }

        suspend fun grantStatus() {
            val view = state()
            val team = view.getValue("team").jsonArray
            val manager = team.single { it.jsonObject.string("role") == "CLUB_MANAGER" }.jsonObject
            val data =
                buildJsonObject {
                    put("assignment", manager.getValue("id"))
                    put("assignmentVersion", manager.getValue("version"))
                    put("permissions", JsonArray(listOf(JsonPrimitive("STATE"))))
                }
            store.command(owner(), club, command(view, "GRANT", data))
            assertEquals("CHECK", store.state(owner().copy(telegramUserId = SECOND_MANAGER), club).string("status"))
        }

        suspend fun sync() = http.service.progress(store.forSync(owner(), club), owner())
    }

    private suspend fun ApplicationTestBuilder.home(
        entry: String,
        club: Long,
        signature: String,
        visit: String = "",
    ) = client
        .get("/api/branded/$entry/guest-cabinet?club=$club") {
            header("X-Telegram-Init-Data", signature)
            header("X-Club-Visit", visit)
        }.status

    @Test
    fun `closed V116 bot opens entry and home alongside platform bookings`() =
        handover {
            host {
                val entry = http.entry(bot)
                val visit = visitKey(start(http, entry))
                clock.advance(5)
                val raw = http.sign(bot, RECIPIENT)
                val url = "/api/branded/$entry/guest-cabinet/entry"
                val response = client.get(url) { header("X-Telegram-Init-Data", raw) }
                assertEquals(HttpStatusCode.OK, response.status)
                val directory = Json.parseToJsonElement(response.bodyAsText()).jsonObject
                assertEquals(club.toString(), directory.string("managedClubId"))
                assertEquals("false", directory.string("canBrowseCatalogue"))
                val visibleClubs = directory.getValue("clubs").jsonArray
                assertEquals(club.toString(), visibleClubs.single().jsonObject.string("id"))
                assertFalse(store.current(entry).visited)
                assertEquals(HttpStatusCode.OK, home(entry, club, raw, visit))
                assertTrue(store.current(entry).visited)
                // Mapped clubs are fenced even before platform authentication or layout lookup.
                assertEquals(HttpStatusCode.NotFound, client.get("/api/clubs/$club/layout").status)
                assertEquals(HttpStatusCode.Unauthorized, client.get("/api/clubs/999999/layout").status)
                for (platform in listOf("/api/me/bookings", "/api/guest-cabinet/entry")) {
                    assertEquals(HttpStatusCode.OK, requestAs(platform, RECIPIENT).status)
                    val rejected = client.get(platform) { header("X-Telegram-Init-Data", raw) }
                    assertEquals(HttpStatusCode.Unauthorized, rejected.status)
                }
            }
        }

    @Test
    fun `branded guest routes use the child proof and reject foreign clubs and platform credentials`() =
        handover {
            host {
                val entry = http.entry(bot)
                start(http, entry)
                clock.advance(2)
                val raw = http.sign(bot, RECIPIENT)
                val base = "/api/branded/$entry"
                val paths =
                    listOf(
                        "guest-cabinet/clubs/$club/visits",
                        "guest-cabinet-invitations/clubs/$club",
                        "guest-club-support/$club/tickets/my",
                        "guest-club-news/clubs/$club",
                        "guest-club-music/$club",
                        "guest-club-music/$club/favourites",
                    )
                for (path in paths) {
                    val url = "$base/$path"
                    val response = client.get(url) { header("X-Telegram-Init-Data", raw) }
                    assertEquals(HttpStatusCode.OK, response.status, path)
                    assertEquals(HttpStatusCode.NotFound, requestAs(url, RECIPIENT).status, path)
                    val otherUrl = "$base/" + path.replace("/$club", "/$other")
                    val foreign = client.get(otherUrl) { header("X-Telegram-Init-Data", raw) }
                    assertEquals(HttpStatusCode.NotFound, foreign.status, path)
                }
                // Only an authenticated request for this club reaches the registration payload validator.
                val preview = "$base/guest-list-registration/clubs/$club/preview"
                val invalid =
                    client.post(preview) {
                        header("X-Telegram-Init-Data", raw)
                        setBody("{}")
                    }
                assertEquals(HttpStatusCode.BadRequest, invalid.status)
                assertTrue(invalid.bodyAsText().contains("validation_error"))
                assertEquals(HttpStatusCode.NotFound, requestAs(preview, RECIPIENT, obj()).status)
            }
        }

    @Test
    fun `entry has no fallback for missing foreign expired or tampered signatures`() =
        handover {
            host {
                val entry = http.entry(bot)
                start(http, entry)
                clock.advance(2)
                val url = "/api/branded/$entry/guest-cabinet/entry"
                val raw = http.sign(bot, RECIPIENT)

                suspend fun status(proof: String) = client.get(url) { header("X-Telegram-Init-Data", proof) }.status

                assertEquals(HttpStatusCode.Unauthorized, client.get(url).status)
                assertEquals(HttpStatusCode.NotFound, status(signed(RECIPIENT)))
                assertEquals(HttpStatusCode.NotFound, status(http.sign(bot + 1, RECIPIENT)))
                assertEquals(HttpStatusCode.NotFound, status(http.sign(bot, FOREIGN)))
                assertEquals(HttpStatusCode.NotFound, status(http.sign(bot, RECIPIENT, hmacOnly = true)))
                // The HMAC is valid for this bot, but the Telegram signature is for another bot.
                val foreignProof = http.sign(bot, RECIPIENT, proofBot = bot + 1)
                assertEquals(HttpStatusCode.NotFound, status(foreignProof))
                val tampered = raw.dropLast(1) + if (raw.last() == '0') '1' else '0'
                assertEquals(HttpStatusCode.NotFound, status(tampered))
                assertEquals(HttpStatusCode.NotFound, home(entry, other, raw))
                val forbidden = client.get("$url?initData=forbidden") { header("X-Telegram-Init-Data", raw) }
                assertEquals(HttpStatusCode.Unauthorized, forbidden.status)
                for (query in listOf("entry=other", "clubId=$other", "clientId=2")) {
                    val response = client.get("$url?$query") { header("X-Telegram-Init-Data", raw) }
                    assertEquals(HttpStatusCode.NotFound, response.status, query.substringBefore('='))
                }
                assertEquals(HttpStatusCode.OK, status(raw))
                clock.advance(301)
                assertEquals(HttpStatusCode.NotFound, status(raw))
                assertEquals(HttpStatusCode.OK, status(http.sign(bot, RECIPIENT)))
            }
        }

    @Test
    fun `V116 confirmation without webhook survives two pauses and owner rechecks across restarts`() = resume(false)

    @Test
    fun `hourly expiry of the V116 bot requires new proof even after restart`() = resume(true)

    private fun resume(expire: Boolean) =
        handover {
            var oldEntry = ""
            var oldSignature = ""
            var oldChallenge = ""
            var oldVisit = ""
            repeat(3) { cycle ->
                host {
                    if (cycle > 0) recheck(this, expire)
                    val entry = http.entry(bot)
                    assertNotEquals(oldEntry, entry)
                    val check = store.current(entry)
                    assertEquals("CHECK", check.phase)
                    assertEquals(bot, check.bot)
                    assertFalse(check.started || check.visited)
                    assertEquals(0L, check.proofUntil)
                    assertNotEquals(oldChallenge, check.challenge)
                    val staff = owner().copy(telegramUserId = SECOND_MANAGER)
                    assertFailsWith<OnboardingFailure> { store.state(staff, club) }
                    clock.advance(2)
                    assertEquals(HttpStatusCode.NotFound, home(entry, club, http.sign(bot, RECIPIENT)))
                    if (cycle > 0) {
                        assertFailsWith<OnboardingFailure> {
                            store.acceptStart(check, RECIPIENT, 91, oldChallenge, clock.now.epochSecond, oldVisit)
                        }
                    }
                    val sentAt = clock.now.epochSecond
                    val visit = visitKey(start(http, entry, 50L + cycle))
                    assertNotEquals(oldVisit, visit)
                    clock.advance(2)
                    val signed = http.sign(bot, RECIPIENT)
                    if (cycle > 0) {
                        assertEquals(HttpStatusCode.NotFound, home(oldEntry, club, signed, visit))
                        assertEquals(HttpStatusCode.NotFound, home(entry, club, oldSignature, visit))
                        assertEquals(HttpStatusCode.OK, home(entry, club, signed, oldVisit))
                        assertFalse(store.current(entry).visited)
                    }
                    assertEquals(HttpStatusCode.NotFound, home(entry, club, http.sign(bot, FOREIGN), visit))
                    assertEquals(HttpStatusCode.OK, home(entry, club, signed, visit))
                    sync()
                    assertTrue(store.current(entry).visited)
                    assertEquals("true", state().string("ready"))
                    assertEquals(sentAt + 3600, store.current(entry).proofUntil)
                    assertFailsWith<OnboardingFailure> { store.state(staff, club) }
                    grantStatus()
                    if (cycle == 2) return@host
                    oldEntry = entry
                    oldChallenge = check.challenge
                    oldSignature = signed
                    oldVisit = visit
                    if (expire) {
                        clock.advance(sentAt + 3600 - clock.now.epochSecond)
                    } else {
                        ok("$path/commands", RECIPIENT, command(state(), "PAUSE"))
                    }
                    assertEquals(HttpStatusCode.NotFound, home(entry, club, http.sign(bot, RECIPIENT)))
                    assertEquals(false, http.service.supportReply(entry, club, RECIPIENT, "test"))
                }
            }
            assertEquals(3, http.calls.count { it == "setWebhook" })
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM club_bot_observations"))
            assertTrue(http.sent.isEmpty())
        }

    @Test
    fun `a transfer racing recheck wins over the pilot and a late or incomplete event cannot revive it`() =
        handover {
            host {
                store.command(owner(), club, command(state(), "PAUSE"))
                val request = command(state(), "RECHECK")
                val outcome =
                    coroutineScope {
                        val result = async { requestAs("$path/commands", RECIPIENT, request).status }
                        store.observe(20, FOREIGN, bot, http.handle(bot))
                        result.await()
                    }
                assertTrue(outcome == HttpStatusCode.Conflict || outcome == HttpStatusCode.OK)
                assertEquals("PAUSED", state().string("status"))
                store.observe(19, RECIPIENT, bot, http.handle(bot))
                val retry = command(state(), "RECHECK")
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", RECIPIENT, retry).status)
                assertEquals(HttpStatusCode.OK, observe(observed(21, FOREIGN, bot), http.webhook).status)
            }
            host {
                assertEquals(HttpStatusCode.OK, observe(event(http, 18), http.webhook).status)
                val retry = command(state(), "RECHECK")
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", RECIPIENT, retry).status)
                assertEquals("PAUSED", state().string("status"))
                assertEquals(1, http.calls.count { it == "setWebhook" })
                assertEquals("21", db.scalar("SELECT update_number FROM club_bot_observations"))
                assertEquals(HttpStatusCode.OK, observe(observed(22, RECIPIENT, bot), http.webhook).status)
                val incomplete = command(state(), "RECHECK")
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", RECIPIENT, incomplete).status)
                // A pre-fix V117 could leave just OBSERVED in the installation history.
                changeOne("DELETE FROM club_bot_observations WHERE bot_id=$bot")
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", RECIPIENT, incomplete).status)
                assertEquals(HttpStatusCode.OK, observe(event(http, 23), http.webhook).status)
                ok("$path/commands", RECIPIENT, command(state(), "RECHECK"))
                sync()
                assertFalse(store.current(http.entry(bot)).started)
            }
        }

    @Test
    fun `incomplete observations before binding prevent stale pilot choices even without an installation`() =
        handover(bind = false) {
            host {
                ok("$path/commands", RECIPIENT, begin(state()))
                val pending = state()
                val old =
                    pending
                        .getValue("candidates")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("key")
                val bind = command(pending, "BIND", obj("candidate" to old))
                assertEquals(HttpStatusCode.OK, observe(observed(21, FOREIGN, bot), http.webhook).status)
                assertTrue(state().getValue("candidates").jsonArray.isEmpty())
                assertEquals(HttpStatusCode.Conflict, requestAs("$path/commands", RECIPIENT, bind).status)
                assertEquals(HttpStatusCode.OK, observe(event(http, 20), http.webhook).status)
                assertTrue(state().getValue("candidates").jsonArray.isEmpty())
                assertEquals(HttpStatusCode.OK, observe(observed(22, RECIPIENT, bot), http.webhook).status)
                assertTrue(state().getValue("candidates").jsonArray.isEmpty())
                val key = db.scalar("SELECT observation_id FROM club_bot_observations")
                val forged = command(state(), "BIND", obj("candidate" to key))
                assertEquals(HttpStatusCode.Conflict, requestAs("$path/commands", RECIPIENT, forged).status)
                assertTrue(http.hooks.isEmpty())
            }
        }

    @Test
    fun `no recheck by staff or under a different business ownership record`() =
        handover {
            host {
                clock.advance(2)
                start(http, http.entry(bot))
                grantStatus()
                store.command(owner(), club, command(state(), "PAUSE"))
                val request = command(state(), "RECHECK")
                for (user in listOf(SECOND_MANAGER, THIRD_MANAGER, FOREIGN)) {
                    assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", user, request).status)
                }
                val clientId = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
                val userId = db.scalar("SELECT user_id FROM client_business_owners WHERE client_id=$clientId")
                changeOne(
                    "UPDATE client_memberships SET version=version+1 WHERE client_id=$clientId AND user_id=$userId",
                )
                changeOne("UPDATE client_business_owners SET member_version=member_version+1 WHERE client_id=$clientId")
                assertEquals("RECOVERY", state().string("status"))
                assertEquals(HttpStatusCode.Conflict, requestAs("$path/commands", RECIPIENT, request).status)
            }
        }

    @Test
    fun `a different bot or disputed or cancelled pilot cannot authorize recheck`() =
        handover {
            host {
                store.command(owner(), club, command(state(), "PAUSE"))
                val request = command(state(), "RECHECK")
                val changes =
                    listOf(
                        "UPDATE managed_bot_pilot_intents SET bot_id=bot_id+1",
                        "UPDATE managed_bot_pilot_intents SET bot_id=$bot, review_required=TRUE",
                        "UPDATE managed_bot_pilot_intents SET review_required=FALSE, owner_ref='obsolete'",
                    )
                val original = db.scalar("SELECT owner_ref FROM managed_bot_pilot_intents")
                for (change in changes) {
                    changeOne(change)
                    assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", RECIPIENT, request).status)
                }
                changeOne("UPDATE managed_bot_pilot_intents SET owner_ref='$original'")
                changeOne("INSERT INTO managed_bot_pilot_cancellations SELECT id FROM managed_bot_pilot_intents")
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/commands", RECIPIENT, request).status)
                assertEquals("PAUSED", state().string("status"))
            }
        }
}

@Tag("it")
internal class ClubBotSelfServiceRecheckPostgresIT : ClubBotSelfServiceRecheckTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
