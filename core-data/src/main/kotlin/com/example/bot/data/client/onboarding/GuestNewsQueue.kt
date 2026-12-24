package com.example.bot.data.client.onboarding

import java.time.Instant
import java.time.ZoneId
import java.util.UUID

data class GuestNewsSend(
    val id: Long,
    val clubId: Long,
    val chat: Long,
    val text: String,
    val topic: GuestNewsTopic,
    val startParam: String,
    val attempt: Int,
    val validUntil: Instant,
    val zone: ZoneId,
    val claimId: UUID,
)

data class GuestNewsClaim(
    val id: Long,
    val token: UUID,
)

data class GuestNewsQuiet(
    val start: Int,
    val end: Int,
) {
    internal fun contains(
        now: Instant,
        zone: ZoneId,
    ): Boolean {
        val local = now.atZone(zone)
        val minute = local.hour * MINUTES_PER_HOUR + local.minute
        return if (start < end) minute in start until end else minute >= start || minute < end
    }
}

enum class GuestNewsOutcome { SENT, FAILED, UNKNOWN, RETRY }

class GuestNewsQueue internal constructor(
    private val news: GuestClubNews,
) {
    suspend fun claim(cutoff: Instant): GuestNewsClaim? {
        news.transaction { recoverNews(cutoff) }
        return news.transaction {
            val gate = pacing()
            val eligible = DeliveryStream.NEWS.eligible()
            if (gate > now ||
                sql.row(
                    "SELECT id FROM guest_news_deliveries WHERE status IN ('PREPARING','SENDING') " +
                        "AND $eligible LIMIT 1",
                    cutoff,
                ) != null
            ) {
                return@transaction null
            }
            val row =
                sql.row(
                    "SELECT id FROM guest_news_deliveries WHERE status='QUEUED' AND available_at<=? " +
                        "AND $eligible ORDER BY available_at,id LIMIT 1",
                    now,
                    cutoff,
                ) ?: return@transaction null
            if (!DeliveryStream.NEWS.admitted(sql, row.long("id"))) return@transaction null
            val claim = GuestNewsClaim(row.long("id"), UUID.randomUUID())
            sql.update(
                "UPDATE guest_news_deliveries SET status='PREPARING',claim_id=?,started_at=? WHERE id=?",
                claim.token,
                now,
                claim.id,
            )
            claim
        }
    }

    suspend fun begin(claim: GuestNewsClaim): GuestNewsSend? =
        news.transaction {
            pacing()
            val row =
                sql.row(
                    "SELECT d.id,d.club_id,d.user_id,d.attempts,d.consent_version,d.started_at,d.claim_id," +
                        "c.client_id,c.author_id," +
                        "c.topic,c.material_id,c.fingerprint,c.confirmed_at,u.telegram_user_id " +
                        "FROM guest_news_deliveries d " +
                        "JOIN guest_news_campaigns c ON c.id=d.campaign_id AND c.club_id=d.club_id " +
                        "JOIN users u ON u.id=d.user_id WHERE d.id=? AND d.status='PREPARING' AND d.claim_id=?",
                    claim.id,
                    claim.token,
                ) ?: return@transaction null
            prepare(row)
        }

    suspend fun canStart(send: GuestNewsSend): Boolean =
        news.transaction {
            val newsGate = pacing()
            val candidate =
                sql.row(
                    "SELECT d.user_id,d.consent_version,c.topic,c.client_id,c.author_id," +
                        "c.material_id,c.fingerprint,c.confirmed_at " +
                        "FROM guest_news_deliveries d " +
                        "JOIN guest_news_campaigns c ON c.id=d.campaign_id AND c.club_id=d.club_id " +
                        "WHERE d.id=? AND d.club_id=? AND d.status='PREPARING' AND d.claim_id=?",
                    send.id,
                    send.clubId,
                    send.claimId,
                ) ?: return@transaction false
            val club = club(send.clubId, lock = true)
            val topic = GuestNewsTopic.valueOf(checkNotNull(candidate["topic"]))
            val pref = preference(send.clubId, candidate.long("user_id"), lock = true)
            // The publication, assignment and address must still be current after any lock wait.
            if (!DeliveryStream.NEWS.lockRow(sql, send.id)) return@transaction false
            val gate = finalPacing(newsGate)
            if (!DeliveryStream.NEWS.admittedLocked(sql, send.id)) return@transaction false
            val recipient = sql.row("SELECT telegram_user_id FROM users WHERE id=?", candidate.long("user_id"))
            val currentChat = recipient?.get("telegram_user_id")?.toLongOrNull()
            val sameRecipient = currentChat == send.chat && acceptsTelegram(send.chat)
            val current = club != null && currentCampaign(candidate, club, topic)
            val subscribed = sameRecipient && consented(pref, topic, candidate.long("consent_version"))
            if (!current || !subscribed || candidate.instant("confirmed_at").plusSeconds(CAMPAIGN_SECONDS) <= now) {
                skip(send.id)
                return@transaction false
            }
            val zone = clubNewsZone(checkNotNull(club)["timezone"])
            val checkedAt = now
            val isQuiet = zone != null && quietHours(checkNotNull(pref))?.contains(checkedAt, zone) == true
            val inWindow = gate <= checkedAt && checkedAt < send.validUntil
            if (zone == send.zone && inWindow && !isQuiet) {
                return@transaction startTransport(send, checkedAt)
            }
            sql.update(
                "UPDATE guest_news_deliveries SET status='QUEUED',claim_id=NULL,available_at=?,defer_reason=? " +
                    "WHERE id=? AND status='PREPARING' AND claim_id=?",
                maxOf(gate, checkedAt.plusSeconds(RECHECK_SECONDS)),
                ZONE_UNAVAILABLE.takeIf { zone == null },
                send.id,
                send.claimId,
            )
            false
        }

    suspend fun finish(
        notice: GuestNewsSend,
        outcome: GuestNewsOutcome,
        messageId: Int? = null,
        retrySeconds: Long = 0,
        throttleBot: Boolean = false,
    ) {
        news.transaction {
            val gate = pacing()
            val retry = outcome == GuestNewsOutcome.RETRY && notice.attempt < MAX_ATTEMPTS
            val next = now.plusSeconds(retrySeconds.coerceAtLeast(0))
            val status =
                when {
                    retry -> "QUEUED"
                    outcome == GuestNewsOutcome.RETRY -> "FAILED"
                    else -> outcome.name
                }
            check((status == "SENT") == (messageId != null && messageId > 0))
            val changed =
                sql.update(
                    "UPDATE guest_news_deliveries SET status=?,claim_id=NULL,available_at=?,telegram_message_id=?," +
                        "sent_at=? WHERE id=? AND status='SENDING' AND claim_id=?",
                    status,
                    next,
                    messageId,
                    now.takeIf { status == "SENT" },
                    notice.id,
                    notice.claimId,
                )
            if (changed == 1 && throttleBot) setPacing(maxOf(gate, next))
        }
    }
}

private fun GuestNewsSession.recoverNews(cutoff: Instant) {
    pacing()
    val gate = DeliveryStream.NEWS
    val expired = now.minusSeconds(LEASE_SECONDS)
    gate.recover(sql, cutoff, "status='SENDING' AND started_at<=?", expired) { id ->
        sql.update(
            "UPDATE guest_news_deliveries SET status='UNKNOWN',available_at=?,claim_id=NULL WHERE id=?",
            now,
            id,
        )
    }
    gate.recover(sql, cutoff, "status='PREPARING' AND started_at<=?", expired) { id ->
        sql.update("UPDATE guest_news_deliveries SET status='QUEUED',claim_id=NULL WHERE id=?", id)
    }
    val old = "status='QUEUED' AND campaign_id IN (SELECT id FROM guest_news_campaigns WHERE confirmed_at<=?)"
    gate.recover(sql, cutoff, old, now.minusSeconds(CAMPAIGN_SECONDS)) { id -> skip(id) }
}

private fun GuestNewsSession.prepare(row: DbRow): GuestNewsSend? {
    val id = row.long("id")
    val clubId = row.long("club_id")
    val user = row.long("user_id")
    val chat = row["telegram_user_id"]?.toLongOrNull()
    val topic = GuestNewsTopic.valueOf(checkNotNull(row["topic"]))
    val deadline = row.instant("started_at").plusSeconds(LEASE_SECONDS)
    val club = club(clubId, lock = true)
    val pref = preference(clubId, user, lock = true)
    val current = row.instant("confirmed_at").plusSeconds(CAMPAIGN_SECONDS) > now
    return when {
        !DeliveryStream.NEWS.admitted(sql, id) -> null
        deadline <= now -> defer(id, now)
        club == null || !current || !eligible(row, club, topic, chat, pref) -> skip(id)
        else -> beginCurrentMaterial(row, club, checkNotNull(chat), topic, quietHours(checkNotNull(pref)))
    }
}

private fun GuestNewsSession.beginCurrentMaterial(
    row: DbRow,
    club: DbRow,
    chat: Long,
    topic: GuestNewsTopic,
    quiet: GuestNewsQuiet?,
): GuestNewsSend? {
    val id = row.long("id")
    val zone = clubNewsZone(club["timezone"]) ?: return defer(id, now.plusSeconds(RECHECK_SECONDS), ZONE_UNAVAILABLE)
    val name = checkNotNull(club["name"])
    val item = currentMaterial(row, club, topic)
    return if (item != null) {
        beginEligible(row, quiet, zone, item, chat, name, topic)
    } else {
        skip(id)
    }
}

private fun GuestNewsSession.currentCampaign(
    row: DbRow,
    club: DbRow,
    topic: GuestNewsTopic,
): Boolean =
    club.long("client_id") == row.long("client_id") &&
        managerAllowed(club, row.long("author_id"), topic) &&
        currentMaterial(row, club, topic) != null

private fun GuestNewsSession.currentMaterial(
    row: DbRow,
    club: DbRow,
    topic: GuestNewsTopic,
): GuestNewsMaterial? =
    content(club)
        .find(topic, checkNotNull(row["material_id"]))
        ?.takeIf { it.fingerprint(checkNotNull(club["name"])) == row["fingerprint"] }

private fun GuestNewsSession.beginEligible(
    row: DbRow,
    quiet: GuestNewsQuiet?,
    zone: ZoneId,
    material: GuestNewsMaterial,
    chat: Long,
    club: String,
    topic: GuestNewsTopic,
): GuestNewsSend? {
    val id = row.long("id")
    val clubId = row.long("club_id")
    val until = availableAfter(clubId, row.long("user_id"))
    val started = now
    if (row.instant("started_at").plusSeconds(LEASE_SECONDS) <= started) return defer(id, started)
    return if (quiet?.contains(started, zone) == true) {
        defer(id, maxOf(until, started.plusSeconds(RECHECK_SECONDS)))
    } else if (until > started) {
        defer(id, until)
    } else {
        val attempt = row.long("attempts").toInt() + 1
        GuestNewsSend(
            id,
            clubId,
            chat,
            material.text(club, topic),
            topic,
            "gc_${clubId}_${topic.route}_${material.id}",
            attempt,
            minOf(started.plusSeconds(START_WINDOW_SECONDS), row.instant("started_at").plusSeconds(LEASE_SECONDS)),
            zone,
            UUID.fromString(checkNotNull(row["claim_id"])),
        )
    }
}

// Only the last admission consumes the attempt and the frequency window.
private fun GuestNewsSession.startTransport(
    send: GuestNewsSend,
    started: Instant,
): Boolean {
    val changed =
        sql.update(
            "UPDATE guest_news_deliveries SET status='SENDING',started_at=?,attempts=attempts+1,defer_reason=NULL " +
                "WHERE id=? AND status='PREPARING' AND claim_id=? AND attempts=?",
            started,
            send.id,
            send.claimId,
            send.attempt - 1,
        )
    if (changed == 1) setPacing(started.plusSeconds(1))
    return changed == 1
}

private fun GuestNewsSession.defer(
    id: Long,
    availableAt: Instant,
    reason: String? = null,
): GuestNewsSend? {
    sql.update(
        "UPDATE guest_news_deliveries SET status='QUEUED',claim_id=NULL,available_at=?,defer_reason=? WHERE id=?",
        availableAt,
        reason,
        id,
    )
    return null
}

private fun GuestNewsSession.skip(id: Long): GuestNewsSend? {
    sql.update("UPDATE guest_news_deliveries SET status='SKIPPED',claim_id=NULL,defer_reason=NULL WHERE id=?", id)
    return null
}

private fun GuestNewsSession.eligible(
    row: DbRow,
    club: DbRow,
    topic: GuestNewsTopic,
    chat: Long?,
    pref: DbRow?,
): Boolean =
    chat != null &&
        acceptsTelegram(chat) &&
        club.long("client_id") == row.long("client_id") &&
        consented(pref, topic, row.long("consent_version")) &&
        managerAllowed(club, row.long("author_id"), topic)

private fun consented(
    pref: DbRow?,
    topic: GuestNewsTopic,
    version: Long,
): Boolean = pref?.get(topic.consent)?.toLong() == version

private fun GuestNewsSession.availableAfter(
    club: Long,
    user: Long,
): Instant =
    sql
        .row(
            // A pre-activation send may have reached Telegram. Leave it untouched but honor the frequency limit.
            "SELECT CASE WHEN status='UNKNOWN' THEN available_at WHEN status='SENDING' THEN started_at " +
                "ELSE sent_at END AS contacted FROM guest_news_deliveries " +
                "WHERE club_id=? AND user_id=? AND status IN ('SENT','UNKNOWN','SENDING') AND started_at IS NOT NULL " +
                "ORDER BY contacted DESC LIMIT 1",
            club,
            user,
        )?.instant("contacted")
        ?.plusSeconds(DAY_SECONDS) ?: now

private fun quietHours(pref: DbRow): GuestNewsQuiet? =
    pref["quiet_start"]?.toInt()?.let { start ->
        GuestNewsQuiet(start, checkNotNull(pref["quiet_end"]).toInt())
    }

internal fun clubNewsZone(value: String?): ZoneId? = value?.takeIf(CLUB_ZONE_IDS::contains)?.let(ZoneId::of)

private val CLUB_ZONE_IDS = ZoneId.getAvailableZoneIds()

private fun GuestNewsSession.pacing(): Instant =
    checkNotNull(
        sql.row("SELECT available_at FROM guest_news_pacing WHERE id=1" + sql.updateLock()),
    ).instant("available_at")

// Another replica records the shared 429 before it can acquire guest_news_pacing to finish its claim.
private fun GuestNewsSession.finalPacing(newsGate: Instant): Instant {
    val shared = checkNotNull(sql.row("SELECT available_at FROM personal_notice_pacing WHERE id=1" + sql.updateLock()))
    return if (shared["available_at"] == null) newsGate else maxOf(newsGate, shared.instant("available_at"))
}

private fun GuestNewsSession.setPacing(at: Instant) {
    sql.update("UPDATE guest_news_pacing SET available_at=? WHERE id=1", at)
}

private const val MINUTES_PER_HOUR = 60
private const val RECHECK_SECONDS = 300L
private const val LEASE_SECONDS = 60L
private const val START_WINDOW_SECONDS = 15L
private const val MAX_ATTEMPTS = 3
private const val DAY_SECONDS = 86_400L
private const val CAMPAIGN_SECONDS = 259_200L
private const val ZONE_UNAVAILABLE = "CLUB_TIMEZONE_UNAVAILABLE"
