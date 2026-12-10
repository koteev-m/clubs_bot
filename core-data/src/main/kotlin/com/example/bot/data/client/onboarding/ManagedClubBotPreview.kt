package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.SQLException
import java.time.Clock
import java.util.UUID
import javax.sql.DataSource

enum class ManagedBotPermission { STATE, APPEARANCE, WELCOME, MENU, LINK }

/** Explicit synthetic policy. No environment or production configuration reader. */
class ManagedBotPreviewPolicy(
    val managerBotId: Long,
    entitledClubs: Set<Long>,
    guestsByClub: Map<Long, Set<Long>>,
) {
    private val clubs = entitledClubs.toSet()
    private val guests = guestsByClub.mapValues { (_, users) -> users.toSet() }

    init {
        require(
            managerBotId > 0 &&
                clubs.all { it > 0 } &&
                guests.keys.all { it in clubs } &&
                guests.values.all { ids -> ids.all { it > 0 } },
        )
    }

    internal fun entitled(club: Long) = club in clubs

    internal fun permits(
        club: Long,
        guest: Long,
    ) = guests[club]?.contains(guest) == true
}

/** Values come from the isolated manager transport, never from a cabinet command. */
data class ManagedBotEvidence(
    val updateId: Long,
    val requestId: UUID,
    val ownerTelegramId: Long,
    val botId: Long,
    val username: String,
    val credentialRevision: Long,
)

data class ManagedBotEndpoint(
    val id: UUID,
    val client: Long,
    val club: Long,
    val botId: Long,
    val credentialRevision: Long,
)

data class ManagedBotDelivery(
    val updateId: Long,
    val recipient: Long,
    val message: String,
)

sealed interface ManagedBotSendResult {
    data class Accepted(
        val messageId: Long,
    ) : ManagedBotSendResult

    data object Rejected : ManagedBotSendResult

    data object Unknown : ManagedBotSendResult
}

class ManagedClubBotPreview(
    private val source: DataSource,
    private val policy: ManagedBotPreviewPolicy,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun state(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = cabinet(actor, club) { it.state() }

    suspend fun navigationAvailable(
        actor: OnboardingActor,
        club: Long,
    ): Boolean =
        try {
            cabinet(actor, club) { it.authorizeNavigation() }
            true
        } catch (error: OnboardingFailure) {
            if (error.code !in setOf("not_found", "unauthorized", "forbidden")) throw error
            false
        }

    suspend fun command(
        actor: OnboardingActor,
        club: Long,
        body: JsonObject,
        key: String,
    ): JsonObject = cabinet(actor, club) { it.command(body, key) }

    suspend fun managerUpdate(
        managerBotId: Long,
        evidence: ManagedBotEvidence,
        credentialReady: Boolean,
    ) {
        if (managerBotId != policy.managerBotId) fail("forbidden")
        if (evidence.updateId < 0 || evidence.ownerTelegramId <= 0 || evidence.credentialRevision <= 0) {
            fail("validation_error")
        }
        if (evidence.botId <= 0 || evidence.botId == managerBotId || !USERNAME.matches(evidence.username)) {
            fail("validation_error")
        }
        transaction { sql ->
            val id =
                sql
                    .row("SELECT id FROM managed_club_bots WHERE request_id=?", evidence.requestId)
                    ?.uuid("id") ?: fail("not_found")
            val row = sql.findAndLock(id)
            if (row.uuid("request_id") != evidence.requestId) fail("not_found")
            val session =
                OnboardingSession(sql, OnboardingActor(evidence.ownerTelegramId, "manager-preview"), null, null, clock)
            ManagedClubBotCommands(
                session,
                row.long("client_id"),
                row.long("club_id"),
                policy,
            ).acceptEvidence(row, evidence, credentialReady)
        }
    }

    suspend fun resolve(id: UUID): ManagedBotEndpoint = transaction { sql -> sql.liveEndpoint(sql.findAndLock(id)) }

    suspend fun guest(
        endpoint: ManagedBotEndpoint,
        telegram: Long,
        client: Long?,
        club: Long?,
    ): JsonObject =
        transaction { sql ->
            val row = sql.findAndLock(endpoint.id)
            sql.requireEndpoint(row, endpoint, telegram)
            if (client != null && client != endpoint.client) fail("not_found")
            if (club != null && club != endpoint.club) fail("not_found")
            val user = sql.user(telegram)?.long("id")
            val clubRow = sql.row("SELECT * FROM clubs WHERE id=?", endpoint.club) ?: fail("not_found")
            val bookings =
                user
                    ?.takeIf { row["menu"] == "CLUB_AND_BOOKINGS" }
                    ?.let {
                        val session =
                            OnboardingSession(sql, OnboardingActor(telegram, endpoint.id.toString()), it, null, clock)
                        GuestCabinetSession(session, endpoint.club, clubRow).chatBookingViews()
                    }.orEmpty()
            buildJsonObject {
                put("clientId", endpoint.client.toString())
                put("clubId", endpoint.club.toString())
                put("clubName", clubRow["name"])
                put("appearance", row["appearance"])
                put("welcome", row["welcome"])
                put("menu", row["menu"])
                put("preview", true)
                put("publiclyAvailable", false)
                put("canBrowseCatalogue", false)
                if (row["menu"] == "CLUB_AND_BOOKINGS") {
                    put(
                        "bookings",
                        JsonArray(
                            bookings.map { booking ->
                                buildJsonObject {
                                    put("id", booking.id.toString())
                                    put("status", booking.status.name)
                                    put("businessDate", booking.businessDate.toString())
                                }
                            },
                        ),
                    )
                }
            }
        }

    suspend fun ingress(
        endpoint: ManagedBotEndpoint,
        updateId: Long,
        telegram: Long,
    ): Boolean =
        transaction { sql ->
            if (updateId < 0) fail("validation_error")
            val row = sql.findAndLock(endpoint.id)
            sql.requireEndpoint(row, endpoint, telegram)
            if (sql.row(
                    "SELECT 1 FROM managed_club_bot_updates WHERE connection_id=? AND update_id=?",
                    endpoint.id,
                    updateId,
                ) != null
            ) {
                return@transaction false
            }
            sql.update("INSERT INTO managed_club_bot_updates VALUES (?,?)", endpoint.id, updateId)
            sql.update(
                "INSERT INTO managed_club_bot_outbox VALUES (?,?,?,?,?,'PENDING',NULL)",
                endpoint.id,
                updateId,
                endpoint.credentialRevision,
                telegram,
                row["welcome"]?.ifBlank { "Предпросмотр гостевого кабинета" },
            )
            true
        }

    suspend fun dispatch(
        endpoint: ManagedBotEndpoint,
        send: (ManagedBotDelivery) -> ManagedBotSendResult,
    ): Boolean {
        val delivery = claim(endpoint) ?: return false
        deliver(endpoint, delivery) { send(delivery) }
        return true
    }

    /** Commit UNKNOWN before calling the transport. A crash or ambiguous answer is never retried automatically. */
    private suspend fun claim(endpoint: ManagedBotEndpoint): ManagedBotDelivery? =
        transaction { sql ->
            val row = sql.findAndLock(endpoint.id)
            if (sql.liveEndpoint(row) != endpoint) fail("not_found")
            val item =
                sql.row(
                    "SELECT update_id,recipient,message FROM managed_club_bot_outbox WHERE connection_id=? " +
                        "AND credential_revision=? AND status='PENDING' ORDER BY update_id LIMIT 1",
                    endpoint.id,
                    endpoint.credentialRevision,
                ) ?: return@transaction null
            sql.deliveryStatus(endpoint.id, item.long("update_id"), "PENDING", "UNKNOWN")
            ManagedBotDelivery(item.long("update_id"), item.long("recipient"), checkNotNull(item["message"]))
        }

    /** Serialize send-start with revoke/rotation. This transport is synchronous and synthetic only. */
    private suspend fun deliver(
        endpoint: ManagedBotEndpoint,
        delivery: ManagedBotDelivery,
        send: () -> ManagedBotSendResult,
    ) {
        transaction { sql ->
            val row = sql.findAndLock(endpoint.id)
            sql.requireEndpoint(row, endpoint, delivery.recipient)
            val item =
                sql.row(
                    "SELECT status,recipient,message,credential_revision FROM managed_club_bot_outbox " +
                        "WHERE connection_id=? AND update_id=?",
                    endpoint.id,
                    delivery.updateId,
                ) ?: fail("not_found")
            if (item["status"] != "UNKNOWN" || item.long("credential_revision") != endpoint.credentialRevision) {
                fail("not_found")
            }
            if (item.long("recipient") != delivery.recipient || item["message"] != delivery.message) fail("not_found")
            // UNKNOWN is durable, including if adapter throws or this transaction fails afterwards.
            when (val result = send()) {
                is ManagedBotSendResult.Accepted ->
                    if (result.messageId > 0) {
                        sql.deliveryStatus(endpoint.id, delivery.updateId, "UNKNOWN", "SENT", result.messageId)
                    }
                ManagedBotSendResult.Rejected -> sql.deliveryStatus(endpoint.id, delivery.updateId, "UNKNOWN", "FAILED")
                ManagedBotSendResult.Unknown -> Unit
            }
        }
    }

    private suspend fun <T> cabinet(
        actor: OnboardingActor,
        club: Long,
        block: (ManagedClubBotCommands) -> T,
    ): T =
        transaction { sql ->
            if (actor.connectionKey != "platform") fail("forbidden")
            val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val client =
                sql.row("SELECT client_id FROM client_clubs WHERE club_id=?", club)?.long("client_id")
                    ?: fail("not_found")
            val session = OnboardingSession(sql, actor, user, null, clock)
            session.lockActiveClient(client)
            sql.requireWorkingIdentity(actor, session.now, lock = true, afterLock = clock::instant)
            block(ManagedClubBotCommands(session, client, club, policy))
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

    private fun OnboardingSql.findAndLock(id: UUID): DbRow {
        val link = row("SELECT client_id FROM managed_club_bots WHERE id=?", id) ?: fail("not_found")
        val actor = OnboardingActor(0, "server")
        OnboardingSession(this, actor, null, null, clock).lockActiveClient(link.long("client_id"))
        return row("SELECT * FROM managed_club_bots WHERE id=?", id) ?: fail("not_found")
    }

    private fun OnboardingSql.liveEndpoint(row: DbRow): ManagedBotEndpoint {
        val client = row.long("client_id")
        val club = row.long("club_id")
        val session = OnboardingSession(this, OnboardingActor(0, "server"), null, null, clock)
        if (!policy.entitled(club) ||
            row["status"] != "CONNECTED" ||
            row.long("manager_bot_id") != policy.managerBotId
        ) {
            fail("not_found")
        }
        if (session.businessOwnerRef(client, club, row.long("creator_id")) != row["owner_ref"]) fail("not_found")
        return ManagedBotEndpoint(row.uuid("id"), client, club, row.long("bot_id"), row.long("credential_revision"))
    }

    private fun OnboardingSql.requireEndpoint(
        row: DbRow,
        endpoint: ManagedBotEndpoint,
        guest: Long,
    ) {
        if (liveEndpoint(row) != endpoint || !policy.permits(endpoint.club, guest)) fail("not_found")
    }

    private fun OnboardingSql.deliveryStatus(
        id: UUID,
        update: Long,
        from: String,
        to: String,
        messageId: Long? = null,
    ) {
        update(
            "UPDATE managed_club_bot_outbox SET status=?,message_id=? " +
                "WHERE connection_id=? AND update_id=? AND status=?",
            to,
            messageId,
            id,
            update,
            from,
        )
    }
}

internal val USERNAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")

internal fun DbRow.uuid(key: String): UUID = UUID.fromString(getValue(key))

internal fun OnboardingSession.lockActiveClient(clientId: Long) {
    val row = client(clientId, lock = true)
    if (!row.active() || row["archived_at"] != null) fail("not_found")
}
