package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.PROMOTER_BOOKING
import com.example.bot.data.client.assignments.PROMOTER_GUEST_LISTS
import com.example.bot.data.client.assignments.liveManagerDelegations
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

internal class PromoterAnalytics(
    private val session: OnboardingSession,
    private val club: Long,
) {
    fun read(body: JsonObject): JsonObject {
        body.only(listOf("period", "from", "to"))
        val client = session.requireClubGrant(club, lockClient = false)
        val assignment = session.promoterAssignment(client, club)
        if (!session.sql.registrationAttributionPresent()) fail("not_found")
        val grants = session.liveManagerDelegations(assignment).map { it["permission_code"] }.toSet()
        val access = PromoterOutcomeAccess(PROMOTER_GUEST_LISTS in grants, PROMOTER_BOOKING in grants)
        val zone = ZoneId.of(checkNotNull(session.calendarClub(club)["timezone"]))
        return PromoterOutcomeAnalytics(session, client, club, zone)
            .read(checkNotNull(session.userId), access, body)
    }
}

/** Callers authorize the club and the promoter before passing a subject and its visible metric families. */
internal class PromoterOutcomeAnalytics(
    private val session: OnboardingSession,
    private val client: Long,
    private val club: Long,
    private val zone: ZoneId,
    private val now: Instant = session.now,
) {
    private val sql get() = session.sql

    fun read(
        promoter: Long,
        access: PromoterOutcomeAccess,
        body: JsonObject,
        startedOnly: Boolean = false,
    ): JsonObject {
        val period = body.string("period") ?: fail("validation_error")
        if (period != "range" && ("from" in body || "to" in body)) fail("validation_error")
        if (period == "range" && listOf("from", "to").any { !validDate(body.string(it)) }) fail("validation_error")
        val active = current()
        val today = active?.get("business_date")?.let(LocalDate::parse) ?: now.atZone(zone).toLocalDate()
        val dates = if (period in setOf("current", "previous")) null else ClubReportPeriod.resolve(body, today)
        val scheduled =
            when (period) {
                "current" -> listOfNotNull(active)
                "previous" ->
                    sql.rows(
                        "$NIGHTS AND n.end_at<=? ORDER BY n.end_at DESC,n.id DESC LIMIT 1",
                        client,
                        club,
                        now,
                    )
                else -> {
                    val range = checkNotNull(dates)
                    sql.rows(
                        "$NIGHTS AND n.business_date BETWEEN ? AND ? ORDER BY n.business_date DESC,n.id DESC",
                        client,
                        club,
                        range.from,
                        range.to,
                    )
                }
            }
        val rows = if (startedOnly) scheduled.filter { it.instant("start_at") <= now } else scheduled
        val valid =
            rows
                .mapNotNull(::verified)
                .groupBy { it.legacyStart }
                .values
                .mapNotNull { it.singleOrNull() }
        val partial = valid.size != rows.size
        val measured = PromoterOutcomeQueries(sql, club, promoter, access).measure(valid)
        return buildJsonObject {
            put("timezone", zone.id)
            put("from", dates?.from?.toString())
            put("to", dates?.to?.toString())
            put("partial", partial)
            put("totals", measured.values.reduceOrNull(PromoterOutcome::plus)?.view(access, partial) ?: JsonNull)
            put("nights", JsonArray(rows.map { nightView(it, measured[it.long("id")], access) }))
        }
    }

    private fun current(): DbRow? =
        sql
            .rows(
                "$NIGHTS AND n.start_at<=? AND n.end_at>? ORDER BY n.start_at DESC LIMIT 2",
                client,
                club,
                now,
                now,
            ).singleOrNull()

    private fun verified(row: DbRow): LockedCanonicalNight? =
        row["event_id"]
            ?.toLong()
            ?.let { sql.verifiedLinkedCanonicalNight(club, it, zone.id) }
            ?.takeIf { it.id == row.long("id") }

    private fun nightView(
        row: DbRow,
        outcome: PromoterOutcome?,
        access: PromoterOutcomeAccess,
    ): JsonObject =
        buildJsonObject {
            put("id", row["id"])
            put("date", row["business_date"])
            put("start", row.instant("start_at").toString())
            put("end", row.instant("end_at").toString())
            put("preliminary", now < row.instant("end_at"))
            put("metrics", outcome?.view(access) ?: JsonNull)
        }

    private companion object {
        val DATE = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")

        fun validDate(value: String?): Boolean = value != null && DATE.matches(value) && !value.startsWith("0000-")

        const val NIGHTS =
            "SELECT n.id,n.business_date,n.start_at,n.end_at,l.event_id FROM club_operational_nights n " +
                "LEFT JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                "WHERE n.client_id=? AND n.club_id=? AND n.status='SCHEDULED'"
    }
}

internal data class PromoterOutcomeAccess(
    val lists: Boolean,
    val bookings: Boolean,
)

private data class PromoterOutcome(
    val manual: Long = 0,
    val registrations: Long = 0,
    val personal: Long = 0,
    val manualArrivals: Long = 0,
    val electronicArrivals: Long = 0,
    val bookings: Map<String, Long> = emptyMap(),
    val credit: SeatingCredit? = null,
) {
    operator fun plus(other: PromoterOutcome): PromoterOutcome =
        PromoterOutcome(
            manual + other.manual,
            registrations + other.registrations,
            personal + other.personal,
            manualArrivals + other.manualArrivals,
            electronicArrivals + other.electronicArrivals,
            bookingStatuses.associateWith { bookings.getOrDefault(it, 0) + other.bookings.getOrDefault(it, 0) },
            if (credit != null && other.credit != null) credit + other.credit else null,
        )

    fun view(
        access: PromoterOutcomeAccess,
        missingNights: Boolean = false,
    ): JsonObject =
        buildJsonObject {
            if (access.lists) {
                put("manual", manual)
                put("registrations", registrations)
            }
            put("personal", personal)
            put("arrivals", manualArrivals + electronicArrivals)
            put("creditedSeatings", credit?.view(missingNights) ?: JsonNull)
            if (access.bookings) {
                put(
                    "bookings",
                    buildJsonObject {
                        bookingStatuses.forEach { put(it, bookings.getOrDefault(it, 0)) }
                    },
                )
            }
        }
}

private val bookingStatuses = listOf("BOOKED", "CONFIRMED", "SEATED", "CANCELLED", "NO_SHOW")

private class PromoterOutcomeQueries(
    private val sql: OnboardingSql,
    private val club: Long,
    private val promoter: Long,
    private val access: PromoterOutcomeAccess,
) {
    fun measure(verified: List<LockedCanonicalNight>): Map<Long, PromoterOutcome> {
        if (verified.isEmpty()) return emptyMap()
        val nights = verified.map { it.id }
        val credits = sql.seatingCredits(club, promoter, verified)
        val manual = if (access.lists) manual(nights) else emptyMap()
        val electronic = electronic(nights)
        val bookings = if (access.bookings) bookings(nights) else emptyMap()
        return nights.associateWith { id ->
            val entries = manual[id]
            val invitations = electronic[id]
            PromoterOutcome(
                manual = entries?.long("entries") ?: 0,
                registrations = invitations?.long("registrations") ?: 0,
                personal = invitations?.long("personal") ?: 0,
                manualArrivals = entries?.long("arrivals") ?: 0,
                electronicArrivals = invitations?.long("arrivals") ?: 0,
                bookings = bookings[id].orEmpty(),
                credit = credits[id],
            )
        }
    }

    private fun manual(nights: List<Long>): Map<Long, DbRow> =
        rows(
            "SELECT l.canonical_night_id AS night_id,COUNT(*) AS entries,COUNT(c.id) AS arrivals " +
                "FROM guest_lists l JOIN guest_list_entries e ON e.guest_list_id=l.id " +
                "JOIN canonical_night_event_links n ON n.club_id=l.club_id " +
                "AND n.canonical_night_id=l.canonical_night_id " +
                "AND n.event_id=l.event_id " +
                "LEFT JOIN checkins c ON c.club_id=l.club_id AND c.event_id=l.event_id " +
                "AND c.subject_type='GUEST_LIST_ENTRY' AND c.subject_id=CAST(e.id AS VARCHAR) " +
                "AND c.result_status IN ('ARRIVED','LATE') " +
                "WHERE l.club_id=? AND l.owner_user_id=? AND l.owner_type='PROMOTER' AND e.telegram_user_id IS NULL" +
                if (sql.promoPresent) {
                    " AND NOT EXISTS (SELECT 1 FROM promo_sources src WHERE src.list_id=l.id)"
                } else {
                    ""
                },
            "l.canonical_night_id",
            nights,
        ).associateBy { it.long("night_id") }

    private fun electronic(nights: List<Long>): Map<Long, DbRow> {
        val visible = if (access.lists) "" else " AND a.entry_id IS NULL"
        return rows(
            "SELECT a.night_id,COUNT(a.entry_id) AS registrations," +
                "COUNT(*)-COUNT(a.entry_id) AS personal,COUNT(v.id) AS arrivals " +
                "FROM guest_invitation_attributions a " +
                "JOIN canonical_night_event_links n ON n.club_id=a.club_id AND n.canonical_night_id=a.night_id " +
                "LEFT JOIN club_visits v ON v.club_id=a.club_id AND v.night_start_utc=n.legacy_start_at " +
                "AND v.user_id=a.user_id AND v.first_checkin_at IS NOT NULL " +
                "AND v.entry_type IN ('BOOKING','GUEST_LIST_ENTRY') AND v.guest_admission_voided_at IS NULL " +
                "WHERE a.club_id=? AND a.promoter_id=?$visible" +
                if (sql.promoPresent) {
                    " AND NOT EXISTS (SELECT 1 FROM guest_list_entries ge " +
                        "JOIN promo_sources src ON src.list_id=ge.guest_list_id WHERE ge.id=a.entry_id)"
                } else {
                    ""
                },
            "a.night_id",
            nights,
        ).associateBy { it.long("night_id") }
    }

    private fun bookings(nights: List<Long>): Map<Long, Map<String, Long>> =
        rows(
            "SELECT n.canonical_night_id AS night_id,b.status,COUNT(*) AS total FROM bookings b " +
                "JOIN canonical_night_event_links n ON n.club_id=b.club_id AND n.event_id=b.event_id " +
                "AND n.legacy_start_at=b.slot_start AND n.legacy_end_at=b.slot_end " +
                "WHERE b.club_id=? AND b.promoter_user_id=? AND b.booking_channel='PROMOTER' " +
                "AND b.status IN ('BOOKED','CONFIRMED','SEATED','CANCELLED','NO_SHOW')" +
                if (sql.promoPresent) {
                    " AND NOT EXISTS (SELECT 1 FROM promo_booking_sources src WHERE src.booking_id=b.id)"
                } else {
                    ""
                },
            "n.canonical_night_id",
            nights,
            ",b.status",
        ).groupBy { it.long("night_id") }
            .mapValues { (_, rows) -> rows.associate { checkNotNull(it["status"]) to it.long("total") } }

    private fun rows(
        query: String,
        nightColumn: String,
        nights: List<Long>,
        group: String = "",
    ): List<DbRow> {
        val placeholders = nights.joinToString(",") { "?" }
        return sql.rowsWithArguments(
            "$query AND $nightColumn IN ($placeholders) GROUP BY $nightColumn$group",
            listOf(club, promoter) + nights,
        )
    }
}
