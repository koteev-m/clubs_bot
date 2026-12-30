package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Duration

internal val endingSoon = Duration.ofDays(1)

/** Local delivery is terminal. This adapter has no transport, bot secret or retry queue.
 * One club-scoped inbox for both entrances; all opt-ins default to false. */
internal class RewardInbox(
    private val ledger: RewardLedger,
) {
    private val sql get() = ledger.sql
    private val club get() = ledger.club
    private val now get() = ledger.now

    private fun preference(user: Long) =
        sql.row(
            "SELECT * FROM reward_preferences WHERE club_id=? AND user_id=?",
            club,
            user,
        )

    fun preferences(user: Long): JsonObject {
        val saved = preference(user)
        return buildJsonObject {
            put("revision", saved?.long("revision") ?: 0L)
            put("earned", saved?.active("earned") == true)
            put("ending", saved?.active("ending") == true)
        }
    }

    fun settings(
        user: Long,
        input: RewardAction,
    ): JsonObject {
        val old = preference(user)
        if ((old?.long("revision") ?: 0L) != input.revision) fail("version_conflict")
        // A change to the expiry reminder must not discard an earned notice waiting for quiet hours to end.
        val earnedSince = if (old != null && old.active("earned") == input.earned) old.instant("earned_since") else now
        val statement =
            if (old == null) {
                "INSERT INTO reward_preferences(revision,earned,ending,earned_since,updated_at,club_id,user_id) " +
                    "VALUES (?,?,?,?,?,?,?)"
            } else {
                "UPDATE reward_preferences SET revision=?,earned=?,ending=?,earned_since=?,updated_at=? " +
                    "WHERE club_id=? AND user_id=?"
            }
        sql.update(statement, input.revision + 1, input.earned, input.ending, earnedSince, now, club, user)
        refresh()
        return rewardStatus("saved")
    }

    fun messages(user: Long): JsonArray =
        JsonArray(
            sql
                .rows(
                    "SELECT i.right_id,i.kind,i.recorded_at FROM reward_inbox i " +
                        "JOIN reward_rights r ON r.club_id=i.club_id AND r.right_id=i.right_id " +
                        "WHERE i.club_id=? AND r.user_id=? AND i.visible=TRUE AND r.confirmed=TRUE " +
                        "AND r.expires_at>? AND r.state IN ('OPEN','DEFERRED','CHOSEN','RESERVED') " +
                        "ORDER BY i.recorded_at DESC",
                    club,
                    user,
                    now,
                ).map {
                    buildJsonObject {
                        put("id", it["right_id"])
                        put("kind", it["kind"])
                        put("at", it.instant("recorded_at").toString())
                    }
                },
        )

    fun refresh() {
        val preferences =
            sql
                .rows(
                    "SELECT p.*,n.quiet_start,n.quiet_end FROM reward_preferences p " +
                        "LEFT JOIN guest_news_preferences n ON n.club_id=p.club_id " +
                        "AND n.user_id=p.user_id WHERE p.club_id=?",
                    club,
                ).associateBy { it.long("user_id") }
        if (preferences.isEmpty()) return
        val sent =
            sql
                .rows("SELECT * FROM reward_inbox WHERE club_id=?", club)
                .associateBy { it.uuid("right_id") to it["kind"] }
        for (right in ledger.rights.values) {
            val pref = preferences[right.user] ?: continue
            val quiet =
                pref["quiet_start"]?.let {
                    GuestNewsQuiet(it.toInt(), pref.long("quiet_end").toInt()).contains(now, ledger.zone)
                } == true
            for (kind in listOf("earned", "ending")) {
                val previous = sent[right.id to kind]
                val visible = right.state.due && right.confirmed && now < right.expires && pref.active(kind)
                val publish = visible && !quiet && due(right, kind, pref)
                if (previous == null && publish) {
                    sql.update(
                        "INSERT INTO reward_inbox(club_id,right_id,kind,visible,recorded_at) VALUES (?,?,?,TRUE,?)",
                        club,
                        right.id,
                        kind,
                        now,
                    )
                } else if (previous?.active("visible") == true && !visible) {
                    sql.update(
                        "UPDATE reward_inbox SET visible=FALSE WHERE club_id=? AND right_id=? AND kind=?",
                        club,
                        right.id,
                        kind,
                    )
                }
            }
        }
    }

    private fun due(
        right: RewardRight,
        kind: String,
        pref: DbRow,
    ): Boolean =
        if (kind == "earned") {
            right.recorded >= pref.instant("earned_since")
        } else {
            now >= right.expires.minus(endingSoon) && now > right.recorded
        }
}
