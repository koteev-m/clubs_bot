package com.example.bot.routes

import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import javax.sql.DataSource
import kotlin.test.assertEquals

open class ClubNightDeskFixture : ClientManagerRoutesFixture() {
    protected suspend fun ApplicationTestBuilder.setup(
        source: DataSource,
        openShift: Boolean = true,
        durationSeconds: Long = 3600,
        opensAt: Instant? = null,
        number: Int = 1,
        zone: ZoneId? = null,
    ): DeskFixture {
        val (club, other) = business(source)
        val roster = "$C/clubs/$club/managers"
        claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
        claim(invite(roster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
        val layout = ok("$C/clubs/$club/halls", SECOND_MANAGER, obj("name" to "Зал"))
        val hall = layout["halls"]!!.jsonArray.single().jsonObject
        val withTable =
            ok(
                "$C/clubs/$club/halls/${hall.string("id")}/tables",
                SECOND_MANAGER,
                JsonObject(
                    obj("label" to "Стол $number", "expectedVersion" to hall.string("layoutRevision")) +
                        ("tableNumber" to JsonPrimitive(number)) + ("capacity" to JsonPrimitive(6)),
                ),
            )
        val table =
            withTable["halls"]!!.jsonArray.single().jsonObject["tables"]!!.jsonArray.single().jsonObject.string(
                "id",
            )
        val slot = source.scalar("SELECT booking_table_id FROM hall_tables WHERE id=$table")
        val org = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        if (zone != null) source.execute("UPDATE clubs SET timezone='${zone.id}' WHERE id=$club")
        val tz = ok("$C/clubs/$club/profile", SECOND_MANAGER).string("timezone")
        val now = Instant.now().truncatedTo(ChronoUnit.SECONDS)
        val start = opensAt ?: now.minusSeconds(120)
        val end = (opensAt ?: now).plusSeconds(durationSeconds)
        val date = start.atZone(ZoneId.of(tz)).toLocalDate()
        source.execute(
            "UPDATE tables SET active=TRUE WHERE id=$slot",
            "INSERT INTO events(id,club_id,start_at,end_at) VALUES (8801,$club,'$start','$end')",
            "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone," +
                "start_at,end_at,source,status,created_at,updated_at) " +
                "VALUES (8802,$org,$club,'$date','$tz','$start','$end','EXCEPTION','SCHEDULED','$now','$now')",
            "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                "legacy_start_at,legacy_end_at) " +
                "VALUES ($club,8802,8801,'$start','$end')",
            "INSERT INTO booking_cutover_fences(club_id,canonical_night_id,booking_table_id) VALUES ($club,8802,$slot)",
        )
        if (openShift) {
            source.execute(
                "INSERT INTO shift_reports(club_id,night_start_utc,status,created_at,updated_at) VALUES " +
                    "($club,'$start','DRAFT','$now','$now')",
            )
        }
        val desk = DeskFixture(club, other, "8802", table, "$C/clubs/$club/operations")
        assertEquals(
            "free",
            ok(
                desk.path,
                THIRD_MANAGER,
            )["halls"]!!.jsonArray.single().jsonObject["tables"]!!.jsonArray.single().jsonObject.string("status"),
        )
        return desk
    }

    protected fun seat(
        desk: DeskFixture,
        table: String,
        amount: String,
        method: String,
    ) = JsonObject(
        obj(
            "action" to "seat",
            "nightId" to desk.night,
            "tableId" to table,
            "mode" to "DEPOSIT",
            "amountMinor" to amount,
            "method" to method,
            "categoryVersion" to "1",
        ) +
            ("expectedLastSessionId" to JsonNull) + ("extras" to JsonObject(emptyMap())),
    )

    protected fun mixedSeat(
        desk: DeskFixture,
        total: String,
        cash: String,
    ): JsonObject = JsonObject(seat(desk, desk.table, total, "MIXED") + obj("cashMinor" to cash))

    protected fun DataSource.execute(vararg statements: String) {
        connection.use { connection ->
            connection.createStatement().use { statement -> statements.forEach { statement.executeUpdate(it) } }
        }
    }

    protected data class DeskFixture(
        val club: String,
        val other: String,
        val night: String,
        val table: String,
        val path: String,
    )
}
