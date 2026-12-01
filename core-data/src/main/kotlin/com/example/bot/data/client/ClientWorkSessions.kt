package com.example.bot.data.client

import com.example.bot.data.client.onboarding.MANAGER_AUTH_SECONDS
import com.example.bot.data.client.onboarding.OnboardingSql
import com.example.bot.data.client.onboarding.instant
import com.example.bot.data.client.onboarding.updateLock
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.HexFormat
import javax.sql.DataSource

/** Grant-free authentication evidence, built by the platform session store only. */
class ClientWorkSession internal constructor(
    val telegramUserId: Long,
    val connectionKey: String,
    val validUntil: Instant,
    internal val fingerprint: String,
) {
    fun validFor(
        telegramId: Long,
        connection: String,
        now: Instant,
    ): Boolean = telegramUserId == telegramId && connectionKey == connection && now < validUntil
}

class ClientWorkSessions(
    private val source: DataSource,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    private val random = SecureRandom()

    suspend fun open(
        telegramId: Long,
        canonicalProof: String,
        provedAt: Instant,
    ): String? =
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                val user = sql.user(telegramId)?.longId() ?: return@use null
                sql.lockActor(user)
                val now = clock.instant()
                if (provedAt > now || now >= provedAt.plusSeconds(MANAGER_AUTH_SECONDS)) return@use null
                val launch = launchFingerprint(canonicalProof)
                if (ended(sql, launch)) return@use null
                if (sql.row("SELECT 1 FROM client_work_sessions WHERE launch_digest=?", launch) != null) return@use null
                val token =
                    Base64.getUrlEncoder().withoutPadding().encodeToString(
                        ByteArray(WORK_TOKEN_BYTES).also(random::nextBytes),
                    )
                sql.update("DELETE FROM client_work_sessions WHERE expires_at<=?", now)
                sql.update("DELETE FROM client_ended_work_launches WHERE expires_at<=?", now)
                sql.update(
                    "INSERT INTO client_work_sessions(token_digest,launch_digest,user_id,connection_key," +
                        "issued_at,last_seen_at,expires_at) VALUES (?,?,?,'platform',?,?,?)",
                    digest(token),
                    launch,
                    user,
                    now,
                    now,
                    now.plus(MAXIMUM),
                )
                connection.commit()
                token
            }
        }

    suspend fun use(
        token: String,
        telegramId: Long,
        active: Boolean,
    ): ClientWorkSession? =
        withContext(dispatcher) {
            if (!TOKEN.matches(token)) return@withContext null
            val fingerprint = digest(token)
            source.connection.use { connection ->
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                val user = sql.user(telegramId)?.longId() ?: return@use null
                if (active &&
                    sql.row(
                        "SELECT 1 FROM client_work_sessions WHERE token_digest=? AND user_id=? FOR UPDATE",
                        fingerprint,
                        user,
                    ) == null
                ) {
                    return@use null
                }
                val now = clock.instant()
                if (active &&
                    sql.update(
                        "UPDATE client_work_sessions SET last_seen_at=GREATEST(last_seen_at,?) WHERE token_digest=? " +
                            "AND user_id=? AND connection_key='platform' " +
                            "AND revoked=FALSE AND expires_at>? AND last_seen_at>?",
                        now,
                        fingerprint,
                        user,
                        now,
                        now.minus(INACTIVITY),
                    ) != 1
                ) {
                    return@use null
                }
                val expiry = readWorkSessionExpiry(sql, fingerprint, user, now) ?: return@use null
                connection.commit()
                ClientWorkSession(telegramId, "platform", expiry, fingerprint)
            }
        }

    suspend fun revokedLaunch(canonicalProof: String): Boolean =
        withContext(dispatcher) {
            source.connection.use { connection -> ended(OnboardingSql(connection), launchFingerprint(canonicalProof)) }
        }

    private fun ended(
        sql: OnboardingSql,
        launch: String,
    ): Boolean =
        sql.row(
            "SELECT 1 FROM client_ended_work_launches WHERE launch_digest=? " +
                "UNION ALL SELECT 1 FROM client_work_sessions WHERE launch_digest=? AND revoked=TRUE",
            launch,
            launch,
        ) != null

    suspend fun end(
        token: String?,
        telegramId: Long,
        canonicalProof: String,
        provedAt: Instant,
    ) {
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                val user = sql.user(telegramId)?.longId() ?: return@use
                sql.lockActor(user)
                if (token != null && TOKEN.matches(token)) {
                    sql.update(
                        "UPDATE client_work_sessions SET revoked=TRUE WHERE token_digest=? AND user_id=?",
                        digest(token),
                        user,
                    )
                }
                val launch = launchFingerprint(canonicalProof)
                sql.update(
                    "UPDATE client_work_sessions SET revoked=TRUE WHERE launch_digest=? AND user_id=?",
                    launch,
                    user,
                )
                val expiry = provedAt.plusSeconds(MANAGER_AUTH_SECONDS)
                if (clock.instant() < expiry && !ended(sql, launch)) {
                    sql.update(
                        "INSERT INTO client_ended_work_launches(launch_digest,expires_at) VALUES (?,?)",
                        launch,
                        expiry,
                    )
                }
                connection.commit()
            }
        }
    }

    companion object {
        private const val WORK_TOKEN_BYTES = 32
        val MAXIMUM: Duration = Duration.ofHours(12)
        private val TOKEN = Regex("[A-Za-z0-9_-]{43}")
    }
}

internal fun readWorkSessionExpiry(
    sql: OnboardingSql,
    fingerprint: String,
    user: Long,
    now: Instant,
    lock: Boolean = false,
): Instant? =
    sql
        .row(
            "SELECT expires_at,last_seen_at FROM client_work_sessions WHERE token_digest=? AND user_id=? " +
                "AND connection_key='platform' AND revoked=FALSE AND expires_at>? AND last_seen_at>?" +
                if (lock) sql.updateLock() else "",
            fingerprint,
            user,
            now,
            now.minus(INACTIVITY),
        )?.let { row ->
            minOf(row.instant("expires_at"), row.instant("last_seen_at").plus(INACTIVITY))
        }

private val INACTIVITY: Duration = Duration.ofHours(2)

private fun Map<String, String?>.longId(): Long = checkNotNull(this["id"]).toLong()

private fun digest(value: String): String =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.encodeToByteArray()))

private fun launchFingerprint(proof: String): String = digest(proof.lowercase(java.util.Locale.ROOT))
