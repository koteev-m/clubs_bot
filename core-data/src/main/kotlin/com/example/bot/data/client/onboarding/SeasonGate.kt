package com.example.bot.data.client.onboarding

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.Instant

/** A handoff is tied to this exact offering. A draft has no effect on outstanding confirmations. */
internal class SeasonGate(
    val date: SeasonDate,
    val end: Instant,
    val stamp: String,
    val rules: List<SeasonEdition>,
) {
    fun allowsOffer(now: Instant) = available(now).isNotEmpty()

    fun available(now: Instant) = rules.filter { it.rule.kind == "pick" || date.possible(it.rule, now) }

    fun matches(
        ticket: DbRow,
        point: Station,
        now: Instant,
    ): Boolean =
        ticket["context_hash"] == stamp &&
            point.handle == ticket["handle"] &&
            point.revision == ticket.long("revision") &&
            date.event == ticket["event_id"] &&
            date.night == ticket["night_id"] &&
            now >= ticket.instant("issued_at") &&
            now < ticket.instant("valid_until") &&
            now < end &&
            allowsOffer(now)
}

internal fun SeasonStore.gate(
    point: Station,
    now: Instant,
): SeasonGate? {
    if (paused || point.state != "ACTIVE") return null
    return resolveGate(point, now)
}

private fun SeasonStore.resolveGate(
    point: Station,
    now: Instant,
): SeasonGate? {
    val calendarIndex = SeasonCalendar(calendar)
    val policy = point.schedule.effective(calendarIndex)
    val open =
        calendar.mapNotNull { date ->
            val window = policy?.window(date, now) ?: return@mapNotNull null
            if (window.start <= now) date to window else null
        }
    val (date, window) = open.singleOrNull() ?: return null
    val rules =
        editions.filter {
            it.rule.source != "visit" &&
                date.date in it.rule.start..it.rule.end &&
                date.event in calendarIndex.effective(it.rule, it.original).events
        }
    val stamp =
        stationHash(
            "$policyRevision:${point.revision}:${window.start}:${window.end}:" + Json.encodeToString(date),
        )
    return SeasonGate(date, window.end, stamp, rules).takeIf { it.allowsOffer(now) }
}

internal fun OnboardingSql.played(
    club: Long,
    user: Long,
): List<SeasonFact> {
    if (!stationsPresent) return emptyList()
    return rows("$GAME_RECEIPTS AND g.user_id=? ORDER BY g.recorded_at,t.point_id", club, user).map { it.playedFact() }
}

internal const val GAME_RECEIPTS =
    "SELECT g.user_id,t.point_id,t.event_id,t.night_id,t.revision,t.tag_counter,g.recorded_at,g.editions " +
        "FROM season_game_receipts g JOIN season_transitions t ON t.ticket_hash=g.ticket_hash " +
        "AND t.club_id=g.club_id WHERE g.club_id=?"

internal fun DbRow.playedFact(): SeasonFact =
    SeasonFact(
        checkNotNull(this["event_id"]),
        checkNotNull(this["night_id"]),
        instant("recorded_at").toString(),
        false,
        checkNotNull(this["point_id"]),
        checkNotNull(this["revision"]),
        "self",
        Json.decodeFromString(checkNotNull(this["editions"])),
        if (this["tag_counter"] != null) "NFC" else "SCREEN",
    )
