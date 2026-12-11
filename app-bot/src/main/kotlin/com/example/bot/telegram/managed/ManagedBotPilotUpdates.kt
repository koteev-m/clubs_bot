package com.example.bot.telegram.managed

import com.example.bot.data.client.onboarding.ManagedBotPilotSignal
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.time.Instant
import java.util.UUID

/** Bot API fields only. A manager identity and its transport secret are bound by the receiving route. */
internal fun parseManagedBotPilotUpdate(update: JsonObject): ManagedBotPilotSignal? {
    val updateId = update.positive("update_id") ?: return null
    val managed = update["managed_bot"]
    val message = update["message"]
    return when {
        managed != null && message != null -> null
        managed is JsonObject -> parseManagedObservation(updateId, managed)
        message is JsonObject -> parsePrivateMessage(updateId, message)
        else -> null
    }
}

private fun parseManagedObservation(
    updateId: Long,
    managed: JsonObject,
): ManagedBotPilotSignal? {
    val user = managed.user("user", bot = false)
    val candidate = managed.user("bot", bot = true)
    return if (user != null && candidate != null) ManagedBotPilotSignal.Observed(updateId, user, candidate) else null
}

private fun parsePrivateMessage(
    updateId: Long,
    message: JsonObject,
): ManagedBotPilotSignal? {
    val sender = privateSender(message)
    val seconds = message.positive("date")?.takeIf { it <= Instant.MAX.epochSecond }
    if (sender == null || seconds == null) return null
    val date = Instant.ofEpochSecond(seconds)
    val service = message["managed_bot_created"]
    val text = message["text"]
    return when {
        service != null && text != null -> null
        service is JsonObject ->
            service.user("bot", bot = true)?.let { ManagedBotPilotSignal.Created(updateId, sender, it, date) }
        service == null && text is JsonPrimitive && text.isString -> {
            val intent = PILOT_START.matchEntire(text.content)?.groupValues?.get(1)
            intent?.let { ManagedBotPilotSignal.Start(updateId, sender, UUID.fromString(it), date) }
        }
        else -> null
    }
}

private fun privateSender(message: JsonObject): Long? {
    if ("forward_origin" in message || "sender_chat" in message) return null
    val sender = message.user("from", bot = false)
    val chat = message["chat"] as? JsonObject
    return sender?.takeIf { chat != null && chat["type"] == JsonPrimitive("private") && chat.positive("id") == sender }
}

private fun JsonObject.user(
    key: String,
    bot: Boolean,
): Long? {
    val user = this[key] as? JsonObject ?: return null
    return if (user["is_bot"] == JsonPrimitive(bot)) user.positive("id") else null
}

private fun JsonObject.positive(key: String): Long? =
    (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull?.takeIf { it > 0 }

private val PILOT_START = Regex("/start mb_([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})")
