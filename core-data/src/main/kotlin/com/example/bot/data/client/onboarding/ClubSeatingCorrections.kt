package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.util.UUID

internal class ClubSeatingCorrections(
    private val state: ClubWorkingNight,
    private val client: Long,
) {
    private val session get() = state.session
    private val sql get() = session.sql
    private val club get() = state.clubId

    private val sourceColumns get() =
        if (sql.seatingSourcePresent) ",s.initial_source_kind,s.initial_promoter_user_id" else ""

    private fun seats(): List<DbRow> =
        sql.rows(
            """
            SELECT s.id,s.status,s.opened_at,s.staff_booking_id,s.seated_guests,s.note,t.capacity${sql.capacityColumns(
                "t",
            )},
                   t.table_number,r.hall_table_id$sourceColumns
            FROM client_table_operation_receipts r
            JOIN table_sessions s ON s.id=r.session_id AND s.club_id=r.club_id
            JOIN tables t ON t.id=s.table_id AND t.club_id=s.club_id
            WHERE r.client_id=? AND r.club_id=? AND r.night_id=? AND r.action='seat'
                AND s.night_start_utc=?
            ORDER BY s.opened_at DESC,s.id DESC
            """.trimIndent(),
            client,
            club,
            state.night.id,
            state.night.legacyStart,
        )

    fun views(): JsonArray {
        if (!sql.seatingCorrectionsPresent) return JsonArray(emptyList())
        val canEdit = session.hasClubGrant(client, club, SEAT_TABLE)
        val canReadMoney = session.hasClubGrant(client, club, READ_TABLE_MONEY)
        val canCorrectMoney = canReadMoney && session.hasClubGrant(client, club, RECORD_TABLE_TOP_UP)
        val shift =
            if (canCorrectMoney) {
                sql
                    .row(
                        "SELECT status FROM shift_reports WHERE club_id=? AND night_start_utc=?",
                        club,
                        state.night.legacyStart,
                    )?.get("status")
            } else {
                null
            }
        val closedAccess =
            shift == "CLOSED" &&
                ClubReportAccess(session, club, corrections = true).activeCorrectionAssignment(client) != null
        return JsonArray(
            seats().map { seat ->
                val id = seat.long("id")
                val edits = effectiveEdits(seat)
                val metadata = edits.lastOrNull { it["operation_id"] == null }
                buildJsonObject {
                    put("id", seat["id"])
                    put("status", seat["status"])
                    put("openedAt", seat.instant("opened_at").toString())
                    put("tableId", seat["hall_table_id"])
                    put("tableNumber", seat.long("table_number"))
                    val limits = seat.bookingCapacity()
                    put("capacity", limits.guest)
                    put("staffCapacity", limits.staff)
                    put("bookingId", seat["staff_booking_id"])
                    put("version", metadata?.get("id") ?: "0")
                    seat.initialSource()?.let { put("initialSource", it.view()) }
                    put("details", metadata?.snapshot("new_value") ?: original(seat))
                    put("canEdit", canEdit)
                    put("canCorrectMoney", canCorrectMoney && (shift == "DRAFT" || closedAccess))
                    if (canReadMoney) put("payments", JsonArray(payments(id).map(::paymentView)))
                    put("corrections", history(edits, canReadMoney))
                }
            },
        )
    }

    private fun history(
        edits: List<DbRow>,
        money: Boolean,
    ): JsonArray =
        JsonArray(
            edits.filter { money || it["operation_id"] == null }.map { edit ->
                buildJsonObject {
                    put("operationId", edit["operation_id"])
                    put("at", edit.instant("created_at").toString())
                    put("actorId", edit["actor_id"])
                    put("reason", edit["reason"])
                    put("previous", edit.snapshot("previous_value"))
                    put("current", edit.snapshot("new_value"))
                }
            },
        )

    private fun effectiveEdits(seat: DbRow): List<DbRow> {
        var previous = original(seat)
        return edits(seat.long("id")).map { edit ->
            if (edit["operation_id"] != null) return@map edit
            val before = edit.snapshot("previous_value")
            val after = edit.snapshot("new_value")
            val effective = previous.nextSeatingDetails(before, after) ?: fail("version_conflict")
            val result = edit + mapOf("previous_value" to previous.toString(), "new_value" to effective.toString())
            previous = effective
            result
        }
    }

    private fun edits(id: Long): List<DbRow> =
        sql.rows("SELECT * FROM client_seating_corrections WHERE session_id=? ORDER BY id", id)

    private fun payments(id: Long): List<DbRow> =
        sql.rows(
            "SELECT * FROM ${sql.depositOperations} WHERE session_id=? AND club_id=? AND night_start_utc=? " +
                "AND type IN ('INITIAL','TOPUP') AND payment_id IS NULL AND amount_minor>0 " +
                "AND received_method IS NOT NULL ORDER BY id",
            id,
            club,
            state.night.legacyStart,
        )

    private fun paymentView(row: DbRow): JsonObject =
        buildJsonObject {
            put("operationId", row["id"])
            put("version", row["correction_id"] ?: "0")
            put("amountMinor", row["amount_minor"])
            put("method", row["received_method"])
            put("cashMinor", row["received_cash_minor"])
            put("cardMinor", row["received_card_minor"])
            put(
                "allocations",
                JsonArray(
                    allocations(row.long("id")).map { part ->
                        buildJsonObject {
                            put("code", part.code)
                            put("name", part.name)
                            put("amountMinor", part.amount.toString())
                        }
                    },
                ),
            )
        }

    private fun allocations(operationId: Long): List<DepositPart> =
        sql
            .rows(
                "SELECT category_code,category_name_snapshot,amount_minor FROM ${sql.depositAllocations} " +
                    "WHERE operation_id=? ORDER BY category_code",
                operationId,
            ).map { row ->
                val code = checkNotNull(row["category_code"])
                DepositPart(code, row["category_name_snapshot"] ?: code, row.long("amount_minor"))
            }

    fun apply(
        action: String,
        body: JsonObject,
    ): DeskResult {
        if (!sql.seatingCorrectionsPresent) fail("not_found")
        val id = body.id("sessionId")
        val tableId = body.id("tableId")
        val seat =
            seats().singleOrNull { it.long("id") == id && it.long("hall_table_id") == tableId }
                ?: fail("not_found")
        val reason = body.text("reason", DESK_NOTE_LENGTH, required = true)
        val edit = if (action == "correct_payment") correctPayment(id, body) else correctDetails(seat, body)
        val correctionId = saveCorrection(id, reason, edit)
        edit.payment?.parts?.forEach { part ->
            sql.update(
                "INSERT INTO client_seating_correction_allocations(correction_id,category_code," +
                    "category_name_snapshot,amount_minor) " +
                    "VALUES (?,?,?,?)",
                correctionId,
                part.code,
                part.name,
                part.amount,
            )
        }
        return DeskResult(
            id,
            correctionId = correctionId,
            bookingId = seat["staff_booking_id"]?.let(UUID::fromString),
            auditDetails =
                buildJsonObject {
                    put("correctionId", correctionId.toString())
                    put("sessionId", id.toString())
                    put("operationId", edit.operation?.toString())
                    put("reason", reason)
                    edit.capacityAudit.forEach { (key, value) -> put(key, value) }
                    edit.closedAssignment?.let { put("closedAssignmentId", it.toString()) }
                },
        )
    }

    private fun saveCorrection(
        id: Long,
        reason: String,
        edit: Edit,
    ): Long {
        val fields =
            "session_id,operation_id,actor_id,created_at,reason,previous_value,new_value," +
                "seated_guests,amount_minor,received_method,received_cash_minor,received_card_minor"
        val values = "?,?,?,?,?,?,?,?,?,?,?,?"
        val args =
            listOf(
                id,
                edit.operation,
                checkNotNull(session.userId),
                session.now,
                reason,
                edit.previous.toString(),
                edit.current.toString(),
                edit.current["guests"]?.jsonPrimitive?.intOrNull,
                edit.payment?.amount,
                edit.payment?.method,
                edit.payment?.cashMinor,
                edit.payment?.cardMinor,
            )
        return if (edit.closedAssignment == null) {
            sql.insertWithArguments("INSERT INTO client_seating_corrections($fields) VALUES ($values)", args)
        } else {
            sql.insertWithArguments(
                "INSERT INTO client_seating_corrections($fields,closed_assignment_id) VALUES ($values,?)",
                args + edit.closedAssignment,
            )
        }
    }

    private fun correctDetails(
        seat: DbRow,
        body: JsonObject,
    ): Edit {
        val fields = setOf("guests", "note", "promoterId")
        body.only(COMMON_FIELDS + fields + CAPACITY_CONFIRMATION + "sourceAction")
        val explicit = "sourceAction" in body
        if (explicit && (body.string("sourceAction") != "CHOOSE" || !sql.seatingSourcePresent)) fail("validation_error")
        if (!body.keys.containsAll(fields)) fail("validation_error")
        val last = effectiveEdits(seat).lastOrNull { it["operation_id"] == null }
        body.requireVersion(last?.get("id"))
        val previous = last?.snapshot("new_value") ?: original(seat)
        val promoter = body.string("promoterId")?.let { body.id("promoterId") }
        val replacing = explicit || promoter?.toString() != previous.string("promoterId")
        if (promoter != null &&
            replacing &&
            session.bookingPromoters(client, club).none { it.long("id") == promoter }
        ) {
            fail("not_found")
        }
        val limits = seat.bookingCapacity()
        val oldGuests = (previous["guests"] as? JsonPrimitive)?.intOrNull
        val guests = body.optionalCount("guests", maxOf(MAX_BOOKING_CAPACITY, limits.guest, oldGuests ?: 0))
        limits.checkStaff(guests, body, oldGuests)
        val updated =
            buildJsonObject {
                put("guests", guests)
                put("note", body.text("note", DESK_NOTE_LENGTH).ifBlank { null })
                put("promoterId", promoter?.toString())
            }.withSource(previous, explicit)
        if (updated == previous) fail("validation_error")
        return Edit(
            previous,
            updated,
            capacityAudit = buildJsonObject { limits.audit(this, guests, oldGuests) },
        )
    }

    private fun correctPayment(
        id: Long,
        body: JsonObject,
    ): Edit {
        body.only(
            COMMON_FIELDS +
                setOf("operationId", "amountMinor", "method", "cashMinor", "categoryVersion", "extras", "confirmed"),
        )
        if (!session.hasClubGrant(client, club, READ_TABLE_MONEY)) fail("not_found")
        // Same shift lock as close, and unlike a new payment this command never opens a missing shift.
        val shift = state.ledger.lockCorrectionShift()
        val assignment =
            when (shift["status"]) {
                "DRAFT" -> null
                "CLOSED" ->
                    ClubReportAccess(session, club, corrections = true).activeCorrectionAssignment(client)
                        ?: fail("shift_report_closed")
                else -> fail("invalid_transition")
            }
        if (assignment != null && body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val operation = body.id("operationId")
        val row = payments(id).singleOrNull { it.long("id") == operation } ?: fail("not_found")
        body.requireVersion(row["correction_id"])
        val previous = paymentView(row)
        val payment = ClubDepositConfiguration(session, club).payment(body, allocations(operation))
        val updated =
            buildJsonObject {
                put("amountMinor", payment.amount.toString())
                put("method", payment.method)
                put("cashMinor", payment.cashMinor?.toString())
                put("cardMinor", payment.cardMinor?.toString())
                put(
                    "allocations",
                    JsonArray(
                        payment.parts.sortedBy { it.code }.map {
                            buildJsonObject {
                                put("code", it.code)
                                put("name", it.name)
                                put("amountMinor", it.amount.toString())
                            }
                        },
                    ),
                )
            }
        if (assignment != null) ClosedDepositSnapshot(sql, club, state.night.legacyStart).capture(shift.long("id"))
        return Edit(previous, updated, operation, payment, assignment)
    }

    private fun original(seat: DbRow): JsonObject =
        buildJsonObject {
            put("guests", seat["seated_guests"]?.toInt())
            put("note", seat["note"])
            putSeatingSource(seat.initialSource())
        }

    private fun JsonObject.requireVersion(current: String?) {
        if (string("expectedVersion") != (current ?: "0")) fail("version_conflict")
    }

    private fun DbRow.snapshot(key: String): JsonObject = Json.decodeFromString(checkNotNull(this[key]))

    private data class Edit(
        val previous: JsonObject,
        val current: JsonObject,
        val operation: Long? = null,
        val payment: RecordedPayment? = null,
        val closedAssignment: UUID? = null,
        val capacityAudit: JsonObject = JsonObject(emptyMap()),
    )

    companion object {
        val actions = setOf("correct_seating", "correct_payment")
        private val COMMON_FIELDS = setOf("action", "nightId", "tableId", "sessionId", "expectedVersion", "reason")
    }
}
