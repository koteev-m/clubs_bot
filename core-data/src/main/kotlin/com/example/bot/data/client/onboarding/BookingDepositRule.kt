package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.math.BigDecimal
import java.time.Instant

internal data class BookingDepositRule(
    val baseMinor: Long,
    val includedGuests: Int? = null,
    val extraMinor: Long = 0,
) {
    fun minimum(guests: Int?): Long =
        baseMinor + (includedGuests?.let { ((guests ?: it) - it).coerceAtLeast(0) } ?: 0) * extraMinor

    fun view(): JsonObject =
        buildJsonObject {
            put("mode", if (includedGuests == null) "FIXED" else "PER_GUEST")
            put("baseMinor", baseMinor.toString())
            put("includedGuests", includedGuests?.let(::JsonPrimitive) ?: JsonNull)
            put("extraMinor", extraMinor.toString())
        }

    companion object {
        fun fixed(rubles: String) = BookingDepositRule(rubles.toBigDecimal().movePointRight(2).longValueExact())

        fun stored(raw: String) = parse(Json.parseToJsonElement(raw) as JsonObject, null)

        fun parse(
            body: JsonObject,
            capacity: Int?,
            pricingCapacity: Int? = capacity,
        ): BookingDepositRule {
            body.only(listOf("mode", "baseMinor", "includedGuests", "extraMinor"))
            val base = body.amount("baseMinor")
            return when (body.string("mode")) {
                "FIXED" -> {
                    if (body["includedGuests"]?.let { it != JsonNull } == true ||
                        ("extraMinor" in body && body.amount("extraMinor") != 0L)
                    ) {
                        fail("validation_error")
                    }
                    BookingDepositRule(base)
                }
                "PER_GUEST" -> {
                    val included =
                        (body["includedGuests"] as? JsonPrimitive)
                            ?.takeUnless { it.isString }
                            ?.intOrNull
                            ?.takeIf { it in 1..(capacity ?: MAX_BOOKING_CAPACITY) } ?: fail("validation_error")
                    val extra = body.amount("extraMinor")
                    BookingDepositRule(base, included, extra).also {
                        if (extra == 0L ||
                            (pricingCapacity != null && it.minimum(pricingCapacity) > MAX_MINOR)
                        ) {
                            fail("validation_error")
                        }
                    }
                }
                else -> fail("validation_error")
            }
        }

        private fun JsonObject.amount(key: String): Long =
            string(key)?.toLongOrNull()?.takeIf { it in 0..MAX_MINOR && it.toString() == string(key) }
                ?: fail("validation_error")

        private const val MAX_MINOR = 999_999_999_999L
    }
}

internal fun Long.depositRubles(): BigDecimal = BigDecimal.valueOf(this, 2)

internal data class AppliedBookingDeposit(
    val rule: BookingDepositRule,
    val special: Boolean,
) {
    fun snapshot(): JsonObject = JsonObject(rule.view() + ("special" to JsonPrimitive(special)))

    fun quote(limits: BookingCapacity): JsonObject {
        val snapshot = snapshot()
        val capacityVersion =
            if (limits.guest == limits.recommended) {
                limits.guest.toString()
            } else {
                "${limits.guest}:${limits.recommended}"
            }
        return JsonObject(snapshot + ("version" to JsonPrimitive(digest("$capacityVersion:$snapshot"))))
    }
}

internal class BookingDepositRules(
    private val sql: OnboardingSql,
) {
    fun ordinary(tableId: Long): BookingDepositRule {
        val row = sql.row("SELECT * FROM tables WHERE id=?", tableId) ?: fail("not_found")
        return row["deposit_rule"]?.let(BookingDepositRule::stored)
            ?: BookingDepositRule.fixed(checkNotNull(row["min_deposit"]))
    }

    fun special(
        clubId: Long,
        nightId: Long,
        tableId: Long,
    ): BookingDepositRule? =
        sql
            .row(
                "SELECT deposit_rule FROM night_booking_deposit_rules WHERE club_id=? AND night_id=? AND table_id=?",
                clubId,
                nightId,
                tableId,
            )?.get("deposit_rule")
            ?.let(BookingDepositRule::stored)

    fun applicable(
        clubId: Long,
        nightId: Long,
        tableId: Long,
    ): AppliedBookingDeposit {
        val special = special(clubId, nightId, tableId)
        return AppliedBookingDeposit(special ?: ordinary(tableId), special != null)
    }

    fun nightViews(
        clubId: Long,
        tableId: Long,
        now: Instant,
    ): JsonArray =
        JsonArray(
            sql
                .rows(
                    "SELECT n.id,n.business_date,n.start_at,n.end_at,n.timezone,d.deposit_rule " +
                        "FROM club_operational_nights n " +
                        "LEFT JOIN night_booking_deposit_rules d " +
                        "ON d.club_id=n.club_id AND d.night_id=n.id AND d.table_id=? " +
                        "WHERE n.club_id=? AND n.status='SCHEDULED' AND n.end_at>? ORDER BY n.start_at",
                    tableId,
                    clubId,
                    now,
                ).map { row ->
                    buildJsonObject {
                        put("id", row.getValue("id"))
                        put("date", row.getValue("business_date"))
                        put("startAt", row.instant("start_at").toString())
                        put("endAt", row.instant("end_at").toString())
                        put("timezone", row.getValue("timezone"))
                        put("rule", row["deposit_rule"]?.let { BookingDepositRule.stored(it).view() } ?: JsonNull)
                    }
                },
        )
}
