package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

internal val supportPermissions = setOf("support.view", "support.reply", "support.status.manage")
internal val supportRoles = managerKinds + "CLUB_MANAGER"
internal val supportRolesSql = supportRoles.joinToString(",") { "'$it'" }

internal fun OnboardingSql.supportAccessPresent(): Boolean =
    row(
        "SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=CURRENT_SCHEMA " +
            "AND LOWER(TABLE_NAME)='client_club_support_access'",
    ) != null

internal fun OnboardingSql.clubSupportPermissions(
    club: Long,
    user: Long,
    now: Instant,
): Set<String> =
    rows(
        "SELECT DISTINCT g.permission_code FROM ($activeManagerSourcesSql) s " +
            "JOIN client_club_support_access g ON g.assignment_id=s.id " +
            "WHERE s.club_id=? AND s.user_id=? AND s.role_code IN ($supportRolesSql)",
        now,
        club,
        user,
    ).mapNotNull { it["permission_code"] }.toSet()

internal fun OnboardingSql.hasSupportTeam(
    club: Long,
    now: Instant,
): Boolean =
    rows(
        "SELECT DISTINCT s.user_id,g.permission_code FROM ($activeManagerSourcesSql) s " +
            "JOIN client_club_support_access g ON g.assignment_id=s.id " +
            "WHERE s.club_id=? AND s.role_code IN ($supportRolesSql)",
        now,
        club,
    ).groupBy { it.long("user_id") }
        .values
        .map { rows -> rows.mapNotNull { it["permission_code"] }.toSet() }
        .filter { "support.view" in it }
        .flatten()
        .containsAll(supportPermissions)

internal class ClubSupportAccess(
    private val session: OnboardingSession,
) {
    private val sql get() = session.sql

    fun permissions(assignment: UUID): List<String> =
        sql
            .rows(
                "SELECT permission_code FROM client_club_support_access WHERE assignment_id=? ORDER BY permission_code",
                assignment,
            ).mapNotNull { it["permission_code"] }

    fun change(
        client: Long,
        club: Long,
        roles: Set<String>,
        body: JsonObject,
    ) {
        body.only(listOf("action", "assignmentId", "expectedVersion", "permission", "enabled"))
        if (!sql.supportAccessPresent()) fail("not_found")
        val id = body.optionalUuid("assignmentId") ?: fail("validation_error")
        val code = body.string("permission")?.takeIf { it in supportPermissions } ?: fail("validation_error")
        val enabled =
            when (body["enabled"]) {
                JsonPrimitive(true) -> true
                JsonPrimitive(false) -> false
                else -> fail("validation_error")
            }
        val assignment =
            sql.row(
                "$activeManagerSourcesSql AND a.client_id=? AND a.club_id=? AND a.id=?",
                session.now,
                client,
                club,
                id,
            )
                ?: fail("not_found")
        val target = assignment["role_code"]
        if (target !in supportRoles || target !in roles) fail("not_found")
        if (assignment.long("user_id") == session.userId) fail("not_found")
        if (session.isBusinessOwner(client, assignment.long("user_id"))) fail("not_found")
        val wasGranted = code in permissions(id)
        changeGrant(id, code, enabled)
        if (wasGranted && !enabled && code == "support.view") {
            sql.clearStaffNoticePreference(club, assignment.long("user_id"), StaffNoticeCategory.SUPPORT)
        }
        session.audit(
            "client.club.support." + if (enabled) "grant" else "revoke",
            client,
            club,
            body.id("expectedVersion") + 1L,
            buildJsonObject {
                put("assignmentId", id.toString())
                put("permission", code)
            },
        )
    }

    fun acceptGrant(
        id: UUID,
        code: String,
    ) {
        if (code !in supportPermissions || !sql.supportAccessPresent()) fail("forbidden")
        changeGrant(id, code, true)
    }

    private fun changeGrant(
        id: UUID,
        code: String,
        enabled: Boolean,
    ) {
        val exists = code in permissions(id)
        if (enabled == exists) return
        if (enabled) {
            sql.update("INSERT INTO client_club_support_access(assignment_id,permission_code) VALUES (?,?)", id, code)
        } else {
            sql.update("DELETE FROM client_club_support_access WHERE assignment_id=? AND permission_code=?", id, code)
        }
    }
}
