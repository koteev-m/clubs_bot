package com.example.bot.data.client.onboarding

import com.example.bot.data.checkin.visitEarlyCutoff
import java.util.UUID

/** Records a manual admission while leaving reservation, seating and party size independent. */
internal class DeskBookingAdmission(
    private val state: ClubWorkingNight,
) {
    private val sql get() = state.sql
    private val session get() = state.session
    private val club get() = state.clubId
    private val start get() = state.night.legacyStart

    fun mark(
        bookingId: UUID,
        booking: DbRow,
        deadline: java.time.Instant?,
        previous: String?,
    ) {
        if (previous == "DENIED") fail("entry_denied")
        if (previous in setOf("ARRIVED", "LATE")) return
        val now = session.now
        val guest = booking["guest_user_id"]?.toLong()
        val staff = checkNotNull(session.userId)
        if (requiresCorrection(booking)) fail("arrival_correction_required")
        val result = if (deadline != null && now > deadline) "LATE" else "ARRIVED"
        sql.update(
            "INSERT INTO checkins(club_id,event_id,subject_type,subject_id,checked_by,method," +
                "result_status,occurred_at,created_at) VALUES (?,?,'BOOKING',?,?,'NAME',?,?,?)",
            club,
            state.eventId,
            bookingId.toString(),
            staff,
            result,
            now,
            now,
        )
        if (guest != null) saveVisit(bookingId, guest, now, staff)
        if (result == "LATE") sql.enqueueStaffBookingNotice(bookingId, club, StaffNoticeKind.LATE, now)
    }

    fun requiresCorrection(booking: DbRow): Boolean =
        isVoided(booking) &&
            sql.row(
                "SELECT 1 FROM checkins WHERE club_id=? AND event_id=? AND subject_type='BOOKING' AND subject_id=?",
                club,
                state.eventId,
                booking.getValue("id"),
            ) != null

    private fun saveVisit(
        bookingId: UUID,
        guest: Long,
        now: java.time.Instant,
        staff: Long,
    ) {
        val cutoff = visitEarlyCutoff(sql, club, start)
        val early = cutoff != null && !now.isAfter(cutoff)
        if (sql.guestProgramPresent && restoreFromNewCheckin(guest, now, staff, early)) return
        val promoted =
            sql.update(
                "UPDATE club_visits SET event_id=?,first_checkin_at=?,actor_user_id=?,actor_role=NULL," +
                    "entry_type='BOOKING',is_early=?,updated_at=? WHERE club_id=? AND night_start_utc=? " +
                    "AND user_id=? AND entry_type='TABLE_DEPOSIT'",
                state.eventId,
                now,
                staff,
                early,
                now,
                club,
                start,
                guest,
            )
        if (promoted != 0) return
        sql.update(
            "INSERT INTO club_visits(club_id,night_start_utc,event_id,user_id,first_checkin_at,actor_user_id," +
                "entry_type,is_early,has_table,created_at,updated_at) VALUES (?,?,?,?,?,?,'BOOKING',?,?,?,?)",
            club,
            start,
            state.eventId,
            guest,
            now,
            staff,
            early,
            hasSeat(bookingId),
            now,
            now,
        )
    }

    private fun restoreFromNewCheckin(
        guest: Long,
        now: java.time.Instant,
        staff: Long,
        early: Boolean,
    ): Boolean =
        sql.update(
            "UPDATE club_visits SET guest_admission_voided_at=NULL,guest_admission_version=guest_admission_version+1," +
                "first_checkin_at=?,actor_user_id=?,is_early=?,entry_type='BOOKING',updated_at=? " +
                "WHERE club_id=? AND night_start_utc=? AND user_id=? AND guest_admission_voided_at IS NOT NULL",
            now,
            staff,
            early,
            now,
            club,
            start,
            guest,
        ) == 1

    fun isVoided(booking: DbRow): Boolean =
        sql.guestProgramPresent &&
            booking["guest_user_id"]?.toLong()?.let { guest ->
                sql.row(
                    "SELECT 1 FROM club_visits WHERE club_id=? AND night_start_utc=? AND user_id=? " +
                        "AND guest_admission_voided_at IS NOT NULL",
                    club,
                    start,
                    guest,
                ) != null
            } == true

    fun linkSeat(booking: DbRow) {
        val guest = booking["guest_user_id"]?.toLong() ?: return
        sql.update(
            "UPDATE club_visits SET has_table=TRUE,updated_at=? WHERE club_id=? " +
                "AND night_start_utc=? AND user_id=? AND has_table=FALSE",
            session.now,
            club,
            start,
            guest,
        )
    }

    private fun hasSeat(bookingId: UUID): Boolean =
        sql.row(
            "SELECT 1 FROM table_sessions WHERE club_id=? AND night_start_utc=? AND staff_booking_id=? " +
                "AND status='OPEN' LIMIT 1",
            club,
            start,
            bookingId,
        ) != null

    fun alreadyVisited(booking: DbRow): Boolean = confirmedVisit(booking) != null

    fun confirmedVisit(booking: DbRow): DbRow? =
        booking["guest_user_id"]?.toLong()?.let { guest ->
            sql.row(
                "SELECT first_checkin_at FROM club_visits WHERE club_id=? AND night_start_utc=? AND user_id=? " +
                    "AND entry_type IN ('BOOKING','GUEST_LIST_ENTRY')" +
                    if (sql.guestProgramPresent) " AND guest_admission_voided_at IS NULL" else "",
                club,
                start,
                guest,
            )
        }
}
