package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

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
)

enum class GuestBookingDeliveryStatus { SENT, FAILED, UNKNOWN, SUPERSEDED, QUEUED }

class GuestBookingNoticeQueue(
    private val source: DataSource,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun claim(enabledFrom: Instant): GuestBookingNotice? =
        transaction { sql ->
            val now = clock.instant()
            sql.update(
                "UPDATE guest_booking_notices SET status='UNKNOWN',lease_until=NULL,claim_id=NULL," +
                    "outcome='LEASE_EXPIRED' WHERE status='SENDING' AND lease_until<=?",
                now,
            )
            sql.update(
                "UPDATE guest_booking_notices SET status='QUEUED',lease_until=NULL,claim_id=NULL " +
                    "WHERE status='PREPARING' AND lease_until<=?",
                now,
            )
            sql.update(
                "UPDATE guest_booking_notices SET status='SUPERSEDED',outcome='BEFORE_ACTIVATION' " +
                    "WHERE status='QUEUED' AND created_at<?",
                enabledFrom,
            )
            val row =
                sql.row(
                    "SELECT n.id,n.booking_id,n.club_id,n.kind,n.attempts,n.created_at FROM guest_booking_notices n " +
                        "WHERE n.status='QUEUED' AND n.next_attempt_at<=? AND NOT EXISTS (" +
                        "SELECT 1 FROM guest_booking_notices p WHERE p.booking_id=n.booking_id " +
                        "AND (p.status IN ('PREPARING','SENDING') OR p.id>n.id)) ORDER BY n.id LIMIT 1",
                    now,
                ) ?: return@transaction null
            val id = row.long("id")
            val claim = UUID.randomUUID()
            val claimed =
                sql.update(
                    "UPDATE guest_booking_notices SET status='PREPARING',lease_until=?,claim_id=? " +
                        "WHERE id=? AND status='QUEUED'",
                    now.plusSeconds(LEASE_SECONDS),
                    claim,
                    id,
                )
            if (claimed != 1) return@transaction null
            GuestBookingNotice(
                id,
                UUID.fromString(row.getValue("booking_id")),
                row.long("club_id"),
                GuestBookingNoticeKind.valueOf(checkNotNull(row["kind"])),
                row.long("attempts").toInt() + 1,
                row.instant("created_at"),
                claim,
            )
        }

    suspend fun details(notice: GuestBookingNotice): GuestBookingNoticeDetails? =
        transaction { sql ->
            val now = clock.instant()
            val row =
                sql.row(
                    "SELECT u.telegram_user_id,c.name,n.timezone,n.business_date,n.client_id," +
                        "b.slot_start,b.slot_end,b.table_number," +
                        "b.arrival_by,b.staff_booking_deposit_minor,b.guest_retention_minutes " +
                        "FROM guest_booking_notices q JOIN bookings b ON b.id=q.booking_id " +
                        "AND b.club_id=q.club_id AND b.guest_user_id=q.guest_user_id AND b.anonymized_at IS NULL " +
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
                ) ?: return@transaction null
            GuestBookingNoticeDetails(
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
            )
        }

    suspend fun begin(notice: GuestBookingNotice): Boolean =
        transaction { sql ->
            val now = clock.instant()
            val started =
                sql.update(
                    "UPDATE guest_booking_notices SET status='SENDING',attempts=attempts+1,lease_until=? " +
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
            started == 1
        }

    suspend fun finish(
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
                        "outcome=?,telegram_message_id=?,next_attempt_at=? WHERE id=? AND claim_id=? " +
                        "AND (status='SENDING' OR (status='PREPARING' AND lease_until>?))",
                    status.name,
                    outcome,
                    messageId,
                    retryAt ?: clock.instant(),
                    notice.id,
                    notice.claim,
                    clock.instant(),
                )
            if (finished == 1 && status == GuestBookingDeliveryStatus.QUEUED) {
                sql.update(
                    "UPDATE guest_booking_notices SET status='SUPERSEDED',outcome='NEWER_CHANGE' " +
                        "WHERE id=? AND status='QUEUED' AND EXISTS (SELECT 1 FROM guest_booking_notices newer " +
                        "WHERE newer.booking_id=? AND newer.id>?)",
                    notice.id,
                    notice.booking,
                    notice.id,
                )
            }
        }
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

    private companion object {
        const val LEASE_SECONDS = 60L
    }
}
