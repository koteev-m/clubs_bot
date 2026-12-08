package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal class ClubOperationalMetrics(
    private val sql: OnboardingSql,
    private val clubId: Long,
) {
    private val bookingSource by lazy {
        val hasColumn =
            sql.row(
                "SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=CURRENT_SCHEMA " +
                    "AND LOWER(TABLE_NAME)='bookings' AND LOWER(COLUMN_NAME)='booking_channel'",
            ) != null
        if (hasColumn) "booking_channel" else "'UNKNOWN'"
    }

    private val voidedAt by lazy {
        if (sql.guestProgramPresent) "guest_admission_voided_at" else "CAST(NULL AS TIMESTAMP)"
    }

    fun read(
        night: LockedCanonicalNight,
        eventId: Long,
    ): Map<String, Long> {
        val bookings =
            sql.rows(
                "SELECT status,$bookingSource AS source,COUNT(*) AS total FROM bookings " +
                    "WHERE club_id=? AND event_id=? AND slot_start=? AND slot_end=? GROUP BY status,2",
                clubId,
                eventId,
                night.legacyStart,
                night.end,
            )
        val seatingSource = if (sql.seatingCorrectionsPresent) "client_effective_seatings" else "table_sessions"
        val seating =
            checkNotNull(
                sql.row(
                    """
                    SELECT COUNT(*) AS sessions, COUNT(DISTINCT table_id) AS used_tables,
                        COUNT(seated_guests) AS known_counts, COALESCE(SUM(seated_guests),0) AS seated_guests,
                        COUNT(CASE WHEN status='OPEN' THEN 1 END) AS occupied
                    FROM $seatingSource WHERE club_id=? AND night_start_utc=?
                    """.trimIndent(),
                    clubId,
                    night.legacyStart,
                ),
            )
        return buildMap {
            put("bookings", bookings.sumOf { it.long("total") })
            put("cancelledBookings", bookings.filter { it["status"] == "CANCELLED" }.sumOf { it.long("total") })
            put("noShowBookings", bookings.filter { it["status"] == "NO_SHOW" }.sumOf { it.long("total") })
            put("seatedBookings", bookings.filter { it["status"] == "SEATED" }.sumOf { it.long("total") })
            val sources = bookings.groupBy { it["source"] }
            bookingChannels.forEach { (key, name) -> put(key, sources[name].orEmpty().sumOf { it.long("total") }) }
            val classified = bookings.filter { it["source"] in bookingChannels.values }.sumOf { it.long("total") }
            put("unknownBookings", bookings.sumOf { it.long("total") } - classified)
            put("entrants", attendance(night, eventId))
            put("denials", denials(eventId))
            put("usedTables", seating.long("used_tables"))
            put("occupiedTables", seating.long("occupied"))
            put("sessions", seating.long("sessions"))
            put("sessionsWithKnownCount", seating.long("known_counts"))
            put("knownSeatedGuests", seating.long("seated_guests"))
        }
    }

    private fun attendance(
        night: LockedCanonicalNight,
        eventId: Long,
    ): Long {
        val confirmed =
            checkNotNull(
                sql.row(
                    "SELECT COUNT(*) AS total FROM club_visits WHERE club_id=? AND event_id=? AND night_start_utc=? " +
                        "AND entry_type IN ('BOOKING','GUEST_LIST_ENTRY') AND first_checkin_at IS NOT NULL " +
                        "AND $voidedAt IS NULL",
                    clubId,
                    eventId,
                    night.legacyStart,
                ),
            ).long("total")
        val historical = historicalCheckins(night, eventId)
        val invitations =
            if (sql.guestProgramPresent) {
                sql
                    .row(
                        "SELECT COUNT(*) AS total FROM guest_personal_invitations WHERE club_id=? AND night_id=? " +
                            "AND accepted_by IS NULL AND admitted_at IS NOT NULL",
                        clubId,
                        night.id,
                    )?.long("total") ?: 0
            } else {
                0
            }
        return confirmed + historical + invitations
    }

    private fun historicalCheckins(
        night: LockedCanonicalNight,
        eventId: Long,
    ): Long {
        // Older entry paths could persist a check-in without its derived visit.
        // Suppress a recovered identity when a canonical visit supersedes it, including a void.
        return checkNotNull(
            sql.row(
                """
                WITH admissions AS (
                    SELECT b.guest_user_id AS user_id, 'booking:' || ci.subject_id AS subject
                    FROM checkins ci JOIN bookings b ON CAST(b.id AS VARCHAR)=ci.subject_id
                    WHERE ci.club_id=? AND ci.event_id=? AND ci.subject_type='BOOKING'
                        AND ci.result_status IN ('ARRIVED','LATE')
                        AND b.club_id=ci.club_id AND b.event_id=ci.event_id AND b.slot_start=? AND b.slot_end=?
                    UNION ALL
                    SELECT u.id AS user_id, CASE WHEN e.telegram_user_id IS NOT NULL
                        THEN 'telegram:' || CAST(e.telegram_user_id AS VARCHAR)
                        ELSE 'entry:' || ci.subject_id END AS subject
                    FROM checkins ci JOIN guest_list_entries e ON CAST(e.id AS VARCHAR)=ci.subject_id
                    JOIN guest_lists l ON l.id=e.guest_list_id
                    LEFT JOIN users u ON u.telegram_user_id=e.telegram_user_id
                    WHERE ci.club_id=? AND ci.event_id=? AND ci.subject_type='GUEST_LIST_ENTRY'
                        AND ci.result_status IN ('ARRIVED','LATE')
                        AND l.club_id=ci.club_id AND l.event_id=ci.event_id
                )
                SELECT COUNT(DISTINCT COALESCE('user:' || CAST(user_id AS VARCHAR), subject)) AS total
                FROM admissions WHERE NOT EXISTS (
                    SELECT 1 FROM club_visits v WHERE v.club_id=? AND v.night_start_utc=?
                        AND v.user_id=admissions.user_id AND
                        (v.entry_type IN ('BOOKING','GUEST_LIST_ENTRY') OR $voidedAt IS NOT NULL)
                )
                """.trimIndent(),
                clubId,
                eventId,
                night.legacyStart,
                night.end,
                clubId,
                eventId,
                clubId,
                night.legacyStart,
            ),
        ).long("total")
    }

    private fun denials(eventId: Long): Long =
        sql
            .row(
                "SELECT COUNT(*) AS total FROM checkins WHERE club_id=? AND event_id=? AND result_status='DENIED'",
                clubId,
                eventId,
            )?.long("total") ?: 0

    private companion object {
        val bookingChannels =
            mapOf(
                "selfBookings" to "MINI_APP",
                "promoterBookings" to "PROMOTER",
                "clubBookings" to "CLUB",
                "phoneBookings" to "PHONE",
                "websiteBookings" to "WEBSITE",
            )
    }
}

internal fun Map<String, Long>.operationalMetrics(): JsonObject =
    buildJsonObject {
        for ((name, value) in this@operationalMetrics) {
            if (name == "knownSeatedGuests" && getValue("sessions") > 0 && getValue("sessionsWithKnownCount") == 0L) {
                put(name, null as Long?)
            } else {
                put(name, value)
            }
        }
    }
