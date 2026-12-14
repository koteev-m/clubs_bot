package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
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

internal open class CheckedClubBotFixture : ClubBotSelfServiceFixture() {
    protected suspend fun ApplicationTestBuilder.open(
        club: String,
        http: ClubBotHttpFixture,
    ): String {
        val path = root(club)
        ok("$path/commands", RECIPIENT, begin(ok(path, RECIPIENT)))
        assertEquals(HttpStatusCode.OK, observe(event(http, 30), http.webhook).status)
        val pending = ok(path, RECIPIENT)
        val key =
            pending
                .getValue("candidates")
                .jsonArray
                .single()
                .jsonObject
                .string("key")
        ok("$path/commands", RECIPIENT, command(pending, "BIND", obj("candidate" to key)))
        ok("$path/sync", RECIPIENT, obj("version" to ok(path, RECIPIENT).string("version")))
        clock.advance(1)
        return http.entry(bot)
    }

    protected suspend fun ApplicationTestBuilder.start(
        http: ClubBotHttpFixture,
        entry: String,
        number: Long = 31,
        age: Long = 0,
    ): String {
        val payload =
            http.service.store
                .current(entry)
                .challenge
        return client
            .post("/telegram/club-bot/$entry") {
                header(header, http.secrets.getValue(bot))
                setBody(
                    message(
                        number,
                        RECIPIENT,
                        clock.now.minusSeconds(age),
                        true,
                        "text",
                        JsonPrimitive("/start $payload"),
                    ).toString(),
                )
            }.bodyAsText()
    }
}

internal open class ClubBotSelfServiceBoundaryTest : CheckedClubBotFixture() {
    @Test
    fun `expiry inside a guest transaction sticks after clock rollback and does not admit the old reply`() =
        fixture { db, test, http ->
            val entry = open(test.club, http)
            start(http, entry)
            val club = test.club.toLong()
            val repository =
                com.example.bot.data.client.onboarding.GuestCabinetRepository(
                    db,
                    club,
                    clock,
                    com.example.bot.data.privacy
                        .PhoneCipher("disposable proof check"),
                )
            clock.advance(3600)
            assertFailsWith<OnboardingFailure> { repository.home(OnboardingActor(RECIPIENT, entry), club) }
            clock.advance(-3599)
            assertEquals(
                "PAUSED",
                http.service.store
                    .state(owner(), club)
                    .string("status"),
            )
            assertEquals(false, http.service.supportReply(entry, club, RECIPIENT, "test"))
            assertTrue(http.sent.isEmpty())
        }

    @Test
    fun `shorter deadline survives restart and is checked after network reads`() =
        fixture { db, test, http ->
            val entry = open(test.club, http)
            start(http, entry)
            val club = test.club.toLong()
            val scope = setOf(club)
            val limit = ClubBotStore(db, http.manager, 111111, scope, GuestPublication(scope), clock, 60)
            val deadline = limit.current(entry).proofUntil
            val reloaded = ClubBotStore(db, http.manager, 111111, scope, GuestPublication(scope), clock)
            assertEquals(deadline, reloaded.current(entry).proofUntil)
            clock.advance(58)
            reloaded.command(owner(), club, command(reloaded.state(owner(), club), "ROTATE"))
            val intent = reloaded.forSync(owner(), club)
            assertEquals(deadline, intent.rotation?.until)
            whileChecking(http, { assertFailsWith<OnboardingFailure> { http.service.progress(intent, owner()) } }) {
                clock.advance(2)
            }
            assertEquals("PAUSED", reloaded.state(owner(), club).string("status"))
            assertEquals(0, http.rotate)
        }

    @Test
    fun `an already claimed rotation is not reissued on resumption`() =
        fixture { _, test, http ->
            val entry = open(test.club, http)
            start(http, entry)
            val store = http.service.store
            val club = test.club.toLong()
            store.command(owner(), club, command(store.state(owner(), club), "ROTATE"))
            val intent = store.forSync(owner(), club)
            store.change(intent, intent.copy(pending = "ROTATE", issue = "UNCERTAIN"), "CLAIM_ROTATE")
            assertFailsWith<OnboardingFailure> {
                store.command(owner(), club, command(store.state(owner(), club), "RETRY"))
            }
            assertEquals("ROTATE", store.forSync(owner(), club).pending)
            http.service.progress(store.forSync(owner(), club), owner())
            assertEquals("PAUSED", store.state(owner(), club).string("status"))
            assertEquals(0, http.rotate)
        }

    @Test
    fun `Start arriving after its short policy is ignored and a later delivery cannot replay the old challenge`() =
        fixture { db, test, http ->
            val entry = open(test.club, http)
            val club = test.club.toLong()
            val scope = setOf(club)
            val store = ClubBotStore(db, http.manager, 111111, scope, GuestPublication(scope), clock, 60)
            val record = store.current(entry)
            val sentAt = clock.now.epochSecond
            clock.advance(60)
            assertFalse(
                store.acceptStart(record, RECIPIENT, 55, record.challenge, sentAt, UUID.randomUUID().toString()),
            )
            assertFalse(store.current(entry).started)
            store.command(owner(), club, command(store.state(owner(), club), "PAUSE"))
            store.command(owner(), club, command(store.state(owner(), club), "RECHECK"))
            http.service.progress(store.forSync(owner(), club))
            val next = store.current(http.entry(bot))
            assertFailsWith<OnboardingFailure> {
                store.acceptStart(
                    next,
                    RECIPIENT,
                    56,
                    record.challenge,
                    clock.now.epochSecond,
                    UUID.randomUUID().toString(),
                )
            }
            assertFalse(store.current(next.entry).started)
        }

    @Test
    fun `signed launch before delayed Start or within its receipt second cannot prove the visit`() =
        fixture { _, test, http ->
            val entry = open(test.club, http)
            val store = http.service.store
            val old = http.sign(bot, RECIPIENT)
            clock.advance(298)
            val marker = visitKey(start(http, entry, age = 297))
            val state = store.current(entry)
            assertEquals(3600L, state.proofUntil - state.proofAt)
            assertEquals(3303L, state.proofUntil - clock.now.epochSecond)
            val same = http.sign(bot, RECIPIENT)

            suspend fun home(
                raw: String,
                visit: String,
            ) = client
                .get("/api/branded/$entry/guest-cabinet?club=${test.club}") {
                    header("X-Telegram-Init-Data", raw)
                    header("X-Club-Visit", visit)
                }.status
            clock.advance(1)
            assertEquals(HttpStatusCode.NotFound, home(old, marker))
            assertEquals(HttpStatusCode.NotFound, home(same, marker))
            val fresh = http.sign(bot, RECIPIENT)
            assertEquals(HttpStatusCode.OK, home(fresh, UUID.randomUUID().toString()))
            assertFalse(store.current(entry).visited)
            assertEquals(HttpStatusCode.OK, home(fresh, marker))
            val visited = store.current(entry)
            assertTrue(visited.visited && visited.visitKey.isEmpty())
            assertEquals(HttpStatusCode.OK, home(fresh, marker))
            assertTrue(start(http, entry, number = 32).contains("sendMessage"))
            assertEquals(visited, store.current(entry))
            val club = test.club.toLong()
            store.command(
                owner(),
                club,
                command(store.state(owner(), club), "SAVE", obj("field" to "NAME", "value" to "River")),
            )
            http.service.progress(store.forSync(owner(), club))
            clock.advance(1)
            val second = visitKey(start(http, entry, number = 33))
            assertTrue(second != marker)
            assertEquals(HttpStatusCode.OK, home(fresh, second))
            assertFalse(store.current(entry).visited)
            clock.advance(1)
            val reopened = http.sign(bot, RECIPIENT)
            assertEquals(HttpStatusCode.OK, home(reopened, marker))
            assertFalse(store.current(entry).visited)
            assertEquals(HttpStatusCode.OK, home(reopened, second))
            assertTrue(store.current(entry).visited)
            assertEquals(visited.proofUntil, store.current(entry).proofUntil)
        }

    @Test
    fun `shorter policy and clock rollback cannot revive owner staff entry or send on a restarted instance`() =
        fixture { db, test, http ->
            val entry = open(test.club, http)
            start(http, entry)
            val club = test.club.toLong()
            val store = http.service.store
            val view = store.state(owner(), club)
            val person =
                view
                    .getValue(
                        "team",
                    ).jsonArray
                    .single { it.jsonObject.string("role") == "CLUB_MANAGER" }
                    .jsonObject
            store.command(
                owner(),
                club,
                command(
                    view,
                    "GRANT",
                    buildJsonObject {
                        put("assignment", person.getValue("id"))
                        put("assignmentVersion", person.getValue("version"))
                        put("permissions", JsonArray(listOf(JsonPrimitive("STATE"))))
                    },
                ),
            )
            val staff = owner().copy(telegramUserId = SECOND_MANAGER)
            val scope = setOf(club)

            fun restart(ttl: Long) = ClubBotStore(db, http.manager, 111111, scope, GuestPublication(scope), clock, ttl)
            clock.advance(100)
            val live = restart(3600).current(entry)
            assertTrue(store.enter(live, RECIPIENT))
            assertEquals("CHECK", store.state(staff, club).string("status"))
            assertFailsWith<IllegalArgumentException> { restart(3601) }
            assertEquals("PAUSED", restart(60).state(owner(), club).string("status"))
            val again = restart(3600)
            assertFailsWith<OnboardingFailure> { again.current(entry) }
            assertFailsWith<OnboardingFailure> { again.state(staff, club) }
            assertEquals(false, http.service.supportReply(entry, club, RECIPIENT, "test"))
            assertTrue(http.sent.isEmpty())
            val stopped = again.state(owner(), club)
            assertEquals("PAUSED", stopped.string("status"))
            again.command(owner(), club, command(stopped, "RECHECK"))
            http.service.progress(again.forSync(owner(), club))
            val next = http.entry(bot)
            assertTrue(next != entry)
            assertFalse(again.current(next).started)
            start(http, next, 33)
            clock.advance(3601)
            assertFailsWith<OnboardingFailure> { again.current(next) }
            clock.advance(-3600)
            assertEquals("PAUSED", restart(3600).state(owner(), club).string("status"))
            assertFailsWith<OnboardingFailure> { again.current(next) }
        }

    @Test
    fun `rotate rejects a direct POST without Start and delayed sync cannot spend an expired permit`() =
        fixture { _, test, http ->
            val entry = open(test.club, http)
            val path = root(test.club)

            suspend fun rotate() = requestAs("$path/commands", RECIPIENT, command(ok(path, RECIPIENT), "ROTATE"))
            assertEquals(HttpStatusCode.Conflict, rotate().status)
            start(http, entry)
            val store = http.service.store
            val club = test.club.toLong()
            val old = store.state(owner(), club)
            store.command(owner(), club, command(old, "PAUSE"))
            store.command(owner(), club, command(store.state(owner(), club), "RECHECK"))
            http.service.progress(store.forSync(owner(), club))
            assertEquals(HttpStatusCode.Conflict, rotate().status)
            start(http, http.entry(bot), 32)
            assertEquals(HttpStatusCode.OK, rotate().status)
            val intent = store.forSync(owner(), club)
            assertFalse(intent.started)
            assertEquals(0L, intent.proofUntil)
            clock.advance(3602)
            assertEquals("PAUSED", store.state(owner(), club).string("status"))
            assertFailsWith<OnboardingFailure> { http.service.progress(intent, owner()) }
            assertEquals(0, http.rotate)
        }

    @Test
    fun `concurrent rotation after lost response cannot reuse claim or the old credentials`() =
        fixture { _, test, http ->
            val entry = open(test.club, http)
            start(http, entry)
            val store = http.service.store
            val club = test.club.toLong()
            val body = command(store.state(owner(), club), "ROTATE")
            store.command(owner(), club, body)
            val intent = store.forSync(owner(), club)
            http.loseReply = "replaceManagedBotToken"
            coroutineScope {
                List(2) {
                    async {
                        try {
                            http.service.progress(intent, owner())
                        } catch (failure: OnboardingFailure) {
                            assertTrue(failure.code in listOf("version_conflict", "not_found"))
                        }
                    }
                }.forEach { it.await() }
            }
            assertEquals(1, http.rotate)
            assertEquals("true", store.command(owner(), club, body).string("replay"))
            assertEquals("PAUSED", store.state(owner(), club).string("status"))
            assertFailsWith<OnboardingFailure> { store.current(entry) }
            assertFailsWith<OnboardingFailure> { store.current(intent.entry) }
            http.service.progress(store.forSync(owner(), club), owner())
            assertEquals(1, http.rotate)
        }

    @Test
    fun `revocation while verifying token prevents external rotation`() =
        fixture { db, test, http ->
            val entry = open(test.club, http)
            start(http, entry)
            val club = test.club.toLong()
            val store = http.service.store
            store.command(owner(), club, command(store.state(owner(), club), "ROTATE"))
            val intent = store.forSync(owner(), club)
            whileChecking(http, { assertFailsWith<OnboardingFailure> { http.service.progress(intent, owner()) } }) {
                val client = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
                db.connection.use { c ->
                    c.createStatement().use { stmt ->
                        stmt.executeUpdate(
                            "UPDATE client_business_owners SET member_version=member_version+1 WHERE client_id=$client",
                        )
                    }
                }
            }
            assertEquals(0, http.rotate)
        }
}

@Tag("it")
internal class ClubBotSelfServiceBoundaryPostgresIT : ClubBotSelfServiceBoundaryTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
