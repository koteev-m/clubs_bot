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
    CHANGED(StaffNoticeCategory.BOOKINGS),
    SEATED(StaffNoticeCategory.TABLES),
    LATE(StaffNoticeCategory.TABLES),
    RELEASED(StaffNoticeCategory.TABLES),
    SHIFT_OPENED(StaffNoticeCategory.SHIFTS),
    SHIFT_CLOSED(StaffNoticeCategory.SHIFTS),
    REPORT_READY(StaffNoticeCategory.REPORTS),
    TASK_ASSIGNED(StaffNoticeCategory.TASKS),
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

// Closing produces one envelope per recipient, even with both switches on.
internal fun OnboardingSql.enqueueStaffClosing(
    club: Long,
    report: Long,
    night: Long,
    now: Instant,
) = enqueueStaffNotice(club, StaffNoticeKind.SHIFT_CLOSED, report.toString(), "", now, night)

internal fun OnboardingSql.enqueueStaffNotice(
    club: Long,
    kind: StaffNoticeKind,
    subject: String,
    command: String,
    now: Instant,
    canonicalNight: Long? = null,
    recipient: Long? = null,
) {
    if (!staffNoticesPresent) return
    val event = digest("${kind.name}/$subject/$command")
    val closing = kind == StaffNoticeKind.SHIFT_CLOSED
    val preferences =
        rowsWithArguments(
            "SELECT user_id,opt_in,authority_hash,category FROM staff_notice_preferences " +
                "WHERE club_id=? AND category IN (?,?) " +
                (if (recipient == null) "" else "AND user_id=? ") + "ORDER BY user_id",
            listOfNotNull(club, kind.category.name, if (closing) "REPORTS" else kind.category.name, recipient),
        )
    preferences.groupBy { it.long("user_id") }.forEach { (user, rows) ->
        val access = StaffNoticeAccess(this, club, user, now)
        val eligible =
            rows.filter {
                val category = StaffNoticeCategory.valueOf(checkNotNull(it["category"]))
                access.fingerprint(category) == it["authority_hash"]
            }
        val primary = eligible.firstOrNull { it["category"] == "REPORTS" } ?: eligible.firstOrNull() ?: return@forEach
        val actual = if (closing && primary["category"] == "REPORTS") StaffNoticeKind.REPORT_READY else kind
        val secondary = eligible.singleOrNull { it != primary }?.get("opt_in")
        val night =
            when {
                canonicalNight != null -> canonicalNight
                actual.category == StaffNoticeCategory.BOOKINGS || actual == StaffNoticeKind.LATE ->
                    access.bookingNight(UUID.fromString(subject)) ?: return@forEach
                kind.category == StaffNoticeCategory.TASKS -> null
                else ->
                    row(
                        "SELECT id FROM club_operational_nights WHERE club_id=? AND status='SCHEDULED' " +
                            "AND start_at<=? AND end_at>? ORDER BY id LIMIT 2",
                        club,
                        now,
                        now,
                    )?.long("id")
            }
        val inserted =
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
                actual.category.name,
                UUID.fromString(primary.getValue("opt_in")),
                event,
                actual.name,
                subject,
                night,
                now,
                now,
                club,
                user,
                event,
            )
        if (inserted == 1 && secondary != null) {
            update(
                "UPDATE staff_notices SET shift_opt_in=? WHERE club_id=? AND recipient_id=? AND event_key=?",
                UUID.fromString(secondary),
                club,
                user,
                event,
            )
        }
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
    suspend fun begin(from: Instant): StaffNoticeAttempt? {
        transaction { sql ->
            val filter = "status='SENDING' AND lease_until<=?"
            DeliveryStream.STAFF.recover(sql, from, filter, clock.instant()) { id ->
                sql.update("UPDATE staff_notices SET status='UNKNOWN',lease_until=NULL,claim_id=NULL WHERE id=?", id)
            }
        }
        return transaction { sql ->
            val now = clock.instant()
            val candidate =
                sql.row(
                    "SELECT id,club_id FROM staff_notices WHERE status='QUEUED' " +
                        "AND next_attempt_at<=? AND " + DeliveryStream.STAFF.eligible() + " ORDER BY id LIMIT 1",
                    now,
                    from,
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
            if (!DeliveryStream.STAFF.admittedLocked(sql, id)) return@transaction null
            val current = clock.instant()
            val authorized = sql.authorizeDelivery(row, current, publishedClubIds)
            if (authorized == null) {
                sql.update("UPDATE staff_notices SET status='DISCARDED' WHERE id=?", id)
                return@transaction null
            }
            val (access, details) = authorized
            val kind = details.kind
            if (kind.name != row["kind"]) sql.useShiftSubscription(id)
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
    }

    suspend fun stillAllowed(notice: StaffNoticeAttempt): Boolean = prepareSend(notice)?.kind == notice.kind

    // No external call has started. If only the shift opt-in survives, use it under the same lease.
    suspend fun prepareSend(notice: StaffNoticeAttempt): StaffNoticeAttempt? =
        transaction { sql ->
            val club =
                sql.row("SELECT club_id FROM staff_notices WHERE id=?", notice.id)?.long("club_id")
                    ?: return@transaction null
            val client = sql.noticeClient(club) ?: return@transaction null
            sql.row("SELECT id FROM clients WHERE id=?" + sql.updateLock(), client)
            val row =
                sql.row(
                    "SELECT * FROM staff_notices WHERE id=? AND claim_id=? AND status='SENDING'" + sql.updateLock(),
                    notice.id,
                    notice.claim,
                ) ?: return@transaction null
            if (!DeliveryStream.STAFF.admittedLocked(sql, notice.id)) return@transaction null
            val now = clock.instant()
            val (access, current) = sql.authorizeDelivery(row, now, publishedClubIds) ?: return@transaction null
            if (access.telegram != notice.telegram || row.instant("lease_until") <= clock.instant()) {
                return@transaction null
            }
            if (current.kind.name != row["kind"]) sql.useShiftSubscription(notice.id)
            notice.copy(kind = current.kind, table = current.table)
        }

    suspend fun finish(
        notice: StaffNoticeAttempt,
        status: StaffNoticeStatus,
        retryAt: Instant? = null,
        messageId: Int? = null,
    ) = transaction { sql ->
        // A closed rollout is not a revoked subscription. Keep the unstarted claim frozen.
        if (status == StaffNoticeStatus.DISCARDED && !DeliveryStream.STAFF.admitted(sql, notice.id)) {
            return@transaction 0
        }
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

private fun OnboardingSql.useShiftSubscription(id: Long) {
    val changed =
        update(
            "UPDATE staff_notices SET category='SHIFTS',kind='SHIFT_CLOSED',opt_in=shift_opt_in," +
                "shift_opt_in=NULL WHERE id=? AND kind='REPORT_READY' AND shift_opt_in IS NOT NULL",
            id,
        )
    check(changed == 1)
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

    fun allowed(
        topic: StaffNoticeCategory,
        token: String?,
    ): Boolean {
        val preference = staffNoticePreference(club, user, topic) ?: return false
        return preference["opt_in"] == token && access.fingerprint(topic) == preference["authority_hash"]
    }
    val effective =
        when {
            allowed(category, row["opt_in"]) -> row
            row["kind"] == "REPORT_READY" &&
                row["shift_opt_in"] != null &&
                allowed(StaffNoticeCategory.SHIFTS, row["shift_opt_in"]) ->
                row + mapOf("category" to "SHIFTS", "kind" to "SHIFT_CLOSED")
            else -> return null
        }
    return staffNoticeObject(effective, access, publishedClubIds, sending = true)?.let { access to it }
}

private data class StaffNoticeObject(
    val kind: StaffNoticeKind,
    val night: Long?,
    val businessDate: String?,
    val zone: String?,
    val table: String? = null,
    val tableId: String? = null,
    val shiftStatus: String? = null,
    val historical: Boolean = false,
)

private fun OnboardingSql.staffNoticeObject(
    notice: DbRow,
    access: StaffNoticeAccess,
    publishedClubIds: Set<Long>,
    sending: Boolean = false,
): StaffNoticeObject? {
    val club = notice.long("club_id")
    val kind = StaffNoticeKind.valueOf(checkNotNull(notice["kind"]))
    if (kind.category.name != notice["category"]) return null
    val subject = checkNotNull(notice["subject_id"])
    val nightId = notice["night_id"]?.toLongOrNull()
    val night =
        nightId?.let {
            row("SELECT business_date,timezone FROM club_operational_nights WHERE id=? AND club_id=?", it, club)
        }
    val details = StaffNoticeObject(kind, nightId, night?.get("business_date"), night?.get("timezone"))
    return when (kind) {
        StaffNoticeKind.TICKET_CREATED, StaffNoticeKind.GUEST_MESSAGE ->
            details.takeIf {
                club in publishedClubIds &&
                    row("SELECT id FROM tickets WHERE id=? AND club_id=?", subject.toLong(), club) != null
            }
        StaffNoticeKind.TASK_ASSIGNED ->
            row("SELECT * FROM club_staff_tasks WHERE id=? AND club_id=?", subject.toLong(), club)
                ?.takeIf { access.taskRecipient(it) && (!sending || it["status"] == "PENDING") }
                ?.let { details }
        StaffNoticeKind.LATE -> lateNotice(access, notice, details)
        StaffNoticeKind.SEATED, StaffNoticeKind.RELEASED ->
            seatingNotice(access, notice, details, sending)
        StaffNoticeKind.SHIFT_OPENED, StaffNoticeKind.SHIFT_CLOSED, StaffNoticeKind.REPORT_READY ->
            shiftNotice(access, notice, details, sending)
        else -> {
            val booking = UUID.fromString(subject)
            details.takeIf { nightId != null && access.bookingNight(booking) == nightId }?.let {
                row("SELECT table_number FROM bookings WHERE id=? AND club_id=?", booking, club)
                    ?.let { item -> details.copy(table = item["table_number"]) }
            }
        }
    }
}

private fun OnboardingSql.lateNotice(
    access: StaffNoticeAccess,
    notice: DbRow,
    details: StaffNoticeObject,
): StaffNoticeObject? {
    val night = details.night ?: return null
    val booking = UUID.fromString(notice.getValue("subject_id"))
    val history = access.historicalSeating(night)
    val allowed = history || access.bookingNight(booking) == night
    // No historical booking access. Only the table and the non-voided check-in event.
    val checkin =
        row(
            """
            SELECT b.table_number FROM bookings b
            JOIN canonical_night_event_links l ON l.event_id=b.event_id AND l.club_id=b.club_id
            JOIN club_operational_nights n ON n.id=l.canonical_night_id AND n.club_id=b.club_id
            JOIN checkins c ON c.club_id=b.club_id AND c.event_id=b.event_id
            WHERE b.club_id=? AND b.id=? AND n.id=? AND c.subject_type='BOOKING'
            AND c.subject_id=? AND c.result_status='LATE'
            AND NOT EXISTS (SELECT 1 FROM club_visits v WHERE v.club_id=b.club_id AND v.user_id=b.guest_user_id
                AND v.night_start_utc=n.start_at AND v.guest_admission_voided_at IS NOT NULL)
            """.trimIndent(),
            notice.long("club_id"),
            booking,
            night,
            booking.toString(),
        )
    return checkin?.takeIf { allowed }?.let { details.copy(table = it["table_number"], historical = history) }
}

private fun OnboardingSql.seatingNotice(
    access: StaffNoticeAccess,
    notice: DbRow,
    details: StaffNoticeObject,
    sending: Boolean,
): StaffNoticeObject? {
    val night = details.night ?: return null
    val historical = access.historicalSeating(night)
    val readable = historical || access.readableDeskNight(night)
    val seat =
        row(
            """
            SELECT r.hall_table_id,t.table_number,s.status FROM client_table_operation_receipts r
            JOIN table_sessions s ON s.id=r.session_id AND s.club_id=r.club_id
            JOIN tables t ON t.id=s.table_id AND t.club_id=s.club_id
            JOIN club_operational_nights n ON n.club_id=r.club_id AND n.id=r.night_id AND n.start_at=s.night_start_utc
            WHERE r.client_id=? AND r.club_id=? AND r.night_id=? AND r.action='seat' AND s.id=?
            """.trimIndent(),
            access.client,
            notice.long("club_id"),
            night,
            notice.long("subject_id"),
        )
    return seat
        ?.takeIf {
            readable &&
                when (details.kind) {
                    StaffNoticeKind.SEATED -> !sending || it["status"] == "OPEN"
                    else -> it["status"] == "CLOSED"
                }
        }?.let { details.copy(table = it["table_number"], tableId = it["hall_table_id"], historical = historical) }
}

private fun OnboardingSql.shiftNotice(
    access: StaffNoticeAccess,
    notice: DbRow,
    details: StaffNoticeObject,
    sending: Boolean,
): StaffNoticeObject? {
    val shift =
        row(
            "SELECT r.status,r.closed_at FROM shift_reports r " +
                "JOIN club_operational_nights n ON n.club_id=r.club_id AND n.start_at=r.night_start_utc " +
                "WHERE r.id=? AND r.club_id=? AND n.id=? AND n.client_id=? AND n.status='SCHEDULED'",
            notice.long("subject_id"),
            notice.long("club_id"),
            details.night,
            access.client,
        )
    return shift
        ?.takeIf {
            if (details.kind == StaffNoticeKind.SHIFT_OPENED) {
                !sending || it["status"] == "DRAFT"
            } else {
                it["status"] == "CLOSED" && it["closed_at"] != null
            }
        }?.let { details.copy(shiftStatus = it["status"]) }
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
        put("subjectId", if (details.historical) link.toString() else record["subject_id"])
        details.tableId?.let { put("tableId", it) }
        if (details.historical) {
            put("history", true)
            put("tableNumber", details.table)
            put("event", details.kind.name)
        }
        val topic = details.kind.category
        if (details.historical || topic == StaffNoticeCategory.SHIFTS || topic == StaffNoticeCategory.REPORTS) {
            put("businessDate", details.businessDate)
            put("timezone", details.zone)
            put("shiftStatus", details.shiftStatus)
            put("clubName", calendarClub(club)["name"])
        }
        details.night?.let { put("nightId", it.toString()) }
    }
}
