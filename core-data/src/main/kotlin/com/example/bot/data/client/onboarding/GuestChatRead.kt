package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import java.math.BigDecimal
import java.sql.Connection
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import javax.sql.DataSource

/** Read-only snapshots of the same published club, owner, booking and invitation state as the guest cabinet. */
class GuestChatRead internal constructor(
    private val dataSource: DataSource,
    private val publication: GuestPublication,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) {
    suspend fun bookings(actor: OnboardingActor): List<GuestChatBooking> =
        chatRead(actor) { sql, user, clubs ->
            val session = OnboardingSession(sql, actor, user, null, clock)
            clubs
                .flatMap { club -> GuestCabinetSession(session, club.long("id"), club).chatBookingViews() }
                .sortedWith(compareBy<GuestChatBooking> { it.arrival ?: it.startsAt }.thenBy { it.id })
                .take(GUEST_CHAT_LIMIT)
        }

    suspend fun invitationClubs(actor: OnboardingActor): List<GuestChatClub> =
        chatRead(actor) { sql, user, clubs ->
            clubs
                .asSequence()
                .map { club ->
                    GuestInvitationScope(
                        sql,
                        club.long("id"),
                        club.long("client_id"),
                        checkNotNull(club["name"]),
                        clock,
                    )
                }.filter { GuestInvitationViews(it).hasActiveChatInvitation(user) }
                .take(GUEST_CHAT_LIMIT)
                .map { GuestChatClub(it.club, it.clubName) }
                .toList()
        }

    private suspend fun <T> chatRead(
        actor: OnboardingActor,
        block: (OnboardingSql, Long, List<DbRow>) -> List<T>,
    ): List<T> =
        withContext(dispatcher) {
            if (!publication.accepts(actor)) fail("not_found")
            dataSource.connection.use { connection ->
                connection.isReadOnly = true
                connection.transactionIsolation = Connection.TRANSACTION_REPEATABLE_READ
                connection.autoCommit = false
                try {
                    val sql = OnboardingSql(connection)
                    val user = sql.user(actor.telegramUserId)?.long("id") ?: return@use emptyList()
                    block(sql, user, sql.publishedGuestClubs(publication, null))
                } finally {
                    connection.rollback()
                }
            }
        }
}

internal fun OnboardingSql.publishedGuestClubs(
    publication: GuestPublication,
    network: Long?,
): List<DbRow> {
    val ids = publication.clubIds.sorted()
    if (ids.isEmpty()) return emptyList()
    val client = network ?: publication.clientId
    val filter = if (client == null) "" else " AND w.client_id=?"
    val arguments = if (client == null) ids else ids + client
    // An onboarding label can be internal. Only an owner save makes it a guest network name.
    val networkName =
        if (network == null) "" else "CASE WHEN a.display_name_version>1 THEN a.display_name END AS network_name,"
    return rowsWithArguments(
        "SELECT c.id,c.name,c.timezone,w.client_id,$networkName" +
            "p.city,p.address,p.unit FROM clubs c " +
            "JOIN client_working_clubs w ON w.club_id=c.id " +
            "JOIN clients a ON a.id=w.client_id " +
            "LEFT JOIN client_direct_club_profiles p ON p.club_id=c.id " +
            "WHERE c.is_active=FALSE AND a.is_active=TRUE AND a.archived_at IS NULL " +
            "AND c.id IN (${ids.joinToString(",") { "?" }})$filter ORDER BY LOWER(c.name),c.id",
        arguments,
    )
}

data class GuestChatClub(
    val id: Long,
    val name: String,
)

data class GuestChatBooking(
    val id: UUID,
    val club: GuestChatClub,
    val businessDate: LocalDate,
    val zone: ZoneId,
    val startsAt: Instant,
    val endsAt: Instant,
    val table: Long,
    val arrival: Instant?,
    val status: GuestChatBookingStatus,
    val deposit: GuestChatDeposit,
)

enum class GuestChatBookingStatus { BOOKED, SEATED, ARRIVED, ENTRY_UNCONFIRMED, WAITING_EXPIRED }

data class GuestChatDeposit(
    val base: BigDecimal,
    val agreed: BigDecimal?,
    val includedGuests: Int?,
    val extra: BigDecimal?,
)

internal const val GUEST_CHAT_LIMIT = 3
