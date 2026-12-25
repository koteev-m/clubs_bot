package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.PROMOTER_BOOKING
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal class PromoView(
    private val desk: PromoDesk,
) {
    private val sql get() = desk.sql
    private val club get() = desk.club
    private val session get() = desk.session
    private val boss by lazy { desk.manager != null }
    private val edit by lazy { boss || desk.editor != null }
    private val memberships by lazy {
        sql
            .rows(
                "SELECT p.* FROM promo_people p JOIN promo_teams t ON t.id=p.team_id " +
                    "WHERE t.club_id=? AND p.user_id=? AND t.ended_at IS NULL AND p.ended_at IS NULL",
                club,
                desk.user,
            ).associateBy { it.long("team_id") }
    }

    fun view(selected: Long?): JsonObject {
        if (!edit && !desk.personal && memberships.isEmpty()) fail("not_found")
        val teams =
            sql
                .rows("SELECT * FROM promo_teams WHERE club_id=? AND ended_at IS NULL ORDER BY id", club)
                .filter { it.long("id") in memberships || desk.canEdit(it.long("id")) }
        val nights = desk.dates.nights(desk.now).filter { visible(it.long("id")) }
        val focus =
            selected?.let { desk.dates.night(it).takeIf { visible(selected) } ?: fail("not_found") }
                ?: nights.firstOrNull()
        return buildJsonObject {
            put("clubId", club.toString())
            put("club", desk.scope.clubName)
            put("boss", boss)
            put("edit", edit)
            put("personal", desk.personal)
            put("revision", desk.version.toString())
            if (boss) put("days", desk.dates.days)
            if (boss) {
                val roster = sql.row("SELECT manager_roster_version FROM client_business_clubs WHERE club_id=?", club)
                put("roster", roster?.get("manager_roster_version"))
                val staff =
                    ManagerAssignmentWriter(session)
                        .list(desk.client, club)
                        .filter { it["role_code"] == "FLOOR_MANAGER" && it.long("user_id") != desk.user }
                put("editors", JsonArray(staff.map(::editor)))
            }
            put("nights", JsonArray(nights.map(::night)))
            if (focus != null) put("focus", night(focus))
            put("teams", JsonArray(teams.map { team(it, focus?.long("id")) }))
            if (focus != null) {
                val id = focus.long("id")
                val owned =
                    sql.rows(
                        "SELECT l.id,r.id AS link_id,l.canonical_title,r.recipient_id," +
                            "s.member_id,s.shared FROM guest_lists l " +
                            "JOIN promoter_guest_registration_links r ON r.active_list_id=l.id " +
                            "LEFT JOIN promo_sources s ON s.list_id=l.id WHERE l.club_id=? AND " +
                            "l.canonical_night_id=? " +
                            "AND l.owner_user_id=? AND r.captured_cutoff IS NOT NULL",
                        club,
                        id,
                        desk.user,
                    )
                put(
                    "links",
                    JsonArray(
                        owned.map {
                            buildJsonObject {
                                put("list", it["id"])
                                put("linkId", it["link_id"])
                                put("name", it["canonical_title"])
                                put("named", it["recipient_id"] != null)
                                put("shared", it.active("shared"))
                                put("member", it["member_id"])
                            }
                        },
                    ),
                )
            }
        }
    }

    private fun visible(id: Long): Boolean =
        edit ||
            desk.personal ||
            memberships.keys.any {
                sql.row(
                    "SELECT 1 FROM promo_slots WHERE club_id=? AND night_id=? AND team_id=? AND enabled=TRUE",
                    club,
                    id,
                    it,
                ) !=
                    null
            }

    private fun editor(row: DbRow) =
        buildJsonObject {
            val id = UUID.fromString(row["id"])
            put("id", row["id"])
            put("name", row["display_name"] ?: row["recipient_label"])
            put("version", row["version"])
            put("enabled", sql.row("SELECT 1 FROM promo_editors WHERE assignment_id=?", id) != null)
            put(
                "teams",
                JsonArray(
                    sql
                        .rows("SELECT team_id FROM promo_editor_teams WHERE assignment_id=?", id)
                        .map { JsonPrimitive(it["team_id"]) },
                ),
            )
        }

    private fun night(row: DbRow) =
        buildJsonObject {
            val settings = desk.dates.window(row)
            val media = ShowcaseRecords(sql, ShowcaseScope(club, row.long("id")))
            val published = media.published()
            put("id", row["id"])
            put("date", row["business_date"])
            put("title", published?.title ?: row["title"])
            put("timezone", row["timezone"])
            put("start", row.instant("start_at").toString())
            put("end", row.instant("end_at").toString())
            put("rule", settings.rule)
            put("cutoff", settings.cutoff.toString())
            put("until", settings.until.toString())
            put("conditions", settings.conditions)
            put("enabled", settings.enabled)
            put("open", settings.enabled && desk.now < settings.cutoff)
        }

    private fun team(
        team: DbRow,
        night: Long?,
    ): JsonObject =
        buildJsonObject {
            val id = team.long("id")
            val member = memberships[id]
            val lead = member != null && member["leader_id"] == null
            put("id", team["id"])
            put("name", team["label"])
            put("lead", lead)
            put("edit", desk.canEdit(id))
            put("member", member?.get("id"))
            put("sales", team["sales"])
            if (night != null) {
                val slot =
                    sql.row(
                        "SELECT * FROM promo_slots WHERE team_id=? AND night_id=? AND club_id=?",
                        id,
                        night,
                        club,
                    )
                put("enabled", slot?.active("enabled") == true)
                put("showcase", slot?.active("showcase") == true)
                val terms = desk.dates.forTeam(night, id)
                put("cutoff", terms.cutoff.toString())
                put("until", terms.until.toString())
                put("conditions", terms.conditions)
                put("open", terms.enabled && desk.now < terms.cutoff)
                put("quota", slot?.get("quota"))
                put("used", sql.promoUsed(club, night, id, desk.now))
                if (desk.canEdit(id) || lead) put("report", report(id, night, null))
                if (lead) put("common", report(id, night, null, shared = true))
                if (member != null) put("mine", report(id, night, member.long("id")))
            }
            if (boss || lead) {
                val people =
                    sql.rows(
                        "SELECT p.*,u.display_name FROM promo_people p LEFT JOIN users u ON u.id=p.user_id " +
                            "WHERE p.team_id=? AND (p.user_id IS NOT NULL OR (p.ended_at IS NULL AND " +
                            "p.valid_until>?)) ORDER BY p.id",
                        id,
                        desk.now,
                    )
                put("people", JsonArray(people.map { person(it, night, lead) }))
            }
        }

    private fun person(
        row: DbRow,
        night: Long?,
        lead: Boolean,
    ) = buildJsonObject {
        put("id", row["id"])
        put("lead", row["leader_id"] == null)
        put("name", row["display_name"] ?: "Ожидает принятия")
        put("ended", row["ended_at"] != null)
        if (row["user_id"] == null) {
            if (lead || row["leader_id"] == null) put("join", desk.token(UUID.fromString(row["invite"])))
        } else {
            if (boss) {
                val assignment =
                    session.managerSources(desk.client, club, row.long("user_id")).singleOrNull {
                        it["role_code"] ==
                            "PROMOTER"
                    }
                val teamGrant = assignment?.let { session.teamBookings(desk.client, club, it) }.orEmpty()
                put(
                    "personalBooking",
                    assignment != null &&
                        session.liveManagerDelegations(assignment).any { it["permission_code"] == PROMOTER_BOOKING },
                )
                put(
                    "booking",
                    when {
                        assignment == null -> "unassigned"
                        teamGrant.any { it.long("member_id") == row.long("id") } -> "on"
                        else -> "off"
                    },
                )
            }
            if (lead && night != null) put("report", report(row.long("team_id"), night, row.long("id")))
        }
    }

    private fun report(
        team: Long,
        night: Long,
        member: Long?,
        shared: Boolean = false,
    ): JsonObject {
        val filter =
            when {
                shared -> " AND s.shared=TRUE"
                member != null -> " AND s.member_id=? AND s.shared=FALSE"
                else -> ""
            }
        val row =
            checkNotNull(
                sql
                    .rowsWithArguments(
                        "SELECT COUNT(CASE WHEN e.telegram_user_id IS NULL THEN 1 END) AS manual," +
                            "COUNT(CASE WHEN a.entry_id IS NOT NULL AND s.addressed=FALSE THEN 1 END) AS electronic," +
                            "COUNT(CASE WHEN a.entry_id IS NOT NULL AND s.addressed=TRUE THEN 1 END) AS named," +
                            "COUNT(DISTINCT CASE WHEN c.id IS NOT NULL OR v.id IS NOT NULL THEN e.id END) " +
                            "AS arrivals " +
                            "FROM promo_sources s JOIN guest_list_entries e ON e.guest_list_id=s.list_id " +
                            "JOIN canonical_night_event_links n ON n.club_id=s.club_id AND " +
                            "n.canonical_night_id=s.night_id " +
                            "LEFT JOIN guest_invitation_attributions a ON a.entry_id=e.id AND " +
                            "a.club_id=s.club_id AND a.night_id=s.night_id " +
                            "LEFT JOIN club_visits v ON v.user_id=a.user_id AND v.club_id=s.club_id AND " +
                            "v.night_start_utc=n.legacy_start_at " +
                            "AND v.first_checkin_at IS NOT NULL AND v.entry_type<>'TABLE_DEPOSIT' AND " +
                            "v.guest_admission_voided_at IS NULL " +
                            "LEFT JOIN checkins c ON e.telegram_user_id IS NULL AND c.club_id=s.club_id " +
                            "AND c.event_id=n.event_id " +
                            "AND c.subject_type='GUEST_LIST_ENTRY' AND c.subject_id=CAST(e.id AS VARCHAR) " +
                            "AND c.result_status IN ('ARRIVED','LATE') " +
                            "WHERE s.club_id=? AND s.night_id=? AND s.team_id=?$filter",
                        listOfNotNull(club, night, team, member),
                    ).singleOrNull(),
            )
        return buildJsonObject {
            listOf("manual", "electronic", "named", "arrivals").forEach { put(it, row.long(it)) }
            if (!shared) {
                put(
                    "bookings",
                    buildJsonObject {
                        sql
                            .rowsWithArguments(
                                "SELECT b.status,COUNT(*) AS n FROM bookings b JOIN promo_booking_sources " +
                                    "a ON a.booking_id=b.id " +
                                    "JOIN promo_people p ON p.id=a.member_id JOIN " +
                                    "canonical_night_event_links n ON n.club_id=b.club_id " +
                                    "AND n.event_id=b.event_id WHERE b.club_id=? AND " +
                                    "n.canonical_night_id=? AND p.team_id=?" +
                                    (if (member != null) " AND p.id=?" else "") + " GROUP BY b.status",
                                listOfNotNull(club, night, team, member),
                            ).forEach { put(checkNotNull(it["status"]), it.long("n")) }
                    },
                )
            }
        }
    }
}
