package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.StaffRole
import com.example.bot.data.client.assignments.contentDelegations
import com.example.bot.data.client.assignments.issuerPermissions
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerDelegationPolicies
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Applies explicit changes through the existing source writers inside one roster command. */
internal class ManagerContentAccess(
    private val session: OnboardingSession,
) {
    private val writer = ManagerAssignmentWriter(session)
    private val delegations = ManagerDelegations(session)
    private val guestGrants = ClubGuestProgramGrants(session)

    fun options(
        client: Long,
        club: Long,
    ): Set<String> {
        val issuer =
            session.managerSources(client, club).singleOrNull {
                session.sql.contentDelegationPresent &&
                    it["role_code"] == StaffRole.CLUB_MANAGER.name &&
                    MANAGE_OPERATIONS_TEAM in session.managerSourcePermissions(it)
            } ?: return emptySet()
        val permissions = session.managerSourcePermissions(issuer)
        return (managerDelegationPolicies + contentDelegations)
            .values
            .filter { permissions.containsAll(it.issuerPermissions()) }
            .map { it.permission }
            .toSet() + guestProgramDelegable
    }

    fun recipient(
        client: Long,
        club: Long,
        body: JsonObject,
    ): DbRow {
        val assignment = body.optionalUuid("assignmentId") ?: fail("validation_error")
        return writer.list(client, club).singleOrNull {
            it["id"] == assignment.toString() &&
                it["role_code"] == StaffRole.FLOOR_MANAGER.name &&
                writer.canRevoke(client, it)
        } ?: fail("not_found")
    }

    fun view(
        client: Long,
        club: Long,
        row: DbRow,
    ): JsonArray? {
        val allowed = options(client, club)
        val canEdit = row["role_code"] == StaffRole.FLOOR_MANAGER.name && writer.canRevoke(client, row)
        if (!canEdit || allowed.isEmpty()) return null
        val current =
            session.liveManagerDelegations(row).mapNotNull { it["permission_code"] }.toSet() +
                guestGrants.permissions(row)
        return JsonArray(
            allowed.map { code ->
                buildJsonObject {
                    put("permission", code)
                    put("enabled", code in current)
                }
            },
        )
    }

    fun change(
        client: Long,
        club: Long,
        body: JsonObject,
    ) {
        body.only(
            listOf("action", "expectedVersion", "assignmentId", "expectedAssignmentVersion", "changes", "confirmed"),
        )
        if (body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val row = recipient(client, club, body)
        if (body.id("expectedAssignmentVersion") != row.long("version")) fail("version_conflict")
        val changes = requestedChanges(client, club, body)
        for ((code, enabled) in changes) apply(client, club, row, body, code, enabled)
    }

    fun requestedChanges(
        client: Long,
        club: Long,
        body: JsonObject,
    ): List<Pair<String, Boolean>> {
        val allowed = options(client, club)
        if (allowed.isEmpty()) fail("not_found")
        val entries = body["changes"] as? JsonArray ?: fail("validation_error")
        if (entries.isEmpty() || entries.size > allowed.size) fail("validation_error")
        val changes =
            entries.map { entry ->
                val item = entry as? JsonObject ?: fail("validation_error")
                item.only(listOf("permission", "enabled"))
                val code = item.string("permission") ?: fail("validation_error")
                if (code !in allowed) fail("forbidden")
                val enabled =
                    when (item["enabled"]) {
                        JsonPrimitive(true) -> true
                        JsonPrimitive(false) -> false
                        else -> fail("validation_error")
                    }
                code to enabled
            }
        if (changes.map { it.first }.toSet().size != changes.size) fail("validation_error")
        return changes
    }

    private fun apply(
        client: Long,
        club: Long,
        row: DbRow,
        body: JsonObject,
        code: String,
        enabled: Boolean,
    ) {
        val shared =
            body.filterKeys {
                it in
                    setOf("expectedVersion", "assignmentId", "expectedAssignmentVersion", "confirmed")
            }
        if (code in guestProgramDelegable) {
            val grant = shared.filterKeys { it == "expectedVersion" || it == "assignmentId" }
            guestGrants.change(
                client,
                club,
                setOf(StaffRole.FLOOR_MANAGER.name),
                JsonObject(
                    grant +
                        mapOf(
                            "action" to JsonPrimitive("guest_program_access"),
                            "permission" to JsonPrimitive(code),
                            "enabled" to JsonPrimitive(enabled),
                        ),
                ),
            )
            return
        }
        val prior = session.liveManagerDelegations(row).singleOrNull { it["permission_code"] == code }
        if (enabled && prior == null) {
            delegations.issue(
                client,
                club,
                JsonObject(
                    shared +
                        mapOf(
                            "action" to JsonPrimitive("delegate"),
                            "permission" to JsonPrimitive(code),
                        ),
                ),
            )
        } else if (!enabled && prior != null) {
            delegations.revoke(
                client,
                club,
                JsonObject(
                    shared +
                        mapOf(
                            "action" to JsonPrimitive("revoke_delegation"),
                            "delegationId" to JsonPrimitive(prior["id"]),
                            "expectedDelegationVersion" to JsonPrimitive(prior["version"]),
                        ),
                ),
            )
        }
    }
}
