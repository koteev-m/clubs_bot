package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.util.UUID

internal const val SCREEN_FRESH = 12L
private const val QR_MIN = 20
private const val QR_MAX = 120
private const val MAX_NAME = 48
private const val MAX_EVENTS = 366
private val wallTime = Regex("([01][0-9]|2[0-3]):[0-5][0-9]")

@Serializable
data class StationPolicy(
    val name: String,
    val events: List<String> = emptyList(),
    val from: String? = null,
    val until: String? = null,
    val seconds: Int = 45,
) {
    internal fun validate(calendar: List<SeasonDate>) {
        val times = listOfNotNull(from, until)
        if (times.isNotEmpty() && (times.distinct().size != 2 || times.any { !wallTime.matches(it) })) {
            fail("validation_error")
        }
        val invalidName = name.isBlank() || name != name.trim() || name.length > MAX_NAME
        if (invalidName || name.any { it.isISOControl() }) {
            fail("validation_error")
        }
        if (seconds !in QR_MIN..QR_MAX || events.size > MAX_EVENTS || events.distinct().size != events.size) {
            fail("validation_error")
        }
        val ids = calendar.mapTo(hashSetOf()) { it.event }
        if (!ids.containsAll(events)) fail("season_calendar")
    }

    // Intersect local opening intervals with the actual canonical window, including overnight shifts.
    internal fun window(
        date: SeasonDate,
        now: Instant,
    ): StationWindow? {
        if (events.isNotEmpty() && date.event !in events || now >= date.ends) return null
        return if (from == null || until == null) StationWindow(date.begins, date.ends) else overlap(date, now)
    }

    private fun overlap(
        date: SeasonDate,
        now: Instant,
    ): StationWindow? {
        val zone = ZoneId.of(date.zone)
        val day = maxOf(date.begins, now).atZone(zone).toLocalDate()
        val start = LocalTime.parse(from)
        val finish = LocalTime.parse(until)
        return (-1L..1L).firstNotNullOfOrNull { delta ->
            val local = day.plusDays(delta)
            val end = if (finish < start) local.plusDays(1) else local
            val a = maxOf(date.begins, local.atTime(start).atZone(zone).toInstant())
            val b = minOf(date.ends, end.atTime(finish).atZone(zone).toInstant())
            if (b > maxOf(a, now)) StationWindow(a, b) else null
        }
    }
}

internal data class StationWindow(
    val start: Instant,
    val end: Instant,
)

@Serializable
data class StationCommand(
    val action: String,
    val requestId: String,
    val point: String? = null,
    val version: Long = 0,
    val method: String? = null,
    val policy: StationPolicy? = null,
)

@Serializable
internal data class StationHint(
    val method: String,
    val name: String,
    val events: List<String>,
    val open: Boolean,
    val windows: Map<String, List<String>>,
    val current: String?,
    val until: String?,
)

/** Only the server captures the canonical night of a selected event. A missing
 * selection must never fall back to the empty (= all events) policy. */
@Serializable
internal class StationSchedule(
    val policy: StationPolicy,
    private val nights: Map<String, String>,
) {
    fun effective(calendar: SeasonCalendar): StationPolicy? {
        if (policy.events.isEmpty()) return policy
        val events =
            policy.events
                .mapNotNull { event ->
                    nights[event]?.let { night -> calendar.resolve(event, night)?.event }
                }.distinct()
        return if (events.isEmpty()) null else policy.copy(events = events)
    }

    companion object {
        fun capture(
            policy: StationPolicy,
            dates: List<SeasonDate>,
        ): StationSchedule {
            policy.validate(dates)
            val nights = dates.associate { it.event to it.night }
            return StationSchedule(policy, policy.events.associateWith { nights.getValue(it) })
        }
    }
}

internal class Station(
    val row: DbRow,
) {
    val id = row.uuid("point_id")
    val club = row.long("club_id")
    val schedule = Json.decodeFromString<StationSchedule>(checkNotNull(row["policy"]))
    val policy get() = schedule.policy
    val handle = checkNotNull(row["handle"])
    val method = checkNotNull(row["method"])
    val state = checkNotNull(row["state"])
    val generation = row.long("generation").toInt()
    val revision = row.long("revision")
    val nfc = method == "NFC"
    val seen = row["seen_at"]?.let { row.instant("seen_at") }

    fun connected(now: Instant) = seen != null && seen <= now && now < seen.plusSeconds(SCREEN_FRESH)

    fun accepts(tag: SeasonTagMaterial?): Boolean = tag != null && tag.matches(row)

    val exhausted get() = nfc && row["high_water"]?.toInt() == Ntag424.MAX_COUNTER

    // The last authenticated read can still be confirmed. Do not advertise another one.
    fun canStart(
        devices: SeasonDevices,
        now: Instant,
    ) = !exhausted && available(devices, now)

    fun available(
        devices: SeasonDevices,
        now: Instant,
    ): Boolean =
        state == "ACTIVE" &&
            devices.configured &&
            if (nfc) {
                accepts(devices.material(handle))
            } else {
                connected(now) && row["screen_hash"] != null
            }
}

internal const val POINT_SELECT =
    "SELECT p.*,t.device_hash,t.key_version,t.read_hash,t.meta_hash,t.high_water " +
        "FROM season_stations p LEFT JOIN season_tag_registry t ON p.handle=t.handle "

internal fun OnboardingSql.station(
    id: UUID,
    club: Long,
): Station = row(POINT_SELECT + "WHERE p.club_id=? AND p.point_id=?", club, id)?.let(::Station) ?: fail("not_found")

internal fun OnboardingSql.stations(club: Long): List<Station> =
    if (stationsPresent) {
        rows(POINT_SELECT + "WHERE p.club_id=? ORDER BY p.point_id", club).map(::Station)
    } else {
        emptyList()
    }

/** One point must resolve to one event. No silent choice between overlapping stages. */
internal class SeasonWays(
    private val calendar: List<SeasonDate>,
    private val now: Instant,
    private val active: List<Station>,
) {
    // Resolve each point and date once. A night with no overlap does not need a second
    // pass through every point schedule for every calendar day.
    private val spans by lazy {
        val scheduleIndex = SeasonCalendar(calendar)
        active.associateWith { point ->
            val policy = point.schedule.effective(scheduleIndex)
            val dates =
                calendar
                    .mapNotNull { d -> policy?.window(d, now)?.let { d.event to it } }
                    .sortedBy { it.second.start }
            val openings = linkedMapOf<String, StationWindow>()
            var occupiedThrough = Instant.MIN
            for ((index, entry) in dates.withIndex()) {
                val (event, slot) = entry
                val left = maxOf(slot.start, occupiedThrough)
                val right = minOf(slot.end, dates.getOrNull(index + 1)?.second?.start ?: slot.end)
                if (right > maxOf(left, now)) openings[event] = StationWindow(left, right)
                occupiedThrough = maxOf(occupiedThrough, slot.end)
            }
            openings
        }
    }

    fun eligible(
        date: SeasonDate,
        rule: SeasonRule,
    ): Boolean {
        val end = date.limit(rule) ?: date.ends
        return spans.values.any { entries ->
            val span = entries[date.event]
            span != null && maxOf(span.start, now) <= end
        }
    }

    private val hints by lazy {
        spans
            .mapNotNull { (point, dates) ->
                if (dates.isEmpty()) return@mapNotNull null
                val open = dates.entries.singleOrNull { it.value.start <= now }
                val times =
                    if (point.policy.from == null) {
                        emptyMap()
                    } else {
                        dates.mapValues { (_, span) -> listOf(span.start.toString(), span.end.toString()) }
                    }
                StationHint(
                    point.method,
                    point.policy.name,
                    dates.keys.toList(),
                    open != null,
                    times,
                    open?.key,
                    open?.value?.end?.toString(),
                )
            }.sortedByDescending { it.open }
    }

    fun hints(): List<StationHint> = hints
}
