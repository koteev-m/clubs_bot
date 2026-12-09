package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Clock
import javax.sql.DataSource

/** Shared Telegram backoff for both opt-in workers of the configured main bot. */
class PersonalNoticePacing(
    private val source: DataSource,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun ready(): Boolean =
        withContext(dispatcher) {
            source.connection.use { connection ->
                val row =
                    checkNotNull(
                        OnboardingSql(connection).row("SELECT available_at FROM personal_notice_pacing WHERE id=1"),
                    )
                row["available_at"] == null || row.instant("available_at") <= clock.instant()
            }
        }

    suspend fun defer(seconds: Long) {
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.autoCommit = true
                val deadline = clock.instant().plusSeconds(seconds)
                OnboardingSql(connection).update(
                    "UPDATE personal_notice_pacing SET available_at=? WHERE id=1 " +
                        "AND (available_at IS NULL OR available_at<?)",
                    deadline,
                    deadline,
                )
            }
        }
    }
}
