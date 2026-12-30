package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.util.UUID

internal val rewardJson = Json { encodeDefaults = true }

@Serializable
data class RewardItem(
    val name: String,
    val kind: String,
    val quantity: Int? = null,
)

@Serializable
data class RewardTerms(
    val edition: Long,
    val step: Int,
    val name: String,
    val description: String,
    val items: List<RewardItem>,
    val days: Int,
    val reserveMinutes: Int,
    val perGuest: Int,
    val weekdays: List<Int>,
    val from: String,
    val until: String,
    val place: String,
    val instructions: String,
    val guarantee: Int? = null,
    val image: String? = null,
    val handlers: List<String> = emptyList(),
)

@Serializable
data class RewardAction(
    val action: String,
    val revision: Long = 0,
    val requestId: String = "",
    val id: String = "",
    val previous: String? = null,
    val terms: RewardTerms? = null,
    val option: Int? = null,
    val total: Int? = null,
    val note: String = "",
    val proof: String = "",
    val grants: List<String> = emptyList(),
    val earned: Boolean = false,
    val ending: Boolean = false,
) {
    internal fun key() = digest(requestId.rewardUuid().toString())

    internal fun signature(): String {
        // The presentation itself is never persisted, even in a replay record.
        if (proof.isNotEmpty() && action !in setOf("inspect", "begin")) fail("validation_error")
        return digest(rewardJson.encodeToString(this))
    }

    internal fun reason(): String =
        note.trim().also {
            it.rewardText(MAX_REASON)
            if (sensitive.containsMatchIn(it)) fail("validation_error")
        }

    override fun toString(): String = "RewardAction(redacted)"
}

@Serializable
data class RewardReportQuery(
    val start: String,
    val end: String,
    val guest: String = "",
    val employee: String = "",
    val edition: Long? = null,
    val offer: String = "",
    val status: String = "",
    val before: Long? = null,
    val byOperation: Boolean = false,
    val right: String = "",
)

internal fun String.rewardUuid(): UUID {
    val uuid = runCatching { UUID.fromString(this) }.getOrNull()
    if (uuid == null || uuid.toString() != this) fail("validation_error")
    return uuid
}

internal fun rewardStatus(value: String): JsonObject = buildJsonObject { put("status", value) }

private val sensitive = Regex("""(?i)NC09-|(?:[0-9][ .-]*){10}|https?://|initData=|data:image/""")
private const val MAX_NAME = 80
private const val MAX_REASON = 240
private const val MAX_DETAIL = 500
private const val MAX_ITEMS = 8
private const val MAX_HANDLERS = 200
private const val MAX_UNITS = 1_000_000
private const val MAX_RIGHT_DAYS = 3650
private const val MAX_RESERVE_MINUTES = 10080
private const val MAX_CYCLES = 366
private val hour = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
internal val unlimitedKinds = setOf("service", "privilege", "invitation")
private val itemKinds = unlimitedKinds + setOf("gift", "product")

private fun String.rewardText(
    limit: Int,
    required: Boolean = true,
) {
    if (length > limit || required && isBlank()) fail("validation_error")
    if (any { it.isISOControl() && it != '\n' }) fail("validation_error")
}

internal fun RewardTerms.validateOffer(draft: Boolean) {
    name.rewardText(MAX_NAME)
    description.rewardText(MAX_DETAIL, false)
    place.rewardText(MAX_NAME, !draft)
    instructions.rewardText(MAX_DETAIL, !draft)
    if (items.size !in 1..MAX_ITEMS || handlers.size > MAX_HANDLERS || handlers.distinct() != handlers) {
        fail("validation_error")
    }
    image?.rewardUuid()
    handlers.forEach { it.rewardUuid() }
    items.forEach {
        it.name.rewardText(MAX_NAME, !draft)
        // A copied draft has no confirmed stock yet. Publication still requires a positive allocation.
        val minimum = if (draft) 0 else 1
        if (it.kind !in itemKinds ||
            it.quantity?.let { qty -> qty !in minimum..MAX_UNITS } == true
        ) {
            fail("validation_error")
        }
    }
    val validLimits = days in 1..MAX_RIGHT_DAYS && reserveMinutes in 1..MAX_RESERVE_MINUTES && perGuest in 1..MAX_CYCLES
    val validDays =
        weekdays.isNotEmpty() && weekdays.distinct() == weekdays && weekdays.all { it in 1..DayOfWeek.SUNDAY.value }
    val validHours = hour.matches(from) && hour.matches(until)
    if (!validLimits || !validHours || !validDays) fail("validation_error")
    if (!draft) validateFunding()
}

internal fun RewardTerms.validateFunding() {
    if (items.map { it.name.trim().lowercase() }.distinct().size != items.size) fail("validation_error")
    if (items.any { it.quantity == null && it.kind !in unlimitedKinds }) fail("reward_quantity")
    if (guarantee != null) {
        if (items.size != 1 || guarantee !in 1..(items.first().quantity ?: 0)) fail("reward_unfunded")
    } else if (items.none { it.quantity == null }) {
        fail("reward_alternative")
    }
}

internal fun RewardTerms.inHours(
    at: Instant,
    zone: ZoneId,
): Boolean {
    val local = at.atZone(zone)
    val time = local.toLocalTime()
    val opening = LocalTime.parse(from)
    val closing = LocalTime.parse(until)
    val previous = opening > closing && time < closing
    val day = if (previous) local.dayOfWeek.minus(1) else local.dayOfWeek
    if (day.value !in weekdays) return false
    return when {
        opening == closing -> true
        opening < closing -> time >= opening && time < closing
        else -> time >= opening || time < closing
    }
}

/** Return the first actual collection time, including the previous day's
 * overnight window. Resolve wall times in the club zone, not in the phone zone. */
internal fun RewardTerms.opening(
    at: Instant,
    zone: ZoneId,
): Instant? {
    if (inHours(at, zone)) return at
    val today = at.atZone(zone).toLocalDate()
    val start = if (from == until) LocalTime.MIDNIGHT else LocalTime.parse(from)
    // Include the next weekly occurrence if a daylight-saving gap swallowed the first.
    return (0L..(2L * DayOfWeek.SUNDAY.value))
        .asSequence()
        .map { today.plusDays(it) }
        .filter { it.dayOfWeek.value in weekdays }
        .flatMap { day ->
            val local = day.atTime(start)
            val offsets = zone.rules.getValidOffsets(local)
            if (offsets.isEmpty()) {
                listOf(zone.rules.getTransition(local).instant)
            } else {
                offsets.map { local.toInstant(it) }
            }
        }.firstOrNull { it >= at && inHours(it, zone) }
}

// A weekly goal consumes one visit per distinct club week. Adjacent events
// in its last week cannot supply a missing earlier week, even inside N days.
private fun RewardTerms.completionDates(
    dates: List<SeasonDate>,
    rule: SeasonRule,
): List<SeasonDate> {
    val spans = if (rule.rollingSeries) SeriesSpans(dates, rule.window) else null
    return dates.filterIndexed { index, night ->
        when {
            index + 1 < step -> false
            spans != null -> spans.endingAt(index) >= step
            rule.kind == "weekly" && night.week != dates.last().week -> false
            rule.period != "window" -> true
            rule.kind == "weekly" -> {
                val start = night.day.minusDays(rule.window - 1L)
                dates
                    .take(index + 1)
                    .filter { it.day in start..night.day }
                    .distinctBy { it.week }
                    .size == step
            }
            else -> night.day < dates[index + 1 - step].day.plusDays(rule.window.toLong())
        }
    }
}

// Reject schedules where even the latest qualifying visit has no pickup window.
// Do not assume an opening authorises a hand-off after the actual right deadline.
internal fun RewardTerms.checkPickup(
    dates: List<SeasonDate>,
    rule: SeasonRule,
) {
    val possible =
        completionDates(dates, rule).any { night ->
            val zone = ZoneId.of(night.zone)
            val lastInside = night.ends.minusNanos(1)
            val lastAdmission = minOf(night.limit(rule) ?: lastInside, lastInside)
            val latest = lastAdmission.atZone(zone).plusDays(days.toLong()).toInstant()
            opening(night.begins, zone)?.isBefore(latest) == true
        }
    if (!possible) fail("reward_pickup")
}
