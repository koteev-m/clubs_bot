package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant

internal class ClosedDepositSnapshot(
    private val sql: OnboardingSql,
    private val club: Long,
    private val start: Instant,
) {
    /** Under the financial shift row lock. Legacy shifts are sealed before their first correction. */
    fun capture(
        shiftId: Long,
        reportEvidence: JsonObject = JsonObject(emptyMap()),
    ) {
        if (!sql.closedCorrectionsPresent || original(shiftId) != null) return
        val sealed = JsonObject(snapshot(includeCorrections = "manualRevenueMinor" in reportEvidence) + reportEvidence)
        sql.update(
            "INSERT INTO client_closed_deposit_snapshots(shift_id,original_operations) VALUES (?,?)",
            shiftId,
            sealed.toString(),
        )
    }

    fun reconciliation(shiftId: Long): JsonObject? {
        if (!sql.closedCorrectionsPresent) return null
        val current =
            sql
                .row(
                    "SELECT COALESCE(SUM(amount_minor),0) AS amount_minor FROM ${sql.depositOperations} " +
                        "WHERE club_id=? AND night_start_utc=? AND type IN ('INITIAL','TOPUP') AND amount_minor>0",
                    club,
                    start,
                )?.get("amount_minor") ?: "0"
        val before = original(shiftId)?.string("amountMinor") ?: current
        return buildJsonObject {
            put("original", buildJsonObject { put("amountMinor", before) })
            put("current", buildJsonObject { put("amountMinor", current) })
        }
    }

    fun original(shiftId: Long): JsonObject? =
        sql
            .row("SELECT original_operations FROM client_closed_deposit_snapshots WHERE shift_id=?", shiftId)
            ?.get("original_operations")
            ?.let { Json.decodeFromString<JsonObject>(it) }

    fun hasUnclassifiedReceipts(): Boolean =
        sql.row(
            """
            SELECT 1 AS present FROM ${sql.depositOperations} o
            LEFT JOIN table_deposits d ON d.id=o.deposit_id AND d.club_id=o.club_id AND
                d.table_session_id=o.session_id AND d.night_start_utc=o.night_start_utc
            WHERE o.club_id=? AND o.night_start_utc=? AND
              (o.type NOT IN ('INITIAL','TOPUP') OR o.amount_minor<0 OR d.id IS NULL)
            UNION ALL
            SELECT 1 AS present FROM table_deposits d
            WHERE d.club_id=? AND d.night_start_utc=? AND d.amount_minor>0 AND NOT EXISTS (
                SELECT 1 FROM ${sql.depositOperations} o
                WHERE o.deposit_id=d.id AND o.club_id=d.club_id AND o.night_start_utc=d.night_start_utc
                  AND o.session_id=d.table_session_id
            )
            LIMIT 1
            """.trimIndent(),
            club,
            start,
            club,
            start,
        ) != null

    fun snapshot(includeCorrections: Boolean = false): JsonObject {
        val operations =
            sql.rows(
                "SELECT o.id,o.type,o.amount_minor,o.received_method,o.received_cash_minor,o.received_card_minor," +
                    "d.table_id,t.table_number " +
                    "FROM ${sql.depositOperations} o LEFT JOIN table_deposits d ON d.id=o.deposit_id " +
                    "LEFT JOIN tables t ON t.id=d.table_id AND t.club_id=o.club_id " +
                    "WHERE o.club_id=? AND o.night_start_utc=? " +
                    "AND o.type IN ('INITIAL','TOPUP') AND o.amount_minor>0 " +
                    "ORDER BY o.id",
                club,
                start,
            )
        val allocations =
            sql
                .rows(
                    "SELECT a.operation_id,a.category_code,a.category_name_snapshot,a.amount_minor " +
                        "FROM ${sql.depositAllocations} a JOIN ${sql.depositOperations} o ON o.id=a.operation_id " +
                        "WHERE o.club_id=? AND o.night_start_utc=? " +
                        "AND o.type IN ('INITIAL','TOPUP') AND o.amount_minor>0 " +
                        "ORDER BY a.operation_id,a.category_code,a.id",
                    club,
                    start,
                ).groupBy { it["operation_id"] }
        return buildJsonObject {
            put("amountMinor", operations.sumOf { it.long("amount_minor").toBigInteger() }.toString())
            if (includeCorrections) put("receiptCorrections", corrections())
            put(
                "operations",
                JsonArray(
                    operations.map { row ->
                        buildJsonObject {
                            put("operationId", row["id"])
                            put("kind", row["type"])
                            put("tableId", row["table_id"])
                            put("tableNumber", row["table_number"])
                            put("amountMinor", row["amount_minor"])
                            put("method", row["received_method"])
                            put("cashMinor", row["received_cash_minor"])
                            put("cardMinor", row["received_card_minor"])
                            put(
                                "allocations",
                                JsonArray(
                                    allocations[row["id"]].orEmpty().map { part ->
                                        buildJsonObject {
                                            put("code", part["category_code"])
                                            put("name", part["category_name_snapshot"])
                                            put("amountMinor", part["amount_minor"])
                                        }
                                    },
                                ),
                            )
                        }
                    },
                ),
            )
        }
    }

    private fun corrections(): JsonArray =
        JsonArray(
            if (sql.seatingCorrectionsPresent) {
                sql
                    .rows(
                        """
                        SELECT c.id,c.operation_id,c.reason FROM client_seating_corrections c
                        JOIN table_deposit_operations o ON o.id=c.operation_id AND o.session_id=c.session_id
                        WHERE o.club_id=? AND o.night_start_utc=? ORDER BY c.id
                        """.trimIndent(),
                        club,
                        start,
                    ).map { row ->
                        buildJsonObject {
                            put("id", row["id"])
                            put("operationId", row["operation_id"])
                            put("reason", row["reason"])
                        }
                    }
            } else {
                emptyList()
            },
        )
}
