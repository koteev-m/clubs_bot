package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.client.assignments.StaffRole
import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

internal class EntranceWorkspace(
    private val scope: GuestInvitationScope,
    private val actor: OnboardingActor,
    private val session: OnboardingSession,
) {
    private val sql get() = scope.sql
    private val club get() = scope.club
    private val staff =
        GuestInvitationStaff(checkNotNull(session.userId), issue = false, manage = false, deliver = false, admit = true)
    private val invitations = GuestInvitationViews(scope)

    init {
        requireAssignment()
        sql.requireWorkingIdentity(actor, scope.now)
    }

    private fun requireAssignment() {
        if (session.requireClubGrant(club, lockClient = false) != scope.client ||
            session
                .managerSources(
                    scope.client,
                    club,
                ).singleOrNull { it["role_code"] == StaffRole.ENTRANCE_MANAGER.name } ==
            null
        ) {
            fail("not_found")
        }
    }

    fun overview(): JsonObject =
        buildJsonObject {
            val current = current()
            put("club", scope.clubName)
            if (current != null) {
                val (row, state) = current
                put(
                    "night",
                    buildJsonObject {
                        put("id", state.night.id.toString())
                        put("date", row["business_date"])
                        put("timezone", row["timezone"])
                        put("startsAt", state.night.legacyStart.toString())
                        put("endsAt", state.night.end.toString())
                    },
                )
            }
        }

    fun search(
        nightId: Long,
        query: String,
    ): JsonObject {
        val state = requireNight(nightId)
        val name = query.trim().takeIf { it.isNotEmpty() && it.length <= MAX_INVITED_NAME } ?: fail("validation_error")
        val table = name.removePrefix("№").trim().toIntOrNull()
        val rows =
            sql.rowsWithArguments(
                bookingSql() +
                    " AND (POSITION(LOWER(?) IN LOWER($GUEST_NAME))>0 " +
                    "OR b.table_number=?) ORDER BY b.table_number,b.created_at,b.id LIMIT 50",
                bookingArgs(state) + listOf(name, table),
            )
        return buildJsonObject {
            put("bookings", JsonArray(rows.map { bookingCard(state, it) }))
            val guests =
                if (sql.registrationAttributionPresent()) {
                    EntranceGuestLists(scope, state, staff, actor).search(name)
                } else {
                    EntranceGuestLists.Matches(emptyList(), emptySet())
                }
            val standalone =
                invitations.forEntrance(staff, nightId, name).filterNot {
                    it.getValue("id").jsonPrimitive.content in guests.invitationIds
                }
            put("invitations", JsonArray(standalone))
            put("guests", JsonArray(guests.cards))
        }
    }

    fun scan(
        nightId: Long,
        qr: UUID,
    ): JsonObject {
        val state = requireNight(nightId, lock = true)
        val row = invitations.findById(qr, byQr = true) ?: fail("entrance_qr_unavailable")
        if (row.long("night_id") != nightId || !invitations.isOpenForAdmission(row)) fail("entrance_qr_unavailable")
        if (row["accepted_by"] == null || row["visit_voided_at"] != null || invitations.state(row) == "CORRECTED") {
            fail("entrance_qr_unavailable")
        }
        val already = invitations.entranceArrived(row)
        val id = UUID.fromString(row.getValue("id"))
        if (!already) GuestInvitationOperations(scope, actor).admit(staff, qr, byQr = true, readmitVersion = null)
        sql.invitationDeadline = row.instant("expires_at")
        finish(state)
        return buildJsonObject {
            put("already", already)
            put("invitation", invitations.entranceCard(invitations.byId(id), staff))
        }
    }

    fun admitInvitation(
        nightId: Long,
        id: UUID,
        version: Long?,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
    ): JsonObject {
        val state = requireNight(nightId, lock = true)
        val row = invitations.byId(id)
        if (row.long("night_id") != nightId) fail("invalid_transition")
        if (!invitations.entranceArrived(row)) {
            if (row.instant("updated_at") != expectedUpdatedAt ||
                row["visit_version"]?.toLong() != expectedAttendanceVersion
            ) {
                fail("version_conflict")
            }
            GuestInvitationOperations(scope, actor).admit(staff, id, byQr = false, readmitVersion = version)
            sql.invitationDeadline = row.instant("expires_at")
        }
        finish(state)
        return invitations.entranceCard(invitations.byId(id), staff)
    }

    fun admitGuest(
        nightId: Long,
        id: Long,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
        expectedInvitationUpdatedAt: Instant?,
    ): JsonObject {
        val state = requireNight(nightId, lock = true)
        if (!sql.registrationAttributionPresent()) fail("not_found")
        val card =
            EntranceGuestLists(scope, state, staff, actor).admit(
                id,
                expectedUpdatedAt,
                expectedAttendanceVersion,
                expectedInvitationUpdatedAt,
            )
        finish(state)
        return card
    }

    fun admitBooking(
        nightId: Long,
        id: UUID,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
    ): JsonObject {
        val state = requireNight(nightId, lock = true)
        val row =
            sql
                .rowsWithArguments(bookingSql() + " AND b.id=?" + sql.updateLock(), bookingArgs(state) + id)
                .singleOrNull() ?: fail("version_conflict")
        val desk = state.bookings
        val before = desk.entry(row)
        if (!arrived(before)) {
            if (before == "DENIED") fail("entry_denied")
            if (row.instant("updated_at") != expectedUpdatedAt ||
                attendanceVersion(state, row) != expectedAttendanceVersion ||
                !canAdmit(state, row)
            ) {
                fail("version_conflict")
            }
            DeskBookingAdmission(state).mark(id, row, desk.deadline(row), before)
            session.audit(
                "client.club.entrance.booking.arrive",
                scope.client,
                club,
                nightId,
                buildJsonObject { put("bookingId", id.toString()) },
            )
        }
        finish(state)
        return bookingCard(state, row)
    }

    private fun finish(state: ClubWorkingNight) {
        sql.requireWorkingIdentity(actor, scope.now, lock = true, afterLock = { scope.now })
        requireAssignment()
        if (!state.night.contains(scope.now)) fail("invalid_transition")
        sql.workingNightDeadline = state.night.end
    }

    private fun requireNight(
        id: Long,
        lock: Boolean = false,
    ): ClubWorkingNight = current(lock)?.second?.takeIf { it.night.id == id } ?: fail("version_conflict")

    private fun current(lock: Boolean = false): Pair<DbRow, ClubWorkingNight>? {
        if (lock && !sql.lockBookingAdmission(club)) fail("not_found")
        val timezone = session.calendarClub(club, lock = lock)["timezone"]
        val now = scope.now
        val row =
            sql
                .rows(
                    "SELECT n.id,n.business_date,n.timezone,l.event_id FROM club_operational_nights n " +
                        "LEFT JOIN canonical_night_event_links l ON l.club_id=n.club_id " +
                        "AND l.canonical_night_id=n.id WHERE n.client_id=? AND n.club_id=? AND n.status='SCHEDULED' " +
                        "AND n.start_at<=? AND n.end_at>? LIMIT 2",
                    scope.client,
                    club,
                    now,
                    now,
                ).singleOrNull()
        val event = row?.get("event_id")?.toLong() ?: return null
        val night =
            (
                if (lock) {
                    sql.lockLinkedCanonicalNight(
                        club,
                        event,
                        timezone,
                    )
                } else {
                    sql.verifiedLinkedCanonicalNight(club, event, timezone)
                }
            )?.takeIf { it.id == row.long("id") && it.contains(scope.now) }
        return night?.let { row to ClubWorkingNight(session, club, event, it) }
    }

    private fun bookingSql(): String =
        "SELECT b.id,b.status,b.guest_user_id,b.staff_created,b.booking_channel,b.staff_closed_session_id," +
            "$GUEST_NAME AS guest_name," +
            "b.table_number,b.arrival_by,b.staff_wait_until,b.updated_at,b.total_deposit," +
            "(SELECT h.name FROM hall_tables ht JOIN halls h ON h.id=ht.hall_id " +
            "WHERE ht.booking_table_id=b.table_id AND ht.booking_club_id=b.club_id LIMIT 1) AS hall_name," +
            "(SELECT p.display_name FROM users p WHERE p.id=b.promoter_user_id) AS promoter_name," +
            "${sql.guestRetentionColumn("b.")} AS guest_retention_minutes " +
            "FROM bookings b " +
            "WHERE b.club_id=? AND b.event_id=? AND b.slot_start=? AND b.slot_end=? AND b.status IN ('BOOKED','SEATED')"

    private fun bookingArgs(state: ClubWorkingNight): List<Any> =
        listOf(club, state.eventId, state.night.legacyStart, state.night.end)

    private fun bookingCard(
        state: ClubWorkingNight,
        row: DbRow,
    ): JsonObject =
        buildJsonObject {
            val entry = state.bookings.entry(row)
            put("id", row["id"])
            put("name", row["guest_name"])
            put("table", row["table_number"])
            put("hall", row["hall_name"])
            put("promoter", row["promoter_name"].takeIf { row["booking_channel"] == "PROMOTER" })
            if (arrived(entry)) put("arrivedAt", state.bookings.arrivedAt(row)?.toString())
            put("updatedAt", row.instant("updated_at").toString())
            put("attendanceVersion", attendanceVersion(state, row)?.toString())
            put("arrived", arrived(entry))
            put("canAdmit", entry == null && canAdmit(state, row))
        }

    private fun arrived(entry: String?): Boolean = entry == "ARRIVED" || entry == "LATE"

    private fun attendanceVersion(
        state: ClubWorkingNight,
        booking: DbRow,
    ): Long? =
        booking["guest_user_id"]?.toLong()?.let { guest ->
            sql
                .row(
                    "SELECT guest_admission_version FROM club_visits " +
                        "WHERE club_id=? AND night_start_utc=? AND user_id=?",
                    club,
                    state.night.legacyStart,
                    guest,
                )?.long("guest_admission_version")
        }

    private fun canAdmit(
        state: ClubWorkingNight,
        row: DbRow,
    ): Boolean =
        row["staff_closed_session_id"] == null &&
            !DeskBookingAdmission(state).requiresCorrection(row) &&
            (row["status"] != "BOOKED" || !state.bookings.isOverdue(row, scope.now))

    private companion object {
        const val GUEST_NAME = "COALESCE(b.guest_name,(SELECT u.display_name FROM users u WHERE u.id=b.guest_user_id))"
    }
}
