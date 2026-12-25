package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

internal class EntranceGuestLists(
    private val scope: GuestInvitationScope,
    private val state: ClubWorkingNight,
    private val staff: GuestInvitationStaff,
    private val actor: OnboardingActor,
) {
    private val sql get() = scope.sql
    private val invitations = GuestInvitationViews(scope)

    data class Matches(
        val cards: List<JsonObject>,
        val invitationIds: Set<String>,
    )

    fun search(name: String): Matches {
        val rows =
            sql.rows(
                "$SELECT AND POSITION(LOWER(?) IN LOWER(e.full_name))>0 ORDER BY e.full_name,e.id LIMIT 50",
                scope.club,
                state.night.id,
                state.eventId,
                name,
            )
        val linked = rows.map { it to invitation(it) }
        return Matches(
            linked.map { (row, invite) -> card(row, invite) },
            linked.mapNotNull { it.second?.get("id") }.toSet(),
        )
    }

    /** Caller holds the club admission fence. Lock the same entry used by list editing. */
    fun admit(
        entryId: Long,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
        expectedInvitationUpdatedAt: Instant?,
    ): JsonObject {
        val row = entry(entryId)
        sql.row(
            "SELECT id FROM guest_list_entries WHERE id=? AND guest_list_id=? FOR UPDATE",
            entryId,
            row.long("list_id"),
        ) ?: fail("version_conflict")
        val locked = entry(entryId)
        val linked = invitation(locked, lock = true)
        if (locked["telegram_user_id"] != null && (linked == null || !invitations.isOpenForAdmission(linked))) {
            fail("invalid_transition")
        }
        val mark = mark(locked)
        if (arrival(mark, linked) == null) {
            val versionsMatch =
                locked.instant("updated_at") == expectedUpdatedAt &&
                    linked?.instant("updated_at") == expectedInvitationUpdatedAt &&
                    linked?.get("visit_version")?.toLong() == expectedAttendanceVersion
            if (!versionsMatch || !allowed(locked, mark, linked)) {
                fail("version_conflict")
            }
            if (linked == null) markManual(entryId) else markElectronic(linked)
        }
        return card(entry(entryId))
    }

    private fun entry(id: Long): DbRow =
        sql.row("$SELECT AND e.id=?", scope.club, state.night.id, state.eventId, id) ?: fail("version_conflict")

    private fun invitation(
        row: DbRow,
        lock: Boolean = false,
    ): DbRow? {
        val id = row["invitation_id"]?.let(UUID::fromString) ?: return null
        return invitations
            .findById(id, byQr = false, lock = lock)
            ?.takeIf { it.long("night_id") == state.night.id && it["accepted_by"] == row["verified_user"] }
    }

    private fun mark(row: DbRow): DbRow? =
        sql.row(
            "SELECT result_status,occurred_at FROM checkins WHERE club_id=? AND event_id=? " +
                "AND subject_type='GUEST_LIST_ENTRY' AND subject_id=?",
            scope.club,
            state.eventId,
            row.getValue("id"),
        )

    private fun arrival(
        mark: DbRow?,
        linked: DbRow?,
    ): String? =
        if (linked == null) {
            mark?.takeIf { it["result_status"] in setOf("ARRIVED", "LATE") }?.instant("occurred_at")?.toString()
        } else {
            linked["visit_arrived_at"]?.let { linked.instant("visit_arrived_at").toString() }
        }

    private fun allowed(
        row: DbRow,
        mark: DbRow?,
        linked: DbRow?,
    ): Boolean =
        mark == null &&
            if (row["telegram_user_id"] == null) {
                row["status"] in setOf("ADDED", "PLANNED") &&
                    row["checked_in_at"] == null &&
                    (row["promo_until"] == null || scope.now < row.instant("promo_until"))
            } else {
                linked != null &&
                    invitations.isOpenForAdmission(linked) &&
                    invitations.state(linked) in setOf("ACCEPTED", "CORRECTED")
            }

    private fun card(
        row: DbRow,
        linked: DbRow? = invitation(row),
    ): JsonObject =
        buildJsonObject {
            val checkin = mark(row)
            val arrived = arrival(checkin.takeIf { row["telegram_user_id"] == null }, linked)
            put("id", row["id"])
            put("name", row["full_name"])
            put("list", row["canonical_title"])
            put("promoter", row["promoter_name"])
            put("updatedAt", row.instant("updated_at").toString())
            put("attendanceVersion", linked?.get("visit_version"))
            put("invitationUpdatedAt", linked?.instant("updated_at")?.toString())
            put("conditions", linked?.get("conditions") ?: row["promo_conditions"])
            if (linked != null) {
                put("until", minOf(linked.instant("expires_at"), linked.instant("end_at")).toString())
            } else {
                row["promo_until"]?.let { put("until", row.instant("promo_until").toString()) }
            }
            put("arrivedAt", arrived)
            put("arrived", arrived != null)
            put("canAdmit", arrived == null && allowed(row, checkin, linked))
        }

    private fun markManual(id: Long) {
        val locked = entry(id)
        if (locked["promo_until"] != null) sql.invitationDeadline = locked.instant("promo_until")
        val now = scope.now
        sql.update(
            "INSERT INTO checkins(club_id,event_id,subject_type,subject_id,checked_by,method," +
                "result_status,occurred_at,created_at) VALUES (?,?,'GUEST_LIST_ENTRY',?,?,'NAME','ARRIVED',?,?)",
            scope.club,
            state.eventId,
            id.toString(),
            staff.user,
            now,
            now,
        )
        state.session.audit("client.club.entrance.guest_list.arrive", scope.client, id, state.night.id)
    }

    private fun markElectronic(linked: DbRow) {
        GuestInvitationOperations(scope, actor).admit(
            staff,
            UUID.fromString(linked.getValue("id")),
            byQr = false,
            readmitVersion = linked["visit_version"]?.toLong().takeIf { invitations.state(linked) == "CORRECTED" },
        )
        sql.invitationDeadline = linked.instant("expires_at")
    }

    private companion object {
        const val SELECT =
            "SELECT e.*,l.id AS list_id,l.canonical_title,a.invitation_id,a.user_id AS verified_user," +
                "p.display_name AS promoter_name FROM guest_list_entries e " +
                "JOIN guest_lists l ON l.id=e.guest_list_id " +
                "LEFT JOIN users u ON u.telegram_user_id=e.telegram_user_id " +
                "LEFT JOIN guest_invitation_attributions a ON a.entry_id=e.id AND a.club_id=l.club_id " +
                "AND a.night_id=l.canonical_night_id AND a.user_id=u.id " +
                "LEFT JOIN users p ON p.id=CASE WHEN e.telegram_user_id IS NULL " +
                "THEN l.owner_user_id ELSE a.promoter_id END " +
                "WHERE l.club_id=? AND l.canonical_night_id=? AND l.event_id=? AND l.status='ACTIVE' " +
                "AND e.anonymized_at IS NULL"
    }
}
