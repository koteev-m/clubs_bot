package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import java.time.DateTimeException
import java.time.LocalDate
import java.time.temporal.ChronoUnit

internal data class ClubReportPeriod(
    val from: LocalDate,
    val to: LocalDate,
) {
    init {
        if (ChronoUnit.DAYS.between(from, to) !in 0..MAX_RANGE_DAYS) fail("validation_error")
    }

    companion object {
        fun resolve(
            body: JsonObject,
            today: LocalDate,
        ): ClubReportPeriod =
            when (body.string("period")) {
                "week" -> ClubReportPeriod(today.minusDays(WEEK_LOOKBACK_DAYS), today)
                "month" -> ClubReportPeriod(today.withDayOfMonth(1), today)
                "range" -> ClubReportPeriod(date(body, "from"), date(body, "to"))
                else -> fail("validation_error")
            }

        private fun date(
            body: JsonObject,
            key: String,
        ): LocalDate =
            try {
                LocalDate.parse(body.string(key) ?: fail("validation_error"))
            } catch (_: DateTimeException) {
                fail("validation_error")
            }

        private const val WEEK_LOOKBACK_DAYS = 6L
        private const val MAX_RANGE_DAYS = 92L
    }
}
