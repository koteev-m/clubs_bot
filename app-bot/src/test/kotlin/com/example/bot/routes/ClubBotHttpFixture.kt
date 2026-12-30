package com.example.bot.routes

import com.example.bot.booking.a3.BookingState
import com.example.bot.clubs.InMemoryClubsRepository
import com.example.bot.clubs.InMemoryEventsRepository
import com.example.bot.data.client.onboarding.ClubBotRelease
import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestListRegistrationRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.privacy.JdbcLegacyClubAccess
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.layout.InMemoryLayoutRepository
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installPrivateClubContainment
import com.example.bot.telegram.managed.ClubBotTelegram
import com.example.bot.telegram.managed.PilotHttpWire
import com.example.bot.telegram.managed.PilotSecrets
import com.example.bot.telegram.managed.TelegramGuestProof
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.webapp.WebAppInitDataTestHelper
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStopped
import io.mockk.mockk
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.net.InetSocketAddress
import java.net.URI
import java.security.KeyPairGenerator
import java.security.Signature
import java.time.Clock
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import javax.sql.DataSource

// Keep the same /api ancestors as Application.module, including all five platform auth registrations.
private fun Application.installPlatformBookingRoutes(source: DataSource) {
    val layout = InMemoryLayoutRepository(emptyList())
    val events = InMemoryEventsRepository(emptyList())
    val clubs = InMemoryClubsRepository(emptyList())
    val bookings = BookingState(layout, events)
    monitor.subscribe(ApplicationStopped) { bookings.close() }
    installPrivateClubContainment(JdbcLegacyClubAccess(source), bookings::bookingClubId)
    bookingA3Routes(bookings)
    meBookingsRoutes(bookings, events, clubs)
    clubsRoutes(clubs, events)
    layoutRoutes(layout, mockk())
    hallPlanRoutes(mockk())
}

internal class ClubBotHttpFixture(
    val clock: Clock = Clock.systemUTC(),
    private val sharing: com.example.bot.data.client.onboarding.SeasonSharing? = null,
    private val community: com.example.bot.data.client.onboarding.SeasonCommunity? = null,
    private val devices: com.example.bot.data.client.onboarding.SeasonDevices =
        com.example.bot.data.client.onboarding
            .SeasonDevices(),
) : AutoCloseable {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private val signer = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    var manager = 922001L
    var managerPath = "/telegram/club-manager"

    @Volatile var delayRead = false

    @Volatile var release: java.util.concurrent.CountDownLatch? = null

    val webhook = "M".repeat(48)
    var origin = "https://local.invalid"
    val sent = mutableListOf<Pair<Long, JsonObject>>()
    val calls = java.util.concurrent.CopyOnWriteArrayList<String>()
    lateinit var service: ClubBotTelegram
    val fields = ConcurrentHashMap<Long, MutableMap<String, JsonElement>>()
    val secrets = ConcurrentHashMap<Long, String>()
    val hooks = ConcurrentHashMap<Long, String>()
    val photos = ConcurrentHashMap<Long, ByteArray>()
    var failNext = ""
    var failureStatus = 500
    var loseReply = ""
    var failMenuReadback = false
    var staleMenuReads = 0
    var staleMenu: JsonElement? = null
    var rateLimitSeconds = 3

    @Volatile var beforeMenuRead: (() -> Unit)? = null
    var limit = ""
    var transform = false
    var rotate = 0
    var subscriptions = true
    var messages = true
    var childBacklog = 0
    var childError = 0L
    var syncError = 0L
    var managerError = 0L
    var backlog = 0

    init {
        server.createContext("/") { exchange ->
            exchange.use {
                runCatching { serve(it) }.getOrElse { failure ->
                    check(failure !is InterruptedException)
                    error("fixture protocol error")
                }
            }
        }
        server.start()
    }

    fun token(bot: Long) = "$bot:synthetic_only_$rotate"

    fun handle(bot: Long) = "River${bot}Bot"

    fun observation(
        update: Long,
        user: Long,
        bot: Long,
    ): JsonObject {
        val raw = observed(update, user, bot)
        val signal = raw.getValue("managed_bot").jsonObject
        val actor = JsonObject(signal.getValue("bot").jsonObject + ("username" to JsonPrimitive(handle(bot))))
        return JsonObject(raw + ("managed_bot" to JsonObject(signal + ("bot" to actor))))
    }

    fun entry(bot: Long) = hooks.getValue(bot).substringAfterLast('/')

    fun install(
        app: Application,
        source: DataSource,
        platform: TrustedBotConnection,
        clubs: Set<Long>,
        publicationApproved: Boolean = true,
        releases: Set<ClubBotRelease> = emptySet(),
    ): ClubBotTelegram {
        val publication = GuestPublication(clubs)
        val authority = GuestProgramAuthority(source, clock)
        val store =
            ClubBotStore(
                source,
                manager,
                TEST_BOT_TOKEN.substringBefore(':').toLong(),
                clubs,
                publication,
                clock,
                proofSeconds = 3600,
                publicationApproved = publicationApproved && releases.isEmpty(),
                releases = releases,
            )
        val config =
            checkNotNull(
                PilotSecrets.parse(
                    buildJsonObject {
                        put("managerToken", token(manager))
                        put("managerWebhookSecret", webhook)
                        put("childWebhookKey", "W".repeat(48))
                        put("generation", "local_only")
                    },
                ),
            )
        val telegram =
            ClubBotTelegram(
                store,
                config,
                PilotHttpWire(URI("http://127.0.0.1:${server.address.port}")),
                "RiverManagerBot",
                origin,
                clock,
                { true },
                TelegramGuestProof(signer.public),
            )
        val cabinet =
            GuestCabinetRepository(
                source,
                null,
                clock,
                PhoneCipher("disposable managed browser fixture"),
                sharing = sharing,
                devices = devices,
                community = community,
                publication = publication,
            )
        val db =
            org.jetbrains.exposed.sql.Database
                .connect(source)
        val assets =
            com.example.bot.data.music
                .MusicAssetRepositoryImpl(db)
        val music =
            com.example.bot.data.music.GuestMusicRepository(
                source,
                null,
                authority,
                clock,
                publication = publication,
            )
        val news = GuestClubNews(source, publication, clock)
        app.guestClubNewsRoutes(news) { TEST_BOT_TOKEN }
        app.guestMusicRoutes(music, assets, requireGuestAccess = cabinet::requireGuestAccess) { TEST_BOT_TOKEN }
        app.clubBotRoutes(
            platform,
            telegram,
            cabinet,
            GuestInvitationRepository(source, authority, clock),
            GuestListRegistrationRepository(source, clock),
            news,
            music,
            assets,
        )
        app.installPlatformBookingRoutes(source)
        for (club in clubs) {
            val repo =
                com.example.bot.data.support
                    .SupportRepository(db, publishedClubId = club)
            app.clubBotSupport(
                cabinet,
                club,
                com.example.bot.data.support
                    .SupportServiceImpl(repo),
                com.example.bot.data.security
                    .ExposedUserRepository(db),
            )
        }
        service = telegram
        return telegram
    }

    fun sign(
        bot: Long,
        user: Long,
        hmacOnly: Boolean = false,
        proofBot: Long = bot,
    ): String {
        val fields =
            sortedMapOf(
                "auth_date" to clock.instant().epochSecond.toString(),
                "user" to WebAppInitDataTestHelper.encodeUser(user),
            )
        val message = "$proofBot:WebAppData\n" + fields.entries.joinToString("\n") { "${it.key}=${it.value}" }
        val signature =
            Signature.getInstance("Ed25519").run {
                initSign(signer.private)
                update(message.toByteArray())
                Base64.getUrlEncoder().withoutPadding().encodeToString(sign())
            }
        if (!hmacOnly) fields["signature"] = signature
        return WebAppInitDataTestHelper.createInitData(token(bot), fields)
    }

    private fun serve(exchange: HttpExchange) {
        val path = exchange.requestURI.path
        val id = path.substringAfter("/bot").substringBefore(':').toLong()
        if (path.startsWith("/file/")) {
            val bytes = photos.getValue(id)
            exchange.responseHeaders.add("Content-Type", "image/jpeg")
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.write(bytes)
            return
        }
        val method = path.substringAfterLast('/')
        val bytes = exchange.requestBody.readBytes()
        val body =
            if (method ==
                "setMyProfilePhoto"
            ) {
                JsonObject(emptyMap())
            } else {
                Json.parseToJsonElement(bytes.decodeToString()).jsonObject
            }
        val target = if (id == manager) body["user_id"]?.jsonPrimitive?.content?.toLong() ?: manager else id
        val data = fields.computeIfAbsent(target) { ConcurrentHashMap() }
        calls += method
        if (method == "getManagedBotToken") release?.await(4, java.util.concurrent.TimeUnit.SECONDS)
        if (delayRead && method == "getManagedBotToken") Thread.sleep(180)
        if (method == "getChatMenuButton") beforeMenuRead?.invoke()
        val limited = method == limit
        val failed = limited || method == failNext
        if (failed) {
            limit = ""
            failNext = ""
        }
        val result =
            if (failed) {
                JsonPrimitive(false)
            } else {
                when (method) {
                    "sendMessage" -> {
                        sent.add(id to body)
                        buildJsonObject { put("message_id", 123) }
                    }
                    "getManagedBotToken" -> JsonPrimitive(token(target))
                    "replaceManagedBotToken" -> {
                        rotate++
                        JsonPrimitive(token(target))
                    }
                    "getMe" ->
                        buildJsonObject {
                            put("id", id)
                            put("is_bot", true)
                            put("username", if (id == manager) "RiverManagerBot" else handle(id))
                            if (id == manager) put("can_manage_bots", true)
                        }
                    "getManagedBotAccessSettings" ->
                        buildJsonObject {
                            put("is_access_restricted", data["restricted"] ?: JsonPrimitive(false))
                            put("added_users", JsonArray(emptyList()))
                        }
                    "setManagedBotAccessSettings" -> {
                        data["restricted"] = body.getValue("is_access_restricted")
                        JsonPrimitive(true)
                    }
                    "getWebhookInfo" ->
                        buildJsonObject {
                            put("url", if (id == manager) "$origin$managerPath" else hooks[id].orEmpty())
                            put("pending_update_count", if (id == manager) backlog else childBacklog)
                            if (id != manager && childError > 0) put("last_error_date", childError)
                            if (id == manager && subscriptions) {
                                put("allowed_updates", JsonArray(listOf(JsonPrimitive("managed_bot"))))
                            }
                            if (id != manager && messages) {
                                put("allowed_updates", JsonArray(listOf(JsonPrimitive("message"))))
                            }
                            if (syncError > 0 && id == manager) put("last_synchronization_error_date", syncError)
                            if (managerError > 0 && id == manager) put("last_error_date", managerError)
                        }
                    "setWebhook" -> {
                        hooks[id] = body.getValue("url").jsonPrimitive.content
                        secrets[id] = body.getValue("secret_token").jsonPrimitive.content
                        JsonPrimitive(true)
                    }
                    "getChatMenuButton" -> {
                        if (staleMenuReads > 0 && "menu_button" in data) {
                            staleMenuReads--
                            staleMenu ?: buildJsonObject { put("type", "default") }
                        } else {
                            data["menu_button"] ?: buildJsonObject { put("type", "default") }
                        }
                    }
                    "getFile" -> buildJsonObject { put("file_path", "photos/avatar.jpg") }
                    "setMyProfilePhoto" -> {
                        val image =
                            bytes
                                .toString(
                                    Charsets.ISO_8859_1,
                                ).substringAfter("Content-Type: image/jpeg\r\n\r\n")
                                .substringBeforeLast("\r\n--pilot-")
                        require(image.isNotEmpty() && image.length < bytes.size)
                        photos[id] =
                            image.toByteArray(Charsets.ISO_8859_1) + if (transform) byteArrayOf(1) else byteArrayOf()
                        JsonPrimitive(true)
                    }
                    "getUserProfilePhotos" ->
                        buildJsonObject {
                            val photo = buildJsonObject { put("file_id", "remote_photo") }
                            put(
                                "photos",
                                JsonArray(
                                    if (photos[id] ==
                                        null
                                    ) {
                                        emptyList()
                                    } else {
                                        listOf(JsonArray(listOf(photo)))
                                    },
                                ),
                            )
                        }
                    "setChatMenuButton", "setMyName", "setMyDescription", "setMyShortDescription" -> {
                        data.putAll(body)
                        if (method == "setChatMenuButton" && failMenuReadback) {
                            failMenuReadback = false
                            failNext = "getChatMenuButton"
                        }
                        JsonPrimitive(true)
                    }
                    "getMyName", "getMyDescription", "getMyShortDescription" ->
                        buildJsonObject {
                            for (key in listOf("name", "description", "short_description")) {
                                put(
                                    key,
                                    data[key] ?: JsonPrimitive(""),
                                )
                            }
                        }
                    else -> error("Unexpected method")
                }
            }
        if (method == loseReply) {
            loseReply = ""
            return
        }
        val status =
            if (limited) {
                429
            } else if (failed) {
                failureStatus
            } else {
                200
            }
        val response =
            buildJsonObject {
                put("ok", !failed)
                if (failed) put("error_code", status) else put("result", result)
                if (limited) put("parameters", buildJsonObject { put("retry_after", rateLimitSeconds) })
            }.toString().toByteArray()
        exchange.responseHeaders.add("Content-Type", "application/json")
        exchange.sendResponseHeaders(status, response.size.toLong())
        exchange.responseBody.write(response)
    }

    override fun close() = server.stop(0)
}
