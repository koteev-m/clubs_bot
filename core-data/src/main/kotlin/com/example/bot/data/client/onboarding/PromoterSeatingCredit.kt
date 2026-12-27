package com.example.bot.data.client.onboarding

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.ResultSet
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset

/** Only the confirmed personal count and a coverage flag may leave this calculation. */
internal data class SeatingCredit(
    val count: Long = 0,
    val partial: Boolean = false,
) {
    operator fun plus(other: SeatingCredit) = SeatingCredit(count + other.count, partial || other.partial)

    fun view(missingNights: Boolean) =
        buildJsonObject {
            put("count", count)
            put("partial", partial || missingNights)
        }
}

// The caller has authorized the subject and verified the calendar, link and event for each night.
// Stream one ordered result, including sessions created without a desk receipt. A source belongs
// to the original session, regardless of its closing time, later table reuse or edit date.
internal fun OnboardingSql.seatingCredits(
    club: Long,
    promoter: Long,
    nights: List<LockedCanonicalNight>,
): Map<Long, SeatingCredit> {
    if (nights.isEmpty() || !seatingSourcePresent || !seatingCorrectionsPresent) return emptyMap()
    val byStart = nights.associate { it.legacyStart to it.id }
    val totals = nights.associate { it.id to SeatingCredit() }.toMutableMap()
    val query =
        """
        SELECT s.id, s.night_start_utc, s.initial_source_kind, s.initial_promoter_user_id,
               c.previous_value, c.new_value
        FROM table_sessions s
        LEFT JOIN client_seating_corrections c ON c.session_id=s.id AND c.operation_id IS NULL
        WHERE s.club_id=? AND s.night_start_utc IN (${byStart.keys.joinToString(",") { "?" }})
        ORDER BY s.id, c.id
        """.trimIndent()
    connection.prepareStatement(query).use { statement ->
        statement.fetchSize = CREDIT_FETCH_SIZE
        statement.setLong(1, club)
        byStart.keys.forEachIndexed { i, start -> statement.setObject(i + 2, start.atOffset(ZoneOffset.UTC)) }
        statement.executeQuery().use { rows -> rows.accumulateCredits(promoter, byStart, totals) }
    }
    return totals
}

private const val CREDIT_FETCH_SIZE = 256

private fun ResultSet.accumulateCredits(
    promoter: Long,
    byStart: Map<Instant, Long>,
    totals: MutableMap<Long, SeatingCredit>,
) {
    var more = next()
    while (more) {
        val session = getLong("id")
        val night = byStart.getValue(getObject("night_start_utc", OffsetDateTime::class.java).toInstant())
        val source =
            getString("initial_source_kind")?.let {
                InitialSeatingSource(it, getString("initial_promoter_user_id")?.toLong())
            }
        var details: JsonObject? = buildJsonObject { putSeatingSource(source) }
        do {
            details = details?.let { applyCorrection(it) }
            more = next()
        } while (more && getLong("id") == session)
        totals[night] = totals.getValue(night) + creditFor(details, promoter)
    }
}

private fun ResultSet.applyCorrection(previous: JsonObject): JsonObject? {
    val before = getString("previous_value") ?: return previous
    return try {
        previous.nextSeatingDetails(
            onboardingJson.decodeFromString(before),
            onboardingJson.decodeFromString(getString("new_value")),
        )
    } catch (_: SerializationException) {
        null
    } catch (_: OnboardingFailure) {
        null
    }
}

private fun creditFor(
    details: JsonObject?,
    promoter: Long,
): SeatingCredit {
    val id = details?.string("promoterId")?.toLongOrNull()
    return when {
        id == promoter -> SeatingCredit(1)
        details?.string("sourceKind") == "CLUB" || (id != null && id > 0) -> SeatingCredit()
        else -> SeatingCredit(partial = true)
    }
}
