package com.example.bot.data.client.onboarding

import java.time.Instant
import java.time.LocalDate

internal data class CollectionWindow(
    val rule: String,
    val enabled: Boolean,
    val cutoff: Instant,
    val until: Instant,
    val conditions: String,
) {
    fun requireOpen(now: Instant) {
        if (!enabled || now >= cutoff || now >= until) fail("invalid_transition")
    }
}

// The client row and booking admission fence serialize every collection writer, including V103 and V104.
internal class PromoDates(
    private val sql: OnboardingSql,
    private val club: Long,
) {
    val calendar by lazy { sql.row("SELECT * FROM promo_calendar WHERE club_id=?", club) }
    val days get() = calendar?.get("weekdays").orEmpty()

    fun night(id: Long): DbRow =
        sql.row("$NIGHTS WHERE n.club_id=? AND n.id=?", club, id)?.takeIf(::verified) ?: fail("not_found")

    fun nights(now: Instant): List<DbRow> =
        sql
            .rows(
                "$NIGHTS WHERE n.club_id=? AND n.status='SCHEDULED' AND n.end_at>? ORDER BY n.start_at LIMIT 90",
                club,
                now,
            ).filter(::verified)

    private fun verified(row: DbRow): Boolean =
        row["status"] == "SCHEDULED" &&
            sql.verifiedLinkedCanonicalNight(club, row.long("event_id"), row["timezone"])?.id == row.long("id")

    fun window(row: DbRow): CollectionWindow {
        val rule = row["rule"] ?: "INHERIT"
        val day =
            LocalDate
                .parse(row["business_date"])
                .dayOfWeek.value
                .toString()
        val end = row.instant("end_at")
        val until = row["enter_until"]?.let { minOf(row.instant("enter_until"), end) } ?: end
        val cutoff = row["register_until"]?.let { minOf(row.instant("register_until"), until) } ?: until
        return CollectionWindow(
            rule,
            rule == "OPEN" || (rule == "INHERIT" && day in days),
            cutoff,
            until,
            row["conditions"].orEmpty(),
        )
    }

    fun current(id: Long) = window(night(id))

    fun forTeam(
        night: Long,
        team: Long,
    ): CollectionWindow {
        val settings = current(night)
        val slot =
            sql.row(
                "SELECT * FROM promo_slots WHERE club_id=? AND night_id=? AND team_id=?",
                club,
                night,
                team,
            ) ?: return settings.copy(enabled = false)
        val until = slot["enter_until"]?.let { minOf(slot.instant("enter_until"), settings.until) } ?: settings.until
        val cutoff =
            slot["register_until"]?.let { minOf(slot.instant("register_until"), settings.cutoff) } ?: settings.cutoff
        return settings.copy(
            enabled =
                slot.active("enabled") &&
                    settings.rule != "CLOSED" &&
                    (settings.enabled || slot["enter_until"] != null),
            until = until,
            cutoff = minOf(cutoff, until),
            conditions = slot["conditions"] ?: settings.conditions,
        )
    }

    fun expireLinks(
        night: Long,
        now: Instant,
        team: Long? = null,
    ) {
        val filter = if (team == null) "" else " AND id IN (SELECT list_id FROM promo_sources WHERE team_id=?)"
        sql.updateWithArguments(
            "UPDATE promoter_guest_registration_links SET closed_at=?,active_list_id=NULL WHERE closed_at IS NULL " +
                "AND list_id IN (SELECT id FROM guest_lists WHERE club_id=? AND canonical_night_id=?$filter)",
            listOfNotNull(now, club, night, team),
        )
    }

    fun schedule(
        next: String,
        now: Instant,
    ) {
        if (next != next.toSet().sorted().joinToString("") || next.any { it !in '1'..'7' }) fail("validation_error")
        // Include every linked date, even beyond the interactive calendar.
        sql
            .rows(
                "$NIGHTS WHERE n.club_id=? AND n.end_at>? AND (d.rule IS NULL OR d.rule='INHERIT')",
                club,
                now,
            ).forEach {
                val day =
                    LocalDate
                        .parse(it["business_date"])
                        .dayOfWeek.value
                        .toString()
                if (day in days && day !in next) expireLinks(it.long("id"), now)
            }
        sql.update("UPDATE promo_calendar SET weekdays=? WHERE club_id=?", next, club)
    }

    companion object {
        private const val NIGHTS =
            "SELECT n.id,n.business_date,n.start_at,n.end_at,n.timezone,n.status,l.event_id,e.title," +
                "d.rule,d.register_until,d.enter_until,d.conditions FROM club_operational_nights n " +
                "JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                "JOIN events e ON e.club_id=n.club_id AND e.id=l.event_id " +
                "LEFT JOIN promo_dates d ON d.club_id=n.club_id AND d.night_id=n.id"
    }
}

internal fun OnboardingSql.collectionDeadline(
    club: Long,
    night: Long,
    now: Instant,
): CollectionWindow? {
    if (!promoPresent) return null
    return PromoDates(this, club).current(night).also {
        it.requireOpen(now)
        workingNightDeadline = it.cutoff
    }
}

internal fun OnboardingSql.promoUsed(
    club: Long,
    night: Long,
    team: Long,
    now: Instant,
): Long =
    checkNotNull(
        row(
            "SELECT COUNT(*) AS n FROM promo_sources s LEFT JOIN guest_list_entries e ON e.guest_list_id=s.list_id " +
                "LEFT JOIN promoter_guest_registration_links r ON r.active_list_id=s.list_id " +
                "WHERE s.club_id=? AND s.night_id=? AND s.team_id=? AND " +
                "(e.id IS NOT NULL OR (r.recipient_id IS NOT NULL AND r.reserved_until>?))",
            club,
            night,
            team,
            now,
        ),
    ).long("n")

internal fun OnboardingSql.promoSource(list: Long): DbRow? =
    if (!promoPresent) {
        null
    } else {
        row(
            "SELECT s.*,t.label,p.user_id,m.quota FROM promo_sources s JOIN promo_teams t ON t.id=s.team_id " +
                "JOIN promo_people p ON p.id=s.member_id JOIN promo_slots m ON m.club_id=s.club_id " +
                "AND m.team_id=s.team_id AND m.night_id=s.night_id WHERE s.list_id=?",
            list,
        )
    }

internal fun OnboardingSql.requireSourceOpen(source: DbRow) {
    row(
        "SELECT p.id FROM promo_people p JOIN promo_teams t ON t.id=p.team_id " +
            "JOIN promo_slots s ON s.team_id=t.id WHERE s.club_id=? AND s.night_id=? AND p.id=? " +
            "AND p.ended_at IS NULL AND t.ended_at IS NULL AND s.enabled=TRUE AND p.user_id IS NOT NULL " +
            "AND (p.leader_id IS NULL OR EXISTS (SELECT 1 FROM promo_people a WHERE a.id=p.leader_id AND " +
            "a.ended_at IS NULL))",
        source.long("club_id"),
        source.long("night_id"),
        source.long("member_id"),
    ) ?: fail("not_found")
}
