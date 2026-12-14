package com.example.bot.data.client.onboarding

import com.example.bot.data.privacy.PhoneCipher
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal class GuestCheckout(
    private val guest: GuestCabinetSession,
    private val phoneCipher: PhoneCipher,
) {
    private val sql get() = guest.sql
    private val clubId get() = guest.clubId
    private val userId get() = guest.userId

    fun hold(
        nightId: Long,
        tableId: Long,
        key: UUID,
    ): JsonObject {
        val receipt = GuestReceipt("HOLD", key, "$nightId:$tableId")
        replay(receipt)?.let { result ->
            val hold = ownedHold(result) ?: fail("hold_expired")
            if (hold.instant("expires_at") <= guest.now) fail("hold_expired")
            return hold.view(guest.night(nightId), tableId)
        }

        val night = guest.night(nightId)
        val table = night.working.table(tableId)
        val now = guest.now
        if (now >= night.cutoffAt) fail("table_not_available")
        if (sql.row(
                "SELECT 1 FROM booking_holds h JOIN tables t ON t.id=h.table_id " +
                    "WHERE h.holder_user_id=? AND t.club_id=? AND h.expires_at>? LIMIT 1",
                userId,
                clubId,
                now,
            ) != null
        ) {
            fail("active_hold")
        }
        if (!night.working.available(table)) fail("table_not_available")
        val expires =
            minOf(
                night.cutoffAt,
                now.plusSeconds(
                    (guest.rules.holdMinutes ?: DEFAULT_GUEST_HOLD_MINUTES) * 60L,
                ),
            )
        val id = UUID.randomUUID()
        sql.update(
            "INSERT INTO booking_holds(id,event_id,table_id,holder_user_id,guests_count,min_deposit," +
                "slot_start,slot_end,expires_at,idempotency_key,guest_retention_minutes) " +
                "VALUES (?,?,?,?,1,?,?,?,?,?,?)",
            id,
            night.working.eventId,
            table.bookingId,
            userId,
            night.working
                .deposit(table)
                .rule.baseMinor
                .depositRubles(),
            night.start,
            night.end,
            expires,
            "guest-hold-$id",
            guest.rules.retentionMinutes,
        )
        record(receipt, id)
        guest.deadline = expires
        return checkNotNull(ownedHold(id)).view(night, tableId)
    }

    fun confirm(
        request: GuestConfirmation,
        key: UUID,
    ): JsonObject {
        val phone = request.phone?.trim()?.takeIf(String::isNotEmpty)
        if (request.guests !in 1..MAX_GUEST_BOOKING_PARTY) fail("validation_error")
        if (phone != null && !phone.matches(PHONE)) fail("validation_error")
        val contactHash = phone?.let { phoneCipher.hash(it) }.orEmpty()
        val receipt =
            GuestReceipt(
                "CONFIRM",
                key,
                "${request.nightId}:${request.holdId}:${request.guests}:${request.arrivalAt}:$contactHash:" +
                    "${request.depositVersion}:${request.expectedDepositMinor}",
            )
        replay(receipt)?.let { return guest.bookingView(it) }

        val night = guest.night(request.nightId)
        val hold = ownedHold(request.holdId) ?: fail("hold_expired")
        val tableId = hold["hall_table_id"]?.toLong() ?: fail("table_not_available")
        val table = night.working.table(tableId)
        val now = guest.now
        val sameNight =
            hold.long("event_id") == night.working.eventId &&
                hold.instant("slot_start") == night.start &&
                hold.instant("slot_end") == night.end
        if (!sameNight || hold.instant("expires_at") <= now || now >= night.cutoffAt) fail("hold_expired")
        if (!night.working.night.contains(request.arrivalAt) || request.arrivalAt < now) fail("outside_arrival_window")
        if (request.guests > table.capacity) fail("capacity_exceeded")
        val retention = hold.long("guest_retention_minutes").toInt()
        if (retention != guest.rules.retentionMinutes) fail("table_not_available")
        if (!night.working.available(table, request.holdId)) fail("table_not_available")
        val deposit = night.working.deposit(table)
        val minimum = deposit.rule.minimum(request.guests)
        if (request.depositVersion != deposit.quote(table.limits).string("version") ||
            request.expectedDepositMinor != minimum
        ) {
            fail("deposit_changed")
        }

        val protectedPhone = phone?.let { phoneCipher.protect(it) }
        val id = UUID.randomUUID()
        sql.update(
            "INSERT INTO bookings(id,event_id,club_id,table_id,table_number,guest_user_id,guest_name," +
                "encrypted_phone,phone_hash,guests_count," +
                "min_deposit,total_deposit,arrival_by,status,qr_secret,idempotency_key,created_at,updated_at," +
                "slot_start,slot_end,guest_retention_minutes,booking_channel," +
                "staff_booking_deposit_minor,deposit_rule_snapshot) " +
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,'BOOKED',?,?,?,?,?,?,?,'MINI_APP',?,?)",
            id,
            night.working.eventId,
            clubId,
            table.bookingId,
            table.number,
            userId,
            guest.session.actor.displayName
                ?.trim()
                ?.takeIf(String::isNotEmpty)
                ?.take(100),
            protectedPhone?.encrypted,
            protectedPhone?.hash,
            request.guests,
            minimum.depositRubles(),
            request.arrivalAt,
            UUID.randomUUID().toString().replace("-", ""),
            "guest-booking-$id",
            now,
            now,
            night.start,
            night.end,
            retention,
            minimum,
            deposit.snapshot().toString(),
        )
        val origin = guest.session.actor.connectionKey
        if (origin != "platform") {
            val entry = runCatching { UUID.fromString(origin) }.getOrNull() ?: fail("not_found")
            sql.update("INSERT INTO club_bot_booking_origins VALUES (?,?)", id, entry)
        }
        check(sql.update("DELETE FROM booking_holds WHERE id=? AND holder_user_id=?", request.holdId, userId) == 1)
        record(receipt, id)
        guest.deadline = minOf(hold.instant("expires_at"), night.cutoffAt)
        sql.enqueueGuestBookingNotice(id, clubId, GuestBookingNoticeKind.CONFIRMED, now)
        sql.enqueueStaffBookingNotice(id, clubId, StaffNoticeKind.CONFIRMED, now)
        return guest.bookingView(id)
    }

    fun confirmed(key: UUID): JsonObject {
        val row = receiptRow("CONFIRM", keyHash(key)) ?: fail("not_found")
        return guest.bookingView(UUID.fromString(row.getValue("result_id")))
    }

    fun release(id: UUID) {
        ownedHold(id)?.let { sql.update("DELETE FROM booking_holds WHERE id=? AND holder_user_id=?", id, userId) }
    }

    private fun ownedHold(id: UUID): DbRow? =
        sql.row(
            "SELECT h.*,ht.id AS hall_table_id FROM booking_holds h " +
                "JOIN guest_booking_commands c ON c.result_id=h.id AND c.operation='HOLD' AND c.club_id=? " +
                "LEFT JOIN hall_tables ht ON ht.booking_table_id=h.table_id AND ht.booking_club_id=c.club_id " +
                "WHERE h.id=? AND h.holder_user_id=? AND h.idempotency_key=?",
            clubId,
            id,
            userId,
            "guest-hold-$id",
        )

    private fun DbRow.view(
        night: GuestNight,
        physicalTableId: Long,
    ): JsonObject =
        buildJsonObject {
            put("id", getValue("id"))
            put("tableId", physicalTableId.toString())
            put("expiresAt", instant("expires_at").toString())
            val table = night.working.table(physicalTableId)
            val deposit = night.working.deposit(table)
            put(
                "minDeposit",
                deposit.rule.baseMinor
                    .depositRubles()
                    .toPlainString(),
            )
            put("capacity", table.capacity)
            put("recommendedCapacity", table.limits.recommended)
            put("depositRule", deposit.quote(table.limits))
            put("retentionMinutes", long("guest_retention_minutes"))
            put("night", night.view())
        }

    private fun replay(receipt: GuestReceipt): UUID? {
        val row = receiptRow(receipt.operation, receipt.keyHash) ?: return null
        if (row["request_hash"] != receipt.requestHash) fail("idempotency_conflict")
        return UUID.fromString(row.getValue("result_id"))
    }

    private fun receiptRow(
        operation: String,
        key: String,
    ): DbRow? =
        sql.row(
            "SELECT request_hash,result_id FROM guest_booking_commands WHERE club_id=? AND operation=? AND key_hash=?",
            clubId,
            operation,
            key,
        )

    private fun keyHash(key: UUID): String = digest("guest:$userId:$key")

    private fun record(
        receipt: GuestReceipt,
        id: UUID,
    ) {
        sql.update(
            "INSERT INTO guest_booking_commands " +
                "(club_id,operation,key_hash,request_hash,result_id) VALUES (?,?,?,?,?)",
            clubId,
            receipt.operation,
            receipt.keyHash,
            receipt.requestHash,
            id,
        )
    }

    private inner class GuestReceipt(
        val operation: String,
        key: UUID,
        payload: String,
    ) {
        val keyHash = keyHash(key)
        val requestHash = digest("$key:$payload")
    }

    private companion object {
        val PHONE = Regex("\\+[1-9][0-9]{6,14}")
    }
}
