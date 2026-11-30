package com.example.bot

/** An absent Stage value or a malformed explicit override closes guest access. */
internal fun guestAcceptanceAllowlist(
    raw: String?,
    vararg profiles: String?,
): Set<Long>? {
    val stage = profiles.any { it?.trim()?.lowercase() in setOf("stage", "staging") }
    if (raw == null) return if (stage) emptySet() else null
    val ids =
        raw.split(',').map { item ->
            val token = item.trim()
            token.toLongOrNull()?.takeIf { it > 0 && it.toString() == token }
        }
    return if (ids.any { it == null }) emptySet() else ids.filterNotNull().toSet()
}
