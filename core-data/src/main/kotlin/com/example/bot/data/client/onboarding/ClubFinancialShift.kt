package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.client.assignments.managerSources
import com.example.bot.data.client.assignments.targetManagerTuple
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.time.Instant

internal const val MANAGE_FINANCIAL_SHIFT = "client.club.finance.shift.manage"

internal fun OnboardingSession.hasFinancialShiftAssignment(
    clientId: Long,
    clubId: Long,
    permission: String = MANAGE_FINANCIAL_SHIFT,
): Boolean =
    sql.financialShiftInstalled() &&
        targetManagerTuple(clientId, clubId) &&
        managerSources(clientId, clubId).any { managerFeature(it, permission) }

internal fun OnboardingSql.financialShiftInstalled(): Boolean =
    row("SELECT code FROM permissions WHERE code=?", MANAGE_FINANCIAL_SHIFT) != null

/** The same scoped boundary is used by the client command and the existing admin writer. */
internal fun OnboardingSql.isClientFinancialShift(
    clubId: Long,
    start: Instant,
): Boolean =
    workingOperationsSchema &&
        financialShiftInstalled() &&
        row(
            """
            SELECT 1 AS present FROM club_operational_nights n
            JOIN client_working_night_events w ON w.club_id=n.club_id AND w.night_id=n.id
            JOIN booking_cutover_fences f ON f.club_id=n.club_id AND f.canonical_night_id=n.id
            WHERE n.club_id=? AND n.start_at=?
            LIMIT 1
            """.trimIndent(),
            clubId,
            start,
        ) != null

internal class ClubFinancialShift(
    private val session: OnboardingSession,
    private val clubId: Long,
) {
    private val sql get() = session.sql

    fun read(body: JsonObject): JsonObject {
        val client = authorize()
        if ("nightId" in body) return load(client, body.id("nightId")).response()
        val nights =
            sql.rows(
                NIGHT_REPORTS + " ORDER BY n.start_at DESC,n.id DESC LIMIT 30",
                client,
                clubId,
                session.now,
            )
        return buildJsonObject {
            put(
                "nights",
                JsonArray(
                    nights.map { row ->
                        buildJsonObject {
                            put("id", row["night_id"])
                            put("date", row["business_date"])
                            put("status", row["status"])
                        }
                    },
                ),
            )
        }
    }

    fun mutate(body: JsonObject): MutationResult {
        val client = authorize()
        val night = body.id("nightId")
        val current = load(client, night)
        if (current.closed) fail("shift_report_closed")
        if (current.response().string("revision") != body.string("revision")) fail("version_conflict")
        // Both booking and shift locks may have been contended. Revalidate after waiting.
        requireAssignment(client)
        val action = body.string("action")
        if (action == "submit") return submit(client, night, current, body)
        when (action) {
            "save" -> {
                if (current.automatic) fail("validation_error")
                save(current, body)
            }
            "close" -> {
                if (!session.hasFinancialShiftAssignment(client, clubId, CLOSE_FINANCIAL_SHIFT)) fail("not_found")
                close(current, body)
                sql.enqueueStaffClosing(clubId, current.reportId, night, session.now)
            }
            else -> fail("validation_error")
        }
        val updated = load(client, night)
        session.audit(
            "client.club.finance.shift.$action",
            client,
            clubId,
            current.reportId,
            buildJsonObject {
                put("nightId", night.toString())
                put("shiftId", current.reportId.toString())
                if (action == "close") {
                    put("reconciliation", current.payload.getValue("reconciliation"))
                    put("revenueMinor", current.payload.getValue("revenueMinor"))
                    put("reason", updated.payload.getValue("reason"))
                }
            },
        )
        return MutationResult("club_financial_shift", current.reportId, client, updated.response())
    }

    private fun authorize(): Long {
        if (!sql.workingOperationsSchema || !sql.closedCorrectionsPresent) fail("not_found")
        val client = session.requireClubGrant(clubId)
        requireAssignment(client)
        return client
    }

    private fun requireAssignment(client: Long) {
        if (!session.hasFinancialShiftAssignment(client, clubId)) fail("not_found")
    }

    private fun load(
        client: Long,
        nightId: Long,
    ): FinancialShiftView {
        if (!sql.lockBookingAdmission(clubId)) fail("not_found")
        session.calendarClub(clubId, lock = true)
        val night =
            sql.row(NIGHT_REPORTS + " AND n.id=?", client, clubId, session.now, nightId)
                ?: fail("not_found")
        val linked =
            sql
                .lockLinkedCanonicalNight(clubId, night.long("event_id"), night["timezone"])
                ?.takeIf { it.id == nightId } ?: fail("version_conflict")
        // All effective receipt/correction writers serialize with this row.
        val report =
            sql.row(
                "SELECT * FROM shift_reports WHERE club_id=? AND night_start_utc=? FOR UPDATE",
                clubId,
                linked.legacyStart,
            )
                ?: fail("version_conflict")
        requireAssignment(client)
        val closed = report["status"] == "CLOSED"
        val snapshot = ClosedDepositSnapshot(sql, clubId, linked.legacyStart)
        val receipts =
            if (closed) {
                FinancialShiftReceipts(snapshot.original(report.long("id")))
            } else {
                FinancialShiftReceipts(
                    snapshot.snapshot(includeCorrections = report["reporting_model"] == AUTOMATIC_FINANCIAL_MODEL),
                    snapshot.hasUnclassifiedReceipts(),
                )
            }
        return FinancialShiftView(sql, clubId, night, report, receipts)
    }

    private fun submit(
        client: Long,
        night: Long,
        current: FinancialShiftView,
        body: JsonObject,
    ): MutationResult {
        if (!current.automatic || !current.sourcesReady) fail("validation_error")
        body.only(COMMON_FIELDS + listOf("people", "bracelets", "articles", "reason"))
        val reason = body.text("reason", MAX_REASON_LENGTH, required = false).ifEmpty { null }
        save(current, body)
        val updated = load(client, night)
        val history = FinancialInterimReports(sql, current.reportId)
        val id = history.record(checkNotNull(session.userId), session.now, current, updated, reason)
        session.audit(
            "client.club.finance.shift.submit",
            client,
            clubId,
            current.reportId,
            buildJsonObject {
                put("submissionId", id.toString())
                put("nightId", night.toString())
                put("reason", reason)
            },
        )
        return MutationResult("club_financial_interim", id, client, history.receipt(id))
    }

    private fun save(
        current: FinancialShiftView,
        body: JsonObject,
    ) {
        if (!current.automatic) body.only(COMMON_FIELDS + listOf("people", "bracelets", "articles"))
        val people = body.objectField("people")
        val bracelets = body.objectField("bracelets")
        val articles = body.objectField("articles")
        if (people.keys != setOf("women", "men", "rejected") ||
            bracelets.keys != current.braceletTemplate.keys ||
            articles.keys != current.articleTemplate.keys
        ) {
            fail("validation_error")
        }
        val id = current.reportId
        val confirmed = if (current.automatic) ",manual_inputs_confirmed=TRUE" else ""
        sql.update(
            "UPDATE shift_reports SET people_women=?,people_men=?,people_rejected=?,updated_at=?$confirmed WHERE id=?",
            people.count("women"),
            people.count("men"),
            people.count("rejected"),
            session.now,
            id,
        )
        bracelets.keys.forEach { type ->
            sql.update("DELETE FROM shift_report_bracelets WHERE report_id=? AND bracelet_type_id=?", id, type.toLong())
            sql.update(
                "INSERT INTO shift_report_bracelets(report_id,bracelet_type_id,count) VALUES (?,?,?)",
                id,
                type.toLong(),
                bracelets.count(type),
            )
        }
        current.articleTemplate.forEach { (articleId, article) ->
            val amount =
                articles.string(articleId)?.takeIf { it.matches(MINOR_UNITS) }?.toLongOrNull()
                    ?: fail("validation_error")
            sql.update(
                "DELETE FROM shift_report_revenue_entries WHERE report_id=? AND article_id=?",
                id,
                articleId.toLong(),
            )
            val source = article["report_source"].takeIf { current.automatic }
            val extraColumn = if (source == null) "" else ",report_source"
            val extraValue = if (source == null) "" else ",?"
            val args =
                listOf(
                    id,
                    articleId.toLong(),
                    article["name"],
                    article.long("group_id"),
                    amount,
                    article.active("include_in_total"),
                    article.active("show_separately"),
                    article.long("order_index"),
                )
            sql.updateWithArguments(
                "INSERT INTO shift_report_revenue_entries " +
                    "(report_id,article_id,name,group_id,amount_minor," +
                    "include_in_total,show_separately,order_index$extraColumn) " +
                    "VALUES (?,?,?,?,?,?,?,?$extraValue)",
                if (source == null) args else args + source,
            )
        }
    }

    private fun close(
        current: FinancialShiftView,
        body: JsonObject,
    ) {
        body.only(
            COMMON_FIELDS +
                if (current.automatic) {
                    listOf("confirmed")
                } else {
                    listOf("confirmed", "reason", "reconciliationArticleId")
                },
        )
        val confirmed = (body["confirmed"] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
        if (confirmed != true || !current.ready) fail("validation_error")
        if (!current.automatic && body.id("reconciliationArticleId") != current.reconciliationArticleId) {
            fail("validation_error")
        }
        val reason = body.text("reason", MAX_REASON_LENGTH, required = !current.automatic && current.hasDifference)
        val id = current.reportId
        val snapshot = ClosedDepositSnapshot(sql, clubId, current.start)
        if (snapshot.original(id) != null) fail("version_conflict")
        val now = session.now
        val sealedRevenue = if (current.automatic) ",closed_revenue_minor=?" else ""
        val args = listOf(reason.ifEmpty { null }, session.userId, now, now)
        check(
            sql.updateWithArguments(
                "UPDATE shift_reports SET status='CLOSED',comment=?,closed_by=?,closed_at=?," +
                    "updated_at=?$sealedRevenue " +
                    "WHERE id=? AND status='DRAFT'",
                args +
                    listOfNotNull(
                        current.payload
                            .string("revenueMinor")
                            ?.toLong()
                            .takeIf { current.automatic },
                    ) + id,
            ) == 1,
        )
        snapshot.capture(
            id,
            buildJsonObject {
                put("braceletNames", current.braceletNames)
                if (current.automatic) {
                    put("manualRevenueMinor", current.payload.getValue("manualRevenueMinor"))
                    put("activeArticleIds", current.activeArticleIds)
                } else {
                    put("reconciliationArticleId", current.reconciliationArticleId.toString())
                }
            },
        )
        checkNotNull(snapshot.original(id))
    }

    companion object {
        private val COMMON_FIELDS = listOf("action", "nightId", "revision")
        private val MINOR_UNITS = Regex("0|[1-9][0-9]{0,18}")
        private const val MAX_REASON_LENGTH = 500
        private val NIGHT_REPORTS =
            """
            SELECT n.id AS night_id,n.business_date,n.timezone,w.event_id,r.id AS report_id,r.status
            FROM club_operational_nights n
            JOIN client_working_night_events w ON w.club_id=n.club_id AND w.night_id=n.id
            JOIN shift_reports r ON r.club_id=n.club_id AND r.night_start_utc=n.start_at
            WHERE n.client_id=? AND n.club_id=? AND n.start_at<=? AND n.status='SCHEDULED'
              AND EXISTS (SELECT 1 FROM booking_cutover_fences f
                          WHERE f.club_id=n.club_id AND f.canonical_night_id=n.id)
            """.trimIndent()

        fun replayInterim(
            session: OnboardingSession,
            id: Long,
            client: Long,
        ): JsonObject {
            val row =
                session.sql.row(
                    "SELECT i.shift_id FROM client_finance_interim_reports i WHERE i.id=?",
                    id,
                ) ?: fail("not_found")
            val shift = row.long("shift_id")
            val report = boundReport(session, shift, client)
            if (ClubFinancialShift(session, report.long("club_id")).authorize() != client) fail("not_found")
            return FinancialInterimReports(session.sql, shift).receipt(id)
        }

        fun replay(
            session: OnboardingSession,
            reportId: Long,
            client: Long,
        ): JsonObject {
            val row = boundReport(session, reportId, client)
            val command = ClubFinancialShift(session, row.long("club_id"))
            if (command.authorize() != client) fail("not_found")
            val view = command.load(client, row.long("night_id"))
            if (view.reportId != reportId) fail("not_found")
            return view.response()
        }

        private fun boundReport(
            session: OnboardingSession,
            reportId: Long,
            client: Long,
        ): DbRow =
            session.sql.row(
                """
                SELECT r.club_id,n.id AS night_id FROM shift_reports r
                JOIN club_operational_nights n ON n.club_id=r.club_id AND n.start_at=r.night_start_utc
                WHERE r.id=? AND n.client_id=? AND n.status='SCHEDULED'
                """.trimIndent(),
                reportId,
                client,
            ) ?: fail("not_found")
    }
}

private fun JsonObject.objectField(key: String): JsonObject = this[key] as? JsonObject ?: fail("validation_error")

private fun JsonObject.count(key: String): Int =
    (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull?.takeIf { it >= 0 }
        ?: fail("validation_error")
