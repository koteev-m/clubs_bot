package com.example.bot.telegram

import com.example.bot.data.client.onboarding.SharedClubGroup
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.security.SecureRandom
import java.time.Clock
import java.time.Instant
import java.util.UUID

private const val CHOICE_SECONDS = 600L
private const val CHOICE_LIMIT = 12
private const val PENDING_LIMIT = 256

/**
 * Private guest-group selector for the isolated bot. The surrounding adapter
 * authenticates the Update and the club owner. Neither the Mini App nor a
 * channel post can submit a group ID. A response is a candidate, never a grant.
 * Restarting invalidates temporary choices, not established bindings.
 */
internal class CommunityGroupPicker(
    private val clock: Clock = Clock.systemUTC(),
) {
    private data class Audience(
        val owner: Long,
        val club: Long,
    )

    private data class Invitation(
        val who: Audience,
        val expires: Instant,
    )

    private val random = SecureRandom()
    private val pending = mutableMapOf<Int, Invitation>()
    private val options = mutableMapOf<Audience, List<SharedClubGroup>>()

    private fun expire() {
        val now = clock.instant()
        pending.entries.removeIf { it.value.expires <= now }
        options.entries.removeIf { entry -> entry.value.all { it.validUntil <= now } }
    }

    @Synchronized
    fun button(
        owner: Long,
        club: Long,
    ): JsonObject {
        require(owner > 0 && club > 0)
        expire()
        check(pending.size < PENDING_LIMIT)
        val who = Audience(owner, club)
        pending.entries.removeIf { it.value.who == who }
        var id = random.nextInt()
        while (pending.containsKey(id)) id = random.nextInt()
        pending[id] = Invitation(who, clock.instant().plusSeconds(CHOICE_SECONDS))
        return buildJsonObject {
            put("text", "Выбрать гостевую группу")
            putJsonObject("request_chat") {
                put("request_id", id)
                put("chat_is_channel", false)
                put("bot_is_member", true)
            }
        }
    }

    @Synchronized
    fun receive(update: JsonObject): Boolean {
        expire()
        val message = update["message"] as? JsonObject
        val shared = message?.get("chat_shared") as? JsonObject
        val request = shared?.number("request_id")?.takeIf { it.toInt().toLong() == it }?.toInt()
        val pendingChoice = request?.let(pending::get)
        val id = shared?.number("chat_id")?.takeIf { it < 0 }
        if (message == null || id == null || pendingChoice == null) return false
        val audience = pendingChoice.who
        return verifyOwner(message, audience.owner).also { valid ->
            if (valid) {
                pending.remove(request)
                val choice = SharedClubGroup(UUID.randomUUID().toString(), id, "GUEST", pendingChoice.expires)
                val others = options[audience].orEmpty().filterNot { it.group == id }
                options[audience] = (others + choice).takeLast(CHOICE_LIMIT)
            }
        }
    }

    private fun verifyOwner(
        message: JsonObject,
        owner: Long,
    ): Boolean {
        val chat = message["chat"] as? JsonObject
        val from = message["from"] as? JsonObject
        return chat != null &&
            from != null &&
            "forward_origin" !in message &&
            "sender_chat" !in message &&
            chat["type"] == JsonPrimitive("private") &&
            chat.number("id") == owner &&
            from["is_bot"] == JsonPrimitive(false) &&
            from.number("id") == owner
    }

    @Synchronized
    fun selections(
        owner: Long,
        club: Long,
    ): List<SharedClubGroup> {
        expire()
        return options[Audience(owner, club)].orEmpty().filter { it.validUntil > clock.instant() }
    }

    private fun JsonObject.number(field: String) =
        (get(field) as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
}
