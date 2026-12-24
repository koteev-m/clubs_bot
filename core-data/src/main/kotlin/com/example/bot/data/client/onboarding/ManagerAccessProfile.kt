package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.StaffRole
import com.example.bot.data.client.assignments.flexibleManager
import com.example.bot.data.client.assignments.floorOperations
import com.example.bot.data.client.assignments.loadManagerSources
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSourceRef
import com.example.bot.data.client.assignments.managerSources
import com.example.bot.data.client.assignments.pinnedManagerPolicy
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal const val RECEIVE_TASKS = "client.club.tasks.receive"
internal const val MANAGE_NOTICES = "client.club.notices.personal"
internal const val WORK_ENTRANCE = "client.club.entrance.work"
internal const val CLOSE_FINANCIAL_SHIFT = "client.club.finance.shift.close"
internal val managerKinds = setOf("FLOOR_MANAGER", "ENTRANCE_MANAGER", "FINANCE_MANAGER")
internal val floorOptions =
    floorOperations + setOf(RECEIVE_TASKS, MANAGE_NOTICES, WORK_ENTRANCE, MANAGE_FINANCIAL_SHIFT, CLOSE_FINANCIAL_SHIFT)

private val registeredDirections = setOf(WORK_ENTRANCE, MANAGE_FINANCIAL_SHIFT, CLOSE_FINANCIAL_SHIFT)

internal fun historicalActions(role: String?): Set<String> {
    val team = setOf(RECEIVE_TASKS, MANAGE_NOTICES)
    return when (role) {
        "FLOOR_MANAGER" -> team + floorOperations
        "ENTRANCE_MANAGER" -> team + WORK_ENTRANCE
        "FINANCE_MANAGER" -> team + setOf(MANAGE_FINANCIAL_SHIFT, CLOSE_FINANCIAL_SHIFT)
        else -> emptySet()
    }
}

private const val TITLE_LIMIT = 80

internal fun JsonObject.positionTitle(): String =
    text("positionTitle", TITLE_LIMIT).also { title ->
        if (title.any { it.isISOControl() || it.category == CharCategory.FORMAT || it in "\u2028\u2029" }) {
            fail("validation_error")
        }
    }

internal fun DbRow.invitedActions(): Set<String>? =
    this["manager_actions"]?.let {
        parseActions(
            Json.parseToJsonElement(it) as? JsonArray ?: fail("invalid_transition"),
        )
    }

private fun parseActions(items: JsonArray): Set<String> =
    items
        .map { (it as? JsonPrimitive)?.takeIf(JsonPrimitive::isString)?.content ?: fail("validation_error") }
        .toSet()
        .also { if (it.size != items.size) fail("validation_error") }

internal fun validateManagerActions(
    actions: Set<String>,
    sharedSeat: Boolean = false,
) {
    if (CLOSE_FINANCIAL_SHIFT in actions && MANAGE_FINANCIAL_SHIFT !in actions) fail("validation_error")
    val desk = actions.intersect(floorOperations)
    if (desk.isNotEmpty() && READ_NIGHT_DESK !in desk) fail("validation_error")
    if (RECORD_TABLE_DEPOSIT in desk && SEAT_TABLE !in desk && !sharedSeat) fail("validation_error")
    if ((RECORD_TABLE_DEPOSIT in desk || RECORD_TABLE_TOP_UP in desk) && READ_TABLE_MONEY !in desk) {
        fail("validation_error")
    }
}

// A legacy appointment may supply seating while another supplies the payment permissions.
// Never copy seating to the latter. Losing the last live seat grant fences the deposit immediately.
internal fun OnboardingSession.floorActions(row: DbRow): Set<String> {
    val actions = storedActions(row)
    if (RECORD_TABLE_DEPOSIT !in actions || SEAT_TABLE in actions) return actions
    val siblings = loadManagerSources(row.long("client_id"), row.long("club_id"), row.long("user_id"))
    return if (siblings.any { SEAT_TABLE in storedActions(it) }) actions else actions - RECORD_TABLE_DEPOSIT
}

private fun OnboardingSession.storedActions(row: DbRow): Set<String> {
    if (row["role_code"] !in managerKinds) return emptySet()
    val legacy = row.long("policy_version") == 1L
    val stored =
        if ("manager_actions" in row) {
            row.invitedActions()
        } else if (sql.managerProfilesPresent) {
            sql
                .row(
                    "SELECT manager_actions FROM client_role_assignments " +
                        "WHERE id=? AND client_id=? AND club_id=? AND user_id=?",
                    UUID.fromString(row["id"]),
                    row.long("client_id"),
                    row.long("club_id"),
                    row.long("user_id"),
                )?.invitedActions()
        } else {
            null
        }
    val actions = stored ?: if (legacy) historicalActions(row["role_code"]) else emptySet()
    if (!floorOptions.containsAll(actions)) fail("invalid_transition")
    validateManagerActions(actions, sharedSeat = true)
    val required = if (stored == null) floorOperations else floorOperations + registeredDirections
    return if (sql.registeredFloorActions.containsAll(actions.intersect(required))) actions else emptySet()
}

internal fun OnboardingSession.managerFeature(
    row: DbRow,
    feature: String,
): Boolean =
    if (row["role_code"] in managerKinds) {
        feature in floorActions(row)
    } else {
        feature == RECEIVE_TASKS || feature == MANAGE_NOTICES
    }

/** The proposal belongs to the invitation. Neither the claimant nor a title can supply authority. */
internal class ManagerAccessProfile(
    private val session: OnboardingSession,
) {
    private val sql get() = session.sql

    fun proposal(
        body: JsonObject,
        role: StaffRole,
        client: Long,
        club: Long,
    ): Set<String>? {
        if ("managerActions" !in body && "positionTitle" !in body) return null
        if (role != StaffRole.FLOOR_MANAGER || !sql.managerProfilesPresent) fail("forbidden")
        val actions = parseActions(body["managerActions"] as? JsonArray ?: fail("validation_error"))
        val options = ManagerContentAccess(session).options(client, club)
        if (options.isEmpty() || !options.containsAll(actions)) fail("forbidden")
        validateManagerActions(actions)
        return actions
    }

    fun accept(
        invitation: DbRow,
        id: UUID,
    ) {
        val actions = invitation.invitedActions() ?: fail("invalid_transition")
        val client = invitation.long("client_id")
        val club = invitation.long("club_id")
        val issuer =
            session.managerSources(client, club, invitation.long("inviter_user_id")).singleOrNull {
                it.managerSourceRef() == invitation["issuer_ref"] &&
                    it["role_code"] == "CLUB_MANAGER" &&
                    MANAGE_OPERATIONS_TEAM in session.managerSourcePermissions(it)
            } ?: fail("forbidden")
        val recipient =
            session.managerSources(client, club).singleOrNull { it["id"] == id.toString() }
                ?: fail("invalid_transition")
        if (pinnedManagerPolicy(recipient) != flexibleManager ||
            issuer["user_id"] == recipient["user_id"]
        ) {
            fail("forbidden")
        }
        if (!ManagerContentAccess(session).allowedFor(issuer).containsAll(actions)) fail("forbidden")
        write(recipient, invitation["manager_title"].orEmpty(), actions.intersect(floorOptions), invitation)
        for (code in actions - floorOptions) {
            when (code) {
                in guestProgramDelegable ->
                    ClubGuestProgramGrants(
                        session,
                    ).acceptGrant(id, code, UUID.fromString(issuer["id"]))
                in supportPermissions -> ClubSupportAccess(session).acceptGrant(id, code)
                else -> ManagerDelegations(session).grant(recipient, issuer, code)
            }
        }
    }

    fun write(
        row: DbRow,
        title: String,
        actions: Set<String>,
        invitation: DbRow? = null,
        sharedSeat: Boolean = false,
    ) {
        validateManagerActions(actions, sharedSeat)
        if (row["role_code"] !in managerKinds || !sql.managerProfilesPresent) fail("forbidden")
        if (!floorOptions.containsAll(actions) ||
            !sql.registeredFloorActions.containsAll(actions.intersect(floorOperations + registeredDirections))
        ) {
            fail("forbidden")
        }
        val client = row.long("client_id")
        val club = row.long("club_id")
        val user = row.long("user_id")
        val codes = strings(actions.sorted())
        if (sql.update(
                "UPDATE client_role_assignments SET manager_title=?,manager_actions=?,updated_at=? " +
                    "WHERE id=? AND client_id=? AND club_id=? AND user_id=? AND role_code=? " +
                    "AND version=? AND status='ACTIVE'",
                title,
                codes.toString(),
                session.now,
                UUID.fromString(row["id"]),
                client,
                club,
                user,
                row["role_code"],
                row.long("version"),
            ) != 1
        ) {
            fail("version_conflict")
        }
        if (sql.update(
                "UPDATE client_club_access_state SET version=version+1,updated_at=? WHERE client_id=? AND club_id=? " +
                    "AND user_id=? AND admission_epoch=? AND status='ACTIVE' AND mode='TARGET'",
                session.now,
                client,
                club,
                user,
                row.long("admission_epoch"),
            ) != 1
        ) {
            fail("version_conflict")
        }
        session.audit(
            "client.manager.profile.set",
            client,
            club,
            row.long("version"),
            buildJsonObject {
                put("assignmentId", row["id"])
                put("actions", invitation?.invitedActions()?.let { strings(it.sorted()) } ?: codes)
                if (invitation != null) {
                    put("invitationId", invitation["id"])
                    put("issuerUserId", invitation["inviter_user_id"])
                    put("issuerSource", invitation["issuer_ref"])
                }
            },
        )
    }
}
