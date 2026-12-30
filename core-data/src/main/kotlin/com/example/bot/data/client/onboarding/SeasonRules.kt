package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

@Serializable
data class SeasonStep(
    val count: Int,
    val reward: String,
    val label: String,
    val days: Int?,
)

@Serializable
data class SeasonRule(
    val kind: String,
    val name: String,
    val description: String,
    val art: String,
    val period: String,
    val start: String,
    val end: String,
    val window: Int,
    val events: List<String>,
    val launch: String,
    val source: String,
    val cutoff: String?,
    val repeat: Boolean,
    val steps: List<SeasonStep>,
)

@Serializable
data class SeasonCommand(
    val action: String,
    val expectedVersion: Long,
    val requestId: String,
    val rule: SeasonRule? = null,
)

@Serializable
internal data class SeasonDate(
    val event: String,
    val night: String,
    val date: String,
    val title: String,
    val zone: String,
    val start: String,
    val end: String,
    val early: String?,
) {
    val day: LocalDate get() = LocalDate.parse(date)
    val week: LocalDate get() = day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
    val begins: Instant get() = Instant.parse(start)
    val ends: Instant get() = Instant.parse(end)

    fun limit(rule: SeasonRule): Instant? =
        when {
            rule.kind !in timedKinds -> null
            rule.cutoff == null -> early?.let(Instant::parse)
            else -> localDeadline(LocalTime.parse(rule.cutoff))
        }

    private fun localDeadline(time: LocalTime): Instant {
        val local = begins.atZone(ZoneId.of(zone))
        // Select the calendar date before resolving its zone. A clock change on
        // the opening date must not shift a perfectly valid hour the next day.
        val day = if (time < local.toLocalTime()) local.toLocalDate().plusDays(1) else local.toLocalDate()
        return day.atTime(time).atZone(local.zone).toInstant()
    }

    fun possible(
        rule: SeasonRule,
        now: Instant,
    ): Boolean {
        val limit = limit(rule)
        return when {
            now >= ends -> false
            rule.kind !in timedKinds -> true
            limit == null || limit < begins || limit < now -> false
            else -> rule.cutoff == null || limit <= ends
        }
    }
}

private const val MAX_SEASON_DAYS = 366
private const val MAX_REWARD_DAYS = 3650
private const val LABEL_SIZE = 60
private const val DESCRIPTION_SIZE = 240
private const val MAX_STEPS = 8
private const val FIRST_YEAR = 1970
private const val LAST_YEAR = 9998
internal val timedKinds = setOf("early", "before")
internal val wholeKinds = setOf("all", "weekly")
private val seasonKinds = timedKinds + wholeKinds + setOf("count", "pick", "series")

internal fun SeasonRule.validate() {
    if (kind !in seasonKinds || art !in setOf("star", "local", "dawn", "poster")) fail("validation_error")
    if (name.length !in 1..LABEL_SIZE ||
        name.isBlank() ||
        events.size > MAX_SEASON_DAYS
    ) {
        fail("validation_error")
    }
    if (period !in setOf("month", "range", "window") && !rollingSeries) fail("validation_error")
    if (window !in 1..MAX_SEASON_DAYS) fail("validation_error")
    if (events.distinct().size != events.size || events.any { it.toLongOrNull() == null }) fail("validation_error")
    if (steps.size !in 1..MAX_STEPS ||
        steps.zipWithNext().any { (a, b) -> a.count >= b.count }
    ) {
        fail("validation_error")
    }
    if (steps.any { !it.valid() }) fail("validation_error")
    if (kind in wholeKinds && (repeat || steps.size != 1)) fail("validation_error")
    val validSource =
        when (kind) {
            "before" -> source == "self"
            "pick" -> source == "visit" || source == "either"
            else -> source == "visit"
        }
    if (!validSource || source != "visit" && steps.any { it.reward == "title" }) fail("validation_error")
    if (kind == "before" && cutoff == null) fail("validation_error")
    if (cutoff != null &&
        (kind !in timedKinds || !Regex("([01][0-9]|2[0-3]):[0-5][0-9]").matches(cutoff))
    ) {
        fail("validation_error")
    }
    if (listOf(
            name,
            description,
            launch,
            start,
            end,
        ).any { '\u0000' in it || it.length > DESCRIPTION_SIZE }
    ) {
        fail("validation_error")
    }
}

private fun SeasonStep.valid() =
    count in 1..MAX_SEASON_DAYS &&
        reward in setOf("badge", "poster", "title") &&
        label.isNotBlank() &&
        label.length <= LABEL_SIZE &&
        '\u0000' !in label &&
        (days == null || days in 1..MAX_REWARD_DAYS)

internal fun SeasonRule.schedule(
    calendar: List<SeasonDate>,
    now: Instant,
    ways: SeasonWays? = null,
): List<SeasonDate> {
    validate()
    if (source == "self" && ways == null) fail("self_check_in_unavailable")
    val from = seasonDay(start)
    val to = seasonDay(end)
    if (to < from || to > from.plusDays(MAX_SEASON_DAYS - 1L)) fail("season_dates")
    if (period == "month" && (from.dayOfMonth != 1 || to != from.plusMonths(1).minusDays(1))) fail("season_dates")
    val selected = calendar.filter { it.event in events }.sortedBy { it.begins }
    if (selected.isEmpty() || selected.size != events.size || selected.first().event != launch) fail("season_calendar")
    if (selected.any { it.day !in from..to || !it.possible(this, now) }) fail("season_calendar")
    if (selected.distinctBy { it.night }.size != selected.size) fail("season_calendar")
    if (source == "self" && selected.any { ways?.eligible(it, this) != true }) fail("self_check_in_unavailable")
    val units = if (kind == "weekly") selected.distinctBy { it.week } else selected
    val capacity =
        if (rollingSeries) {
            SeriesSpans(selected, window).capacity
        } else if (period == "window") {
            units.maxOf { first -> units.count { it.day >= first.day && it.day < first.day.plusDays(window.toLong()) } }
        } else {
            units.size
        }
    val target = steps.last().count
    if (target > capacity || kind in wholeKinds && target != units.size) fail("season_unreachable")
    return selected
}

private fun seasonDay(value: String): LocalDate =
    try {
        LocalDate.parse(value).also { if (it.year !in FIRST_YEAR..LAST_YEAR) fail("season_dates") }
    } catch (_: java.time.DateTimeException) {
        fail("season_dates")
    }
