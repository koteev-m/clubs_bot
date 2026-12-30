package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.sql.SQLException
import java.time.Clock
import java.time.DateTimeException
import java.time.ZoneId
import javax.sql.DataSource

private fun OnboardingSql.rewardFence(club: Long) =
    row("SELECT club_id FROM reward_clubs WHERE club_id=?" + updateLock(), club) != null

private fun OnboardingSql.workingClub(club: Long): DbRow? =
    row(
        "SELECT c.timezone,w.client_id FROM clubs c JOIN client_working_clubs w ON w.club_id=c.id " +
            "JOIN clients a ON a.id=w.client_id WHERE c.id=? AND c.is_active=FALSE " +
            "AND a.is_active=TRUE AND a.archived_at IS NULL",
        club,
    )

private fun OnboardingSql.openLedger(
    club: Long,
    client: Long,
    clock: Clock,
): RewardLedger {
    val record = workingClub(club)?.takeIf { it.long("client_id") == client } ?: fail("not_found")
    return RewardLedger(this, club, client, ZoneId.of(record["timezone"]), clock.instant())
}

/** Separate from booking locks and admission. All processing is local to this database. */
class ClubRewards internal constructor(
    private val data: DataSource,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) {
    suspend fun studio(
        actor: OnboardingActor,
        club: Long,
        command: RewardAction? = null,
    ): JsonObject =
        transact(actor, club, command) { ledger, access ->
            if (command == null) RewardViews(ledger).team(access) else ledger.command(access, command)
        }

    suspend fun report(
        actor: OnboardingActor,
        club: Long,
        query: RewardReportQuery,
    ): JsonObject =
        transact(actor, club) { ledger, access ->
            access.require("report")
            RewardReport(ledger, query).read()
        }

    private fun openOffice(block: (OnboardingSql) -> JsonObject?): JsonObject {
        val result = data.onboardingTransaction(false, block = block)
        if (result != null) return result
        // Only a concurrent first opening returns null, before any mutation or command.
        // The empty transaction has released the client lock. Start again in the usual order.
        return data.onboardingTransaction(false, block = block) ?: fail("version_conflict")
    }

    private suspend fun transact(
        actor: OnboardingActor,
        club: Long,
        command: RewardAction? = null,
        action: (RewardLedger, RewardAccess) -> JsonObject,
    ): JsonObject =
        withContext(dispatcher) {
            val context = currentCoroutineContext()
            openOffice { sql ->
                context.ensureActive()
                if (!sql.rewardsPresent) fail("not_found")
                val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                val session = OnboardingSession(sql, actor, user, null, clock)
                val client = session.requireClubGrant(club, lockClient = false)
                sql.requireWorkingIdentity(actor, clock.instant())
                if (session.rewardAccess(client, club).permissions.isEmpty()) fail("not_found")
                if (!sql.rewardFence(club)) {
                    // First insert checks the club FK. Match check-in's client -> club order.
                    if (session.requireClubGrant(club) != client) fail("not_found")
                    session.rewardAccess(client, club).require("manage")
                    // Never wait for an existing reward row while holding the client lock.
                    val opened = sql.row("SELECT club_id FROM reward_clubs WHERE club_id=?", club)
                    if (opened != null) return@openOffice null
                    sql.update("INSERT INTO reward_clubs(club_id) VALUES (?)", club)
                }
                val ledger = sql.openLedger(club, client, clock)
                ledger.refresh()
                // Same order as admission corrections: the short client authority fence
                // must precede locking any visit. No bulk replay occurs under that fence.
                if (command != null) {
                    if (session.requireClubGrant(club) != client) fail("not_found")
                    ledger.recheckStaff(clock.instant())
                }
                val access = session.rewardAccess(client, club)
                if (access.permissions.isEmpty()) fail("not_found")
                val response = action(ledger, access)
                // Recheck the live assignment under the management lock. Computation never holds up check-in.
                if (session.requireClubGrant(club) != client) fail("not_found")
                sql.requireWorkingIdentity(actor, clock.instant(), lock = true, afterLock = clock::instant)
                if (session.rewardAccess(client, club) != access) fail("not_found")
                ledger.beforeCommit(clock.instant())
                context.ensureActive()
                response
            }
        }

    private fun RewardLedger.command(
        access: RewardAccess,
        input: RewardAction,
    ): JsonObject {
        val permission =
            when (input.action) {
                "access" -> "owner"
                "adjust" -> "stock"
                "begin", "finish", "uncertain", "inspect" -> "issue"
                "delivered", "notDelivered" -> "review"
                "publish", "draft", "design", "handlers", "pause", "resume", "end" -> "manage"
                else -> fail("validation_error")
            }
        access.require(permission)
        if (permission == "review" || permission == "issue") return RewardCounter(this, access.user).apply(input)
        return once(access.user, input) {
            when (permission) {
                "owner" -> staff.set(access.user, input).also { reconcileAssignments() }
                "stock" -> {
                    inventory.adjust(access.user, input)
                    rewardStatus("saved")
                }
                else -> RewardStudio(this).save(access, input)
            }
        }
    }

    suspend fun reconcile() =
        withContext(dispatcher) {
            val clubs =
                data.onboardingTransaction(true) { sql ->
                    if (!sql.rewardsPresent) return@onboardingTransaction emptyList()
                    sql
                        .rows(
                            "SELECT DISTINCT club_id FROM reward_offers WHERE state<>'DRAFT' ORDER BY club_id",
                        ).map { it.long("club_id") }
                }
            var failure: Exception? = null
            for (club in clubs) {
                currentCoroutineContext().ensureActive()
                try {
                    data.onboardingTransaction(false) { sql ->
                        if (!sql.rewardFence(club)) return@onboardingTransaction
                        val client = sql.workingClub(club)?.long("client_id") ?: return@onboardingTransaction
                        val ledger = sql.openLedger(club, client, clock)
                        ledger.refresh()
                        sql.update("UPDATE reward_clubs SET processed_at=? WHERE club_id=?", ledger.now, club)
                    }
                } catch (error: OnboardingFailure) {
                    failure = error
                } catch (error: SQLException) {
                    failure = error
                } catch (_: DateTimeException) {
                    // A damaged calendar must not stop work for other clubs.
                    failure = OnboardingFailure("reward_calendar")
                } catch (_: IllegalArgumentException) {
                    failure = OnboardingFailure("reward_data")
                }
            }
            failure?.let { throw it }
            Unit
        }
}

class GuestRewards internal constructor(
    private val data: DataSource,
    private val publication: GuestPublication,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) {
    suspend operator fun invoke(
        actor: OnboardingActor,
        club: Long,
        action: RewardAction? = null,
    ): JsonObject =
        withContext(dispatcher) {
            if (!publication.accepts(actor) || club !in publication.clubIds) fail("not_found")
            val context = currentCoroutineContext()
            try {
                data.onboardingTransaction(false) { sql ->
                    val scope = publication.copy(publishedClubIds = setOf(club))
                    val client =
                        sql.publishedGuestClubs(scope, null).singleOrNull()?.long("client_id") ?: fail("not_found")
                    if (!publication.allowsClient(client) ||
                        !sql.rewardsPresent ||
                        !sql.rewardFence(club)
                    ) {
                        fail("not_found")
                    }
                    val ledger = sql.openLedger(club, client, clock)
                    if (ledger.offers.values.none { it.state != "DRAFT" }) fail("not_found")
                    ledger.refresh()
                    val user = sql.provision(actor)
                    val response =
                        if (action == null) {
                            RewardViews(ledger).guest(user)
                        } else {
                            RewardWallet(ledger, user).apply(action)
                        }
                    sql.row("SELECT id FROM clients WHERE id=?" + sql.updateLock(), client) ?: fail("not_found")
                    if (sql.workingClub(club)?.long("client_id") != client) fail("not_found")
                    if (actor.connectionKey != "platform") sql.checkGuestInstallation(actor, club, client, clock)
                    ledger.beforeCommit(clock.instant())
                    context.ensureActive()
                    response
                }
            } catch (expired: ProofBoundary) {
                data.onboardingTransaction(false) { sql -> expired.persist(sql, clock) }
                fail("not_found")
            }
        }
}
