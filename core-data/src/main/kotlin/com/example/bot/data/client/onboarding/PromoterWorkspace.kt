package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.PROMOTER_BOOKING
import com.example.bot.data.client.assignments.StaffRole
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal const val PROMOTER_CREATE_BOOKING = "promoter_create_booking"

internal fun OnboardingSession.requirePromoter(
    clubId: Long,
    booking: Boolean,
): Long {
    val client = requireClubGrant(clubId, lockClient = booking)
    val source = promoterAssignment(client, clubId)
    if (booking &&
        !canBookAsPromoter(source) &&
        teamBookings(client, clubId, source).none { it["sales"] != "OFF" }
    ) {
        fail("not_found")
    }
    return client
}

internal fun OnboardingSession.promoterAssignment(
    client: Long,
    clubId: Long,
): DbRow =
    managerSources(client, clubId).singleOrNull { it["role_code"] == StaffRole.PROMOTER.name } ?: fail("not_found")

internal fun OnboardingSession.canBookAsPromoter(source: DbRow): Boolean =
    liveManagerDelegations(source).any { it["permission_code"] == PROMOTER_BOOKING }

internal class PromoterWorkspace(
    private val session: OnboardingSession,
    private val clubId: Long,
) {
    private val sql get() = session.sql

    fun get(body: JsonObject): JsonObject {
        val client = session.requireClubGrant(clubId, lockClient = false)
        val assignment = session.promoterAssignment(client, clubId)
        val canBook =
            session.canBookAsPromoter(assignment) ||
                session.teamBookings(client, clubId, assignment).any { it["sales"] != "OFF" }
        val timezone = session.calendarClub(clubId)["timezone"]
        val id = body.string("nightId")?.let { body.id("nightId") }
        return if (id == null) overview(client, canBook, timezone) else availability(client, id, canBook, timezone)
    }

    private fun overview(
        client: Long,
        canBook: Boolean,
        timezone: String?,
    ): JsonObject =
        buildJsonObject {
            put("selfPromoterId", checkNotNull(session.userId).toString())
            put("canBook", canBook)
            put("timezone", timezone)
            put("nights", JsonArray(nights(client).map { it.nightView() }))
            if (canBook) put("bookings", JsonArray(ownBookings(client)))
        }

    private fun nights(
        client: Long,
        id: Long? = null,
    ): List<DbRow> {
        val args = listOf<Any>(client, clubId, session.now)
        val filter = if (id == null) "ORDER BY n.start_at, n.id LIMIT 60" else "AND n.id=?"
        return sql.rowsWithArguments(
            "SELECT n.id,n.business_date,n.start_at,n.end_at,l.event_id FROM club_operational_nights n " +
                "LEFT JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                "WHERE n.client_id=? AND n.club_id=? AND n.status='SCHEDULED' AND n.end_at>? $filter",
            if (id == null) args else args + id,
        )
    }

    // A separate personal grant must not expose the guest of a restricted team booking.
    private fun bookingPredicate(grant: DbRow): String =
        when (grant["sales"]) {
            "ALL" -> " OR src.member_id=?"
            "SHOW" ->
                " OR (src.member_id=? AND EXISTS (SELECT 1 FROM promo_people p " +
                    "JOIN promo_slots s ON s.team_id=p.team_id WHERE p.id=src.member_id " +
                    "AND s.club_id=n.club_id AND s.night_id=n.id AND s.showcase=TRUE))"
            else -> fail("not_found")
        }

    private fun ownBookings(client: Long): List<JsonObject> {
        val assignment = session.promoterAssignment(client, clubId)
        val personal = session.canBookAsPromoter(assignment)
        val active = session.teamBookings(client, clubId, assignment).filter { it["sales"] != "OFF" }
        val visible =
            if (!sql.promoPresent) {
                ""
            } else {
                " AND (" +
                    (if (personal) "src.member_id IS NULL" else "1=0") +
                    active.joinToString("") { bookingPredicate(it) } + ") "
            }
        val origin = if (sql.promoPresent) "LEFT JOIN promo_booking_sources src ON src.booking_id=b.id " else ""
        return sql
            .rowsWithArguments(
                "SELECT b.id,b.status,b.guest_name,b.table_number,n.business_date FROM bookings b " + origin +
                    "JOIN canonical_night_event_links l ON l.event_id=b.event_id AND l.club_id=b.club_id " +
                    "JOIN club_operational_nights n ON n.id=l.canonical_night_id AND n.club_id=l.club_id " +
                    "WHERE n.client_id=? AND b.club_id=? AND b.booking_channel='PROMOTER' AND b.promoter_user_id=? " +
                    visible + "AND b.status IN ('BOOKED','CONFIRMED','CANCELLED','SEATED','NO_SHOW') " +
                    "ORDER BY n.start_at DESC,b.created_at DESC,b.id LIMIT 100",
                listOf(client, clubId, checkNotNull(session.userId)) + active.map { it.long("member_id") },
            ).map {
                buildJsonObject {
                    put("id", it["id"])
                    put("status", it["status"])
                    put("guestName", it["guest_name"])
                    put("tableNumber", it["table_number"])
                    put("date", it["business_date"])
                }
            }
    }

    private fun availability(
        client: Long,
        id: Long,
        canBook: Boolean,
        timezone: String?,
    ): JsonObject {
        if (!canBook) fail("not_found")
        val options = session.bookingOptions(client, clubId, id)
        val personal = session.canBookAsPromoter(session.promoterAssignment(client, clubId))
        val record = nights(client, id).singleOrNull() ?: fail("not_found")
        val event = record["event_id"]?.toLong()
        val night = event?.let { sql.verifiedLinkedCanonicalNight(clubId, it, timezone) }?.takeIf { it.id == id }
        val state = if (night != null) ClubWorkingNight(session, clubId, event, night) else null
        val bookable =
            state != null &&
                (personal || options.isNotEmpty()) &&
                if (sql.ownedWorkingEvent(clubId, id) == event) {
                    session.now < state.bookingCutoff(client)
                } else {
                    state.night.contains(session.now)
                }
        return buildJsonObject {
            put("night", record.nightView())
            put("bookable", bookable)
            put("personal", personal)
            put(
                "sources",
                JsonArray(
                    options.map {
                        buildJsonObject {
                            put("member", it["member_id"])
                            put("name", it["label"])
                        }
                    },
                ),
            )
            put("tables", JsonArray(if (state != null && bookable) tables(state) else emptyList()))
        }
    }

    private fun tables(state: ClubWorkingNight): List<JsonObject> =
        sql
            .rows(
                "SELECT ht.id,h.name AS hall FROM hall_tables ht JOIN halls h ON h.id=ht.hall_id " +
                    "WHERE h.club_id=? AND h.is_active=TRUE AND ht.is_active=TRUE ORDER BY h.id,ht.table_number,ht.id",
                clubId,
            ).mapNotNull { row ->
                val table = state.eligibleTable(row.long("id")) ?: return@mapNotNull null
                buildJsonObject {
                    put("id", table.physicalId.toString())
                    put("number", table.number.toString())
                    put("capacity", table.capacity)
                    put("hall", row["hall"])
                    put("available", state.available(table))
                }
            }

    private fun DbRow.nightView(): JsonObject =
        buildJsonObject {
            put("id", get("id"))
            put("date", get("business_date"))
            put("start", instant("start_at").toString())
            put("end", instant("end_at").toString())
        }
}
