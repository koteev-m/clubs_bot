package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.checkin.visitEarlyCutoff
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private const val PAGE_SIZE = 30
private const val MAX_CORRECTION_REASON = 300
private const val STAFF_PAGE_SIZE = 60
internal const val HISTORY_FROM =
    " FROM club_visits v JOIN canonical_night_event_links l ON l.club_id=v.club_id AND l.event_id=v.event_id " +
        "AND l.legacy_start_at=v.night_start_utc JOIN club_operational_nights n ON n.club_id=l.club_id " +
        "AND n.id=l.canonical_night_id JOIN clubs c ON c.id=v.club_id "
internal const val VERIFIED_ENTRY = "v.entry_type IN ('BOOKING','GUEST_LIST_ENTRY')"
private const val VISIT_FIELDS =
    "SELECT v.id,v.first_checkin_at,v.guest_admission_voided_at,v.guest_admission_version,v.is_early," +
        "v.user_id,v.guest_admission_void_generation,n.id AS night_id,n.business_date," +
        "n.start_at,n.end_at,n.timezone,c.name AS club_name"

internal class GuestVisitHistory(
    private val guest: GuestCabinetSession,
) {
    private val sql get() = guest.sql

    fun read(before: Long?): JsonObject {
        if (!sql.guestProgramPresent) fail("not_found")
        val cursor =
            before?.let {
                sql
                    .row(
                        "SELECT night_start_utc FROM club_visits WHERE id=? AND club_id=? AND user_id=?",
                        it,
                        guest.clubId,
                        guest.userId,
                    )?.instant("night_start_utc") ?: fail("not_found")
            }
        val base =
            "$VISIT_FIELDS $HISTORY_FROM WHERE v.club_id=? AND v.user_id=? AND $VERIFIED_ENTRY " +
                "AND v.guest_admission_voided_at IS NULL"
        val order = " ORDER BY v.night_start_utc DESC LIMIT ${PAGE_SIZE + 1}"
        val rows =
            if (cursor == null) {
                sql.rows(base + order, guest.clubId, guest.userId)
            } else {
                sql.rows("$base AND v.night_start_utc<?$order", guest.clubId, guest.userId, cursor)
            }
        return buildJsonObject {
            put("visits", JsonArray(rows.take(PAGE_SIZE).map { it.guestVisit() }))
            if (rows.size > PAGE_SIZE) put("next", rows[PAGE_SIZE - 1]["id"])
        }
    }

    fun loyalty(): JsonObject {
        val launch = sql.loyaltyLaunch(guest.clubId) ?: fail("not_found")
        if (!loyaltyStarted(launch)) fail("not_found")
        val counts =
            checkNotNull(
                sql.row(
                    "SELECT COUNT(*) AS stamps, MIN(n.business_date) AS first_visit," +
                        "MIN(CASE WHEN v.is_early=TRUE THEN n.business_date ELSE NULL END) AS first_early " +
                        "$HISTORY_FROM WHERE v.club_id=? AND v.user_id=? AND n.business_date>=? AND $VERIFIED_ENTRY " +
                        "AND v.guest_admission_voided_at IS NULL",
                    guest.clubId,
                    guest.userId,
                    launch,
                ),
            )
        return buildJsonObject {
            put("startsOn", launch.toString())
            put("stamps", counts.long("stamps"))
            put("firstVisitOn", counts["first_visit"])
            put("firstEarlyOn", counts["first_early"])
        }
    }

    fun loyaltyAvailable(): Boolean = sql.loyaltyLaunch(guest.clubId)?.let(::loyaltyStarted) == true

    private fun loyaltyStarted(launch: LocalDate): Boolean =
        !launch.isAfter(guest.now.atZone(ZoneId.of(guest.timezone)).toLocalDate())
}

class GuestVisitAdministration(
    private val authority: GuestProgramAuthority,
) {
    suspend fun visits(
        actor: OnboardingActor,
        club: Long,
        businessDate: LocalDate?,
        before: Long?,
    ): JsonObject =
        authority.operate(actor, club, "visits.correct") {
            val select =
                "$VISIT_FIELDS,u.display_name,u.username $HISTORY_FROM JOIN users u ON u.id=v.user_id " +
                    "WHERE v.club_id=? AND $VERIFIED_ENTRY"
            val whereDate = if (businessDate == null) "" else " AND n.business_date=?"
            val whereBefore = if (before == null) "" else " AND v.id<?"
            val order = " ORDER BY v.id DESC LIMIT ${STAFF_PAGE_SIZE + 1}"
            val rows =
                sql.rowsWithArguments(
                    select + whereDate + whereBefore + order,
                    listOfNotNull(club, businessDate, before),
                )
            buildJsonObject {
                put("visits", JsonArray(rows.take(STAFF_PAGE_SIZE).map { it.guestVisit(staff = true) }))
                if (rows.size > STAFF_PAGE_SIZE) put("next", rows[STAFF_PAGE_SIZE - 1]["id"])
            }
        }

    suspend fun correct(
        actor: OnboardingActor,
        club: Long,
        command: GuestVisitCorrection,
    ): JsonObject =
        authority.operate(actor, club, "visits.correct") { client ->
            if (!sql.lockBookingAdmission(club)) fail("not_found")
            val current =
                sql.row(
                    "$VISIT_FIELDS $HISTORY_FROM WHERE v.club_id=? AND v.id=? AND $VERIFIED_ENTRY",
                    club,
                    command.id,
                )
                    ?: fail("not_found")
            checkCorrection(current, command)
            val next = command.arrivedAt ?: current.instant("first_checkin_at")
            command.arrivedAt?.let { verifyCorrectionTime(current, it, now) }
            val cutoff = visitEarlyCutoff(sql, club, current.instant("start_at"))
            val early = if (command.arrivedAt == null) current.active("is_early") else cutoff != null && next <= cutoff
            val voided = now.takeIf { command.action == "void" }
            val updated =
                sql.update(
                    "UPDATE club_visits SET guest_admission_voided_at=?,first_checkin_at=?,is_early=?," +
                        "guest_admission_version=guest_admission_version+1," +
                        "guest_admission_void_generation=guest_admission_void_generation+" +
                        "CASE WHEN ? THEN 1 ELSE 0 END," +
                        "updated_at=? " +
                        "WHERE id=? AND club_id=? AND guest_admission_version=?",
                    voided,
                    next,
                    early,
                    voided != null,
                    now,
                    command.id,
                    club,
                    command.version,
                )
            if (updated != 1) fail("version_conflict")
            val restored = if (command.action == "restore") restoreInvitationAdmissions(current, club) else 0
            audit(
                "client.club.visits." + command.action,
                client,
                command.id,
                command.version + 1,
                correctionAudit(club, current, command, next, restored),
            )
            buildJsonObject {
                put("id", command.id.toString())
                put("version", (command.version + 1).toString())
            }
        }

    suspend fun configuration(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = authority.operate(actor, club, "loyalty.manage") { loyaltyConfiguration(club) }

    suspend fun setLaunch(
        actor: OnboardingActor,
        club: Long,
        startsOn: LocalDate,
        expected: LocalDate?,
    ): JsonObject =
        authority.operate(actor, club, "loyalty.manage") { client ->
            val previous = sql.loyaltyLaunch(club)
            if (previous != expected) fail("version_conflict")
            if (previous == null) {
                sql.update(
                    "INSERT INTO club_guest_loyalty_programs(club_id,starts_on,updated_by,updated_at) VALUES (?,?,?,?)",
                    club,
                    startsOn,
                    userId,
                    now,
                )
            } else if (previous != startsOn) {
                sql.update(
                    "UPDATE club_guest_loyalty_programs SET starts_on=?,updated_by=?,updated_at=? WHERE club_id=?",
                    startsOn,
                    userId,
                    now,
                    club,
                )
            }
            if (previous != startsOn) {
                audit(
                    "client.club.loyalty.configure",
                    client,
                    club,
                    1,
                    buildJsonObject {
                        put("previousStartsOn", previous?.toString())
                        put("startsOn", startsOn.toString())
                    },
                )
            }
            loyaltyConfiguration(club)
        }

    private fun OnboardingSession.loyaltyConfiguration(club: Long): JsonObject =
        buildJsonObject { put("startsOn", sql.loyaltyLaunch(club)?.toString()) }
}

data class GuestVisitCorrection(
    val id: Long,
    val version: Long,
    val action: String,
    val reason: String,
    val arrivedAt: Instant? = null,
)

private fun checkCorrection(
    current: DbRow,
    command: GuestVisitCorrection,
) {
    if (command.version != current.long("guest_admission_version")) fail("version_conflict")
    if (command.reason.isBlank() || command.reason.length > MAX_CORRECTION_REASON) fail("validation_error")
    val voided = current["guest_admission_voided_at"] != null
    when (command.action) {
        "void" -> if (voided || command.arrivedAt != null) fail("invalid_transition")
        "restore" -> if (!voided) fail("invalid_transition")
        "adjust" -> if (voided || command.arrivedAt == null) fail("invalid_transition")
        else -> fail("validation_error")
    }
}

private fun verifyCorrectionTime(
    current: DbRow,
    arrivedAt: Instant,
    now: Instant,
) {
    val withinNight = arrivedAt >= current.instant("start_at") && arrivedAt < current.instant("end_at")
    if (!withinNight || arrivedAt > now) fail("validation_error")
}

private fun OnboardingSession.restoreInvitationAdmissions(
    current: DbRow,
    club: Long,
): Int {
    val generation = current.long("guest_admission_void_generation")
    return sql.update(
        "UPDATE guest_personal_invitations SET admitted_visit_generation=?,updated_at=? " +
            "WHERE club_id=? AND night_id=? AND accepted_by=? AND admitted_at IS NOT NULL " +
            "AND revoked_at IS NULL AND admitted_visit_generation=?",
        generation,
        now,
        club,
        current.long("night_id"),
        current.long("user_id"),
        generation - 1,
    )
}

private fun correctionAudit(
    club: Long,
    current: DbRow,
    command: GuestVisitCorrection,
    next: Instant,
    restored: Int,
): JsonObject =
    buildJsonObject {
        put("clubId", club.toString())
        put("nightId", current["night_id"])
        put("reason", command.reason)
        put("previousArrivalAt", current.instant("first_checkin_at").toString())
        put("arrivalAt", next.toString())
        put("previouslyVoided", current["guest_admission_voided_at"] != null)
        put("previouslyEarly", current.active("is_early"))
        put("restoredInvitations", restored)
    }

private fun DbRow.guestVisit(staff: Boolean = false): JsonObject =
    buildJsonObject {
        put("id", this@guestVisit["id"])
        put("club", this@guestVisit["club_name"])
        put("nightId", this@guestVisit["night_id"])
        put("businessDate", this@guestVisit["business_date"])
        put("arrivedAt", instant("first_checkin_at").toString())
        put("timeZone", this@guestVisit["timezone"])
        if (staff) {
            put("version", this@guestVisit["guest_admission_version"])
            put("name", this@guestVisit["display_name"] ?: this@guestVisit["username"])
            put("voided", this@guestVisit["guest_admission_voided_at"] != null)
            put("early", active("is_early"))
        }
    }

private fun OnboardingSql.loyaltyLaunch(club: Long): LocalDate? =
    if (guestProgramPresent) {
        row("SELECT starts_on FROM club_guest_loyalty_programs WHERE club_id=?", club)
            ?.get("starts_on")
            ?.let(LocalDate::parse)
    } else {
        null
    }
