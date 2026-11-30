package com.example.bot

import com.example.bot.data.client.onboarding.GuestPublication

internal enum class GuestAccessMode { OPEN, CLOSED }

internal fun guestPublication(
    mode: String?,
    published: String?,
    stageDemo: String?,
    legacyClubId: Long?,
    accounts: String?,
    vararg profiles: String?,
): GuestPublication {
    val stage = profiles.any { it?.trim()?.lowercase() in setOf("stage", "staging") }
    val access =
        when (mode?.trim()?.uppercase()) {
            "OPEN" -> GuestAccessMode.OPEN
            "CLOSED" -> GuestAccessMode.CLOSED
            null -> if (stage || accounts != null) GuestAccessMode.CLOSED else GuestAccessMode.OPEN
            else -> return GuestPublication(emptySet(), emptySet())
        }
    val clubs =
        when {
            stage && access == GuestAccessMode.OPEN -> parseGuestIds(stageDemo.orEmpty())
            stage -> setOfNotNull(legacyClubId)
            published != null -> parseGuestIds(published)
            access == GuestAccessMode.CLOSED -> setOfNotNull(legacyClubId)
            else -> emptySet()
        }
    val allowlist = if (access == GuestAccessMode.CLOSED) parseGuestIds(accounts.orEmpty()) else null
    return GuestPublication(clubs, allowlist)
}

private fun parseGuestIds(raw: String): Set<Long> {
    val ids =
        raw.split(',').map { item ->
            val token = item.trim()
            token.toLongOrNull()?.takeIf { it > 0 && it.toString() == token }
        }
    return if (ids.any { it == null }) emptySet() else ids.filterNotNull().toSet()
}
