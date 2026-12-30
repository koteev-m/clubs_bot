package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.contentDelegations
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
import com.example.bot.data.client.assignments.targetManagerTuple
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.time.Clock
import javax.sql.DataSource

internal val guestProgramDelegable =
    setOf(
        "music.upload",
        "music.publish",
        "invitations.issue",
        "invitations.deliver",
        "invitations.checkin",
        "visits.correct",
    )

internal val clubManagerCapabilities =
    guestProgramDelegable + setOf("invitations.manage", "loyalty.manage") + contentDelegations.keys -
        "invitations.deliver"

/** Capability resolution uses the signed identity and the same scoped assignments as the club roster. */
class GuestProgramAuthority(
    private val dataSource: DataSource,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val devices: SeasonDevices = SeasonDevices(),
    val community: SeasonCommunity? = null,
) {
    val rewards = ClubRewards(dataSource, clock, dispatcher)

    suspend fun capabilities(
        actor: OnboardingActor,
        club: Long,
    ): Set<String> = withTransaction { capabilities(it, actor, club) }

    suspend fun allowed(
        actor: OnboardingActor,
        club: Long,
        permission: String,
    ): Boolean = permission in capabilities(actor, club)

    internal fun allowed(
        sql: OnboardingSql,
        actor: OnboardingActor,
        club: Long,
        permission: String,
    ): Boolean = permission in capabilities(sql, actor, club)

    private fun capabilities(
        sql: OnboardingSql,
        actor: OnboardingActor,
        club: Long,
    ): Set<String> =
        try {
            if (sql.guestProgramPresent) {
                val session = staffSession(sql, actor)
                val client = session.requireClubGrant(club)
                sql.requireWorkingIdentity(actor, clock.instant())
                session.guestProgramCapabilities(client, club)
            } else {
                emptySet()
            }
        } catch (failure: OnboardingFailure) {
            if (failure.code !in setOf("not_found", "unauthorized", "forbidden")) throw failure
            emptySet()
        }

    internal suspend fun <T> operate(
        actor: OnboardingActor,
        club: Long,
        permission: String,
        action: OnboardingSession.(Long) -> T,
    ): T =
        withTransaction { sql ->
            if (!sql.guestProgramPresent) fail("not_found")
            val session = staffSession(sql, actor)
            val client = session.requireClubGrant(club)
            session.requireBusinessIdentity()
            if (permission !in session.guestProgramCapabilities(client, club)) fail("not_found")
            val result = session.action(client)
            session.requireBusinessIdentity()
            if (permission !in session.guestProgramCapabilities(client, club)) fail("not_found")
            result
        }

    suspend fun season(
        actor: OnboardingActor,
        club: Long,
        command: SeasonCommand? = null,
        station: StationCommand? = null,
    ): kotlinx.serialization.json.JsonObject =
        withTransaction { sql ->
            val session = staffSession(sql, actor)
            val client = session.requireClubGrant(club)

            fun authorize() {
                session.requireBusinessIdentity()
                if (session.businessOwnerRef(client, club) == null &&
                    "loyalty.manage" !in session.guestProgramCapabilities(client, club)
                ) {
                    fail("not_found")
                }
            }
            authorize()
            val store = SeasonStore(sql, club, session.now, devices)
            val author = checkNotNull(session.userId)
            val result =
                if (station != null) {
                    store.stations.run(author, station)
                } else {
                    store.manage(author, command)
                }
            authorize()
            if (station == null && session.businessOwnerRef(client, club) != null) {
                val mode = if (community == null) "OFF" else "LOCAL"
                kotlinx.serialization.json.JsonObject(
                    result + ("community" to kotlinx.serialization.json.JsonPrimitive(mode)),
                )
            } else {
                result
            }
        }

    private fun staffSession(
        sql: OnboardingSql,
        actor: OnboardingActor,
    ): OnboardingSession {
        val user = sql.row("SELECT id FROM users WHERE telegram_user_id=?", actor.telegramUserId) ?: fail("not_found")
        return OnboardingSession(sql, actor, user.long("id"), null, clock)
    }

    private suspend fun <T> withTransaction(action: (OnboardingSql) -> T): T =
        withContext(dispatcher) {
            dataSource.connection.use { connection ->
                connection.autoCommit = false
                try {
                    val result = action(OnboardingSql(connection))
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}

internal fun OnboardingSession.guestProgramCapabilities(
    client: Long,
    club: Long,
    user: Long? = userId,
): Set<String> {
    val interactiveLegacy = user == userId && !targetManagerTuple(client, club)
    if (!sql.guestProgramPresent || user == null || interactiveLegacy) return emptySet()
    val sources = managerSources(client, club, user)
    val roles = sources.map { it["role_code"] }.toSet()
    return buildSet {
        if ("CLUB_MANAGER" in roles) addAll(clubManagerCapabilities)
        if ("PROMOTER" in roles) add("invitations.issue")
        if (sources.any { managerFeature(it, WORK_ENTRANCE) }) add("invitations.checkin")
        sources.filter { it["role_code"] in managerKinds }.forEach { source ->
            addAll(
                liveManagerDelegations(
                    source,
                ).mapNotNull { it["permission_code"] }.filter(contentDelegations::containsKey),
            )
        }
        addAll(liveGuestProgramGrants(client, club, user))
    }
}

internal fun OnboardingSession.liveGuestProgramGrants(
    client: Long,
    club: Long,
    user: Long,
    assignment: java.util.UUID? = null,
): Set<String> {
    val traced = sql.contentDelegationPresent
    val select = if (traced) ",g.issuer_assignment_id,a.user_id AS issuer_user_id" else ""
    val join = if (traced) " LEFT JOIN client_role_assignments a ON a.id=g.issuer_assignment_id" else ""
    val filter = if (assignment == null) "" else " AND s.id=?"
    val values = listOfNotNull(now, client, club, user, assignment)
    val grants =
        sql.rowsWithArguments(
            "SELECT g.permission_code$select FROM ($activeManagerSourcesSql) s " +
                "JOIN client_club_guest_program_access g ON g.assignment_id=s.id$join " +
                "WHERE s.client_id=? AND s.club_id=? AND s.user_id=?$filter",
            values,
        )
    return grants
        .filter { grant ->
            grant["issuer_assignment_id"] == null ||
                grant["issuer_user_id"]?.toLong()?.let { issuer ->
                    managerSources(client, club, issuer).any {
                        it["id"] == grant["issuer_assignment_id"] &&
                            it["role_code"] == "CLUB_MANAGER" &&
                            MANAGE_OPERATIONS_TEAM in managerSourcePermissions(it)
                    }
                } == true
        }.mapNotNull { it["permission_code"]?.takeIf(guestProgramDelegable::contains) }
        .toSet()
}
