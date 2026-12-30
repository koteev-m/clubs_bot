package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

private const val MAX_ATTEMPT_SECONDS = 45L
private val lostAuthorship = setOf("foreign", "role", "left", "updates", "botAbsent", "self", "policy")

internal fun OnboardingSql.withdrawTitle(
    subject: TitleSubject,
    reason: String,
    now: Instant,
) {
    update(
        "UPDATE season_title_consents SET wanted=FALSE,revision=revision+1,reason=?," +
            "state=CASE WHEN attempt IS NULL AND state NOT IN ('UNKNOWN','FOREIGN') THEN 'CLEAR' ELSE state END," +
            "changed_at=? WHERE link_id=? AND user_id=? AND wanted=TRUE",
        reason,
        now,
        subject.link.id,
        subject.user,
    )
}

internal data class TitleJob(
    val link: UUID,
    val user: Long,
)

private data class TitleRead(
    val target: TitleTarget,
    val row: DbRow,
)

internal data class Attempt(
    val key: UUID,
    val title: String,
    val subject: TitleSubject,
)

internal fun LocalTitleGateway.observe(
    target: TitleTarget,
    data: DataSource,
): TitleObservation {
    val id = target.link.audience.id
    val verified = checkedGroup(id, target.owner ?: 0, data)
    val member =
        if (verified.group?.id == id && verified.reason != "staff") {
            participant(id, target.telegram)
        } else {
            RegularMember(null, "unknown")
        }
    return TitleObservation(target, verified, member)
}

/** Commit a durable attempt, then check again before handing it to the local
 * transport under the same lock as revocation. Never wait for a remote reply
 * in a transaction. A crash after dispatch is ambiguous, not a retry. */
internal class TitleReconciliation(
    private val data: DataSource,
    private val gateway: LocalTitleGateway,
    private val clock: Clock,
) {
    private fun <T> locked(
        job: TitleJob,
        block: (OnboardingSql, TitleSubject, DbRow) -> T,
    ): T? =
        data.onboardingTransaction(false) { sql ->
            val club = sql.titleLink(job.link)?.club ?: return@onboardingTransaction null
            sql.row(
                "SELECT c.id FROM clients c JOIN client_clubs b ON b.client_id=c.id WHERE b.club_id=?" +
                    sql.updateLock(),
                club,
            ) ?: return@onboardingTransaction null
            val link = sql.titleLink(job.link) ?: return@onboardingTransaction null
            val row =
                sql.row(
                    "SELECT * FROM season_title_consents WHERE link_id=? AND user_id=?" + sql.updateLock(),
                    job.link,
                    job.user,
                ) ?: return@onboardingTransaction null
            block(sql, TitleSubject(link, job.user, row.long("revision")), row)
        }

    private fun target(
        sql: OnboardingSql,
        subject: TitleSubject,
    ): TitleTarget {
        val telegram =
            sql
                .row("SELECT telegram_user_id FROM users WHERE id=?", subject.user)
                ?.long("telegram_user_id") ?: fail("not_found")
        return TitleTarget(subject.link, sql.ownerTelegram(subject.link), subject.user, telegram)
    }

    fun check(job: TitleJob) {
        val snapshot =
            locked(job) { sql, subject, row ->
                when {
                    row["state"] == "HIDDEN" -> null
                    TitleFence(sql, subject, row, clock.instant()).stopForStaffGroup() -> null
                    else -> TitleRead(target(sql, subject), row)
                }
            } ?: return
        val observed = gateway.observe(snapshot.target, data)
        val attempt =
            locked(job) { sql, subject, row ->
                // Another observer may have finished sending the very same revision
                // after this read. Never classify that person's new tag as missing.
                if (snapshot.row != row || observed.target != target(sql, subject)) return@locked null
                TitleFence(sql, subject, row, clock.instant()).prepare(observed)
            } ?: return
        dispatch(job, snapshot.target, attempt)
    }

    private fun dispatch(
        job: TitleJob,
        initial: TitleTarget,
        attempt: Attempt,
    ) {
        val fresh = gateway.observe(initial, data)
        val inFlight =
            locked(job) { sql, subject, row ->
                if (row["attempt"] != attempt.key.toString()) return@locked null
                val fence = TitleFence(sql, subject, row, clock.instant())
                val current = target(sql, subject)
                if (fence.stopForStaffGroup(fresh.group) || !fence.mayDispatch(attempt, fresh, current)) {
                    return@locked null
                }
                gateway.dispatch(current.link.audience.id, current.telegram, attempt.title) {
                    fence.authorizeHandoff(attempt.title.isEmpty(), clock, fresh.group)
                }
            } ?: return
        val receipt = inFlight.awaitReceipt()
        locked(job) { sql, subject, row ->
            if (row["attempt"] == attempt.key.toString()) {
                TitleFence(sql, subject, row, clock.instant()).settle(attempt, receipt)
            }
        }
    }
}

private class TitleFence(
    private val sql: OnboardingSql,
    private val subject: TitleSubject,
    private val row: DbRow,
    private val now: Instant,
) {
    private val link = subject.link
    private val user = subject.user
    private val state = row["state"]
    private val desired = row.active("wanted")
    private val owned = row["owned"]

    private fun eligibility(observed: TitleObservation): String? =
        when {
            !link.open -> "disconnected"
            observed.target.owner == null -> "owner"
            now >= row.instant("valid_until") -> "expired"
            !sql.lockBookingAdmission(link.club) -> "unavailable"
            !TitleEligibility(SeasonStore(sql, link.club, now), subject, now).valid(row) -> "corrected"
            else -> observed.problem(row)
        }

    private fun withdraw(reason: String) {
        if (desired) {
            sql.withdrawTitle(subject, reason, now)
            sql.titleEvent(subject.copy(revision = subject.revision + 1), reason, now)
        }
    }

    /** A guest group can later become an internal chat. Stop once, without
     * inspecting its members or appending another event on each sweep. */
    fun stopForStaffGroup(observed: GroupCheck? = null): Boolean {
        val channel = observed?.protectedChannel ?: observed?.group?.channel
        if (!sql.staffGroup(link.audience.id, channel) && observed?.reason != "staff") return false
        sql.rememberStaffChannel(link.audience.id, channel)
        if (state != "FOREIGN") {
            if (desired) sql.withdrawTitle(subject, "staff", now)
            mark("FOREIGN", "staff", null)
        }
        return true
    }

    fun prepare(observed: TitleObservation): Attempt? =
        when {
            row["attempt"] != null -> {
                if (row.instant("attempted_at").plusSeconds(MAX_ATTEMPT_SECONDS) <= now) {
                    withdraw("interrupted")
                    mark("UNKNOWN", "interrupted", null)
                }
                null
            }
            stopForStaffGroup(observed.group) -> null
            state in uncertainStates -> {
                // A matching tag alone does not prove ownership. Only absence
                // unlocks the next explicit approval.
                if (observed.problem(row, true) == null && observed.member.tag == null) mark("HIDDEN", "absent", null)
                null
            }
            !desired -> clear(observed)
            else ->
                when (val problem = eligibility(observed)) {
                    "unknown", "unavailable" -> null
                    null -> install()
                    else -> {
                        withdraw(problem)
                        clear(observed)
                    }
                }
        }

    private fun install(): Attempt? {
        val title = checkNotNull(row["title"])
        if (owned != title) return claim(title)
        if (state != "SHOWN") mark("SHOWN", "verified", owned)
        return null
    }

    private fun clear(observed: TitleObservation): Attempt? {
        val problem = observed.problem(row, true)
        return when {
            problem in lostAuthorship -> {
                mark("FOREIGN", checkNotNull(problem), null)
                null
            }
            problem != null -> null
            observed.member.tag == null -> {
                mark("HIDDEN", "absent", null)
                null
            }
            owned != null && observed.member.tag == owned -> claim("")
            else -> null
        }
    }

    /** Preparation alone confers no right to send. A competing hide or
     * disconnect may commit while the second observation is in progress. */
    fun mayDispatch(
        attempt: Attempt,
        live: TitleObservation,
        current: TitleTarget,
    ): Boolean {
        val clearing = attempt.title.isEmpty()
        val reason =
            when {
                live.target.telegram != current.telegram -> "foreign"
                clearing -> live.problem(row, true) ?: if (live.member.tag == null) "absent" else null
                !desired || attempt.subject.revision != subject.revision -> "revoked"
                live.target != current -> "owner"
                else -> eligibility(live)
            } ?: return true
        withdraw(reason)
        when {
            reason in lostAuthorship -> mark("FOREIGN", reason, null)
            clearing && reason == "absent" -> mark("HIDDEN", reason, null)
            owned == null -> mark("HIDDEN", reason, null)
            else -> mark("CLEAR", reason, owned)
        }
        return false
    }

    fun authorizeHandoff(
        clearing: Boolean,
        clock: Clock,
        observed: GroupCheck,
    ): Boolean {
        val end = row.instant("valid_until")
        return when {
            !sql.tryHoldTitleDestinations() -> {
                // No request left the process. A later pass starts from a new observation.
                mark(if (clearing) "CLEAR" else "PENDING", "unavailable", owned)
                false
            }
            stopForStaffGroup(observed) -> false
            !clearing && clock.instant() >= end -> {
                withdraw("expired")
                mark(if (owned == null) "HIDDEN" else "CLEAR", "expired", owned)
                false
            }
            else -> true
        }
    }

    private fun claim(title: String): Attempt {
        val job = Attempt(UUID.randomUUID(), title, subject)
        sql.update(
            "UPDATE season_title_consents SET attempt=?,attempted_at=?,state='SENDING',changed_at=? " +
                "WHERE link_id=? AND user_id=?",
            job.key,
            now,
            now,
            link.id,
            user,
        )
        return job
    }

    fun settle(
        attempt: Attempt,
        receipt: MutationReceipt,
    ) {
        when (receipt) {
            MutationReceipt.UNKNOWN -> {
                withdraw("lost")
                mark("UNKNOWN", "lost", null)
            }
            MutationReceipt.REFUSED -> {
                withdraw("refused")
                if (attempt.title.isEmpty()) {
                    mark("UNKNOWN", "refused", null)
                } else {
                    mark(if (owned == null) "HIDDEN" else "CLEAR", "refused", owned)
                }
            }
            MutationReceipt.CONFIRMED -> {
                val stale =
                    !desired ||
                        attempt.subject.revision != subject.revision ||
                        !link.open ||
                        now >= row.instant("valid_until")
                when {
                    attempt.title.isEmpty() -> mark("HIDDEN", "removed", null)
                    stale -> {
                        withdraw("late")
                        mark("CLEAR", "late", attempt.title)
                    }
                    else -> mark("SHOWN", "applied", attempt.title)
                }
            }
        }
    }

    private fun mark(
        status: String,
        why: String,
        confirmed: String?,
    ) {
        sql.update(
            "UPDATE season_title_consents SET state=?,reason=?,owned=?,attempt=NULL,attempted_at=NULL," +
                "last_confirmed_at=CASE WHEN ? THEN ? ELSE last_confirmed_at END," +
                "last_confirmed_title=CASE WHEN ? THEN ? ELSE last_confirmed_title END," +
                "changed_at=? WHERE link_id=? AND user_id=?",
            status,
            why,
            confirmed,
            status in appliedStates,
            now,
            status in appliedStates,
            confirmed,
            now,
            link.id,
            user,
        )
        sql.titleEvent(sql.titleSubject(link, user), why, now)
    }
}
