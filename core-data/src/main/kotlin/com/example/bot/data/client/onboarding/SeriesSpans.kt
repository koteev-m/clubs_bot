package com.example.bot.data.client.onboarding

import java.time.Instant
import java.time.LocalDate

/**
 * Maximal consecutive suffix at each opening, in the published event order.
 * A null is a missed selected night. A cancelled night has already been
 * resolved by SeasonCalendar and is not a gap. Measure the span in the club's
 * business dates, not in elapsed hours. Never sort events by delivery time.
 */
internal class SeriesSpans(
    private val nights: List<SeasonDate?>,
    days: Int,
) {
    private val lengths = IntArray(nights.size)

    init {
        // The canonical calendar has one night per club and business date.
        // Keep opening order even when the business date and wall date differ.
        val active = sortedSetOf<LocalDate>()
        var left = 0
        nights.forEachIndexed { right, night ->
            if (night == null) {
                active.clear()
                left = right + 1
            } else {
                active.add(night.day)
                while (active.last().toEpochDay() - active.first().toEpochDay() >= days) {
                    active.remove(checkNotNull(nights[left++]).day)
                }
                lengths[right] = right - left + 1
            }
        }
    }

    val capacity: Int get() = lengths.maxOrNull() ?: 0

    fun endingAt(index: Int): Int = lengths[index]

    fun first(count: Int): List<SeasonDate> {
        val end = lengths.indexOfFirst { it >= count }
        if (end < 0) return emptyList()
        return nights.subList(end + 1 - count, end + 1).requireNoNulls()
    }
}

internal val SeasonRule.rollingSeries: Boolean get() = kind == "series" && period == "rolling"

// A late earlier admission can qualify for a lower step already earned later
// in this very round. Prefer its original qualifying night while it remains
// supported by a real consecutive run. No stored key can qualify on its own.
internal class SeriesRound(
    private val edition: SeasonEdition,
    private val issued: Map<String, Boolean>,
) {
    data class Credit(
        val step: SeasonStep,
        val suffix: String,
        val at: Instant,
        val dates: List<SeasonDate>,
        val visits: List<String>,
    )

    private val credits = linkedMapOf<Int, Credit>()

    fun consider(
        dates: List<SeasonDate>,
        visits: List<String>,
        at: Instant,
    ) {
        val end = dates.last()
        for (step in edition.rule.steps) {
            val count = step.count
            if (count > dates.size) break
            val key = if (edition.rule.repeat) "night-${end.night}-$count" else "1-$count"
            val selected = credits[count]
            if (selected == null || priority(key) > priority(selected.suffix)) {
                credits[count] = Credit(step, key, at, dates.takeLast(count), visits.takeLast(count))
            }
        }
    }

    private fun priority(suffix: String): Int =
        when (issued["${edition.revision}-$suffix"]) {
            true -> 2
            false -> 1
            null -> 0
        }

    fun finish(): List<Credit> = credits.values.toList().also { credits.clear() }
}
