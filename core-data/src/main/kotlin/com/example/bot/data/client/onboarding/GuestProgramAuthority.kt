package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.managerRoleCodes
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
    guestProgramDelegable + setOf("invitations.manage", "loyalty.manage") - "invitations.deliver"

/** Capability resolution uses the signed identity and the same scoped assignments as the club roster. */
class GuestProgramAuthority(
    private val dataSource: DataSource,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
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
                session.requireBusinessIdentity()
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
): Set<String> {
    val roles = if (sql.guestProgramPresent) managerRoleCodes(client, club) else emptySet()
    if (roles.isEmpty()) return emptySet()
    return buildSet {
        if ("CLUB_MANAGER" in roles) addAll(clubManagerCapabilities)
        if ("PROMOTER" in roles) add("invitations.issue")
        if ("ENTRANCE_MANAGER" in roles) add("invitations.checkin")
        val delegated =
            sql.rows(
                "SELECT DISTINCT g.permission_code FROM ($activeManagerSourcesSql) s " +
                    "JOIN client_club_guest_program_access g ON g.assignment_id=s.id " +
                    "WHERE s.client_id=? AND s.club_id=? AND s.user_id=?",
                now,
                client,
                club,
                userId,
            )
        addAll(delegated.mapNotNull { it["permission_code"] }.filter(guestProgramDelegable::contains))
    }
}
