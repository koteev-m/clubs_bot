package com.example.bot.telegram.managed

import com.example.bot.data.client.onboarding.PilotBinding
import com.example.bot.data.client.onboarding.PilotLease
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.net.InetSocketAddress
import java.net.URI
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PilotRealProtocolTest {
    @TempDir lateinit var directory: Path

    @Test
    fun `HTTP probes verify restricted identity and retrieve a matching child token`() =
        runBlocking {
            LocalTelegram { request ->
                when (request.requestURI.path.substringAfterLast('/')) {
                    "getMe" -> {
                        val manager = request.requestURI.path.startsWith("/bot$MANAGER_TOKEN/")
                        if (manager) {
                            request.reply("""{"ok":true,"result":{"id":101,"is_bot":true,"can_manage_bots":true}}""")
                        } else {
                            request.reply(
                                """{"ok":true,"result":{"id":202,"is_bot":true,"username":"fixture_club_bot"}}""",
                            )
                        }
                    }
                    "getManagedBotAccessSettings" -> {
                        assertEquals("""{"user_id":202}""", request.requestBody.readAllBytes().decodeToString())
                        request.reply("""{"ok":true,"result":{"is_access_restricted":true,"added_users":[]}}""")
                    }
                    "getManagedBotToken" -> request.reply("""{"ok":true,"result":"$CHILD_TOKEN"}""")
                    else -> error("Unexpected method")
                }
            }.use { server ->
                val api = ManagedTelegramApi(101, 303, { MANAGER_TOKEN }, PilotHttpWire(server.origin))
                assertEquals("fixture_club_bot", api.verifyCandidate(202))
                assertEquals(CHILD_TOKEN, api.restrictedToken(202))
                assertEquals(2, server.calls.count { it.endsWith("/getManagedBotToken") })
                assertNull(api.verifyCandidate(303))
            }
        }

    @Test
    fun `multipart transmits bytes and file download rejects redirects and unsafe paths`() =
        runBlocking {
            val image = byteArrayOf(5, 4, 3, 2, 1)
            var filePath = "photos/file_3.jpg"
            var uploaded: ByteArray? = null
            var content = ""
            LocalTelegram { request ->
                when (request.requestURI.path.substringAfterLast('/')) {
                    "setMyProfilePhoto" -> {
                        uploaded = request.requestBody.readAllBytes()
                        content = request.requestHeaders.getFirst("Content-Type")
                        request.reply("""{"ok":true,"result":true}""")
                    }
                    "getFile" -> request.reply("""{"ok":true,"result":{"file_path":"$filePath"}}""")
                    "file_3.jpg" -> request.reply(image, "image/jpeg")
                    "file_4.png" -> {
                        request.responseHeaders.add("Location", "/forbidden")
                        request.sendResponseHeaders(302, -1)
                    }
                    else -> error("Unexpected method")
                }
            }.use { server ->
                val wire = PilotHttpWire(server.origin)
                val multipart = PilotAvatarMultipart(image)
                assertIs<PilotTelegramResponse.Reply>(
                    wire.multipart(child(), "setMyProfilePhoto", multipart.contentType, multipart.body),
                )
                assertEquals(multipart.contentType, content)
                assertContentEquals(multipart.body, uploaded)
                assertTrue(checkNotNull(uploaded).decodeToString().contains("attach://avatar"))
                assertContentEquals(image, wire.profilePhoto(child(), "test-file"))
                filePath = "photos/../forbidden"
                assertNull(wire.profilePhoto(child(), "test-file"))
                filePath = "photos/file_4.png"
                assertNull(wire.profilePhoto(child(), "test-file"))
                assertTrue(server.calls.none { it.endsWith("forbidden") })
            }
        }

    @Test
    fun `one uncertain mutation is sent once and only a Telegram denial is rejected`() =
        runBlocking {
            LocalTelegram { request ->
                when (request.requestURI.path.substringAfterLast('/')) {
                    "sendMessage" -> {
                        request.requestBody.readAllBytes()
                        request.sendResponseHeaders(503, -1)
                    }
                    "setWebhook" -> request.reply("""{"ok":false,"error_code":400}""", status = 400)
                    "getMe" -> request.reply("""{"ok":true,"result":[]}""", type = "text/html")
                    else -> error("Unexpected method")
                }
            }.use { server ->
                val wire = PilotHttpWire(server.origin)
                val body = JsonObject(emptyMap())
                assertEquals(PilotTelegramResponse.Unknown, wire.call(child(), "sendMessage", body))
                assertEquals(PilotTelegramResponse.Rejected, wire.call(child(), "setWebhook", body))
                assertEquals(PilotTelegramResponse.Unknown, wire.call(child(), "getMe", body))
                assertEquals(1, server.calls.count { it.endsWith("/sendMessage") })
            }
        }

    @Test
    fun `private credentials are scoped and expired or replaced evidence revokes use`() =
        runBlocking {
            val clock = TestClock()
            val id = UUID.randomUUID()
            val binding = PilotBinding(id, 202, 7)
            val secretFile = privateFile("secrets", secretContents("generation_a"))
            val proofFile = privateFile("proof", proofContents(binding, clock.instant()))
            val proof = PilotFileOwnership(proofFile, 44, "generation_a", clock)
            val lease = PilotLease(id, 202, 1, clock.instant(), assertNotNull(proof.verify(binding)).operatorBinding)
            assertNull(proof.verify(binding.copy(intentVersion = 8)))
            assertNull(PilotFileOwnership(proofFile, 45, "generation_a", clock).verify(binding))
            assertNull(PilotFileOwnership(proofFile, 44, "generation_b", clock).verify(binding))
            var lookups = 0
            val source =
                FilePilotCredentials(secretFile, 101, "local-closed", {
                    lookups++
                    CHILD_TOKEN
                }, clock, leasePermit = proof::permits)
            val original = assertNotNull(source.child(lease))
            assertEquals(original.webhookSecret, assertNotNull(source.child(lease)).webhookSecret)
            assertEquals(1, lookups)
            assertNull(source.child(lease.copy(id = UUID.randomUUID())))
            val rotated = assertNotNull(source.child(lease.copy(epoch = 2)))
            assertNotEquals(original.webhookSecret, rotated.webhookSecret)
            clock.advance(Duration.ofMinutes(5))
            assertNotNull(source.child(lease.copy(epoch = 2)))
            assertEquals(3, lookups)
            clock.advance(Duration.ofMinutes(10))
            assertNull(source.child(lease))
            assertNull(proof.verify(binding))

            rewrite(directory.toRealPath().resolve("secrets"), secretContents("generation_b"))
            assertNull(source.manager(101))
            val configurable = directory.toRealPath().resolve("proof")
            Files.setPosixFilePermissions(configurable, PosixFilePermissions.fromString("rw-------"))
            assertNull(proofFile.read())
        }

    private fun privateFile(
        name: String,
        content: String,
    ): PilotPrivateFile {
        val file = directory.toRealPath().resolve(name)
        rewrite(file, content)
        return PilotPrivateFile(file)
    }
}

internal class LocalTelegram(
    handle: (HttpExchange) -> Unit,
) : AutoCloseable {
    val calls = CopyOnWriteArrayList<String>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    val origin: URI get() = URI.create("http://127.0.0.1:${server.address.port}")

    init {
        server.createContext("/") { exchange ->
            exchange.use {
                calls += exchange.requestURI.path
                handle(exchange)
            }
        }
        server.start()
    }

    override fun close() = server.stop(0)
}

internal fun HttpExchange.reply(
    body: String,
    type: String = "application/json",
    status: Int = 200,
) = reply(body.toByteArray(), type, status)

private fun HttpExchange.reply(
    bytes: ByteArray,
    type: String,
    status: Int = 200,
) {
    responseHeaders.add("Content-Type", type)
    sendResponseHeaders(status, bytes.size.toLong())
    responseBody.write(bytes)
}

private fun rewrite(
    path: Path,
    json: String,
) {
    if (Files.exists(path)) Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rw-------"))
    Files.writeString(path, json)
    Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("r--------"))
}

private fun secretContents(generation: String) =
    buildJsonObject {
        put("managerToken", MANAGER_TOKEN)
        put("managerWebhookSecret", "test_manager_webhook_" + "x".repeat(32))
        put("childWebhookKey", "test_child_hook_" + "x".repeat(32))
        put("databasePassword", "unused_fixture_password")
        put("generation", generation)
    }.toString()

private fun proofContents(
    binding: PilotBinding,
    observed: Instant,
) = buildJsonObject {
    put("intentId", binding.id.toString())
    put("botId", binding.bot.toString())
    put("intentVersion", binding.intentVersion.toString())
    put("ownerTelegramId", "44")
    put("generation", "generation_a")
    put("observedAt", observed.toString())
}.toString()

private class TestClock : Clock() {
    private var at = Instant.parse("2026-12-11T00:00:00Z")

    override fun instant(): Instant = at

    override fun getZone(): ZoneId = ZoneOffset.UTC

    override fun withZone(zone: ZoneId): Clock = fixed(at, zone)

    fun advance(duration: Duration) {
        at = at.plus(duration)
    }
}

private fun child() = PilotSecret(CHILD_TOKEN, "synthetic_fixture_webhook")

private const val MANAGER_TOKEN = "101:manager_fixture_token"
private const val CHILD_TOKEN = "202:child_fixture_token"
