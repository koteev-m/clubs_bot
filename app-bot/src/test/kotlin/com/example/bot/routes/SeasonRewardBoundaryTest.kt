package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.RewardAction
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.Connection
import java.sql.PreparedStatement
import java.sql.ResultSet
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class SeasonRewardBoundaryTest : SeasonRewardRoutesFixture() {
    @Test
    fun middleVisitDuringAnOfferPauseDoesNotBlockEarningAfterResume() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true, currentNightSeconds = 600)
            val first = LocalDate.parse(db.day())
            val later = listOf(9401, 9403)
            later.forEachIndexed { index, id -> db.followingNight(test.club, id, first.plusDays(index + 1L)) }
            launch(db, test, terms.copy(step = 2), later)
            db.entry(test.club, CABINET_GUEST)
            val club = test.club.toLong()
            val zone = ZoneId.of(db.scalar("SELECT timezone FROM clubs WHERE id=$club"))
            val second = first.plusDays(1).atStartOfDay(zone).toInstant()
            val third = first.plusDays(2).atStartOfDay(zone).toInstant()
            withGuestApp(db, test, guestTime = test.start.plusSeconds(150)) {
                suspend fun change(
                    at: Instant,
                    name: String,
                ) {
                    val editor = GuestProgramAuthority(db, Clock.fixed(at, ZoneOffset.UTC)).rewards
                    val actor = OnboardingActor(RECIPIENT, "platform", managerAuthenticatedAt = at)
                    val offer = editor.studio(actor, club).rows("offers").single()
                    val command = RewardAction(name, offer.string("revision").toLong(), key(), offer.string("id"))
                    editor.studio(actor, club, command)
                }
                change(second.minusSeconds(1), "pause")
                db.entry(test.club, CABINET_GUEST, later.first())
                change(second.plusSeconds(1), "resume")
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_rights"))
                db.entry(test.club, CABINET_GUEST, later.last())
                repeat(2) {
                    GuestProgramAuthority(db, Clock.fixed(third.plusSeconds(60), ZoneOffset.UTC)).rewards.reconcile()
                }
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_rights WHERE confirmed=TRUE"))
                val expected = db.scalar("SELECT id FROM club_visits WHERE event_id=9403")
                val excluded = db.scalar("SELECT id FROM club_visits WHERE event_id=9401")
                val basis = db.scalar("SELECT basis FROM reward_rights").split(",").map { it.substringBefore(":") }
                assertTrue(expected in basis)
                assertFalse(excluded in basis)
            }
        }

    @Test
    fun togglingOnlyTheReminderKeepsTheEarnedNoticeWaitingForQuietHours() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test)
            val start = test.start.plusSeconds(140)
            val zone = ZoneId.of(db.scalar("SELECT timezone FROM clubs WHERE id=${test.club}"))
            val minute = start.atZone(zone).toLocalTime().toSecondOfDay() / 60
            val id = db.scalar("SELECT id FROM users WHERE telegram_user_id=$CABINET_GUEST")
            db.runSql(
                "INSERT INTO guest_news_preferences(club_id,user_id,version,quiet_start,quiet_end)" +
                    " VALUES(${test.club},$id,1,$minute,${(minute + 3) % 1440})",
            )
            val path = wallet(test.club)
            withGuestApp(db, test, guestTime = start) {
                ok(path, CABINET_GUEST, body(RewardAction("preferences", 0, key(), earned = true)))
                db.entry(test.club, CABINET_GUEST)
                assertEquals(1, ok(path, CABINET_GUEST).rows("rights").size)
            }
            withGuestApp(db, test, guestTime = start.plusSeconds(20)) {
                ok(path, CABINET_GUEST, body(RewardAction("preferences", 1, key(), earned = true, ending = true)))
                assertTrue(ok(path, CABINET_GUEST).rows("inbox").isEmpty())
            }
            withGuestApp(db, test, guestTime = start.plusSeconds(185)) {
                repeat(2) { assertEquals("earned", ok(path, CABINET_GUEST).rows("inbox").single().string("kind")) }
            }
            assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_inbox"))
        }

    @Test
    fun crossingTheReviewBoundaryDuringTheUpdateRollsBackTheReceipt() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test)
            db.entry(test.club, CABINET_GUEST)
            val start = test.start.plusSeconds(150)
            withGuestApp(db, test, guestTime = start) {
                val permission = begin(test.club)
                val deadline = start.plusSeconds(600)
                val moment = AtomicReference(deadline.minusSeconds(1))
                val clock =
                    object : Clock() {
                        override fun instant(): Instant = moment.get()

                        override fun getZone(): ZoneId = ZoneOffset.UTC

                        override fun withZone(zone: ZoneId): Clock = fixed(moment.get(), zone)
                    }
                val paused = DelayAtUpdate(db) { moment.set(deadline) }
                val actor = OnboardingActor(THIRD_MANAGER, "platform", managerAuthenticatedAt = moment.get())
                val finish =
                    RewardAction("finish", permission.string("revision").toLong(), key(), permission.string("id"))
                val failure =
                    assertFailsWith<OnboardingFailure> {
                        GuestProgramAuthority(paused, clock).rewards.studio(actor, test.club.toLong(), finish)
                    }
                assertEquals(deadline, moment.get())
                assertEquals("version_conflict", failure.code)
                GuestProgramAuthority(db, clock).rewards.reconcile()
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='finish'"))
                assertEquals(
                    "1",
                    db.scalar("SELECT COUNT(*) FROM reward_rights WHERE state='REVIEW' AND receipt_id IS NULL"),
                )
            }
        }
}

private class DelayAtUpdate(
    private val source: DataSource,
    private val delay: () -> Unit,
) : DataSource by source {
    override fun getConnection(): Connection {
        val connection = source.connection
        return object : Connection by connection {
            override fun prepareStatement(sql: String): PreparedStatement {
                if (sql.startsWith("UPDATE reward_rights ")) delay()
                return connection.prepareStatement(sql)
            }
        }
    }
}

@Tag("it")
class SeasonRewardBoundaryPostgresIT : SeasonRewardBoundaryTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)

    @Test
    fun firstReadersTakeTheSameLocksAsAnExistingOffice() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            val club = test.club
            val office = staff(club) + "/rewards"
            val clientId = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
            val empty = CompletableDeferred<Unit>()
            val resume = CountDownLatch(1)
            val paused =
                AfterRewardProbe(db) {
                    if (empty.complete(Unit)) check(resume.await(15, TimeUnit.SECONDS))
                }
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_clubs"))
            withGuestApp(paused, test, guestTime = test.start.plusSeconds(150)) {
                coroutineScope {
                    val delayed = async { requestAs(office, RECIPIENT) }
                    try {
                        withTimeout(15_000) { empty.await() }
                        // A second reader creates the row after the first saw an empty result.
                        ok(office, RECIPIENT)
                        // A reader of the existing office takes the reward fence before the client.
                        db.connection.use { it.checkLockOrder(club, clientId, resume) }
                    } finally {
                        resume.countDown()
                    }
                    assertEquals(HttpStatusCode.OK, delayed.await().status)
                }
            }
            assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_clubs WHERE club_id=$club"))
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_offers"))
        }

    private suspend fun Connection.checkLockOrder(
        club: String,
        clientId: String,
        resume: CountDownLatch,
    ) {
        autoCommit = false
        try {
            createStatement().use { statement ->
                statement.execute("SET LOCAL lock_timeout = '8s'")
                statement.execute("SELECT club_id FROM reward_clubs WHERE club_id=$club FOR NO KEY UPDATE")
                resume.countDown()
                awaitBlockedReader()
                statement.execute("SELECT id FROM clients WHERE id=$clientId FOR UPDATE NOWAIT")
            }
        } finally {
            rollback()
        }
    }

    @Test
    fun firstOpeningRespectsTheClientThenClubOrderUsedByCheckIn() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            val club = test.club
            val clientId = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
            val office = staff(club) + "/rewards"
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_clubs"))
            withGuestApp(db, test, guestTime = test.start.plusSeconds(150)) {
                coroutineScope {
                    db.connection.use { calendar ->
                        calendar.autoCommit = false
                        try {
                            calendar.createStatement().use { statement ->
                                statement.execute("SELECT id FROM clients WHERE id=$clientId FOR UPDATE")
                                val opening = async { requestAs(office, RECIPIENT) }
                                calendar.awaitBlockedReader()
                                statement.execute("SELECT id FROM clubs WHERE id=$club FOR UPDATE NOWAIT")
                                calendar.commit()
                                assertEquals(HttpStatusCode.OK, opening.await().status)
                            }
                        } finally {
                            calendar.rollback()
                        }
                    }
                }
            }
            assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_clubs WHERE club_id=$club"))
            assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_offers"))
        }

    private suspend fun Connection.awaitBlockedReader() =
        withTimeout(15_000) {
            val query = "SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))"
            createStatement().use { probe ->
                while (!probe.executeQuery(query).use { it.next() }) delay(20)
            }
        }
}

private class AfterRewardProbe(
    private val source: DataSource,
    private val observed: () -> Unit,
) : DataSource by source {
    override fun getConnection(): Connection {
        val db = source.connection
        return object : Connection by db {
            override fun prepareStatement(sql: String): PreparedStatement {
                val statement = db.prepareStatement(sql)
                if (!sql.startsWith("SELECT club_id FROM reward_clubs WHERE")) return statement
                return object : PreparedStatement by statement {
                    override fun executeQuery(): ResultSet = statement.executeQuery().also { observed() }
                }
            }
        }
    }
}
