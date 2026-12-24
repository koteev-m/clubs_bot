package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

const val MAX_GUEST_NOTICE_ATTEMPTS = 4

enum class GuestBookingNoticeKind { CONFIRMED, CANCELLED, MOVED }

internal fun OnboardingSql.enqueueGuestBookingNotice(
    booking: UUID,
    club: Long,
    kind: GuestBookingNoticeKind,
    now: Instant,
) {
    // The caller holds canonical booking admission and has persisted its change.
    val inserted =
        update(
            "INSERT INTO guest_booking_notices(booking_id,club_id,guest_user_id,kind,created_at,next_attempt_at) " +
                "SELECT b.id,b.club_id,b.guest_user_id,?,?,? FROM bookings b JOIN users u ON u.id=b.guest_user_id " +
                "WHERE b.id=? AND b.club_id=? AND u.telegram_user_id>0 " +
                "AND EXISTS (SELECT 1 FROM guest_booking_commands c " +
                "WHERE c.club_id=b.club_id AND c.operation='CONFIRM' AND c.result_id=b.id)",
            kind.name,
            now,
            now,
            booking,
            club,
        )
    if (inserted == 1) {
        update(
            "UPDATE guest_booking_notices SET status='SUPERSEDED',outcome='NEWER_CHANGE'," +
                "lease_until=NULL,claim_id=NULL WHERE booking_id=? AND status IN ('QUEUED','PREPARING') " +
                "AND id<(SELECT MAX(id) FROM guest_booking_notices WHERE booking_id=?)",
            booking,
            booking,
        )
    }
}

data class GuestBookingNotice(
    val id: Long,
    val booking: UUID,
    val club: Long,
    val kind: GuestBookingNoticeKind,
    val attempts: Int,
    val createdAt: Instant,
    val claim: UUID,
)

data class GuestBookingNoticeDetails(
    val chat: Long,
    val client: Long,
    val clubName: String,
    val businessDate: String,
    val zone: String,
    val start: Instant,
    val end: Instant,
    val table: String,
    val arrival: Instant?,
    val retentionMinutes: Int?,
    val agreedMinor: Long?,
    val origin: String? = null,
)

enum class GuestBookingDeliveryStatus { SENT, FAILED, UNKNOWN, SUPERSEDED, QUEUED }

class GuestBookingNoticeQueue(
    private val source: DataSource,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun claim(enabledFrom: Instant): GuestBookingNotice? {
        transaction { sql -> sql.recoverNotices(clock.instant(), enabledFrom) }
        return transaction { sql ->
            val now = clock.instant()
            val row =
                sql.row(
                    "SELECT n.id,n.booking_id,n.club_id,n.kind,n.attempts,n.created_at FROM guest_booking_notices n " +
                        "WHERE n.status='QUEUED' AND n.next_attempt_at<=? AND " + DeliveryStream.BOOKING.eligible("n") +
                        " AND NOT EXISTS (" +
                        "SELECT 1 FROM guest_booking_notices p WHERE p.booking_id=n.booking_id " +
                        "AND ((p.status IN ('PREPARING','SENDING') AND p.lease_until>?) OR p.id>n.id)) " +
                        "ORDER BY n.id LIMIT 1",
                    now,
                    enabledFrom,
                    now,
                ) ?: return@transaction null
            val id = row.long("id")
            val attempts = row.long("attempts").toInt()
            val claim = UUID.randomUUID()
            val claimed =
                sql.update(
                    "UPDATE guest_booking_notices SET status='PREPARING',lease_until=?,claim_id=? " +
                        "WHERE id=? AND status='QUEUED' AND attempts=? AND next_attempt_at<=? AND " +
                        DeliveryStream.BOOKING.eligible(),
                    now.plusSeconds(LEASE_SECONDS),
                    claim,
                    id,
                    attempts,
                    now,
                    enabledFrom,
                )
            if (claimed != 1) return@transaction null
            // A racing pause can commit while the conditional update waits on the queue row.
            if (!DeliveryStream.BOOKING.admitted(sql, id)) {
                sql.connection.rollback()
                return@transaction null
            }
            GuestBookingNotice(
                id,
                UUID.fromString(row.getValue("booking_id")),
                row.long("club_id"),
                GuestBookingNoticeKind.valueOf(checkNotNull(row["kind"])),
                attempts + 1,
                row.instant("created_at"),
                claim,
            )
        }
    }

    private fun OnboardingSql.recoverNotices(
        now: Instant,
        enabledFrom: Instant,
    ) {
        val gate = DeliveryStream.BOOKING
        gate.recover(this, enabledFrom, "status='SENDING' AND lease_until<=?", now) { id ->
            update(
                "UPDATE guest_booking_notices SET status='UNKNOWN',lease_until=NULL,claim_id=NULL," +
                    "outcome='LEASE_EXPIRED' WHERE id=?",
                id,
            )
        }
        // The lease exceeds every preparation backoff. Count only work that actually started.
        gate.recover(this, enabledFrom, "status='PREPARING' AND lease_until<=?", now) { id ->
            val started = row("SELECT outcome FROM guest_booking_notices WHERE id=?", id)?.get("outcome")
            if (started == "PREPARATION_STARTED") {
                update(
                    "UPDATE guest_booking_notices SET lease_until=NULL,claim_id=NULL," +
                        "status=CASE WHEN attempts+1>=? THEN 'FAILED' ELSE 'QUEUED' END," +
                        "outcome=CASE WHEN attempts+1>=? THEN 'RETRY_LIMIT' ELSE 'PREPARATION_EXPIRED' END," +
                        "attempts=attempts+1 WHERE id=?",
                    MAX_GUEST_NOTICE_ATTEMPTS,
                    MAX_GUEST_NOTICE_ATTEMPTS,
                    id,
                )
            } else {
                update(
                    "UPDATE guest_booking_notices SET status='QUEUED',lease_until=NULL,claim_id=NULL WHERE id=?",
                    id,
                )
            }
        }
    }

    suspend fun prepare(notice: GuestBookingNotice): GuestBookingNoticeDetails? {
        // Persist the start separately so even a lost DB connection during the subsequent read is bounded.
        val started =
            transaction { sql ->
                if (!DeliveryStream.BOOKING.admitted(sql, notice.id)) return@transaction 0
                sql.update(
                    "UPDATE guest_booking_notices SET outcome='PREPARATION_STARTED' " +
                        "WHERE id=? AND status='PREPARING' AND claim_id=? AND lease_until>? " +
                        "AND (outcome IS NULL OR outcome<>'PREPARATION_STARTED')",
                    notice.id,
                    notice.claim,
                    clock.instant(),
                )
            }
        return if (started == 1) transaction { sql -> sql.currentDetails(notice, clock) } else null
    }

    suspend fun begin(
        notice: GuestBookingNotice,
        expected: GuestBookingNoticeDetails? = null,
    ): Boolean = transaction { sql -> sql.claimSend(notice, expected, clock) }

    // A thrown exception is not evidence that sendMessage was (or was not) called.
    // Reconcile the committed claim, never the stack position of the failing call.
    suspend fun finishWithoutReply(
        notice: GuestBookingNotice,
        status: GuestBookingDeliveryStatus,
        outcome: String,
        retryAt: Instant? = null,
    ) {
        require(status != GuestBookingDeliveryStatus.SENT && status != GuestBookingDeliveryStatus.UNKNOWN)
        transaction { sql ->
            val now = clock.instant()
            val finished =
                if (!DeliveryStream.BOOKING.admitted(sql, notice.id)) {
                    0
                } else {
                    sql.update(
                        "UPDATE guest_booking_notices SET attempts=attempts+1,status=?,lease_until=NULL," +
                            "claim_id=NULL,outcome=?,next_attempt_at=? " +
                            "WHERE id=? AND claim_id=? AND status='PREPARING' AND lease_until>?",
                        status.name,
                        outcome,
                        retryAt ?: now,
                        notice.id,
                        notice.claim,
                        now,
                    )
                }
            if (finished == 0) {
                // Even a failure between committing SENDING and entering the HTTP client is ambiguous on restart.
                sql.update(
                    "UPDATE guest_booking_notices SET status='UNKNOWN',outcome='NO_CONFIRMED_RESPONSE'," +
                        "lease_until=NULL,claim_id=NULL WHERE id=? AND claim_id=? AND status='SENDING'",
                    notice.id,
                    notice.claim,
                )
            } else if (status == GuestBookingDeliveryStatus.QUEUED) {
                sql.supersedeIfNewer(notice)
            }
        }
    }

    suspend fun finishAfterReply(
        notice: GuestBookingNotice,
        status: GuestBookingDeliveryStatus,
        outcome: String,
        retryAt: Instant? = null,
        messageId: Int? = null,
    ) {
        transaction { sql ->
            val finished =
                sql.update(
                    "UPDATE guest_booking_notices SET status=?,lease_until=NULL,claim_id=NULL," +
                        "outcome=?,telegram_message_id=?,next_attempt_at=? " +
                        "WHERE id=? AND claim_id=? AND status='SENDING'",
                    status.name,
                    outcome,
                    messageId,
                    retryAt ?: clock.instant(),
                    notice.id,
                    notice.claim,
                )
            if (finished == 1 && status == GuestBookingDeliveryStatus.QUEUED) sql.supersedeIfNewer(notice)
        }
    }

    private fun OnboardingSql.supersedeIfNewer(notice: GuestBookingNotice) {
        update(
            "UPDATE guest_booking_notices SET status='SUPERSEDED',outcome='NEWER_CHANGE' " +
                "WHERE id=? AND status='QUEUED' AND EXISTS (SELECT 1 FROM guest_booking_notices newer " +
                "WHERE newer.booking_id=? AND newer.id>?)",
            notice.id,
            notice.booking,
            notice.id,
        )
    }

    private suspend fun <T> transaction(block: (OnboardingSql) -> T): T =
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.autoCommit = false
                try {
                    val result = block(OnboardingSql(connection))
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}

private const val LEASE_SECONDS = 60L

data class GuestBookingDispatch(
    val notice: GuestBookingNotice,
    val details: GuestBookingNoticeDetails,
)

internal fun OnboardingSql.beginGuestDispatch(
    dispatch: GuestBookingDispatch,
    clock: Clock,
) = claimSend(dispatch.notice, dispatch.details, clock)

private fun OnboardingSql.currentDetails(
    notice: GuestBookingNotice,
    clock: Clock,
): GuestBookingNoticeDetails? {
    val sql = this
    val now = clock.instant()
    val row =
        sql.row(
            "SELECT o.entry_id,u.telegram_user_id,c.name,n.timezone,n.business_date,n.client_id," +
                "b.slot_start,b.slot_end,b.table_number," +
                "b.arrival_by,b.staff_booking_deposit_minor,b.guest_retention_minutes " +
                "FROM guest_booking_notices q JOIN bookings b ON b.id=q.booking_id " +
                "AND b.club_id=q.club_id AND b.guest_user_id=q.guest_user_id AND b.anonymized_at IS NULL " +
                "LEFT JOIN club_bot_booking_origins o ON o.booking_id=b.id " +
                "JOIN users u ON u.id=q.guest_user_id AND u.telegram_user_id>0 " +
                "JOIN clubs c ON c.id=q.club_id AND c.is_active=FALSE " +
                "JOIN client_working_clubs w ON w.club_id=c.id " +
                "JOIN clients cl ON cl.id=w.client_id AND cl.is_active=TRUE AND cl.archived_at IS NULL " +
                "JOIN canonical_night_event_links l " +
                "ON l.club_id=b.club_id AND l.event_id=b.event_id " +
                "AND l.legacy_start_at=b.slot_start AND l.legacy_end_at=b.slot_end " +
                "JOIN club_operational_nights n ON n.club_id=l.club_id AND n.id=l.canonical_night_id " +
                "AND n.client_id=w.client_id " +
                "WHERE q.id=? AND q.claim_id=? AND q.status='PREPARING' AND q.lease_until>? " +
                "AND (q.kind='CANCELLED' OR (n.status='SCHEDULED' " +
                "AND b.staff_closed_session_id IS NULL AND b.slot_end>?)) " +
                "AND b.status=? AND NOT EXISTS (SELECT 1 FROM guest_booking_notices newer " +
                "WHERE newer.booking_id=q.booking_id AND newer.id>q.id)",
            notice.id,
            notice.claim,
            now,
            now,
            if (notice.kind == GuestBookingNoticeKind.CANCELLED) "CANCELLED" else "BOOKED",
        ) ?: return null
    return GuestBookingNoticeDetails(
        row.long("telegram_user_id"),
        row.long("client_id"),
        checkNotNull(row["name"]),
        checkNotNull(row["business_date"]),
        checkNotNull(row["timezone"]),
        row.instant("slot_start"),
        row.instant("slot_end"),
        checkNotNull(row["table_number"]),
        row["arrival_by"]?.let { row.instant("arrival_by") },
        row["guest_retention_minutes"]?.toInt(),
        row["staff_booking_deposit_minor"]?.toLong(),
        row["entry_id"],
    )
}

private fun GuestBookingNoticeDetails.sameRecipient(other: GuestBookingNoticeDetails) =
    chat == other.chat && client == other.client && origin == other.origin

// Authorize the irreversible transition in the same transaction as the connection check.
// No HTTP is performed under the booking lock. A committed SENDING is the point of no blind retry.
private fun OnboardingSql.claimSend(
    notice: GuestBookingNotice,
    expected: GuestBookingNoticeDetails?,
    clock: Clock,
): Boolean {
    val sql = this
    sql.row("SELECT id FROM bookings WHERE id=? AND club_id=? FOR UPDATE", notice.booking, notice.club)
    if (!DeliveryStream.BOOKING.admitted(sql, notice.id)) return false
    val latest = if (expected == null) null else sql.currentDetails(notice, clock)
    return sql.startCurrentNotice(notice, expected, latest, clock.instant())
}

private fun OnboardingSql.startCurrentNotice(
    notice: GuestBookingNotice,
    expected: GuestBookingNoticeDetails?,
    latest: GuestBookingNoticeDetails?,
    now: Instant,
): Boolean {
    val sql = this
    val same = latest == expected
    val rebuild = !same && expected != null && latest?.sameRecipient(expected) == true
    if (rebuild) {
        // The event still exists, but its display data changed. Rebuild from source on the next claim.
        val retry = notice.attempts < MAX_GUEST_NOTICE_ATTEMPTS
        sql.update(
            "UPDATE guest_booking_notices SET status=?,outcome=?,attempts=attempts+1,lease_until=NULL," +
                "claim_id=NULL,next_attempt_at=? WHERE id=? AND claim_id=? AND status='PREPARING' AND lease_until>?",
            if (retry) "QUEUED" else "FAILED",
            if (retry) "REBUILD" else "RETRY_LIMIT",
            now,
            notice.id,
            notice.claim,
            now,
        )
        return false
    }
    val started =
        if (!same) {
            0
        } else {
            sql.update(
                "UPDATE guest_booking_notices SET status='SENDING',outcome=NULL,attempts=attempts+1,lease_until=? " +
                    "WHERE id=? AND claim_id=? AND status='PREPARING' AND lease_until>? " +
                    "AND EXISTS (SELECT 1 FROM bookings b WHERE b.id=? AND b.club_id=? " +
                    "AND b.status=? AND b.anonymized_at IS NULL) " +
                    "AND NOT EXISTS (SELECT 1 FROM guest_booking_notices newer " +
                    "WHERE newer.booking_id=? AND newer.id>?)",
                now.plusSeconds(LEASE_SECONDS),
                notice.id,
                notice.claim,
                now,
                notice.booking,
                notice.club,
                if (notice.kind == GuestBookingNoticeKind.CANCELLED) "CANCELLED" else "BOOKED",
                notice.booking,
                notice.id,
            )
        }
    if (started == 0) {
        sql.update(
            "UPDATE guest_booking_notices SET status='SUPERSEDED',outcome='BOOKING_CHANGED'," +
                "lease_until=NULL,claim_id=NULL " +
                "WHERE id=? AND claim_id=? AND status='PREPARING' AND lease_until>?",
            notice.id,
            notice.claim,
            now,
        )
    }
    return started == 1
}
