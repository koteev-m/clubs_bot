package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.loadManagerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private val taskHierarchy =
    mapOf(
        "BUSINESS_OWNER" to setOf("NETWORK_MANAGER", "CLUB_MANAGER"),
        "NETWORK_MANAGER" to setOf("CLUB_MANAGER"),
        "CLUB_MANAGER" to setOf("FLOOR_MANAGER", "ENTRANCE_MANAGER", "FINANCE_MANAGER", "PROMOTER"),
    )

internal fun isTaskRecipient(role: String?): Boolean = taskHierarchy.values.any { role in it }

internal data class ClubTaskAssignment(
    val actor: Long,
    val role: String,
    val source: String,
) {
    fun canAssign(target: ClubTaskAssignment): Boolean =
        target.actor != actor && target.role in taskHierarchy[role].orEmpty()
}

internal class ClubTaskAuthority(
    private val session: OnboardingSession,
    private val club: Long,
) {
    internal val user = session.userId ?: fail("not_found")
    internal val client: Long
    internal val assignments: List<ClubTaskAssignment>
    internal val canCreate: Boolean get() = assignments.any { it.role in taskHierarchy }

    init {
        session.requireBusinessIdentity()
        client = session.requireClubGrant(club)
        assignments = sources(user)
    }

    fun sources(id: Long): List<ClubTaskAssignment> =
        buildList {
            session.businessOwnerRef(client, club, id)?.let { add(ClubTaskAssignment(id, "BUSINESS_OWNER", it)) }
            addAll(
                session
                    .loadManagerSources(client, club, id)
                    .filter {
                        session.managerFeature(it, RECEIVE_TASKS)
                    }.map { it.taskAssignment() },
            )
        }

    fun recipients(
        issuers: List<ClubTaskAssignment>,
        exclude: Set<Long> = emptySet(),
    ): JsonArray =
        JsonArray(
            if (issuers.none { it.role in taskHierarchy }) {
                emptyList()
            } else {
                session.sql
                    .rows(
                        "$activeManagerSourcesSql AND a.client_id=? AND a.club_id=? ORDER BY a.id",
                        session.now,
                        client,
                        club,
                    ).filter { session.managerFeature(it, RECEIVE_TASKS) }
                    .map { it.taskAssignment() }
                    .filter { it.actor !in exclude && issuers.any { issuer -> issuer.canAssign(it) } }
                    .distinctBy { it.actor to it.role }
                    .map { target ->
                        buildJsonObject {
                            put("id", target.actor.toString())
                            put("role", target.role)
                            put("name", name(target.actor))
                        }
                    }
            },
        )

    fun name(id: Long): String =
        session.sql.row("SELECT display_name,username FROM users WHERE id=?", id)?.let {
            it["display_name"]?.takeIf(String::isNotBlank) ?: it["username"]?.takeIf(String::isNotBlank)
        } ?: "Сотрудник"

    fun author(task: DbRow): Boolean =
        task.long("author_id") == user && assignments.any { it.source == task["author_source"] }

    fun assignee(task: DbRow): ClubTaskAssignment? =
        assignments.firstOrNull { task.long("assignee_id") == user && it.source == task["assignee_source"] }

    fun pending(): Int =
        session.sql
            .rows(
                "SELECT assignee_source FROM club_staff_tasks WHERE club_id=? AND assignee_id=? AND status='PENDING'",
                club,
                user,
            ).count { row -> assignments.any { it.source == row["assignee_source"] } }
}

internal fun OnboardingSql.staffTasksPresent(): Boolean =
    row(
        "SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=CURRENT_SCHEMA " +
            "AND LOWER(TABLE_NAME)='club_staff_tasks'",
    ) != null

internal fun DbRow.taskAssignment() =
    ClubTaskAssignment(long("user_id"), checkNotNull(this["role_code"]), "assignment:" + checkNotNull(this["id"]))

internal fun OnboardingSession.staffTaskProfile(
    club: Long,
    profile: JsonObject,
): JsonObject =
    if (profile.string("businessRole") != null && sql.staffTasksPresent()) {
        val tasks = ClubTaskAuthority(this, club)
        if (tasks.assignments.isEmpty()) {
            profile
        } else {
            JsonObject(profile + ("staffTaskPendingCount" to JsonPrimitive(tasks.pending())))
        }
    } else {
        profile
    }
