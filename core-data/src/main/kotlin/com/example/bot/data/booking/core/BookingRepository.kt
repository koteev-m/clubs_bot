package com.example.bot.data.booking.core

import com.example.bot.data.booking.BookingHoldsTable
import com.example.bot.data.booking.BookingStatus
import com.example.bot.data.booking.BookingsTable
import com.example.bot.data.booking.EventsTable
import com.example.bot.data.booking.TablesTable
import com.example.bot.data.db.isRetryLimitExceeded
import com.example.bot.data.db.isUniqueViolation
import com.example.bot.data.db.withTxRetry
import com.example.bot.data.privacy.unmappedClub
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.JoinType
import org.jetbrains.exposed.sql.ResultRow
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNotNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.SqlExpressionBuilder.lessEq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.like
import org.jetbrains.exposed.sql.SqlExpressionBuilder.neq
import org.jetbrains.exposed.sql.Transaction
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.deleteWhere
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.lowerCase
import org.jetbrains.exposed.sql.or
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.transactions.experimental.newSuspendedTransaction
import org.jetbrains.exposed.sql.update
import java.math.BigDecimal
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.Locale
import java.util.UUID
import kotlin.time.Duration.Companion.seconds

private val ACTIVE_STATUSES = listOf(BookingStatus.BOOKED.name, BookingStatus.SEATED.name)
private const val HOLD_SLOT_LOCK_NAMESPACE = "booking_hold_slot"
private const val MAX_HOLD_GUESTS = 50

private val holdsWithTables =
    BookingHoldsTable.join(
        TablesTable,
        joinType = JoinType.INNER,
        onColumn = BookingHoldsTable.tableId,
        otherColumn = TablesTable.id,
    )

private fun tableClubId(
    tableId: Long,
    lock: Boolean = false,
): Long? {
    val query = TablesTable.selectAll().where { TablesTable.id eq tableId }
    return (if (lock) query.forUpdate() else query).singleOrNull()?.get(TablesTable.clubId)
}

sealed interface BookingCancellationResult {
    data class Cancelled(
        val record: BookingRecord,
    ) : BookingCancellationResult

    data class AlreadyCancelled(
        val record: BookingRecord,
    ) : BookingCancellationResult

    data class ConflictingStatus(
        val record: BookingRecord,
    ) : BookingCancellationResult

    data object NotFound : BookingCancellationResult
}

interface PaymentsBookingRepository {
    suspend fun cancel(
        bookingId: UUID,
        clubId: Long,
    ): BookingCancellationResult
}

class BookingRepository(
    private val db: Database,
    private val clock: Clock = Clock.systemUTC(),
) : PaymentsBookingRepository {
    suspend fun findById(id: UUID): BookingRecord? =
        withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                BookingsTable
                    .selectAll()
                    .where { (BookingsTable.id eq id) and unmappedClub(BookingsTable.clubId) }
                    .limit(1)
                    .firstOrNull()
                    ?.toBookingRecord()
            }
        }

    suspend fun findByIdempotencyKey(key: String): BookingRecord? =
        withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                BookingsTable
                    .selectAll()
                    .where { (BookingsTable.idempotencyKey eq key) and unmappedClub(BookingsTable.clubId) }
                    .limit(1)
                    .firstOrNull()
                    ?.toBookingRecord()
            }
        }

    suspend fun existsActiveFor(
        tableId: Long,
        slotStart: Instant,
        slotEnd: Instant,
    ): Boolean {
        val start = slotStart.toOffsetDateTime()
        val end = slotEnd.toOffsetDateTime()
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                BookingsTable
                    .selectAll()
                    .where {
                        (BookingsTable.tableId eq tableId) and
                            (BookingsTable.slotStart eq start) and
                            (BookingsTable.slotEnd eq end) and
                            (BookingsTable.status inList ACTIVE_STATUSES)
                    }.empty()
                    .not()
            }
        }
    }

    suspend fun createBooked(
        clubId: Long,
        tableId: Long,
        slotStart: Instant,
        slotEnd: Instant,
        guests: Int,
        minRate: BigDecimal,
        idempotencyKey: String,
        guestUserId: Long? = null,
        promoterUserId: Long? = null,
    ): BookingCoreResult<BookingRecord> {
        val start = slotStart.toOffsetDateTime()
        val end = slotEnd.toOffsetDateTime()
        return try {
            legacyBookingTransaction(db) {
                if (legacyReservationFenced(tableId, slotStart, slotEnd)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.LegacyWriterFenced)
                }
                acquireHoldSlotLockIfPostgres(tableId, start, end)
                val existingByKey =
                    BookingsTable
                        .selectAll()
                        .where { BookingsTable.idempotencyKey eq idempotencyKey }
                        .limit(1)
                        .firstOrNull()
                if (existingByKey != null) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(
                        BookingCoreError.IdempotencyConflict,
                    )
                }
                if (LegacyBookingAdmission().exceedsMappedCapacity(tableId, guests)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.TableOccupied)
                }
                val activeExists =
                    BookingsTable
                        .selectAll()
                        .where {
                            (BookingsTable.tableId eq tableId) and
                                (BookingsTable.slotStart eq start) and
                                (BookingsTable.slotEnd eq end) and
                                (BookingsTable.status inList ACTIVE_STATUSES)
                        }.empty()
                        .not()
                if (activeExists) {
                    BookingCoreResult.Failure(BookingCoreError.DuplicateActiveBooking)
                } else {
                    BookingCoreResult.Success(
                        insertBooking(
                            clubId = clubId,
                            tableId = tableId,
                            slotStart = start,
                            slotEnd = end,
                            guests = guests,
                            minRate = minRate,
                            idempotencyKey = idempotencyKey,
                            guestUserId = guestUserId,
                            promoterUserId = promoterUserId,
                        ),
                    )
                }
            }
        } catch (ex: Throwable) {
            when {
                ex.isUniqueViolation() ->
                    BookingCoreResult.Failure(
                        determineConflictError(tableId, start, end, idempotencyKey),
                    )
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }
    }

    suspend fun confirmFromHold(
        holdId: UUID,
        idempotencyKey: String,
        guestUserId: Long? = null,
        promoterUserId: Long? = null,
    ): BookingCoreResult<BookingRecord> =
        try {
            legacyBookingTransaction(db) {
                val initialHold =
                    BookingHoldsTable
                        .selectAll()
                        .where { BookingHoldsTable.id eq holdId }
                        .limit(1)
                        .firstOrNull()
                        ?: return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)

                val tableId = initialHold[BookingHoldsTable.tableId]
                val slotStart = initialHold[BookingHoldsTable.slotStart]
                val slotEnd = initialHold[BookingHoldsTable.slotEnd]
                if (legacyReservationFenced(initialHold)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.LegacyWriterFenced)
                }
                acquireHoldSlotLockIfPostgres(tableId, slotStart, slotEnd)

                val now = Instant.now(clock)
                val holdRow =
                    BookingHoldsTable
                        .selectAll()
                        .where { BookingHoldsTable.id eq holdId }
                        .limit(1)
                        .firstOrNull()
                        ?: return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)

                if (!sameHoldSlot(initialHold, holdRow) ||
                    holdRow[BookingHoldsTable.eventId] != initialHold[BookingHoldsTable.eventId]
                ) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
                }
                val expiresAt = holdRow[BookingHoldsTable.expiresAt].toInstant()
                BookingHoldsTable.deleteWhere { BookingHoldsTable.id eq holdId }
                if (expiresAt.isBefore(now)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldExpired)
                }

                val existingByKey =
                    BookingsTable
                        .selectAll()
                        .where { BookingsTable.idempotencyKey eq idempotencyKey }
                        .limit(1)
                        .firstOrNull()
                if (existingByKey != null) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.IdempotencyConflict)
                }

                val hasActiveBooking =
                    BookingsTable
                        .selectAll()
                        .where {
                            (BookingsTable.tableId eq tableId) and
                                (BookingsTable.slotStart eq slotStart) and
                                (BookingsTable.slotEnd eq slotEnd) and
                                (BookingsTable.status inList ACTIVE_STATUSES)
                        }.empty()
                        .not()
                if (hasActiveBooking) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(
                        BookingCoreError.DuplicateActiveBooking,
                    )
                }

                val hasActiveHold =
                    BookingHoldsTable
                        .selectAll()
                        .where {
                            (BookingHoldsTable.id neq holdId) and
                                (BookingHoldsTable.tableId eq tableId) and
                                (BookingHoldsTable.slotStart eq slotStart) and
                                (BookingHoldsTable.slotEnd eq slotEnd) and
                                (BookingHoldsTable.expiresAt greater now.toOffsetDateTime())
                        }.empty()
                        .not()
                if (hasActiveHold) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.ActiveHoldExists)
                }

                val tableRow =
                    TablesTable
                        .selectAll()
                        .where { TablesTable.id eq tableId }
                        .limit(1)
                        .firstOrNull()
                        ?: return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.TableNotFound)

                BookingCoreResult.Success(
                    insertBooking(
                        clubId = tableRow[TablesTable.clubId],
                        tableId = tableId,
                        slotStart = slotStart,
                        slotEnd = slotEnd,
                        guests = holdRow[BookingHoldsTable.guestsCount],
                        minRate = holdRow[BookingHoldsTable.minDeposit],
                        idempotencyKey = idempotencyKey,
                        guestUserId = guestUserId,
                        promoterUserId = promoterUserId,
                    ),
                )
            }
        } catch (ex: Throwable) {
            when {
                ex.isUniqueViolation() ->
                    BookingCoreResult.Failure(BookingCoreError.DuplicateActiveBooking)
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }

    internal suspend fun confirmCanonicalHold(
        scope: CanonicalBookingScope,
        holdId: UUID,
        idempotencyKey: String,
    ): BookingCoreResult<BookingRecord> =
        canonicalBookingTransaction(db) {
            val command = scope.command(CanonicalBookingOperation.CONFIRM, idempotencyKey, holdId)
            val initialClub =
                holdsWithTables.selectAll().where { BookingHoldsTable.id eq holdId }.singleOrNull()?.get(
                    TablesTable.clubId,
                )
            val canonical = CanonicalBookingTransaction(scope, clock)
            val userId =
                canonical.lockClub(initialClub, command)
                    ?: return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            canonical.receipt(command)?.let {
                return@canonicalBookingTransaction replayCanonicalBooking(scope, userId, command, it)
            }
            // Discover the slot only under the club lock. Check the locked row again before consuming it.
            val hold =
                BookingHoldsTable.selectAll().where { BookingHoldsTable.id eq holdId }.singleOrNull()
                    ?: return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            if (hold[BookingHoldsTable.holderUserId] != userId || !canonical.ownsHold(holdId)) {
                return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            }
            val tableId = hold[BookingHoldsTable.tableId]
            val start = hold[BookingHoldsTable.slotStart]
            val end = hold[BookingHoldsTable.slotEnd]
            val night =
                canonical.matchingNight(start.toInstant(), end.toInstant())
                    ?: return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.EventNotFound)
            canonical.tableConflict(tableId, night)?.let {
                return@canonicalBookingTransaction BookingCoreResult.Failure(it)
            }
            acquireHoldSlotLockIfPostgres(tableId, start, end)
            if (tableClubId(tableId, lock = true) != scope.clubId) {
                return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            }
            val current =
                BookingHoldsTable
                    .selectAll()
                    .where { BookingHoldsTable.id eq holdId }
                    .forUpdate()
                    .singleOrNull()
                    ?: return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            if (current[BookingHoldsTable.holderUserId] != userId ||
                current[BookingHoldsTable.eventId] != scope.eventId ||
                !sameHoldSlot(hold, current)
            ) {
                return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            }
            canonical.tableConflict(tableId, night)?.let {
                return@canonicalBookingTransaction BookingCoreResult.Failure(it)
            }
            val now = clock.instant()
            if (!current[BookingHoldsTable.expiresAt].toInstant().isAfter(now) || !end.toInstant().isAfter(now)) {
                return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.HoldExpired)
            }
            canonical.conflict(tableId, start.toInstant(), end.toInstant(), now, holdId)?.let {
                return@canonicalBookingTransaction BookingCoreResult.Failure(it)
            }
            val booking =
                insertBooking(
                    clubId = scope.clubId,
                    tableId = tableId,
                    slotStart = start,
                    slotEnd = end,
                    guests = current[BookingHoldsTable.guestsCount],
                    minRate = current[BookingHoldsTable.minDeposit],
                    idempotencyKey = canonicalStorageKey(),
                    guestUserId = userId,
                    promoterUserId = null,
                    canonicalEventId = scope.eventId,
                )
            check(BookingHoldsTable.deleteWhere { BookingHoldsTable.id eq holdId } == 1)
            canonical.record(command, booking.id)
            BookingCoreResult.Success(booking)
        }

    private fun replayCanonicalBooking(
        scope: CanonicalBookingScope,
        userId: Long,
        command: CanonicalBookingCommand,
        receipt: CanonicalBookingReceipt,
    ): BookingCoreResult<BookingRecord> {
        if (receipt.requestHash !=
            command.requestHash
        ) {
            return BookingCoreResult.Failure(BookingCoreError.IdempotencyConflict)
        }
        val booking =
            BookingsTable
                .selectAll()
                .where {
                    (BookingsTable.id eq receipt.resultId) and (BookingsTable.clubId eq scope.clubId) and
                        (BookingsTable.guestUserId eq userId)
                }.singleOrNull()
        return booking?.let { BookingCoreResult.Success(it.toBookingRecord()) }
            ?: BookingCoreResult.Failure(BookingCoreError.BookingNotFound)
    }

    suspend fun setStatus(
        id: UUID,
        newStatus: BookingStatus,
    ): BookingCoreResult<BookingRecord> =
        try {
            legacyBookingTransaction(db) {
                if (newStatus.name in ACTIVE_STATUSES && LegacyBookingAdmission().fencesBooking(id)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.LegacyWriterFenced)
                }
                updateStatusInternal(id, newStatus)?.let { BookingCoreResult.Success(it) }
                    ?: BookingCoreResult.Failure(BookingCoreError.BookingNotFound)
            }
        } catch (ex: Throwable) {
            when {
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }

    override suspend fun cancel(
        bookingId: UUID,
        clubId: Long,
    ): BookingCancellationResult {
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                val currentRow =
                    BookingsTable
                        .selectAll()
                        .where { (BookingsTable.id eq bookingId) and (BookingsTable.clubId eq clubId) }
                        .limit(1)
                        .firstOrNull()
                        ?: return@newSuspendedTransaction BookingCancellationResult.NotFound
                val currentStatus = BookingStatus.valueOf(currentRow[BookingsTable.status])
                when (currentStatus) {
                    BookingStatus.CANCELLED -> BookingCancellationResult.AlreadyCancelled(currentRow.toBookingRecord())
                    BookingStatus.BOOKED -> {
                        val updated =
                            BookingsTable.update({
                                (BookingsTable.id eq bookingId) and
                                    (BookingsTable.status eq BookingStatus.BOOKED.name)
                            }) {
                                it[status] = BookingStatus.CANCELLED.name
                                it[updatedAt] = Instant.now(clock).toOffsetDateTime()
                            }
                        if (updated == 0) {
                            val refreshed =
                                BookingsTable
                                    .selectAll()
                                    .where { (BookingsTable.id eq bookingId) and (BookingsTable.clubId eq clubId) }
                                    .limit(1)
                                    .firstOrNull()
                                    ?: return@newSuspendedTransaction BookingCancellationResult.NotFound
                            val refreshedStatus = BookingStatus.valueOf(refreshed[BookingsTable.status])
                            when (refreshedStatus) {
                                BookingStatus.CANCELLED ->
                                    BookingCancellationResult.AlreadyCancelled(
                                        refreshed.toBookingRecord(),
                                    )
                                BookingStatus.BOOKED ->
                                    BookingCancellationResult.ConflictingStatus(
                                        refreshed.toBookingRecord(),
                                    )
                                else -> BookingCancellationResult.ConflictingStatus(refreshed.toBookingRecord())
                            }
                        } else {
                            val refreshed =
                                BookingsTable
                                    .selectAll()
                                    .where { BookingsTable.id eq bookingId }
                                    .limit(1)
                                    .first()
                            BookingCancellationResult.Cancelled(refreshed.toBookingRecord())
                        }
                    }
                    else -> BookingCancellationResult.ConflictingStatus(currentRow.toBookingRecord())
                }
            }
        }
    }

    private suspend fun insertBooking(
        clubId: Long,
        tableId: Long,
        slotStart: OffsetDateTime,
        slotEnd: OffsetDateTime,
        guests: Int,
        minRate: BigDecimal,
        idempotencyKey: String,
        guestUserId: Long?,
        promoterUserId: Long?,
        canonicalEventId: Long? = null,
    ): BookingRecord {
        val now = Instant.now(clock)
        val tableRow =
            TablesTable
                .selectAll()
                .where { TablesTable.id eq tableId }
                .limit(1)
                .firstOrNull()
                ?: throw IllegalStateException("table $tableId not found")
        val eventId =
            canonicalEventId
                ?: EventsTable
                    .selectAll()
                    .where {
                        (EventsTable.clubId eq tableRow[TablesTable.clubId]) and
                            (EventsTable.startAt eq slotStart) and
                            (EventsTable.endAt eq slotEnd)
                    }.limit(1)
                    .firstOrNull()
                    ?.get(EventsTable.id)
                ?: throw IllegalStateException("event for slot not found")
        val id = UUID.randomUUID()
        val qrSecret = UUID.randomUUID().toString().replace("-", "")
        BookingsTable.insert {
            it[BookingsTable.id] = id
            it[BookingsTable.eventId] = eventId
            it[BookingsTable.clubId] = clubId
            it[BookingsTable.tableId] = tableId
            it[BookingsTable.tableNumber] = tableRow[TablesTable.tableNumber]
            it[BookingsTable.guestUserId] = guestUserId?.takeIf { value -> value > 0 }
            it[BookingsTable.guestName] = null
            it[BookingsTable.phoneE164] = null
            it[BookingsTable.promoterUserId] = promoterUserId?.takeIf { value -> value > 0 }
            it[BookingsTable.guestsCount] = guests
            it[BookingsTable.minDeposit] = minRate
            it[BookingsTable.totalDeposit] = minRate
            it[BookingsTable.slotStart] = slotStart
            it[BookingsTable.slotEnd] = slotEnd
            it[BookingsTable.arrivalBy] = null
            it[BookingsTable.status] = BookingStatus.BOOKED.name
            it[BookingsTable.qrSecret] = qrSecret
            it[BookingsTable.idempotencyKey] = idempotencyKey
            val timestamp = now.toOffsetDateTime()
            it[BookingsTable.createdAt] = timestamp
            it[BookingsTable.updatedAt] = timestamp
        }
        return BookingsTable
            .selectAll()
            .where { BookingsTable.id eq id }
            .limit(1)
            .first()
            .toBookingRecord()
    }

    private suspend fun determineConflictError(
        tableId: Long,
        slotStart: OffsetDateTime,
        slotEnd: OffsetDateTime,
        idempotencyKey: String,
    ): BookingCoreError {
        return newSuspendedTransaction(context = Dispatchers.IO, db = db) {
            BookingsTable
                .selectAll()
                .where { BookingsTable.idempotencyKey eq idempotencyKey }
                .limit(1)
                .firstOrNull()
                ?.let { return@newSuspendedTransaction BookingCoreError.IdempotencyConflict }

            val activeExists =
                BookingsTable
                    .selectAll()
                    .where {
                        (BookingsTable.tableId eq tableId) and
                            (BookingsTable.slotStart eq slotStart) and
                            (BookingsTable.slotEnd eq slotEnd) and
                            (BookingsTable.status inList ACTIVE_STATUSES)
                    }.empty()
                    .not()
            if (activeExists) {
                BookingCoreError.DuplicateActiveBooking
            } else {
                BookingCoreError.UnexpectedFailure
            }
        }
    }

    private suspend fun updateStatusInternal(
        id: UUID,
        newStatus: BookingStatus,
    ): BookingRecord? {
        val updated =
            BookingsTable.update({ BookingsTable.id eq id }) {
                it[status] = newStatus.name
                it[updatedAt] = Instant.now(clock).toOffsetDateTime()
            }
        if (updated == 0) {
            return null
        }
        return BookingsTable
            .selectAll()
            .where { BookingsTable.id eq id }
            .limit(1)
            .firstOrNull()
            ?.toBookingRecord()
    }

    private fun ResultRow.toBookingRecord(): BookingRecord =
        BookingRecord(
            id = this[BookingsTable.id],
            clubId = this[BookingsTable.clubId],
            tableId = this[BookingsTable.tableId],
            tableNumber = this[BookingsTable.tableNumber],
            eventId = this[BookingsTable.eventId],
            guestUserId = this[BookingsTable.guestUserId],
            promoterUserId = this[BookingsTable.promoterUserId],
            guests = this[BookingsTable.guestsCount],
            minRate = this[BookingsTable.minDeposit],
            totalRate = this[BookingsTable.totalDeposit],
            slotStart = this[BookingsTable.slotStart].toInstant(),
            slotEnd = this[BookingsTable.slotEnd].toInstant(),
            status = BookingStatus.valueOf(this[BookingsTable.status]),
            arrivalBy = this[BookingsTable.arrivalBy]?.toInstant(),
            qrSecret = this[BookingsTable.qrSecret],
            idempotencyKey = this[BookingsTable.idempotencyKey],
            createdAt = this[BookingsTable.createdAt].toInstant(),
            updatedAt = this[BookingsTable.updatedAt].toInstant(),
        )

    suspend fun searchByGuestName(
        clubId: Long,
        eventId: Long,
        query: String,
        limit: Int,
    ): List<BookingSearchRecord> {
        val trimmed = query.trim()
        if (trimmed.isEmpty() || limit <= 0) return emptyList()
        val safeLimit = limit.coerceAtMost(50)
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                val likePattern = "%${escapeLike(trimmed.lowercase(Locale.ROOT))}%"
                BookingsTable
                    .selectAll()
                    .where {
                        (BookingsTable.clubId eq clubId) and
                            (BookingsTable.eventId eq eventId) and
                            (BookingsTable.guestName.isNotNull()) and
                            (BookingsTable.guestName.lowerCase() like likePattern)
                    }.orderBy(BookingsTable.createdAt to SortOrder.DESC)
                    .limit(safeLimit)
                    .map { row ->
                        BookingSearchRecord(
                            id = row[BookingsTable.id],
                            clubId = row[BookingsTable.clubId],
                            eventId = row[BookingsTable.eventId],
                            guestName = row[BookingsTable.guestName],
                            guestsCount = row[BookingsTable.guestsCount],
                            status = BookingStatus.valueOf(row[BookingsTable.status]),
                            arrivalBy = row[BookingsTable.arrivalBy]?.toInstant(),
                            tableNumber = row[BookingsTable.tableNumber],
                        )
                    }
            }
        }
    }

    private fun escapeLike(value: String): String =
        value
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
}

class BookingHoldRepository(
    private val db: Database,
    private val clock: Clock = Clock.systemUTC(),
) {
    suspend fun createHold(
        tableId: Long,
        slotStart: Instant,
        slotEnd: Instant,
        guestsCount: Int,
        ttl: java.time.Duration,
        idempotencyKey: String,
    ): BookingCoreResult<BookingHold> {
        val start = slotStart.toOffsetDateTime()
        val end = slotEnd.toOffsetDateTime()
        return try {
            legacyBookingTransaction(db) {
                if (legacyReservationFenced(tableId, slotStart, slotEnd)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.LegacyWriterFenced)
                }
                acquireHoldSlotLockIfPostgres(tableId, start, end)
                val now = Instant.now(clock)
                val existingByKey =
                    holdsWithTables
                        .selectAll()
                        .where { BookingHoldsTable.idempotencyKey eq idempotencyKey }
                        .limit(1)
                        .firstOrNull()
                if (existingByKey != null) {
                    return@legacyBookingTransaction BookingCoreResult.Success(
                        existingByKey.toBookingHold(),
                    )
                }
                if (LegacyBookingAdmission().exceedsMappedCapacity(tableId, guestsCount)) {
                    return@legacyBookingTransaction BookingCoreResult.Failure(BookingCoreError.TableOccupied)
                }
                val existingBooking =
                    BookingsTable
                        .selectAll()
                        .where {
                            (BookingsTable.tableId eq tableId) and
                                (BookingsTable.slotStart eq start) and
                                (BookingsTable.slotEnd eq end) and
                                (BookingsTable.status inList ACTIVE_STATUSES)
                        }.empty()
                        .not()
                if (existingBooking) {
                    BookingCoreResult.Failure(BookingCoreError.DuplicateActiveBooking)
                } else {
                    val activeExists =
                        BookingHoldsTable
                            .selectAll()
                            .where {
                                (BookingHoldsTable.tableId eq tableId) and
                                    (BookingHoldsTable.slotStart eq start) and
                                    (BookingHoldsTable.slotEnd eq end) and
                                    (BookingHoldsTable.expiresAt greater now.toOffsetDateTime())
                            }.empty()
                            .not()
                    if (activeExists) {
                        BookingCoreResult.Failure(BookingCoreError.ActiveHoldExists)
                    } else {
                        BookingCoreResult.Success(
                            insertHold(
                                tableId,
                                start,
                                end,
                                guestsCount,
                                ttl,
                                now,
                                idempotencyKey,
                            ),
                        )
                    }
                }
            }
        } catch (ex: Throwable) {
            when {
                ex.isUniqueViolation() -> BookingCoreResult.Failure(BookingCoreError.ActiveHoldExists)
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }
    }

    internal suspend fun createCanonicalHold(
        scope: CanonicalBookingScope,
        tableId: Long,
        slotStart: Instant,
        slotEnd: Instant,
        guestsCount: Int,
        ttl: Duration,
        idempotencyKey: String,
    ): BookingCoreResult<BookingHold> =
        canonicalBookingTransaction(db) {
            require(guestsCount in 1..MAX_HOLD_GUESTS)
            require(!ttl.isNegative && !ttl.isZero && ttl.seconds <= Int.MAX_VALUE)
            val command =
                scope.command(
                    CanonicalBookingOperation.HOLD,
                    idempotencyKey,
                    tableId,
                    slotStart,
                    slotEnd,
                    guestsCount,
                    ttl,
                )
            val canonical = CanonicalBookingTransaction(scope, clock)
            val userId =
                canonical.lockClub(tableClubId(tableId), command)
                    ?: return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.TableNotFound)
            canonical.receipt(command)?.let {
                return@canonicalBookingTransaction replayCanonicalHold(scope, canonical, command, it, userId)
            }
            val night =
                canonical.matchingNight(slotStart, slotEnd)
                    ?: return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.EventNotFound)
            canonical.tableConflict(tableId, night)?.let {
                return@canonicalBookingTransaction BookingCoreResult.Failure(it)
            }
            val start = slotStart.toOffsetDateTime()
            val end = slotEnd.toOffsetDateTime()
            acquireHoldSlotLockIfPostgres(tableId, start, end)
            if (tableClubId(tableId, lock = true) != scope.clubId) {
                return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.TableNotFound)
            }
            canonical.tableConflict(tableId, night)?.let {
                return@canonicalBookingTransaction BookingCoreResult.Failure(it)
            }
            val now = clock.instant()
            if (!slotEnd.isAfter(
                    now,
                )
            ) {
                return@canonicalBookingTransaction BookingCoreResult.Failure(BookingCoreError.EventNotFound)
            }
            canonical.conflict(tableId, slotStart, slotEnd, now)?.let {
                return@canonicalBookingTransaction BookingCoreResult.Failure(it)
            }
            val hold =
                insertHold(
                    tableId,
                    start,
                    end,
                    guestsCount,
                    ttl,
                    now,
                    canonicalStorageKey(),
                    canonicalEventId = scope.eventId,
                    holderUserId = userId,
                )
            canonical.record(command, hold.id, hold.expiresAt)
            BookingCoreResult.Success(hold)
        }

    private fun replayCanonicalHold(
        scope: CanonicalBookingScope,
        canonical: CanonicalBookingTransaction,
        command: CanonicalBookingCommand,
        receipt: CanonicalBookingReceipt,
        userId: Long,
    ): BookingCoreResult<BookingHold> {
        if (receipt.requestHash !=
            command.requestHash
        ) {
            return BookingCoreResult.Failure(BookingCoreError.IdempotencyConflict)
        }
        val now = clock.instant()
        val recordedExpiry = checkNotNull(receipt.holdExpiresAt)
        val hold =
            holdsWithTables
                .selectAll()
                .where {
                    (BookingHoldsTable.id eq receipt.resultId) and (BookingHoldsTable.holderUserId eq userId) and
                        (TablesTable.clubId eq scope.clubId) and (BookingHoldsTable.eventId eq scope.eventId)
                }.singleOrNull()
                ?.toBookingHold()
        return when {
            recordedExpiry <= now -> BookingCoreResult.Failure(BookingCoreError.HoldExpired)
            hold == null -> BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
            hold.expiresAt <= now || hold.slotEnd <= now -> BookingCoreResult.Failure(BookingCoreError.HoldExpired)
            canonical.matchingNight(hold.slotStart, hold.slotEnd, requireVersion = false) == null ->
                BookingCoreResult.Failure(BookingCoreError.EventNotFound)
            minOf(recordedExpiry, hold.expiresAt, hold.slotEnd) <= clock.instant() ->
                BookingCoreResult.Failure(BookingCoreError.HoldExpired)
            else -> BookingCoreResult.Success(hold)
        }
    }

    suspend fun prolongHold(
        id: UUID,
        ttl: java.time.Duration,
    ): BookingCoreResult<BookingHold> =
        try {
            legacyBookingTransaction(db) {
                prolongHoldInternal(id, ttl)
            }
        } catch (ex: Throwable) {
            when {
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }

    suspend fun consumeHold(id: UUID): BookingCoreResult<BookingHold> =
        try {
            legacyBookingTransaction(db) {
                consumeHoldInternal(id)
            }
        } catch (ex: Throwable) {
            when {
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }

    suspend fun findHoldByIdempotencyKey(idempotencyKey: String): BookingHold? =
        withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                holdsWithTables
                    .selectAll()
                    .where { BookingHoldsTable.idempotencyKey eq idempotencyKey }
                    .limit(1)
                    .firstOrNull()
                    ?.toBookingHold()
            }
        }

    suspend fun cleanupExpired(now: Instant): Int {
        val cutoff = now.toOffsetDateTime()
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                BookingHoldsTable.deleteWhere { BookingHoldsTable.expiresAt lessEq cutoff }
            }
        }
    }

    private fun insertHold(
        tableId: Long,
        slotStart: OffsetDateTime,
        slotEnd: OffsetDateTime,
        guestsCount: Int,
        ttl: java.time.Duration,
        now: Instant,
        idempotencyKey: String,
        canonicalEventId: Long? = null,
        holderUserId: Long? = null,
    ): BookingHold {
        val tableRow =
            TablesTable
                .selectAll()
                .where { TablesTable.id eq tableId }
                .limit(1)
                .firstOrNull()
                ?: throw IllegalStateException("table $tableId not found")
        val eventId =
            canonicalEventId
                ?: EventsTable
                    .selectAll()
                    .where {
                        (EventsTable.clubId eq tableRow[TablesTable.clubId]) and
                            (EventsTable.startAt eq slotStart) and
                            (EventsTable.endAt eq slotEnd)
                    }.limit(1)
                    .firstOrNull()
                    ?.get(EventsTable.id)
                ?: throw IllegalStateException("event for hold slot not found")
        val expiresAt = now.plus(ttl).toOffsetDateTime()
        val id = UUID.randomUUID()
        BookingHoldsTable.insert {
            it[BookingHoldsTable.id] = id
            it[BookingHoldsTable.eventId] = eventId
            it[BookingHoldsTable.tableId] = tableId
            it[BookingHoldsTable.holderUserId] = holderUserId
            it[BookingHoldsTable.guestsCount] = guestsCount
            it[BookingHoldsTable.minDeposit] = tableRow[TablesTable.minDeposit]
            it[BookingHoldsTable.slotStart] = slotStart
            it[BookingHoldsTable.slotEnd] = slotEnd
            it[BookingHoldsTable.expiresAt] = expiresAt
            it[BookingHoldsTable.idempotencyKey] = idempotencyKey
        }
        return BookingHold(
            id = id,
            clubId = tableRow[TablesTable.clubId],
            tableId = tableId,
            eventId = eventId,
            slotStart = slotStart.toInstant(),
            slotEnd = slotEnd.toInstant(),
            expiresAt = expiresAt.toInstant(),
            guests = guestsCount,
            minDeposit = tableRow[TablesTable.minDeposit],
            idempotencyKey = idempotencyKey,
        )
    }

    private fun ResultRow.toBookingHold(): BookingHold {
        val tableId = this[BookingHoldsTable.tableId]
        return BookingHold(
            id = this[BookingHoldsTable.id],
            clubId = this[TablesTable.clubId],
            tableId = tableId,
            eventId = this[BookingHoldsTable.eventId],
            slotStart = this[BookingHoldsTable.slotStart].toInstant(),
            slotEnd = this[BookingHoldsTable.slotEnd].toInstant(),
            expiresAt = this[BookingHoldsTable.expiresAt].toInstant(),
            guests = this[BookingHoldsTable.guestsCount],
            minDeposit = this[BookingHoldsTable.minDeposit],
            idempotencyKey = this[BookingHoldsTable.idempotencyKey],
        )
    }

    private fun prolongHoldInternal(
        id: UUID,
        ttl: java.time.Duration,
    ): BookingCoreResult<BookingHold> {
        val row =
            holdsWithTables
                .selectAll()
                .where { BookingHoldsTable.id eq id }
                .limit(1)
                .firstOrNull()
                ?: return BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
        val expiresAt = row[BookingHoldsTable.expiresAt].toInstant()
        val fenced = legacyReservationFenced(row)
        val now = Instant.now(clock)
        return when {
            fenced -> BookingCoreResult.Failure(BookingCoreError.LegacyWriterFenced)
            expiresAt.isBefore(now) -> {
                BookingHoldsTable.deleteWhere { BookingHoldsTable.id eq id }
                BookingCoreResult.Failure(BookingCoreError.HoldExpired)
            }
            else -> {
                val newExpiry = now.plus(ttl).toOffsetDateTime()
                BookingHoldsTable.update({ BookingHoldsTable.id eq id }) {
                    it[BookingHoldsTable.expiresAt] = newExpiry
                }
                val hold = row.toBookingHold()
                BookingCoreResult.Success(hold.copy(expiresAt = newExpiry.toInstant()))
            }
        }
    }

    private fun consumeHoldInternal(id: UUID): BookingCoreResult<BookingHold> {
        val row =
            holdsWithTables
                .selectAll()
                .where { BookingHoldsTable.id eq id }
                .limit(1)
                .firstOrNull()
                ?: return BookingCoreResult.Failure(BookingCoreError.HoldNotFound)
        return if (legacyReservationFenced(row)) {
            BookingCoreResult.Failure(BookingCoreError.LegacyWriterFenced)
        } else {
            val expiresAt = row[BookingHoldsTable.expiresAt].toInstant()
            val now = Instant.now(clock)
            BookingHoldsTable.deleteWhere { BookingHoldsTable.id eq id }
            if (expiresAt.isBefore(now)) {
                BookingCoreResult.Failure(BookingCoreError.HoldExpired)
            } else {
                BookingCoreResult.Success(row.toBookingHold())
            }
        }
    }
}

private fun sameHoldSlot(
    before: ResultRow,
    current: ResultRow,
): Boolean =
    before[BookingHoldsTable.tableId] == current[BookingHoldsTable.tableId] &&
        before[BookingHoldsTable.slotStart].isEqual(current[BookingHoldsTable.slotStart]) &&
        before[BookingHoldsTable.slotEnd].isEqual(current[BookingHoldsTable.slotEnd])

private fun legacyReservationFenced(row: ResultRow): Boolean =
    legacyReservationFenced(
        row[BookingHoldsTable.tableId],
        row[BookingHoldsTable.slotStart].toInstant(),
        row[BookingHoldsTable.slotEnd].toInstant(),
        row[BookingHoldsTable.eventId],
    )

private fun legacyReservationFenced(
    tableId: Long,
    start: Instant,
    end: Instant,
    eventId: Long? = null,
): Boolean {
    val clubId = tableClubId(tableId) ?: return true
    val admission = LegacyBookingAdmission()
    return admission.lock(clubId) && admission.fencesReservation(clubId, tableId, start, end, eventId)
}

private fun acquireHoldSlotLockIfPostgres(
    tableId: Long,
    slotStart: OffsetDateTime,
    slotEnd: OffsetDateTime,
) {
    if (!isPostgresEngine()) {
        return
    }
    val lockKey = "$tableId|${slotStart.toInstant().epochSecond}|${slotEnd.toInstant().epochSecond}"
    TransactionManager.current().exec(
        "SELECT pg_advisory_xact_lock(hashtext('$HOLD_SLOT_LOCK_NAMESPACE'), hashtext('$lockKey'))",
    )
}

private fun isPostgresEngine(): Boolean {
    val connection = TransactionManager.current().connection.connection as java.sql.Connection
    val productName = connection.metaData.databaseProductName
    return productName.contains("PostgreSQL", ignoreCase = true)
}

data class OutboxQueueStats(
    val depth: Long,
    val oldestCreatedAt: Instant?,
)

class OutboxRepository(
    private val db: Database,
    private val clock: Clock = Clock.systemUTC(),
) {
    private val defaultLeaseTtl = 30.seconds

    suspend fun enqueue(
        topic: String,
        payload: JsonObject,
    ): Long =
        withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                enqueueInTransaction(topic, payload)
            }
        }

    internal fun enqueueInTransaction(
        topic: String,
        payload: JsonObject,
    ): Long {
        val now = Instant.now(clock).toOffsetDateTime()
        return BookingOutboxTable.insert {
            it[BookingOutboxTable.topic] = topic
            it[BookingOutboxTable.payload] = payload
            it[BookingOutboxTable.status] = OutboxMessageStatus.NEW.name
            it[BookingOutboxTable.attempts] = 0
            it[BookingOutboxTable.nextAttemptAt] = now
            it[BookingOutboxTable.lastError] = null
            it[BookingOutboxTable.createdAt] = now
            it[BookingOutboxTable.updatedAt] = now
        }[BookingOutboxTable.id]
    }

    suspend fun pickBatchForSend(limit: Int): List<OutboxMessage> =
        claimBatchWithLease(limit = limit, leaseOwner = "worker", leaseTtl = defaultLeaseTtl)

    suspend fun claimBatchWithLease(
        limit: Int,
        leaseOwner: String,
        leaseTtl: kotlin.time.Duration,
    ): List<OutboxMessage> {
        val now = Instant.now(clock).toOffsetDateTime()
        val leaseUntil = Instant.now(clock).plusMillis(leaseTtl.inWholeMilliseconds).toOffsetDateTime()
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                if (this.db.dialect.name
                        .lowercase()
                        .contains("postgres")
                ) {
                    claimPostgresBatch(limit = limit, now = now, leaseUntil = leaseUntil, leaseOwner = leaseOwner)
                } else {
                    claimFallbackBatch(limit = limit, now = now, leaseUntil = leaseUntil, leaseOwner = leaseOwner)
                }
            }
        }
    }

    suspend fun pickBatchForTopics(
        limit: Int,
        topics: Set<String>,
    ): List<OutboxMessage> {
        if (topics.isEmpty()) {
            return emptyList()
        }
        val now = Instant.now(clock).toOffsetDateTime()
        val leaseUntil = Instant.now(clock).plusMillis(defaultLeaseTtl.inWholeMilliseconds).toOffsetDateTime()
        val topicList = topics.toList()
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                if (this.db.dialect.name
                        .lowercase()
                        .contains("postgres")
                ) {
                    claimPostgresTopicBatch(
                        limit = limit,
                        now = now,
                        leaseUntil = leaseUntil,
                        leaseOwner = "topic-worker",
                        topics = topicList,
                    )
                } else {
                    claimFallbackTopicBatch(
                        limit = limit,
                        now = now,
                        leaseUntil = leaseUntil,
                        leaseOwner = "topic-worker",
                        topics = topicList,
                    )
                }
            }
        }
    }

    suspend fun markSent(id: Long): BookingCoreResult<Unit> {
        return try {
            withTxRetry {
                newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                    val row =
                        BookingOutboxTable
                            .selectAll()
                            .where { BookingOutboxTable.id eq id }
                            .limit(1)
                            .firstOrNull()
                            ?: return@newSuspendedTransaction BookingCoreResult.Failure(
                                BookingCoreError.OutboxRecordNotFound,
                            )
                    val attempts = row[BookingOutboxTable.attempts] + 1
                    val now = Instant.now(clock).toOffsetDateTime()
                    BookingOutboxTable.update({ BookingOutboxTable.id eq id }) {
                        it[BookingOutboxTable.status] = OutboxMessageStatus.SENT.name
                        it[BookingOutboxTable.attempts] = attempts
                        it[BookingOutboxTable.nextAttemptAt] = now
                        it[BookingOutboxTable.lastError] = null
                        it[BookingOutboxTable.updatedAt] = now
                        it[BookingOutboxTable.leaseOwner] = null
                        it[BookingOutboxTable.leaseUntil] = null
                    }
                    BookingCoreResult.Success(Unit)
                }
            }
        } catch (ex: Throwable) {
            when {
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }
    }

    suspend fun markFailedPermanently(
        id: Long,
        reason: String,
    ): BookingCoreResult<Unit> {
        return try {
            withTxRetry {
                newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                    val row =
                        BookingOutboxTable
                            .selectAll()
                            .where { BookingOutboxTable.id eq id }
                            .limit(1)
                            .firstOrNull()
                            ?: return@newSuspendedTransaction BookingCoreResult.Failure(
                                BookingCoreError.OutboxRecordNotFound,
                            )
                    val attempts = row[BookingOutboxTable.attempts] + 1
                    val now = Instant.now(clock).toOffsetDateTime()
                    BookingOutboxTable.update({ BookingOutboxTable.id eq id }) {
                        it[BookingOutboxTable.status] = OutboxMessageStatus.FAILED.name
                        it[BookingOutboxTable.attempts] = attempts
                        it[BookingOutboxTable.nextAttemptAt] = now
                        it[BookingOutboxTable.lastError] = reason
                        it[BookingOutboxTable.updatedAt] = now
                        it[BookingOutboxTable.leaseOwner] = null
                        it[BookingOutboxTable.leaseUntil] = null
                    }
                    BookingCoreResult.Success(Unit)
                }
            }
        } catch (ex: Throwable) {
            when {
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }
    }

    suspend fun queueStats(): OutboxQueueStats =
        withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                val depth =
                    BookingOutboxTable
                        .selectAll()
                        .where { BookingOutboxTable.status eq OutboxMessageStatus.NEW.name }
                        .count()
                val oldest =
                    BookingOutboxTable
                        .selectAll()
                        .where { BookingOutboxTable.status eq OutboxMessageStatus.NEW.name }
                        .orderBy(BookingOutboxTable.createdAt to SortOrder.ASC)
                        .limit(1)
                        .firstOrNull()
                        ?.get(BookingOutboxTable.createdAt)
                        ?.toInstant()
                OutboxQueueStats(depth = depth, oldestCreatedAt = oldest)
            }
        }

    suspend fun markFailedWithRetry(
        id: Long,
        reason: String,
        nextAttemptAt: Instant,
    ): BookingCoreResult<OutboxMessage> {
        return try {
            val message =
                withTxRetry {
                    newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                        val row =
                            BookingOutboxTable
                                .selectAll()
                                .where { BookingOutboxTable.id eq id }
                                .limit(1)
                                .firstOrNull()
                                ?: return@newSuspendedTransaction null
                        val attempts = row[BookingOutboxTable.attempts] + 1
                        val nowTs = Instant.now(clock).toOffsetDateTime()
                        BookingOutboxTable.update({ BookingOutboxTable.id eq id }) {
                            it[BookingOutboxTable.attempts] = attempts
                            it[BookingOutboxTable.status] = OutboxMessageStatus.NEW.name
                            it[BookingOutboxTable.nextAttemptAt] = nextAttemptAt.toOffsetDateTime()
                            it[BookingOutboxTable.lastError] = reason
                            it[BookingOutboxTable.updatedAt] = nowTs
                            it[BookingOutboxTable.leaseOwner] = null
                            it[BookingOutboxTable.leaseUntil] = null
                        }
                        row.toOutboxMessage(attempts, nextAttemptAt, reason)
                    }
                }
            message?.let { BookingCoreResult.Success(it) }
                ?: BookingCoreResult.Failure(BookingCoreError.OutboxRecordNotFound)
        } catch (ex: Throwable) {
            when {
                ex.isRetryLimitExceeded() -> BookingCoreResult.Failure(BookingCoreError.OptimisticRetryExceeded)
                else -> throw ex
            }
        }
    }

    suspend fun countPending(topics: Set<String>): Long {
        if (topics.isEmpty()) {
            return 0
        }
        val statusList = listOf(OutboxMessageStatus.NEW.name, OutboxMessageStatus.FAILED.name)
        val topicList = topics.toList()
        return withTxRetry {
            newSuspendedTransaction(context = Dispatchers.IO, db = db) {
                BookingOutboxTable
                    .selectAll()
                    .where {
                        (BookingOutboxTable.status inList statusList) and
                            (BookingOutboxTable.topic inList topicList)
                    }.count()
            }
        }
    }

    private fun ResultRow.toOutboxMessage(): OutboxMessage =
        OutboxMessage(
            id = this[BookingOutboxTable.id],
            topic = this[BookingOutboxTable.topic],
            payload = this[BookingOutboxTable.payload],
            status = OutboxMessageStatus.valueOf(this[BookingOutboxTable.status]),
            attempts = this[BookingOutboxTable.attempts],
            nextAttemptAt = this[BookingOutboxTable.nextAttemptAt].toInstant(),
            lastError = this[BookingOutboxTable.lastError],
        )

    private fun ResultRow.toOutboxMessage(
        attempts: Int,
        nextAttempt: Instant,
        reason: String?,
    ): OutboxMessage =
        OutboxMessage(
            id = this[BookingOutboxTable.id],
            topic = this[BookingOutboxTable.topic],
            payload = this[BookingOutboxTable.payload],
            status = OutboxMessageStatus.NEW,
            attempts = attempts,
            nextAttemptAt = nextAttempt,
            lastError = reason,
        )
}

private fun Transaction.claimPostgresTopicBatch(
    limit: Int,
    now: OffsetDateTime,
    leaseUntil: OffsetDateTime,
    leaseOwner: String,
    topics: List<String>,
): List<OutboxMessage> {
    val topicPlaceholders = topics.joinToString(",") { "?" }
    val sql =
        """
        WITH claimed AS (
            SELECT id
            FROM booking_outbox
            WHERE status = 'NEW'
              AND next_attempt_at <= ?
              AND topic IN ($topicPlaceholders)
              AND (lease_until IS NULL OR lease_until <= ?)
            ORDER BY next_attempt_at ASC, id ASC
            FOR UPDATE SKIP LOCKED
            LIMIT ?
        )
        UPDATE booking_outbox outbox
        SET lease_owner = ?, lease_until = ?, updated_at = ?
        FROM claimed
        WHERE outbox.id = claimed.id
        RETURNING outbox.id, outbox.topic, outbox.payload, outbox.status, outbox.attempts, outbox.next_attempt_at, outbox.last_error
        """.trimIndent()
    val claimed = mutableListOf<OutboxMessage>()
    val statement = connection.prepareStatement(sql, false)
    try {
        statement[1] = now
        var index = 2
        topics.forEach { topic ->
            statement[index++] = topic
        }
        statement[index++] = now
        statement[index++] = limit
        statement[index++] = leaseOwner
        statement[index++] = leaseUntil
        statement[index] = now
        statement.executeQuery().use { rs ->
            while (rs.next()) {
                claimed +=
                    OutboxMessage(
                        id = rs.getLong("id"),
                        topic = rs.getString("topic"),
                        payload = Json.parseToJsonElement(rs.getString("payload")) as JsonObject,
                        status = OutboxMessageStatus.valueOf(rs.getString("status")),
                        attempts = rs.getInt("attempts"),
                        nextAttemptAt = rs.getObject("next_attempt_at", OffsetDateTime::class.java).toInstant(),
                        lastError = rs.getString("last_error"),
                    )
            }
        }
    } finally {
        statement.closeIfPossible()
    }
    return claimed
}

private fun Transaction.claimFallbackTopicBatch(
    limit: Int,
    now: OffsetDateTime,
    leaseUntil: OffsetDateTime,
    leaseOwner: String,
    topics: List<String>,
): List<OutboxMessage> {
    val rows =
        BookingOutboxTable
            .selectAll()
            .where {
                (BookingOutboxTable.status eq OutboxMessageStatus.NEW.name) and
                    (BookingOutboxTable.nextAttemptAt lessEq now) and
                    (BookingOutboxTable.topic inList topics) and
                    ((BookingOutboxTable.leaseUntil.isNull()) or (BookingOutboxTable.leaseUntil lessEq now))
            }.orderBy(
                BookingOutboxTable.nextAttemptAt to SortOrder.ASC,
                BookingOutboxTable.id to SortOrder.ASC,
            ).limit(limit)
            .forUpdate()
            .toList()
    rows.forEach { row ->
        BookingOutboxTable.update({ BookingOutboxTable.id eq row[BookingOutboxTable.id] }) {
            it[BookingOutboxTable.leaseOwner] = leaseOwner
            it[BookingOutboxTable.leaseUntil] = leaseUntil
            it[BookingOutboxTable.updatedAt] = now
        }
    }
    return rows.map {
        OutboxMessage(
            id = it[BookingOutboxTable.id],
            topic = it[BookingOutboxTable.topic],
            payload = it[BookingOutboxTable.payload],
            status = OutboxMessageStatus.valueOf(it[BookingOutboxTable.status]),
            attempts = it[BookingOutboxTable.attempts],
            nextAttemptAt = it[BookingOutboxTable.nextAttemptAt].toInstant(),
            lastError = it[BookingOutboxTable.lastError],
        )
    }
}

private fun Transaction.claimPostgresBatch(
    limit: Int,
    now: OffsetDateTime,
    leaseUntil: OffsetDateTime,
    leaseOwner: String,
): List<OutboxMessage> {
    val sql =
        """
        WITH claimed AS (
            SELECT id
            FROM booking_outbox
            WHERE status = 'NEW'
              AND next_attempt_at <= ?
              AND (lease_until IS NULL OR lease_until <= ?)
            ORDER BY next_attempt_at ASC, id ASC
            FOR UPDATE SKIP LOCKED
            LIMIT ?
        )
        UPDATE booking_outbox outbox
        SET lease_owner = ?, lease_until = ?, updated_at = ?
        FROM claimed
        WHERE outbox.id = claimed.id
        RETURNING outbox.id, outbox.topic, outbox.payload, outbox.status, outbox.attempts, outbox.next_attempt_at, outbox.last_error
        """.trimIndent()
    val claimed = mutableListOf<OutboxMessage>()
    val statement = connection.prepareStatement(sql, false)
    try {
        statement[1] = now
        statement[2] = now
        statement[3] = limit
        statement[4] = leaseOwner
        statement[5] = leaseUntil
        statement[6] = now
        statement.executeQuery().use { rs ->
            while (rs.next()) {
                claimed +=
                    OutboxMessage(
                        id = rs.getLong("id"),
                        topic = rs.getString("topic"),
                        payload = Json.parseToJsonElement(rs.getString("payload")) as JsonObject,
                        status = OutboxMessageStatus.valueOf(rs.getString("status")),
                        attempts = rs.getInt("attempts"),
                        nextAttemptAt = rs.getObject("next_attempt_at", OffsetDateTime::class.java).toInstant(),
                        lastError = rs.getString("last_error"),
                    )
            }
        }
    } finally {
        statement.closeIfPossible()
    }
    return claimed
}

private fun Transaction.claimFallbackBatch(
    limit: Int,
    now: OffsetDateTime,
    leaseUntil: OffsetDateTime,
    leaseOwner: String,
): List<OutboxMessage> {
    val rows =
        BookingOutboxTable
            .selectAll()
            .where {
                (BookingOutboxTable.status eq OutboxMessageStatus.NEW.name) and
                    (BookingOutboxTable.nextAttemptAt lessEq now) and
                    ((BookingOutboxTable.leaseUntil.isNull()) or (BookingOutboxTable.leaseUntil lessEq now))
            }.orderBy(
                BookingOutboxTable.nextAttemptAt to SortOrder.ASC,
                BookingOutboxTable.id to SortOrder.ASC,
            ).limit(limit)
            .forUpdate()
            .toList()
    rows.forEach { row ->
        BookingOutboxTable.update({ BookingOutboxTable.id eq row[BookingOutboxTable.id] }) {
            it[BookingOutboxTable.leaseOwner] = leaseOwner
            it[BookingOutboxTable.leaseUntil] = leaseUntil
            it[BookingOutboxTable.updatedAt] = now
        }
    }
    return rows.map {
        OutboxMessage(
            id = it[BookingOutboxTable.id],
            topic = it[BookingOutboxTable.topic],
            payload = it[BookingOutboxTable.payload],
            status = OutboxMessageStatus.valueOf(it[BookingOutboxTable.status]),
            attempts = it[BookingOutboxTable.attempts],
            nextAttemptAt = it[BookingOutboxTable.nextAttemptAt].toInstant(),
            lastError = it[BookingOutboxTable.lastError],
        )
    }
}

private fun Instant.toOffsetDateTime(): OffsetDateTime = OffsetDateTime.ofInstant(this, ZoneOffset.UTC)
