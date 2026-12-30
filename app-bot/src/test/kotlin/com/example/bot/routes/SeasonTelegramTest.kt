package com.example.bot.routes

import com.example.bot.data.client.onboarding.SeasonShareRequest
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test
import java.time.Instant

class SeasonTelegramTest {
    private class Fake : SeasonBot {
        var cached: String? = "bot-local-photo"
        var response = buildJsonObject { put("ok", false) }
        val calls = mutableListOf<JsonObject>()

        override fun cachedPhoto(
            art: String,
            caption: String,
        ) = cached

        override suspend fun savePreparedInlineMessage(body: JsonObject): JsonObject {
            calls.add(body)
            return response
        }
    }

    @Test
    fun `prepare scopes cached artwork to the authenticated bot and recipient only`() =
        runBlocking {
            val bot = Fake()
            val adapter = SeasonTelegram { if (it == "first")bot else null }
            val request = SeasonShareRequest("first", 71L, "star", "Мой титул")
            assertFalse(adapter.supports("second"))
            assertNull(adapter.prepare(request.copy(connection = "second")))
            bot.cached = null
            assertNull(adapter.prepare(request))
            assertEquals(0, bot.calls.size)
            bot.cached = "media"
            assertNull(adapter.prepare(request))
            bot.response =
                buildJsonObject {
                    put("ok", true)
                    putJsonObject("result") {
                        put("id", "prepared")
                        put("expiration_date", 300L)
                    }
                }
            val receipt = checkNotNull(adapter.prepare(request))
            assertEquals(Instant.ofEpochSecond(300L), receipt.expires)
            val body = bot.calls.last()
            assertEquals("71", body.getValue("user_id").jsonPrimitive.content)
            assertEquals("false", body.getValue("allow_channel_chats").jsonPrimitive.content)
            assertEquals(setOf("id", "type", "photo_file_id"), body.getValue("result").jsonObject.keys)
        }
}
