package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable

/** Exact server-side rollout scope. A scope alone never publishes a bot or a club. */
data class ClubBotRelease(
    val manager: Long,
    val client: Long,
    val club: Long,
    val bot: Long,
) {
    init {
        require(listOf(manager, client, club, bot).all { it > 0 } && manager != bot)
    }

    internal fun matches(r: ClubBotRecord) = r.client == client && r.club == club && r.bot == bot
}

/** A monitored Start is not a publication. A heartbeat is never a new ownership assertion. */
@Serializable
data class ClubBotContinuity(
    val monitoredAt: Long,
    val requestedAt: Long = 0,
    val openedAt: Long = 0,
)

private const val MONITOR_GAP = 300L

internal fun ClubBotRecord.controlValid(now: Long): Boolean {
    val monitor = continuity ?: return false
    val observed = monitor.monitoredAt
    val recent = observed in acceptedAt..now && now - observed < MONITOR_GAP
    val startedHere = started && tokenTag.isNotEmpty() && proofAt in 1..acceptedAt
    val requested = visited && monitor.requestedAt in acceptedAt until proofUntil && monitor.requestedAt <= now
    val opened = monitor.openedAt in monitor.requestedAt until proofUntil && monitor.openedAt <= now
    val validPhase =
        when (phase) {
            "CHECK" -> monitor.requestedAt == 0L && monitor.openedAt == 0L
            "PUBLISHING" -> requested && monitor.openedAt == 0L
            "PUBLIC" -> requested && opened && observed >= monitor.requestedAt
            else -> false
        }
    return recent && startedHere && validPhase
}
