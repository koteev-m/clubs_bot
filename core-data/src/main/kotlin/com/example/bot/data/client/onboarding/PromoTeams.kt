package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.UUID

internal const val PROMO_CODE_LENGTH = 32
internal const val PROMO_BATCH_LIMIT = 50
private const val TEAM_NAME_LIMIT = 80

internal class PromoTeams(
    private val desk: PromoDesk,
) {
    private val sql get() = desk.sql
    private val session get() = desk.session
    private val club get() = desk.club
    private val client get() = desk.client

    fun invite(
        body: JsonObject,
        action: String,
    ): Long {
        val leader = action != "invite"
        if (leader && desk.manager == null) fail("not_found")
        val recipient = body.id("recipient")
        if (recipient == session.actor.telegramUserId) fail("validation_error")
        val team =
            if (action == "connect") {
                val label = body.text("label", TEAM_NAME_LIMIT, true)
                if (label.any(Char::isISOControl)) fail("validation_error")
                sql.insert("INSERT INTO promo_teams(club_id,label) VALUES (?,?)", club, label)
            } else {
                desk.team(body.id("team")).long("id")
            }
        val head = if (leader) null else leaderOf(team)
        if (action == "replace") end(team, null)
        if (sql.row(
                "SELECT id FROM promo_people WHERE team_id=? AND recipient=? AND ended_at IS NULL " +
                    "AND (user_id IS NOT NULL OR valid_until>?)",
                team,
                recipient,
                desk.now,
            ) != null
        ) {
            fail("invalid_transition")
        }
        return sql.insert(
            "INSERT INTO promo_people(team_id,leader_id,invite,recipient,valid_until) VALUES (?,?,?,?,?)",
            team,
            head,
            UUID.randomUUID(),
            recipient,
            desk.now.plus(java.time.Duration.ofDays(1)),
        )
    }

    private fun leaderOf(team: Long): Long =
        sql
            .row(
                "SELECT id FROM promo_people WHERE user_id=? AND team_id=? AND leader_id IS NULL AND ended_at IS NULL",
                desk.user,
                team,
            )?.long("id") ?: fail("not_found")

    fun pending(
        code: String,
        includeActive: Boolean = false,
    ): DbRow =
        sql
            .rows(
                "SELECT p.*,t.label FROM promo_people p JOIN promo_teams t ON t.id=p.team_id " +
                    "WHERE t.club_id=? AND p.recipient=? AND t.ended_at IS NULL " +
                    "AND p.ended_at IS NULL AND ((p.user_id IS NULL AND p.valid_until>?) OR p.user_id=?) " +
                    "AND (p.leader_id IS NULL OR EXISTS " +
                    "(SELECT 1 FROM promo_people h WHERE h.id=p.leader_id AND h.ended_at IS NULL AND " +
                    "h.user_id IS NOT NULL))",
                club,
                session.actor.telegramUserId,
                desk.now,
                session.userId.takeIf { includeActive },
            ).singleOrNull { desk.token(UUID.fromString(it["invite"])) == code } ?: fail("not_found")

    fun join(body: JsonObject): Long {
        val row = pending(body.text("code", PROMO_CODE_LENGTH, true))
        sql.invitationDeadline = row.instant("valid_until")
        sql.update("UPDATE promo_people SET user_id=? WHERE id=?", desk.user, row.long("id"))
        return row.long("id")
    }

    fun change(
        body: JsonObject,
        action: String,
    ) {
        if (action == "remove") {
            val team = desk.team(body.id("team")).long("id")
            val leader = leaderOf(team)
            val id = body.id("member")
            sql.row(
                "SELECT id FROM promo_people WHERE team_id=? AND id=? AND leader_id=? AND ended_at IS NULL",
                team,
                id,
                leader,
            ) ?: fail("not_found")
            end(team, id)
            return
        }
        val manager = desk.manager ?: fail("not_found")
        if (action == "editor") {
            editAccess(body, UUID.fromString(manager["id"]))
            return
        }
        val team = desk.team(body.id("team")).long("id")
        when (action) {
            "disconnect" -> {
                end(team, null)
                sql.update("UPDATE promo_teams SET ended_at=? WHERE id=?", desk.now, team)
            }
            "sales" -> {
                val sales =
                    body.string("sales")?.takeIf { it in setOf("OFF", "SHOW", "ALL") } ?: fail("validation_error")
                sql.update("UPDATE promo_teams SET sales=? WHERE id=?", sales, team)
            }
            "batch" -> batch(team, body)
            else -> fail("validation_error")
        }
    }

    private fun end(
        team: Long,
        member: Long?,
    ) {
        val person = if (member != null) " AND member_id=?" else ""
        sql.updateWithArguments(
            "UPDATE promoter_guest_registration_links SET closed_at=?,active_list_id=NULL WHERE closed_at IS NULL " +
                "AND list_id IN (SELECT list_id FROM promo_sources WHERE team_id=?$person)",
            listOfNotNull(desk.now, team, member),
        )
        sql.updateWithArguments(
            "DELETE FROM promo_booking_grants WHERE member_id IN (SELECT id FROM promo_people WHERE team_id=?" +
                if (member == null) ")" else " AND id=?)",
            listOfNotNull(team, member),
        )
        sql.updateWithArguments(
            "UPDATE promo_people SET ended_at=? WHERE ended_at IS NULL AND team_id=?" +
                if (member == null) "" else " AND id=?",
            listOfNotNull(desk.now, team, member),
        )
    }

    private fun editAccess(
        body: JsonObject,
        issuer: UUID,
    ) {
        val staff =
            ManagerAssignmentWriter(session).list(client, club).singleOrNull {
                it["role_code"] == "FLOOR_MANAGER" && it["id"] == body.string("assignment")
            } ?: fail("not_found")
        if (staff.long("user_id") == desk.user || staff.long("version") != body.id("version")) fail("version_conflict")
        val assignment = UUID.fromString(staff["id"])
        sql.update("DELETE FROM promo_editors WHERE assignment_id=?", assignment)
        if (body["enable"] == JsonPrimitive(true)) {
            sql.update("INSERT INTO promo_editors(assignment_id,issuer_id) VALUES (?,?)", assignment, issuer)
            ids(body, "teams").forEach {
                desk.team(it)
                sql.update("INSERT INTO promo_editor_teams(assignment_id,team_id) VALUES (?,?)", assignment, it)
            }
        }
    }

    private fun ids(
        body: JsonObject,
        key: String,
    ): Set<Long> {
        val rows = body[key] as? JsonArray ?: fail("validation_error")
        return rows
            .map {
                (it as? JsonPrimitive)?.takeIf { v -> v.isString }?.content?.toLongOrNull() ?: fail("validation_error")
            }.toSet()
            .also { if (it.size != rows.size) fail("validation_error") }
    }

    private fun batch(
        team: Long,
        body: JsonObject,
    ) {
        if (body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val selected = ids(body, "people")
        if (selected.size !in 1..PROMO_BATCH_LIMIT) fail("validation_error")
        val grant = body["grant"] == JsonPrimitive(true)
        val version = body.id("roster")
        val affected =
            sql.update(
                "UPDATE client_business_clubs SET manager_roster_version=manager_roster_version+1 " +
                    "WHERE client_id=? AND club_id=? AND manager_roster_version=?",
                client,
                club,
                version,
            )
        if (affected != 1) fail("version_conflict")
        selected.sorted().forEach { person ->
            val row =
                sql.row(
                    "SELECT user_id FROM promo_people WHERE id=? AND team_id=? AND user_id IS NOT NULL" +
                        if (grant) " AND ended_at IS NULL" else "",
                    person,
                    team,
                ) ?: fail("not_found")
            val assignment =
                session.managerSources(client, club, row.long("user_id")).singleOrNull {
                    it["role_code"] == "PROMOTER"
                } ?: fail("not_found")
            val writer = ManagerAssignmentWriter(session)
            val target = writer.list(client, club).singleOrNull { it["id"] == assignment["id"] } ?: fail("not_found")
            if (!writer.canRevoke(client, target)) fail("forbidden")
            val role = UUID.fromString(assignment["id"])
            if (grant) {
                if (session.teamBookings(client, club, assignment).any { it.long("member_id") == person }) {
                    fail("version_conflict")
                }
                sql.update("DELETE FROM promo_booking_grants WHERE member_id=?", person)
                sql.update(
                    "INSERT INTO promo_booking_grants(member_id,assignment_id,issuer_id) VALUES (?,?,?)",
                    person,
                    role,
                    UUID.fromString(checkNotNull(desk.manager)["id"]),
                )
            } else if (sql.update(
                    "DELETE FROM promo_booking_grants WHERE member_id=? AND assignment_id=?",
                    person,
                    role,
                ) !=
                1
            ) {
                fail("version_conflict")
            }
            session.audit("client.club.promo.booking." + if (grant) "grant" else "revoke", client, person, version)
        }
    }
}

/** A team approval never creates a staff role or an unscoped V123 delegation. */
internal fun OnboardingSession.teamBookings(
    client: Long,
    club: Long,
    assignment: DbRow,
): List<DbRow> {
    if (!sql.promoPresent || assignment["role_code"] != "PROMOTER") return emptyList()
    return sql
        .rows(
            "SELECT g.member_id,g.issuer_id,a.user_id,t.sales,t.id AS team_id,t.label " +
                "FROM promo_booking_grants g JOIN promo_people p ON p.id=g.member_id " +
                "JOIN promo_teams t ON t.id=p.team_id JOIN client_role_assignments a ON a.id=g.issuer_id " +
                "WHERE g.assignment_id=? AND p.user_id=? AND t.club_id=? AND t.ended_at IS NULL AND p.ended_at IS NULL",
            UUID.fromString(assignment["id"]),
            assignment.long("user_id"),
            club,
        ).filter { grant ->
            managerSources(client, club, grant.long("user_id")).any {
                it["role_code"] == "CLUB_MANAGER" &&
                    it["id"] == grant["issuer_id"] &&
                    MANAGE_OPERATIONS_TEAM in managerSourcePermissions(it)
            }
        }
}

internal fun OnboardingSession.bookingOptions(
    client: Long,
    club: Long,
    night: Long,
): List<DbRow> =
    teamBookings(client, club, promoterAssignment(client, club)).filter {
        it["sales"] == "ALL" ||
            (
                it["sales"] == "SHOW" &&
                    sql.row(
                        "SELECT 1 FROM promo_slots WHERE club_id=? AND team_id=? AND night_id=? AND showcase=TRUE",
                        club,
                        it.long("team_id"),
                        night,
                    ) != null
            )
    }

internal fun OnboardingSession.requireBookingSource(
    client: Long,
    club: Long,
    night: Long,
    booking: UUID,
) {
    val source = sql.row("SELECT member_id FROM promo_booking_sources WHERE booking_id=?", booking)
    val allowed =
        if (source == null) {
            canBookAsPromoter(promoterAssignment(client, club))
        } else {
            bookingOptions(client, club, night).any { it.long("member_id") == source.long("member_id") }
        }
    if (!allowed) fail("not_found")
}
