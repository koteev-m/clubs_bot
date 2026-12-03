package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import java.sql.Connection
import java.time.Clock
import javax.sql.DataSource

/** Media visibility and bytes share a fresh snapshot without taking booking admission locks. */
class GuestShowcaseAccess internal constructor(
    private val dataSource: DataSource,
    private val publication: GuestPublication,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) {
    suspend fun image(
        actor: OnboardingActor,
        scope: ShowcaseScope,
        id: String,
        variant: ShowcaseVariant,
    ): GuestHallPlan =
        withContext(dispatcher) {
            if (!publication.accepts(actor)) fail("not_found")
            if (scope.clubId !in publication.clubIds) fail("not_found")
            dataSource.connection.use { connection ->
                connection.isReadOnly = true
                connection.transactionIsolation = Connection.TRANSACTION_REPEATABLE_READ
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                try {
                    val club =
                        sql.row(
                            "SELECT c.*,w.client_id FROM clubs c JOIN client_working_clubs w ON w.club_id=c.id " +
                                "JOIN clients a ON a.id=w.client_id WHERE c.id=? AND c.is_active=FALSE " +
                                "AND a.is_active=TRUE AND a.archived_at IS NULL",
                            scope.clubId,
                        ) ?: fail("not_found")
                    if (!publication.allowsClient(club.long("client_id"))) fail("not_found")
                    scope.nightId?.let {
                        val session = OnboardingSession(sql, actor, null, null, clock)
                        val guest = GuestCabinetSession(session, scope.clubId, club)
                        if (guest.night(it, lockEvent = false).end <= guest.now) fail("not_found")
                    }
                    val records = ShowcaseRecords(sql, scope)
                    if (records.published()?.references?.any { it.assetId == id } != true) fail("not_found")
                    records.bytes(id, variant)
                } finally {
                    connection.rollback()
                }
            }
        }
}
