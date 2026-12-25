package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.MANAGE_OPERATIONS_TEAM
import com.example.bot.data.client.assignments.PROMOTER_GUEST_LISTS
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

/** Inside the existing club admission transaction. Never infer staff status from membership. */
internal class PromoDesk(
    val session: OnboardingSession,
    val scope: GuestInvitationScope,
    val token: (UUID) -> String,
) {
    val sql get() = session.sql
    val club get() = scope.club
    val client get() = scope.client
    val user get() = checkNotNull(session.userId)
    val now get() = session.now
    val dates = PromoDates(sql, club)
    val version get() = dates.calendar?.long("revision") ?: 1L
    private val roles get() = session.managerSources(client, club)
    val manager get() =
        roles.singleOrNull {
            it["role_code"] == "CLUB_MANAGER" &&
                MANAGE_OPERATIONS_TEAM in session.managerSourcePermissions(it)
        }
    val personal get() =
        roles.any { a ->
            a["role_code"] == "PROMOTER" &&
                session.liveManagerDelegations(a).any { it["permission_code"] == PROMOTER_GUEST_LISTS }
        }
    val editor: UUID? get() {
        val floor = roles.singleOrNull { it["role_code"] == "FLOOR_MANAGER" } ?: return null
        val id = UUID.fromString(floor["id"])
        val grant =
            sql.row(
                "SELECT e.issuer_id,a.user_id FROM promo_editors e JOIN client_role_assignments a ON " +
                    "a.id=e.issuer_id " +
                    "WHERE e.assignment_id=? AND a.club_id=?",
                id,
                club,
            ) ?: return null
        return id.takeIf {
            session.managerSources(client, club, grant.long("user_id")).any { issuer ->
                issuer["id"] == grant["issuer_id"] &&
                    issuer["role_code"] == "CLUB_MANAGER" &&
                    MANAGE_OPERATIONS_TEAM in session.managerSourcePermissions(issuer)
            }
        }
    }

    fun team(id: Long): DbRow =
        sql.row("SELECT * FROM promo_teams WHERE id=? AND club_id=? AND ended_at IS NULL", id, club)
            ?: fail("not_found")

    fun member(
        id: Long,
        leader: Boolean = false,
    ): DbRow =
        sql
            .row(
                "SELECT p.*,t.label FROM promo_people p JOIN promo_teams t ON t.id=p.team_id " +
                    "WHERE p.id=? AND p.user_id=? AND t.club_id=? AND t.ended_at IS NULL AND p.ended_at IS NULL",
                id,
                user,
                club,
            )?.takeIf { !leader || it["leader_id"] == null } ?: fail("not_found")

    fun canEdit(team: Long): Boolean =
        manager != null ||
            editor?.let {
                sql.row("SELECT 1 FROM promo_editor_teams WHERE team_id=? AND assignment_id=?", team, it) != null
            } == true

    fun mutate(
        body: JsonObject,
        key: UUID,
    ): JsonObject {
        val action = body.string("action") ?: fail("validation_error")
        val fingerprint = digest(canonical(body).toString())
        val previous =
            sql.row(
                "SELECT * FROM promo_commands WHERE club_id=? AND actor_id=? AND command_id=?",
                club,
                user,
                key,
            )
        if (previous != null) {
            if (previous["fingerprint"] != fingerprint) fail("idempotency_conflict")
            previous["link_revision"]?.let { revision ->
                if (sql.row(
                        "SELECT 1 FROM promoter_guest_registration_links WHERE active_list_id=? AND id=?",
                        previous.long("result_id"),
                        UUID.fromString(revision),
                    ) == null
                ) {
                    fail("version_conflict")
                }
            }
            return receipt(previous["result_kind"].orEmpty(), previous["result_id"]?.toLong())
        }
        if (action !in setOf("join", "source", "manual", "invite", "remove", "revoke") &&
            body.id("revision") != version
        ) {
            fail("version_conflict")
        }
        val before = version
        val teams = PromoTeams(this)
        val receipt =
            when (action) {
                "regular" -> {
                    if (manager == null) fail("not_found")
                    ensureCalendar()
                    dates.schedule(body.string("days") ?: fail("validation_error"), now)
                    "policy" to null
                }
                "date" -> {
                    configure(body)
                    "policy" to null
                }
                "connect", "replace", "invite" -> "invite" to teams.invite(body, action)
                "join" -> "member" to teams.join(body)
                "remove", "disconnect", "sales", "batch", "editor" -> {
                    teams.change(body, action)
                    "saved" to null
                }
                "source", "manual", "revoke" -> PromoSources(this).execute(body, action)
                else -> fail("validation_error")
            }
        val policy = action in setOf("regular", "date", "connect", "replace", "disconnect", "sales", "batch", "editor")
        if (policy) {
            ensureCalendar()
            sql.update("UPDATE promo_calendar SET revision=revision+1 WHERE club_id=?", club)
        }
        session.audit(
            "client.club.promo.$action",
            client,
            club,
            before,
            buildJsonObject { put("result", receipt.second) },
        )
        sql.update(
            "INSERT INTO promo_commands(club_id,actor_id,command_id,fingerprint,result_kind,result_id,link_revision) " +
                "VALUES (?,?,?,?,?,?,?)",
            club,
            user,
            key,
            fingerprint,
            receipt.first,
            receipt.second,
            if (receipt.first == "source") {
                UUID.fromString(
                    sql
                        .row(
                            "SELECT id FROM promoter_guest_registration_links WHERE active_list_id=?",
                            receipt.second,
                        )?.get("id"),
                )
            } else {
                null
            },
        )
        return receipt(receipt.first, receipt.second)
    }

    private fun ensureCalendar() {
        if (sql.row("SELECT 1 FROM promo_calendar WHERE club_id=?", club) == null) {
            sql.update("INSERT INTO promo_calendar(club_id) VALUES (?)", club)
        }
    }

    private fun receipt(
        kind: String,
        id: Long?,
    ): JsonObject =
        buildJsonObject {
            put("kind", kind)
            when (kind) {
                "invite" -> {
                    val pending =
                        sql.row(
                            "SELECT * FROM promo_people WHERE id=? AND ended_at IS NULL AND valid_until>? " +
                                "AND user_id IS NULL",
                            id,
                            now,
                        ) ?: fail("invalid_transition")
                    team(pending.long("team_id"))
                    if (pending["leader_id"] == null) {
                        if (manager == null) fail("not_found")
                    } else {
                        member(pending.long("leader_id"), true)
                    }
                    put("join", token(UUID.fromString(pending["invite"])))
                }
                "member" -> member(checkNotNull(id))
                "source" ->
                    PromoSources(this@PromoDesk).result(checkNotNull(id)).forEach { (name, value) ->
                        put(name, value)
                    }
                "policy" -> if (manager == null && editor == null) fail("not_found")
            }
        }

    private fun configure(body: JsonObject) {
        if (manager == null && editor == null) fail("not_found")
        val id = body.id("night")
        val night = dates.night(id)
        if (night.instant("end_at") <= now) fail("invalid_transition")
        val rule = body.string("rule")?.takeIf { it in setOf("OPEN", "CLOSED", "INHERIT") } ?: fail("validation_error")
        val conditions = body.text("conditions", 1000)
        val cutoff = body.instantValue("cutoff")
        val until = body.instantValue("until")
        if (until > night.instant("end_at") || until <= night.instant("start_at")) fail("validation_error")
        if (cutoff > until || (rule == "OPEN" && cutoff <= now)) fail("validation_error")
        val old = dates.window(night)
        val boss = manager != null
        if (boss) {
            val weekday =
                java.time.LocalDate
                    .parse(night["business_date"])
                    .dayOfWeek.value
                    .toString()
            val closes = rule == "CLOSED" || (rule == "INHERIT" && weekday !in dates.days)
            val changed = old.until != until || old.cutoff != cutoff || old.conditions != conditions
            if (closes || changed) dates.expireLinks(id, now)
            sql.update("DELETE FROM promo_dates WHERE club_id=? AND night_id=?", club, id)
            sql.update(
                "INSERT INTO promo_dates(club_id,night_id,rule,register_until,enter_until,conditions) " +
                    "VALUES (?,?,?,?,?,?)",
                club,
                id,
                rule,
                cutoff,
                until,
                conditions,
            )
        } else {
            if (until > old.until || cutoff > old.cutoff) fail("forbidden")
            if (old.rule == "CLOSED" && rule == "OPEN") fail("forbidden")
        }
        val slots = body["slots"] as? JsonArray ?: fail("validation_error")
        if (!boss && slots.isEmpty()) fail("forbidden")
        val seen = mutableSetOf<Long>()
        slots.forEach {
            val slot = it as? JsonObject ?: fail("validation_error")
            val teamId = slot.id("team")
            if (!seen.add(teamId) || !canEdit(teamId)) fail("not_found")
            team(teamId)
            val quota = slot.id("quota")
            if (quota !in 1..1000 || quota < sql.promoUsed(club, id, teamId, now)) fail("guest_list_full")
            val enabled = slot["enabled"] == JsonPrimitive(true) && (boss || rule != "CLOSED")
            val previous = dates.forTeam(id, teamId)
            val changed = cutoff != previous.cutoff || until != previous.until || conditions != previous.conditions
            if (!enabled || (!boss && changed)) {
                dates.expireLinks(id, now, teamId)
            }
            val affected =
                sql.update(
                    "UPDATE promo_slots SET quota=?,enabled=? WHERE club_id=? AND night_id=? AND team_id=?",
                    quota,
                    enabled,
                    club,
                    id,
                    teamId,
                )
            if (affected == 0) {
                sql.update(
                    "INSERT INTO promo_slots(club_id,night_id,team_id,quota,enabled) VALUES (?,?,?,?,?)",
                    club,
                    id,
                    teamId,
                    quota,
                    enabled,
                )
            }
            if (boss) {
                sql.update(
                    "UPDATE promo_slots SET showcase=? " +
                        "WHERE club_id=? AND night_id=? AND team_id=?",
                    slot["showcase"] == JsonPrimitive(true),
                    club,
                    id,
                    teamId,
                )
            } else {
                sql.update(
                    "UPDATE promo_slots SET register_until=?,enter_until=?,conditions=? WHERE club_id=? " +
                        "AND night_id=? AND team_id=?",
                    cutoff,
                    until,
                    conditions,
                    club,
                    id,
                    teamId,
                )
            }
        }
    }
}

internal fun JsonObject.instantValue(field: String): Instant =
    try {
        Instant.parse(string(field) ?: fail("validation_error"))
    } catch (_: java.time.DateTimeException) {
        fail("validation_error")
    }

internal fun OnboardingSession.promoAvailable(
    client: Long,
    club: Long,
): Boolean {
    if (!sql.promoPresent || !sql.isWorkingGuestClub(client, club) || actor.telegramUserId == ownerId) return false
    val member =
        sql.row(
            "SELECT 1 FROM promo_people p JOIN promo_teams t ON t.id=p.team_id " +
                "WHERE p.user_id=? AND t.club_id=? AND p.ended_at IS NULL AND t.ended_at IS NULL",
            userId,
            club,
        ) != null
    return member ||
        managerSources(client, club).any {
            when (it["role_code"]) {
                "CLUB_MANAGER" -> MANAGE_OPERATIONS_TEAM in managerSourcePermissions(it)
                "PROMOTER" -> liveManagerDelegations(it).any { g -> g["permission_code"] == PROMOTER_GUEST_LISTS }
                "FLOOR_MANAGER" -> {
                    val grant =
                        sql.row(
                            "SELECT a.user_id,a.id FROM promo_editors e JOIN client_role_assignments a ON " +
                                "a.id=e.issuer_id " +
                                "WHERE e.assignment_id=? AND a.club_id=?",
                            UUID.fromString(it["id"]),
                            club,
                        )
                    grant != null &&
                        managerSources(client, club, grant.long("user_id")).any { issuer ->
                            issuer["id"] == grant["id"] && MANAGE_OPERATIONS_TEAM in managerSourcePermissions(issuer)
                        }
                }
                else -> false
            }
        }
}
