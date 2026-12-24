package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

class GuestInvitationRepository(
    private val dataSource: DataSource,
    private val authority: GuestProgramAuthority,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun own(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = transaction(club) { GuestInvitationViews(this).own(provision(actor)) }

    suspend fun resolve(
        actor: OnboardingActor,
        club: Long,
        token: String,
        accept: Boolean,
    ): JsonObject = transaction(club) { GuestInvitationOperations(this, actor).resolve(token, accept) }

    suspend fun staff(
        actor: OnboardingActor,
        club: Long,
        search: String?,
        promoterOnly: Boolean = false,
    ): JsonObject =
        transaction(club) {
            val staff = access(actor, promoterOnly)
            if (!staff.canWork) fail("not_found")
            GuestInvitationViews(this).staff(staff, search?.trim()?.takeIf(String::isNotEmpty))
        }

    suspend fun issue(
        actor: OnboardingActor,
        club: Long,
        body: GuestInvitationIssue,
        command: GuestInvitationCommand,
        promoterOnly: Boolean = false,
    ): GuestInvitationIssued =
        transaction(club) {
            val staff = access(actor, promoterOnly)
            if (!staff.issue || (body.sendTelegram && !staff.deliver)) fail("not_found")
            GuestInvitationOperations(this, actor)
                .issue(staff, body, command)
                .also { sql.requireWorkingIdentity(actor, now, lock = true, afterLock = { now }) }
        }

    suspend fun manage(
        actor: OnboardingActor,
        club: Long,
        id: UUID,
        earlierExpiry: Instant?,
        command: GuestInvitationCommand?,
        promoterOnly: Boolean = false,
    ): GuestInvitationIssued =
        transaction(club) {
            val staff = access(actor, promoterOnly)
            if (!staff.issue && !staff.manage) fail("not_found")
            GuestInvitationOperations(this, actor)
                .manage(staff, id, earlierExpiry, command)
                .also { sql.requireWorkingIdentity(actor, now, lock = true, afterLock = { now }) }
        }

    suspend fun admit(
        actor: OnboardingActor,
        club: Long,
        id: UUID,
        byQr: Boolean,
        readmitVersion: Long? = null,
    ): JsonObject =
        transaction(club) {
            val staff = access(actor)
            if (!staff.admit) fail("not_found")
            GuestInvitationOperations(this, actor)
                .admit(staff, id, byQr, readmitVersion)
                .also { sql.requireWorkingIdentity(actor, now, lock = true, afterLock = { now }) }
        }

    suspend fun entrance(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = entranceTransaction(actor, club) { overview() }

    suspend fun entranceSearch(
        actor: OnboardingActor,
        club: Long,
        night: Long,
        query: String,
    ): JsonObject = entranceTransaction(actor, club) { search(night, query) }

    suspend fun entranceScan(
        actor: OnboardingActor,
        club: Long,
        night: Long,
        qr: UUID,
    ): JsonObject = entranceTransaction(actor, club) { scan(night, qr) }

    suspend fun entranceInviteArrival(
        actor: OnboardingActor,
        club: Long,
        night: Long,
        id: UUID,
        version: Long?,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
    ): JsonObject =
        entranceTransaction(actor, club) {
            admitInvitation(night, id, version, expectedUpdatedAt, expectedAttendanceVersion)
        }

    suspend fun entranceGuestArrival(
        actor: OnboardingActor,
        club: Long,
        night: Long,
        id: Long,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
        expectedInvitationUpdatedAt: Instant?,
    ): JsonObject =
        entranceTransaction(actor, club) {
            admitGuest(night, id, expectedUpdatedAt, expectedAttendanceVersion, expectedInvitationUpdatedAt)
        }

    suspend fun entranceBookingArrival(
        actor: OnboardingActor,
        club: Long,
        night: Long,
        id: UUID,
        expectedUpdatedAt: Instant,
        expectedAttendanceVersion: Long?,
    ): JsonObject =
        entranceTransaction(actor, club) { admitBooking(night, id, expectedUpdatedAt, expectedAttendanceVersion) }

    private suspend fun entranceTransaction(
        actor: OnboardingActor,
        club: Long,
        block: EntranceWorkspace.() -> JsonObject,
    ): JsonObject =
        transaction(club) {
            val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            EntranceWorkspace(this, actor, OnboardingSession(sql, actor, user, null, clock)).block()
        }

    suspend fun recordDelivery(
        club: Long,
        receipt: GuestInvitationReceipt,
        status: String,
    ) {
        transaction(club) { GuestInvitationReceipts(this).delivered(receipt, status) }
    }

    private fun GuestInvitationScope.access(
        actor: OnboardingActor,
        promoterOnly: Boolean = false,
    ): GuestInvitationStaff {
        val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
        if (promoterOnly) {
            if (!sql.guestProgramPresent) fail("not_found")
            OnboardingSession(sql, actor, user, null, clock).promoterAssignment(client, club)
            sql.requireWorkingIdentity(actor, now)
            return GuestInvitationStaff(user, issue = true, manage = false, deliver = false, admit = false)
        }
        return GuestInvitationStaff(
            user,
            authority.allowed(sql, actor, club, "invitations.issue"),
            authority.allowed(sql, actor, club, "invitations.manage"),
            authority.allowed(sql, actor, club, "invitations.deliver"),
            authority.allowed(sql, actor, club, "invitations.checkin"),
        )
    }

    private suspend fun <T> transaction(
        club: Long,
        block: GuestInvitationScope.() -> T,
    ): T =
        withContext(dispatcher) {
            dataSource.connection.use { connection ->
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                try {
                    val client =
                        sql
                            .row("SELECT client_id FROM client_working_clubs WHERE club_id=?", club)
                            ?.long("client_id") ?: fail("not_found")
                    sql.row(
                        "SELECT id FROM clients WHERE id=? AND archived_at IS NULL AND is_active=TRUE FOR UPDATE",
                        client,
                    ) ?: fail("not_found")
                    val current =
                        sql.row(
                            "SELECT c.name FROM clubs c JOIN client_working_clubs w ON w.club_id=c.id " +
                                "WHERE c.id=? AND w.client_id=? AND c.is_active=FALSE",
                            club,
                            client,
                        ) ?: fail("not_found")
                    val scope = GuestInvitationScope(sql, club, client, checkNotNull(current["name"]), clock)
                    val result = scope.block()
                    currentCoroutineContext().ensureActive()
                    sql.invitationDeadline?.let { if (clock.instant() >= it) fail("invalid_transition") }
                    sql.workingNightDeadline?.let { if (clock.instant() >= it) fail("invalid_transition") }
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}

data class GuestInvitationIssue(
    val night: Long,
    val name: String,
    val conditions: String,
    val earlierExpiry: Instant?,
    val recipientTelegramId: Long?,
    val sendTelegram: Boolean,
)

data class GuestInvitationIssued(
    val invitation: JsonObject,
    val token: String? = null,
    val recipientTelegramId: Long? = null,
    val delivery: String? = null,
    val receipt: GuestInvitationReceipt? = null,
)

internal data class GuestInvitationStaff(
    val user: Long,
    val issue: Boolean,
    val manage: Boolean,
    val deliver: Boolean,
    val admit: Boolean,
) {
    val canWork get() = issue || manage || admit
}

internal class GuestInvitationScope(
    val sql: OnboardingSql,
    val club: Long,
    val client: Long,
    val clubName: String,
    private val clock: Clock,
) {
    val now: Instant get() = clock.instant()

    fun provision(actor: OnboardingActor) = sql.provision(actor)
}
