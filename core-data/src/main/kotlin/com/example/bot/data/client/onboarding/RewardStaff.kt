package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

private val rewardDelegations = setOf("issue", "review", "stock", "report")
private val rewardManagers = setOf("CLUB_MANAGER", "NETWORK_MANAGER")

internal data class RewardAccess(
    val user: Long,
    val permissions: Set<String>,
) {
    operator fun contains(permission: String) = permission in permissions

    fun require(permission: String) {
        if (permission !in this) fail("not_found")
    }
}

internal fun OnboardingSession.rewardAccess(
    client: Long,
    club: Long,
): RewardAccess {
    val user = userId ?: fail("not_found")
    if (!sql.rewardsPresent) return RewardAccess(user, emptySet())
    val permissions =
        buildSet {
            if (businessOwnerRef(client, club) != null) {
                addAll(listOf("owner", "manage", "stock", "report"))
            } else if ("loyalty.manage" in guestProgramCapabilities(client, club)) {
                add("manage")
            }
            sql
                .rows(
                    "SELECT g.capability FROM ($activeManagerSourcesSql) a " +
                        "JOIN reward_grants g ON g.club_id=a.club_id AND " +
                        "g.assignment_id=a.id AND g.admission_epoch=a.admission_epoch " +
                        "WHERE a.client_id=? AND a.club_id=? AND a.user_id=?",
                    now,
                    client,
                    club,
                    user,
                ).mapNotNullTo(this) { it["capability"] }
        }
    return RewardAccess(user, permissions)
}

internal class RewardStaff(
    private val ledger: RewardLedger,
    private val at: Instant = ledger.now,
) {
    private val sql get() = ledger.sql
    private val club get() = ledger.club
    val revision: Long by lazy {
        sql.row("SELECT grants_version FROM reward_clubs WHERE club_id=?", club)?.long("grants_version") ?: 0L
    }
    private val members by lazy {
        sql
            .rows(
                "SELECT a.id,a.user_id,a.admission_epoch,a.role_code,u.display_name," +
                    "u.username,g.capability,g.grant_id " +
                    "FROM ($activeManagerSourcesSql) a JOIN users u ON u.id=a.user_id " +
                    "LEFT JOIN reward_grants g ON g.club_id=a.club_id AND " +
                    "g.assignment_id=a.id AND g.admission_epoch=a.admission_epoch " +
                    "WHERE a.client_id=? AND a.club_id=? ORDER BY a.id,g.capability",
                at,
                ledger.client,
                club,
            ).groupBy { checkNotNull(it["id"]) }
    }

    fun assignments(owner: Boolean): JsonArray =
        JsonArray(
            members.mapNotNull { (id, rows) ->
                val first = rows.first()
                val assigned = rows.mapNotNull { it["capability"] }
                if (!owner && "issue" !in assigned) return@mapNotNull null
                buildJsonObject {
                    put("id", id)
                    put("name", first["display_name"]?.ifBlank { null } ?: first["username"] ?: "Сотрудник")
                    put("role", first["role_code"])
                    if (owner) put("grants", strings(assigned)) else put("grants", strings(listOf("issue")))
                }
            },
        )

    fun checkHandlers(terms: RewardTerms) {
        val available = members.filterValues { sources -> sources.any { it["capability"] == "issue" } }
        if (available.isEmpty() || !available.keys.containsAll(terms.handlers)) fail("reward_no_handler")
    }

    fun issuer(
        actor: Long,
        offer: RewardOffer,
        exact: UUID? = null,
    ): UUID? {
        val allowed = offer.terms.handlers
        return members.entries
            .asSequence()
            .filter { allowed.isEmpty() || it.key in allowed }
            .flatMap { it.value.asSequence() }
            .filter { it.long("user_id") == actor && it["capability"] == "issue" }
            .map { it.uuid("grant_id") }
            .firstOrNull { exact == null || it == exact }
    }

    fun set(
        actor: Long,
        input: RewardAction,
    ): JsonObject {
        val assignment = input.id.rewardUuid()
        if (input.revision != revision) fail("version_conflict")
        val existing = members[input.id] ?: fail("not_found")
        val member = existing.first()
        val allowed = if (member["role_code"] in rewardManagers) rewardDelegations else setOf("issue")
        if (actor == member.long("user_id") || !allowed.containsAll(input.grants)) fail("not_found")
        val epoch = member.long("admission_epoch")
        sql.update(
            "DELETE FROM reward_grants WHERE club_id=? AND assignment_id=? AND admission_epoch<>?",
            club,
            assignment,
            epoch,
        )
        val before = existing.mapNotNull { it["capability"] }.toSet()
        val after = input.grants.toSet()
        (before - after).forEach {
            sql.update(
                "DELETE FROM reward_grants WHERE club_id=? AND assignment_id=? AND capability=?",
                club,
                assignment,
                it,
            )
        }
        (after - before).forEach {
            sql.update(
                "INSERT INTO reward_grants(club_id,assignment_id,admission_epoch," +
                    "capability,grant_id) VALUES (?,?,?,?,?)",
                club,
                assignment,
                epoch,
                it,
                UUID.randomUUID(),
            )
        }
        val changed =
            sql.update(
                "UPDATE reward_clubs SET grants_version=grants_version+1 WHERE club_id=? AND grants_version=?",
                club,
                revision,
            )
        if (changed != 1) fail("version_conflict")
        ledger.log(
            RewardLog(
                "access",
                actor,
                "Доступ сотрудника · ${ledger.memberLabel(member.long("user_id"))}",
                before.sorted().joinToString(),
                after.sorted().joinToString(),
            ),
        )
        return rewardStatus("saved")
    }
}
