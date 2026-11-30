package com.example.bot.data.client.onboarding

import com.example.bot.data.client.ClientAudience

/** Publication is explicit and independent of operational readiness and staff assignments. */
data class GuestPublication(
    val publishedClubIds: Set<Long>,
    val allowedTelegramIds: Set<Long>? = null,
    val audience: ClientAudience = ClientAudience.Platform,
) {
    val clubIds: Set<Long> =
        when (audience) {
            ClientAudience.Platform -> publishedClubIds
            is ClientAudience.Client -> publishedClubIds intersect audience.allowedClubIds
        }

    val clientId: Long? = (audience as? ClientAudience.Client)?.clientId

    fun accepts(actor: OnboardingActor): Boolean =
        allowedTelegramIds == null || actor.telegramUserId in allowedTelegramIds

    fun allowsClient(clientId: Long): Boolean = this.clientId == null || this.clientId == clientId
}
