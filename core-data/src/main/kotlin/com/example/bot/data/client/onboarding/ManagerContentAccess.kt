package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.contentDelegations
import com.example.bot.data.client.assignments.floorOperations
import com.example.bot.data.client.assignments.issuerPermissions
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerDelegationPolicies
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
import com.example.bot.data.client.assignments.personalDelegations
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
                    it["role_code"] == "CLUB_MANAGER" &&
                    MANAGE_OPERATIONS_TEAM in session.managerSourcePermissions(it)
            } ?: return emptySet()
        return allowedFor(issuer)
    }

    fun allowedFor(issuer: DbRow): Set<String> {
        val permissions = session.managerSourcePermissions(issuer)
        val personal =
            if (session.sql.managerProfilesPresent) {
                floorOptions + supportPermissions +
                    personalDelegations.keys
            } else {
                emptySet()
            }
        return (managerDelegationPolicies + contentDelegations)
            .values
            .filter { permissions.containsAll(it.issuerPermissions()) }
            .map { it.permission }
            .toSet() + guestProgramDelegable + personal
    }

    fun recipient(
        client: Long,
        club: Long,
        body: JsonObject,
    ): DbRow {
        val assignment = body.optionalUuid("assignmentId") ?: fail("validation_error")
        return writer.list(client, club).singleOrNull {
            it["id"] == assignment.toString() &&
                it["role_code"] in managerKinds &&
                writer.canRevoke(client, it)
        } ?: fail("not_found")
    }

    fun view(
        client: Long,
        club: Long,
        row: DbRow,
    ): JsonArray? {
        val allowed = options(client, club)
        val canEdit = row["role_code"] in managerKinds && writer.canRevoke(client, row)
        if (!canEdit || allowed.isEmpty()) return null
        val current = enabled(row)
        return JsonArray(
            allowed.map { code ->
                buildJsonObject {
                    put("permission", code)
                    put("enabled", code in current)
                }
            },
        )
    }

    private fun enabled(row: DbRow): Set<String> =
        session.liveManagerDelegations(row).mapNotNull { it["permission_code"] }.toSet() +
            guestGrants.permissions(row) + session.floorActions(row) +
            ClubSupportAccess(session).permissions(java.util.UUID.fromString(row["id"]))

    fun change(
        client: Long,
        club: Long,
        body: JsonObject,
    ) {
        body.only(
            listOf(
                "action",
                "expectedVersion",
                "assignmentId",
                "expectedAssignmentVersion",
                "changes",
                "confirmed",
                "positionTitle",
                "managerSources",
            ),
        )
        if (body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val row = recipient(client, club, body)
        if (body.id("expectedAssignmentVersion") != row.long("version")) fail("version_conflict")
        val changes = requestedChanges(client, club, body)
        val sources = writer.directionSources(row, body)
        val user = row.long("user_id")
        session.pruneManagerDependencies(client, club, user)
        val current = sources.associateWith(::enabled)
        val selection = current.values.flatten().toMutableSet()
        for ((code, grant) in changes) {
            if (grant) selection.add(code) else selection.remove(code)
        }
        validateManagerActions(selection)
        val edits = distribute(sources, current, changes)
        for ((target, delta) in edits) {
            val command =
                JsonObject(
                    body +
                        mapOf(
                            "assignmentId" to JsonPrimitive(target["id"]),
                            "expectedAssignmentVersion" to JsonPrimitive(target["version"]),
                        ),
                )
            changeSource(client, club, target, command, delta, SEAT_TABLE in selection)
        }
        session.pruneManagerDependencies(client, club, user)
    }

    // Revoke all contributing sources. Never copy an unchanged grant to another appointment.
    private fun distribute(
        sources: List<DbRow>,
        current: Map<DbRow, Set<String>>,
        changes: List<Pair<String, Boolean>>,
    ): Map<DbRow, List<Pair<String, Boolean>>> {
        val primary = sources.first()
        val desk = sources.firstOrNull { READ_NIGHT_DESK in current.getValue(it) } ?: primary
        val money = sources.firstOrNull { READ_TABLE_MONEY in current.getValue(it) } ?: desk
        val finance = sources.firstOrNull { MANAGE_FINANCIAL_SHIFT in current.getValue(it) } ?: primary
        val result = sources.associateWith { mutableListOf<Pair<String, Boolean>>() }
        for ((code, grant) in changes) {
            val owners = sources.filter { code in current.getValue(it) }
            if (!grant) {
                owners.forEach { result.getValue(it).add(code to false) }
            } else if (owners.isEmpty()) {
                val target =
                    when (code) {
                        CLOSE_FINANCIAL_SHIFT -> finance
                        RECORD_TABLE_DEPOSIT, RECORD_TABLE_TOP_UP -> money
                        in floorOperations -> desk
                        else -> primary
                    }
                result.getValue(target).add(code to true)
            }
        }
        return result
    }

    private fun changeSource(
        client: Long,
        club: Long,
        row: DbRow,
        body: JsonObject,
        changes: List<Pair<String, Boolean>>,
        sharedSeat: Boolean,
    ) {
        if ("positionTitle" in body || changes.any { it.first in floorOptions }) {
            val selected = session.floorActions(row).toMutableSet()
            for ((code, grant) in changes.filter { it.first in floorOptions }) {
                if (grant) selected.add(code) else selected.remove(code)
            }
            val title = if ("positionTitle" in body) body.positionTitle() else row["manager_title"].orEmpty()
            ManagerAccessProfile(session).write(row, title, selected, sharedSeat = sharedSeat)
        }
        for ((code, grant) in changes.filterNot { it.first in floorOptions }) {
            apply(client, club, row, body, code, grant)
        }
    }

    fun requestedChanges(
        client: Long,
        club: Long,
        body: JsonObject,
    ): List<Pair<String, Boolean>> {
        val allowed = options(client, club)
        if (allowed.isEmpty()) fail("not_found")
        val entries = body["changes"] as? JsonArray ?: fail("validation_error")
        if ("positionTitle" in body && !session.sql.managerProfilesPresent) fail("forbidden")
        if ((entries.isEmpty() && "positionTitle" !in body) || entries.size > allowed.size) fail("validation_error")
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
        if (code in guestProgramDelegable || code in supportPermissions) {
            val grant = shared.filterKeys { it == "expectedVersion" || it == "assignmentId" }
            val change =
                JsonObject(
                    grant + mapOf("permission" to JsonPrimitive(code), "enabled" to JsonPrimitive(enabled)),
                )
            val roles = managerKinds
            if (code in supportPermissions) {
                ClubSupportAccess(session).change(client, club, roles, change)
            } else {
                guestGrants.change(client, club, roles, change)
            }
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
