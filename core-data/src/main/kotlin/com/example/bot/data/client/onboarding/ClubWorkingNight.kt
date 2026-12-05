package com.example.bot.data.client.onboarding

import com.example.bot.policy.CabinetBookingRules
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import java.time.Instant
import java.util.UUID

internal class ClubWorkingNight(
    val session: OnboardingSession,
    val clubId: Long,
    val eventId: Long,
    val night: LockedCanonicalNight,
) {
    val sql get() = session.sql
    val ledger get() = ClubTableLedger(session, clubId, night.legacyStart)
    val bookings get() = ClubDeskReservations(this)

    fun table(physicalId: Long): DeskTable = resolveTable(physicalId, strict = true) ?: fail("not_found")

    fun eligibleTable(physicalId: Long): DeskTable? = resolveTable(physicalId, strict = false)

    private fun resolveTable(
        physicalId: Long,
        strict: Boolean,
    ): DeskTable? {
        val row =
            sql.row(
                """
                SELECT ht.id,ht.capacity,ht.table_number,h.is_active AS hall_active,ht.is_active,
                    t.active AS booking_active,t.id AS verified_table_id,
                    ht.booking_table_id,ht.booking_club_id,t.min_deposit${sql.capacityColumns("t")}
                FROM halls h JOIN hall_tables ht ON ht.hall_id=h.id
                LEFT JOIN tables t ON t.id=ht.booking_table_id AND t.club_id=h.club_id AND t.club_id=ht.booking_club_id
                    AND t.table_number=ht.table_number AND t.capacity=ht.capacity
                WHERE h.club_id=? AND ht.id=?
                """.trimIndent(),
                clubId,
                physicalId,
            ) ?: return null
        val mapped = row.bookingTableIssue(clubId) == null
        val active = row.active("hall_active") && row.active()
        val problem =
            when {
                !active || !mapped -> "invalid_transition"
                !isFenced(row.long("verified_table_id")) -> "operations_table_not_enabled"
                else -> null
            }
        return if (problem != null) {
            if (strict) fail(problem)
            null
        } else {
            DeskTable(
                physicalId,
                row.long("verified_table_id"),
                row.long("table_number"),
                row.bookingCapacity(),
                checkNotNull(row["min_deposit"]),
            )
        }
    }

    fun bookingCutoff(client: Long): Instant {
        val rules =
            sql.row(
                "SELECT cutoff_minutes FROM client_club_booking_rules WHERE client_id=? AND club_id=?",
                client,
                clubId,
            )
        val cutoff = rules?.long("cutoff_minutes") ?: CabinetBookingRules().cutoffMinutes.toLong()
        return night.end.minusSeconds(cutoff * 60)
    }

    fun deposit(table: DeskTable): AppliedBookingDeposit =
        if (sql.depositRulesPresent) {
            BookingDepositRules(sql).applicable(clubId, night.id, table.bookingId)
        } else {
            AppliedBookingDeposit(BookingDepositRule.fixed(table.minDeposit), false)
        }

    fun isFenced(bookingTableId: Long): Boolean =
        sql.row(
            "SELECT 1 AS present FROM booking_cutover_fences WHERE club_id=? AND " +
                "canonical_night_id=? AND booking_table_id=?",
            clubId,
            night.id,
            bookingTableId,
        ) != null

    fun latest(
        bookingTableId: Long,
        lock: Boolean = false,
    ): DbRow? =
        sql.row(
            "SELECT id,status,staff_booking_id FROM table_sessions WHERE club_id=? AND " +
                "night_start_utc=? AND table_id=? " +
                "ORDER BY id DESC LIMIT 1" + if (lock) sql.updateLock() else "",
            clubId,
            night.legacyStart,
            bookingTableId,
        )

    fun checkLastSession(
        table: DeskTable,
        body: JsonObject,
    ): DbRow? {
        val row = latest(table.bookingId, lock = true)
        if (row?.get("id") != body.string("expectedLastSessionId")) fail("version_conflict")
        return row
    }

    fun requireOpenSession(
        table: DeskTable,
        body: JsonObject,
    ): DbRow =
        checkLastSession(table, body)
            ?.takeIf { it.long("id") == body.id("sessionId") && it["status"] == "OPEN" }
            ?: fail("version_conflict")

    fun stopped(bookingTableId: Long): Boolean =
        sql.row(
            "SELECT 1 AS present FROM client_night_table_sales_stops WHERE club_id=? AND night_id=? " +
                "AND booking_table_id=?",
            clubId,
            night.id,
            bookingTableId,
        ) != null

    fun openHolds(
        bookingTableId: Long,
        exceptHold: UUID? = null,
    ): Boolean = holdExpiresAt(bookingTableId, exceptHold) != null

    fun holdExpiresAt(
        bookingTableId: Long,
        exceptHold: UUID? = null,
    ): Instant? =
        sql
            .row(
                "SELECT expires_at FROM booking_holds WHERE table_id=? AND expires_at>? AND " +
                    "(event_id=? OR (slot_start<? AND slot_end>?)) AND (CAST(id AS VARCHAR)<>?) " +
                    "ORDER BY expires_at LIMIT 1",
                bookingTableId,
                session.now,
                eventId,
                night.end,
                night.legacyStart,
                exceptHold?.toString().orEmpty(),
            )?.instant("expires_at")

    fun activeBookings(bookingTableId: Long): List<DbRow> =
        sql.rows(
            "SELECT id,event_id,status FROM bookings WHERE club_id=? AND table_id=? AND " +
                "staff_closed_session_id IS NULL " +
                "AND status IN ('BOOKED','CONFIRMED','SEATED') AND (event_id=? OR (slot_start<? AND slot_end>?)) " +
                "ORDER BY id LIMIT 2",
            clubId,
            bookingTableId,
            eventId,
            night.end,
            night.legacyStart,
        )

    fun available(
        table: DeskTable,
        exceptHold: UUID? = null,
        ownBooking: String? = null,
    ): Boolean =
        !stopped(table.bookingId) &&
            !openHolds(table.bookingId, exceptHold) &&
            latest(table.bookingId)?.get("status") != "OPEN" &&
            activeBookings(table.bookingId).none { it["id"] != ownBooking }

    fun requireAvailable(
        table: DeskTable,
        ownBooking: String? = null,
    ) {
        if (!available(table, ownBooking = ownBooking)) fail("version_conflict")
    }
}

internal data class DeskTable(
    val physicalId: Long,
    val bookingId: Long,
    val number: Long,
    val limits: BookingCapacity,
    val minDeposit: String,
) {
    val capacity: Int get() = limits.guest
}

internal fun JsonObject.optionalUuid(key: String): UUID? =
    string(key)?.let { raw ->
        if (!raw.matches(Regex("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"))) fail("validation_error")
        UUID.fromString(raw)
    }

internal fun JsonObject.optionalCount(
    key: String,
    maximum: Int,
): Int? =
    this[key]?.takeUnless { it is JsonNull }?.let { input ->
        (input as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull?.takeIf { it in 1..maximum }
            ?: fail("validation_error")
    }
