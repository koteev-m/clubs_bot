package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant

internal const val AUTOMATIC_FINANCIAL_MODEL = "AUTOMATIC"

internal class FinancialInterimReports(
    private val sql: OnboardingSql,
    private val shift: Long,
) {
    fun rows(): List<DbRow> =
        sql.rows(
            "SELECT id,author_id,submitted_at,snapshot FROM client_finance_interim_reports " +
                "WHERE shift_id=? ORDER BY id",
            shift,
        )

    fun view(rows: List<DbRow>): JsonArray =
        JsonArray(
            rows.map { row ->
                val snapshot = row.interimSnapshot()
                buildJsonObject {
                    row.putEvidence(this)
                    put("receiptsMinor", (snapshot.getValue("receipts") as JsonObject).string("amountMinor"))
                    SUMMARY_FIELDS.forEach { key -> put(key, snapshot.getValue(key)) }
                }
            },
        )

    fun manualRevision(rows: List<DbRow>): String? = rows.lastOrNull()?.interimSnapshot()?.string("manualRevision")

    fun record(
        author: Long,
        at: Instant,
        before: FinancialShiftView,
        after: FinancialShiftView,
        reason: String?,
    ): Long {
        val previous = rows().lastOrNull()
        val prior = previous?.interimSnapshot()
        val manualDelta = after.payload.deltaFrom(prior, "manualRevenueMinor")
        if (reason == null && (before.hasManualDecrease(after) || manualDelta?.startsWith('-') == true)) {
            fail("finance_correction_reason_required")
        }
        val snapshot =
            buildJsonObject {
                SNAPSHOT_FIELDS.forEach { key -> put(key, after.payload.getValue(key)) }
                put("previousAt", previous?.instant("submitted_at")?.toString())
                put("reason", reason)
                put("revenueDeltaMinor", after.payload.deltaFrom(prior, "revenueMinor"))
                put("manualDeltaMinor", manualDelta)
                val receipts = after.payload["receipts"] as JsonObject
                put("receiptsDeltaMinor", receipts.deltaFrom(prior?.get("receipts") as? JsonObject, "amountMinor"))
                put("corrections", after.payload.getValue("receiptCorrections"))
            }
        return sql.insert(
            "INSERT INTO client_finance_interim_reports(shift_id,author_id,submitted_at,snapshot) VALUES (?,?,?,?)",
            shift,
            author,
            at,
            snapshot.toString(),
        )
    }

    fun receipt(id: Long): JsonObject {
        val row =
            sql.row(
                "SELECT id,author_id,submitted_at,snapshot FROM client_finance_interim_reports " +
                    "WHERE id=? AND shift_id=?",
                id,
                shift,
            ) ?: fail("not_found")
        return buildJsonObject {
            put(
                "submission",
                buildJsonObject {
                    row.putEvidence(this)
                    row.interimSnapshot().forEach { (key, value) -> put(key, value) }
                },
            )
        }
    }

    private fun DbRow.interimSnapshot(): JsonObject = Json.decodeFromString(checkNotNull(this["snapshot"]))

    private fun DbRow.putEvidence(out: kotlinx.serialization.json.JsonObjectBuilder) {
        out.put("id", this["id"])
        out.put("authorId", this["author_id"])
        out.put("submittedAt", instant("submitted_at").toString())
    }

    private fun JsonObject.deltaFrom(
        prior: JsonObject?,
        field: String,
    ): String? {
        val current = string(field)?.toBigIntegerOrNull()
        val previous = prior?.string(field)?.toBigIntegerOrNull()
        return if (current == null || previous == null) null else (current - previous).toString()
    }

    private companion object {
        val SUMMARY_FIELDS =
            listOf(
                "revenueMinor",
                "manualRevenueMinor",
                "revenueDeltaMinor",
                "manualDeltaMinor",
                "receiptsDeltaMinor",
                "previousAt",
                "reason",
                "corrections",
                "timezone",
                "people",
                "bracelets",
                "articles",
            )
        val SNAPSHOT_FIELDS =
            listOf(
                "clubId",
                "shiftId",
                "nightId",
                "date",
                "timezone",
                "people",
                "bracelets",
                "articles",
                "receipts",
                "manualRevenueMinor",
                "revenueMinor",
                "manualRevision",
            )
    }
}
