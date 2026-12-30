package com.example.bot.routes

import com.example.bot.data.client.onboarding.RewardAction
import com.example.bot.data.client.onboarding.RewardItem
import com.example.bot.data.client.onboarding.RewardTerms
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
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class SeasonRewardRoutesFixture : GuestCabinetRoutesFixture() {
    protected val otherGuest = 997734L
    private var login: Instant? = null

    override fun signingInstant(): Instant = login ?: Instant.now()

    protected fun staff(club: String) = "/api/guest-program/staff/clubs/$club/passport"

    protected fun wallet(club: String) = "/api/guest-cabinet/clubs/$club/passport/rewards"

    protected fun event(
        day: String,
        later: List<Int> = emptyList(),
        step: Int = 1,
    ): JsonObject {
        val goal =
            SeasonRule(
                "count",
                "Свой человек",
                "",
                "local",
                "range",
                day,
                LocalDate.parse(day).plusDays(later.size.toLong()).toString(),
                1,
                listOf("8801") + later.map(Int::toString),
                "8801",
                "visit",
                null,
                false,
                listOf(SeasonStep(step, "badge", "Участник", 14)),
            )
        return Json.encodeToJsonElement(SeasonCommand("publish", 0, key(), goal)).jsonObject
    }

    protected val terms =
        RewardTerms(
            1,
            1,
            "Выбор",
            "Один приз",
            listOf(RewardItem("Футболка", "gift", 1), RewardItem("Предпродажа", "privilege")),
            7,
            1,
            1,
            (1..7).toList(),
            "00:00",
            "00:00",
            "Стойка",
            "После входа",
        )

    protected fun key() = UUID.randomUUID().toString()

    protected fun grant(
        role: JsonObject,
        version: Long,
        vararg rights: String,
    ) = body(RewardAction("access", version, key(), role.string("id"), grants = rights.toList()))

    protected fun body(action: RewardAction) = Json.encodeToJsonElement(action).jsonObject

    protected fun JsonObject.rows(key: String) = getValue(key).jsonArray.map { it.jsonObject }

    protected fun JsonObject.act(
        action: String,
        option: Int? = null,
        proof: String = "",
        note: String = "",
    ) = body(
        RewardAction(
            action,
            string("revision").toLong(),
            key(),
            string("id"),
            option = option,
            proof = proof,
            note = note,
        ),
    )

    protected fun DataSource.runSql(query: String) =
        connection.use { connection ->
            connection.createStatement().use { statement -> statement.executeUpdate(query) }
        }

    protected fun DataSource.entry(
        club: String,
        guest: Long,
        eventId: Int = 8801,
    ) {
        val person = scalar("SELECT id FROM users WHERE telegram_user_id=$guest")
        val handler = scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        val sql =
            "INSERT INTO club_visits(club_id,night_start_utc,event_id,user_id," +
                "first_checkin_at,actor_user_id,entry_type,is_early,has_table) " +
                "SELECT club_id,start_at,id,$person,start_at,$handler,'GUEST_LIST_ENTRY',TRUE,FALSE " +
                "FROM events WHERE club_id=$club AND id=$eventId"
        assertEquals(1, runSql(sql))
    }

    protected fun DataSource.day() = scalar("SELECT business_date FROM club_operational_nights WHERE id=8802")

    protected fun launch(
        db: DataSource,
        test: Fixture,
        settings: RewardTerms = terms,
        later: List<Int> = emptyList(),
    ) {
        login = test.start.minusSeconds(30)
        val editor = staff(test.club)
        val office = "$editor/rewards"
        withGuestApp(db, test, guestTime = test.start.minusSeconds(10)) {
            ok(editor, RECIPIENT, event(db.day(), later, settings.step))
            val team = ok(office, RECIPIENT).rows("staff")
            val employee = team.single { it.string("role") == "FLOOR_MANAGER" }
            val manager = team.single { it.string("role") == "CLUB_MANAGER" }
            ok(office, RECIPIENT, grant(employee, 0, "issue"))
            ok(office, RECIPIENT, grant(manager, 1, "review", "issue", "report"))
            val draft = ok(office, RECIPIENT, body(RewardAction("draft", requestId = key(), terms = settings)))
            val publish = RewardAction("publish", 1, key(), draft.string("id"), terms = settings)
            val invalid =
                publish.copy(
                    requestId = key(),
                    terms = terms.copy(items = terms.items.take(1), guarantee = 2),
                )
            assertEquals(HttpStatusCode.Conflict, requestAs(office, RECIPIENT, body(invalid)).status)
            val closedDay =
                java.time.LocalDate
                    .parse(db.day())
                    .plusDays(4)
                    .dayOfWeek.value
            val closed = publish.copy(requestId = key(), terms = settings.copy(weekdays = listOf(closedDay), days = 1))
            assertEquals(HttpStatusCode.Conflict, requestAs(office, RECIPIENT, body(closed)).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(office, THIRD_MANAGER, body(publish)).status)
            repeat(2) { assertEquals("LIVE", ok(office, RECIPIENT, body(publish)).string("status")) }
            for (person in listOf(CABINET_GUEST, otherGuest)) {
                val before = ok(wallet(test.club), person)
                assertTrue(before.rows("rights").isEmpty())
                assertTrue(
                    before
                        .rows("offers")
                        .single()
                        .toString()
                        .contains(settings.name),
                )
            }
        }
        login = null
    }

    protected suspend fun ApplicationTestBuilder.right(
        club: String,
        guest: Long = CABINET_GUEST,
    ) = ok(wallet(club), guest).rows("rights").single()

    protected suspend fun ApplicationTestBuilder.reserve(
        club: String,
        guest: Long = CABINET_GUEST,
    ): JsonObject {
        val chosen = ok(wallet(club), guest, right(club, guest).act("choose", 0))
        return ok(wallet(club), guest, chosen.act("reserve"))
    }

    protected suspend fun ApplicationTestBuilder.begin(club: String): JsonObject {
        val path = staff(club) + "/rewards"
        val chosen = reserve(club)
        val qr = ok(wallet(club), CABINET_GUEST, chosen.act("present"))
        val scan = body(RewardAction("inspect", proof = qr.string("visual")))
        val inspection = ok(path, THIRD_MANAGER, scan)
        val start = chosen.act("begin", proof = inspection.string("check"))
        val handoff = ok(path, THIRD_MANAGER, start)
        assertEquals("HANDOFF", handoff.string("status"))
        assertEquals("recheck", ok(path, THIRD_MANAGER, start).string("status"))
        assertEquals("unavailable", ok(path, THIRD_MANAGER, scan).string("status"))
        return handoff
    }

    protected fun DataSource.followingNight(
        club: String,
        eventId: Int,
        date: LocalDate,
    ) {
        val client = scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val zone = ZoneId.of(scalar("SELECT timezone FROM clubs WHERE id=$club"))
        val start = date.atStartOfDay(zone).toInstant()
        val end = start.plusSeconds(28800)
        val nightId = eventId + 1
        val statements =
            listOf(
                "INSERT INTO events(id,club_id,start_at,end_at) VALUES($eventId,$club,'$start','$end')",
                "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone," +
                    "start_at,end_at,source,status,created_at,updated_at) VALUES" +
                    "($nightId,$client,$club,'$date','$zone','$start','$end'," +
                    "'EXCEPTION','SCHEDULED','$start','$start')",
                "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                    "legacy_start_at,legacy_end_at) VALUES($club,$nightId,$eventId,'$start','$end')",
                "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES($club,$nightId,$eventId)",
            )
        statements.forEach { assertEquals(1, runSql(it)) }
    }
}
