package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.ClubBotRelease
import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.OnboardingMutation
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installClientContextAuth
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.webapp.TEST_BOT_TOKEN
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal open class ClubBotSelfServiceFixture : GuestCabinetRoutesFixture() {
    protected val clock = PilotClock()

    override fun signingInstant() = clock.initial

    protected val bot = 821233L
    protected val header = "X-Telegram-Bot-Api-Secret-Token"

    protected suspend fun <T> whileChecking(
        http: ClubBotHttpFixture,
        action: suspend () -> T,
        change: suspend () -> Unit,
    ): T =
        coroutineScope {
            val count = http.calls.count { it == "getManagedBotToken" }
            val release = java.util.concurrent.CountDownLatch(1)
            http.release = release
            val result = async { action() }
            try {
                kotlinx.coroutines.withTimeout(3000) {
                    while (http.calls.count { it == "getManagedBotToken" } == count) kotlinx.coroutines.delay(5)
                }
                change()
            } finally {
                http.release = null
                release.countDown()
            }
            result.await()
        }

    protected suspend fun welcome(
        http: ClubBotHttpFixture,
        club: Long,
        message: String,
    ) {
        val store = http.service.store
        val before = store.state(owner(), club)
        store.command(owner(), club, command(before, "SAVE", obj("field" to "WELCOME", "value" to message)))
        assertEquals(before["editorScope"], store.state(owner(), club)["editorScope"])
    }

    protected fun visitKey(reply: String) =
        UUID.fromString(reply.substringAfter("#visit=").substringBefore('"')).toString()

    protected fun owner() = OnboardingActor(RECIPIENT, "platform", managerAuthenticatedAt = clock.now)

    protected fun root(club: String) = "/api/client/clubs/$club/telegram-bot"

    protected fun command(
        state: JsonObject,
        action: String,
        data: JsonObject = empty,
    ) = JsonObject(
        data +
            obj(
                "version" to state.string("version"),
                "action" to action,
                "commandId" to UUID.randomUUID().toString(),
            ),
    )

    protected fun begin(state: JsonObject) =
        command(
            state,
            "REQUEST",
            buildJsonObject {
                put("username", "SuggestedBot")
                put("settings", obj("NAME" to "Test club", "WELCOME" to "  Добро пожаловать  "))
            },
        )

    protected fun event(
        http: ClubBotHttpFixture,
        update: Long,
    ): JsonObject = http.observation(update, RECIPIENT, bot)

    protected suspend fun ApplicationTestBuilder.observe(
        event: JsonObject,
        secret: String,
    ) = client.post("/telegram/club-manager") {
        header(header, secret)
        setBody(event.toString())
    }

    protected fun fixture(
        continuous: Boolean = false,
        block: suspend ApplicationTestBuilder.(DataSource, Fixture, ClubBotHttpFixture) -> Unit,
    ) = database { db ->
        val test = prepare(db)
        db.enableTestStream(test.club, "BOOKING")
        ClubBotHttpFixture(clock).use { http ->
            testApplication {
                application {
                    install(ContentNegotiation) { json() }
                    installJsonErrorPages()
                    val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
                    installClientContextAuth(platform, includePlatformOnboarding = false)
                    val club = test.club.toLong()
                    val targets =
                        if (continuous) {
                            val ownerClient = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
                            setOf(ClubBotRelease(http.manager, ownerClient.toLong(), club, bot))
                        } else {
                            emptySet()
                        }
                    http.install(this, db, platform, setOf(club, test.other.toLong()), releases = targets)
                }
                block(db, test, http)
            }
        }
    }
}

internal open class ClubBotSelfServiceTest : ClubBotSelfServiceFixture() {
    @Test
    fun `late events remain unassigned across expiry cancellation restart and simultaneous confirmations`() =
        database { db ->
            val fixture = prepare(db)
            val clubs = setOf(fixture.club.toLong(), fixture.other.toLong())

            fun store() = ClubBotStore(db, 922001, 111111, clubs, GuestPublication(clubs), clock)
            runBlocking {
                val a = clubs.first()
                val b = clubs.last()
                val service = store()
                val attempt = begin(service.state(owner(), a))
                val receipt = service.command(owner(), a, attempt)
                assertEquals("1", receipt.string("version"))
                assertEquals("true", store().command(owner(), a, attempt).string("replay"))
                val old = service.state(owner(), a)
                clock.advance(86401)
                assertEquals("EXPIRED", store().state(owner(), a).string("status"))
                service.command(owner(), b, begin(service.state(owner(), b)))
                service.observe(1, RECIPIENT, bot, "ActualBot")
                service.observe(1, RECIPIENT, bot, "OtherBot")
                service.observe(2, FOREIGN, bot + 1, "ForeignBot")
                val second = store().state(owner(), b)
                assertEquals("REQUEST", second.string("status"))
                val candidate =
                    second
                        .getValue("candidates")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals("ActualBot", candidate.string("username"))
                val choice = obj("candidate" to candidate.string("key"))
                assertFailsWith<OnboardingFailure> { service.command(owner(), a, command(old, "BIND", choice)) }
                service.command(owner(), a, command(old, "CANCEL"))
                service.command(owner(), a, begin(store().state(owner(), a)))
                val both = listOf(a, b).associateWith { command(store().state(owner(), it), "BIND", choice) }
                val results =
                    coroutineScope {
                        both
                            .map { (club, body) ->
                                async {
                                    try {
                                        store().command(owner(), club, body)
                                        true
                                    } catch (_: OnboardingFailure) {
                                        false
                                    }
                                }
                            }.map { it.await() }
                    }
                assertEquals(1, results.count { it })
                val selected = if (results.first()) a else b
                assertEquals("PREPARING", store().state(owner(), selected).string("status"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM club_bot_installations WHERE active_bot=$bot"))
                store().observe(3, RECIPIENT, bot, "ActualBot")
                assertEquals("PAUSED", service.state(owner(), selected).string("status"))
                assertEquals("3", db.scalar("SELECT COUNT(*) FROM club_bot_events"))
            }
        }

    @Test
    fun `authenticated manager only owner only private start proof publication guest scope and disconnect`() =
        publishedBooking(false)

    @Test
    fun `cancellation committed during token lookup supersedes the confirmation before sending`() =
        publishedBooking(true)

    private fun publishedBooking(cancelDuringCheck: Boolean) =
        fixture { db, test, http ->
            val path = root(test.club)

            suspend fun read() = ok(path, RECIPIENT)

            suspend fun change(
                action: String,
                data: JsonObject = empty,
            ) = ok("$path/commands", RECIPIENT, command(read(), action, data))
            val initial = read()
            assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER).status)
            val create = begin(initial)
            ok("$path/commands", RECIPIENT, create)
            assertEquals("true", ok("$path/commands", RECIPIENT, create).string("replay"))
            val event = event(http, 1)
            assertEquals(HttpStatusCode.NotFound, observe(event, "wrong").status)
            assertEquals(HttpStatusCode.OK, observe(event, http.webhook).status)
            assertEquals(HttpStatusCode.OK, observe(event, http.webhook).status)
            val key =
                read()
                    .getValue("candidates")
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("key")
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs(
                    "$path/commands",
                    RECIPIENT,
                    command(
                        read(),
                        "BIND",
                        obj(
                            "candidate" to UUID.randomUUID().toString(),
                        ),
                    ),
                ).status,
            )
            change("BIND", obj("candidate" to key))
            http.loseReply = "setWebhook"
            ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))
            val check = read()
            assertEquals("CHECK", check.string("status"))
            assertFalse("setMyName" in http.calls)
            assertEquals(1, http.calls.count { it == "setWebhook" })
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs("$path/commands", RECIPIENT, command(check, "PUBLISH")).status,
            )
            val entry = http.entry(bot)
            val api = "/api/branded/$entry/guest-cabinet"
            clock.advance(2)

            suspend fun guest(
                raw: String,
                url: String = "$api/entry",
            ) = client.get(url) { header("X-Telegram-Init-Data", raw) }
            assertEquals(HttpStatusCode.NotFound, guest(http.sign(bot, RECIPIENT)).status)

            suspend fun start(
                id: Long,
                sender: Long,
                proof: String,
            ) = client
                .post("/telegram/club-bot/$entry") {
                    header(header, http.secrets.getValue(bot))
                    setBody(
                        message(id, sender, clock.instant(), true, "text", JsonPrimitive("/start $proof")).toString(),
                    )
                }.bodyAsText()
            val proof = check.string("preview").substringAfter("start=")
            assertFalse(start(5, FOREIGN, proof).contains("sendMessage"))
            assertFalse(start(6, RECIPIENT, "bogus").contains("sendMessage"))
            val reply = start(1, RECIPIENT, proof)
            assertTrue(reply.contains("sendMessage"))
            val visit = visitKey(reply)
            clock.advance(1)
            ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))
            assertTrue("setMyName" in http.calls)
            assertFalse(start(1, RECIPIENT, proof).contains("sendMessage"))
            assertEquals(HttpStatusCode.NotFound, guest(http.sign(bot, RECIPIENT, true)).status)
            assertEquals(HttpStatusCode.NotFound, guest(http.sign(bot + 1, RECIPIENT)).status)
            assertEquals(HttpStatusCode.NotFound, guest(http.sign(bot, FOREIGN)).status)
            val user = http.sign(bot, RECIPIENT)
            assertEquals(HttpStatusCode.OK, guest(user).status)
            assertEquals("false", read().string("visited"))
            val home = "$api?club=${test.club}"
            assertEquals(HttpStatusCode.OK, guest(user, home).status)
            JdbcClientOnboardingRepository(db, OWNER, clock).mutate(
                owner(),
                OnboardingMutation.CLUB_PROFILE_UPDATE,
                test.club.toLong(),
                obj("name" to "Зал", "description" to "Танцы", "expectedVersion" to "1"),
                UUID.randomUUID().toString(),
            )
            val refreshed = guest(user, home)
            assertEquals(HttpStatusCode.OK, refreshed.status)
            val venue =
                kotlinx.serialization.json.Json
                    .parseToJsonElement(refreshed.bodyAsText())
                    .jsonObject
            assertEquals("Зал", venue.string("name"))
            assertEquals("Танцы", venue.string("description"))
            assertEquals("false", read().string("visited"))
            assertEquals(
                HttpStatusCode.OK,
                client
                    .get(home) {
                        header("X-Telegram-Init-Data", user)
                        header("X-Club-Visit", visit)
                    }.status,
            )
            assertEquals("true", read().string("visited"))
            change("PUBLISH")
            ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))
            assertEquals("PUBLIC", read().string("status"))
            val publicLink = read().string("link")
            assertFalse(publicLink.contains(entry))
            assertTrue(start(400, FOREIGN, publicLink.substringAfter("start=")).contains("sendMessage"))
            assertFalse(start(401, FOREIGN, "club_wrong").contains("sendMessage"))
            val foreign = http.sign(bot, FOREIGN)
            assertEquals(HttpStatusCode.OK, guest(foreign, "$api?club=${test.club}").status)
            assertEquals(HttpStatusCode.NotFound, guest(foreign, "$api?club=${test.other}").status)
            assertEquals(HttpStatusCode.NotFound, guest(foreign, "$api/clubs/${test.other}/visits").status)
            assertEquals(HttpStatusCode.NotFound, guest(foreign, "$api/entry?clientId=5").status)
            assertEquals("2", db.scalar("SELECT COUNT(*) FROM club_bot_events WHERE update_id=1"))
            val support = "/api/branded/$entry/guest-club-support"
            assertEquals(HttpStatusCode.OK, guest(foreign, "$support/${test.club}/tickets/my").status)
            assertEquals(HttpStatusCode.NotFound, guest(foreign, "$support/${test.other}/tickets/my").status)
            assertEquals(HttpStatusCode.NotFound, guest(user, "$support/${test.club}/staff/clubs").status)
            verifyConcurrentChecksAndSupport(http, entry, test.club.toLong(), foreign)
            val delivery =
                brandedCheckout(db, test, http, api, http.sign(bot, CABINET_GUEST), foreign, cancelDuringCheck)
            if (cancelDuringCheck) {
                assertEquals("SUPERSEDED", db.scalar("SELECT status FROM guest_booking_notices WHERE kind='CONFIRMED'"))
                assertTrue(http.sent.isEmpty())
                http.loseReply = "sendMessage"
                assertTrue(delivery.runOnce())
                assertEquals("UNKNOWN", db.scalar("SELECT status FROM guest_booking_notices WHERE kind='CANCELLED'"))
                assertFalse(delivery.runOnce())
                assertEquals(bot, http.sent.single().first)
                return@fixture
            }
            change("DISCONNECT")
            assertTrue(delivery.runOnce())
            assertEquals("BOT_INACTIVE", db.scalar("SELECT outcome FROM guest_booking_notices WHERE kind='CANCELLED'"))
            assertEquals(1, http.sent.size)
            assertEquals(HttpStatusCode.NotFound, guest(foreign).status)
            ok("$path/commands", RECIPIENT, begin(read()))
            change("BIND", obj("candidate" to key))
            ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))
            assertTrue(http.entry(bot) != entry)
            assertEquals(HttpStatusCode.NotFound, guest(user).status)
            observe(event(http, 3), http.webhook)
            assertEquals("PAUSED", read().string("status"))
        }

    @Test
    fun `rate limits unknown writes grants and revoked assignments never bypass current rights`() =
        fixture { db, test, http ->
            val path = root(test.club)

            suspend fun read() = ok(path, RECIPIENT)

            suspend fun sync() = ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))

            suspend fun change(
                action: String,
                data: JsonObject = empty,
            ) = ok("$path/commands", RECIPIENT, command(read(), action, data))
            ok("$path/commands", RECIPIENT, begin(read()))
            observe(event(http, 4), http.webhook)
            val selected =
                read()
                    .getValue("candidates")
                    .jsonArray
                    .single()
                    .jsonObject
            change("BIND", obj("candidate" to selected.string("key")))
            http.limit = "getManagedBotToken"
            sync()
            assertEquals("WAIT", read().string("issue"))
            sync()
            assertEquals(1, http.calls.count { it == "getManagedBotToken" })
            clock.advance(4)
            sync()
            val proof = read().string("preview").substringAfter("start=")
            val started =
                client.post("/telegram/club-bot/${http.entry(bot)}") {
                    header(header, http.secrets.getValue(bot))
                    setBody(
                        message(8, RECIPIENT, clock.instant(), true, "text", JsonPrimitive("/start $proof"))
                            .toString(),
                    )
                }
            assertTrue(started.bodyAsText().contains("sendMessage"))
            http.failNext = "setMyName"
            sync()
            assertEquals("UNCERTAIN", read().string("issue"))
            sync()
            assertEquals(1, http.calls.count { it == "setMyName" })
            change("RETRY")
            sync()
            assertEquals("CHECK", read().string("status"))
            for ((role, account) in mapOf("CLUB_MANAGER" to SECOND_MANAGER, "FLOOR_MANAGER" to THIRD_MANAGER)) {
                val person =
                    read()
                        .getValue("team")
                        .jsonArray
                        .single { it.jsonObject.string("role") == role }
                        .jsonObject

                suspend fun grant(vararg selected: String) =
                    change(
                        "GRANT",
                        buildJsonObject {
                            put("assignment", person.getValue("id"))
                            put("assignmentVersion", person.getValue("version"))
                            put("permissions", JsonArray(selected.map(::JsonPrimitive)))
                        },
                    )
                for (permission in listOf("LINK", "STATE", "APPEARANCE", "MENU", "WELCOME")) {
                    grant(permission)
                    val state = ok(path, account)
                    assertEquals(JsonArray(listOf(JsonPrimitive(permission))), state["permissions"])
                    if (permission != "STATE") assertFalse("status" in state || "username" in state)
                    assertFalse("team" in state)
                    assertEquals(
                        HttpStatusCode.NotFound,
                        requestAs("$path/commands", account, command(state, "DISCONNECT")).status,
                    )
                    grant()
                    assertEquals(HttpStatusCode.NotFound, requestAs(path, account).status)
                }
                grant("LINK", "WELCOME")
                val stale = command(ok(path, account), "SAVE", obj("field" to "WELCOME", "value" to "Changed"))
                grant("LINK")
                assertEquals(HttpStatusCode.Conflict, requestAs("$path/commands", account, stale).status)
            }
            val item =
                read()
                    .getValue("team")
                    .jsonArray
                    .first()
                    .jsonObject
            val assigned = if (item.string("role") == "CLUB_MANAGER") SECOND_MANAGER else THIRD_MANAGER
            db.connection.use { connection ->
                connection
                    .prepareStatement(
                        "UPDATE client_role_assignments SET admission_epoch=admission_epoch+1 WHERE id=?",
                    ).use {
                        it.setObject(1, UUID.fromString(item.string("id")))
                        assertEquals(1, it.executeUpdate())
                    }
            }
            assertEquals(HttpStatusCode.NotFound, requestAs(path, assigned).status)
            assertEquals(
                HttpStatusCode.OK,
                requestAs(
                    path,
                    if (assigned ==
                        SECOND_MANAGER
                    ) {
                        THIRD_MANAGER
                    } else {
                        SECOND_MANAGER
                    },
                ).status,
            )
            change("ROTATE")
            sync()
            assertEquals("PAUSED", read().string("status"))
            assertEquals(1, http.calls.count { it == "replaceManagedBotToken" })
        }

    @Test
    fun `two owners with identical club names never share candidates or capabilities`() =
        database { db ->
            withApp(db) {
                val a = business(db).first.toLong()
                val b = business(db, customer = FOREIGN).first.toLong()
                val clubs = setOf(a, b)
                val store = ClubBotStore(db, 922001, 111111, clubs, GuestPublication(clubs), clock)
                val other = OnboardingActor(FOREIGN, "platform", managerAuthenticatedAt = clock.now)
                store.command(owner(), a, begin(store.state(owner(), a)))
                store.command(other, b, begin(store.state(other, b)))
                store.observe(1, RECIPIENT, bot, "FirstVenueBot")
                store.observe(2, FOREIGN, bot + 1, "SecondVenueBot")
                val first = store.state(owner(), a)
                val second = store.state(other, b)
                assertEquals(first["settings"], second["settings"])
                val mine =
                    first
                        .getValue("candidates")
                        .jsonArray
                        .single()
                        .jsonObject
                val theirs =
                    second
                        .getValue("candidates")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals("FirstVenueBot", mine.string("username"))
                assertEquals("SecondVenueBot", theirs.string("username"))
                assertFailsWith<OnboardingFailure> { store.state(owner(), b) }
                assertFailsWith<OnboardingFailure> {
                    store.command(owner(), a, command(first, "BIND", obj("candidate" to theirs.string("key"))))
                }
                store.command(owner(), a, command(first, "BIND", obj("candidate" to mine.string("key"))))
                store.command(other, b, command(second, "BIND", obj("candidate" to theirs.string("key"))))
                assertEquals("PREPARING", store.state(other, b).string("status"))
            }
        }

    private suspend fun verifyConcurrentChecksAndSupport(
        http: ClubBotHttpFixture,
        entry: String,
        club: Long,
        raw: String,
    ) {
        val api = http.service
        val before = http.calls.size
        http.delayRead = true
        try {
            coroutineScope {
                List(8) { async { api.guest(entry, raw) } }.forEach { assertEquals(FOREIGN, it.await().second.id) }
            }
        } finally {
            http.delayRead = false
        }
        val requests = http.calls.drop(before)
        val checks = requests.count { it == "getManagedBotToken" }
        println("Concurrent guest checks: 8, Telegram requests: ${requests.size}, token requests: $checks")
        assertTrue(checks in 1..7)
        assertEquals(checks * 5, requests.size)
        val pauses = mutableListOf<Long>()

        suspend fun support() =
            com.example.bot.support.retryClubReply({
                pauses.add(it)
                clock.advance(it)
            }) {
                api.supportReply(entry, club, FOREIGN, "Встречаем у входа")
            }
        http.limit = "getManagedBotToken"
        assertEquals(true, support())
        assertEquals(listOf(3L), pauses)
        assertEquals(bot, http.sent.single().first)
        http.loseReply = "sendMessage"
        assertEquals(null, support())
        assertEquals(2, http.sent.size)
        http.limit = "sendMessage"
        assertEquals(true, support())
        assertEquals(3, http.sent.size)
        assertEquals(listOf(3L, 3L), pauses)
        http.backlog = 1
        assertFailsWith<com.example.bot.telegram.managed.ClubBotRetry> { support() }
        assertEquals(listOf(3L, 3L, 30L, 30L), pauses)
        assertEquals(3, http.sent.size)
        val cooled = http.calls.size
        assertFailsWith<OnboardingFailure> { api.guest(entry, raw) }
        assertEquals(cooled, http.calls.size)
        http.backlog = 0
        clock.advance(31)
        http.sent.clear()
        assertEquals(true, whileChecking(http, { support() }) { welcome(http, club, "Новое приветствие") })
        assertEquals(bot, http.sent.single().first)
        http.sent.clear()
    }

    private suspend fun ApplicationTestBuilder.brandedCheckout(
        db: DataSource,
        test: Fixture,
        http: ClubBotHttpFixture,
        api: String,
        user: String,
        foreign: String,
        cancelDuringCheck: Boolean,
    ): com.example.bot.workers.GuestBookingNoticeDelivery {
        val root = "$api/clubs/${test.club}"

        suspend fun postGuest(
            path: String,
            payload: JsonObject,
            key: String = UUID.randomUUID().toString(),
            raw: String = user,
        ) = client.post(root + path) {
            header("X-Telegram-Init-Data", raw)
            header("Content-Type", "application/json")
            header("Idempotency-Key", key)
            setBody(payload.toString())
        }
        val hold = postGuest("/holds", obj("nightId" to test.night, "tableId" to test.table))
        assertEquals(HttpStatusCode.OK, hold.status, hold.bodyAsText())
        val body =
            confirmation(
                test,
                kotlinx.serialization.json.Json
                    .parseToJsonElement(hold.bodyAsText())
                    .jsonObject,
                2,
            )
        val key = UUID.randomUUID().toString()
        val created = postGuest("/bookings", body, key)
        assertEquals(HttpStatusCode.OK, created.status, created.bodyAsText())
        val booking =
            kotlinx.serialization.json.Json
                .parseToJsonElement(created.bodyAsText())
                .jsonObject
                .string("id")
        assertEquals(created.bodyAsText(), postGuest("/bookings", body, key).bodyAsText())
        val queue =
            com.example.bot.data.client.onboarding
                .GuestBookingNoticeQueue(db, clock)
        var primary = 0
        val delivery =
            com.example.bot.workers.GuestBookingNoticeDelivery(
                queue,
                GuestPublication(setOf(test.club.toLong())),
                java.time.Instant.EPOCH,
                "main",
                clock,
                {
                    primary++
                    error("unexpected primary")
                },
                http.service::booking,
            )
        if (cancelDuringCheck) {
            assertTrue(
                whileChecking(http, { delivery.runOnce() }) {
                    assertEquals(
                        "PREPARING",
                        db.scalar("SELECT status FROM guest_booking_notices WHERE kind='CONFIRMED'"),
                    )
                    val repository =
                        com.example.bot.data.client.onboarding.GuestCabinetRepository(
                            db,
                            test.club.toLong(),
                            clock,
                            com.example.bot.data.privacy
                                .PhoneCipher("disposable cancellation"),
                        )
                    repository.cancel(
                        OnboardingActor(CABINET_GUEST, "platform"),
                        test.club.toLong(),
                        UUID.fromString(booking),
                    )
                    assertEquals("CANCELLED", db.scalar("SELECT status FROM bookings WHERE id='$booking'"))
                    assertTrue(http.sent.isEmpty())
                },
            )
            return delivery
        }
        http.limit = "getManagedBotToken"
        assertTrue(delivery.runOnce())
        assertTrue(http.sent.isEmpty())
        assertEquals("QUEUED", db.scalar("SELECT status FROM guest_booking_notices WHERE kind='CONFIRMED'"))
        assertFalse(delivery.runOnce())
        clock.advance(3)
        http.backlog = 1
        assertTrue(delivery.runOnce())
        assertTrue(http.sent.isEmpty())
        http.backlog = 0
        clock.advance(30)
        assertTrue(
            whileChecking(http, { delivery.runOnce() }) {
                db.connection.use { c ->
                    c.createStatement().use { stmt ->
                        stmt.executeUpdate("UPDATE clubs SET name='River Club' WHERE id=${test.club}")
                    }
                }
            },
        )
        assertEquals("REBUILD", db.scalar("SELECT outcome FROM guest_booking_notices WHERE kind='CONFIRMED'"))
        assertTrue(http.sent.isEmpty())
        assertTrue(
            whileChecking(http, { delivery.runOnce() }) {
                assertEquals("PREPARING", db.scalar("SELECT status FROM guest_booking_notices WHERE kind='CONFIRMED'"))
                assertEquals("3", db.scalar("SELECT attempts FROM guest_booking_notices WHERE kind='CONFIRMED'"))
                welcome(http, test.club.toLong(), "До встречи на вечеринке")
                assertTrue(http.sent.isEmpty())
            },
        )
        assertFalse(delivery.runOnce())
        assertEquals("SENT", db.scalar("SELECT status FROM guest_booking_notices WHERE kind='CONFIRMED'"))
        assertEquals(0, primary)
        val (sender, message) = http.sent.single()
        assertEquals(bot, sender)
        assertTrue(message.string("text").contains("River Club"))
        assertEquals(CABINET_GUEST.toString(), message.string("chat_id"))
        assertTrue(message.toString().contains("/club-bot/${http.entry(bot)}"))
        assertFalse(message.toString().contains("t.me/main"))
        val cancel = "/bookings/$booking/cancel"
        assertEquals(HttpStatusCode.NotFound, postGuest(cancel, obj(), raw = foreign).status)
        assertEquals(HttpStatusCode.OK, postGuest(cancel, obj()).status)
        return delivery
    }
}

internal open class ClubBotSelfServiceRecoveryTest : ClubBotSelfServiceFixture() {
    private suspend fun ApplicationTestBuilder.uploadAvatar(
        path: String,
        bytes: ByteArray,
        mime: String = "image/png",
    ) = client.post(path) {
        header("X-Telegram-Init-Data", signed(RECIPIENT))
        header(
            "Idempotency-Key",
            java.util.UUID
                .randomUUID()
                .toString(),
        )
        setBody(
            MultiPartFormDataContent(
                formData {
                    append(
                        "file",
                        bytes,
                        Headers.build {
                            append(HttpHeaders.ContentType, mime)
                            append(HttpHeaders.ContentDisposition, "filename=avatar.png")
                        },
                    )
                },
            ),
        )
    }

    @Test
    fun `two connections share only manager cooldown and a revoked generation cannot complete in flight`() =
        database { db ->
            val a = prepare(db).club.toLong()
            val b = prepare(db, customer = FOREIGN, eventId = 9200).club.toLong()
            ClubBotHttpFixture(clock).use { http ->
                testApplication {
                    application {
                        install(ContentNegotiation) { json() }
                        installJsonErrorPages()
                        val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
                        installClientContextAuth(platform, includePlatformOnboarding = false)
                        http.install(this, db, platform, setOf(a, b))
                    }
                    startApplication()
                    val api = http.service
                    val store = api.store

                    suspend fun activate(
                        club: Long,
                        user: Long,
                        id: Long,
                    ): String {
                        val who = OnboardingActor(user, "platform", managerAuthenticatedAt = clock.now)
                        store.observe(id, user, id, http.handle(id))
                        store.command(who, club, begin(store.state(who, club)))
                        val state = store.state(who, club)
                        val key =
                            state
                                .getValue("candidates")
                                .jsonArray
                                .single()
                                .jsonObject
                                .string("key")
                        store.command(who, club, command(state, "BIND", obj("candidate" to key)))
                        api.progress(store.forSync(who, club))
                        val record = store.current(http.entry(id))
                        assertTrue(
                            store.acceptStart(
                                record,
                                user,
                                1,
                                record.challenge,
                                clock.now.epochSecond,
                                UUID.randomUUID().toString(),
                            ),
                        )
                        return record.entry
                    }
                    val first = activate(a, RECIPIENT, bot)
                    val second = activate(b, FOREIGN, bot + 1)
                    clock.advance(3)
                    val raw = http.sign(bot, RECIPIENT)
                    val other = http.sign(bot + 1, FOREIGN)
                    http.limit = "getManagedBotToken"
                    assertFailsWith<OnboardingFailure> { api.guest(first, raw) }
                    val deferred = http.calls.size
                    assertFailsWith<OnboardingFailure> { api.guest(second, other) }
                    assertEquals(deferred, http.calls.size)
                    clock.advance(3)
                    assertEquals(b, api.guest(second, other).first.club)
                    assertFailsWith<OnboardingFailure> { api.guest(second, raw) }
                    val tokenRequests = http.calls.count { it == "getManagedBotToken" }
                    val latch = java.util.concurrent.CountDownLatch(1)
                    http.release = latch
                    coroutineScope {
                        val blocked = async { assertFailsWith<OnboardingFailure> { api.guest(first, raw) } }
                        kotlinx.coroutines.withTimeout(5000) {
                            while (http.calls.count { it == "getManagedBotToken" } == tokenRequests) {
                                kotlinx.coroutines.delay(5)
                            }
                        }
                        store.observe(bot + 30, FOREIGN, bot, http.handle(bot))
                        latch.countDown()
                        blocked.await()
                    }
                    http.release = null
                    assertEquals(b, api.guest(second, other).first.club)
                    assertEquals("PAUSED", store.state(owner(), a).string("status"))
                }
            }
        }

    @Test
    fun `each external step reconciles after response loss and control drift stops the old guest entry`() =
        fixture { db, test, http ->
            val path = root(test.club)

            suspend fun read() = ok(path, RECIPIENT)

            suspend fun sync() = ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))

            suspend fun change(
                action: String,
                data: JsonObject = empty,
            ) = ok("$path/commands", RECIPIENT, command(read(), action, data))
            ok("$path/commands", RECIPIENT, begin(read()))
            observe(event(http, 21), http.webhook)
            val offered =
                read()
                    .getValue("candidates")
                    .jsonArray
                    .single()
                    .jsonObject
            change("BIND", obj("candidate" to offered.string("key")))
            for (getter in listOf("getWebhookInfo", "getManagedBotToken", "getMe", "getManagedBotAccessSettings")) {
                http.failNext = getter
                sync()
                assertEquals("UNAVAILABLE", read().string("issue"))
                assertFalse("setWebhook" in http.calls)
            }
            http.loseReply = "setManagedBotAccessSettings"
            sync()
            val proof = read().string("preview").substringAfter("start=")
            val entry = http.entry(bot)
            clock.advance(1)
            val start = message(9, RECIPIENT, clock.instant(), true, "text", JsonPrimitive("/start $proof"))
            val reply =
                client.post("/telegram/club-bot/$entry") {
                    header(header, http.secrets.getValue(bot))
                    setBody(start.toString())
                }
            assertTrue(reply.bodyAsText().contains("sendMessage"))
            val oldVisit = visitKey(reply.bodyAsText())
            clock.advance(1)
            http.failNext = "setMyDescription"
            sync()
            assertEquals("UNCERTAIN", read().string("issue"))
            sync()
            assertEquals(1, http.calls.count { it == "setMyDescription" })
            http.loseReply = "setChatMenuButton"
            change("RETRY")
            sync()
            assertEquals("true", read().string("ready"))
            assertEquals(1, http.calls.count { it == "setChatMenuButton" })
            val picture = "$path/avatar/${read().string("version")}"
            assertEquals(
                HttpStatusCode.UnsupportedMediaType,
                uploadAvatar(picture, testPilotPng(), "image/gif").status,
            )
            assertEquals(HttpStatusCode.PayloadTooLarge, uploadAvatar(picture, ByteArray(2_000_000)).status)
            assertEquals(HttpStatusCode.BadRequest, uploadAvatar(picture, byteArrayOf(1, 2, 3)).status)

            fun distinctPhoto(shade: Int): ByteArray {
                val img = java.awt.image.BufferedImage(32, 32, java.awt.image.BufferedImage.TYPE_INT_RGB)
                for (x in 0..31) for (y in 0..31) img.setRGB(x, y, shade * 0x101010)
                return java.io.ByteArrayOutputStream().use {
                    javax.imageio.ImageIO.write(img, "png", it)
                    it.toByteArray()
                }
            }
            for (i in 1..11) {
                val photo = "$path/avatar/${read().string("version")}"
                assertEquals(HttpStatusCode.OK, uploadAvatar(photo, distinctPhoto(i)).status)
            }
            http.transform = true
            assertEquals(
                HttpStatusCode.OK,
                uploadAvatar("$path/avatar/${read().string("version")}", testPilotPng()).status,
            )
            val full = "$path/avatar/${read().string("version")}"
            assertEquals(HttpStatusCode.TooManyRequests, uploadAvatar(full, distinctPhoto(13)).status)

            fun countImages() = db.scalar("SELECT COUNT(*) FROM club_bot_images WHERE club_id=${test.club}")
            assertEquals("12", countImages())
            db.connection.use { conn ->
                conn.prepareStatement("UPDATE club_bot_images SET touched_at=? WHERE club_id=?").use {
                    it.setObject(1, clock.instant().minusSeconds(86401).atOffset(java.time.ZoneOffset.UTC))
                    it.setLong(2, test.club.toLong())
                    assertEquals(12, it.executeUpdate())
                }
            }
            http.service.store.cleanImages()
            assertEquals("1", countImages())
            sync()
            assertEquals("AVATAR", read().string("pending"))
            assertFalse(read().getValue("applied").jsonArray.contains(JsonPrimitive("AVATAR")))
            sync()
            assertEquals(1, http.calls.count { it == "setMyProfilePhoto" })
            change("SKIP_AVATAR")
            http.service.store.cleanImages()
            assertEquals("0", countImages())
            assertEquals("true", read().string("ready"))
            val home = "/api/branded/$entry/guest-cabinet?club=${test.club}"
            val deadline = read()["proofUntil"]
            assertEquals(
                HttpStatusCode.OK,
                client
                    .get(home) {
                        header("X-Telegram-Init-Data", http.sign(bot, RECIPIENT))
                        header("X-Club-Visit", oldVisit)
                    }.status,
            )
            assertEquals("false", read().string("visited"))
            val newStart = message(10, RECIPIENT, clock.instant(), true, "text", JsonPrimitive("/start $proof"))
            val refreshed =
                client.post("/telegram/club-bot/$entry") {
                    header(header, http.secrets.getValue(bot))
                    setBody(newStart.toString())
                }
            val visit = visitKey(refreshed.bodyAsText())
            assertTrue(visit != oldVisit)
            assertEquals(deadline, read()["proofUntil"])
            clock.advance(1)
            val raw = http.sign(bot, RECIPIENT)

            suspend fun load() =
                client.get(home) {
                    header("X-Telegram-Init-Data", raw)
                    header("X-Club-Visit", visit)
                }
            assertEquals(HttpStatusCode.OK, load().status)
            change("PUBLISH")
            http.loseReply = "setManagedBotAccessSettings"
            sync()
            assertEquals("PUBLIC", read().string("status"))
            assertEquals(2, http.calls.count { it == "setManagedBotAccessSettings" })
            http.managerError = clock.instant().epochSecond
            assertEquals(HttpStatusCode.NotFound, load().status)
            assertEquals("PAUSED", read().string("status"))
            assertFalse("link" in read())
            assertEquals("1", db.scalar("SELECT COUNT(*) FROM club_bot_installations"))
        }

    @Test
    fun `reconfirmation and replacement close historic links and only one new owner command wins`() =
        fixture { db, test, http ->
            val club = test.club.toLong()
            val path = root(test.club)
            val before = ok(path, RECIPIENT)
            val store = http.service.store
            store.command(owner(), club, begin(before))
            store.observe(22, RECIPIENT, bot, http.handle(bot))
            val pending = store.state(owner(), club)
            val key =
                pending
                    .getValue("candidates")
                    .jsonArray
                    .single()
                    .jsonObject
                    .string("key")
            store.command(owner(), club, command(pending, "BIND", obj("candidate" to key)))
            http.service.progress(store.forSync(owner(), club))
            val entry = http.entry(bot)
            val clientId = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
            val user = db.scalar("SELECT user_id FROM client_business_owners WHERE client_id=$clientId")
            db.connection.use { c ->
                c.createStatement().use { stmt ->
                    stmt.executeUpdate(
                        "UPDATE client_memberships SET version=version+1 WHERE client_id=$clientId AND user_id=$user",
                    )
                    stmt.executeUpdate(
                        "UPDATE client_business_owners SET member_version=member_version+1 WHERE client_id=$clientId",
                    )
                }
            }
            val changed = store.state(owner(), club)
            assertEquals("RECOVERY", changed.string("status"))
            assertFalse("preview" in changed || "team" in changed || "link" in changed)
            assertFailsWith<OnboardingFailure> { store.current(entry) }
            val stale = command(changed, "RELEASE", obj("recovery" to changed.string("recovery")))
            val next = db.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
            db.connection.use { c ->
                c.createStatement().use { stmt ->
                    stmt.executeUpdate("DELETE FROM client_business_clubs WHERE client_id=$clientId")
                    stmt.executeUpdate(
                        "INSERT INTO client_memberships(client_id,user_id,is_active,created_at,updated_at) " +
                            "SELECT $clientId,$next,TRUE,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP WHERE NOT EXISTS " +
                            "(SELECT 1 FROM client_memberships WHERE client_id=$clientId AND user_id=$next)",
                    )
                    stmt.executeUpdate(
                        "UPDATE client_business_owners SET user_id=$next, member_version=" +
                            "(SELECT version FROM client_memberships WHERE client_id=$clientId " +
                            "AND user_id=$next) WHERE client_id=$clientId",
                    )
                    stmt.executeUpdate(
                        "INSERT INTO client_business_clubs(client_id,club_id,user_id," +
                            "evidence,confirmed_by,confirmed_at) " +
                            "VALUES ($clientId,$club,$next,'PLATFORM_CONFIRMATION',$user,CURRENT_TIMESTAMP)",
                    )
                }
            }
            assertFailsWith<OnboardingFailure> { store.command(owner(), club, stale) }
            val successor = OnboardingActor(SECOND_MANAGER, "platform", managerAuthenticatedAt = clock.now)
            val recovery = store.state(successor, club)
            assertEquals("RECOVERY", recovery.string("status"))
            assertFailsWith<OnboardingFailure> { store.command(successor, club, stale) }
            val choices = List(2) { command(recovery, "RELEASE", obj("recovery" to recovery.string("recovery"))) }
            val won =
                coroutineScope {
                    choices
                        .map { body ->
                            async {
                                try {
                                    store.command(successor, club, body)
                                    true
                                } catch (_: OnboardingFailure) {
                                    false
                                }
                            }
                        }.map { it.await() }
                }
            assertEquals(1, won.count { it })
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM club_bot_installations WHERE active_bot=$bot"))
            assertEquals("1", db.scalar("SELECT COUNT(*) FROM club_bot_changes WHERE action='RELEASE'"))
            assertFailsWith<OnboardingFailure> { store.current(entry) }
            assertFailsWith<OnboardingFailure> { store.state(owner(), club) }
            store.command(successor, club, begin(store.state(successor, club)))
            assertEquals("REQUEST", store.state(successor, club).string("status"))
            assertTrue(
                store
                    .state(successor, club)
                    .getValue("candidates")
                    .jsonArray
                    .isEmpty(),
            )
        }

    @Test
    fun `a heartbeat or a second start cannot extend proof and staff cannot restore it`() =
        fixture { db, test, http ->
            val path = root(test.club)

            suspend fun read() = ok(path, RECIPIENT)

            suspend fun sync() = ok("$path/sync", RECIPIENT, obj("version" to read().string("version")))

            suspend fun change(
                action: String,
                data: JsonObject = empty,
            ) = ok("$path/commands", RECIPIENT, command(read(), action, data))
            change("REQUEST", JsonObject(begin(read()).filterKeys { it in setOf("username", "settings") }))
            observe(event(http, 81), http.webhook)
            change(
                "BIND",
                obj(
                    "candidate" to
                        read()
                            .getValue("candidates")
                            .jsonArray
                            .single()
                            .jsonObject
                            .string("key"),
                ),
            )
            sync()
            val entry = http.entry(bot)
            clock.advance(2)
            val preview = read().string("preview").substringAfter("start=")

            suspend fun start(number: Long) =
                client.post("/telegram/club-bot/$entry") {
                    header(header, http.secrets.getValue(bot))
                    setBody(
                        message(
                            number,
                            RECIPIENT,
                            clock.instant(),
                            true,
                            "text",
                            JsonPrimitive("/start $preview"),
                        ).toString(),
                    )
                }
            val started = start(1)
            assertEquals(HttpStatusCode.OK, started.status)
            val visit = visitKey(started.bodyAsText())
            clock.advance(1)
            sync()
            val fresh = read()
            val home = "/api/branded/$entry/guest-cabinet?club=${test.club}"

            suspend fun enter() =
                client.get(home) {
                    header("X-Telegram-Init-Data", http.sign(bot, RECIPIENT))
                    header("X-Club-Visit", visit)
                }
            assertEquals(HttpStatusCode.OK, enter().status)
            assertEquals(HttpStatusCode.OK, start(2).status)
            val service = http.service
            val cluster = setOf(test.club.toLong(), test.other.toLong())
            val locked = ClubBotStore(db, http.manager, 111111, cluster, GuestPublication(cluster), clock)
            val state = locked.state(owner(), test.club.toLong())
            assertFailsWith<OnboardingFailure> {
                locked.command(
                    owner(),
                    test.club.toLong(),
                    command(state, "PUBLISH"),
                )
            }
            change("PUBLISH")
            sync()
            val original = service.store.current(entry)
            val checked = original.copy(checkedAt = clock.instant().epochSecond - 3600)
            service.store.change(original, checked, "TEST")
            service.supervise()
            assertEquals(fresh["proofUntil"], read()["proofUntil"])
            assertEquals("PUBLIC", read().string("status"))
            clock.advance(3601)
            assertEquals(HttpStatusCode.NotFound, enter().status)
            assertEquals(
                null,
                service.booking(entry, test.club.toLong(), buildJsonObject { put("chat_id", RECIPIENT) }),
            )
            assertTrue(http.sent.isEmpty())
            val stopped = service.store.state(owner(), test.club.toLong())
            assertEquals("PAUSED", stopped.string("status"))
            assertFalse("link" in stopped)
            assertFailsWith<OnboardingFailure> { service.store.enter(original, RECIPIENT) }
            service.store.command(owner(), test.club.toLong(), command(stopped, "RECHECK"))
            service.progress(service.store.forSync(owner(), test.club.toLong()))
            assertTrue(entry != http.entry(bot))
            assertEquals("CHECK", service.store.state(owner(), test.club.toLong()).string("status"))
            assertFalse("proofUntil" in service.store.state(owner(), test.club.toLong()))
            service.store.observe(90, RECIPIENT, bot, "NewHandleBot")
            val newer = service.store.state(owner(), test.club.toLong())
            service.store.command(owner(), test.club.toLong(), command(newer, "RECHECK"))
            service.progress(service.store.forSync(owner(), test.club.toLong()))
            assertEquals(http.handle(bot), service.store.state(owner(), test.club.toLong()).string("username"))
            service.store.observe(89, RECIPIENT, bot, "OldHandleBot")
            assertEquals("NewHandleBot", db.scalar("SELECT username FROM club_bot_observations WHERE bot_id=$bot"))
            assertEquals("PAUSED", service.store.state(owner(), test.club.toLong()).string("status"))
        }
}

@Tag("it")
internal class ClubBotSelfServiceRecoveryPostgresIT : ClubBotSelfServiceRecoveryTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

@Tag("it")
internal class ClubBotSelfServicePostgresIT : ClubBotSelfServiceTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
