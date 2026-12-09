package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.Connection
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

enum class StaffNoticeKind(
    val category: StaffNoticeCategory,
) {
    CONFIRMED(StaffNoticeCategory.BOOKINGS),
    CANCELLED(StaffNoticeCategory.BOOKINGS),
    MOVED(StaffNoticeCategory.BOOKINGS),
    TICKET_CREATED(StaffNoticeCategory.SUPPORT),
    GUEST_MESSAGE(StaffNoticeCategory.SUPPORT),
}

internal fun OnboardingSql.enqueueStaffBookingNotice(
    booking: UUID,
    club: Long,
    kind: StaffNoticeKind,
    now: Instant,
    command: String = "",
) {
    enqueueStaffNotice(club, kind, booking.toString(), command, now)
}

internal fun OnboardingSql.enqueueStaffNotice(
    club: Long,
    kind: StaffNoticeKind,
    subject: String,
    command: String,
    now: Instant,
) {
    if (!staffNoticesPresent) return
    val event = digest("${kind.name}/$subject/$command")
    val preferences =
        rows(
            "SELECT user_id,opt_in,authority_hash FROM staff_notice_preferences " +
                "WHERE club_id=? AND category=? ORDER BY user_id",
            club,
            kind.category.name,
        )
    preferences.forEach { preference ->
        val user = preference.long("user_id")
        val access = StaffNoticeAccess(this, club, user, now)
        if (access.fingerprint(kind.category) != preference["authority_hash"]) return@forEach
        val night =
            if (kind.category == StaffNoticeCategory.BOOKINGS) {
                access.bookingNight(UUID.fromString(subject)) ?: return@forEach
            } else {
                row(
                    "SELECT id FROM club_operational_nights WHERE club_id=? AND status='SCHEDULED' " +
                        "AND start_at<=? AND end_at>? ORDER BY id LIMIT 2",
                    club,
                    now,
                    now,
                )?.long("id")
            }
        update(
            """
            INSERT INTO staff_notices(link_id,club_id,recipient_id,category,opt_in,event_key,kind,
                subject_id,night_id,event_at,next_attempt_at)
            SELECT ?,?,?,?,?,?,?,?,?,?,?
            WHERE NOT EXISTS (SELECT 1 FROM staff_notices WHERE club_id=? AND recipient_id=? AND event_key=?)
            """.trimIndent(),
            UUID.randomUUID(),
            club,
            user,
            kind.category.name,
            UUID.fromString(preference.getValue("opt_in")),
            event,
            kind.name,
            subject,
            night,
            now,
            now,
            club,
            user,
            event,
        )
    }
}

data class StaffNoticeAttempt(
    val id: Long,
    val claim: UUID,
    val link: UUID,
    val kind: StaffNoticeKind,
    val clubName: String,
    val zone: String,
    val businessDate: String?,
    val table: String?,
    val telegram: Long,
    val occurredAt: Instant,
    val attempt: Int,
)

enum class StaffNoticeStatus { QUEUED, SENT, FAILED, UNKNOWN, DISCARDED }

class StaffNoticeQueue(
    private val source: DataSource,
    private val publishedClubIds: Set<Long>,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun begin(from: Instant): StaffNoticeAttempt? =
        transaction { sql ->
            val now = clock.instant()
            sql.update(
                "UPDATE staff_notices SET status='UNKNOWN',lease_until=NULL,claim_id=NULL " +
                    "WHERE status='SENDING' AND lease_until<=?",
                now,
            )
            sql.update("UPDATE staff_notices SET status='DISCARDED' WHERE status='QUEUED' AND event_at<?", from)
            val candidate =
                sql.row(
                    "SELECT id,club_id FROM staff_notices WHERE status='QUEUED' " +
                        "AND next_attempt_at<=? ORDER BY id LIMIT 1",
                    now,
                ) ?: return@transaction null
            val id = candidate.long("id")
            val club = candidate.long("club_id")
            val client = sql.noticeClient(club)
            if (client != null) sql.row("SELECT id FROM clients WHERE id=?" + sql.updateLock(), client)
            val row =
                sql
                    .row("SELECT * FROM staff_notices WHERE id=?" + sql.updateLock(), id)
                    ?.takeIf { it["status"] == "QUEUED" && it.instant("next_attempt_at") <= clock.instant() }
                    ?: return@transaction null
            val current = clock.instant()
            val kind = StaffNoticeKind.valueOf(checkNotNull(row["kind"]))
            val authorized = sql.authorizeDelivery(row, current, publishedClubIds)
            if (authorized == null) {
                sql.update("UPDATE staff_notices SET status='DISCARDED' WHERE id=?", id)
                return@transaction null
            }
            val (access, details) = authorized
            val clubRow = sql.row("SELECT name,timezone FROM clubs WHERE id=?", club) ?: return@transaction null
            val claim = UUID.randomUUID()
            sql.update(
                "UPDATE staff_notices SET status='SENDING',attempts=attempts+1,lease_until=?,claim_id=? WHERE id=?",
                current.plusSeconds(60),
                claim,
                id,
            )
            StaffNoticeAttempt(
                id,
                claim,
                UUID.fromString(row.getValue("link_id")),
                kind,
                checkNotNull(clubRow["name"]),
                checkNotNull(details.zone ?: clubRow["timezone"]),
                details.businessDate,
                details.table,
                checkNotNull(access.telegram),
                row.instant("event_at"),
                row.long("attempts").toInt() + 1,
            )
        }

    suspend fun stillAllowed(notice: StaffNoticeAttempt): Boolean =
        transaction { sql ->
            val row =
                sql.row(
                    "SELECT * FROM staff_notices WHERE id=? AND claim_id=? AND status='SENDING' AND lease_until>?",
                    notice.id,
                    notice.claim,
                    clock.instant(),
                ) ?: return@transaction false
            val client = sql.noticeClient(row.long("club_id")) ?: return@transaction false
            sql.row("SELECT id FROM clients WHERE id=?" + sql.updateLock(), client)
            val now = clock.instant()
            row.instant("lease_until") > now && sql.authorizeDelivery(row, now, publishedClubIds) != null
        }

    suspend fun finish(
        notice: StaffNoticeAttempt,
        status: StaffNoticeStatus,
        retryAt: Instant? = null,
        messageId: Int? = null,
    ) = transaction { sql ->
        sql.update(
            "UPDATE staff_notices SET status=?,next_attempt_at=?,telegram_message_id=?, " +
                "claim_id=NULL,lease_until=NULL " +
                "WHERE id=? AND claim_id=? AND status='SENDING'",
            status.name,
            retryAt ?: clock.instant(),
            messageId,
            notice.id,
            notice.claim,
        )
    }

    private suspend fun <T> transaction(block: (OnboardingSql) -> T): T =
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.transactionIsolation = Connection.TRANSACTION_READ_COMMITTED
                connection.autoCommit = false
                try {
                    block(OnboardingSql(connection)).also { connection.commit() }
                } finally {
                    connection.rollback()
                }
            }
        }
}

private fun OnboardingSql.authorizeDelivery(
    row: DbRow,
    now: Instant,
    publishedClubIds: Set<Long>,
): Pair<StaffNoticeAccess, StaffNoticeObject>? {
    val club = row.long("club_id")
    val user = row.long("recipient_id")
    val category = StaffNoticeCategory.valueOf(checkNotNull(row["category"]))
    val access = StaffNoticeAccess(this, club, user, now)
    val preference = staffNoticePreference(club, user, category)
    if (preference == null ||
        preference["opt_in"] != row["opt_in"] ||
        access.fingerprint(category) != preference["authority_hash"]
    ) {
        return null
    }
    return staffNoticeObject(row, access, publishedClubIds)?.let { access to it }
}

private data class StaffNoticeObject(
    val night: Long?,
    val businessDate: String?,
    val zone: String?,
    val table: String? = null,
)

private fun OnboardingSql.staffNoticeObject(
    notice: DbRow,
    access: StaffNoticeAccess,
    publishedClubIds: Set<Long>,
): StaffNoticeObject? {
    val club = notice.long("club_id")
    val category = StaffNoticeCategory.valueOf(checkNotNull(notice["category"]))
    val subject = checkNotNull(notice["subject_id"])
    val nightId = notice["night_id"]?.toLongOrNull()
    val booking = subject.takeIf { category == StaffNoticeCategory.BOOKINGS }?.let(UUID::fromString)
    val permitted =
        if (booking != null) {
            nightId != null && access.bookingNight(booking) == nightId
        } else {
            club in publishedClubIds &&
                row("SELECT id FROM tickets WHERE id=? AND club_id=?", subject.toLong(), club) != null
        }
    if (!permitted) return null
    val table =
        booking?.let {
            row("SELECT table_number FROM bookings WHERE id=? AND club_id=?", it, club)?.get("table_number")
        }
    val night =
        nightId?.let {
            row("SELECT business_date,timezone FROM club_operational_nights WHERE id=? AND club_id=?", it, club)
        }
    return StaffNoticeObject(nightId, night?.get("business_date"), night?.get("timezone"), table)
}

internal fun OnboardingSession.openStaffNotice(body: JsonObject): JsonObject {
    if (!sql.staffNoticesPresent) fail("not_found")
    requireBusinessIdentity()
    val user = userId ?: fail("not_found")
    val link = body.optionalUuid("notice") ?: fail("validation_error")
    val record =
        sql.row("SELECT * FROM staff_notices WHERE link_id=? AND recipient_id=?", link, user) ?: fail("not_found")
    val club = record.long("club_id")
    requireClubGrant(club)
    val access = StaffNoticeAccess(sql, club, user, now)
    if (access.fingerprint(StaffNoticeCategory.valueOf(checkNotNull(record["category"]))) == null) fail("not_found")
    val details = sql.staffNoticeObject(record, access, publishedGuestClubIds) ?: fail("not_found")
    return buildJsonObject {
        put("clubId", club.toString())
        put("category", record["category"])
        put("subjectId", record["subject_id"])
        details.night?.let { put("nightId", it.toString()) }
    }
}
