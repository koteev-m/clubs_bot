package com.example.bot.routes

import com.example.bot.data.finance.ShiftReportRepository
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.jetbrains.exposed.sql.Database
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class ClientFinancialShiftRoutesTest : FinancialShiftFixture() {
    @Test
    fun `V099 keeps earlier command receipts and enables the new result type`() =
        databaseAt("98") { source ->
            withApp(source) {
                val (club, _) = business(source)
                val before = source.scalar("SELECT COUNT(*) FROM client_commands")
                val dialect =
                    source.connection.use {
                        if (it.metaData.databaseProductName == "PostgreSQL") "postgresql" else "h2"
                    }
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "99"))
                assertEquals(before, source.scalar("SELECT COUNT(*) FROM client_commands"))
                val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
                val actor = source.scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT")
                source.statement(
                    "INSERT INTO client_commands(actor_user_id,connection_key,key_hash,request_hash," +
                        "result_type,result_id,client_id,created_at) VALUES ($actor,'platform'," +
                        "'${"1".repeat(64)}','${"2".repeat(64)}','club_financial_shift',1,$client,CURRENT_TIMESTAMP)",
                )
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "100"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "101"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "102"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "103"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "104"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "105"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "106"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "107"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "108"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "109"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "110"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "111"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "112"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "113"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "114"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "115"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "116"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "117"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "118"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "119"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "120"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "121"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "122"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "123"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "124"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "125"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
                assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
                assertEquals(0, migrateBookingRulesFixture(source, dialect))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM client_commands WHERE result_type='club_financial_shift'"),
                )
            }
        }

    @Test
    fun `combined manager may operate but cannot close the shift until separately authorized`() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                val staff = "$C/clubs/$club/managers"
                claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                val manage = "client.club.finance.shift.manage"
                val permission = "client.club.finance.shift.close"
                val invite =
                    buildJsonObject {
                        put("action", "invite")
                        put("role", "FLOOR_MANAGER")
                        put("expectedVersion", ok(staff, SECOND_MANAGER).string("version"))
                        put("recipientLabel", "Сотрудник")
                        put("positionTitle", "Старший смены")
                        put("managerActions", kotlinx.serialization.json.JsonArray(listOf(JsonPrimitive(manage))))
                    }
                claim(ok(staff, SECOND_MANAGER, invite), THIRD_MANAGER)
                source.seedFinanceNight(club)
                val path = "$C/clubs/$club/finance/shifts"
                val before = ok("$path/$NIGHT", THIRD_MANAGER)
                val draft = ok(path, THIRD_MANAGER, draft(before, "10000"))
                val closing = close(draft, "Расхождение проверено")
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, closing).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/$other/finance/shifts", THIRD_MANAGER).status)
                val current = ok(staff, SECOND_MANAGER)
                val assignment =
                    current
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                val add =
                    buildJsonObject {
                        put("action", "access_set")
                        put("expectedVersion", current.string("version"))
                        put("expectedAssignmentVersion", assignment.string("version"))
                        put("assignmentId", assignment.string("id"))
                        put("confirmed", true)
                        val enable =
                            buildJsonObject {
                                put("permission", permission)
                                put("enabled", true)
                            }
                        put("changes", kotlinx.serialization.json.JsonArray(listOf(enable)))
                    }
                ok(staff, SECOND_MANAGER, add)
                ok(path, THIRD_MANAGER, closing)
                assertEquals("CLOSED", source.scalar("SELECT status FROM shift_reports WHERE club_id=$club"))
            }
        }

    @Test
    fun `client finance manager closes exactly the version reconciled and can replay the result`() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                val staff = "$C/clubs/$club/managers"
                claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), THIRD_MANAGER)
                val night = source.seedFinanceNight(club)
                val root = "$C/clubs/$club/finance/shifts"
                val detail = "$root/$NIGHT"
                assertEquals(HttpStatusCode.NotFound, requestAs(root, SECOND_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(root, RECIPIENT).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/$other/finance/shifts/$NIGHT", THIRD_MANAGER).status,
                )
                assertEquals(1, ok(root, THIRD_MANAGER).getValue("nights").jsonArray.size)
                val blank = ok(detail, THIRD_MANAGER)
                assertEquals("false", blank.reconciliation().string("ready"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(root, THIRD_MANAGER, close(blank, "absent amounts")).status,
                )
                val saved = ok(root, THIRD_MANAGER, draft(blank, "10000"))
                assertEquals("true", saved.reconciliation().string("ready"))

                source.receipt(night, 10_000, "MIXED", ",4000,6000")
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(root, THIRD_MANAGER, close(saved)).status,
                )
                val matched = ok(detail, THIRD_MANAGER)
                assertEquals("0", matched.reconciliation().string("differenceMinor"))
                assertEquals("4000", matched.getValue("receipts").jsonObject.string("cashMinor"))
                assertEquals("6000", matched.getValue("receipts").jsonObject.string("cardMinor"))
                assertEquals("23000", matched.string("revenueMinor"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(root, THIRD_MANAGER, JsonObject(close(matched) - "reconciliationArticleId")).status,
                )
                val legacy = ShiftReportRepository(Database.connect(source))
                val reportId = source.scalar("SELECT id FROM shift_reports WHERE club_id=$club").toLong()
                assertFalse(legacy.close(reportId, night.actor, Instant.now()))

                val cmd = close(matched)
                val key = UUID.randomUUID().toString()
                val closed =
                    coroutineScope {
                        val first = async { ok(root, THIRD_MANAGER, cmd, key = key) }
                        val repeated = async { ok(root, THIRD_MANAGER, cmd, key = key) }
                        first.await().also { assertEquals(it, repeated.await()) }
                    }
                assertEquals("CLOSED", closed.string("status"))
                assertEquals("10000", closed.getValue("receipts").jsonObject.string("amountMinor"))
                source.statement("UPDATE club_bracelet_types SET name='Renamed' WHERE id=$BRACELET")
                assertEquals(closed, ok(root, THIRD_MANAGER, cmd, key = key))
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM client_closed_deposit_snapshots WHERE shift_id=$reportId"),
                )
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='client.club.finance.shift.close'"),
                )
                assertEquals(HttpStatusCode.Conflict, requestAs(root, THIRD_MANAGER, draft(closed, "10000")).status)
                val roster = ok(staff, SECOND_MANAGER)
                val finance =
                    roster
                        .getValue("assignments")
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("role") == "FINANCE_MANAGER" }
                ok(staff, SECOND_MANAGER, revokeSource(roster, finance, "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs(root, THIRD_MANAGER, cmd, key = key).status)
            }
        }

    @Test
    fun `ambiguous indicators block closing until only one active match remains`() =
        database { source ->
            withApp(source) {
                val (club, _) = business(source)
                val staff = "$C/clubs/$club/managers"
                claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), THIRD_MANAGER)
                source.seedFinanceNight(club)
                val root = "$C/clubs/$club/finance/shifts"
                val detail = "$root/$NIGHT"
                val saved = ok(root, THIRD_MANAGER, draft(ok(detail, THIRD_MANAGER), "1000"))
                assertEquals("1000", saved.reconciliation().string("differenceMinor"))
                assertEquals(HttpStatusCode.BadRequest, requestAs(root, THIRD_MANAGER, close(saved)).status)

                source.statement(
                    "UPDATE club_revenue_articles SET include_in_total=FALSE,show_separately=TRUE WHERE id=$REVENUE",
                )
                val ambiguous = ok(root, THIRD_MANAGER, draft(ok(detail, THIRD_MANAGER), "1000"))
                assertEquals("false", ambiguous.reconciliation().string("ready"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(root, THIRD_MANAGER, close(ambiguous, "cannot override")).status,
                )
                source.statement(
                    "UPDATE club_revenue_articles SET enabled=FALSE WHERE id=$REVENUE",
                )
                val clarify = draft(ok(detail, THIRD_MANAGER), "1000", includeRevenue = false)
                val clarified = ok(root, THIRD_MANAGER, clarify)
                assertEquals("true", clarified.reconciliation().string("ready"))
                val archived =
                    clarified.getValue("articles").jsonArray.map { it.jsonObject }.single {
                        it.string("id") == REVENUE.toString()
                    }
                assertEquals("23000", archived.string("amountMinor"))
                assertEquals("false", archived.string("editable"))
                val closed = ok(root, THIRD_MANAGER, close(clarified, "Verified reporting difference"))
                assertEquals("Verified reporting difference", closed.string("reason"))
                assertTrue(
                    source
                        .scalar("SELECT metadata_json FROM audit_log WHERE action='client.club.finance.shift.close'")
                        .contains("Verified reporting difference"),
                )
            }
        }

    @Test
    fun `missing ledger evidence blocks even reasoned closure`() =
        database { source ->
            withApp(source) {
                val (club, _) = business(source)
                val staff = "$C/clubs/$club/managers"
                claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), THIRD_MANAGER)
                val night = source.seedFinanceNight(club)
                val root = "$C/clubs/$club/finance/shifts"
                val detail = "$root/$NIGHT"
                ok(root, THIRD_MANAGER, draft(ok(detail, THIRD_MANAGER), "0"))
                source.depositHeader(night, 100)
                val withoutLedger = ok(detail, THIRD_MANAGER)
                assertEquals("false", withoutLedger.reconciliation().string("ready"))
                source.appendReceipt(night, 100, null, ",NULL,NULL")
                val unknown = ok(detail, THIRD_MANAGER)
                assertEquals("false", unknown.reconciliation().string("ready"))
                assertEquals(HttpStatusCode.BadRequest, requestAs(root, THIRD_MANAGER, close(unknown, "Note")).status)
                assertEquals("DRAFT", source.scalar("SELECT status FROM shift_reports WHERE club_id=$club"))
            }
        }

    @Test
    fun `automatic reports freeze cumulative totals and replay despite newer readings`() =
        database { source ->
            val clock = DeskClock().apply { time = time.truncatedTo(ChronoUnit.MICROS) }
            withApp(source, clock) {
                val (club, other) = business(source)
                val staff = "$C/clubs/$club/managers"
                claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), THIRD_MANAGER)
                val night = source.seedFinanceNight(club)
                source.enableAutomatic(club)
                source.statement("UPDATE club_operational_nights SET timezone='Europe/Moscow' WHERE id=$NIGHT")
                val root = "$C/clubs/$club/finance/shifts"
                val detail = "$root/$NIGHT"
                val blank = ok(detail, THIRD_MANAGER)
                val blankClose = automaticClose(blank)
                assertEquals(JsonNull, blank["revenueMinor"])
                assertEquals(HttpStatusCode.BadRequest, requestAs(root, THIRD_MANAGER, blankClose).status)
                val manualOnly = submission(blank, "23000")
                val firstKey = UUID.randomUUID().toString()
                val first = ok(root, THIRD_MANAGER, manualOnly, key = firstKey)
                val original = first.getValue("submission").jsonObject
                assertEquals("23000", original.string("revenueMinor"))
                assertEquals("0", original.getValue("receipts").jsonObject.string("amountMinor"))
                assertEquals(clock.time.toString(), original.string("submittedAt"))
                assertEquals("Europe/Moscow", original.string("timezone"))
                assertEquals("DRAFT", ok(detail, THIRD_MANAGER).string("status"))
                val period = "$C/clubs/$club/operations/financial-reports"
                val date = blank.string("date")
                val range = obj("period" to "range", "from" to date, "to" to date)
                val open = ok(period, RECIPIENT, range)
                assertEquals("0", open.getValue("totals").jsonObject.string("closedCount"))
                assertEquals(1, open.getValue("openReports").jsonArray.size)
                assertEquals(HttpStatusCode.NotFound, requestAs(period, SECOND_MANAGER, range).status)
                val openCsv =
                    requestAs(
                        "$period/export",
                        RECIPIENT,
                        range.withExportVersion(open),
                    ).csv("finance-period-$club.csv")
                assertTrue(openCsv.contains("\"Выручка накопительно, коп.\";23000"))
                assertTrue(openCsv.contains("\"Закрытые смены\";0"))
                assertTrue(openCsv.contains("Предварительно"))

                source.receipt(night, 10_000, "MIXED", ",4000,6000")
                clock.time = clock.time.plusSeconds(45)
                val fresh = ok(detail, THIRD_MANAGER)
                assertEquals(HttpStatusCode.Conflict, requestAs(root, THIRD_MANAGER, submission(blank, "24000")).status)
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(root, THIRD_MANAGER, submission(fresh, "22000")).status,
                )
                val change = submission(fresh, "22000", "Counted cash again")
                val second =
                    coroutineScope {
                        val a = async { requestAs(root, THIRD_MANAGER, change) }
                        val b = async { requestAs(root, THIRD_MANAGER, change) }
                        val results = listOf(a.await().status, b.await().status)
                        assertEquals(setOf(HttpStatusCode.Conflict, HttpStatusCode.OK), results.toSet())
                        ok(detail, THIRD_MANAGER)
                    }
                assertEquals("32000", second.string("revenueMinor"))
                val history = second.getValue("interimReports").jsonArray
                assertEquals(2, history.size)
                assertEquals("23000", history.first().jsonObject.string("revenueMinor"))
                val last = history.last().jsonObject
                assertEquals("9000", last.string("revenueDeltaMinor"))
                assertEquals("-1000", last.string("manualDeltaMinor"))
                assertEquals("10000", last.string("receiptsDeltaMinor"))
                assertEquals("Counted cash again", last.string("reason"))
                assertEquals(original["submittedAt"], last["previousAt"])
                assertEquals(clock.time.toString(), last.string("submittedAt"))
                assertEquals(original["submittedAt"], history.first().jsonObject["submittedAt"])
                assertEquals(
                    Duration.ofSeconds(45),
                    Duration.between(
                        Instant.parse(last.string("previousAt")),
                        Instant.parse(last.string("submittedAt")),
                    ),
                )
                if (source.connection.use { it.metaData.databaseProductName } == "PostgreSQL") {
                    kotlin.test.assertFailsWith<java.sql.SQLException> {
                        source.statement("UPDATE client_finance_interim_reports SET snapshot='{}'")
                    }
                    kotlin.test.assertFailsWith<java.sql.SQLException> {
                        source.statement("DELETE FROM client_finance_interim_reports")
                    }
                }
                assertEquals(first, ok(root, THIRD_MANAGER, manualOnly, key = firstKey))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/$other/finance/shifts/$NIGHT", THIRD_MANAGER).status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(detail, SECOND_MANAGER).status)

                val command = automaticClose(second)
                val key = UUID.randomUUID().toString()
                val closed = ok(root, THIRD_MANAGER, command, key = key)
                assertEquals("32000", closed.string("revenueMinor"))
                assertEquals("CLOSED", closed.string("status"))
                assertEquals(closed, ok(root, THIRD_MANAGER, command, key = key))
                assertEquals(first, ok(root, THIRD_MANAGER, manualOnly, key = firstKey))

                val result = ok(period, RECIPIENT, range)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$period/export", RECIPIENT, range.withExportVersion(open)).status,
                )
                assertTrue(result.getValue("openReports").jsonArray.isEmpty())
                val totals = result.getValue("totals").jsonObject
                assertEquals("1", totals.string("closedCount"))
                assertEquals("32000", totals.string("revenueMinor"))
                assertEquals("32000", totals.string("currentRevenueMinor"))
                val closedDetail = "$period/${closed.string("shiftId")}"
                val detailReport = ok(closedDetail, RECIPIENT)
                assertEquals(history, detailReport.getValue("interimReports"))
                val closedCsv =
                    requestAs("$closedDetail/export", RECIPIENT, obj().withExportVersion(detailReport))
                        .csv("finance-shift-$club.csv")
                assertTrue(closedCsv.contains("\"Выручка на закрытии, коп.\";32000"))
                assertTrue(closedCsv.contains("\"Выручка накопительно, коп.\";23000"))
                assertTrue(closedCsv.contains("\"Изменение ручной выручки, коп.\";-1000"))
                assertTrue("Counted cash again" !in closedCsv)
                assertEquals(HttpStatusCode.NotFound, requestAs(closedDetail, SECOND_MANAGER).status)
            }
        }

    @Test
    fun `first submission can be the final one but an incomplete journal blocks closure`() =
        database { source ->
            withApp(source) {
                val (club, _) = business(source)
                val staff = "$C/clubs/$club/managers"
                claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), THIRD_MANAGER)
                val night = source.seedFinanceNight(club)
                source.enableAutomatic(club)
                source.depositHeader(night, 100)
                val root = "$C/clubs/$club/finance/shifts"
                val detail = "$root/$NIGHT"
                val command = submission(ok(detail, THIRD_MANAGER), "0")
                val result = ok(root, THIRD_MANAGER, command).getValue("submission").jsonObject
                assertEquals("0", result.string("manualRevenueMinor"))
                assertEquals(JsonNull, result["revenueMinor"])
                val invalid = ok(detail, THIRD_MANAGER)
                assertEquals(HttpStatusCode.BadRequest, requestAs(root, THIRD_MANAGER, automaticClose(invalid)).status)
                source.appendReceipt(night, 100, "CASH", ",NULL,NULL")
                val balanced = ok(detail, THIRD_MANAGER)
                assertEquals("100", balanced.string("revenueMinor"))
                val closed = ok(root, THIRD_MANAGER, automaticClose(balanced))
                assertEquals("CLOSED", closed.string("status"))
                assertEquals("100", closed.string("revenueMinor"))
                val only =
                    closed
                        .getValue("interimReports")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(JsonNull, only["revenueMinor"])
            }
        }

    private fun DataSource.enableAutomatic(club: String) {
        statement("UPDATE shift_reports SET reporting_model='AUTOMATIC' WHERE club_id=$club")
        statement("UPDATE club_revenue_articles SET report_source='TABLE_RECEIPTS' WHERE id=$INDICATOR")
        statement("UPDATE club_revenue_articles SET report_source='MANUAL' WHERE id=$REVENUE")
    }

    private fun submission(
        view: JsonObject,
        manual: String,
        reason: String? = null,
    ) = buildJsonObject {
        draft(view, "0").forEach { (key, value) -> put(key, value) }
        put("action", "submit")
        put("articles", buildJsonObject { put(REVENUE.toString(), manual) })
        if (reason != null) put("reason", reason)
    }

    private fun automaticClose(view: JsonObject) =
        buildJsonObject {
            put("action", "close")
            put("nightId", NIGHT.toString())
            put("revision", view.string("revision"))
            put("confirmed", true)
        }
}

open class FinancialShiftFixture : ClientManagerRoutesFixture() {
    protected fun JsonObject.reconciliation() = getValue("reconciliation").jsonObject

    protected fun draft(
        view: JsonObject,
        amount: String,
        includeRevenue: Boolean = true,
    ) = buildJsonObject {
        put("action", "save")
        put("nightId", NIGHT.toString())
        put("revision", view.string("revision"))
        put(
            "people",
            buildJsonObject {
                put("women", 1)
                put("men", 2)
                put("rejected", 0)
            },
        )
        put("bracelets", buildJsonObject { put(BRACELET.toString(), 3) })
        put(
            "articles",
            buildJsonObject {
                put(INDICATOR.toString(), amount)
                if (includeRevenue) put(REVENUE.toString(), "23000")
            },
        )
    }

    protected fun close(
        view: JsonObject,
        reason: String? = null,
    ) = JsonObject(
        obj(
            "action" to "close",
            "nightId" to NIGHT.toString(),
            "revision" to view.string("revision"),
            "reconciliationArticleId" to INDICATOR.toString(),
        ) +
            ("confirmed" to JsonPrimitive(true)) + ("reason" to JsonPrimitive(reason)),
    )

    protected fun DataSource.seedFinanceNight(club: String): FinanceNight {
        val start =
            Instant
                .now()
                .truncatedTo(ChronoUnit.DAYS)
                .minus(1, ChronoUnit.DAYS)
                .plus(20, ChronoUnit.HOURS)
        val end = start.plus(2, ChronoUnit.HOURS)
        val date = start.atOffset(ZoneOffset.UTC).toLocalDate()
        val client = scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val actor = scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER").toLong()
        statement("UPDATE clubs SET timezone='UTC' WHERE id=$club")
        statement(
            "INSERT INTO tables(id,club_id,table_number,capacity,min_deposit,active) VALUES ($NIGHT,$club,1,4,0,TRUE)",
        )
        statement(
            "INSERT INTO halls(id,club_id,name,geometry_json,geometry_fingerprint) " +
                "VALUES ($NIGHT,$club,'Hall','{}','h')",
        )
        statement("INSERT INTO hall_zones(hall_id,zone_id,name) VALUES ($NIGHT,'main','Main')")
        statement(
            "INSERT INTO hall_tables(id,hall_id,table_number,label,capacity,zone_id," +
                "booking_table_id,booking_club_id) " +
                "VALUES ($NIGHT,$NIGHT,1,'Table',4,'main',$NIGHT,$club)",
        )
        statement("INSERT INTO events(id,club_id,start_at,end_at) VALUES ($NIGHT,$club,'$start','$end')")
        statement(
            "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone,start_at," +
                "end_at,source,status,created_at,updated_at) " +
                "VALUES ($NIGHT,$client,$club,'$date','UTC','$start','$end','EXCEPTION','SCHEDULED','$start','$start')",
        )
        statement(
            "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                "legacy_start_at,legacy_end_at) " +
                "VALUES ($club,$NIGHT,$NIGHT,'$start','$end')",
        )
        statement("INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,$NIGHT,$NIGHT)")
        statement(
            "INSERT INTO booking_cutover_fences(club_id,canonical_night_id,booking_table_id) " +
                "VALUES ($club,$NIGHT,$NIGHT)",
        )
        statement(
            "INSERT INTO shift_reports(club_id,night_start_utc,status,created_at,updated_at) " +
                "VALUES ($club,'$start','DRAFT','$start','$start')",
        )
        statement(
            "INSERT INTO club_revenue_groups(id,club_id,name,created_at,updated_at) " +
                "VALUES ($NIGHT,$club,'Group','$start','$start')",
        )
        statement(
            "INSERT INTO club_bracelet_types(id,club_id,name,created_at,updated_at) " +
                "VALUES ($BRACELET,$club,'Paper','$start','$start')",
        )
        statement(
            "INSERT INTO club_revenue_articles(id,club_id,group_id,name,include_in_total," +
                "show_separately,created_at,updated_at) " +
                "VALUES ($INDICATOR,$club,$NIGHT,'Table receipts',FALSE,TRUE,'$start','$start')," +
                "($REVENUE,$club,$NIGHT,'Sales',TRUE,FALSE,'$start','$start')",
        )
        return FinanceNight(club, start, actor)
    }

    protected fun DataSource.receipt(
        night: FinanceNight,
        amount: Int,
        method: String,
        split: String,
    ) {
        depositHeader(night, amount)
        appendReceipt(night, amount, method, split)
    }

    protected fun DataSource.depositHeader(
        night: FinanceNight,
        amount: Int,
    ) {
        val (club, start, actor) = night
        statement(
            "INSERT INTO table_sessions(id,club_id,night_start_utc,table_id,status,open_marker,opened_at,opened_by) " +
                "VALUES ($NIGHT,$club,'$start',$NIGHT,'OPEN',1,'$start',$actor)",
        )
        statement(
            "INSERT INTO table_deposits(id,club_id,night_start_utc,table_id,table_session_id,amount_minor," +
                "created_at,created_by,updated_at,updated_by) " +
                "VALUES ($NIGHT,$club,'$start',$NIGHT,$NIGHT,$amount,'$start',$actor,'$start',$actor)",
        )
    }

    protected fun DataSource.appendReceipt(
        night: FinanceNight,
        amount: Int,
        method: String?,
        split: String,
    ) {
        val (club, start, actor) = night
        val tender = method?.let { "'$it'" } ?: "NULL"
        statement(
            "INSERT INTO table_deposit_operations(id,deposit_id,session_id,club_id,night_start_utc,type," +
                "amount_minor,created_at,actor_id," +
                "received_method,received_cash_minor,received_card_minor) " +
                "VALUES ($OPERATION,$NIGHT,$NIGHT,$club,'$start','INITIAL',$amount,'$start',$actor,$tender$split)",
        )
        statement(
            "INSERT INTO table_deposit_operation_allocations(operation_id,category_code,category_name_snapshot," +
                "amount_minor) " +
                "VALUES ($OPERATION,'main','Deposit',$amount)",
        )
    }

    protected fun DataSource.statement(sql: String) {
        connection.use { connection -> connection.createStatement().use { it.executeUpdate(sql) } }
    }

    protected data class FinanceNight(
        val club: String,
        val start: Instant,
        val actor: Long,
    )

    protected companion object {
        const val NIGHT = 9_201L
        const val BRACELET = 9_202L
        const val INDICATOR = 9_203L
        const val REVENUE = 9_204L
        const val OPERATION = 9_205L
    }
}

@Tag("it")
class ClientFinancialShiftPostgresIT : ClientFinancialShiftRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
