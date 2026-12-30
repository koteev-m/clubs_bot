package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

internal data class TitleTarget(
    val link: TitleLink,
    val owner: Long?,
    val user: Long,
    val telegram: Long,
)

internal data class TitleObservation(
    val target: TitleTarget,
    val group: GroupCheck,
    val member: RegularMember,
) {
    // Removing a signed-off assignment does not require the old audience still
    // to be eligible for a new opt-in. Bot and member must still be verified.
    fun problem(
        row: DbRow?,
        clearing: Boolean = false,
    ): String? {
        val blocked = group.reason?.takeUnless { clearing && it in clearExceptions }
        return when {
            blocked != null -> blocked
            group.group?.id != target.link.audience.id -> "unknown"
            !clearing && group.group != target.link.audience -> "audience"
            member.reason != null -> member.reason
            member.tag != null && member.tag != row?.get("owned") -> "foreign"
            member.tag == null && row?.get("owned") != null && !clearing -> "missing"
            else -> null
        }
    }
}

private val clearExceptions = setOf("owner", "channel")
internal val uncertainStates = setOf("UNKNOWN", "FOREIGN")
internal val appliedStates = setOf("SHOWN", "HIDDEN")

internal class CommunityGuest(
    private val session: GuestCabinetSession,
) {
    private val sql = session.sql
    private val club = session.clubId
    private val user = session.userId
    private val now get() = session.now

    private fun target(): TitleTarget? =
        sql.linkFor(club)?.let { TitleTarget(it, sql.ownerTelegram(it), user, session.session.actor.telegramUserId) }

    fun observableTarget(): TitleTarget? = target()?.takeUnless { sql.staffAudience(it.link.audience) }

    private fun reason(
        target: TitleTarget,
        row: DbRow?,
        live: TitleObservation?,
    ): String? =
        when {
            target.owner == null -> "owner"
            sql.staffAudience(target.link.audience) -> "staff"
            priorPending(target) -> "previous"
            live?.target != target -> "unknown"
            row?.get("state") in uncertainStates -> row?.get("state")?.lowercase()
            row != null && row["state"] !in appliedStates -> "pending"
            else -> live.problem(row)
        }

    private fun priorPending(target: TitleTarget) =
        sql.row(
            "SELECT 1 FROM season_title_consents t JOIN season_community_links l ON l.link_id=t.link_id " +
                "WHERE t.user_id=? AND l.group_id=? AND l.link_id<>? AND l.realm='LOCAL' AND t.state<>'HIDDEN' LIMIT 1",
            user,
            target.link.audience.id,
            target.link.id,
        ) != null

    fun view(live: TitleObservation?): JsonObject {
        val current = target()
        val row = current?.let { sql.consent(it.link.id, user) }
        val subject = current?.let { sql.titleSubject(it.link, user) }
        val restriction = current?.let { reason(it, row, live) }
        val options =
            if (restriction == null && subject != null) {
                TitleEligibility(SeasonStore(sql, club, now), subject, now).options()
            } else {
                emptyList()
            }
        return buildJsonObject {
            put("local", true)
            put("reason", restriction)
            put("club", session.club["name"])
            put("zone", session.timezone)
            put("now", now.toString())
            put("name", session.session.actor.displayName)
            current?.let {
                put("group", it.link.audience.display())
                put("link", it.link.id.toString())
            }
            put("revision", subject?.revision ?: 0L)
            put("offers", Json.encodeToJsonElement(options))
            put("previous", JsonArray(sql.pendingGroups(club, user)))
            put("wanted", row?.active("wanted") == true)
            put("state", row?.get("state") ?: "HIDDEN")
            put("lastReason", row?.get("reason"))
            put("confirmed", row?.get("last_confirmed_title"))
            put("confirmedAt", row?.get("last_confirmed_at")?.let { row.instant("last_confirmed_at").toString() })
            if (row != null && row["state"] != "HIDDEN") {
                put("title", row["title"])
                put("until", row.instant("valid_until").toString())
            }
        }
    }

    fun command(
        input: TitleChoice,
        live: TitleObservation?,
    ): Boolean {
        val key = titleKey(user, club, input.requestId, input)
        if (sql.replayed(key)) return false
        val link =
            input.link
                .toUuid()
                ?.let(sql::titleLink)
                ?.takeIf { it.club == club } ?: fail("not_found")
        val subject = sql.titleSubject(link, user)
        val row = sql.consent(link.id, user)
        val initialHide = input.action == "hide" && row == null
        when (input.action) {
            "hide" -> {
                // A withdrawal can arrive before the first approval from another bot.
                if (row != null) withdraw(subject, row)
            }
            "show" -> {
                val current = target() ?: fail("version_conflict")
                if (current.link != link || subject.revision != input.revision || reason(current, row, live) != null) {
                    fail("version_conflict")
                }
                val offer =
                    TitleEligibility(SeasonStore(sql, club, now), subject, now)
                        .options()
                        .singleOrNull { it.id == input.offer } ?: fail("version_conflict")
                save(subject, offer, row)
            }
            else -> fail("validation_error")
        }
        val saved = if (initialHide) subject.copy(revision = subject.revision + 1) else sql.titleSubject(link, user)
        sql.titleEvent(saved, input.action, now, key)
        return !initialHide
    }

    private fun withdraw(
        subject: TitleSubject,
        row: DbRow,
    ) {
        if (row.active("wanted")) {
            sql.withdrawTitle(subject, "revoked", now)
        } else {
            sql.update(
                "UPDATE season_title_consents SET revision=revision+1 WHERE link_id=? AND user_id=?",
                subject.link.id,
                user,
            )
        }
    }

    private fun save(
        subject: TitleSubject,
        offer: TitleOffer,
        row: DbRow?,
    ) {
        val end = java.time.Instant.parse(offer.until)
        if (row == null) {
            sql.update(
                "INSERT INTO season_title_consents(link_id,user_id,revision,wanted," +
                    "award_key,qualification,title,approved_at,tracking_since," +
                    "valid_until,state,reason,changed_at) VALUES(?,?,?,TRUE,?,?,?,?,?,?,'PENDING','approved',?)",
                subject.link.id,
                user,
                subject.revision + 1,
                offer.awardKey,
                offer.qualification,
                offer.title,
                now,
                now,
                end,
                now,
            )
        } else {
            val renewal = row.active("wanted") && row["title"] == offer.title
            if (renewal && (!offer.renewable || end <= row.instant("valid_until"))) {
                fail("version_conflict")
            }
            sql.update(
                "UPDATE season_title_consents SET revision=revision+1,wanted=TRUE," +
                    "award_key=?,qualification=?,title=?,approved_at=?,tracking_since=?," +
                    "valid_until=?,state='PENDING',reason='approved',changed_at=? WHERE link_id=? AND user_id=?",
                offer.awardKey,
                offer.qualification,
                offer.title,
                now,
                // Renewing the same continuous display does not erase an earlier outside edit.
                if (row.active("wanted")) row.instant("tracking_since") else now,
                end,
                now,
                subject.link.id,
                user,
            )
        }
    }
}
