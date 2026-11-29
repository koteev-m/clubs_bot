package com.example.bot.data.client.onboarding

import com.example.bot.policy.CabinetBookingRules
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DateTimeException
import java.time.Instant
import java.util.UUID

internal class ClubDeskReservations(
    private val state: ClubWorkingNight,
) {
    private val sql get() = state.sql
    private val session get() = state.session
    private val now get() = session.now
    private val night get() = state.night
    private val club get() = state.clubId

    fun forSeating(
        table: DeskTable,
        bookingId: UUID?,
    ): DbRow? {
        if (bookingId == null) return null
        val row = requireBooking(table, bookingId, setOf("BOOKED", "SEATED"))
        if (sql.row("SELECT id FROM table_sessions WHERE club_id=? AND staff_booking_id=? LIMIT 1", club, bookingId) !=
            null
        ) {
            fail("version_conflict")
        }
        if (entry(row) == "DENIED") fail("entry_denied")
        return row
    }

    fun entry(booking: DbRow): String? =
        checkinStatus(booking, arrivedOnly = false)
            ?: "ARRIVED".takeIf { DeskBookingAdmission(state).alreadyVisited(booking) }

    private fun hasArrived(booking: DbRow): Boolean =
        DeskBookingAdmission(state).alreadyVisited(booking) || checkinStatus(booking, arrivedOnly = true) != null

    private fun checkinStatus(
        booking: DbRow,
        arrivedOnly: Boolean,
    ): String? =
        sql
            .row(
                """
                SELECT c.result_status FROM checkins c WHERE c.club_id=? AND c.event_id=?
                AND (?=FALSE OR c.result_status='DENIED')
                AND (?=FALSE OR c.result_status IN ('ARRIVED','LATE'))
                AND ((c.subject_type='BOOKING' AND (c.subject_id=? OR EXISTS (
                    SELECT 1 FROM bookings b WHERE b.club_id=c.club_id AND b.event_id=c.event_id
                    AND CAST(b.id AS VARCHAR)=c.subject_id AND b.guest_user_id=?)))
                OR (c.subject_type='GUEST_LIST_ENTRY' AND EXISTS (
                    SELECT 1 FROM guest_list_entries e JOIN users u ON u.telegram_user_id=e.telegram_user_id
                    WHERE CAST(e.id AS VARCHAR)=c.subject_id AND u.id=?)))
                ORDER BY CASE WHEN c.result_status='DENIED' THEN 0 ELSE 1 END, c.occurred_at DESC, c.id DESC LIMIT 1
                """.trimIndent(),
                club,
                state.eventId,
                DeskBookingAdmission(state).isVoided(booking),
                arrivedOnly,
                booking["id"],
                booking["guest_user_id"]?.toLong(),
                booking["guest_user_id"]?.toLong(),
            )?.get("result_status")

    fun apply(
        action: String,
        table: DeskTable,
        body: JsonObject,
    ): DeskResult =
        when (action) {
            "stop_sales", "resume_sales" -> {
                body.only(BASE)
                sales(action, table)
                DeskResult()
            }
            "create_booking" -> {
                body.only(BASE + setOf("guestName", "phone", "guests", "arrivalBy", "note", BOOKING_DEPOSIT_FIELD))
                create(table, body)
            }
            else -> changeBooking(action, table, body)
        }

    private fun changeBooking(
        action: String,
        table: DeskTable,
        body: JsonObject,
    ): DeskResult {
        val id = body.optionalUuid("bookingId") ?: fail("validation_error")
        val statuses = if (action == "mark_arrived") setOf("BOOKED", "SEATED") else setOf("BOOKED")
        val booking = requireBooking(table, id, statuses)
        if (body.string("expectedUpdatedAt") != booking.instant("updated_at").toString()) fail("version_conflict")
        val fields = BASE + setOf("bookingId", "expectedUpdatedAt")
        if (action == "update_booking" || action == "move_booking") {
            return if (action == "move_booking") {
                move(table, body, id, booking, fields)
            } else {
                body.only(fields + setOf("arrivalBy", "guests", BOOKING_DEPOSIT_FIELD))
                update(table, body, id, booking)
            }
        }
        when (action) {
            "cancel_booking" -> {
                body.only(fields + "reason")
                status(id, "CANCELLED", body.text("reason", DESK_NOTE_LENGTH, required = true))
            }
            "no_show" -> {
                body.only(fields)
                if (!expire(booking, now)) fail("invalid_transition")
            }
            "mark_arrived" -> {
                body.only(fields)
                DeskBookingAdmission(state).mark(id, booking, deadline(booking), entry(booking))
            }
            "extend_wait" -> {
                body.only(fields + "waitUntil")
                val until = instant(body, "waitUntil") ?: fail("validation_error")
                val deadline = deadline(booking)
                if ((deadline != null && deadline <= now) || entry(booking) != null) fail("invalid_transition")
                if (until <= (deadline ?: now) || until > night.end) fail("validation_error")
                sql.update(
                    "UPDATE bookings SET staff_wait_until=?,updated_at=? WHERE id=? AND club_id=?",
                    until,
                    now,
                    id,
                    club,
                )
            }
            else -> fail("validation_error")
        }
        return DeskResult(bookingId = id)
    }

    private fun update(
        table: DeskTable,
        body: JsonObject,
        id: UUID,
        booking: DbRow,
    ): DeskResult {
        val previous = booking["staff_booking_deposit_minor"]?.toLong()
        val agreed = if (BOOKING_DEPOSIT_FIELD in body) body.bookingDepositMinor() else previous
        if (agreed != null && agreed != previous) {
            val minimum = maxOf(table.minDeposit.depositMinor(), checkNotNull(booking["min_deposit"]).depositMinor())
            if (agreed < minimum) fail("validation_error")
        }
        sql.update(
            "UPDATE bookings SET arrival_by=?,guests_count=?,staff_booking_deposit_minor=?,updated_at=? " +
                "WHERE id=? AND club_id=?",
            arrival(body),
            body.optionalCount("guests", minOf(MAX_BOOKING_GUESTS, table.capacity)) ?: fail("validation_error"),
            agreed,
            now,
            id,
            club,
        )
        return DeskResult(
            bookingId = id,
            auditDetails =
                buildJsonObject {
                    if (agreed != previous) {
                        put("previousBookingDepositMinor", previous?.toString())
                        put(BOOKING_DEPOSIT_FIELD, agreed?.toString())
                    }
                },
        )
    }

    private fun move(
        table: DeskTable,
        body: JsonObject,
        id: UUID,
        booking: DbRow,
        fields: Set<String>,
    ): DeskResult {
        body.only(fields + setOf("destinationTableId", "arrivalBy"))
        val destination = if (body["destinationTableId"] == null) table else state.table(body.id("destinationTableId"))
        val originalArrival = booking["arrival_by"]?.let { booking.instant("arrival_by") }
        val newArrival = if (body["arrivalBy"] == null) originalArrival else arrival(body) ?: fail("validation_error")
        if (destination == table && originalArrival == newArrival) fail("validation_error")
        if (destination != table) {
            if (destination.capacity < booking.long("guests_count")) fail("validation_error")
            state.requireAvailable(destination)
        }
        sql.update(
            "UPDATE bookings SET table_id=?,table_number=?,arrival_by=?,updated_at=? WHERE id=? AND club_id=?",
            destination.bookingId,
            destination.number,
            newArrival,
            now,
            id,
            club,
        )
        return DeskResult(
            bookingId = id,
            auditDetails =
                buildJsonObject {
                    put("fromTableId", table.physicalId.toString())
                    put("toTableId", destination.physicalId.toString())
                    put("fromArrivalBy", originalArrival?.toString())
                    put("toArrivalBy", newArrival?.toString())
                },
        )
    }

    fun deadline(booking: DbRow): Instant? {
        val extended = booking["staff_wait_until"]?.let { booking.instant("staff_wait_until") }
        val regular =
            booking["arrival_by"]?.let {
                minOf(night.end, booking.instant("arrival_by").plusSeconds(retentionMinutes(booking) * 60))
            }
        return listOfNotNull(extended, regular).maxOrNull()?.coerceIn(night.legacyStart, night.end)
    }

    fun expire(
        booking: DbRow,
        checkedAt: Instant,
    ): Boolean {
        val due = deadline(booking)?.let { checkedAt >= it } == true
        if (!due || hasArrived(booking) || state.hasBookingObligations(booking)) {
            return false
        }
        return sql.update(
            "UPDATE bookings SET status='NO_SHOW',updated_at=? WHERE id=? AND club_id=? AND status='BOOKED' " +
                "AND staff_closed_session_id IS NULL",
            checkedAt,
            UUID.fromString(booking.getValue("id")),
            club,
        ) == 1
    }

    fun retentionMinutes(booking: DbRow): Long =
        booking["guest_retention_minutes"]?.toLong()
            ?: sql
                .row("SELECT retention_minutes FROM client_club_booking_rules WHERE club_id=?", club)
                ?.long("retention_minutes") ?: CabinetBookingRules().retentionMinutes.toLong()

    private fun create(
        table: DeskTable,
        body: JsonObject,
    ): DeskResult {
        state.requireAvailable(table)
        val name = body.text("guestName", MAX_GUEST_NAME, required = true)
        val phone = body.text("phone", MAX_PHONE).ifBlank { null }
        if (phone != null && !phone.matches(Regex("\\+[1-9][0-9]{6,14}"))) fail("validation_error")
        val count = body.optionalCount("guests", minOf(MAX_BOOKING_GUESTS, table.capacity)) ?: fail("validation_error")
        val minimum = table.minDeposit.depositMinor()
        val agreed = if (BOOKING_DEPOSIT_FIELD in body) body.bookingDepositMinor() else minimum
        if (agreed < minimum) fail("validation_error")
        val id = UUID.randomUUID()
        sql.update(
            "INSERT INTO bookings(id,event_id,club_id,table_id,table_number,guest_name,phone_e164,guests_count," +
                "min_deposit,total_deposit,arrival_by,status,qr_secret,idempotency_key," +
                "created_at,updated_at,slot_start,slot_end," +
                "staff_note,staff_created,staff_booking_deposit_minor) " +
                "VALUES (?,?,?,?,?,?,?,?,?,0,?,'BOOKED',?,?,?,?,?,?,?,TRUE,?)",
            id,
            state.eventId,
            club,
            table.bookingId,
            table.number,
            name,
            phone,
            count,
            table.minDeposit.toBigDecimal(),
            arrival(body),
            UUID.randomUUID().toString().replace("-", ""),
            "staff-booking-$id",
            now,
            now,
            night.legacyStart,
            night.end,
            body.text("note", DESK_NOTE_LENGTH).ifBlank { null },
            agreed,
        )
        return DeskResult(
            bookingId = id,
            auditDetails = buildJsonObject { put(BOOKING_DEPOSIT_FIELD, agreed.toString()) },
        )
    }

    private fun JsonObject.bookingDepositMinor(): Long =
        string(BOOKING_DEPOSIT_FIELD)?.takeIf(BOOKING_DEPOSIT_MINOR::matches)?.toLong() ?: fail("validation_error")

    private fun String.depositMinor(): Long = toBigDecimal().movePointRight(2).longValueExact()

    private fun requireBooking(
        table: DeskTable,
        id: UUID,
        statuses: Set<String>,
    ): DbRow =
        sql
            .row(
                "SELECT id,guest_user_id,status,arrival_by,updated_at,guests_count,staff_wait_until," +
                    "min_deposit,total_deposit,staff_booking_deposit_minor," +
                    "${sql.guestRetentionColumn()} AS guest_retention_minutes " +
                    "FROM bookings WHERE " +
                    "id=? AND club_id=? AND table_id=? AND event_id=? AND slot_start=? AND slot_end=? " +
                    "AND staff_closed_session_id IS NULL FOR UPDATE",
                id,
                club,
                table.bookingId,
                state.eventId,
                night.legacyStart,
                night.end,
            )?.takeIf { it["status"] in statuses } ?: fail("version_conflict")

    private fun sales(
        action: String,
        table: DeskTable,
    ) {
        val stopped = state.stopped(table.bookingId)
        if (action == "stop_sales" && !stopped) {
            sql.update(
                "INSERT INTO client_night_table_sales_stops(club_id,night_id,booking_table_id) VALUES (?,?,?)",
                club,
                night.id,
                table.bookingId,
            )
        }
        if (action == "resume_sales" && stopped) {
            sql.update(
                "DELETE FROM client_night_table_sales_stops WHERE club_id=? AND night_id=? AND booking_table_id=?",
                club,
                night.id,
                table.bookingId,
            )
        }
    }

    private fun status(
        id: UUID,
        status: String,
        reason: String?,
    ) {
        sql.update(
            "UPDATE bookings SET status=?,staff_cancellation_reason=?,updated_at=? WHERE id=? AND club_id=?",
            status,
            reason,
            now,
            id,
            club,
        )
    }

    private fun arrival(body: JsonObject): Instant? =
        instant(body, "arrivalBy")?.takeIf { night.contains(it) }
            ?: if (body.string("arrivalBy") == null) null else fail("validation_error")

    private fun instant(
        body: JsonObject,
        key: String,
    ): Instant? =
        body.string(key)?.let {
            try {
                Instant.parse(it)
            } catch (_: DateTimeException) {
                fail("validation_error")
            }
        }

    companion object {
        private const val BOOKING_DEPOSIT_FIELD = "bookingDepositMinor"
        private val BOOKING_DEPOSIT_MINOR = Regex("0|[1-9][0-9]{0,11}")
        private val BASE = setOf("action", "nightId", "tableId")
        val actions =
            setOf(
                "create_booking",
                "update_booking",
                "move_booking",
                "cancel_booking",
                "extend_wait",
                "no_show",
                "mark_arrived",
                "stop_sales",
                "resume_sales",
            )
    }
}

internal const val DESK_NOTE_LENGTH = 500
private const val MAX_BOOKING_GUESTS = 50
private const val MAX_GUEST_NAME = 160
private const val MAX_PHONE = 16
