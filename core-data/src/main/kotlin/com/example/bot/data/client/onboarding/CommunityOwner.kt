package com.example.bot.data.client.onboarding

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import java.util.UUID

internal class CommunityOwner(
    private val session: OnboardingSession,
    private val club: Long,
) {
    private val sql = session.sql
    private val user = session.userId ?: fail("not_found")
    private val client = session.requireClubGrant(club)
    private val authority = authorize()

    private fun authorize(): String {
        session.requireBusinessIdentity()
        sql.requireWorkingIdentity(session.actor, session.now)
        return session.businessOwnerRef(client, club) ?: fail("not_found")
    }

    private fun epoch(): Long =
        sql
            .row(
                "SELECT revision,closed_at FROM season_community_links WHERE club_id=? ORDER BY revision DESC LIMIT 1",
                club,
            )?.let { it.long("revision") + if (it["closed_at"] == null) 0 else 1 } ?: 0

    fun profile(): TitleLink? = sql.linkFor(club)

    fun inspect(
        shared: SharedClubGroup,
        check: GroupCheck,
    ): JsonObject {
        val group = check.group?.takeIf { it.id == shared.group }
        val reason =
            when {
                shared.purpose != "GUEST" -> "purpose"
                shared.validUntil <= session.now -> "expired"
                group == null -> check.reason ?: "unknown"
                else -> prohibited(group.id) ?: check.reason
            }
        return buildJsonObject {
            put("selection", shared.selection)
            put("reason", reason)
            if (group != null && reason !in setOf("purpose", "staff", "taken")) put("group", group.display())
        }
    }

    fun prohibited(id: Long): String? =
        when {
            sql.staffGroup(id) -> "staff"
            sql.row(
                "SELECT 1 FROM season_community_links WHERE active_group=? AND club_id<>?",
                id,
                club,
            ) != null ->
                "taken"
            else -> null
        }

    fun write(
        input: CommunityEdit,
        candidate: Pair<SharedClubGroup, GroupCheck>?,
    ) {
        val key = titleKey(user, club, input.requestId, input)
        if (sql.replayed(key)) return
        if (epoch() != input.revision) fail("version_conflict")
        val previous = profile()
        val link =
            when (input.action) {
                "disconnect" -> {
                    close(previous ?: fail("version_conflict"))
                    previous
                }
                "connect" -> {
                    val (shared, check) = candidate ?: fail("not_found")
                    if (check.reason in setOf("staff", "taken")) fail("version_conflict")
                    val group = check.group ?: fail("invalid_transition")
                    val agreed =
                        input.guestGroup && shared.selection == input.selection && group.stamp == input.audience
                    if (!agreed || inspect(shared, check).string("reason") != null) {
                        fail("version_conflict")
                    }
                    SeasonStore(sql, club, session.now).checkPolicies(input.policies)
                    if (previous != null) close(previous)
                    if (!sql.tryHoldTitleDestinations() || sql.staffAudience(group)) fail("version_conflict")
                    connect(group, input.policies)
                }
                else -> fail("validation_error")
            }
        sql.titleEvent(TitleSubject(link, user, epoch()), input.action, session.now, key)
        check(authorize() == authority)
    }

    private fun close(link: TitleLink) {
        sql.update(
            "UPDATE season_community_links SET closed_at=?,active_club=NULL,active_group=NULL WHERE link_id=?",
            session.now,
            link.id,
        )
        sql.update(
            "UPDATE season_title_consents SET wanted=FALSE,revision=revision+1,reason='disconnected'," +
                "state=CASE WHEN attempt IS NULL AND state NOT IN ('UNKNOWN','FOREIGN') THEN 'CLEAR' ELSE state END," +
                "changed_at=? WHERE link_id=? AND wanted=TRUE",
            session.now,
            link.id,
        )
    }

    private fun connect(
        group: ClubGroup,
        policies: List<TitlePolicy>,
    ): TitleLink {
        sql.update(
            "INSERT INTO season_community_links(link_id,club_id,revision,realm,owner_id,owner_ref,group_id," +
                "active_group,active_club,audience,policies,bound_at) VALUES(?,?,?,'LOCAL',?,?,?,?,?,?,?,?)",
            UUID.randomUUID(),
            club,
            epoch() + 1,
            user,
            authority,
            group.id,
            group.id,
            club,
            Json.encodeToString(group),
            Json.encodeToString(policies),
            session.now,
        )
        return checkNotNull(profile())
    }

    fun view(
        verified: Map<SharedClubGroup, GroupCheck>,
        live: Pair<UUID, GroupCheck>?,
    ): JsonObject {
        val link = profile()
        val status =
            link?.let {
                val latest = live?.takeIf { snapshot -> snapshot.first == it.id }?.second
                when {
                    sql.ownerTelegram(it) == null -> "owner"
                    latest == null -> "unknown"
                    latest.reason != null -> latest.reason
                    it.audience != latest.group -> "audience"
                    else -> prohibited(it.audience.id)
                }
            }
        return buildJsonObject {
            put("local", true)
            put("club", sql.row("SELECT name FROM clubs WHERE id=?", club)?.get("name"))
            put("revision", epoch())
            put("connected", link != null)
            put("reason", status)
            link?.let { put("active", it.audience.display()) }
            put("policies", Json.encodeToJsonElement(link?.policies.orEmpty()))
            put("sources", Json.encodeToJsonElement(SeasonStore(sql, club, session.now).titleSources()))
            put("options", JsonArray(verified.map { (shared, check) -> inspect(shared, check) }))
            put("previous", JsonArray(sql.pendingGroups(club)))
        }
    }
}
