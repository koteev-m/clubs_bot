package com.example.bot.routes

import com.example.bot.data.client.onboarding.SeasonPrepared
import com.example.bot.data.client.onboarding.SeasonShareRequest
import com.example.bot.data.client.onboarding.SeasonSharing
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.time.Instant
import java.util.UUID

/** Bot-local cached media only. No transport is installed by default. */
internal interface SeasonBot {
    fun cachedPhoto(
        art: String,
        caption: String,
    ): String?

    suspend fun savePreparedInlineMessage(body: JsonObject): JsonObject
}

internal class SeasonTelegram(
    private val bot: (String) -> SeasonBot?,
) : SeasonSharing {
    override fun supports(connection: String) = bot(connection) != null

    override suspend fun prepare(request: SeasonShareRequest): SeasonPrepared? {
        val active = bot(request.connection)
        val photo = active?.cachedPhoto(request.art, request.caption)?.takeIf { it.isNotBlank() } ?: return null
        val body =
            buildJsonObject {
                put("user_id", request.userId)
                put("allow_user_chats", true)
                put("allow_group_chats", true)
                put("allow_bot_chats", false)
                put("allow_channel_chats", false)
                putJsonObject("result") {
                    put("type", "photo")
                    put("id", UUID.randomUUID().toString())
                    put("photo_file_id", photo)
                }
            }
        val reply = active.savePreparedInlineMessage(body)
        return prepared(reply)
    }

    private fun prepared(reply: JsonObject): SeasonPrepared? {
        val result = reply["result"] as? JsonObject
        val expires = (result?.get("expiration_date") as? JsonPrimitive)?.longOrNull
        val id = (result?.get("id") as? JsonPrimitive)?.takeIf { it.isString }?.content
        return when {
            reply["ok"] != JsonPrimitive(true) || id.isNullOrBlank() -> null
            expires == null || expires !in 1..Instant.MAX.epochSecond -> null
            else -> SeasonPrepared(id, Instant.ofEpochSecond(expires))
        }
    }
}
