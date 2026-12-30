package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.RewardAction
import com.example.bot.data.client.onboarding.RewardReportQuery
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class SeasonRewardRoutesTest : SeasonRewardRoutesFixture() {
    @Test
    fun durableWorkerCreditsUnopenedPassportsAndSharesOneUnitAcrossTwoDeliveries() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test)
            val time = test.start.plusSeconds(150)
            val wallet = wallet(test.club)
            val office = staff(test.club) + "/rewards"
            val guests = listOf(CABINET_GUEST, otherGuest)
            guests.forEach { db.entry(test.club, it) }
            withGuestApp(db, test, guestTime = time) {
                val authority = GuestProgramAuthority(db, Clock.fixed(time, ZoneOffset.UTC))
                repeat(2) { authority.rewards.reconcile() }
                assertEquals("2", db.scalar("SELECT COUNT(*) FROM reward_rights"))
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM season_passport_progress"))
                val choices = guests.map { ok(wallet, it, right(test.club, it).act("choose", 0)) }
                val results =
                    coroutineScope {
                        guests
                            .mapIndexed {
                                    i,
                                    guest,
                                ->
                                async { requestAs(wallet, guest, choices[i].act("reserve")).status }
                            }.awaitAll()
                    }
                assertEquals(1, results.count { it == HttpStatusCode.OK })
                assertEquals(1, results.count { it == HttpStatusCode.Conflict })
                val winner = guests[results.indexOf(HttpStatusCode.OK)]
                val other = guests.single { it != winner }
                val hold = right(test.club, winner)
                assertEquals(HttpStatusCode.NotFound, requestAs(wallet, other, hold.act("cancel")).status)
                val postponed = ok(wallet, other, right(test.club, other).act("later"))
                assertEquals("DEFERRED", postponed.string("status"))
                val ticket = ok(wallet, winner, hold.act("present"))
                val staff = listOf(THIRD_MANAGER, SECOND_MANAGER)
                val checks =
                    staff.mapIndexed { i, employee ->
                        val value = ticket.string(if (i == 0) "manual" else "visual")
                        ok(office, employee, body(RewardAction("inspect", proof = value))).string("check")
                    }
                val attempts =
                    coroutineScope {
                        staff
                            .mapIndexed { i, employee ->
                                async {
                                    requestAs(office, employee, hold.act("begin", proof = checks[i])).status
                                }
                            }.awaitAll()
                    }
                assertEquals(1, attempts.count { it == HttpStatusCode.OK })
                val employee = staff[attempts.indexOf(HttpStatusCode.OK)]
                val finish = right(test.club, winner).act("finish")
                val receipt = ok(office, employee, finish)
                assertEquals(receipt, ok(office, employee, finish))
                assertEquals("DELIVERED", receipt.string("status"))
                assertEquals(receipt.string("receipt"), right(test.club, winner).string("receipt"))
                val choice = ok(wallet, other, postponed.act("choose", 1))
                ok(wallet, other, choice.act("reserve"))
                val report = ok("$office/report", RECIPIENT, obj("start" to db.day(), "end" to db.day()))
                val summary = report.rows("rewards").single()
                assertEquals("2", summary.string("people"))
                assertEquals("1", summary.string("delivered"))
                assertEquals(
                    "0",
                    summary
                        .rows("items")
                        .first()["stock"]!!
                        .jsonObject
                        .string("free"),
                )
                assertFalse(report.toString().contains(ticket.string("visual")))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='finish'"))
            }
        }

    @Test
    fun cancelledVisitDuringHandOffAndReinstatementDoNotCreateAnotherGift() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test, terms.copy(items = terms.items.take(1), guarantee = 1))
            db.entry(test.club, CABINET_GUEST)
            val office = staff(test.club) + "/rewards"
            withGuestApp(db, test, guestTime = test.start.plusSeconds(155)) {
                val handoff = begin(test.club)
                val correction =
                    staff(test.club).removeSuffix("/passport") + "/visits/" + db.scalar("SELECT id FROM club_visits") +
                        "/correction"
                val void = obj("action" to "void", "reason" to "Проверка прихода", "version" to "1")
                ok(correction, SECOND_MANAGER, void)
                assertEquals(HttpStatusCode.Conflict, requestAs(office, THIRD_MANAGER, handoff.act("finish")).status)
                val disputed = right(test.club)
                assertEquals("REVIEW", disputed.string("state"))
                val result = disputed.act("delivered", note = "Гость подтвердил получение")
                assertEquals(HttpStatusCode.NotFound, requestAs(office, THIRD_MANAGER, result).status)
                val receipt = ok(office, SECOND_MANAGER, result)
                ok(
                    correction,
                    SECOND_MANAGER,
                    obj(
                        "action" to "restore",
                        "reason" to "Вход подтверждён",
                        "version" to "2",
                    ),
                )
                assertEquals(receipt.string("receipt"), right(test.club).string("receipt"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_rights"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='delivered'"))
            }
        }

    @Test
    fun populatedV129IsNotEnrolledAndASeasonCannotBeBackfilled() =
        databaseAt("129") { db ->
            val test = prepare(db, currentNight = true)
            val staff = staff(test.club)
            val guest = "/api/guest-cabinet/clubs/${test.club}"
            val time = test.start.plusSeconds(150)
            withGuestApp(db, test, guestTime = time) {
                ok(staff, RECIPIENT, event(db.day()))
                ok("$guest/passport", CABINET_GUEST)
                db.entry(test.club, CABINET_GUEST)
                assertEquals(1, ok("$guest/passport", CABINET_GUEST).rows("awards").size)
            }

            fun snapshot() =
                listOf(
                    "command_body FROM season_passport_commands",
                    "cycles FROM season_passport_progress",
                    "basis FROM season_passport_progress",
                    "award_key FROM season_passport_awards",
                    "CAST(earned_at AS VARCHAR) FROM season_passport_awards",
                    "guest_admission_version FROM club_visits",
                ).map { db.scalar("SELECT $it") }
            val before = snapshot()
            val dialect = db.connection.use { if (it.metaData.databaseProductName == "H2") "h2" else "postgresql" }
            assertEquals(1, migrateBookingRulesFixture(db, dialect))
            assertEquals(0, migrateBookingRulesFixture(db, dialect))
            assertTrue(before == snapshot())
            withGuestApp(db, test, guestTime = time) {
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_clubs"))
                assertFalse("rewards" in ok("$guest/passport", CABINET_GUEST))
                val early =
                    requestAs(
                        "$staff/rewards",
                        RECIPIENT,
                        body(RewardAction("publish", requestId = key(), terms = terms)),
                    )
                assertEquals(HttpStatusCode.Conflict, early.status)
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_rights"))
            }
        }

    @Test
    fun optInUnsubscribeRateLimitAndRenewalKeepManualAndQrAsOnePresentation() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test, terms.copy(reserveMinutes = 10))
            val wallet = wallet(test.club)
            val office = staff(test.club) + "/rewards"
            val time = test.start.plusSeconds(150)
            lateinit var ticket: JsonObject
            withGuestApp(db, test, guestTime = time) {
                val opt = RewardAction("preferences", 0, key(), earned = true, ending = true)
                ok(wallet, CABINET_GUEST, body(opt))
                db.entry(test.club, CABINET_GUEST)
                repeat(2) { assertEquals(1, ok(wallet, CABINET_GUEST).rows("inbox").size) }
                ok(wallet, CABINET_GUEST, body(RewardAction("preferences", 1, key())))
                assertEquals(0, ok(wallet, CABINET_GUEST).rows("inbox").size)
                val reserved = reserve(test.club)
                val old = ok(wallet, CABINET_GUEST, reserved.act("present"))
                ticket = ok(wallet, CABINET_GUEST, reserved.act("present"))
                for (field in listOf("manual", "visual")) {
                    val scan = body(RewardAction("inspect", proof = old.string(field)))
                    assertEquals("unavailable", ok(office, THIRD_MANAGER, scan).string("status"))
                }
                repeat(6) {
                    assertEquals(
                        "unavailable",
                        ok(office, THIRD_MANAGER, body(RewardAction("inspect", proof = "wrong"))).string("status"),
                    )
                }
                val valid = body(RewardAction("inspect", proof = ticket.string("visual")))
                assertEquals("limited", ok(office, THIRD_MANAGER, valid).string("status"))
                assertEquals("inspect", ok(office, SECOND_MANAGER, valid).string("status"))
                assertEquals(0, ok(wallet, CABINET_GUEST).rows("inbox").size)
            }
            withGuestApp(db, test, guestTime = time.plusSeconds(120)) {
                val expired = body(RewardAction("inspect", proof = ticket.string("manual")))
                assertEquals("unavailable", ok(office, THIRD_MANAGER, expired).string("status"))
                val active = right(test.club)
                assertEquals("RESERVED", active.string("state"))
                val cancel = active.act("cancel")
                repeat(2) { assertEquals("CHOSEN", ok(wallet, CABINET_GUEST, cancel).string("status")) }
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='cancel'"))
            }
        }

    @Test
    fun reservationExpiryAndRoleLossCannotFreeAHandoff() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test)
            db.entry(test.club, CABINET_GUEST)
            val office = staff(test.club) + "/rewards"
            val t = test.start.plusSeconds(150)
            withGuestApp(db, test, guestTime = t) {
                reserve(test.club)
                val offer = ok(office, RECIPIENT).rows("offers").single()
                val invalid =
                    RewardAction(
                        "adjust",
                        offer.string("revision").toLong(),
                        key(),
                        offer.string("id"),
                        option = 0,
                        total = 0,
                        note = "Инвентаризация",
                    )
                assertEquals(HttpStatusCode.Conflict, requestAs(office, RECIPIENT, body(invalid)).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(office, THIRD_MANAGER, body(invalid)).status)
            }
            withGuestApp(db, test, guestTime = t.plusSeconds(60)) {
                repeat(2) {
                    val after = right(test.club)
                    assertEquals("CHOSEN", after.string("state"))
                    assertEquals("0", after.string("item"))
                }
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='release'"))
                val handoff = begin(test.club)
                val employee = ok(office, RECIPIENT).rows("staff").single { it.string("role") == "FLOOR_MANAGER" }
                ok(office, RECIPIENT, grant(employee, 2))
                assertEquals(HttpStatusCode.NotFound, requestAs(office, THIRD_MANAGER, handoff.act("finish")).status)
                val current = right(test.club)
                assertEquals("REVIEW", current.string("state"))
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(wallet(test.club), CABINET_GUEST, current.act("cancel")).status,
                )
                val offer = ok(office, RECIPIENT).rows("offers").single()
                val line = offer.rows("lines").first()
                assertEquals("0", line.string("free"))
                assertEquals("1", line.string("review"))
                val decision = current.act("notDelivered", note = "Сотрудник не передавал")
                repeat(2) { assertEquals("OPEN", ok(office, SECOND_MANAGER, decision).string("status")) }
                val fresh =
                    ok(office, RECIPIENT)
                        .rows("offers")
                        .single()
                        .rows("lines")
                        .first()
                assertEquals("1", fresh.string("free"))
            }
        }

    @Test
    fun correctionBeforePickupRestoresOriginalGuaranteeNotAnExtension() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test, terms.copy(items = terms.items.take(1), guarantee = 1))
            db.entry(test.club, CABINET_GUEST)
            val office = staff(test.club) + "/rewards"
            val edit =
                staff(
                    test.club,
                ).removeSuffix("/passport") + "/visits/" + db.scalar("SELECT id FROM club_visits") + "/correction"
            val time = test.start.plusSeconds(150)
            lateinit var issued: JsonObject
            withGuestApp(db, test, guestTime = time) {
                issued = right(test.club)
                reserve(test.club)
                ok(edit, SECOND_MANAGER, obj("action" to "void", "version" to "1", "reason" to "Сверка"))
                assertEquals("VOID", right(test.club).string("state"))
                val line =
                    ok(office, RECIPIENT)
                        .rows("offers")
                        .single()
                        .rows("lines")
                        .single()
                assertEquals("1", line.string("pledged"))
                assertEquals("0", line.string("free"))
            }
            withGuestApp(db, test, guestTime = time.plusSeconds(45)) {
                ok(edit, SECOND_MANAGER, obj("action" to "restore", "version" to "2", "reason" to "Подтверждение"))
                val restored = right(test.club)
                assertEquals("OPEN", restored.string("state"))
                assertEquals(issued.string("id"), restored.string("id"))
                assertEquals(issued.string("expires"), restored.string("expires"))
            }
            withGuestApp(db, test, guestTime = test.start.plusSeconds(7 * 86400L)) {
                val expired = right(test.club)
                assertEquals("EXPIRED", expired.string("state"))
                val line =
                    ok(wallet(test.club), CABINET_GUEST)
                        .rows("offers")
                        .single()
                        .rows("lines")
                        .single()
                assertEquals("1", line.string("free"))
            }
        }

    @Test
    fun onlyClosedObservationsEnterTheReturnDenominatorAndNobodyNeedsToOpenThePassport() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            val first = LocalDate.parse(db.day())
            launch(db, test)
            db.entry(test.club, CABINET_GUEST)
            db.entry(test.club, otherGuest)
            val transfer = test.start.plusSeconds(160)
            val office = staff(test.club) + "/rewards"
            withGuestApp(db, test, guestTime = transfer) {
                val receipt = ok(office, THIRD_MANAGER, begin(test.club).act("finish"))
                assertEquals("DELIVERED", receipt.string("status"))
                val open = ok("$office/report", SECOND_MANAGER, obj("start" to db.day(), "end" to db.day()))
                val cohort = open.getValue("guests").jsonObject
                assertEquals("1", cohort.string("open"))
                assertEquals("0", cohort.string("observed"))
                assertEquals("2", cohort.string("visits"))
                assertEquals("2", open.rows("rewards").single().string("rights"))
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM season_passport_progress"))
                db.followingNight(test.club, 9401, first.plusDays(2))
                db.entry(test.club, CABINET_GUEST, 9401)
                val later = transfer.plusSeconds(32L * 86400)
                val reader = GuestProgramAuthority(db, Clock.fixed(later, ZoneOffset.UTC)).rewards
                val actor = OnboardingActor(RECIPIENT, "platform", managerAuthenticatedAt = later)
                val query = RewardReportQuery(db.day(), first.plusDays(2).toString())
                val measured = reader.report(actor, test.club.toLong(), query)
                val closed = measured.getValue("guests").jsonObject
                assertEquals("3", closed.string("visits"))
                assertEquals("2", closed.string("people"))
                assertEquals("1", closed.string("repeat"))
                assertEquals("1", closed.string("observed"))
                assertEquals("1", closed.string("returned"))
                assertEquals("0", closed.string("open"))
                assertEquals(3, closed.rows("months").sumOf { it.string("visits").toInt() })
                assertEquals("1", measured.rows("rewards").single().string("expired"))
                assertEquals("1", measured.rows("rewards").single().string("delivered"))
                val past =
                    reader
                        .report(
                            actor,
                            test.club.toLong(),
                            query.copy(end = db.day()),
                        ).getValue("guests")
                        .jsonObject
                assertEquals("2", past.string("visits"))
                assertEquals("1", past.string("returned"))
                val zero =
                    reader.report(
                        actor,
                        test.club.toLong(),
                        query.copy(start = first.plusDays(4).toString(), end = first.plusMonths(2).toString()),
                    )
                assertEquals("0", zero.rows("rewards").single().string("rights"))
                assertTrue(
                    zero
                        .getValue("guests")
                        .jsonObject
                        .rows("months")
                        .all { it.string("visits") == "0" },
                )
            }
        }

    @Test
    fun replacingPresentationOrRemovingAnIssuerInvalidatesEarlierInspections() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test)
            db.entry(test.club, CABINET_GUEST)
            val office = staff(test.club) + "/rewards"
            withGuestApp(db, test, guestTime = test.start.plusSeconds(150)) {
                val hold = reserve(test.club)

                suspend fun token() = ok(wallet(test.club), CABINET_GUEST, hold.act("present")).string("manual")

                suspend fun inspect(value: String) =
                    ok(office, THIRD_MANAGER, body(RewardAction("inspect", proof = value)))
                val old = token()
                val prior = inspect(old)
                val latest = token()
                val outdated = hold.act("begin", proof = prior.string("check"))
                assertEquals(HttpStatusCode.Conflict, requestAs(office, THIRD_MANAGER, outdated).status)
                assertEquals("unavailable", inspect(old).string("status"))
                val fresh = inspect(latest)
                val home = ok(office, RECIPIENT)
                val manager = home.rows("staff").single { it.string("role") == "CLUB_MANAGER" }
                val offer = home.rows("offers").single()
                val restrict =
                    RewardAction(
                        "handlers",
                        offer.string("revision").toLong(),
                        key(),
                        offer.string("id"),
                        grants = listOf(manager.string("id")),
                    )
                ok(office, RECIPIENT, body(restrict))
                val invalid = hold.act("begin", proof = fresh.string("check"))
                assertEquals(HttpStatusCode.NotFound, requestAs(office, THIRD_MANAGER, invalid).status)
                assertEquals("unavailable", inspect(latest).string("status"))
                assertEquals("RESERVED", right(test.club).string("state"))
                val remaining = ok(office, SECOND_MANAGER, body(RewardAction("inspect", proof = latest)))
                assertEquals("inspect", remaining.string("status"))
                val result = ok(office, SECOND_MANAGER, hold.act("begin", proof = remaining.string("check")))
                assertEquals("HANDOFF", result.string("status"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='begin'"))
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM reward_presentations"))
            }
        }

    @Test
    fun evenAnInterruptionAfterPermissionDoesNotReturnAnItemOrAuthorizeAnotherHandover() =
        databaseAt(null) { db ->
            val test = prepare(db, currentNight = true)
            launch(db, test)
            db.entry(test.club, CABINET_GUEST)
            val time = test.start.plusSeconds(150)
            withGuestApp(db, test, guestTime = time) {
                val start = begin(test.club)
                assertEquals("HANDOFF", start.string("status"))
                val approved = ok(staff(test.club) + "/rewards", THIRD_MANAGER).rows("cases").single()
                val started = Instant.parse(approved.getValue("right").jsonObject.string("started"))
                assertEquals(started.plusSeconds(600), Instant.parse(approved.string("handoffUntil")))
                val ledger = GuestProgramAuthority(db, Clock.fixed(time.plusSeconds(700), ZoneOffset.UTC)).rewards
                repeat(2) { ledger.reconcile() }
                val reviewer =
                    OnboardingActor(SECOND_MANAGER, "platform", managerAuthenticatedAt = time.plusSeconds(700))
                val owner = OnboardingActor(RECIPIENT, "platform", managerAuthenticatedAt = time.plusSeconds(700))
                val id = test.club.toLong()
                val disputed = ledger.studio(reviewer, id).rows("cases").single()
                assertFalse("handoffUntil" in disputed)
                val frozen = disputed.getValue("right").jsonObject
                assertEquals("REVIEW", frozen.string("state"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='uncertain'"))
                assertEquals(
                    "0",
                    ledger
                        .studio(owner, id)
                        .rows("offers")
                        .single()
                        .rows("lines")
                        .first()
                        .string("free"),
                )
                val resolution =
                    RewardAction(
                        "delivered",
                        frozen.string("revision").toLong(),
                        key(),
                        frozen.string("id"),
                        note = "Гость подтвердил вручение",
                    )
                val closed = ledger.studio(reviewer, id, resolution)
                assertEquals(closed, ledger.studio(reviewer, id, resolution))
                assertEquals("DELIVERED", closed.string("status"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM reward_history WHERE operation='delivered'"))
            }
        }
}

@Tag("it")
class SeasonRewardRoutesPostgresIT : SeasonRewardRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
