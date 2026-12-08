package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.PROMOTER_BOOKING
import com.example.bot.data.client.assignments.PROMOTER_GUEST_LISTS
import com.example.bot.data.client.assignments.StaffRole
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSourcesSql
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneId

/** Only called after the operational report has authorized the exact client and club. */
internal class ClubPromoterOutcomes(
    private val session: OnboardingSession,
    private val client: Long,
    private val club: Long,
) {
    fun JsonObjectBuilder.putOutcomes(
        body: JsonObject,
        snapshot: Instant,
    ) {
        val selected = body["promoterId"]?.let { body.id("promoterId") }
        val assignments =
            if (session.sql.registrationAttributionPresent()) {
                session.sql
                    .rows(
                        "${session.managerSourcesSql()} AND a.client_id=? AND a.club_id=? " +
                            "AND a.role_code=? ORDER BY a.user_id",
                        snapshot,
                        client,
                        club,
                        StaffRole.PROMOTER.name,
                    ).groupBy { it.long("user_id") }
                    .values
                    .mapNotNull { it.singleOrNull() }
            } else {
                emptyList()
            }
        val options = assignments.associate { it.long("user_id") to subject(it.long("user_id")) }
        put("promoterOptions", JsonArray(options.values.toList()))
        if (selected == null) return
        val assignment = assignments.singleOrNull { it.long("user_id") == selected }
        if (assignment == null) {
            put("promoterUnavailable", true)
            return
        }
        val grants = session.liveManagerDelegations(assignment).map { it["permission_code"] }.toSet()
        val access = PromoterOutcomeAccess(PROMOTER_GUEST_LISTS in grants, PROMOTER_BOOKING in grants)
        val zone = ZoneId.of(checkNotNull(session.calendarClub(club)["timezone"]))
        val period = JsonObject(body.filterKeys { it in setOf("period", "from", "to") })
        val outcomes =
            PromoterOutcomeAnalytics(session, client, club, zone, snapshot)
                .read(selected, access, period, startedOnly = true)
        put(
            "promoter",
            buildJsonObject {
                put("subject", options.getValue(selected))
                put("outcomes", outcomes)
            },
        )
    }

    private fun subject(id: Long): JsonObject {
        val user = session.sql.row("SELECT display_name,username FROM users WHERE id=?", id)
        return buildJsonObject {
            put("id", id.toString())
            val name = user?.get("display_name")?.takeIf { it.isNotBlank() } ?: user?.get("username")
            put("name", name ?: "Промоутер #$id")
        }
    }
}
