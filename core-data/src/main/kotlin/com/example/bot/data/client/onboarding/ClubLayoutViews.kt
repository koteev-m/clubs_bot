package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant

/** Called only after the enclosing layout operation has checked current authority. */
internal class ClubLayoutViews(
    private val sql: OnboardingSql,
    private val editorTime: Instant? = null,
) {
    fun reservedNumbers(clubId: Long): JsonArray =
        JsonArray(
            sql
                .rows(
                    "SELECT table_number FROM tables WHERE club_id=? UNION " +
                        "SELECT ht.table_number FROM hall_tables ht JOIN halls h ON h.id=ht.hall_id " +
                        "WHERE h.club_id=? ORDER BY table_number",
                    clubId,
                    clubId,
                ).map { JsonPrimitive(it.long("table_number")) },
        )

    fun hall(
        hall: DbRow,
        preview: Boolean = false,
    ): JsonObject {
        val hallId = hall.long("id")
        val clubId = hall.long("club_id")
        val plan = sql.row("SELECT content_type,sha256,size_bytes FROM hall_plans WHERE hall_id=?", hallId)
        val depositRuleColumn = if (sql.depositRulesPresent) ",bt.deposit_rule" else ""
        val tables =
            sql.rows(
                "SELECT ht.*,hz.id AS zone_record_id,bt.min_deposit AS booking_min_deposit," +
                    "bt.active AS booking_active," +
                    "CASE WHEN bt.table_number=ht.table_number AND bt.capacity=ht.capacity " +
                    "THEN bt.id END AS verified_table_id$depositRuleColumn" + sql.capacityColumns("bt") + " " +
                    "FROM hall_tables ht LEFT JOIN hall_zones hz ON hz.hall_id=ht.hall_id AND hz.zone_id=ht.zone_id " +
                    "LEFT JOIN tables bt ON bt.id=ht.booking_table_id AND bt.club_id=ht.booking_club_id " +
                    "WHERE ht.hall_id=?" + (if (preview) "" else " AND ht.is_active=TRUE") +
                    " ORDER BY ht.table_number,ht.id",
                hallId,
            )
        return buildJsonObject {
            put("id", hallId.toString())
            put("name", hall.getValue("name"))
            put("layoutRevision", hall.getValue("layout_revision"))
            put("tableCount", tables.size)
            put("tables", JsonArray(tables.map { table(it, hall, clubId, preview) }))
            if (!preview) put("zones", zones(hallId))
            put(
                "plan",
                plan?.let {
                    buildJsonObject {
                        put("contentType", it.getValue("content_type"))
                        put("sha256", it.getValue("sha256"))
                        put("sizeBytes", it.long("size_bytes"))
                    }
                } ?: JsonNull,
            )
        }
    }

    private fun zones(hallId: Long): JsonArray =
        JsonArray(
            sql
                .rows(
                    "SELECT hz.*, (SELECT COUNT(*) FROM hall_tables ht WHERE ht.hall_id=hz.hall_id " +
                        "AND ht.zone_id=hz.zone_id) AS table_count " +
                        "FROM hall_zones hz WHERE hz.hall_id=? ORDER BY hz.sort_order,hz.id",
                    hallId,
                ).map { zone ->
                    buildJsonObject {
                        put("id", zone.getValue("id"))
                        put("name", zone.getValue("name"))
                        put("tableCount", zone.long("table_count"))
                    }
                },
        )

    private fun table(
        table: DbRow,
        hall: DbRow,
        clubId: Long,
        preview: Boolean,
    ): JsonObject =
        buildJsonObject {
            put("id", table.getValue("id"))
            put("hallId", table.getValue("hall_id"))
            put("tableNumber", table.long("table_number"))
            put("label", table.getValue("label"))
            put("capacity", table.long("capacity"))
            if (!preview && sql.bookingCapacityPresent) {
                val limits = table.bookingCapacity()
                put("recommendedCapacity", limits.recommended)
                put("staffCapacity", limits.staff)
            }
            put("bookingLinked", table["booking_table_id"] != null)
            put("placed", table.placed())
            if (!preview) {
                put("zoneId", table["zone_record_id"])
                val base = table["booking_min_deposit"]
                put("bookingDeposit", base)
                if (editorTime != null && base != null && sql.depositRulesPresent) {
                    val rule = table["deposit_rule"]?.let(BookingDepositRule::stored) ?: BookingDepositRule.fixed(base)
                    put("depositRule", rule.view())
                    put(
                        "nightDepositRules",
                        BookingDepositRules(sql).nightViews(clubId, table.long("booking_table_id"), editorTime),
                    )
                }
                val issue =
                    if (!hall.active() || !table.active()) "LAYOUT_INACTIVE" else table.bookingTableIssue(clubId)
                put("bookingLinkStatus", issue ?: "ACTIVE_LINK")
            }
            put("x", table.coordinate("x"))
            put("y", table.coordinate("y"))
        }
}

internal fun DbRow.placed(): Boolean = active("is_placed")

private fun DbRow.coordinate(name: String) =
    if (placed()) JsonPrimitive(checkNotNull(this[name]).toDouble()) else JsonNull
