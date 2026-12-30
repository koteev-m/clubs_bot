package com.example.bot.telegram

import com.example.bot.data.client.onboarding.ClubGroup
import com.example.bot.data.client.onboarding.GroupCheck
import com.example.bot.data.client.onboarding.LocalTitleGateway
import com.example.bot.data.client.onboarding.MutationReceipt
import com.example.bot.data.client.onboarding.RegularMember
import com.example.bot.data.client.onboarding.SeasonCommunity
import com.example.bot.data.client.onboarding.SharedClubGroup
import com.example.bot.data.client.onboarding.TitleDispatch
import com.example.bot.data.client.onboarding.TitleUpdate
import com.example.bot.data.client.onboarding.validCommunityTitle
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.ExecutionException

private const val LOCAL_TIMEOUT = 3L
private const val GROUP_LABEL_MAX = 128
private val publicName = Regex("[a-zA-Z][a-zA-Z0-9_]{3,31}")

private fun JsonObject.number(name: String) = (get(name) as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull

private fun JsonObject.textValue(name: String) = (get(name) as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.admin() = textValue("status") == "administrator" && get("can_manage_tags") == JsonPrimitive(true)

internal fun editingReason(permissions: JsonObject?): String? {
    val allowed = permissions?.let { if ("can_edit_tag" in it) it["can_edit_tag"] else it["can_pin_messages"] }
    return when (allowed) {
        JsonPrimitive(true) -> "self"
        JsonPrimitive(false) -> null
        else -> "policy"
    }
}

/** Real JSON protocol, deliberately incapable of connecting to a live bot.
 * No configurable host, proxy, real token, redirects, message reads or auto retries. */
internal class LocalCommunityBot(
    port: Int,
    private val bot: Long,
    private val shared: (Long, Long) -> List<SharedClubGroup>,
) : LocalTitleGateway {
    private val base = URI("http://127.0.0.1:$port/bot$bot:LOCAL_ONLY/")
    private val http =
        HttpClient
            .newBuilder()
            .proxy(HttpClient.Builder.NO_PROXY)
            .version(HttpClient.Version.HTTP_1_1)
            .followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(Duration.ofSeconds(LOCAL_TIMEOUT))
            .build()

    override fun selections(
        owner: Long,
        club: Long,
    ) = shared(owner, club)

    private fun request(
        method: String,
        body: JsonObject,
    ) = HttpRequest
        .newBuilder(base.resolve(method))
        .timeout(Duration.ofSeconds(LOCAL_TIMEOUT))
        .header("Content-Type", "application/json")
        .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
        .build()

    private fun response(send: () -> HttpResponse<String>): JsonObject? =
        try {
            val result = send()
            if (result.statusCode() == java.net.HttpURLConnection.HTTP_OK) {
                Json.parseToJsonElement(result.body()) as? JsonObject
            } else {
                null
            }
        } catch (_: IOException) {
            null
        } catch (_: ExecutionException) {
            null
        } catch (_: SerializationException) {
            null
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            null
        }

    private fun read(
        method: String,
        body: JsonObject,
    ): JsonObject? =
        response { http.send(request(method, body), HttpResponse.BodyHandlers.ofString()) }
            ?.takeIf { it["ok"] == JsonPrimitive(true) }
            ?.get("result") as? JsonObject

    private fun chat(id: Long) =
        read("getChat", buildJsonObject { put("chat_id", id) })?.takeIf {
            it.number("id") == id && !it.textValue("title").isNullOrBlank()
        }

    private fun member(
        group: Long,
        user: Long,
    ) = read(
        "getChatMember",
        buildJsonObject {
            put("chat_id", group)
            put("user_id", user)
        },
    )?.takeIf {
        val who = it["user"] as? JsonObject
        who?.number("id") == user && who["is_bot"] == JsonPrimitive(user == bot)
    }

    private fun subscriptions(): Boolean {
        val hook = read("getWebhookInfo", buildJsonObject {}) ?: return false
        val updates = hook["allowed_updates"] as? JsonArray
        return updates != null &&
            !hook.textValue("url").isNullOrBlank() &&
            listOf("chat_member", "my_chat_member").all { JsonPrimitive(it) in updates }
    }

    private fun administration(
        group: Long,
        owner: Long,
        staff: (Long) -> Boolean,
    ): String? {
        if (staff(group)) return "staff"
        val admin = member(group, bot)
        return when {
            admin == null -> "unknown"
            admin.textValue("status") != "administrator" -> "botAbsent"
            !subscriptions() -> "updates"
            !admin.admin() -> "bot"
            owner <= 0 -> "owner"
            staff(group) -> "staff"
            else -> ownerPermission(member(group, owner))
        }
    }

    private fun ownerPermission(manager: JsonObject?): String? =
        when {
            manager == null -> "unknown"
            manager.admin() || manager.textValue("status") == "creator" -> null
            else -> "owner"
        }

    override fun group(
        group: Long,
        owner: Long,
        staff: (Long) -> Boolean,
    ): GroupCheck {
        if (staff(group)) return GroupCheck(null, "staff")
        val target = chat(group)
        return when {
            target == null -> GroupCheck(null, "unknown")
            target.textValue("type") !in setOf("group", "supergroup") || group >= 0 -> GroupCheck(null, "type")
            else -> audience(group, owner, target, staff)
        }
    }

    private fun audience(
        group: Long,
        owner: Long,
        target: JsonObject,
        staff: (Long) -> Boolean,
    ): GroupCheck {
        val linked = target.number("linked_chat_id")
        if (linked != null && staff(linked)) return GroupCheck(null, "staff", linked)
        val channel = linked?.let(::chat)
        val valid =
            "linked_chat_id" !in target ||
                (
                    linked != null &&
                        linked < 0 &&
                        target.textValue("type") == "supergroup" &&
                        channel?.textValue("type") == "channel" &&
                        channel.number("linked_chat_id") == group
                )
        val info =
            ClubGroup(
                group,
                checkNotNull(target.textValue("title")).take(GROUP_LABEL_MAX),
                target.textValue("username")?.takeIf(publicName::matches),
                linked,
                channel?.textValue("title")?.take(GROUP_LABEL_MAX),
            )
        val reserved = { id: Long -> staff(id) || (linked != null && staff(linked)) }
        val reason =
            editingReason(target["permissions"] as? JsonObject) ?: administration(group, owner, reserved)
                ?: if (!valid) "channel" else null
        return if (reason == "staff") GroupCheck(null, reason, linked) else GroupCheck(info, reason)
    }

    override fun participant(
        group: Long,
        user: Long,
    ): RegularMember {
        val person = member(group, user) ?: return RegularMember(null, "unknown")
        val reason =
            when (person.textValue("status")) {
                "member" ->
                    when {
                        "can_edit_tag" in person && person["can_edit_tag"] != JsonPrimitive(false) -> "self"
                        "tag" in person && person.textValue("tag") == null -> "unknown"
                        else -> null
                    }
                "left", "kicked" -> "left"
                "restricted" -> if (person["is_member"] != JsonPrimitive(true)) "left" else "role"
                else -> "role"
            }
        return RegularMember(person.textValue("tag")?.ifEmpty { null }, reason)
    }

    override fun dispatch(
        group: Long,
        user: Long,
        title: String,
        stillAllowed: () -> Boolean,
    ): TitleDispatch? {
        require(group < 0 && user > 0 && user != bot && (title.isEmpty() || validCommunityTitle(title)))
        val payload =
            buildJsonObject {
                put("chat_id", group)
                put("user_id", user)
                put("tag", title)
            }
        val command = request("setChatMemberTag", payload)
        val handler = HttpResponse.BodyHandlers.ofString()
        if (!stillAllowed()) return null
        val pending = http.sendAsync(command, handler)
        return TitleDispatch {
            val reply = response { pending.get() }
            when {
                reply?.get(
                    "ok",
                ) == JsonPrimitive(true) &&
                    reply["result"] == JsonPrimitive(true) -> MutationReceipt.CONFIRMED
                reply?.get("ok") == JsonPrimitive(false) -> MutationReceipt.REFUSED
                else -> MutationReceipt.UNKNOWN
            }
        }
    }

    private data class Origin(
        val group: Long,
        val author: Long,
        val signal: TitleUpdate,
    )

    private fun origin(
        verified: JsonObject,
        event: JsonObject,
    ): Origin? {
        val id = verified.number("update_id")
        val occurred = event.number("date")
        if (id == null || occurred == null || occurred <= 0) return null
        val group = (event["chat"] as? JsonObject)?.number("id")?.takeIf { it < 0 }
        val author = (event["from"] as? JsonObject)?.number("id")
        return if (group != null && author != null) Origin(group, author, TitleUpdate(bot, id, occurred)) else null
    }

    // Input from the trusted test transport only. Never called from a guest or channel-post route.
    suspend fun update(
        verified: JsonObject,
        service: SeasonCommunity,
    ) {
        val update = verified["my_chat_member"] as? JsonObject
        val event = update ?: verified["chat_member"] as? JsonObject ?: JsonObject(emptyMap())
        val (group, author, signal) = origin(verified, event) ?: return
        val participant = event["new_chat_member"] as? JsonObject
        val previous = event["old_chat_member"] as? JsonObject
        if (participant == null || previous == null) return
        val telegram = (participant["user"] as? JsonObject)?.number("id")
        if (telegram != null && (previous["user"] as? JsonObject)?.number("id") == telegram) {
            if (update == null) {
                val membership = previous.textValue("status") != "member" || participant.textValue("status") != "member"
                val external = author != bot && ("tag" in previous || "tag" in participant)
                if (membership || external) service.membershipChanged(group, telegram, external, signal)
            } else if (telegram == bot) {
                if (participant.textValue("status") != "administrator") {
                    service.observationLost(group, signal)
                } else if (!participant.admin()) {
                    service.tagPermissionLost(group, signal)
                }
            }
        }
    }
}
