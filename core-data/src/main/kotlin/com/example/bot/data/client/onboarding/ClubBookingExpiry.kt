package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import java.util.UUID

/** The caller holds the client row. All protected writers serialize on the club before writing a booking. */
internal fun OnboardingSession.expireClubBookings(clubId: Long) {
    if (!sql.workingOperationsSchema || !sql.lockBookingAdmission(clubId)) return
    val club = calendarClub(clubId, lock = true)
    expireLockedClubBookings(clubId, club["timezone"])
}

/** Already inside the club lock. Only exact, fenced canonical slots belong to this lifecycle. */
internal fun OnboardingSession.expireLockedClubBookings(
    clubId: Long,
    timezone: String?,
) {
    val checkedAt = now
    val candidates =
        sql.rows(
            """
            SELECT b.id,b.event_id,b.slot_start,b.slot_end,b.guest_user_id,b.arrival_by,b.staff_wait_until,
                b.total_deposit,b.staff_created,b.booking_channel,${sql.guestRetentionColumn(
                "b.",
            )} AS guest_retention_minutes
            FROM bookings b
            JOIN canonical_night_event_links l ON l.club_id=b.club_id AND l.event_id=b.event_id
                AND l.legacy_start_at=b.slot_start AND l.legacy_end_at=b.slot_end
            JOIN booking_cutover_fences f ON f.club_id=l.club_id AND f.canonical_night_id=l.canonical_night_id
                AND f.booking_table_id=b.table_id
            WHERE b.club_id=? AND b.status='BOOKED' AND b.staff_closed_session_id IS NULL
                AND (b.arrival_by<=? OR b.staff_wait_until<=? OR
                    (b.slot_end<=? AND (b.staff_created=TRUE OR b.booking_channel='MINI_APP' OR b.arrival_by IS NOT NULL)))
            ORDER BY b.event_id,b.id
            """.trimIndent(),
            clubId,
            checkedAt,
            checkedAt,
            checkedAt,
        )
    candidates.groupBy { it.long("event_id") }.forEach { (eventId, bookings) ->
        val night = sql.verifiedLinkedCanonicalNight(clubId, eventId, timezone) ?: return@forEach
        val state = ClubWorkingNight(this, clubId, eventId, night)
        bookings.forEach { booking ->
            state.bookings.expire(booking, checkedAt)
        }
    }
}

internal fun ClubWorkingNight.hasBookingObligations(booking: DbRow): Boolean {
    val id = UUID.fromString(booking.getValue("id"))
    return checkNotNull(booking["total_deposit"]).toBigDecimal().signum() > 0 ||
        sql.row("SELECT id FROM table_sessions WHERE club_id=? AND staff_booking_id=? LIMIT 1", clubId, id) != null ||
        sql.row("SELECT id FROM table_deposits WHERE club_id=? AND booking_id=? LIMIT 1", clubId, id) != null ||
        sql.row(
            "SELECT id FROM payments WHERE booking_id=? AND status IN ('INITIATED','PENDING','CAPTURED') LIMIT 1",
            id,
        ) != null
}
