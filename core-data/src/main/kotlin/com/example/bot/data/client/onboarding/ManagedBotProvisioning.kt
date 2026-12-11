package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.sql.SQLException
import java.time.Clock
import java.util.UUID
import javax.sql.DataSource

/** Explicit pilot controller. Runtime is fenced by the V114 owner, intent version and credential epoch. */
class ManagedBotProvisioning(
    private val source: DataSource,
    val scope: ManagedBotPilotScope,
    testers: Set<Long> = emptySet(),
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val requireOperatorProof: Boolean = false,
    private val restrictCabinetAudience: Boolean = false,
) {
    val audience = testers.toSet() + scope.ownerTelegramId

    init {
        require(testers.size <= MAX_TESTERS && testers.all { it > 0 })
    }

    suspend fun state(
        actor: OnboardingActor,
        club: Long,
    ): PilotState = cabinet(actor, club) { current -> current.view() }

    suspend fun command(
        actor: OnboardingActor,
        club: Long,
        command: PilotCommand,
        proof: PilotOwnerProof? = null,
    ): Long =
        cabinet(actor, club) { current ->
            current.requireOwner()
            current.replay(command.key, "${command.action}:${command.version}")?.let { return@cabinet it }
            current.expectVersion(command.version)
            current.lifecycle(command.action, proof)
            current.record(command.key, "${command.action}:${command.version}")
        }

    suspend fun grant(
        actor: OnboardingActor,
        club: Long,
        version: Long,
        grant: PilotGrant,
        key: String,
    ): Long =
        cabinet(actor, club) { current ->
            current.requireOwner()
            val request = "grant:$version:$grant"
            current.replay(key, request)?.let { return@cabinet it }
            current.expectVersion(version)
            if (current.status() !in OPERATING) fail("invalid_transition")
            current.applyGrant(grant)
            current.record(key, request)
        }

    suspend fun ownerLease(
        actor: OnboardingActor,
        club: Long,
    ): PilotLease =
        cabinet(actor, club) { current ->
            current.requireOwner()
            current.requireLease()
        }

    suspend fun resolve(
        id: UUID,
        epoch: Long,
    ): PilotLease =
        runtime(id) { current ->
            current.requireLease().also { if (it.epoch != epoch) fail("not_found") }
        }

    suspend fun reserveWebhook(lease: PilotLease): Boolean =
        runtime(lease.id) { current ->
            current.checkLease(lease)
            current.sql.update(
                "UPDATE managed_bot_pilot_connections SET webhook_attempted=TRUE " +
                    "WHERE intent_id=? AND webhook_attempted=FALSE",
                lease.id,
            ) == 1
        }

    suspend fun webhookResult(
        lease: PilotLease,
        verified: Boolean,
        terminalFence: Boolean = false,
    ) = runtime(lease.id) { current ->
        current.checkLease(lease)
        if (terminalFence) {
            current.sql.update(
                "UPDATE managed_bot_pilot_connections SET status='SUSPENDED', version=version+1, webhook_ready=FALSE " +
                    "WHERE intent_id=?",
                lease.id,
            )
        } else {
            current.sql.update(
                "UPDATE managed_bot_pilot_connections SET webhook_ready=? WHERE intent_id=?",
                verified,
                lease.id,
            )
        }
    }

    suspend fun signedEntry(
        lease: PilotLease,
        telegramUser: Long,
    ) = runtime(lease.id) { current ->
        current.checkGuest(lease, telegramUser)
        current.sql.update("UPDATE managed_bot_pilot_connections SET signed_entry=TRUE WHERE intent_id=?", lease.id)
        val club = scope.clubId
        val client =
            current.sql.row("SELECT client_id FROM client_clubs WHERE club_id=?", club)?.long("client_id")
                ?: fail("not_found")
        val menu = current.settingRow(PilotField.GUEST_MENU)?.get("applied_value") ?: "CLUB_AND_BOOKINGS"

        fun value(field: PilotField) = current.settingRow(field)?.get("applied_value").orEmpty()
        current.sql.managedGuest(
            ManagedGuestRead(
                client,
                club,
                lease.id.toString(),
                menu,
                value(PilotField.NAME),
                value(PilotField.WELCOME),
            ),
            telegramUser,
            clock,
        )
    }

    suspend fun claimReply(
        lease: PilotLease,
        telegramUser: Long,
        update: Long,
    ): String? =
        runtime(lease.id) { current ->
            current.checkGuest(lease, telegramUser)
            if (update <= 0 ||
                current.sql.row(
                    "SELECT 1 FROM managed_bot_pilot_delivery WHERE intent_id=? AND update_id=?",
                    lease.id,
                    update,
                ) != null
            ) {
                return@runtime null
            }
            current.sql.update(
                "INSERT INTO managed_bot_pilot_delivery VALUES (?,?,?,'UNKNOWN')",
                lease.id,
                update,
                lease.epoch,
            )
            current
                .settingRow(PilotField.WELCOME)
                ?.get("applied_value")
                ?.takeIf(String::isNotBlank) ?: "Добро пожаловать в закрытый предпросмотр клуба."
        }

    suspend fun replyResult(
        lease: PilotLease,
        update: Long,
        outcome: String,
    ) = runtime(lease.id) { current ->
        current.checkLease(lease)
        require(outcome in setOf("SENT", "FAILED", "UNKNOWN"))
        val changed =
            current.sql.update(
                "UPDATE managed_bot_pilot_delivery SET status=? " +
                    "WHERE intent_id=? AND update_id=? AND epoch=? AND status='UNKNOWN'",
                outcome,
                lease.id,
                update,
                lease.epoch,
            )
        if (changed == 1 && outcome == "SENT") {
            current.sql.update("UPDATE managed_bot_pilot_connections SET reply_proven=TRUE WHERE intent_id=?", lease.id)
        }
    }

    suspend fun setting(
        actor: OnboardingActor,
        club: Long,
        field: PilotField,
        value: String,
        version: Long,
        key: String,
    ): PilotSettingWork? =
        cabinet(actor, club) { current ->
            if (field.permission !in current.permissions()) fail("not_found")
            if (!field.accepts(value)) fail("validation_error")
            val request = "setting:$version:${field.name}:$value"
            if (current.replay(key, request) != null) return@cabinet null
            current.expectVersion(version)
            val lease = current.requireLease()
            current.prepareSetting(field, value, lease)
            current.record(key, request)
            if (field.remote) PilotSettingWork(lease, field, value, apply = true, actor) else null
        }

    suspend fun readback(
        actor: OnboardingActor,
        club: Long,
        field: PilotField,
    ): PilotSettingWork? =
        cabinet(actor, club) { current ->
            if (field.permission !in current.permissions()) fail("not_found")
            val lease = current.requireLease()
            val row = current.settingRow(field)
            if (row?.get("status") != "UNKNOWN" || row.long("epoch") != lease.epoch) return@cabinet null
            PilotSettingWork(lease, field, checkNotNull(row["expected_value"]), apply = false, actor)
        }

    suspend fun assertSetting(work: PilotSettingWork) =
        cabinet(work.actor, scope.clubId) { current ->
            current.checkLease(work.lease)
            if (work.field.permission !in current.permissions()) fail("not_found")
        }

    suspend fun settingResult(
        work: PilotSettingWork,
        actual: String?,
        rejected: Boolean,
    ) = runtime(work.lease.id) { current ->
        current.checkLease(work.lease)
        current.completeSetting(work, actual, rejected)
    }

    private suspend fun <T> cabinet(
        actor: OnboardingActor,
        club: Long,
        action: (PilotTransaction) -> T,
    ): T =
        transaction { sql ->
            if (actor.connectionKey != "platform" || club != scope.clubId) fail("not_found")
            if (restrictCabinetAudience && actor.telegramUserId !in audience) fail("not_found")
            val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val current = locked(sql, actor, user)
            sql.requireWorkingIdentity(actor, clock.instant(), lock = true, afterLock = clock::instant)
            if (current.permissions().isEmpty()) fail("not_found")
            action(current)
        }

    private suspend fun <T> runtime(
        id: UUID,
        action: (PilotTransaction) -> T,
    ): T =
        transaction { sql ->
            val current = locked(sql, OnboardingActor(0, "server"), null)
            if (current.binding.id != id) fail("not_found")
            action(current)
        }

    private fun locked(
        sql: OnboardingSql,
        actor: OnboardingActor,
        user: Long?,
    ): PilotTransaction {
        val client =
            sql.row("SELECT client_id FROM client_clubs WHERE club_id=?", scope.clubId)?.long("client_id")
                ?: fail("not_found")
        if (scope.clientId != null && scope.clientId != client) fail("not_found")
        val session = OnboardingSession(sql, actor, user, null, clock)
        session.lockActiveClient(client)
        val intent =
            sql.row(
                "SELECT * FROM managed_bot_pilot_intents WHERE manager_bot_id=? AND club_id=? AND client_id=?",
                scope.managerBotId,
                scope.clubId,
                client,
            ) ?: fail("not_found")
        val creator = sql.user(scope.ownerTelegramId)?.long("id") ?: fail("not_found")
        if (intent["bot_id"] == null ||
            intent.long("creator_id") != creator ||
            session.businessOwnerRef(client, scope.clubId, creator) != intent["owner_ref"]
        ) {
            fail("not_found")
        }
        val bot = intent.long("bot_id")
        if (bot == scope.primaryBotId || bot == scope.managerBotId) fail("not_found")
        return PilotTransaction(
            sql,
            session,
            scope,
            audience,
            client,
            user,
            intent,
            clock.instant(),
            requireOperatorProof,
            restrictCabinetAudience,
        )
    }

    private suspend fun <T> transaction(block: (OnboardingSql) -> T): T =
        withContext(dispatcher) {
            val ctx = currentCoroutineContext()
            try {
                source.onboardingTransaction(readOnly = false, beforeCommit = { ctx.ensureActive() }, block = block)
            } catch (e: SQLException) {
                if (e.sqlState == "23505") fail("version_conflict")
                throw e
            }
        }
}

internal val OPERATING = setOf("VERIFYING", "CONNECTED")
private const val MAX_TESTERS = 10

private fun PilotTransaction.expectVersion(expected: Long) {
    if (version != expected) fail("version_conflict")
}
