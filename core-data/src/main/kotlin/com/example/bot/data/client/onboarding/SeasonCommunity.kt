package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.sql.SQLException
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

private const val UNIQUE_VIOLATION = "23505"

/** Only constructed on an isolated installation. Both guest entries share the
 * same durable consent and the same group administrator, never their own bot. */
class SeasonCommunity(
    private val data: DataSource,
    private val gateway: LocalTitleGateway,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    private val worker = TitleReconciliation(data, gateway, clock)

    private fun <T> ownerSession(
        actor: OnboardingActor,
        club: Long,
        block: (CommunityOwner) -> T,
    ): T =
        data.onboardingTransaction(false) { sql ->
            val actorId = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val session = OnboardingSession(sql, actor, actorId, null, clock)
            block(CommunityOwner(session, club))
        }

    suspend fun owner(
        actor: OnboardingActor,
        club: Long,
        input: CommunityEdit?,
    ): JsonObject =
        withContext(dispatcher) {
            val first = ownerSession(actor, club) { it.profile() }

            fun verify(id: Long): GroupCheck {
                val blocked = ownerSession(actor, club) { it.prohibited(id) }
                return if (blocked != null) {
                    GroupCheck(null, blocked)
                } else {
                    gateway.checkedGroup(id, actor.telegramUserId, data)
                }
            }
            val choices =
                gateway
                    .selections(actor.telegramUserId, club)
                    .filter { it.validUntil > clock.instant() && it.group < 0 && it.purpose == "GUEST" }
                    .associateWith { verify(it.group) }
            if (input != null) {
                val selected = choices.entries.singleOrNull { it.key.selection == input.selection }?.toPair()
                try {
                    ownerSession(actor, club) { it.write(input, selected) }
                } catch (e: SQLException) {
                    if (e.sqlState == UNIQUE_VIOLATION) fail("version_conflict")
                    throw e
                }
            }
            val latest = if (input == null) first else ownerSession(actor, club) { it.profile() }
            val check = latest?.let { it.id to verify(it.audience.id) }
            ownerSession(actor, club) { it.view(choices, check) }
        }

    internal suspend fun guest(
        actor: OnboardingActor,
        club: Long,
        input: TitleChoice?,
        repository: GuestCabinetRepository.GuestTitles,
    ): JsonObject =
        withContext(dispatcher) {
            suspend fun <T> visit(block: CommunityGuest.() -> T) = repository.visit(actor, club, block)

            fun inspect(target: TitleTarget?) = target?.let { gateway.observe(it, data) }
            if (input != null) {
                // In particular a hide does not perform even a Telegram read before commit.
                val observation = if (input.action == "show") inspect(visit { observableTarget() }) else null
                val changed = visit { command(input, observation) }
                if (changed) {
                    val job =
                        TitleJob(
                            UUID.fromString(input.link),
                            data.onboardingTransaction(true) {
                                it.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                            },
                        )
                    worker.check(job)
                }
            }
            val latest = inspect(visit { observableTarget() })
            visit { view(latest) }
        }

    // Independent of the admission route or the guest opening their passport.
    suspend fun reconcile() =
        withContext(dispatcher) {
            val jobs =
                data.onboardingTransaction(true) { sql ->
                    sql
                        .rows(
                            "SELECT t.link_id,t.user_id FROM season_title_consents t " +
                                "JOIN season_community_links l ON l.link_id=t.link_id WHERE l.realm='LOCAL' " +
                                "AND t.state<>'HIDDEN' ORDER BY t.changed_at",
                        ).map { TitleJob(it.uuid("link_id"), it.long("user_id")) }
                }
            var failure: Exception? = null
            for (job in jobs) {
                try {
                    worker.check(job)
                } catch (error: OnboardingFailure) {
                    failure = error
                } catch (error: SQLException) {
                    failure = error
                }
            }
            // Report the failure after allowing other clubs to revoke their own consents.
            failure?.let { throw it }
        }

    // A verified participant update is an invalidation signal only. In particular
    // a third-party edit, even to the same visible text, ends our ownership.
    suspend fun membershipChanged(
        group: Long,
        telegram: Long,
        externalEdit: Boolean,
        signal: TitleUpdate,
    ) = invalidate(group, telegram, if (externalEdit) "foreign" else "membership", signal)

    suspend fun observationLost(
        group: Long,
        signal: TitleUpdate,
    ) = invalidate(group, null, "botAbsent", signal)

    // Still an administrator and still observing member updates. Withdraw the
    // display on permission loss, but keep the evidence needed for later removal.
    suspend fun tagPermissionLost(
        group: Long,
        signal: TitleUpdate,
    ) = invalidate(group, null, "bot", signal)

    private suspend fun invalidate(
        group: Long,
        telegram: Long?,
        reason: String,
        signal: TitleUpdate,
    ) = withContext(dispatcher) {
        data.onboardingTransaction(false) { sql ->
            val now = clock.instant()
            if (sql.staffGroup(group) || !signal.accept(sql, group, now)) return@onboardingTransaction
            val target = telegram?.let { sql.user(it)?.long("id") ?: return@onboardingTransaction }
            val users = if (target != null) " AND t.user_id=?" else ""
            val rows =
                sql.rowsWithArguments(
                    "SELECT t.link_id,t.user_id,t.wanted,t.tracking_since FROM season_community_links l " +
                        "JOIN season_title_consents t ON t.link_id=l.link_id " +
                        "WHERE l.group_id=? AND l.realm='LOCAL' AND t.state NOT IN ('FOREIGN','HIDDEN')" +
                        users + " ORDER BY t.user_id,t.link_id" + sql.updateLock(),
                    listOfNotNull(group, target),
                )
            rows.forEach {
                // Telegram timestamps have whole-second resolution. A first unseen
                // signal in the same second must still stop a possibly unsafe write.
                if (signal.second < it.instant("tracking_since").epochSecond) return@forEach
                if (reason == "bot" && !it.active("wanted")) return@forEach
                val user = it.long("user_id")
                val link = checkNotNull(sql.titleLink(it.uuid("link_id")))
                val subject = sql.titleSubject(link, user)
                sql.withdrawTitle(subject, reason, now)
                if (reason != "bot") {
                    sql.update(
                        "UPDATE season_title_consents SET state='FOREIGN',owned=NULL,attempt=NULL,attempted_at=NULL," +
                            "reason=?,changed_at=? WHERE link_id=? AND user_id=?",
                        reason,
                        now,
                        link.id,
                        user,
                    )
                }
                sql.titleEvent(sql.titleSubject(link, user), reason, now)
            }
        }
    }
}

/** One trusted delivery per bot, across restarts, clubs and rebinding.
 * Do not use a high-water mark. Updates can arrive out of order. */
class TitleUpdate(
    bot: Long,
    id: Long,
    internal val second: Long,
) {
    private val key = digest("title-update:$bot:$id")

    internal fun accept(
        sql: OnboardingSql,
        group: Long,
        now: Instant,
    ): Boolean {
        if (sql.row("SELECT 1 FROM season_community_links WHERE group_id=? AND realm='LOCAL' LIMIT 1", group) == null) {
            return false
        }
        return sql.insertCommunityRecordOnce(
            "INSERT INTO season_title_update_receipts(update_digest,recorded_at) VALUES(?,?)",
            key,
            now,
        )
    }
}

internal fun OnboardingSql.insertCommunityRecordOnce(
    statement: String,
    vararg values: Any,
): Boolean {
    val point = connection.setSavepoint()
    return try {
        updateWithArguments(statement, values.asList())
        true
    } catch (e: SQLException) {
        connection.rollback(point)
        if (e.sqlState != UNIQUE_VIOLATION) throw e
        false
    } finally {
        connection.releaseSavepoint(point)
    }
}
