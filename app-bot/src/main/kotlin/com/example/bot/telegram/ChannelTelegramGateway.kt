package com.example.bot.telegram

import com.example.bot.data.client.onboarding.ChannelConnections
import com.example.bot.data.client.onboarding.ChannelMessage
import com.example.bot.data.client.onboarding.ChannelResult
import com.example.bot.data.client.onboarding.ChannelTelegram
import com.example.bot.data.client.onboarding.VerifiedChannel
import com.pengrad.telegrambot.model.Update
import io.ktor.client.HttpClient
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.time.Instant

internal suspend fun ChannelConnections.handle(update: Update): Boolean {
    val message = update.message() ?: return false
    val user = message.from()?.id()
    val privateChat =
        message
            .chat()
            ?.type()
            ?.name
            .equals("Private", true)
    val key = startChannel.matchEntire(message.text().orEmpty())?.groupValues?.get(1)
    val request = message.chatShared()?.requestId()
    val chat = message.chatShared()?.chatId()
    return when {
        !privateChat || user == null || message.chat()?.id() != user -> false
        key != null -> {
            start(user, key)
            true
        }
        request != null && chat != null -> {
            shared(user, request, chat)
            true
        }
        else -> false
    }
}

private const val LAST_UNIX_SECOND = 253402300799L // End of year 9999.
private val rejectedCodes =
    setOf(
        HttpStatusCode.BadRequest.value,
        HttpStatusCode.Unauthorized.value,
        HttpStatusCode.Forbidden.value,
        HttpStatusCode.TooManyRequests.value,
    )

private val channelUsername = Regex("[a-zA-Z0-9_]{1,64}")
private val startChannel = Regex("/start cp_([0-9a-f-]{36})")

internal class ChannelTelegramGateway(
    private val client: HttpClient,
    private val endpoint: String,
    private val botId: Long,
) : ChannelTelegram {
    override suspend fun picker(
        owner: Long,
        request: Int,
    ) {
        val button =
            buildJsonObject {
                put("text", "Выбрать канал")
                put(
                    "request_chat",
                    buildJsonObject {
                        put("request_id", request)
                        put("chat_is_channel", true)
                        put("bot_is_member", true)
                        put("user_administrator_rights", postRights)
                    },
                )
            }
        call(
            "sendMessage",
            buildJsonObject {
                put("chat_id", owner)
                put("text", "Выберите канал, где вы и бот можете публиковать. Затем вернитесь в кабинет клуба.")
                put(
                    "reply_markup",
                    buildJsonObject {
                        put("keyboard", rows(button))
                        put("resize_keyboard", true)
                        put("one_time_keyboard", true)
                    },
                )
            },
        )
    }

    override suspend fun verifiedChannel(
        owner: Long,
        chat: Long,
    ): VerifiedChannel? {
        val target = call("getChat", buildJsonObject { put("chat_id", chat) })?.result ?: return null
        val title = target.field("title")?.takeIf { it.isNotBlank() && target.matchesChannel(chat) }
        val username = target["username"] as? JsonPrimitive
        val validAddress =
            "username" !in target || (username?.isString == true && channelUsername.matches(username.content))
        return title
            ?.takeIf { validAddress && canPost(chat, owner) && canPost(chat, botId) }
            ?.let { VerifiedChannel(it, username?.content) }
    }

    private suspend fun canPost(
        chat: Long,
        user: Long,
    ): Boolean {
        val member =
            call(
                "getChatMember",
                buildJsonObject {
                    put("chat_id", chat)
                    put("user_id", user)
                },
            )?.result ?: return false
        val identity = member["user"] as? JsonObject
        val expected = identity?.field("id") == user.toString() && identity["is_bot"] == JsonPrimitive(user == botId)
        return expected &&
            when (member.field("status")) {
                "creator" -> user != botId
                "administrator" -> member["can_post_messages"] == JsonPrimitive(true)
                else -> false
            }
    }

    override suspend fun post(message: ChannelMessage): ChannelResult {
        val button =
            buildJsonObject {
                put("text", "Открыть вечеринку")
                put("url", message.url)
            }
        val fields =
            buildJsonObject {
                put("chat_id", message.chat)
                put(if (message.photo == null) "text" else "caption", message.text)
                put("reply_markup", buildJsonObject { put("inline_keyboard", rows(button)) })
            }
        val response =
            call(if (message.photo == null) "sendMessage" else "sendPhoto", fields, message)
                ?: return ChannelResult.Unknown
        val result = response.result
        val sent = result?.field("message_id")?.toLongOrNull()?.takeIf { it > 0 }
        val date = result?.field("date")?.toLongOrNull()?.takeIf { it in 1..LAST_UNIX_SECOND }
        val chat = result?.get("chat") as? JsonObject
        return when {
            response.rejected -> ChannelResult.Rejected
            sent != null && date != null && chat?.matchesChannel(message.chat) == true ->
                ChannelResult.Sent(sent, Instant.ofEpochSecond(date))
            else -> ChannelResult.Unknown
        }
    }

    // Preparation is scoped to the authenticated sender. Telegram alone chooses the destination.
    suspend fun prepareRegistration(
        sender: Long,
        text: String,
        url: String,
    ): String? {
        val button =
            buildJsonObject {
                put("text", "Записаться")
                put("url", url)
            }
        val article =
            buildJsonObject {
                put("type", "article")
                put(
                    "id",
                    java.util.UUID
                        .randomUUID()
                        .toString(),
                )
                put("title", "Приглашение на вечеринку")
                put("input_message_content", buildJsonObject { put("message_text", text) })
                put("reply_markup", buildJsonObject { put("inline_keyboard", rows(button)) })
            }
        val fields =
            buildJsonObject {
                put("user_id", sender)
                put("result", article)
                put("allow_user_chats", true)
                put("allow_group_chats", true)
            }
        return call("savePreparedInlineMessage", fields)?.result?.field("id")?.takeIf { it.isNotBlank() }
    }

    private data class Reply(
        val result: JsonObject?,
        val rejected: Boolean,
    )

    // Keep token-bearing URLs, raw replies and transport exceptions out of application logs.
    private suspend fun call(
        method: String,
        fields: JsonObject,
        message: ChannelMessage? = null,
    ): Reply? =
        try {
            val photo = message?.photo
            val response =
                client.post("$endpoint/$method") {
                    if (photo == null) {
                        contentType(ContentType.Application.Json)
                        setBody(fields.toString())
                    } else {
                        setBody(
                            MultiPartFormDataContent(
                                formData {
                                    fields.forEach { (key, value) ->
                                        append(
                                            key,
                                            (value as? JsonPrimitive)?.content ?: value.toString(),
                                        )
                                    }
                                    append(
                                        "photo",
                                        photo.bytes,
                                        Headers.build {
                                            append(HttpHeaders.ContentType, photo.contentType)
                                            append(
                                                HttpHeaders.ContentDisposition,
                                                "filename=\"poster.${photo.contentType.substringAfter('/')}\"",
                                            )
                                        },
                                    )
                                },
                            ),
                        )
                    }
                }
            val code = response.status.value
            val body = Json.parseToJsonElement(response.bodyAsText()).jsonObject
            val result =
                (body["result"] as? JsonObject)?.takeIf {
                    code == HttpStatusCode.OK.value &&
                        body["ok"] == JsonPrimitive(true)
                }
            val rejected =
                code in rejectedCodes &&
                    body["ok"] == JsonPrimitive(false) &&
                    body["error_code"] == JsonPrimitive(code) &&
                    "result" !in body
            Reply(result, rejected)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
}

private fun JsonObject.matchesChannel(chat: Long) = field("id") == chat.toString() && field("type") == "channel"

private fun JsonObject.field(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull

private fun rows(button: JsonObject) = JsonArray(listOf(JsonArray(listOf(button))))

private val postRights =
    buildJsonObject {
        put("is_anonymous", false)
        put("can_manage_chat", true)
        put("can_post_messages", true)
        for (right in listOf(
            "delete_messages",
            "manage_video_chats",
            "restrict_members",
            "promote_members",
            "change_info",
            "invite_users",
            "post_stories",
            "edit_stories",
            "delete_stories",
        )) {
            put("can_$right", false)
        }
    }
