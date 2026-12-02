package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.math.BigDecimal

internal const val MAX_BOOKING_CAPACITY = 50

/** The caller owns the authorized client and club locks before table operations. */
internal class ClubLayoutTables(
    private val session: OnboardingSession,
) {
    private val sql get() = session.sql
    private val rules get() = BookingDepositRules(sql)

    fun create(
        clubId: Long,
        hallId: Long,
        operation: OnboardingMutation,
        body: JsonObject,
    ): List<Long> {
        val drafts =
            if (operation == OnboardingMutation.CLUB_TABLE_BATCH_CREATE) {
                batch(body)
            } else {
                body.only(TABLE_FIELDS + HALL_FIELDS)
                listOf(
                    TableDraft(
                        body.tableNumber("tableNumber"),
                        body.text("label", LABEL_LIMIT, required = true),
                        body.capacity(MAX_BOOKING_CAPACITY),
                        body.deposit(),
                        body.position(),
                    ),
                )
            }
        drafts.forEach { requireFreeNumber(clubId, it.number) }
        val zone =
            sql.row("SELECT zone_id FROM hall_zones WHERE hall_id=? ORDER BY sort_order,id LIMIT 1", hallId)
                ?: fail("not_found")
        return drafts.map { insert(clubId, hallId, checkNotNull(zone["zone_id"]), it) }
    }

    fun update(
        clubId: Long,
        hallId: Long,
        body: JsonObject,
    ): Long {
        if ("nightId" in body) return updateNightDeposit(clubId, hallId, body)
        body.only(
            TABLE_FIELDS + HALL_FIELDS +
                listOf("tableId", "zoneId", "depositRule", "recommendedCapacity", "staffCapacity"),
        )
        if ((
                TABLE_FIELDS + CAPACITY_FIELDS +
                    listOf(
                        "zoneId",
                        "depositRule",
                    )
            ).none(body::containsKey)
        ) {
            fail("validation_error")
        }
        val id = body.id("tableId")
        val old =
            sql.row("SELECT * FROM hall_tables WHERE id=? AND hall_id=? AND is_active=TRUE", id, hallId)
                ?: fail("not_found")
        val bookingId = old["booking_table_id"]?.toLong()
        val number = if ("tableNumber" in body) body.tableNumber("tableNumber") else old.long("table_number").toInt()
        val label =
            if ("label" in
                body
            ) {
                body.text("label", LABEL_LIMIT, required = true)
            } else {
                checkNotNull(old["label"])
            }
        val maxCapacity = if (bookingId == null) MAX_LEGACY_CAPACITY else MAX_BOOKING_CAPACITY
        val capacity = if ("capacity" in body) body.capacity(maxCapacity) else old.long("capacity").toInt()
        if (number.toLong() != old.long("table_number")) requireFreeNumber(clubId, number, id, bookingId)
        if (bookingId == null) {
            if ((
                    CAPACITY_FIELDS +
                        listOf(
                            "minDeposit",
                            "depositRule",
                        )
                ).any(body::containsKey)
            ) {
                fail("table_link_required")
            }
            sql.update("UPDATE hall_tables SET table_number=?,capacity=? WHERE id=?", number, capacity, id)
        } else {
            updateBooking(clubId, bookingId, number, capacity, body)
            if (sql.depositRulesPresent) {
                val limits =
                    sql
                        .row(
                            "SELECT capacity" + sql.capacityColumns("tables") + " FROM tables WHERE id=? AND club_id=?",
                            bookingId,
                            clubId,
                        )?.bookingCapacity() ?: fail("not_found")
                validateNightCapacity(clubId, bookingId, limits)
                updateDepositRule(clubId, id, bookingId, limits, body)
            } else if ("depositRule" in body) {
                fail("invalid_state")
            }
        }
        if ("zoneId" in body) {
            val zone = ClubLayoutZones(session).key(hallId, body.id("zoneId"))
            sql.update("UPDATE hall_tables SET zone_id=? WHERE id=? AND hall_id=?", zone, id, hallId)
        }
        updateLayout(id, hallId, old, label, body)
        return id
    }

    private fun batch(body: JsonObject): List<TableDraft> {
        body.only(HALL_FIELDS + listOf("tableNumbers", "capacity", "minDeposit"))
        val values = body["tableNumbers"] as? JsonArray ?: fail("validation_error")
        if (values.size !in 1..MAX_BATCH) fail("validation_error")
        val numbers = values.map { positiveNumber(it as? JsonPrimitive) }
        if (numbers.toSet().size != numbers.size) fail("table_number_conflict")
        val capacity = body.capacity(MAX_BOOKING_CAPACITY)
        val deposit = body.deposit()
        return numbers.map { TableDraft(it, "Стол $it", capacity, deposit, null) }
    }

    private fun insert(
        clubId: Long,
        hallId: Long,
        zone: String,
        draft: TableDraft,
    ): Long {
        val bookingId =
            sql.insert(
                "INSERT INTO tables(club_id,table_number,capacity,min_deposit,active) VALUES (?,?,?,?,FALSE)",
                clubId,
                draft.number,
                draft.capacity,
                draft.deposit,
            )
        if (sql.workingOperationsSchema) {
            sql.update(
                "INSERT INTO client_working_tables(table_id,club_id) " +
                    "SELECT ?,w.club_id FROM client_working_clubs w WHERE w.club_id=?",
                bookingId,
                clubId,
            )
        }
        return sql.insert(
            "INSERT INTO hall_tables(hall_id,table_number,label,capacity,zone_id,x,y,is_placed," +
                "booking_table_id,booking_club_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            hallId,
            draft.number,
            draft.label,
            draft.capacity,
            zone,
            draft.position?.x ?: LEGACY_COORDINATE,
            draft.position?.y ?: LEGACY_COORDINATE,
            draft.position != null,
            bookingId,
            clubId,
            session.now,
            session.now,
        )
    }

    private fun requireCapacity(
        clubId: Long,
        tableId: Long,
        guestCapacity: Int,
        staffCapacity: Int,
    ) {
        // The caller holds club admission; the row lock also coordinates with canonical booking writers.
        sql.row("SELECT id FROM tables WHERE id=? AND club_id=? FOR UPDATE", tableId, clubId) ?: fail("not_found")
        val booking =
            sql.row(
                "SELECT b.id FROM bookings b " +
                    "WHERE b.club_id=? AND b.table_id=? AND b.guests_count>? " +
                    "AND b.status IN ('BOOKED','SEATED') AND b.slot_end>? LIMIT 1",
                clubId,
                tableId,
                staffCapacity,
                session.now,
            )
        val hold =
            sql.row(
                "SELECT id FROM booking_holds WHERE table_id=? AND guests_count>? AND expires_at>? LIMIT 1",
                tableId,
                guestCapacity,
                session.now,
            )
        if (booking != null || hold != null) fail("table_capacity_conflict")
    }

    private fun updateBooking(
        clubId: Long,
        bookingId: Long,
        number: Int,
        capacity: Int,
        body: JsonObject,
    ) {
        // The FK updates the layout projection when its authoritative booking fields change.
        if (sql.bookingCapacityPresent) {
            updateCapacity(clubId, bookingId, number, capacity, body)
            return
        }
        if (CAPACITY_FIELDS.any(body::containsKey)) fail("validation_error")
        val before =
            sql.row("SELECT capacity FROM tables WHERE id=? AND club_id=?", bookingId, clubId) ?: fail("not_found")
        if (capacity < before.long("capacity")) requireCapacity(clubId, bookingId, capacity, capacity)
        if ("minDeposit" in body && !sql.depositRulesPresent) {
            sql.update(
                "UPDATE tables SET table_number=?,capacity=?,min_deposit=? WHERE id=? AND club_id=?",
                number,
                capacity,
                body.deposit(),
                bookingId,
                clubId,
            )
        } else if ("tableNumber" in body || "capacity" in body) {
            sql.update(
                "UPDATE tables SET table_number=?,capacity=? WHERE id=? AND club_id=?",
                number,
                capacity,
                bookingId,
                clubId,
            )
        }
    }

    private fun updateCapacity(
        clubId: Long,
        bookingId: Long,
        number: Int,
        capacity: Int,
        body: JsonObject,
    ) {
        if ((CAPACITY_FIELDS + listOf("tableNumber", "capacity")).none(body::containsKey)) return
        val row =
            sql.row(
                "SELECT capacity,recommended_capacity,staff_capacity FROM tables WHERE club_id=? AND id=? FOR UPDATE",
                clubId,
                bookingId,
            ) ?: fail("not_found")
        val before = row.bookingCapacity()
        val recommended =
            if ("recommendedCapacity" in body) {
                body.capacityValue("recommendedCapacity")
            } else {
                row["recommended_capacity"]?.toInt() ?: capacity
            }
        val staff =
            if ("staffCapacity" in body) {
                body.capacityValue("staffCapacity")
            } else {
                row["staff_capacity"]?.toInt() ?: capacity
            }
        if (recommended !in 1..capacity || staff !in capacity..MAX_BOOKING_CAPACITY) fail("validation_error")
        if (capacity < before.guest || staff < before.staff) requireCapacity(clubId, bookingId, capacity, staff)
        sql.update(
            "UPDATE tables SET table_number=?,capacity=?,recommended_capacity=?,staff_capacity=? " +
                "WHERE id=? AND club_id=?",
            number,
            capacity,
            recommended.takeUnless { it == capacity },
            staff.takeUnless { it == capacity },
            bookingId,
            clubId,
        )
        if (BookingCapacity(capacity, recommended, staff) != before) {
            val client = session.requireClubGrant(clubId)
            session.audit(
                "client.club.table.capacity",
                client,
                bookingId,
                1,
                buildJsonObject {
                    put("previousRecommendedCapacity", before.recommended)
                    put("previousGuestCapacity", before.guest)
                    put("previousStaffCapacity", before.staff)
                    put("recommendedCapacity", recommended)
                    put("guestCapacity", capacity)
                    put("staffCapacity", staff)
                },
            )
        }
    }

    private fun JsonObject.capacityValue(name: String): Int =
        optionalCount(name, MAX_BOOKING_CAPACITY) ?: fail("validation_error")

    private fun updateDepositRule(
        clubId: Long,
        physicalId: Long,
        bookingId: Long,
        limits: BookingCapacity,
        body: JsonObject,
    ) {
        val previous = rules.ordinary(bookingId)
        val next =
            when {
                "depositRule" in body && "minDeposit" !in body ->
                    BookingDepositRule.parse(
                        body.rule(),
                        limits.guest,
                        limits.staff,
                    )
                "depositRule" in body -> fail("validation_error")
                "minDeposit" in body -> previous.copy(baseMinor = body.deposit().movePointRight(2).longValueExact())
                else -> previous
            }
        BookingDepositRule.parse(next.view(), limits.guest, limits.staff)
        if (next == previous) return
        sql.update(
            "UPDATE tables SET min_deposit=?,deposit_rule=? WHERE id=? AND club_id=?",
            next.baseMinor.depositRubles(),
            next.view().toString().takeIf { next.includedGuests != null },
            bookingId,
            clubId,
        )
        auditDeposit(
            clubId,
            physicalId,
            null,
            AppliedBookingDeposit(previous, false),
            AppliedBookingDeposit(next, false),
        )
    }

    private fun updateNightDeposit(
        clubId: Long,
        hallId: Long,
        body: JsonObject,
    ): Long {
        body.only(HALL_FIELDS + listOf("tableId", "nightId", "depositRule"))
        if (!sql.depositRulesPresent || "depositRule" !in body) fail("validation_error")
        val physicalId = body.id("tableId")
        val nightId = body.id("nightId")
        val table =
            sql.row(
                "SELECT ht.booking_table_id,bt.capacity" + sql.capacityColumns("bt") +
                    " FROM hall_tables ht JOIN client_working_tables w " +
                    "ON w.table_id=ht.booking_table_id AND w.club_id=ht.booking_club_id " +
                    "JOIN tables bt ON bt.id=w.table_id AND bt.club_id=w.club_id " +
                    "WHERE ht.id=? AND ht.hall_id=? AND ht.booking_club_id=? AND ht.is_active=TRUE",
                physicalId,
                hallId,
                clubId,
            ) ?: fail("not_found")
        sql.row(
            "SELECT id FROM club_operational_nights WHERE id=? AND club_id=? AND status='SCHEDULED' AND end_at>?",
            nightId,
            clubId,
            session.now,
        ) ?: fail("not_found")
        val bookingId = table.long("booking_table_id")
        val previous = rules.special(clubId, nightId, bookingId)
        val next =
            if (body["depositRule"] ==
                JsonNull
            ) {
                null
            } else {
                table.bookingCapacity().let { BookingDepositRule.parse(body.rule(), it.guest, it.staff) }
            }
        if (next == previous) return physicalId
        sql.update(
            "DELETE FROM night_booking_deposit_rules WHERE club_id=? AND night_id=? AND table_id=?",
            clubId,
            nightId,
            bookingId,
        )
        if (next != null) {
            sql.update(
                "INSERT INTO night_booking_deposit_rules(club_id,night_id,table_id,deposit_rule) VALUES (?,?,?,?)",
                clubId,
                nightId,
                bookingId,
                next.view().toString(),
            )
        }
        val ordinary = rules.ordinary(bookingId)
        auditDeposit(
            clubId,
            physicalId,
            nightId,
            AppliedBookingDeposit(previous ?: ordinary, previous != null),
            AppliedBookingDeposit(next ?: ordinary, next != null),
        )
        return physicalId
    }

    private fun validateNightCapacity(
        clubId: Long,
        tableId: Long,
        limits: BookingCapacity,
    ) {
        sql
            .rows(
                "SELECT d.deposit_rule FROM night_booking_deposit_rules d JOIN club_operational_nights n " +
                    "ON n.id=d.night_id AND n.club_id=d.club_id WHERE d.club_id=? AND d.table_id=? AND n.end_at>?",
                clubId,
                tableId,
                session.now,
            ).forEach {
                BookingDepositRule.parse(
                    BookingDepositRule.stored(checkNotNull(it["deposit_rule"])).view(),
                    limits.guest,
                    limits.staff,
                )
            }
    }

    private fun auditDeposit(
        clubId: Long,
        tableId: Long,
        nightId: Long?,
        previous: AppliedBookingDeposit,
        next: AppliedBookingDeposit,
    ) {
        val mapping = checkNotNull(sql.row("SELECT client_id FROM client_clubs WHERE club_id=?", clubId))
        val table =
            checkNotNull(
                sql.row(
                    "SELECT h.layout_revision FROM hall_tables t JOIN halls h ON h.id=t.hall_id WHERE t.id=?",
                    tableId,
                ),
            )
        session.audit(
            "client.club.booking_deposit.update",
            mapping.long("client_id"),
            clubId,
            table.long("layout_revision") + 1,
            buildJsonObject {
                put("tableId", tableId.toString())
                put("nightId", nightId?.toString())
                put("previous", previous.snapshot())
                put("next", next.snapshot())
            },
        )
    }

    private fun JsonObject.rule() = this["depositRule"] as? JsonObject ?: fail("validation_error")

    private fun updateLayout(
        id: Long,
        hallId: Long,
        old: DbRow,
        label: String,
        body: JsonObject,
    ) {
        if ("x" !in body && "y" !in body) {
            sql.update("UPDATE hall_tables SET label=?,updated_at=? WHERE id=?", label, session.now, id)
            return
        }
        val position = body.position()
        if (position != null &&
            !old.placed() &&
            sql.row("SELECT hall_id FROM hall_plans WHERE hall_id=?", hallId) == null
        ) {
            fail("hall_plan_required")
        }
        sql.update(
            "UPDATE hall_tables SET label=?,x=?,y=?,is_placed=?,updated_at=? WHERE id=?",
            label,
            position?.x ?: checkNotNull(old["x"]).toDouble(),
            position?.y ?: checkNotNull(old["y"]).toDouble(),
            position != null,
            session.now,
            id,
        )
    }

    private fun requireFreeNumber(
        clubId: Long,
        number: Int,
        layoutId: Long = 0,
        bookingId: Long? = null,
    ) {
        val layout =
            sql.row(
                "SELECT ht.id FROM hall_tables ht JOIN halls h ON h.id=ht.hall_id " +
                    "WHERE h.club_id=? AND ht.table_number=? AND ht.id<>? LIMIT 1",
                clubId,
                number,
                layoutId,
            )
        val booking =
            sql.row(
                "SELECT id FROM tables WHERE club_id=? AND table_number=? AND id<>? LIMIT 1",
                clubId,
                number,
                bookingId ?: 0L,
            )
        if (layout != null || booking != null) fail("table_number_conflict")
    }

    private fun JsonObject.tableNumber(key: String): Int = positiveNumber(this[key] as? JsonPrimitive)

    private fun positiveNumber(value: JsonPrimitive?): Int =
        value?.takeUnless { it.isString }?.intOrNull?.takeIf { it > 0 } ?: fail("validation_error")

    private fun JsonObject.capacity(max: Int): Int =
        tableNumber("capacity").takeIf { it <= max } ?: fail("validation_error")

    private fun JsonObject.deposit(): BigDecimal {
        val value = this["minDeposit"] ?: return BigDecimal.ZERO
        val text = (value as? JsonPrimitive)?.takeIf { it.isString }?.content ?: fail("validation_error")
        if (!DEPOSIT.matches(text)) fail("validation_error")
        return text.toBigDecimal()
    }

    private fun JsonObject.position(): TablePosition? =
        when {
            "x" !in this && "y" !in this -> null
            this["x"] == JsonNull && this["y"] == JsonNull -> null
            else -> TablePosition(coordinate("x"), coordinate("y"))
        }

    private fun JsonObject.coordinate(key: String): Double =
        (this[key] as? JsonPrimitive)
            ?.takeUnless { it.isString }
            ?.doubleOrNull
            ?.takeIf { it.isFinite() && it in 0.0..1.0 }
            ?: fail("validation_error")

    private companion object {
        const val LABEL_LIMIT = 100
        const val MAX_BATCH = 100
        const val MAX_LEGACY_CAPACITY = 100
        const val LEGACY_COORDINATE = 0.5
        val DEPOSIT = Regex("[0-9]{1,10}(\\.[0-9]{1,2})?")
        val CAPACITY_FIELDS = listOf("recommendedCapacity", "staffCapacity")
        val TABLE_FIELDS = listOf("tableNumber", "label", "capacity", "minDeposit", "x", "y")
        val HALL_FIELDS = listOf("hallId", "expectedVersion")
    }
}

private data class TableDraft(
    val number: Int,
    val label: String,
    val capacity: Int,
    val deposit: BigDecimal,
    val position: TablePosition?,
)

private data class TablePosition(
    val x: Double,
    val y: Double,
)
