package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.nio.file.Path
import java.time.Clock
import javax.sql.DataSource

interface ClubStaffTaskRepository {
    suspend fun staffTasks(
        actor: OnboardingActor,
        club: Long,
        task: Long?,
    ): JsonObject

    suspend fun staffTaskCommand(
        actor: OnboardingActor,
        club: Long,
        task: Long?,
        body: JsonObject,
        key: String,
    ): JsonObject

    suspend fun authorizeStaffTaskUpload(
        actor: OnboardingActor,
        club: Long,
        task: Long,
    )

    suspend fun uploadStaffTaskPhoto(
        actor: OnboardingActor,
        club: Long,
        task: Long,
        photo: StaffTaskPhotoUpload,
    ): JsonObject

    suspend fun staffTaskPhoto(
        actor: OnboardingActor,
        club: Long,
        task: Long,
        photo: String,
    ): ByteArray
}

data class StaffTaskPhotoUpload(
    val key: String,
    val type: String,
    val hash: String,
    val source: Path,
)

internal class JdbcClubStaffTaskRepository(
    private val dataSource: DataSource,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) : ClubStaffTaskRepository {
    override suspend fun staffTasks(
        actor: OnboardingActor,
        club: Long,
        task: Long?,
    ): JsonObject = staffTaskTransaction(actor, club) { it.read(task) }

    override suspend fun staffTaskCommand(
        actor: OnboardingActor,
        club: Long,
        task: Long?,
        body: JsonObject,
        key: String,
    ): JsonObject = staffTaskTransaction(actor, club) { it.command(task, body, key) }

    override suspend fun authorizeStaffTaskUpload(
        actor: OnboardingActor,
        club: Long,
        task: Long,
    ) = staffTaskTransaction(actor, club) { it.uploadPrecondition(task) }

    override suspend fun uploadStaffTaskPhoto(
        actor: OnboardingActor,
        club: Long,
        task: Long,
        photo: StaffTaskPhotoUpload,
    ): JsonObject =
        staffTaskTransaction(actor, club) { it.upload(task, photo.type, photo.hash, photo.source, photo.key) }

    override suspend fun staffTaskPhoto(
        actor: OnboardingActor,
        club: Long,
        task: Long,
        photo: String,
    ): ByteArray = staffTaskTransaction(actor, club) { it.photo(task, photo) }

    private suspend fun <T> staffTaskTransaction(
        actor: OnboardingActor,
        club: Long,
        operation: (ClubStaffTasks) -> T,
    ): T =
        withContext(dispatcher) {
            if (actor.telegramUserId <= 0 || actor.connectionKey != "platform") fail("forbidden")
            val context = currentCoroutineContext()
            dataSource.onboardingTransaction(
                readOnly = false,
                beforeCommit = {
                    context.ensureActive()
                    it.requireWorkingIdentity(actor, clock.instant(), lock = true, afterLock = clock::instant)
                },
            ) { sql ->
                val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                sql.lockActor(user)
                val session = OnboardingSession(sql, actor, user, null, clock)
                operation(ClubStaffTasks(session, club))
            }
        }
}
