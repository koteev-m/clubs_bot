package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.managerRoleCodes
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal class ClubGuestProgramGrants(
    private val session: OnboardingSession,
) {
    private val sql get() = session.sql

    fun canManage(
        client: Long,
        club: Long,
    ): Boolean = sql.guestProgramPresent && "CLUB_MANAGER" in session.managerRoleCodes(client, club)

    fun permissions(assignment: UUID): List<String> =
        sql
            .rows(
                "SELECT permission_code FROM client_club_guest_program_access " +
                    "WHERE assignment_id=? ORDER BY permission_code",
                assignment,
            ).mapNotNull { it["permission_code"] }

    fun change(
        client: Long,
        club: Long,
        roles: Set<String>,
        body: JsonObject,
    ) {
        body.only(listOf("action", "assignmentId", "expectedVersion", "permission", "enabled"))
        if (!canManage(client, club)) fail("not_found")
        val id = body.optionalUuid("assignmentId") ?: fail("validation_error")
        val code = body.string("permission")?.takeIf(guestProgramDelegable::contains) ?: fail("validation_error")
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
            ) ?: fail("not_found")
        if (assignment["role_code"] !in roles || assignment.long("user_id") == session.userId) fail("not_found")
        val exists = code in permissions(id)
        if (enabled == exists) return
        if (enabled) {
            sql.update(
                "INSERT INTO client_club_guest_program_access(assignment_id,permission_code) VALUES (?,?)",
                id,
                code,
            )
        } else {
            sql.update(
                "DELETE FROM client_club_guest_program_access WHERE assignment_id=? AND permission_code=?",
                id,
                code,
            )
        }
        session.audit(
            if (enabled) "client.club.guest_program.grant" else "client.club.guest_program.revoke",
            client,
            club,
            body.id("expectedVersion") + 1,
            buildJsonObject {
                put("assignmentId", id.toString())
                put("permission", code)
            },
        )
    }
}
