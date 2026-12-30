package com.example.bot.routes

import com.example.bot.data.client.onboarding.SeasonCommand
import com.example.bot.data.client.onboarding.SeasonRule
import com.example.bot.data.client.onboarding.SeasonStep
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class SeasonRollingSeriesRoutesTest : GuestCabinetRoutesFixture() {
    private val moscow = ZoneId.of("Europe/Moscow")

    @Test
    fun rollingSeriesSurvivesLateEntryReloadAndCorrectionWithoutExtendingTheAward() =
        databaseAt(null) { db ->
            val fixture = prepare(db, currentNight = true)
            val club = fixture.club
            val first =
                fixture.start
                    .atZone(moscow)
                    .toLocalDate()
                    .plusDays(2)
            val staff = "/api/guest-program/staff/clubs/$club"
            val editor = "$staff/passport"
            val passport = "/api/guest-cabinet/clubs/$club/passport"
            val rule = newSeries(db, club, first)
            withGuestApp(db, fixture, guestTime = fixture.start.plusSeconds(150)) {
                assertEquals("true", ok(editor, RECIPIENT).string("rollingSeries"))
                val invalid = command("publish", 0, rule.copy(kind = "count"))
                assertEquals(HttpStatusCode.BadRequest, requestAs(editor, RECIPIENT, invalid).status)
                val draft = ok(editor, RECIPIENT, command("draft", 0, rule))
                assertEquals("rolling", draft["drafts"]!!.jsonObject["series"]!!.jsonObject.string("period"))
                val publish = command("publish", 1, rule)
                repeat(2) { assertEquals("2", ok(editor, RECIPIENT, publish).string("version")) }
                val task = ok(passport, CABINET_GUEST)["tasks"]!!.jsonArray.single().jsonObject
                assertEquals("9102", task["next"]!!.jsonObject.string("event"))
                assertEquals("0", task.string("score"))
            }
            val finalNight = first.plusDays(3).atStartOfDay(moscow).toInstant()
            val time = finalNight.plusSeconds(1800)
            lateinit var awarded: JsonObject
            withGuestApp(db, fixture, guestTime = time) {
                admit(db, club, 9102)
                admit(db, club, 9103)
                awarded = currentAward(passport)
                assertEquals(finalNight.toString(), awarded.string("earned"))
                assertEquals(finalNight.plusSeconds(14 * 86400L).toString(), awarded.string("expires"))
                admit(db, club, 9100, first.atTime(2, 50).atZone(moscow).toInstant())
                assertEquals(awarded, currentAward(passport))
                val all = ok(passport, CABINET_GUEST)["tasks"]!!.jsonArray.single().jsonObject
                assertEquals(listOf("9102", "9103"), all["collected"]!!.jsonArray.map { it.jsonObject.string("event") })
                assertEquals("3", db.scalar("SELECT COUNT(*) FROM club_visits"))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM season_passport_awards"))
            }
            // Fast-forward only the guest calendar. Staff requests are signed on the wall clock.
            withGuestApp(db, fixture, guestTime = time.plusSeconds(300), musicClock = Clock.systemUTC()) {
                assertEquals(awarded, currentAward(passport))
                val december = correction(db, staff, 9100)
                ok(december, SECOND_MANAGER, correction("void", "1"))
                assertEquals(awarded, currentAward(passport))
                val necessary = correction(db, staff, 9102)
                val void = correction("void", "1")
                val removed = ok(necessary, SECOND_MANAGER, void)
                assertEquals(HttpStatusCode.Conflict, requestAs(necessary, SECOND_MANAGER, void).status)
                assertTrue(ok(passport, CABINET_GUEST)["awards"]!!.jsonArray.isEmpty())
                assertEquals("0", db.scalar("SELECT COUNT(*) FROM season_passport_awards WHERE valid=TRUE"))
                ok(necessary, SECOND_MANAGER, correction("restore", removed.string("version")))
                assertEquals(awarded, currentAward(passport))
                assertEquals("1", db.scalar("SELECT COUNT(*) FROM season_passport_awards"))
            }
        }

    @Test
    fun lateIsolatedEntryCannotReplaceAnIssuedStepOfTheSameRound() =
        databaseAt(null) { db ->
            val fixture = prepare(db, currentNight = true)
            val club = fixture.club
            val first =
                fixture.start
                    .atZone(moscow)
                    .toLocalDate()
                    .plusDays(2)
            val staff = "/api/guest-program/staff/clubs/$club"
            val editor = "$staff/passport"
            val passport = "/api/guest-cabinet/clubs/$club/passport"
            val rule = newSeries(db, club, first)
            val lower = SeasonStep(1, "badge", "Старт", 7)
            val rounds = rule.copy(repeat = true, steps = listOf(lower) + rule.steps)
            withGuestApp(db, fixture, guestTime = fixture.start.plusSeconds(150)) {
                ok(editor, RECIPIENT, command("publish", 0, rounds))
                assertTrue(ok(passport, CABINET_GUEST)["awards"]!!.jsonArray.isEmpty())
            }
            val time =
                first
                    .plusDays(3)
                    .atStartOfDay(moscow)
                    .toInstant()
                    .plusSeconds(1800)
            withGuestApp(db, fixture, guestTime = time, musicClock = Clock.systemUTC()) {
                admit(db, club, 9102)
                val firstStep = currentAward(passport)
                admit(db, club, 9103)
                val both = ok(passport, CABINET_GUEST)["awards"]!!.jsonArray
                assertEquals(2, both.size)
                assertTrue(firstStep in both)
                admit(db, club, 9100, first.atTime(2, 50).atZone(moscow).toInstant())
                repeat(2) { assertEquals(both, ok(passport, CABINET_GUEST)["awards"]) }
                val path = correction(db, staff, 9100)
                ok(path, SECOND_MANAGER, correction("void", "1"))
                assertEquals(both, ok(passport, CABINET_GUEST)["awards"])
                ok(path, SECOND_MANAGER, correction("restore", "2"))
                assertEquals(both, ok(passport, CABINET_GUEST)["awards"])
                assertEquals("2", db.scalar("SELECT COUNT(*) FROM season_passport_awards"))
            }
        }

    private suspend fun ApplicationTestBuilder.currentAward(passport: String) =
        ok(passport, CABINET_GUEST)["awards"]!!.jsonArray.single().jsonObject

    private fun command(
        action: String,
        version: Long,
        rule: SeasonRule,
    ) = Json.encodeToJsonElement(SeasonCommand(action, version, UUID.randomUUID().toString(), rule)).jsonObject

    private fun correction(
        action: String,
        version: String,
    ) = obj("action" to action, "version" to version, "reason" to "Сверка личного входа")

    private fun correction(
        db: DataSource,
        staff: String,
        event: Int,
    ) = "$staff/visits/${db.scalar("SELECT id FROM club_visits WHERE event_id=$event")}/correction"

    private fun admit(
        db: DataSource,
        club: String,
        event: Int,
        time: Instant? = null,
    ) {
        val at = time?.let { "'$it'" } ?: "start_at"
        val guest = db.scalar("SELECT id FROM users WHERE telegram_user_id=$CABINET_GUEST")
        val actor = db.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        db.connection.use { connection ->
            connection.createStatement().use { statement ->
                val row =
                    statement.executeUpdate(
                        "INSERT INTO club_visits(club_id,night_start_utc,event_id,user_id," +
                            "first_checkin_at,actor_user_id," +
                            "entry_type,is_early,has_table) SELECT club_id,start_at,id,$guest,$at,$actor," +
                            "'GUEST_LIST_ENTRY',TRUE,FALSE FROM events WHERE club_id=$club AND id=$event",
                    )
                assertEquals(1, row)
            }
        }
    }

    private fun nightStatements(
        client: String,
        club: String,
        date: LocalDate,
        i: Int,
    ): List<String> {
        val start = date.atStartOfDay(moscow).toInstant()
        val end = start.plusSeconds(43200)
        val event = 9100 + i
        val night = 9200 + i
        return listOf(
            "INSERT INTO events(id,club_id,start_at,end_at) VALUES($event,$club,'$start','$end')",
            "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone," +
                "start_at,end_at,source,status,created_at,updated_at) VALUES" +
                "($night,$client,$club,'$date','$moscow','$start','$end','EXCEPTION','SCHEDULED','$start','$start')",
            "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                "legacy_start_at,legacy_end_at) VALUES($club,$night,$event,'$start','$end')",
            "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES($club,$night,$event)",
        )
    }

    private fun newSeries(
        db: DataSource,
        club: String,
        first: LocalDate,
    ): SeasonRule {
        val client = db.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val nights = listOf(0, 2, 3)
        val rows = nights.flatMap { nightStatements(client, club, first.plusDays(it.toLong()), it) }
        db.connection.use { connection ->
            connection.createStatement().use { statement ->
                for (row in rows) assertEquals(1, statement.executeUpdate(row))
            }
        }
        return SeasonRule(
            "series",
            "Серия открытий",
            "",
            "local",
            "rolling",
            first.toString(),
            first.plusDays(3).toString(),
            2,
            nights.map { (9100 + it).toString() },
            "9100",
            "visit",
            null,
            false,
            listOf(SeasonStep(2, "badge", "Знакомое лицо", 14)),
        )
    }
}

@Tag("it")
class SeasonRollingSeriesRoutesPostgresIT : SeasonRollingSeriesRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
