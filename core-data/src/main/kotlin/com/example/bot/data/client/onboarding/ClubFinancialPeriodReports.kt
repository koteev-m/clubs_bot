package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.READ_REPORTS
import com.example.bot.data.client.assignments.managerPermissions
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.math.BigInteger
import java.time.LocalDate
import java.time.ZoneId

/** Closed-report read model. Individual table operations remain in the authorized ledger. */
internal class ClubFinancialPeriodReports(
    private val session: OnboardingSession,
    private val clubId: Long,
) {
    private val sql get() = session.sql

    fun period(body: JsonObject): JsonObject {
        val client = authorize()
        body.only(listOf("period", "from", "to"))
        val zone = zone()
        val period = ClubReportPeriod.resolve(body, session.now.atZone(zone).toLocalDate())
        if (period.from.year < 1 || period.to.year > MAX_REPORT_YEAR) fail("validation_error")
        val reports =
            sql
                .rows(
                    reportQuery() + " " +
                        """
                        AND (r.night_start_utc>=? AND r.night_start_utc<? OR EXISTS (
                            SELECT 1 FROM club_operational_nights n
                            WHERE n.club_id=r.club_id AND n.client_id=? AND n.start_at=r.night_start_utc
                              AND n.status='SCHEDULED' AND n.business_date BETWEEN ? AND ?
                        ))
                        ORDER BY r.night_start_utc DESC,r.id DESC
                        """.trimIndent(),
                    client,
                    clubId,
                    period.from.atStartOfDay(zone).toInstant(),
                    period.to
                        .plusDays(1)
                        .atStartOfDay(zone)
                        .toInstant(),
                    client,
                    period.from,
                    period.to,
                ).mapNotNull { row ->
                    val date = row.businessDate(zone)
                    if (date in period.from..period.to) report(row, date) else null
                }.sortedByDescending { it.date }
        return buildJsonObject {
            put("clubId", clubId.toString())
            put("clubName", session.calendarClub(clubId)["name"])
            put("from", period.from.toString())
            put("to", period.to.toString())
            put("timezone", zone.id)
            put("totals", totals(reports))
            put("reports", JsonArray(reports.map(Report::summary)))
            if (sql.financialInterimPresent) put("openReports", openReports(client, period.from, period.to))
        }
    }

    private fun openReports(
        client: Long,
        from: LocalDate,
        to: LocalDate,
    ): JsonArray =
        JsonArray(
            sql
                .rows(
                    """
                    SELECT r.id,n.business_date FROM shift_reports r
                    JOIN club_operational_nights n ON n.club_id=r.club_id AND n.start_at=r.night_start_utc
                    WHERE r.club_id=? AND n.client_id=? AND n.status='SCHEDULED' AND n.business_date BETWEEN ? AND ?
                      AND r.status='DRAFT' AND r.reporting_model='AUTOMATIC'
                      AND EXISTS (SELECT 1 FROM client_finance_interim_reports i WHERE i.shift_id=r.id)
                    ORDER BY n.business_date DESC,r.id DESC
                    """.trimIndent(),
                    clubId,
                    client,
                    from,
                    to,
                ).map { row ->
                    buildJsonObject {
                        put("id", row["id"])
                        put("date", row["business_date"])
                        val history = FinancialInterimReports(sql, row.long("id"))
                        put("interimReports", history.view(history.rows()))
                    }
                },
        )

    fun detail(reportId: Long): JsonObject {
        val client = authorize()
        val row = sql.row("${reportQuery()} AND r.id=?", client, clubId, reportId) ?: fail("not_found")
        val date = row.businessDate(zone())
        val report = report(row, date)
        val view =
            FinancialShiftView(
                sql,
                clubId,
                mapOf("business_date" to date.toString(), "timezone" to zone().id),
                row,
                report.original,
            ).payload
        val articles =
            view.getValue("articles").jsonArray.filter {
                val article = it.jsonObject
                article.getValue("includeInTotal").jsonPrimitive.boolean ||
                    article.getValue("showSeparately").jsonPrimitive.boolean ||
                    (report.automatic && article.string("reportSource") == "COUNT")
            }
        return buildJsonObject {
            put("clubId", clubId.toString())
            put("clubName", session.calendarClub(clubId)["name"])
            put("timezone", zone().id)
            put("report", report.summary())
            if (report.automatic) put("interimReports", view.getValue("interimReports"))
            put("people", view.getValue("people"))
            put("bracelets", view.getValue("bracelets"))
            put("articles", JsonArray(articles))
        }
    }

    private fun authorize(): Long {
        val client = session.requireClubGrant(clubId)
        session.requireBusinessIdentity()
        if (session.businessOwnerRef(client, clubId) == null &&
            READ_REPORTS !in session.managerPermissions(client, clubId) &&
            !ClubReportAccess(session, clubId).granted(client)
        ) {
            fail("not_found")
        }
        return client
    }

    private fun zone() = ZoneId.of(checkNotNull(session.calendarClub(clubId)["timezone"]))

    private fun DbRow.businessDate(zone: ZoneId): LocalDate =
        this["business_date"]?.let(LocalDate::parse) ?: instant("night_start_utc").atZone(zone).toLocalDate()

    private fun report(
        row: DbRow,
        date: LocalDate,
    ): Report {
        val start = row.instant("night_start_utc")
        val ledger = ClosedDepositSnapshot(sql, clubId, start)
        val hasLedger = sql.closedCorrectionsPresent
        val unclassified = hasLedger && ledger.hasUnclassifiedReceipts()
        val originalSnapshot = if (hasLedger) ledger.original(row.long("id")) else null
        // Legacy snapshots omit unclassified operations without recording a reconciliation decision.
        val automatic = row["reporting_model"] == AUTOMATIC_FINANCIAL_MODEL
        val incompleteOriginal =
            !automatic && unclassified && originalSnapshot?.string("reconciliationArticleId") == null
        val original = FinancialShiftReceipts(originalSnapshot, incompleteOriginal)
        val current =
            if (hasLedger) FinancialShiftReceipts(ledger.snapshot(), unclassified) else null
        return Report(
            id = row.long("id"),
            date = date,
            closedAt = row.instant("closed_at").toString(),
            people = row.long("people_women") + row.long("people_men"),
            revenue = checkNotNull(row["total_revenue"]).toBigInteger(),
            original = original,
            current = current?.amount?.takeIf { current.reliable },
            automatic = automatic,
        )
    }

    private fun totals(reports: List<Report>): JsonObject =
        buildJsonObject {
            val original = reports.mapNotNull { it.originalTotal }
            val current = reports.mapNotNull { it.current }
            put("closedCount", reports.size)
            put("people", reports.sumOf { it.people })
            put("revenueMinor", reports.sumOf { it.revenue }.toString())
            if (reports.any { it.automatic }) {
                val currentRevenue = reports.mapNotNull { it.currentRevenue }
                put(
                    "currentRevenueMinor",
                    currentRevenue.sumOf { it }.takeIf { currentRevenue.size == reports.size }?.toString(),
                )
            }
            put("originalReceiptsMinor", original.sumOf { it }.takeIf { original.size == reports.size }?.toString())
            put("currentReceiptsMinor", current.sumOf { it }.takeIf { current.size == reports.size }?.toString())
            put("originalReceiptsKnown", original.size)
            put("currentReceiptsKnown", current.size)
        }

    private data class Report(
        val id: Long,
        val date: LocalDate,
        val closedAt: String,
        val people: Long,
        val revenue: BigInteger,
        val original: FinancialShiftReceipts,
        val current: BigInteger?,
        val automatic: Boolean,
    ) {
        val originalTotal: BigInteger? get() = original.amount.takeIf { original.reliable }

        val currentRevenue: BigInteger?
            get() = if (automatic) current?.let { original.manualRevenue?.plus(it) } else revenue

        fun summary(): JsonObject =
            buildJsonObject {
                put("id", id.toString())
                put("businessDate", date.toString())
                put("closedAt", closedAt)
                put("people", people)
                put("revenueMinor", revenue.toString())
                if (automatic) put("currentRevenueMinor", currentRevenue?.toString())
                put("originalReceiptsMinor", originalTotal?.toString())
                put("currentReceiptsMinor", current?.toString())
            }
    }

    private fun reportQuery(): String =
        sql.closedShiftSelect() +
            """
            ,(SELECT MIN(n.business_date) FROM club_operational_nights n
                WHERE n.club_id=r.club_id AND n.client_id=? AND n.start_at=r.night_start_utc AND n.status='SCHEDULED'
                HAVING COUNT(DISTINCT n.business_date)=1) AS business_date
            FROM shift_reports r
            """.trimIndent() + " " + CLOSED_SHIFT_FILTER

    private companion object {
        const val MAX_REPORT_YEAR = 9999
    }
}
