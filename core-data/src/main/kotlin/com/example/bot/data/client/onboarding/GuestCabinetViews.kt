package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

internal fun GuestCabinetSession.halls(night: GuestNight): List<JsonObject> =
    sql.rows("SELECT * FROM halls WHERE club_id=? AND is_active=TRUE ORDER BY id", clubId).map { row ->
        val layout = ClubLayoutViews(sql).hall(row)
        val tables =
            layout.getValue("tables").jsonArray.mapNotNull { entry ->
                val part = entry.jsonObject
                if (part.getValue("bookingLinkStatus").jsonPrimitive.content != "ACTIVE_LINK") return@mapNotNull null
                val physicalId =
                    part
                        .getValue("id")
                        .jsonPrimitive.content
                        .toLong()
                val table =
                    try {
                        night.working.table(physicalId)
                    } catch (_: OnboardingFailure) {
                        return@mapNotNull null
                    }
                buildJsonObject {
                    TABLE_FIELDS.forEach { field -> put(field, part.getValue(field)) }
                    put("recommendedCapacity", table.limits.recommended)
                    val deposit = night.working.deposit(table)
                    put(
                        "minDeposit",
                        deposit.rule.baseMinor
                            .depositRubles()
                            .toPlainString(),
                    )
                    put("depositRule", deposit.quote(table.limits))
                    put("available", night.cutoffAt > now && night.working.available(table))
                }
            }
        buildJsonObject {
            HALL_FIELDS.forEach { field -> put(field, layout.getValue(field)) }
            put("tables", JsonArray(tables))
        }
    }

internal fun JsonObject.hasAvailableTables(): Boolean =
    getValue("tables").jsonArray.any {
        it.jsonObject
            .getValue("available")
            .jsonPrimitive.content == "true"
    }

internal fun GuestCabinetSession.bookingViews(): List<JsonObject> =
    sql.rows(OWNED_BOOKING + " ORDER BY b.slot_start DESC,b.id", clubId, userId).map { bookingCard(it) }

internal fun GuestCabinetSession.chatBookingViews(): List<GuestChatBooking> =
    sql
        .rows(
            OWNED_BOOKING + " AND b.status IN ('BOOKED','SEATED') AND b.staff_closed_session_id IS NULL " +
                "AND b.slot_end>? AND n.status='SCHEDULED' " +
                "AND l.legacy_start_at=b.slot_start AND l.legacy_end_at=b.slot_end " +
                "ORDER BY COALESCE(b.arrival_by,b.slot_start),b.id LIMIT $GUEST_CHAT_LIMIT",
            clubId,
            userId,
            now,
        ).mapNotNull { row ->
            val night = workingNightForBooking(row) ?: return@mapNotNull null
            val booked = row["status"] == "BOOKED"
            val entry = night.bookings.entry(row)
            val deadline = if (booked && entry == null) night.bookings.deadline(row) else null
            val deposit = chatDeposit(row)
            GuestChatBooking(
                id = UUID.fromString(row.getValue("id")),
                club = GuestChatClub(clubId, checkNotNull(club["name"])),
                businessDate = LocalDate.parse(row.getValue("business_date")),
                zone = ZoneId.of(row.getValue("night_timezone")),
                startsAt = row.instant("slot_start"),
                endsAt = row.instant("slot_end"),
                table = row.long("table_number"),
                arrival = row["arrival_by"]?.let { row.instant("arrival_by") },
                status =
                    when {
                        !booked -> GuestChatBookingStatus.SEATED
                        entry == "DENIED" -> GuestChatBookingStatus.ENTRY_UNCONFIRMED
                        entry != null -> GuestChatBookingStatus.ARRIVED
                        deadline != null && deadline <= now -> GuestChatBookingStatus.WAITING_EXPIRED
                        else -> GuestChatBookingStatus.BOOKED
                    },
                deposit = deposit,
            )
        }

private fun chatDeposit(row: DbRow): GuestChatDeposit {
    val raw = row["deposit_rule_snapshot"]
    val applied = raw?.let { Json.parseToJsonElement(it).jsonObject }
    val rule = applied?.let { BookingDepositRule.parse(JsonObject(it - "special"), null) }
    val minimum = rule?.baseMinor?.depositRubles() ?: checkNotNull(row["min_deposit"]).toBigDecimal()
    return GuestChatDeposit(
        minimum,
        row["staff_booking_deposit_minor"]?.toLong()?.depositRubles(),
        rule?.includedGuests,
        rule?.extraMinor?.depositRubles(),
    )
}

internal fun GuestCabinetSession.bookingView(id: UUID): JsonObject = bookingCard(ownedBooking(id))

internal fun GuestCabinetSession.cancelBooking(id: UUID): JsonObject {
    val row = ownedBooking(id)
    if (row["status"] == "CANCELLED") return bookingCard(row)
    val nightId = row["night_id"]?.toLong() ?: fail("invalid_state")
    val night = night(nightId)
    if (row.instant("slot_start") != night.start ||
        row.instant("slot_end") != night.end ||
        !canCancel(row, night.working)
    ) {
        fail("invalid_state")
    }

    val updated =
        sql.update(
            "UPDATE bookings SET status='CANCELLED',staff_cancellation_reason=?,updated_at=? " +
                "WHERE id=? AND club_id=? AND guest_user_id=? AND status='BOOKED'",
            "Гость отменил",
            now,
            id,
            clubId,
            userId,
        )
    if (updated != 1) fail("invalid_state")
    sql.enqueueGuestBookingNotice(id, clubId, GuestBookingNoticeKind.CANCELLED, now)
    sql.enqueueStaffBookingNotice(id, clubId, StaffNoticeKind.CANCELLED, now)
    return bookingView(id)
}

private fun GuestCabinetSession.ownedBooking(id: UUID): DbRow =
    sql.row(OWNED_BOOKING + " AND b.id=?", clubId, userId, id) ?: fail("not_found")

private fun GuestCabinetSession.bookingCard(row: DbRow): JsonObject {
    val id = UUID.fromString(row.getValue("id"))
    val state = workingNightForBooking(row)
    val ledger = ClubTableLedger(session, clubId, row.instant("slot_start"))
    val received =
        ledger.capturedBookingPayments(id).sumOf { it.long("amount_minor") } +
            ledger.operations(null, id).filter { it["type"] in RECEIVED_OPERATIONS }.sumOf { it.long("amount_minor") }
    val eligible = state != null && received == 0L && canCancel(row, state)
    return buildJsonObject {
        put("id", id.toString())
        put("nightId", row["night_id"])
        put("businessDate", row["business_date"])
        put("timezone", row["night_timezone"] ?: timezone)
        put("startsAt", row.instant("slot_start").toString())
        put("endsAt", row.instant("slot_end").toString())
        put("tableNumber", row.long("table_number"))
        put("hallName", row["hall_name"])
        put("guests", row["guests_count"]?.toInt())
        put("status", if (row["staff_closed_session_id"] != null) "RELEASED" else row["status"])
        put(
            "upcoming",
            row["status"] in ACTIVE_STATUSES &&
                row.instant("slot_end") > now &&
                row["staff_closed_session_id"] == null,
        )
        put("arrivalAt", row["arrival_by"]?.let { row.instant("arrival_by").toString() })
        val entry = state?.bookings?.entry(row)
        put("entryStatus", entry)
        val waiting = row["status"] == "BOOKED" && row["staff_closed_session_id"] == null && entry == null
        val wait = state?.bookings?.deadline(row)?.takeIf { waiting }
        put("waitUntil", wait?.toString())
        put(
            "retentionMinutes",
            state
                ?.bookings
                ?.retentionMinutes(row)
                ?.takeIf { waiting }
                ?.let(::JsonPrimitive) ?: JsonNull,
        )
        put("waitExtended", waiting && row["staff_wait_until"] != null)
        put("waitingExpired", wait?.let { now >= it } == true)
        put("bookingName", row["guest_name"])
        put("minDeposit", row["min_deposit"])
        put("agreementMinor", row["staff_booking_deposit_minor"])
        put(
            "depositRule",
            row["deposit_rule_snapshot"]?.let(kotlinx.serialization.json.Json::parseToJsonElement) ?: JsonNull,
        )
        put("receivedMinor", received.toString())
        put("canCancel", eligible)
    }
}

private fun GuestCabinetSession.workingNightForBooking(row: DbRow): ClubWorkingNight? {
    val eventId = row.long("event_id")
    val night =
        sql.verifiedLinkedCanonicalNight(clubId, eventId, timezone)?.takeIf {
            row.instant("slot_start") == it.legacyStart && row.instant("slot_end") == it.end
        }
    return night?.let { ClubWorkingNight(session, clubId, eventId, it) }
}

private fun GuestCabinetSession.canCancel(
    row: DbRow,
    state: ClubWorkingNight,
): Boolean {
    val pending = row["status"] == "BOOKED" && row.instant("slot_end") > now
    val released = row["staff_closed_session_id"] != null
    if (!pending || released || state.bookings.entry(row) != null) return false
    val id = UUID.fromString(row.getValue("id"))
    return sql.row("SELECT 1 FROM table_sessions WHERE club_id=? AND staff_booking_id=? LIMIT 1", clubId, id) == null &&
        state.ledger.capturedBookingPayments(id).isEmpty() &&
        state.ledger.operations(null, id).none { it["type"] in RECEIVED_OPERATIONS }
}

private val HALL_FIELDS = setOf("id", "name", "layoutRevision", "plan")
private val TABLE_FIELDS = setOf("id", "label", "tableNumber", "capacity", "x", "y", "placed")
private val ACTIVE_STATUSES = setOf("BOOKED", "SEATED")
private val RECEIVED_OPERATIONS = setOf("INITIAL", "TOPUP")
private const val OWNED_BOOKING =
    "SELECT b.id,b.event_id,b.guest_user_id,b.status,b.staff_closed_session_id,b.table_number,b.guests_count," +
        "b.slot_start,b.slot_end,b.arrival_by,b.staff_wait_until,b.min_deposit," +
        "b.staff_booking_deposit_minor,b.guest_retention_minutes,b.guest_name,b.deposit_rule_snapshot," +
        "n.id AS night_id,n.business_date,n.timezone AS night_timezone,h.name AS hall_name " +
        "FROM bookings b LEFT JOIN canonical_night_event_links l ON l.club_id=b.club_id AND l.event_id=b.event_id " +
        "LEFT JOIN club_operational_nights n ON n.club_id=l.club_id AND n.id=l.canonical_night_id " +
        "LEFT JOIN hall_tables ht ON ht.booking_club_id=b.club_id AND ht.booking_table_id=b.table_id " +
        "LEFT JOIN halls h ON h.id=ht.hall_id AND h.club_id=b.club_id " +
        "WHERE b.club_id=? AND b.guest_user_id=? AND b.anonymized_at IS NULL"
