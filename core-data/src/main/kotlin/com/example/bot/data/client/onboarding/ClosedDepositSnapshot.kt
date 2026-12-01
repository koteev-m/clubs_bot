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
    fun capture(shiftId: Long) {
        if (!sql.closedCorrectionsPresent || original(shiftId) != null) return
        sql.update(
            "INSERT INTO client_closed_deposit_snapshots(shift_id,original_operations) VALUES (?,?)",
            shiftId,
            snapshot().toString(),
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

    private fun original(shiftId: Long): JsonObject? =
        sql
            .row("SELECT original_operations FROM client_closed_deposit_snapshots WHERE shift_id=?", shiftId)
            ?.get("original_operations")
            ?.let { Json.decodeFromString<JsonObject>(it) }

    private fun snapshot(): JsonObject {
        val operations =
            sql.rows(
                "SELECT id,type,amount_minor,received_method,received_cash_minor,received_card_minor " +
                    "FROM ${sql.depositOperations} WHERE club_id=? AND night_start_utc=? " +
                    "AND type IN ('INITIAL','TOPUP') AND amount_minor>0 " +
                    "ORDER BY id",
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
            put("amountMinor", operations.sumOf { it.long("amount_minor") }.toString())
            put(
                "operations",
                JsonArray(
                    operations.map { row ->
                        buildJsonObject {
                            put("operationId", row["id"])
                            put("kind", row["type"])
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
}
