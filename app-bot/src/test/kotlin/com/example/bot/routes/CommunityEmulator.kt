package com.example.bot.routes

import com.example.bot.telegram.CommunityGroupPicker
import com.example.bot.telegram.LocalCommunityBot
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.net.InetSocketAddress
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/** Loopback only. A public tag has no compare-and-set or author field in Telegram. */
internal class CommunityEmulator : AutoCloseable {
    data class Write(
        val group: Long,
        val recipient: Long,
        val title: String,
    )

    data class Chat(
        val name: String,
        val type: String = "supergroup",
        val address: String? = null,
        val channel: Long? = null,
        val edit: Boolean? = null,
        val pin: Boolean? = false,
        val manage: Boolean = true,
    )

    private val port = InetSocketAddress("127.0.0.1", 0)
    private val server = HttpServer.create(port, 0)
    private val executor = Executors.newCachedThreadPool()
    val chats = ConcurrentHashMap<Long, Chat>()
    private val picker = CommunityGroupPicker()
    val roles = ConcurrentHashMap<Pair<Long, Long>, String>()
    val tags = ConcurrentHashMap<Pair<Long, Long>, String>()
    val writes = CopyOnWriteArrayList<Write>()
    val reads = CopyOnWriteArrayList<Long>()
    val onWrite = AtomicReference<((Write) -> Unit)?>()
    val onMember = AtomicReference<((Long, Long) -> Unit)?>()
    val next = AtomicReference("ok")

    @Volatile var connected = true

    @Volatile var updates = true

    @Volatile var subscribed = true
    val bot =
        LocalCommunityBot(server.address.port, SIM_BOT) { actor, club ->
            picker.selections(actor, club)
        }

    init {
        server.executor = executor
        server.createContext("/bot$SIM_BOT:LOCAL_ONLY/") { exchange ->
            exchange.use {
                val response = if (connected) dispatch(exchange) else null
                if (response != null) {
                    val bytes =
                        buildJsonObject {
                            put("ok", true)
                            put("result", response)
                        }.toString().encodeToByteArray()
                    exchange.responseHeaders.set("Content-Type", "application/json")
                    exchange.sendResponseHeaders(200, bytes.size.toLong())
                    exchange.responseBody.write(bytes)
                } else {
                    exchange.sendResponseHeaders(503, -1)
                }
            }
        }
        server.start()
    }

    fun share(
        owner: Long,
        club: Long,
        vararg groups: Long,
    ) {
        groups.forEach { id ->
            roles[owner to id] = "creator"
            val key = picker.button(owner, club)
            check(picker.receive(privateChoice(key, owner, id)))
        }
    }

    private fun dispatch(exchange: HttpExchange): JsonElement? {
        check(exchange.requestMethod == "POST" && exchange.remoteAddress.address.isLoopbackAddress)
        val body = Json.parseToJsonElement(exchange.requestBody.readBytes().decodeToString()).jsonObject
        val id = body["chat_id"]?.jsonPrimitive?.long ?: 0
        val user = body["user_id"]?.jsonPrimitive?.long ?: 0
        val method = exchange.requestURI.path.substringAfterLast('/')
        if (method == "getChat" || method == "getChatMember") reads.add(id)
        return when (method) {
            "getChat" -> chats[id]?.let { chat(id, it) }
            "getChatMember" -> chats[id]?.let { member(id, user, it) }
            "getWebhookInfo" ->
                buildJsonObject {
                    put("url", if (subscribed) "https://isolated.invalid" else "")
                    if (updates) {
                        put(
                            "allowed_updates",
                            buildJsonArray {
                                add(JsonPrimitive("my_chat_member"))
                                add(JsonPrimitive("chat_member"))
                            },
                        )
                    }
                }
            "setChatMemberTag" -> {
                check(body.keys == setOf("chat_id", "user_id", "tag"))
                change(Write(id, user, body.getValue("tag").jsonPrimitive.content))
            }
            else -> error("Unexpected Telegram operation")
        }
    }

    private fun chat(
        id: Long,
        group: Chat,
    ) = buildJsonObject {
        put("id", id)
        put("type", group.type)
        put("title", group.name)
        group.address?.let { put("username", it) }
        group.channel?.let { put("linked_chat_id", it) }
        putJsonObject("permissions") {
            group.edit?.let { put("can_edit_tag", it) }
            group.pin?.let { put("can_pin_messages", it) }
        }
    }

    private fun member(
        id: Long,
        user: Long,
        group: Chat,
    ): JsonObject =
        buildJsonObject {
            onMember.get()?.invoke(id, user)
            val role = if (user == SIM_BOT) "administrator" else roles[user to id] ?: "member"
            put("status", role)
            putJsonObject("user") {
                put("id", user)
                put("is_bot", user == SIM_BOT)
            }
            if (role == "restricted") {
                put("is_member", true)
                put("can_edit_tag", true)
            }
            if (role == "administrator") put("can_manage_tags", group.manage)
            tags[user to id]?.let { put("tag", it) }
        }

    private fun change(write: Write): JsonElement? {
        writes.add(write)
        onWrite.getAndSet(null)?.invoke(write)
        val behavior = next.getAndSet("ok")
        if (behavior == "before") return null
        val address = write.recipient to write.group
        if (write.title.isEmpty()) tags.remove(address) else tags[address] = write.title
        return if (behavior == "after") null else JsonPrimitive(true)
    }

    override fun close() {
        server.stop(0)
        executor.shutdownNow()
    }

    companion object {
        const val SIM_BOT = 801181L
    }
}
