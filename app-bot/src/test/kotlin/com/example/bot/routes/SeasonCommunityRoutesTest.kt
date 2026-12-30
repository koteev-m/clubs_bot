package com.example.bot.routes

import com.example.bot.data.client.onboarding.CommunityEdit
import com.example.bot.data.client.onboarding.LocalTitleGateway
import com.example.bot.data.client.onboarding.SeasonCommand
import com.example.bot.data.client.onboarding.SeasonCommunity
import com.example.bot.data.client.onboarding.SeasonRule
import com.example.bot.data.client.onboarding.SeasonStep
import com.example.bot.data.client.onboarding.TitleChoice
import com.example.bot.data.client.onboarding.TitleDispatch
import com.example.bot.data.client.onboarding.TitlePolicy
import com.example.bot.data.client.onboarding.validCommunityTitle
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.Connection
import java.sql.SQLException
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val GROUP = -1717L
private const val WORK = -1919L
private const val NEWS = -7312L
private const val FIRST = "Главный тусовщик"
private const val SECOND = "Свой человек"

private fun JsonObject.options(name: String) = getValue(name).jsonArray.map { it.jsonObject }

private inline fun <reified T> payload(data: T) = Json.encodeToJsonElement(data).jsonObject

private fun id08() = UUID.randomUUID().toString()

internal open class SeasonCommunityRoutesFixture : GuestCabinetRoutesFixture() {
    protected inner class Demo(
        val app: ApplicationTestBuilder,
        val source: DataSource,
        val f: Fixture,
        val sim: CommunityEmulator,
        val service: SeasonCommunity,
        val time: Instant,
    ) {
        val staff = "/api/guest-program/staff/clubs/${f.club}"
        val path = "$staff/passport/community"
        val guest = "/api/guest-cabinet/clubs/${f.club}"
        val title = "$guest/passport/title"
        val address = CABINET_GUEST to GROUP
        val rules = listOf(TitlePolicy("1:1", FIRST, 5, true), TitlePolicy("2:1", SECOND, 10, false))

        suspend fun prepareProgramme() {
            val day = source.scalar("SELECT business_date FROM club_operational_nights WHERE id=8802")
            app.ok("$staff/loyalty", SECOND_MANAGER, obj("startsOn" to day))
            rules.forEachIndexed { i, r ->
                val rule =
                    SeasonRule(
                        if (i == 0) "all" else "count",
                        r.title,
                        "Личный вход",
                        "star",
                        "range",
                        day,
                        day,
                        1,
                        listOf("8801"),
                        "8801",
                        "visit",
                        null,
                        false,
                        listOf(SeasonStep(1, "title", r.title, 12)),
                    )
                app.ok("$staff/passport", RECIPIENT, payload(SeasonCommand("publish", i.toLong(), id08(), rule)))
            }
            app.admitGuestBooking(f, guest)
            sim.chats[GROUP] = CommunityEmulator.Chat("Север")
            sim.chats[WORK] = CommunityEmulator.Chat("Команда")
            sim.share(RECIPIENT, f.club.toLong(), GROUP, WORK)
            source.connection.use {
                it.createStatement().use { s ->
                    s.executeUpdate("UPDATE clubs SET admin_chat_id=$WORK WHERE id=${f.club}")
                }
            }
        }

        suspend fun connect(): JsonObject {
            val options = app.ok(path, RECIPIENT)
            assertEquals("staff", options.options("options").last().string("reason"))
            val stamp =
                options
                    .options("options")
                    .first()
                    .getValue("group")
                    .jsonObject
                    .string("stamp")
            val edit =
                CommunityEdit(
                    "connect",
                    options.string("revision").toLong(),
                    id08(),
                    options.options("options").first().string("selection"),
                    stamp,
                    true,
                    rules,
                )
            val input = payload(edit)
            assertEquals(HttpStatusCode.NotFound, app.requestAs(path, SECOND_MANAGER, input).status)
            app.ok(path, RECIPIENT, input)
            return app.ok(path, RECIPIENT, input)
        }

        fun linkDiscussion() {
            sim.chats[GROUP] = sim.chats.getValue(GROUP).copy(channel = NEWS)
            sim.chats[NEWS] = CommunityEmulator.Chat("Канал", type = "channel", channel = GROUP)
        }

        fun assignHeadquarters(channel: Long) {
            source.connection.use { connection ->
                connection.createStatement().use {
                    check(it.executeUpdate("UPDATE hq_notify SET chat_id=$channel WHERE id=1") == 1)
                }
            }
        }

        suspend fun state() = app.ok(title, CABINET_GUEST)

        suspend fun send(input: JsonObject) = app.ok(title, CABINET_GUEST, input)

        fun consent(
            view: JsonObject,
            display: String? = FIRST,
        ): JsonObject {
            val choice = display?.let { v -> view.options("offers").single { it.string("title") == v }.string("id") }
            val action = if (display == null) "hide" else "show"
            return payload(
                TitleChoice(action, view.string("link"), view.string("revision").toLong(), id08(), choice.orEmpty()),
            )
        }
    }

    protected fun runDemo(
        beforeSend: ((DeskClock) -> Unit)? = null,
        afterFence: (() -> Unit)? = null,
        action: suspend Demo.() -> Unit,
    ) = databaseAt(null) { source ->
        val f = prepare(source, currentNight = true)
        val clock = Clock.fixed(Instant.now().plusSeconds(10), ZoneOffset.UTC)
        CommunityEmulator().use { sim ->
            val workerTime = DeskClock().apply { time = clock.instant() }
            val gateway =
                object : LocalTitleGateway by sim.bot {
                    override fun dispatch(
                        group: Long,
                        user: Long,
                        title: String,
                        stillAllowed: () -> Boolean,
                    ): TitleDispatch? {
                        beforeSend?.invoke(workerTime)
                        return sim.bot.dispatch(group, user, title) {
                            stillAllowed().also { if (it) afterFence?.invoke() }
                        }
                    }
                }
            val service = SeasonCommunity(source, gateway, workerTime)
            withGuestApp(source, f, deviceClock = clock, community = service) {
                val demo = Demo(this, source, f, sim, service, clock.instant())
                demo.prepareProgramme()
                demo.action()
            }
        }
    }

    protected fun DataSource.hasClaim() =
        connection.use { db ->
            db.createStatement().use { query ->
                query.executeQuery("SELECT 1 FROM season_title_consents WHERE attempt IS NOT NULL").use { it.next() }
            }
        }

    protected fun permissionLoss(
        id: Long,
        at: Instant,
    ) = buildJsonObject {
        put("update_id", id)
        putJsonObject("my_chat_member") {
            put("date", at.epochSecond)
            putJsonObject("chat") { put("id", GROUP) }
            putJsonObject("from") { put("id", RECIPIENT) }
            for (field in listOf("old_chat_member", "new_chat_member")) {
                putJsonObject(field) {
                    putJsonObject("user") { put("id", CommunityEmulator.SIM_BOT) }
                    put("status", "administrator")
                    put("can_manage_tags", field == "old_chat_member")
                }
            }
        }
    }
}

internal open class SeasonCommunityRoutesTest : SeasonCommunityRoutesFixture() {
    @Test
    fun quickCorrectionAndRestoreNeverRestoreConsentOrAnObsoletePreview() =
        runDemo {
            connect()
            send(consent(state()))
            val preview = consent(state(), SECOND)
            val entry = app.ok("$staff/visits", SECOND_MANAGER).options("visits").single()
            val correct = "$staff/visits/${entry.string("id")}/correction"
            val voided =
                app.ok(
                    correct,
                    SECOND_MANAGER,
                    obj(
                        "action" to "void",
                        "version" to entry.string("version"),
                        "reason" to "Сверка",
                    ),
                )
            app.ok(
                correct,
                SECOND_MANAGER,
                obj(
                    "action" to "restore",
                    "version" to voided.string("version"),
                    "reason" to "Проверено",
                ),
            )
            // No intervening visit to the passport, polling or worker iteration.
            assertEquals(HttpStatusCode.Conflict, app.requestAs(title, CABINET_GUEST, preview).status)
            service.reconcile()
            assertNull(sim.tags[address])
            assertEquals("false", state().string("wanted"))
            assertEquals(2, state().options("offers").size)
            assertEquals(listOf(FIRST, ""), sim.writes.map { it.title })
        }

    @Test
    fun reusingAGroupDoesNotLetASecondBindingRaceTheOldRemoval() =
        runDemo {
            connect()
            send(consent(state()))
            connect()
            assertEquals("false", state().string("wanted"))
            assertTrue(state().options("offers").isEmpty() || sim.tags[address] == null)
            service.reconcile()
            assertNull(sim.tags[address])
            assertEquals(2, state().options("offers").size)
            send(consent(state(), SECOND))
            assertEquals(listOf(FIRST, "", SECOND), sim.writes.map { it.title })
        }

    @Test
    fun ordinaryBuildHasNoPublicCommands() =
        databaseAt(null) { source ->
            val f = prepare(source, currentNight = true)
            withGuestApp(source, f, guestTime = Instant.now().plusSeconds(5)) {
                assertEquals(
                    "OFF",
                    ok("/api/guest-program/staff/clubs/${f.club}/passport", RECIPIENT).string("community"),
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-cabinet/clubs/${f.club}/passport/title", CABINET_GUEST).status,
                )
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_events"))
            }
        }

    @Test
    fun earnedOnlyExplicitAndWithdrawable() =
        runDemo {
            connect()
            val initial = state()
            assertEquals("HIDDEN", initial.string("state"))
            val input = consent(initial)
            assertTrue(app.ok(title, FOREIGN).options("offers").isEmpty())
            assertEquals(HttpStatusCode.Conflict, app.requestAs(title, FOREIGN, input).status)
            assertTrue(sim.writes.isEmpty())
            val current = send(input)
            assertEquals("SHOWN", current.string("state"))
            send(input)
            assertEquals(1, sim.writes.size)
            assertEquals(HttpStatusCode.Conflict, app.requestAs(title, CABINET_GUEST, consent(initial, SECOND)).status)
            val next = send(consent(current, SECOND))
            sim.connected = false
            assertEquals("false", send(consent(next, null)).string("wanted"))
            assertEquals(SECOND, sim.tags[address])
            sim.connected = true
            service.reconcile()
            send(input)
            assertNull(sim.tags[address])
            assertEquals(listOf(FIRST, SECOND, ""), sim.writes.map { it.title })
            assertTrue(sim.writes.all { it.group == GROUP && it.recipient == CABINET_GUEST })
        }

    @Test
    fun lostReplyDoesNotProveOwnershipEvenWhenTextMatches() =
        runDemo {
            connect()
            val input = consent(state())
            sim.next.set("after")
            val unknown = send(input)
            assertEquals("UNKNOWN", unknown.string("state"))
            assertEquals(FIRST, sim.tags[address])
            send(input)
            service.reconcile()
            send(consent(unknown, null))
            assertEquals(1, sim.writes.size)
            sim.tags.remove(address)
            service.reconcile()
            assertEquals("HIDDEN", state().string("state"))
            sim.tags[address] = FIRST
            assertEquals("foreign", state().string("reason"))
            assertTrue(state().options("offers").isEmpty())
        }

    @Test
    fun audienceInvalidatesConsentAndCorrectionDoesNotReenableIt() =
        runDemo {
            connect()
            val old = state()
            send(consent(old))
            sim.chats[GROUP] = CommunityEmulator.Chat("Север", channel = -3000L)
            sim.chats[-3000L] = CommunityEmulator.Chat("Анонсы", "channel", channel = GROUP)
            service.reconcile()
            assertNull(sim.tags[address])
            assertEquals("audience", state().string("reason"))
            connect()
            assertEquals(HttpStatusCode.Conflict, app.requestAs(title, CABINET_GUEST, consent(old)).status)
            send(consent(state()))
            val visit = app.ok("$staff/visits", SECOND_MANAGER).options("visits").single()
            val correct = "$staff/visits/${visit.string("id")}/correction"
            val result =
                app.ok(
                    correct,
                    SECOND_MANAGER,
                    obj(
                        "action" to "void",
                        "version" to visit.string("version"),
                        "reason" to "Сверка",
                    ),
                )
            service.reconcile()
            assertNull(sim.tags[address])
            app.ok(
                correct,
                SECOND_MANAGER,
                obj(
                    "action" to "restore",
                    "version" to result.string("version"),
                    "reason" to "Проверено",
                ),
            )
            service.reconcile()
            assertNull(sim.tags[address])
            assertEquals(2, state().options("offers").size)
        }

    @Test
    fun hidingFirstInvalidatesDelayedPreviewsEvenWhileHidden() =
        runDemo {
            connect()
            val initial = state()
            val delayed = consent(initial)
            val hide = consent(initial, null)
            val current = send(hide)
            assertEquals(current.string("revision"), send(hide).string("revision"))
            assertEquals(HttpStatusCode.Conflict, app.requestAs(title, CABINET_GUEST, delayed).status)
            assertTrue(sim.writes.isEmpty())
            send(consent(current))
            send(consent(state(), null))
            val old = consent(state())
            send(consent(state(), null))
            assertEquals(HttpStatusCode.Conflict, app.requestAs(title, CABINET_GUEST, old).status)
            assertEquals(listOf(FIRST, ""), sim.writes.map { it.title })
        }

    @Test
    fun membershipSignalsAndThirdPartyTagStopAutomaticOwnership() =
        runDemo {
            connect()
            for (cause in listOf("bot", "left", "thirdParty")) {
                send(consent(state()))
                val calls = sim.writes.size
                val self = cause == "bot"
                val participant = if (self) CommunityEmulator.SIM_BOT else CABINET_GUEST
                val event =
                    buildJsonObject {
                        put("update_id", calls)
                        putJsonObject(if (self) "my_chat_member" else "chat_member") {
                            put("date", time.epochSecond)
                            putJsonObject("chat") { put("id", GROUP) }
                            putJsonObject("from") { put("id", RECIPIENT) }
                            putJsonObject("old_chat_member") {
                                putJsonObject("user") { put("id", participant) }
                                put("status", if (self) "administrator" else "member")
                                if (!self) put("tag", FIRST)
                            }
                            putJsonObject("new_chat_member") {
                                putJsonObject("user") { put("id", participant) }
                                put("status", if (cause == "left") "left" else "member")
                                if (cause == "thirdParty") put("tag", FIRST)
                            }
                        }
                    }
                sim.bot.update(event, service)
                sim.bot.update(event, service)
                service.reconcile()
                assertEquals("false", state().string("wanted"))
                assertEquals("FOREIGN", state().string("state"))
                assertEquals(FIRST, sim.tags[address])
                assertEquals(calls, sim.writes.size)
                sim.tags.remove(address)
                service.reconcile()
                assertEquals("HIDDEN", state().string("state"))
            }
        }

    @Test
    fun becomingAStaffGroupStopsReconciliationWithoutAnEndlessAuditTrail() =
        runDemo {
            connect()
            assertEquals("SHOWN", send(consent(state())).string("state"))
            val changes = sim.writes.size

            fun assign(group: Long) {
                source.connection.use { db ->
                    db.createStatement().use { s ->
                        s.executeUpdate("UPDATE clubs SET admin_chat_id=$group WHERE id=${f.club}")
                    }
                }
            }

            assertFalse(WORK in sim.reads)
            val before = sim.reads.count { it == GROUP }
            assign(GROUP)
            assertEquals("staff", app.ok(path, RECIPIENT).string("reason"))
            sim.bot.update(permissionLoss(800, time), service)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_update_receipts"))
            service.reconcile()
            assertEquals("false", state().string("wanted"))
            assertEquals("FOREIGN", state().string("state"))
            val count = "SELECT COUNT(*) FROM season_title_events WHERE operation='staff'"
            val stopped = source.scalar(count)
            repeat(3) { service.reconcile() }
            assertEquals(stopped, source.scalar(count))
            assertEquals("1", stopped)
            assertEquals(before, sim.reads.count { it == GROUP })
            assertEquals(changes, sim.writes.size)
            assertEquals(FIRST, sim.tags[address])
            assign(WORK)
            service.reconcile()
            assertEquals("FOREIGN", state().string("state"))
            sim.tags.remove(address)
            service.reconcile()
            assertEquals("HIDDEN", state().string("state"))
            assertEquals("false", state().string("wanted"))
            assertEquals(changes, sim.writes.size)
        }

    @Test
    fun withdrawDuringFinalReadPreventsDispatchEvenAfterTheAttemptWasClaimed() =
        runDemo {
            for (disconnect in listOf(false, true)) {
                val owner = connect()
                val screen = state()
                val started = CompletableDeferred<Unit>()
                val release = CountDownLatch(1)
                sim.onMember.set { group, guest ->
                    if (group == GROUP && guest == CABINET_GUEST && source.hasClaim()) {
                        sim.onMember.set(null)
                        started.complete(Unit)
                        check(release.await(2, TimeUnit.SECONDS))
                    }
                }
                coroutineScope {
                    val request = async { send(consent(screen)) }
                    try {
                        withTimeout(8_000) { started.await() }
                        if (disconnect) {
                            val drop = CommunityEdit("disconnect", owner.string("revision").toLong(), id08())
                            app.ok(path, RECIPIENT, payload(drop))
                        } else {
                            assertEquals("false", send(consent(screen, null)).string("wanted"))
                        }
                    } finally {
                        release.countDown()
                    }
                    request.await()
                }
                service.reconcile()
                assertTrue(sim.writes.isEmpty())
                assertFalse(source.hasClaim())
            }
        }

    @Test
    fun losingOnlyTagPermissionStopsTheConsentBeforeTheNextSweep() =
        runDemo {
            connect()
            send(consent(state()))
            val change = permissionLoss(51, time)
            sim.chats[GROUP] = sim.chats.getValue(GROUP).copy(manage = false)
            sim.bot.update(change, service)
            val consent = state()
            assertEquals("false", consent.string("wanted"))
            sim.bot.update(change, service)
            assertEquals(consent.string("revision"), state().string("revision"))
            assertEquals(1, sim.writes.size)
            sim.chats[GROUP] = sim.chats.getValue(GROUP).copy(manage = true)
            service.reconcile()
            assertEquals("HIDDEN", state().string("state"))
            assertEquals(listOf(FIRST, ""), sim.writes.map { it.title })
        }

    @Test
    fun replayAfterNewConsentAndRebindingCannotRevokeTheNewTitle() =
        runDemo {
            connect()
            send(consent(state()))
            val update = permissionLoss(41, time)
            coroutineScope { List(2) { async { sim.bot.update(update, service) } }.awaitAll() }
            service.reconcile()
            assertEquals("HIDDEN", state().string("state"))
            val fresh = send(consent(state()))
            val restarted = SeasonCommunity(source, sim.bot, Clock.fixed(time, ZoneOffset.UTC))
            sim.bot.update(update, restarted)
            restarted.reconcile()
            assertEquals(fresh.string("revision"), state().string("revision"))
            assertEquals("SHOWN", state().string("state"))
            connect()
            restarted.reconcile()
            send(consent(state(), SECOND))
            sim.bot.update(update, restarted)
            sim.bot.update(permissionLoss(67, time.minusSeconds(2)), restarted)
            restarted.reconcile()
            assertEquals(listOf(FIRST, "", FIRST, "", SECOND), sim.writes.map { it.title })
            // A lower unseen update number for a current event still matters.
            sim.bot.update(permissionLoss(38, time), restarted)
            restarted.reconcile()
            assertEquals("HIDDEN", state().string("state"))
            assertEquals(6, sim.writes.size)
            assertEquals("3", source.scalar("SELECT COUNT(*) FROM season_title_update_receipts"))
        }

    @Test
    fun consentExpiringWhileRecheckingTheAwardIsNotDispatched() {
        lateinit var end: Instant
        runDemo(beforeSend = { it.time = end }) {
            connect()
            val offer = state()
            end = Instant.parse(offer.options("offers").single { it.string("title") == FIRST }.string("until"))
            val result = send(consent(offer))
            assertEquals("false", result.string("wanted"))
            assertEquals("expired", result.string("lastReason"))
            assertFalse(source.hasClaim())
            assertTrue(sim.writes.isEmpty())
        }
    }

    @Test
    fun linkedServiceAddressAndLegacyOfficeNeverReceiveQueries() =
        runDemo {
            sim.chats[GROUP] = sim.chats.getValue(GROUP).copy(channel = WORK)
            val blocked = app.ok(path, RECIPIENT).options("options")
            assertTrue(blocked.all { it.string("reason") == "staff" && "group" !in it })
            assertEquals(listOf(GROUP), sim.reads.toList())
            // No binding or consent exists yet. Remember the conflict found at selection.
            assertTrue(app.ok(path, RECIPIENT).options("options").all { it.string("reason") == "staff" })
            assertEquals(listOf(GROUP), sim.reads.toList())
            source.connection.use { db ->
                db.createStatement().use {
                    it.executeUpdate("UPDATE clubs SET admin_channel_id=$GROUP WHERE id=${f.club}")
                }
            }
            assertTrue(app.ok(path, RECIPIENT).options("options").all { it.string("reason") == "staff" })
            assertEquals(listOf(GROUP), sim.reads.toList())
        }

    @Test
    fun discoveryFromEitherCabinetBlocksSignalsAndReadsBeforeTheWorkerRuns() {
        for (ownerFirst in listOf(false, true)) {
            for (active in listOf(false, true)) {
                runDemo {
                    connect()
                    if (active) send(consent(state()))
                    linkDiscussion()
                    assignHeadquarters(NEWS)
                    val previous = sim.reads.toList()
                    val writes = sim.writes.toList()
                    val discovered = if (ownerFirst) app.ok(path, RECIPIENT) else state()
                    assertEquals("staff", discovered.string("reason"))
                    // Only the group lookup which first reveals the new channel may leave the adapter.
                    assertEquals(previous + GROUP, sim.reads.toList())
                    val restarted = SeasonCommunity(source, sim.bot, Clock.fixed(time, ZoneOffset.UTC))
                    sim.bot.update(permissionLoss(863, time), restarted)
                    assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_update_receipts"))
                    assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_events WHERE operation='bot'"))
                    assertEquals("staff", state().string("reason"))
                    assertEquals("staff", app.ok(path, RECIPIENT).string("reason"))
                    restarted.reconcile()
                    val revoked = state()
                    assertEquals("false", revoked.string("wanted"))
                    assertEquals(if (active) "FOREIGN" else "HIDDEN", revoked.string("state"))
                    assertEquals(previous + GROUP, sim.reads.toList())
                    assertEquals(writes, sim.writes.toList())
                }
            }
        }
    }

    @Test
    fun savedChannelBlocksGroupReadsAndDeliveriesBeforeAndAfterDisconnect() =
        runDemo {
            linkDiscussion()
            val owner = connect()
            send(consent(state()))
            val previous = sim.reads.toList()
            assignHeadquarters(NEWS)
            sim.bot.update(permissionLoss(850, time), service)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_update_receipts"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_events WHERE operation='bot'"))
            assertEquals("staff", app.ok(path, RECIPIENT).string("reason"))
            assertEquals("staff", state().string("reason"))
            service.reconcile()
            assertEquals("FOREIGN", state().string("state"))
            assertEquals("false", state().string("wanted"))
            val drop = CommunityEdit("disconnect", owner.string("revision").toLong(), id08())
            app.ok(path, RECIPIENT, payload(drop))
            sim.bot.update(permissionLoss(851, time), service)
            service.reconcile()
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_update_receipts"))
            assertEquals(previous, sim.reads.toList())
            assertEquals(1, sim.writes.size)
        }

    @Test
    fun changedDiscussionIsProtectedOnObservationAndAtRemovalHandoff() {
        for (atHandoff in listOf(false, true)) {
            var before = {}
            runDemo(beforeSend = { before() }) {
                connect()
                val hide = consent(send(consent(state())), null)
                linkDiscussion()
                if (atHandoff) before = { assignHeadquarters(NEWS) } else assignHeadquarters(NEWS)
                val result = send(hide)
                assertEquals("FOREIGN", result.string("state"))
                assertEquals("staff", result.string("reason"))
                assertEquals("false", result.string("wanted"))
                assertEquals(FIRST, sim.tags[address])
                if (!atHandoff) assertFalse(NEWS in sim.reads)
                val previous = sim.reads.toList()
                val restarted = SeasonCommunity(source, sim.bot, Clock.fixed(time, ZoneOffset.UTC))
                sim.bot.update(permissionLoss(852, time), restarted)
                restarted.reconcile()
                assertEquals("staff", app.ok(path, RECIPIENT).string("reason"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_title_update_receipts"))
                assertEquals(previous, sim.reads.toList())
                assignHeadquarters(WORK)
                restarted.reconcile()
                assertEquals("FOREIGN", state().string("state"))
                assertEquals(1, sim.writes.size)
                assertFalse(source.hasClaim())
            }
        }
    }

    @Test
    fun assigningAGroupToHeadquartersBeforeHandoffStopsBothSetAndClear() {
        for (clear in listOf(false, true)) {
            var assign = {}
            runDemo(beforeSend = { assign() }) {
                connect()
                if (clear) send(consent(state()))
                val previous = sim.writes.toList()
                val input = consent(state(), if (clear) null else FIRST)
                assign = { assignHeadquarters(GROUP) }
                val result = send(input)
                assertEquals("FOREIGN", result.string("state"))
                assertEquals("false", result.string("wanted"))
                assertEquals(previous, sim.writes.toList())
                assertFalse(source.hasClaim())
            }
        }
    }

    @Test
    fun serviceAssignmentInAnotherClubBeforeHandoffPreventsDelivery() {
        for (clear in listOf(false, true)) serviceAssignmentInAnotherClubBeforeHandoffPreventsDelivery(clear)
    }

    private fun serviceAssignmentInAnotherClubBeforeHandoffPreventsDelivery(clear: Boolean) {
        var assign = {}
        runDemo(beforeSend = { assign() }) {
            connect()
            if (clear) send(consent(state()))
            val input = consent(state(), if (clear) null else FIRST)
            source.connection.use { writer ->
                writer.createStatement().use { s ->
                    s.executeUpdate("INSERT INTO clubs(id,name,timezone) VALUES (89901,'Office','UTC')")
                    val pg = writer.metaData.databaseProductName == "PostgreSQL"
                    writer.autoCommit = !pg
                    assign = {
                        val insert = "INSERT INTO club_ops_chat_config(club_id,chat_id) VALUES (89901,$GROUP)"
                        check(s.executeUpdate(insert) == 1)
                    }
                    val result = send(input)
                    if (pg) {
                        assertEquals(if (clear) "CLEAR" else "PENDING", result.string("state"))
                        writer.commit()
                    }
                }
            }
            assertFalse(source.hasClaim())
            service.reconcile()
            assertEquals("FOREIGN", state().string("state"))
            assertEquals(if (clear) 1 else 0, sim.writes.size)
        }
    }

    @Test
    fun authorizationAtHandoffExcludesCompetingRegistryWritesUntilDispatch() {
        for (clear in listOf(false, true)) authorizationAtHandoffExcludesCompetingRegistryWritesUntilDispatch(clear)
    }

    private fun authorizationAtHandoffExcludesCompetingRegistryWritesUntilDispatch(clear: Boolean) {
        var verify = {}
        runDemo(afterFence = { verify() }) {
            connect()
            if (clear) send(consent(state()))
            var checked = false
            source.connection.use { writer ->
                val pg = writer.metaData.databaseProductName == "PostgreSQL"
                writer.autoCommit = false
                verify = {
                    if (pg) {
                        writer.createStatement().use { query ->
                            for (table in listOf("clubs", "hq_notify", "club_ops_chat_config")) {
                                val error =
                                    assertFailsWith<SQLException> {
                                        query.execute("LOCK TABLE $table IN ROW EXCLUSIVE MODE NOWAIT")
                                    }
                                writer.rollback()
                                assertEquals("55P03", error.sqlState)
                            }
                        }
                    }
                    checked = true
                }
                val result = send(consent(state(), if (clear) null else FIRST))
                assertEquals(if (clear) "HIDDEN" else "SHOWN", result.string("state"))
                assertTrue(checked)
                writer.createStatement().use { it.executeUpdate("UPDATE hq_notify SET chat_id=$GROUP WHERE id=1") }
                writer.commit()
            }
            service.reconcile()
            assertEquals(if (clear) "HIDDEN" else "FOREIGN", state().string("state"))
            assertEquals(if (clear) 2 else 1, sim.writes.size)
        }
    }

    @Test
    fun concurrentCommandsNeverDuplicateAWrite() =
        runDemo {
            connect()
            val body = consent(state())
            coroutineScope { List(2) { async { send(body) } }.awaitAll() }
            assertEquals(1, sim.writes.size)
            assertEquals("SHOWN", state().string("state"))
            sim.tags[address] = "Спикер"
            service.reconcile()
            assertEquals("Спикер", sim.tags[address])
            assertEquals(1, sim.writes.size)
        }
}

class TitlePolicyTest {
    @Test
    fun telegramRules() {
        assertTrue(validCommunityTitle(FIRST))
        listOf(
            "",
            FIRST + "!",
            FIRST + "а",
            "Добрый 🌞",
            "\nТитул",
            "A\uFE0F",
        ).forEach { assertFalse(validCommunityTitle(it)) }
        CommunityEmulator().use { sim ->
            val target = CommunityEmulator.Chat("Гости", "group")
            sim.roles[1L to GROUP] = "creator"
            for ((chat, reason) in listOf(
                target to null,
                target.copy(pin = true) to "self",
                target.copy(pin = true, edit = false) to null,
                target.copy(pin = null) to "policy",
                target.copy(manage = false) to "bot",
                target.copy(channel = -82) to "channel",
                target.copy(type = "private") to "type",
                target.copy(type = "channel") to "type",
            )) {
                sim.chats[GROUP] = chat
                assertEquals(reason, sim.bot.group(GROUP, 1L) { false }.reason)
            }
            sim.chats[GROUP] = target
            sim.subscribed = false
            assertEquals("updates", sim.bot.group(GROUP, 1L) { false }.reason)
            sim.subscribed = true
            sim.updates = false
            assertEquals("updates", sim.bot.group(GROUP, 1L) { false }.reason)
        }
    }
}

@Tag("it")
internal class SeasonCommunityRoutesPostgresIT : SeasonCommunityRoutesTest() {
    // A second cabinet has already observed a newly linked protected
    // channel. Only its independent PostgreSQL write is reproduced here.
    private fun Connection.recordDiscovery(): String {
        autoCommit = false
        return try {
            createStatement().use {
                it.execute("SET LOCAL lock_timeout = '150ms'")
                it.executeUpdate("INSERT INTO season_local_staff_channels(group_id,channel_id) VALUES($GROUP,$NEWS)")
            }
            commit()
            "committed"
        } catch (e: SQLException) {
            rollback()
            if (e.sqlState != "55P03") throw e
            "blocked"
        }
    }

    private fun verifyDiscoveryOrder(
        clear: Boolean,
        discoveryFirst: Boolean,
    ) {
        var discover = {}
        runDemo(
            beforeSend = { if (discoveryFirst) discover() },
            afterFence = { if (!discoveryFirst) discover() },
        ) {
            connect()
            if (clear) send(consent(state()))
            assignHeadquarters(NEWS)
            val command = consent(state(), if (clear) null else FIRST)
            var result = "not called"
            source.connection.use { writer ->
                discover = {
                    linkDiscussion()
                    result = writer.recordDiscovery()
                }
                send(command)
            }
            val initial = if (clear) 1 else 0
            val expected = if (discoveryFirst) initial else initial + 1
            assertEquals(if (discoveryFirst) "committed" else "blocked", result, "writes=${sim.writes.size - initial}")
            // In the second order the returning cabinet sees the new channel
            // after dispatch and records the exclusion without holding the fence.
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM season_local_staff_channels WHERE group_id=$GROUP"))
            service.reconcile()
            val current = state()
            assertEquals("staff", current.string("reason"))
            assertEquals("false", current.string("wanted"))
            assertEquals(expected, sim.writes.size)
            assertFalse(source.hasClaim())
        }
    }

    @Test
    fun discoveryCannotCommitBetweenFinalCheckAndHandoff() {
        for (clear in listOf(false, true)) {
            verifyDiscoveryOrder(clear, discoveryFirst = true)
            verifyDiscoveryOrder(clear, discoveryFirst = false)
        }
    }

    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
