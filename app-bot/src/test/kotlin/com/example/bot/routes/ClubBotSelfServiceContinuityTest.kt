package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClubBotRelease
import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.telegram.managed.publicBotTarget
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonPrimitive
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal open class ClubBotSelfServiceContinuityTest : CheckedClubBotFixture() {
    private suspend fun ApplicationTestBuilder.ready(
        id: String,
        http: ClubBotHttpFixture,
    ): String {
        val entry = open(id, http)
        val visit = visitKey(start(http, entry))
        clock.advance(1)
        val store = http.service.store
        http.service.progress(store.forSync(owner(), id.toLong()), owner())
        val response =
            client.get("/api/branded/$entry/guest-cabinet?club=$id") {
                header("X-Telegram-Init-Data", http.sign(bot, RECIPIENT))
                header("X-Club-Visit", visit)
            }
        assertEquals(HttpStatusCode.OK, response.status)
        assertEquals("true", store.state(owner(), id.toLong()).string("visited"))
        return entry
    }

    private suspend fun ClubBotStore.issue(
        club: Long,
        action: String,
    ) {
        command(owner(), club, command(state(owner(), club), action))
    }

    private suspend fun ClubBotHttpFixture.publish(club: Long) {
        service.store.issue(club, "PUBLISH")
        service.progress(service.store.forSync(owner(), club), owner())
        assertEquals("true", service.store.state(owner(), club).string("continuous"))
    }

    @Test
    fun `only the explicit environment manager client club and bot may publish`() {
        assertTrue(publicBotTarget(null, "stage").isEmpty())
        assertEquals(setOf(ClubBotRelease(1, 2, 3, 4)), publicBotTarget("stage:1:2:3:4", "stage"))
        for (value in listOf("prod:1:2:3:4", "stage:1:*:3:4", "stage:1:2:3:1", "stage:1:2:3:0", "stage:1:2:3:04")) {
            assertFailsWith<IllegalArgumentException> { publicBotTarget(value, "stage") }
        }
    }

    @Test
    fun `explicit publication survives the hour and restart but not a monitor gap or an old signature`() =
        fixture(continuous = true) { db, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            val store = http.service.store
            val cluster = setOf(club)
            val clientId = store.current(entry).client
            val target = ClubBotRelease(http.manager, clientId, club, bot)

            fun restart(release: ClubBotRelease) =
                ClubBotStore(
                    db,
                    http.manager,
                    111111,
                    cluster,
                    GuestPublication(cluster),
                    clock,
                    releases = setOf(release),
                )

            val before = store.current(entry)
            assertFalse(store.control.monitors(before.copy(bot = bot + 1)))
            assertFalse(store.control.monitors(before.copy(client = clientId + 1)))
            val stale = http.sign(bot, FOREIGN)
            http.publish(club)
            assertFailsWith<OnboardingFailure> { store.issue(club, "ROTATE") }
            store.control.fence(before, visibilityMismatch = true)
            clock.advance(1)
            assertFailsWith<OnboardingFailure> { http.service.guest(entry, stale) }
            val state = store.state(owner(), club)
            assertFalse("proofUntil" in state)
            assertTrue("link" in state)
            repeat(16) {
                clock.advance(240)
                http.service.supervise()
            }
            val resumed = restart(target).current(entry)
            assertTrue(resumed.proofUntil < clock.now.epochSecond)
            assertEquals(state.string("version"), resumed.version.toString())
            assertFailsWith<OnboardingFailure> { store.issue(club, "ROTATE") }
            assertEquals(
                HttpStatusCode.OK,
                client
                    .get("/api/branded/$entry/guest-cabinet?club=$club") {
                        header("X-Telegram-Init-Data", http.sign(bot, FOREIGN))
                    }.status,
            )
            assertEquals(true, http.service.supportReply(entry, club, FOREIGN, "hello"))
            clock.advance(300)
            assertFailsWith<OnboardingFailure> { http.service.guest(entry, http.sign(bot, FOREIGN)) }
            assertEquals(false, http.service.supportReply(entry, club, FOREIGN, "stop"))
            assertEquals(1, http.sent.size)
            clock.advance(-120)
            val paused = restart(target).state(owner(), club)
            assertEquals("MONITOR_GAP", paused.string("issue"))
            assertFalse("link" in paused)
            store.issue(club, "RECHECK")
            http.service.progress(store.forSync(owner(), club), owner())
            assertEquals("CHECK", store.state(owner(), club).string("status"))
            assertFailsWith<OnboardingFailure> { store.issue(club, "PUBLISH") }
            assertFailsWith<OnboardingFailure> { store.current(entry) }
        }

    @Test
    fun `fresh control required on every guest request and failed supervision cannot renew a public entry`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            http.loseReply = "setManagedBotAccessSettings"
            http.publish(club)
            assertEquals(2, http.calls.count { it == "setManagedBotAccessSettings" })
            clock.advance(5)
            http.backlog = 2
            assertFailsWith<OnboardingFailure> { http.service.guest(entry, http.sign(bot, FOREIGN)) }
            clock.advance(40)
            http.backlog = 0
            assertEquals(
                FOREIGN,
                http.service
                    .guest(entry, http.sign(bot, FOREIGN))
                    .second.id,
            )
            http.subscriptions = false
            http.service.supervise()
            assertEquals(
                "PAUSED",
                http.service.store
                    .state(owner(), club)
                    .string("status"),
            )
            http.subscriptions = true
            assertEquals(false, http.service.supportReply(entry, club, FOREIGN, "stop"))
            assertTrue(http.sent.isEmpty())
        }

    @Test
    fun `loss of the manager subscription before Start blocks the same challenge even after repair`() =
        fixture(continuous = true) { _, test, http ->
            val entry = open(test.club, http)
            http.subscriptions = false
            assertFalse(start(http, entry).contains("sendMessage"))
            http.subscriptions = true
            val store = http.service.store
            assertEquals("PAUSED", store.state(owner(), test.club.toLong()).string("status"))
            assertFailsWith<OnboardingFailure> { store.current(entry) }
        }

    @Test
    fun `manager sync errors between visit and publish invalidate a checked bot`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            http.syncError = clock.now.epochSecond
            http.service.supervise()
            http.syncError = 0
            assertFailsWith<OnboardingFailure> { http.service.store.current(entry) }
            assertFailsWith<OnboardingFailure> { http.service.store.issue(test.club.toLong(), "PUBLISH") }
        }

    @Test
    fun `child hook must still deliver messages after publication even at the correct URL`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            http.publish(club)
            http.messages = false
            http.service.supervise()
            assertEquals(
                "PAUSED",
                http.service.store
                    .state(owner(), club)
                    .string("status"),
            )
            assertEquals(false, http.service.supportReply(entry, club, FOREIGN, "stop"))
        }

    @Test
    fun `heartbeat during claimed profile change preserves the new monitor time without revoking access`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            val store = http.service.store
            http.publish(test.club.toLong())
            val r = store.current(entry)
            val claim = store.change(r, r.copy(pending = "NAME"), "CLAIM_NAME")
            clock.advance(60)
            http.service.supervise()
            val current = store.current(entry)
            assertTrue(current.sameRevision(claim))
            assertFalse(current.sameRevision(r))
            val saved = store.change(claim, claim.copy(pending = ""), "VERIFIED_NAME")
            assertEquals(clock.now.epochSecond, saved.continuity?.monitoredAt)
            assertEquals("PUBLIC", saved.phase)
        }

    @Test
    fun `crash after opening reconciles without another write only inside the monitoring window`() =
        interruptedOpen(60, "PUBLIC")

    @Test
    fun `a stale opening cannot be adopted on restart even within the closed hour`() = interruptedOpen(300, "PAUSED")

    private fun interruptedOpen(
        seconds: Long,
        expected: String,
    ) = fixture(continuous = true) { db, test, http ->
        val entry = ready(test.club, http)
        val club = test.club.toLong()
        val store = http.service.store
        store.issue(club, "PUBLISH")
        val intent = store.current(entry)
        store.change(intent, intent.copy(pending = "OPEN"), "CLAIM_OPEN")
        http.fields.getValue(bot)["restricted"] = JsonPrimitive(false)
        clock.advance(seconds)
        val scope = setOf(club)
        val targets = setOf(ClubBotRelease(http.manager, intent.client, club, bot))
        val restarted =
            ClubBotStore(db, http.manager, 111111, scope, GuestPublication(scope), clock, releases = targets)
        http.service.progress(restarted.forSync(owner(), club), owner())
        assertEquals(expected, restarted.state(owner(), club).string("status"))
        assertEquals(1, http.calls.count { it == "setManagedBotAccessSettings" })
        // Removing the exact target and subsequently restoring it cannot revive a previous admission.
        ClubBotStore(db, http.manager, 111111, scope, GuestPublication(scope), clock)
        assertEquals("PAUSED", store.state(owner(), club).string("status"))
        assertFailsWith<OnboardingFailure> { store.current(entry) }
    }

    @Test
    fun `a second sync from the same version neither republishes nor fences the first publication`() =
        fixture(continuous = true) { _, test, http ->
            val club = test.club.toLong()
            val entry = ready(test.club, http)
            val store = http.service.store
            store.issue(club, "PUBLISH")
            val first = store.forSync(owner(), club)
            val second = store.forSync(owner(), club)
            http.service.progress(first, owner())
            val published = store.current(entry)
            http.service.progress(second, owner())
            assertEquals("PUBLIC", published.phase)
            assertEquals(published, store.current(entry))
            assertEquals(2, http.calls.count { it == "setManagedBotAccessSettings" })
        }

    @Test
    fun `a temporary child delivery failure can drain without extending the previous monitoring deadline`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            val store = http.service.store
            http.publish(club)
            val original = store.current(entry)
            clock.advance(60)
            http.childError = clock.now.epochSecond
            http.childBacklog = 1
            http.service.supervise()
            assertEquals(original, store.current(entry))
            val update = message(77, FOREIGN, clock.now, true, "text", JsonPrimitive("/start"))
            assertEquals("sendMessage", http.service.start(entry, update).string("method"))
            http.childBacklog = 0
            http.service.supervise()
            assertEquals(clock.now.epochSecond, store.current(entry).continuity?.monitoredAt)
            assertEquals("PUBLIC", store.state(owner(), club).string("status"))
        }

    @Test
    fun `the guest transaction rechecks monitoring before the closed hour expires`() =
        fixture(continuous = true) { db, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            val repository = GuestCabinetRepository(db, club, clock, PhoneCipher("disposable proof check"))
            clock.advance(300)
            assertFailsWith<OnboardingFailure> { repository.home(OnboardingActor(RECIPIENT, entry), club) }
            clock.advance(-299)
            val store = http.service.store
            assertEquals("MONITOR_GAP", store.state(owner(), club).string("issue"))
            assertFailsWith<OnboardingFailure> { store.current(entry) }
        }

    @Test
    fun `pause wins against a concurrent heartbeat and cannot restore a public link`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            val store = http.service.store
            http.publish(club)
            clock.advance(65)
            whileChecking(http, { http.service.supervise() }, { store.issue(club, "PAUSE") })
            assertFailsWith<OnboardingFailure> { store.current(entry) }
            assertEquals("PAUSED", store.state(owner(), club).string("status"))
            assertFalse("link" in store.state(owner(), club))
        }

    @Test
    fun `manager event during publication cannot be overridden by a stale worker`() =
        fixture(continuous = true) { _, test, http ->
            val entry = ready(test.club, http)
            val club = test.club.toLong()
            val store = http.service.store
            store.issue(club, "PUBLISH")
            val request = store.forSync(owner(), club)
            whileChecking(
                http,
                { assertFailsWith<OnboardingFailure> { http.service.progress(request, owner()) } },
                { assertEquals(HttpStatusCode.OK, observe(event(http, 99), http.webhook).status) },
            )
            assertEquals(1, http.calls.count { it == "setManagedBotAccessSettings" })
            assertFailsWith<OnboardingFailure> { store.current(entry) }
            assertEquals("PAUSED", store.state(owner(), club).string("status"))
        }

    @Test
    fun `an already opened Telegram bot is never adopted`() =
        fixture(continuous = true) { _, test, http ->
            val club = test.club.toLong()
            ready(test.club, http)
            val store = http.service.store
            http.fields.getValue(bot)["restricted"] = JsonPrimitive(false)
            store.issue(club, "PUBLISH")
            http.service.progress(store.forSync(owner(), club), owner())
            assertEquals("PAUSED", store.state(owner(), club).string("status"))
            assertEquals(1, http.calls.count { it == "setManagedBotAccessSettings" })
        }
}

@Tag("it")
internal class ClubBotSelfServiceContinuityPostgresIT : ClubBotSelfServiceContinuityTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
