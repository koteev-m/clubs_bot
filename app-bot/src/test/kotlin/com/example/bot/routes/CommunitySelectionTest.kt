package com.example.bot.routes

import com.example.bot.telegram.CommunityGroupPicker
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal fun privateChoice(
    key: JsonObject,
    sender: Long,
    group: Long,
    origin: String = "private",
    forwarded: Boolean = false,
) = buildJsonObject {
    putJsonObject("message") {
        putJsonObject("chat") {
            put("id", sender)
            put("type", origin)
        }
        if (forwarded) putJsonObject("forward_origin") { put("type", "channel") }
        putJsonObject("from") {
            put("id", sender)
            put("is_bot", false)
        }
        putJsonObject("chat_shared") {
            put("request_id", key.getValue("request_chat").jsonObject.getValue("request_id"))
            put("chat_id", group)
        }
    }
}

class CommunitySelectionTest {
    @Test
    fun personalReplyCannotBeMovedToAnotherClubOrUsedTwice() {
        val picker = CommunityGroupPicker(Clock.fixed(Instant.EPOCH, ZoneOffset.UTC))
        val owner = 42L
        val button = picker.button(owner, 100)
        assertEquals(
            setOf("request_id", "chat_is_channel", "bot_is_member"),
            button.getValue("request_chat").jsonObject.keys,
        )
        assertFalse(picker.receive(privateChoice(button, owner + 1, -1)))
        assertFalse(picker.receive(privateChoice(button, owner, -1, "group")))
        assertFalse(picker.receive(privateChoice(button, owner, -1, forwarded = true)))
        assertFalse(picker.receive(privateChoice(button, owner, 20)))
        assertTrue(picker.receive(privateChoice(button, owner, -1)))
        assertFalse(picker.receive(privateChoice(button, owner, -2)))
        assertEquals(-1L, picker.selections(owner, 100).single().group)
        assertTrue(picker.selections(owner, 101).isEmpty())
        assertTrue(picker.selections(owner + 1, 100).isEmpty())
    }
}
