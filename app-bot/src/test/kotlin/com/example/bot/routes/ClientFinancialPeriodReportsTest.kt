package com.example.bot.routes

import com.example.bot.data.finance.ShiftReportRepository
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.sql.Database
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import javax.sql.DataSource
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class ClientFinancialPeriodReportsTest : ClubNightDeskFixture() {
    @Test
    fun `file is withheld and creation audit rolls back when recording access fails`() =
        database { source ->
            withApp(source) {
                val (club, _) = business(source)
                val path = "$C/clubs/$club/operations/financial-reports"
                val filters = obj("period" to "week")
                val request = filters.withExportVersion(ok(path, RECIPIENT, filters))
                source.execute(
                    "ALTER TABLE audit_log ADD CONSTRAINT reject_access_fixture CHECK (action<>'REPORT_EXPORT_ACCESSED')",
                )
                assertEquals(HttpStatusCode.InternalServerError, requestAs("$path/export", RECIPIENT, request).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action LIKE 'REPORT_EXPORT_%'"))
            }
        }

    @Test
    fun `period and closed detail preserve the exact report grant and separate final totals`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val reportPath = desk.path + "/financial-reports"
                val open = source.scalar("SELECT id FROM shift_reports")
                source.seedClosedPeriods(desk)
                source.execute("UPDATE clubs SET name='＝1+1' WHERE id=${desk.club}")
                val range = obj("period" to "range", "from" to "2026-08-02", "to" to "2026-08-03")
                val selected = ok(reportPath, RECIPIENT, range)
                val totals = selected.getValue("totals").jsonObject
                assertEquals("2", totals.string("closedCount"))
                assertEquals("17", totals.string("people"))
                assertEquals("1600000", totals.string("revenueMinor"))
                assertEquals(JsonNull, totals["originalReceiptsMinor"])
                assertEquals("1", totals.string("originalReceiptsKnown"))
                assertEquals("0", totals.string("currentReceiptsMinor"))
                assertEquals(
                    listOf("2026-08-03", "2026-08-02"),
                    selected.getValue("reports").jsonArray.map { it.jsonObject.string("businessDate") },
                )
                assertEquals(
                    "2",
                    source.scalar("SELECT COUNT(*) FROM shift_reports WHERE status='CLOSED' AND club_id=${desk.club}"),
                )
                assertEquals(HttpStatusCode.NotFound, requestAs("$reportPath/$open", RECIPIENT).status)
                val foreign = source.scalar("SELECT id FROM shift_reports WHERE club_id=${desk.other}")
                assertEquals(HttpStatusCode.NotFound, requestAs("$reportPath/$foreign", RECIPIENT).status)
                val detailPath = "$reportPath/9091"
                assertEquals(HttpStatusCode.NotFound, requestAs(reportPath, SECOND_MANAGER, range).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(detailPath, THIRD_MANAGER).status)
                val access = desk.path + "/financial-report-access"
                val assignment =
                    ok(access, RECIPIENT)
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                val grant =
                    JsonObject(
                        obj("assignmentId" to assignment.string("id"), "expectedVersion" to "1") +
                            ("active" to JsonPrimitive(true)),
                    )
                ok(access, RECIPIENT, grant, HttpMethod.Patch)
                assertEquals(selected, ok(reportPath, SECOND_MANAGER, range))
                val detail = ok(detailPath, SECOND_MANAGER)
                assertEquals("7", detail.getValue("people").jsonObject.string("women"))
                assertEquals(
                    "2",
                    detail
                        .getValue("articles")
                        .jsonArray.size
                        .toString(),
                )
                assertFalse(detail.containsKey("operations"))
                assertFalse(detail.getValue("report").jsonObject.containsKey("operations"))
                val selectedRequest = range.withExportVersion(selected)
                val periodFile =
                    requestAs("$reportPath/export", SECOND_MANAGER, selectedRequest)
                        .csv("finance-period-${desk.club}.csv")
                assertContains(periodFile, "\"Выручка на закрытии, коп.\";1600000")
                assertContains(periodFile, "\"Поступления на закрытии, коп.\";\"Недоступно\"")
                assertContains(periodFile, "\"Поступления с учётом поправок, коп.\";0")
                assertContains(periodFile, "\"2026-08-02\";\"Закрыта")
                val detailRequest = JsonObject(emptyMap()).withExportVersion(detail)
                val detailFile =
                    requestAs("$detailPath/export", SECOND_MANAGER, detailRequest)
                        .csv("finance-shift-${desk.club}.csv")
                assertContains(detailFile, "\"Женщины\";7")
                assertContains(detailFile, "'＝1+1")
                assertFalse("Internal entry" in detailFile)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$reportPath/$foreign/export", RECIPIENT, detailRequest).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$reportPath/$open/export", RECIPIENT, detailRequest).status,
                )
                val tampered = JsonObject(selectedRequest + obj("to" to "2026-08-02"))
                assertEquals(HttpStatusCode.Conflict, requestAs("$reportPath/export", SECOND_MANAGER, tampered).status)
                requestAs("$reportPath/export", SECOND_MANAGER, selectedRequest).csv("finance-period-${desk.club}.csv")
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='REPORT_EXPORT_CREATED'"))
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='REPORT_EXPORT_ACCESSED'"))
                val revoke = JsonObject(grant + obj("expectedVersion" to "2") + ("active" to JsonPrimitive(false)))
                if (source.connection.use { it.metaData.databaseProductName == "PostgreSQL" }) {
                    val clientId = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=${desk.club}")
                    coroutineScope {
                        source.connection.use { locker ->
                            locker.autoCommit = false
                            locker.createStatement().use {
                                it.executeQuery("SELECT id FROM clients WHERE id=$clientId FOR UPDATE").close()
                                it.executeUpdate(
                                    "UPDATE client_club_financial_report_access SET active=FALSE WHERE club_id=${desk.club}",
                                )
                            }
                            val response = async { requestAs("$detailPath/export", SECOND_MANAGER, detailRequest) }
                            try {
                                withTimeout(4_000) {
                                    while (source.scalar(
                                            "SELECT COUNT(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%FROM clients%'",
                                        ) ==
                                        "0"
                                    ) {
                                        delay(10)
                                    }
                                }
                                locker.commit()
                                assertEquals(HttpStatusCode.NotFound, response.await().status)
                            } finally {
                                locker.rollback()
                            }
                        }
                    }
                }
                ok(access, RECIPIENT, revoke, HttpMethod.Patch)
                assertEquals(HttpStatusCode.NotFound, requestAs(detailPath, SECOND_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(reportPath, SECOND_MANAGER, range).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$detailPath/export", SECOND_MANAGER, detailRequest).status,
                )
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='REPORT_EXPORT_ACCESSED'"))
            }
        }

    @Test
    fun `legacy snapshot omitting adjustment does not report a confirmed zero`() =
        database { source ->
            withApp(source) {
                val desk = setup(source)
                val actor = source.scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT").toLong()
                val table = source.scalar("SELECT booking_table_id FROM hall_tables WHERE id=${desk.table}")
                val start = Instant.parse("2026-08-04T18:00:00Z")
                source.execute(
                    """
                    INSERT INTO table_sessions (id,club_id,night_start_utc,table_id,status,open_marker,opened_at,opened_by)
                    VALUES (9291,${desk.club},'$start',$table,'OPEN',1,CURRENT_TIMESTAMP,$actor)
                    """.trimIndent(),
                    """
                    INSERT INTO table_deposits
                        (id,club_id,night_start_utc,table_id,table_session_id,amount_minor,created_at,created_by,updated_at,updated_by)
                    VALUES (9291,${desk.club},'$start',$table,9291,1000,CURRENT_TIMESTAMP,$actor,CURRENT_TIMESTAMP,$actor)
                    """.trimIndent(),
                    """
                    INSERT INTO table_deposit_operations
                        (deposit_id,session_id,club_id,night_start_utc,type,amount_minor,created_at,actor_id)
                    VALUES (9291,9291,${desk.club},'$start','INITIAL',0,CURRENT_TIMESTAMP,$actor),
                        (9291,9291,${desk.club},'$start','ADJUSTMENT',1000,CURRENT_TIMESTAMP,$actor)
                    """.trimIndent(),
                )
                val repository = ShiftReportRepository(Database.connect(source))
                val report = repository.getOrCreateDraft(desk.club.toLong(), start)
                assertTrue(repository.close(report.id, actor, Instant.now()))
                val path = desk.path + "/financial-reports"
                val range = obj("period" to "range", "from" to "2026-08-04", "to" to "2026-08-04")
                val totals = ok(path, RECIPIENT, range).getValue("totals").jsonObject
                assertEquals("1", totals.string("closedCount"))
                assertEquals("0", totals.string("originalReceiptsKnown"))
                assertEquals("0", totals.string("currentReceiptsKnown"))
                val detail = ok("$path/${report.id}", RECIPIENT).getValue("report").jsonObject
                assertEquals(JsonNull, detail["originalReceiptsMinor"])
                assertEquals(JsonNull, detail["currentReceiptsMinor"])
            }
        }

    @Test
    fun `period uses club dates for presets and validates custom range`() =
        database { source ->
            withApp(source) {
                val (club, _) = business(source)
                source.execute("UPDATE clubs SET timezone='Europe/Moscow' WHERE id=$club")
                val path = "$C/clubs/$club/operations/financial-reports"
                val week = ok(path, RECIPIENT, obj("period" to "week"))
                val today = LocalDate.now(ZoneId.of("Europe/Moscow"))
                assertEquals(today.toString(), week.string("to"))
                assertEquals(today.minusDays(6).toString(), week.string("from"))
                assertTrue(week.getValue("reports").jsonArray.isEmpty())
                val month = ok(path, RECIPIENT, obj("period" to "month"))
                assertEquals(today.withDayOfMonth(1).toString(), month.string("from"))
                val tooLong = obj("period" to "range", "from" to "2026-01-01", "to" to "2026-06-01")
                assertEquals(HttpStatusCode.BadRequest, requestAs(path, RECIPIENT, tooLong).status)
                val reversed = obj("period" to "range", "from" to "2026-08-04", "to" to "2026-08-03")
                assertEquals(HttpStatusCode.BadRequest, requestAs(path, RECIPIENT, reversed).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM shift_reports"))
            }
        }

    private suspend fun DataSource.seedClosedPeriods(desk: DeskFixture) {
        val club = desk.club
        val other = desk.other
        val client = scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val actor = scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT").toLong()
        execute("UPDATE clubs SET timezone='Europe/Moscow' WHERE id=$club")
        execute(
            """
            INSERT INTO shift_reports
                (id,club_id,night_start_utc,status,people_women,people_men,people_rejected,
                 closed_at,closed_by,created_at,updated_at)
            VALUES (9091,$club,'2026-08-02T22:00:00Z','DRAFT',7,4,3,
                NULL,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
                (9092,$club,'2026-08-03T21:00:00Z','DRAFT',8,9,0,NULL,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
                (9093,$other,'2026-08-02T23:00:00Z','CLOSED',100,100,0,
                '2026-08-03T10:00:00Z',$actor,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            """.trimIndent(),
            """
            INSERT INTO club_operational_nights
                (id,client_id,club_id,business_date,timezone,start_at,end_at,source,status,created_at,updated_at)
            VALUES (9191,$client,$club,'2026-08-02','UTC','2026-08-02T22:00:00Z',
                '2026-08-03T04:00:00Z','EXCEPTION','SCHEDULED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            """.trimIndent(),
            """
            INSERT INTO club_revenue_groups(id,club_id,name,created_at,updated_at)
            VALUES (9191,$club,'Group',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            """.trimIndent(),
            """
            INSERT INTO shift_report_revenue_entries
                (report_id,group_id,name,amount_minor,include_in_total,show_separately,order_index)
            VALUES (9091,9191,'Sales',1200000,TRUE,FALSE,0),(9091,9191,'Indicator',300000,FALSE,TRUE,1),
                (9091,9191,'Internal entry',50000,FALSE,FALSE,2)
            """.trimIndent(),
            "UPDATE shift_reports SET status='CLOSED',closed_at='2026-08-03T10:00:00Z',closed_by=$actor WHERE id=9091",
        )
        val repository = ShiftReportRepository(Database.connect(this))
        val start = Instant.parse("2026-08-02T21:00:00Z")
        val created = repository.getOrCreateDraft(club.toLong(), start)
        execute(
            "UPDATE shift_reports SET people_women=2,people_men=4 WHERE id=${created.id}",
            """
            INSERT INTO shift_report_revenue_entries
                (report_id,group_id,name,amount_minor,include_in_total,show_separately,order_index)
            VALUES (${created.id},9191,'Sales',400000,TRUE,FALSE,0)
            """.trimIndent(),
        )
        assertTrue(repository.close(created.id, actor, Instant.now()))
    }
}

@Tag("it")
class ClientFinancialPeriodReportsPostgresIT : ClientFinancialPeriodReportsTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
