package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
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
    ): Boolean = sql.guestProgramPresent && issuer(client, club) != null

    private fun issuer(
        client: Long,
        club: Long,
    ): UUID? =
        session
            .managerSources(client, club)
            .singleOrNull {
                it["role_code"] == "CLUB_MANAGER" && MANAGE_OPERATIONS_TEAM in session.managerSourcePermissions(it)
            }?.get("id")
            ?.let(UUID::fromString)

    fun permissions(row: DbRow): List<String> =
        session
            .liveGuestProgramGrants(
                row.long("client_id"),
                row.long("club_id"),
                row.long("user_id"),
                UUID.fromString(row["id"]),
            ).sorted()

    fun change(
        client: Long,
        club: Long,
        roles: Set<String>,
        body: JsonObject,
    ) {
        body.only(listOf("action", "assignmentId", "expectedVersion", "permission", "enabled"))
        val issuerId = if (sql.guestProgramPresent) issuer(client, club) else null
        if (issuerId == null) fail("not_found")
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
        val exists =
            sql.row(
                "SELECT permission_code FROM client_club_guest_program_access " +
                    "WHERE assignment_id=? AND permission_code=?",
                id,
                code,
            ) != null
        if (enabled) {
            if (code in permissions(assignment)) return
            grant(id, code, issuerId, exists)
        } else {
            if (!exists) return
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

    fun acceptGrant(
        id: UUID,
        code: String,
        issuer: UUID,
    ) {
        if (code !in guestProgramDelegable || !sql.contentDelegationPresent) fail("forbidden")
        grant(id, code, issuer, exists = false)
    }

    private fun grant(
        id: UUID,
        code: String,
        issuer: UUID,
        exists: Boolean,
    ) {
        if (!sql.contentDelegationPresent) {
            sql.update(
                "INSERT INTO client_club_guest_program_access(assignment_id,permission_code) VALUES (?,?)",
                id,
                code,
            )
        } else if (exists) {
            sql.update(
                "UPDATE client_club_guest_program_access SET issuer_assignment_id=? " +
                    "WHERE assignment_id=? AND permission_code=?",
                issuer,
                id,
                code,
            )
        } else {
            sql.update(
                "INSERT INTO client_club_guest_program_access(assignment_id,permission_code,issuer_assignment_id) " +
                    "VALUES (?,?,?)",
                id,
                code,
                issuer,
            )
        }
    }
}
