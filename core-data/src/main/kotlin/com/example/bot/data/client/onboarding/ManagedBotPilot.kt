package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.sql.SQLException
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

/** Explicit admission for one pilot identity and one club. */
data class ManagedBotPilotScope(
    val managerBotId: Long,
    val primaryBotId: Long,
    val clubId: Long,
    val ownerTelegramId: Long,
    val clientId: Long? = null,
) {
    init {
        require(listOf(managerBotId, primaryBotId, clubId, ownerTelegramId).all { it > 0 })
        require(managerBotId != primaryBotId && (clientId == null || clientId > 0))
    }
}

sealed interface ManagedBotPilotSignal {
    val updateId: Long
    val userId: Long

    data class Start(
        override val updateId: Long,
        override val userId: Long,
        val intentId: UUID,
        val sentAt: Instant,
    ) : ManagedBotPilotSignal

    data class Created(
        override val updateId: Long,
        override val userId: Long,
        val botId: Long,
        val sentAt: Instant,
    ) : ManagedBotPilotSignal

    data class Observed(
        override val updateId: Long,
        override val userId: Long,
        val botId: Long,
    ) : ManagedBotPilotSignal
}

data class ManagedBotPilotState(
    val id: UUID,
    val version: Long,
    val status: String,
    val expiresAt: Instant,
    val candidates: List<Long>,
    val boundBotId: Long?,
    val username: String?,
)

/** Holds evidence and a local reservation. It has no capability to provision, authenticate guests or send. */
class ManagedBotPilot(
    private val source: DataSource,
    val scope: ManagedBotPilotScope,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun state(
        actor: OnboardingActor,
        club: Long,
    ): ManagedBotPilotState? =
        ownerTransaction(actor, club) { sql, client, ownerRef ->
            sql.intent()?.also { it.requireOwner(client, ownerRef) }?.let { sql.state(it) }
        }

    suspend fun begin(
        actor: OnboardingActor,
        club: Long,
        permit: () -> Boolean = { true },
    ): ManagedBotPilotState =
        ownerTransaction(actor, club) { sql, client, ownerRef ->
            val prior = sql.intent()
            if (prior != null) {
                prior.requireOwner(client, ownerRef)
                return@ownerTransaction sql.state(prior)
            }
            if (!permit()) fail("invalid_transition")
            val now = clock.instant()
            val owner = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            sql.update(
                "INSERT INTO managed_bot_pilot_intents" +
                    "(id,manager_bot_id,client_id,club_id,creator_id,owner_ref,created_at,expires_at) " +
                    "VALUES (?,?,?,?,?,?,?,?)",
                UUID.randomUUID(),
                scope.managerBotId,
                client,
                club,
                owner,
                ownerRef,
                now,
                now.plus(PILOT_REQUEST_LIFETIME),
            )
            sql.state(checkNotNull(sql.intent()))
        }

    suspend fun cancel(
        actor: OnboardingActor,
        club: Long,
        id: UUID,
        version: Long,
    ): ManagedBotPilotState =
        ownerTransaction(actor, club) { sql, client, ownerRef ->
            val row = sql.intent() ?: fail("not_found")
            row.requireOwner(client, ownerRef)
            val current = sql.state(row)
            if (current.id != id) fail("version_conflict")
            if (current.status == "CANCELLED" && current.version - 1 == version) return@ownerTransaction current
            if (current.version != version) fail("version_conflict")
            if (current.boundBotId != null) fail("invalid_transition")
            sql.update("INSERT INTO managed_bot_pilot_cancellations VALUES (?)", id)
            sql.update("UPDATE managed_bot_pilot_intents SET version=version+1 WHERE id=?", id)
            sql.state(checkNotNull(sql.intent()))
        }

    suspend fun confirmationCandidate(
        actor: OnboardingActor,
        club: Long,
        intentId: UUID,
        version: Long,
        botId: Long,
    ): ManagedBotPilotState? =
        ownerTransaction(actor, club) { sql, client, ownerRef ->
            sql.existingConfirmation(client, ownerRef, intentId, version, botId)?.let { return@ownerTransaction it }
            sql.requireCandidate(client, ownerRef, intentId, version, botId)
            null
        }

    /** Identity lookup is performed by the adapter before entry; expiry, evidence and rights are then rechecked. */
    suspend fun confirm(
        actor: OnboardingActor,
        club: Long,
        intentId: UUID,
        version: Long,
        botId: Long,
        verifiedUsername: String,
        permit: () -> Boolean = { true },
    ): ManagedBotPilotState =
        ownerTransaction(actor, club) { sql, client, ownerRef ->
            if (!PILOT_USERNAME.matches(verifiedUsername)) fail("validation_error")
            sql.existingConfirmation(client, ownerRef, intentId, version, botId)?.let {
                if (it.username != verifiedUsername) fail("version_conflict")
                return@ownerTransaction it
            }
            val row = sql.requireCandidate(client, ownerRef, intentId, version, botId)
            if (!permit()) fail("invalid_transition")
            sql.update(
                "UPDATE managed_bot_pilot_intents SET bot_id=?,username=?,confirmed_at=?,version=? WHERE id=?",
                botId,
                verifiedUsername,
                clock.instant(),
                row.long("version") + 1,
                intentId,
            )
            sql.state(checkNotNull(sql.intent()))
        }

    suspend fun receive(signal: ManagedBotPilotSignal): Boolean =
        transaction { sql ->
            val current = sql.intent() ?: return@transaction false
            val client = current.long("client_id")
            if (scope.clientId != null && scope.clientId != client) return@transaction false
            val session = OnboardingSession(sql, OnboardingActor(0, "server"), null, null, clock)
            session.lockActiveClient(client)
            val row = sql.intent() ?: return@transaction false
            if (row.long("client_id") != client || row.long("club_id") != scope.clubId) return@transaction false
            if (sql.cancelled(row.uuid("id")) || sql.hasSeen(signal.updateId)) return@transaction false
            val now = clock.instant()
            val ownerStillValid =
                sql.user(scope.ownerTelegramId)?.long("id") == row.long("creator_id") &&
                    session.businessOwnerRef(client, scope.clubId, row.long("creator_id")) == row["owner_ref"]
            val kind =
                when {
                    row["bot_id"] != null -> observeBound(row, signal, sql)
                    !ownerStillValid || now >= row.instant("expires_at") -> null
                    else -> acceptSignal(row, signal, sql, now)
                } ?: return@transaction false
            val botId =
                when (signal) {
                    is ManagedBotPilotSignal.Start -> null
                    is ManagedBotPilotSignal.Created -> signal.botId
                    is ManagedBotPilotSignal.Observed -> signal.botId
                }
            sql.update(
                "INSERT INTO managed_bot_pilot_updates(manager_bot_id,update_id,intent_id,kind,bot_id) " +
                    "VALUES (?,?,?,?,?)",
                scope.managerBotId,
                signal.updateId,
                row.uuid("id"),
                kind,
                botId,
            )
            if (signal !is ManagedBotPilotSignal.Start || row["armed_at"] == null) {
                sql.update("UPDATE managed_bot_pilot_intents SET version=version+1 WHERE id=?", row.uuid("id"))
            }
            true
        }

    private fun observeBound(
        row: DbRow,
        signal: ManagedBotPilotSignal,
        sql: OnboardingSql,
    ): String? {
        if (signal !is ManagedBotPilotSignal.Observed || signal.botId != row.long("bot_id")) return null
        // Telegram reports creation, token and owner changes with the same envelope.
        sql.update("UPDATE managed_bot_pilot_intents SET review_required=TRUE WHERE id=?", row.uuid("id"))
        return "OBSERVED"
    }

    private fun acceptSignal(
        row: DbRow,
        signal: ManagedBotPilotSignal,
        sql: OnboardingSql,
        now: Instant,
    ): String? {
        val owner = signal.userId == scope.ownerTelegramId
        val armed = row["armed_at"]?.let { row.instant("armed_at") }
        return when (signal) {
            is ManagedBotPilotSignal.Start -> {
                val matches = owner && signal.intentId == row.uuid("id")
                val timely = signal.sentAt.epochSecond >= row.instant("created_at").epochSecond && signal.sentAt <= now
                val recoverable = armed == null || sql.candidates(row.uuid("id")).isEmpty()
                if (matches && timely && recoverable) {
                    if (armed ==
                        null
                    ) {
                        sql.update(
                            "UPDATE managed_bot_pilot_intents SET armed_at=? WHERE id=?",
                            now,
                            row.uuid("id"),
                        )
                    }
                    "START"
                } else {
                    null
                }
            }
            is ManagedBotPilotSignal.Created -> {
                val timely = armed != null && signal.sentAt.epochSecond > armed.epochSecond && signal.sentAt <= now
                "CREATED".takeIf { owner && timely && allowedBot(signal.botId) }
            }
            is ManagedBotPilotSignal.Observed ->
                if (armed != null && allowedBot(signal.botId)) {
                    if (owner) "OBSERVED" else "CONFLICT"
                } else {
                    null
                }
        }
    }

    private fun allowedBot(id: Long) = id > 0 && id != scope.managerBotId && id != scope.primaryBotId

    private fun OnboardingSql.intent() =
        row(
            "SELECT *, CASE WHEN review_required THEN 1 ELSE 0 END AS review_flag " +
                "FROM managed_bot_pilot_intents WHERE manager_bot_id=?",
            scope.managerBotId,
        )

    private fun OnboardingSql.hasSeen(updateId: Long) =
        row(
            "SELECT 1 FROM managed_bot_pilot_updates WHERE manager_bot_id=? AND update_id=?",
            scope.managerBotId,
            updateId,
        ) !=
            null

    private fun OnboardingSql.cancelled(id: UUID) =
        row(
            "SELECT 1 FROM managed_bot_pilot_cancellations WHERE intent_id=?",
            id,
        ) != null

    private fun OnboardingSql.candidates(id: UUID) =
        rows(
            "SELECT bot_id FROM managed_bot_pilot_updates WHERE intent_id=? AND bot_id IS NOT NULL " +
                "GROUP BY bot_id HAVING SUM(CASE WHEN kind='CREATED' THEN 1 ELSE 0 END)>0 " +
                "AND SUM(CASE WHEN kind='OBSERVED' THEN 1 ELSE 0 END)=1 " +
                "AND SUM(CASE WHEN kind='CONFLICT' THEN 1 ELSE 0 END)=0 ORDER BY bot_id",
            id,
        ).map { it.long("bot_id") }

    private fun OnboardingSql.state(row: DbRow): ManagedBotPilotState {
        val selected = row["bot_id"]?.toLong()
        val expires = row.instant("expires_at")
        val status =
            when {
                cancelled(row.uuid("id")) -> "CANCELLED"
                row["review_flag"] == "1" -> "REVIEW_REQUIRED"
                selected != null -> "AWAITING_PROVISIONING"
                clock.instant() >= expires -> "EXPIRED"
                row["armed_at"] != null -> "ARMED"
                else -> "AWAITING_START"
            }
        return ManagedBotPilotState(
            row.uuid("id"),
            row.long("version"),
            status,
            expires,
            if (status == "ARMED") candidates(row.uuid("id")) else emptyList(),
            selected,
            row["username"],
        )
    }

    private fun DbRow.requireOwner(
        client: Long,
        ownerRef: String,
    ) {
        if (long("client_id") != client ||
            long("club_id") != scope.clubId ||
            this["owner_ref"] != ownerRef
        ) {
            fail("not_found")
        }
    }

    private fun OnboardingSql.existingConfirmation(
        client: Long,
        ownerRef: String,
        intentId: UUID,
        version: Long,
        botId: Long,
    ): ManagedBotPilotState? {
        val row = intent() ?: return null
        row.requireOwner(client, ownerRef)
        val current = state(row)
        return current.takeIf {
            it.id == intentId &&
                it.version - 1 == version &&
                it.boundBotId == botId &&
                it.status == "AWAITING_PROVISIONING"
        }
    }

    private fun OnboardingSql.requireCandidate(
        client: Long,
        ownerRef: String,
        intentId: UUID,
        version: Long,
        botId: Long,
    ): DbRow {
        val row = intent() ?: fail("not_found")
        row.requireOwner(client, ownerRef)
        if (row.uuid("id") != intentId || row.long("version") != version) fail("version_conflict")
        val open = row["bot_id"] == null && !cancelled(intentId) && clock.instant() < row.instant("expires_at")
        if (!open || botId !in candidates(intentId)) fail("invalid_transition")
        if (this.row("SELECT 1 FROM managed_club_bots WHERE bot_id=?", botId) != null) fail("invalid_transition")
        return row
    }

    suspend fun verifyConfiguredOwner() {
        transaction { sql ->
            val actor = OnboardingActor(scope.ownerTelegramId, "platform")
            val (client, ownerRef) = resolveOwner(sql, actor, scope.clubId, checkIdentity = false)
            sql.intent()?.requireOwner(client, ownerRef)
        }
    }

    private suspend fun <T> ownerTransaction(
        actor: OnboardingActor,
        club: Long,
        block: (OnboardingSql, Long, String) -> T,
    ): T =
        transaction { sql ->
            val (client, ownerRef) = resolveOwner(sql, actor, club, checkIdentity = true)
            block(sql, client, ownerRef)
        }

    private fun resolveOwner(
        sql: OnboardingSql,
        actor: OnboardingActor,
        club: Long,
        checkIdentity: Boolean,
    ): Pair<Long, String> {
        if (actor.connectionKey != "platform" ||
            club != scope.clubId ||
            actor.telegramUserId != scope.ownerTelegramId
        ) {
            fail("not_found")
        }
        val owner = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
        val client =
            sql.row("SELECT client_id FROM client_clubs WHERE club_id=?", club)?.long("client_id")
                ?: fail("not_found")
        if (scope.clientId != null && scope.clientId != client) fail("not_found")
        val session = OnboardingSession(sql, actor, owner, null, clock)
        session.lockActiveClient(client)
        if (checkIdentity) sql.requireWorkingIdentity(actor, session.now, lock = true, afterLock = clock::instant)
        val ownerRef = session.businessOwnerRef(client, club, owner) ?: fail("not_found")
        return client to ownerRef
    }

    private suspend fun <T> transaction(block: (OnboardingSql) -> T): T =
        withContext(dispatcher) {
            val context = currentCoroutineContext()
            try {
                source.onboardingTransaction(readOnly = false, beforeCommit = { context.ensureActive() }, block = block)
            } catch (failure: SQLException) {
                if (failure.sqlState == "23505") fail("version_conflict")
                throw failure
            }
        }
}

private val PILOT_USERNAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")

private val PILOT_REQUEST_LIFETIME = Duration.ofMinutes(20)
