package com.example.bot.routes

import com.example.bot.data.finance.ShiftReportRepository
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.sql.Database
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

open class ClubSeatingCorrectionsRoutesDataTest : ClubNightDeskFixture() {
    @Test
    fun `corrected payment preserves original tender rows and separate top up across replay and conflicts`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val seat = ok(desk.path, THIRD_MANAGER, seat(desk, desk.table, "310000", "CASH"))
                val id = seat.string("sessionId")
                val topUp =
                    JsonObject(
                        seat(desk, desk.table, "400000", "CARD") - "mode" +
                            obj("action" to "top_up", "sessionId" to id, "expectedLastSessionId" to id),
                    )
                ok(desk.path, THIRD_MANAGER, topUp)
                val correction = paymentCorrection(desk, id, seat.string("operationId"))
                val key = UUID.randomUUID().toString()
                val receipt = ok(desk.path, THIRD_MANAGER, correction, key = key)
                assertEquals(receipt, ok(desk.path, THIRD_MANAGER, correction, key = key))
                assertEquals(HttpStatusCode.Conflict, requestAs(desk.path, THIRD_MANAGER, correction).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(desk.path, RECIPIENT, correction).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/${desk.other}/operations", THIRD_MANAGER, correction).status,
                )
                assertEquals("710000", source.scalar("SELECT SUM(amount_minor) FROM table_deposit_operations"))
                assertEquals(
                    "3400000",
                    source.scalar("SELECT SUM(amount_minor) FROM client_effective_deposit_operations"),
                )
                assertEquals(
                    "1000000",
                    source.scalar("SELECT SUM(received_cash_minor) FROM client_effective_deposit_operations"),
                )
                assertEquals(
                    "2000000",
                    source.scalar("SELECT SUM(received_card_minor) FROM client_effective_deposit_operations"),
                )
                assertEquals(
                    "3400000",
                    source.scalar("SELECT SUM(amount_minor) FROM client_effective_deposit_allocations"),
                )
                val reduced =
                    JsonObject(
                        correction +
                            obj(
                                "expectedVersion" to receipt.string("correctionId"),
                                "amountMinor" to "2500000",
                            ),
                    )
                val statuses =
                    coroutineScope {
                        listOf(THIRD_MANAGER, SECOND_MANAGER)
                            .map { editor ->
                                async { requestAs(desk.path, editor, reduced).status }
                            }.awaitAll()
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), statuses.toSet())
                assertEquals(
                    "2900000",
                    source.scalar("SELECT SUM(amount_minor) FROM client_effective_deposit_operations"),
                )
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM client_seating_corrections"))
            }
        }

    @Test
    fun `history keeps seating identity after a new party and source changes do not touch money and entry`() =
        database { source ->
            val clockOffset =
                java.util.concurrent.atomic
                    .AtomicLong()
            val adjustable =
                object : java.time.Clock() {
                    override fun instant() = Instant.now().plusSeconds(clockOffset.get())

                    override fun getZone() = java.time.ZoneOffset.UTC

                    override fun withZone(zone: ZoneId) = this
                }
            withApp(source, adjustable) {
                val desk = setup(source, durationSeconds = 45)
                val roster = "$C/clubs/${desk.club}/managers"
                val promoterTelegramId = 998107L
                claim(invite(roster, SECOND_MANAGER, "PROMOTER"), promoterTelegramId)
                val promoter = source.scalar("SELECT id FROM users WHERE telegram_user_id=$promoterTelegramId")
                val first = ok(desk.path, THIRD_MANAGER, seat(desk, desk.table, "310000", "CASH"))
                val firstId = first.string("sessionId")
                ok(
                    desk.path,
                    THIRD_MANAGER,
                    obj(
                        "action" to "release",
                        "nightId" to desk.night,
                        "tableId" to desk.table,
                        "sessionId" to firstId,
                        "expectedLastSessionId" to firstId,
                    ),
                )
                val second =
                    ok(
                        desk.path,
                        THIRD_MANAGER,
                        JsonObject(seat(desk, desk.table, "400000", "CARD") + obj("expectedLastSessionId" to firstId)),
                    )
                clockOffset.set(90)
                val history = ok("${desk.path}/nights/${desk.night}", THIRD_MANAGER)
                val ids = history.getValue("seatings").jsonArray.map { it.jsonObject.string("id") }
                assertEquals(listOf(second.string("sessionId"), firstId), ids)
                val metadata =
                    JsonObject(
                        obj(
                            "action" to "correct_seating",
                            "nightId" to desk.night,
                            "tableId" to desk.table,
                            "sessionId" to firstId,
                            "expectedVersion" to "0",
                            "reason" to "Исправление записи",
                            "promoterId" to promoter,
                            "note" to "Верные сведения",
                        ) + ("guests" to JsonPrimitive(4)),
                    )
                ok(desk.path, THIRD_MANAGER, metadata)
                assertEquals(
                    "4",
                    source.scalar("SELECT seated_guests FROM client_effective_seatings WHERE id=$firstId"),
                )
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM checkins"))
                assertEquals(
                    "710000",
                    source.scalar("SELECT SUM(amount_minor) FROM client_effective_deposit_operations"),
                )
                val payment = paymentCorrection(desk, firstId, first.string("operationId"))
                ok(desk.path, THIRD_MANAGER, payment)
                assertEquals(
                    "3400000",
                    source.scalar("SELECT SUM(amount_minor) FROM client_effective_deposit_operations"),
                )
            }
        }

    @Test
    fun `closed shift preserves original snapshot and requires revocable confirmed assignment access`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val recorded = ok(desk.path, THIRD_MANAGER, seat(desk, desk.table, "310000", "CASH"))
                val shift = source.scalar("SELECT id FROM shift_reports").toLong()
                val closer = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER").toLong()
                val reports = ShiftReportRepository(Database.connect(source))
                assertTrue(reports.close(shift, closer, Instant.now()))
                val original = source.scalar("SELECT original_operations FROM client_closed_deposit_snapshots")
                if (source.connection.use { it.metaData.databaseProductName } == "PostgreSQL") {
                    kotlin.test.assertFailsWith<java.sql.SQLException> {
                        source.execute("UPDATE client_closed_deposit_snapshots SET original_operations='{}'")
                    }
                    kotlin.test.assertFailsWith<java.sql.SQLException> {
                        source.execute("DELETE FROM client_closed_deposit_snapshots")
                    }
                }
                val payment = paymentCorrection(desk, recorded.string("sessionId"), recorded.string("operationId"))
                val confirmed = JsonObject(payment + ("confirmed" to JsonPrimitive(true)))
                assertEquals(HttpStatusCode.Conflict, requestAs(desk.path, THIRD_MANAGER, confirmed).status)

                val path = desk.path + "/closed-correction-access"
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER).status)
                val access = ok(path, RECIPIENT)
                val roster = ok("$C/clubs/${desk.club}/managers", SECOND_MANAGER)
                val active =
                    roster
                        .getValue("assignments")
                        .jsonArray
                        .map { it.jsonObject }
                        .first { it.string("role") == "FLOOR_MANAGER" }
                val id = active.string("id")
                val entry =
                    access
                        .getValue("assignments")
                        .jsonArray
                        .map { it.jsonObject }
                        .first { it.string("id") == id }
                assertEquals("false", entry.string("active"))
                val grant =
                    JsonObject(obj("assignmentId" to id, "expectedVersion" to "1") + ("active" to JsonPrimitive(true)))
                ok(path, RECIPIENT, grant, io.ktor.http.HttpMethod.Patch)
                assertEquals(HttpStatusCode.BadRequest, requestAs(desk.path, THIRD_MANAGER, payment).status)
                val keys = List(2) { UUID.randomUUID().toString() }
                val results =
                    coroutineScope {
                        keys
                            .map { key ->
                                async { requestAs(desk.path, THIRD_MANAGER, confirmed, key = key).status }
                            }.awaitAll()
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), results.toSet())
                ok(desk.path, THIRD_MANAGER, confirmed, key = keys[results.indexOf(HttpStatusCode.OK)])
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_seating_corrections"))
                assertEquals(original, source.scalar("SELECT original_operations FROM client_closed_deposit_snapshots"))
                assertEquals("310000", source.scalar("SELECT amount_minor FROM table_deposit_operations"))
                assertEquals("CLOSED", source.scalar("SELECT status FROM shift_reports"))
                val view = ok(desk.path, THIRD_MANAGER).getValue("closedDeposits").jsonObject
                assertEquals("310000", view.getValue("original").jsonObject.string("amountMinor"))
                assertEquals("3000000", view.getValue("current").jsonObject.string("amountMinor"))
                val reportsPath = desk.path + "/financial-reports"
                val financial = ok(reportsPath, RECIPIENT, obj("period" to "week")).getValue("totals").jsonObject
                assertEquals("1", financial.string("closedCount"))
                assertEquals("310000", financial.string("originalReceiptsMinor"))
                assertEquals("3000000", financial.string("currentReceiptsMinor"))
                assertEquals("0", financial.string("revenueMinor"))
                val detail = ok("$reportsPath/$shift", RECIPIENT).getValue("report").jsonObject
                assertEquals("310000", detail.string("originalReceiptsMinor"))
                assertEquals("3000000", detail.string("currentReceiptsMinor"))
                val revoke = JsonObject(grant + obj("expectedVersion" to "2") + ("active" to JsonPrimitive(false)))
                ok(path, RECIPIENT, revoke, io.ktor.http.HttpMethod.Patch)
                val version = source.scalar("SELECT id FROM client_seating_corrections")
                val retry = JsonObject(confirmed + obj("expectedVersion" to version))
                assertEquals(HttpStatusCode.Conflict, requestAs(desk.path, THIRD_MANAGER, retry).status)
            }
        }

    protected fun paymentCorrection(
        desk: DeskFixture,
        sessionId: String,
        operationId: String,
    ): JsonObject =
        JsonObject(
            obj(
                "action" to "correct_payment",
                "nightId" to desk.night,
                "tableId" to desk.table,
                "sessionId" to sessionId,
                "operationId" to operationId,
                "expectedVersion" to "0",
                "reason" to "Сверено с чеком",
                "amountMinor" to "3000000",
                "method" to "MIXED",
                "cashMinor" to "1000000",
                "categoryVersion" to "1",
            ) + ("extras" to JsonObject(emptyMap())),
        )
}

@Tag("it")
class ClubSeatingCorrectionsPostgresIT : ClubSeatingCorrectionsRoutesDataTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)

    @Test
    fun `closing shift and payment correction serialize without changing the original ledger`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val seatReceipt = ok(desk.path, THIRD_MANAGER, seat(desk, desk.table, "310000", "CASH"))
                val command =
                    paymentCorrection(desk, seatReceipt.string("sessionId"), seatReceipt.string("operationId"))
                val shift = source.scalar("SELECT id FROM shift_reports").toLong()
                val user = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER").toLong()
                val reports = ShiftReportRepository(Database.connect(source))
                val status =
                    coroutineScope {
                        val close = async { reports.close(shift, user, Instant.now()) }
                        val edit = async { requestAs(desk.path, THIRD_MANAGER, command).status }
                        assertTrue(close.await())
                        edit.await()
                    }
                assertTrue(status in setOf(HttpStatusCode.OK, HttpStatusCode.Conflict))
                assertEquals("310000", source.scalar("SELECT amount_minor FROM table_deposit_operations"))
                val expected = if (status == HttpStatusCode.OK) "3000000" else "310000"
                assertEquals(expected, source.scalar("SELECT amount_minor FROM client_effective_deposit_operations"))
                val closeEdit = requestAs(desk.path, THIRD_MANAGER, command)
                assertEquals(HttpStatusCode.Conflict, closeEdit.status)
                val count = if (status == HttpStatusCode.OK) "1" else "0"
                assertEquals(count, source.scalar("SELECT COUNT(*) FROM client_seating_corrections"))
            }
        }
}
