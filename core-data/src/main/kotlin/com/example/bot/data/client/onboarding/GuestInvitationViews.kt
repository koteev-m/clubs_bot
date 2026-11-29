package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal class GuestInvitationViews(
    private val scope: GuestInvitationScope,
) {
    private val sql get() = scope.sql

    fun own(user: Long): JsonObject =
        buildJsonObject {
            put(
                "invitations",
                JsonArray(
                    sql
                        .rows(
                            "$SELECT WHERE i.club_id=? AND i.accepted_by=? ORDER BY n.start_at DESC,i.created_at DESC",
                            scope.club,
                            user,
                        ).map { card(it) },
                ),
            )
        }

    fun staff(
        staff: GuestInvitationStaff,
        search: String?,
    ): JsonObject {
        if (search != null && search.length > MAX_INVITED_NAME) fail("validation_error")
        val rows = staffRows(staff, search)
        return buildJsonObject {
            put("canIssue", staff.issue)
            put("canDeliver", staff.issue && staff.deliver)
            put("canAdmit", staff.admit)
            put("invitations", JsonArray(rows.map { card(it, staff) }))
            if (staff.issue) put("nights", JsonArray(upcomingNights().map(::nightView)))
        }
    }

    fun byId(
        id: UUID,
        byQr: Boolean = false,
    ): DbRow =
        sql.row("$SELECT WHERE i.club_id=? AND i.${if (byQr) "qr_id" else "id"}=? FOR UPDATE", scope.club, id)
            ?: fail("not_found")

    fun byHash(hash: String): DbRow =
        sql.row("$SELECT WHERE i.club_id=? AND i.token_hash=? FOR UPDATE", scope.club, hash) ?: fail("not_found")

    fun eligibleNight(id: Long): DbRow =
        sql.row(
            "$NIGHTS AND n.id=? AND n.status='SCHEDULED' AND n.end_at>?",
            scope.club,
            scope.client,
            id,
            scope.now,
        ) ?: fail("not_found")

    fun card(
        row: DbRow,
        staff: GuestInvitationStaff? = null,
    ): JsonObject =
        buildJsonObject {
            val status = state(row)
            val claimable = status == "ISSUED" || status == "ACCEPTED"
            put("id", row["id"])
            put("club", scope.clubName)
            put("name", row["guest_name"])
            put("conditions", row["conditions"])
            put("status", status)
            put("expiresAt", minOf(row.instant("expires_at"), row.instant("end_at")).toString())
            put("night", nightView(row))
            if (staff == null && status == "ACCEPTED") put("qr", "gc-invite:" + row["qr_id"])
            if (staff != null) {
                val canManage = staff.manage || (staff.issue && row.long("creator_id") == staff.user)
                put("canRevoke", canManage && claimable)
                put("canReissue", canManage && status != "USED" && nightStillUsable(row))
                if (staff.admit && status == "CORRECTED" && isOpenForAdmission(row)) {
                    put("readmitVersion", row["visit_version"])
                }
                put(
                    "canAdmit",
                    staff.admit && claimable && isOpenForAdmission(row),
                )
            }
        }

    fun state(row: DbRow): String =
        when {
            row["revoked_at"] != null -> "REVOKED"
            corrected(row) -> "CORRECTED"
            row["admitted_at"] != null -> "USED"
            !nightStillUsable(row) || row.instant("expires_at") <= scope.now -> "EXPIRED"
            row["accepted_by"] != null -> "ACCEPTED"
            else -> "ISSUED"
        }

    fun isOpenForAdmission(row: DbRow): Boolean =
        row["revoked_at"] == null &&
            nightStillUsable(row) &&
            row.instant("expires_at") > scope.now &&
            row.instant("start_at") <= scope.now

    private fun corrected(row: DbRow): Boolean =
        row["admitted_visit_generation"]?.let { it != row["visit_generation"] } == true

    private fun nightStillUsable(row: DbRow): Boolean =
        row["night_status"] == "SCHEDULED" && row["legacy_start_at"] != null && row.instant("end_at") > scope.now

    private fun upcomingNights(): List<DbRow> =
        sql.rows(
            "$NIGHTS AND n.status='SCHEDULED' AND n.end_at>? ORDER BY n.start_at LIMIT 50",
            scope.club,
            scope.client,
            scope.now,
        )

    private fun staffRows(
        staff: GuestInvitationStaff,
        search: String?,
    ): List<DbRow> {
        val own = !staff.manage && !staff.admit
        val args = mutableListOf<Any>(scope.club)
        val query =
            buildString {
                append("$SELECT WHERE i.club_id=?")
                if (own) {
                    append(" AND i.creator_id=?")
                    args.add(staff.user)
                }
                if (search != null) {
                    append(" AND POSITION(LOWER(?) IN LOWER(i.guest_name))>0")
                    args.add(search)
                }
                append(" ORDER BY i.created_at DESC,i.id LIMIT 100")
            }
        return sql.rowsWithArguments(query, args)
    }

    private fun nightView(row: DbRow): JsonObject =
        buildJsonObject {
            put("id", row["night_id"])
            put("date", row["business_date"])
            put("title", row["title"])
            put("timezone", row["timezone"])
            put("startsAt", row.instant("start_at").toString())
            put("endsAt", row.instant("end_at").toString())
        }

    private companion object {
        const val CONTEXT =
            "n.business_date,n.start_at,n.end_at,n.timezone,n.status AS night_status,e.title," +
                "l.legacy_start_at,l.event_id"
        const val JOIN =
            "JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                "JOIN events e ON e.club_id=l.club_id AND e.id=l.event_id " +
                "JOIN client_working_night_events w ON w.club_id=n.club_id AND w.night_id=n.id AND w.event_id=e.id"
        const val NIGHTS =
            "SELECT n.id AS night_id,$CONTEXT FROM club_operational_nights n $JOIN " +
                "WHERE n.club_id=? AND n.client_id=?"
        const val VISIT =
            " FROM club_visits v WHERE v.club_id=i.club_id AND " +
                "v.night_start_utc=l.legacy_start_at AND v.user_id=i.accepted_by"
        const val SELECT =
            "SELECT i.*,$CONTEXT,(SELECT v.guest_admission_void_generation $VISIT) AS visit_generation," +
                "(SELECT v.guest_admission_version $VISIT) AS visit_version FROM guest_personal_invitations i " +
                "JOIN club_operational_nights n ON n.club_id=i.club_id AND n.id=i.night_id $JOIN"
    }
}

internal const val MAX_INVITED_NAME = 160
