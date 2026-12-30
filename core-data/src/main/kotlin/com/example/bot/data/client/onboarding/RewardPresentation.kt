package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.SecureRandom
import java.time.Duration
import java.util.UUID

private val tokenTime = Duration.ofMinutes(2)
private val checkWindow = Duration.ofMinutes(1)
private const val ATTEMPTS = 8
private const val CODE_LENGTH = 12
private val entropy = SecureRandom()
private const val DIGITS = "0123456789"
private val visualPattern = Regex("NC09-[A-Za-z0-9_-]{20,128}")

/** The QR and the manual reference are separate, circulating presentation secrets.
 * Both point at one short-lived row. Replacing or consuming it invalidates both paths. */
internal class RewardPresentation(
    private val ledger: RewardLedger,
) {
    private val sql get() = ledger.sql
    private val club get() = ledger.club
    private val now get() = ledger.now

    fun issue(right: RewardRight): JsonObject {
        if (!ledger.canRelease(right)) fail("reward_hours")
        val deadline = minOf(now.plus(tokenTime), checkNotNull(right.reserved), right.expires)
        ledger.validBefore(deadline, ledger.offers.getValue(right.offer).terms)
        val visual = "NC09-" + randomToken()
        val manual = buildString { repeat(CODE_LENGTH) { append(DIGITS[entropy.nextInt(DIGITS.length)]) } }
        ledger.clearPresentation(right)
        sql.update(
            "INSERT INTO reward_presentations(club_id,right_id,revision,visual_hash," +
                "manual_hash,valid_until) VALUES (?,?,?,?,?,?)",
            club,
            right.id,
            right.revision,
            digest(visual),
            digest(manual),
            deadline,
        )
        return buildJsonObject {
            put("status", "present")
            put("id", right.id.toString())
            put("until", deadline.toString())
            put("now", now.toString())
            put("visual", visual)
            put("manual", manual)
        }
    }

    private fun find(value: String): RewardRight? {
        val field =
            when {
                value.length == CODE_LENGTH && value.all { it in DIGITS } -> "manual_hash"
                visualPattern.matches(value) -> "visual_hash"
                else -> return null
            }
        return active(field, value)
    }

    private fun active(
        field: String,
        value: String,
    ): RewardRight? {
        val row =
            sql.row(
                "SELECT right_id,revision FROM reward_presentations WHERE club_id=? AND $field=? AND valid_until>?",
                club,
                digest(value),
                now,
            ) ?: return null
        return ledger.rights[row.uuid("right_id")]?.takeIf {
            it.revision == row.long("revision") && ledger.canRelease(it)
        }
    }

    fun inspect(
        user: Long,
        value: String,
    ): JsonObject {
        val last = sql.row("SELECT checked_at,attempts FROM reward_checks WHERE club_id=? AND user_id=?", club, user)
        val recent = last?.takeIf { it.instant("checked_at").plus(checkWindow) > now }
        val tries = recent?.long("attempts") ?: 0L
        if (tries >= ATTEMPTS) return rewardStatus("limited")
        val candidate = find(value)?.takeUnless { it.user == user }
        val grant = candidate?.let { ledger.staff.issuer(user, ledger.offers.getValue(it.offer)) }
        val eligible = candidate?.takeIf { grant != null }
        val ticket = eligible?.let { UUID.randomUUID() }
        // Failures also commit and count. Do not expose guest, club or denial details on a miss.
        sql.update("DELETE FROM reward_checks WHERE club_id=? AND user_id=?", club, user)
        sql.update(
            "INSERT INTO reward_checks(club_id,user_id,checked_at,attempts,check_id,checked_grant,right_id,revision) " +
                "VALUES (?,?,?,?,?,?,?,?)",
            club,
            user,
            now,
            if (eligible == null) tries + 1 else 0L,
            ticket,
            grant,
            eligible?.id,
            eligible?.revision,
        )
        return if (eligible == null) {
            rewardStatus("unavailable")
        } else {
            buildJsonObject {
                put("status", "inspect")
                put("check", ticket.toString())
                put("case", ledger.ticket(eligible))
            }
        }
    }

    fun checked(
        user: Long,
        right: RewardRight,
        ticket: String,
    ): UUID {
        val row =
            sql.row(
                "SELECT c.checked_grant,p.valid_until FROM reward_checks c JOIN reward_presentations p " +
                    "ON c.club_id=p.club_id AND c.right_id=p.right_id AND p.revision=c.revision " +
                    "WHERE c.club_id=? AND c.user_id=? AND c.check_id=? AND " +
                    "c.right_id=? AND c.revision=? AND p.valid_until>?",
                club,
                user,
                ticket.rewardUuid(),
                right.id,
                right.revision,
                now,
            ) ?: fail("reward_unavailable")
        ledger.validBefore(row.instant("valid_until"), ledger.offers.getValue(right.offer).terms)
        return row.uuid("checked_grant")
    }
}
