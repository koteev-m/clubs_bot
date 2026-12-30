package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Clock
import java.time.Instant

/** The installation is resolved by signed middleware, never by the request body. */
interface SeasonSharing {
    fun supports(connection: String): Boolean

    /** Map the fixed art key to a cached photo for this bot only. No message delivery here. */
    suspend fun prepare(request: SeasonShareRequest): SeasonPrepared?
}

data class SeasonShareRequest(
    val connection: String,
    val userId: Long,
    val art: String,
    val caption: String,
)

data class SeasonPrepared(
    val id: String,
    val expires: Instant,
)

internal fun SeasonView.shareRequest(
    actor: OnboardingActor,
    key: String,
    now: Instant,
): SeasonShareRequest {
    val award = awards.singleOrNull { it.key == key } ?: fail("not_found")
    if (award.expires?.let(Instant::parse)?.let { now >= it } == true) fail("award_expired")
    return SeasonShareRequest(
        actor.connectionKey,
        actor.telegramUserId,
        award.design ?: fail("share_unavailable"),
        award.caption ?: fail("share_unavailable"),
    )
}

private val clubs = mapOf("Полюс" to "pole", "Орбита" to "orbit")
private val prints = setOf("Полярис", "Импульс", "Сияние", "Солнцестояние")
private val titles = mapOf("star" to "Главный тусовщик", "local" to "Свой человек", "dawn" to "На разогреве")

// The cache address is the design AND caption, scoped to the installation.
// Never fall back to user-supplied strings or use the award key as media.
internal fun SeasonAward.withCatalog(clubName: String?): SeasonAward {
    val brand = clubs[clubName] ?: "plain"
    val template = if (reward == "collection") "poster" else art
    val caption =
        when {
            reward == "collection" -> "Сияние"
            reward == "print" -> prints.firstOrNull { it == label } ?: "Моя афиша"
            titles[template] == label -> titles.getValue(template)
            reward == "title" -> "Мой титул"
            reward == "poster" -> "Моя афиша"
            else -> "Мой знак"
        }
    return copy(design = "v2.$brand.$reward.$template.$pattern", caption = caption)
}

class GuestSeasons internal constructor(
    private val sharing: SeasonSharing?,
    private val clock: Clock,
    private val read: suspend (OnboardingActor, Long) -> SeasonView,
) {
    suspend fun passport(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = read(actor, club).payload(clock.instant(), sharing?.supports(actor.connectionKey) == true)

    suspend fun prepareCard(
        actor: OnboardingActor,
        club: Long,
        key: String,
    ): JsonObject {
        val adapter = sharing?.takeIf { it.supports(actor.connectionKey) } ?: fail("share_unavailable")
        val request = read(actor, club).shareRequest(actor, key, clock.instant())
        val message = adapter.prepare(request) ?: fail("share_unavailable")
        val current = clock.instant()
        if (message.id.isBlank() || !message.expires.isAfter(current)) fail("share_expired")
        return buildJsonObject {
            put("id", message.id)
            put("design", request.art)
            put("caption", request.caption)
            put("expires", message.expires.toString())
            put("now", current.toString())
        }
    }
}
