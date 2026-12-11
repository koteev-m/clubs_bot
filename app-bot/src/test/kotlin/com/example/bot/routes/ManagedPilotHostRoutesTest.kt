package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.ClientWorkSessions
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.plugins.installRequestGuardsFromEnv
import com.example.bot.telegram.managed.LocalTelegram
import com.example.bot.telegram.managed.PilotHttpWire
import com.example.bot.telegram.managed.PilotPrivateFile
import com.example.bot.telegram.managed.PilotRuntimeSettings
import com.example.bot.telegram.managed.PilotSecrets
import com.example.bot.telegram.managed.managedPilotModule
import com.example.bot.telegram.managed.registerNightConciergeManagedPilot
import com.example.bot.telegram.managed.reply
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.webapp.WebAppInitDataTestHelper
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

open class ManagedPilotHostRoutesTest : ManagedClubBotPreviewFixture() {
    @TempDir lateinit var temp: Path

    @Test
    fun `standalone cabinet uses bound proof and HTTP native link and revocation survives restore`() =
        runPilot(embedded = false)

    @Test
    fun `Night Concierge signs scoped pilot cabinet with existing assignments and shared bookings`() =
        runPilot(embedded = true)

    @Test
    fun `Night Concierge cannot confirm a candidate with withdrawn manager credentials`() =
        runPilot(embedded = true, withdraw = true)

    private fun runPilot(
        embedded: Boolean,
        withdraw: Boolean = false,
    ) = database { source ->
        val fixture = prepare(source)
        val booking = if (embedded) createExistingBookings(source, fixture) else null
        val club = fixture.club
        val clientId = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        val clock = PilotClock()
        val testers = if (embedded) setOf(SECOND_MANAGER, THIRD_MANAGER) else emptySet()
        val fake = HostTelegram(MANAGER_BOT, FIRST_BOT, testers)
        val secrets = temp.toRealPath().resolve("secrets.json")
        val proof = temp.toRealPath().resolve("proof.json")
        val token = "$MANAGER_BOT:synthetic_manager_identity"
        writePrivate(
            secrets,
            buildJsonObject {
                put("managerToken", token)
                put("managerWebhookSecret", HOST_MANAGER_HOOK)
                put("childWebhookKey", "child_local_key_synthetic_only_" + "a".repeat(24))
                put("databasePassword", "synthetic_unused_password")
                put("generation", HOST_GENERATION)
            },
        )
        val cabinetToken = if (embedded) TEST_BOT_TOKEN else token
        val cabSig = sign(RECIPIENT, cabinetToken, clock.initial.epochSecond)
        val root = "/api/client/clubs/$club/managed-bot-pilot"
        fake.server.use { server ->
            val settings = hostSettings(server, clientId, club, secrets, proof, testers)
            testApplication {
                application {
                    val wire = PilotHttpWire(server.origin)
                    if (embedded) {
                        install(ContentNegotiation) { json() }
                        installJsonErrorPages()
                        installRequestGuardsFromEnv { null }
                        val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
                        clientContextRoutes(
                            JdbcClientContextRepository(source),
                            platform,
                            JdbcClientOnboardingRepository(source, OWNER),
                            botUsername = "synthetic_primary_bot",
                            workSessions = ClientWorkSessions(source),
                        )
                        registerNightConciergeManagedPilot(source, platform, settings.connection, wire, clock)
                    } else {
                        val file = PilotPrivateFile(secrets)
                        managedPilotModule(
                            source,
                            settings,
                            file,
                            checkNotNull(PilotSecrets.parse(file.read())),
                            wire,
                            clock,
                        )
                    }
                }
                assertEquals(HttpStatusCode.OK, getSigned("/api/client/context", cabSig).status)
                if (embedded) {
                    assertEquals(
                        HttpStatusCode.OK,
                        getSigned("/api/client/clubs/${fixture.other}/profile", cabSig).status,
                    )
                    val managerSig = sign(RECIPIENT, token, clock.now.epochSecond)
                    assertEquals(HttpStatusCode.Unauthorized, ownerPost("$root/begin", managerSig, empty).status)
                    val wrongClub = "/api/client/clubs/${fixture.other}/managed-bot-pilot"
                    assertEquals(HttpStatusCode.NotFound, ownerPost("$wrongClub/begin", cabSig, empty).status)
                } else {
                    assertEquals(HttpStatusCode.NotFound, getSigned("/api/platform/onboarding", cabSig).status)
                    assertEquals(
                        HttpStatusCode.NotFound,
                        getSigned("/api/client/clubs/${fixture.other}/profile", cabSig).status,
                    )
                }
                val started = ownerPost("$root/begin", cabSig, empty).requireOk()
                val id = started.string("intent")
                managerWebhook(start(700, RECIPIENT, clock.now, id)).requireOk()
                clock.advance(2)
                managerWebhook(created(701, RECIPIENT, FIRST_BOT, clock.now)).requireOk()
                managerWebhook(observed(702, RECIPIENT, FIRST_BOT)).requireOk()
                val ready = getSigned(root, cabSig).requireOk()
                if (withdraw) {
                    Files.delete(secrets)
                    assertEquals(
                        HttpStatusCode.Conflict,
                        ownerPost(
                            "$root/confirm",
                            cabSig,
                            confirmed(
                                obj(
                                    "intent" to id,
                                    "version" to ready.string("version"),
                                    "botId" to FIRST_BOT.toString(),
                                ),
                                HOST_USERNAME,
                            ),
                        ).status,
                    )
                    assertEquals("ARMED", getSigned(root, cabSig).requireOk().string("status"))
                    val cancelled = obj("intent" to id, "version" to ready.string("version"))
                    assertEquals(
                        "CANCELLED",
                        ownerPost(
                            "$root/cancel",
                            cabSig,
                            JsonObject(
                                cancelled + ("confirmed" to JsonPrimitive(true)),
                            ),
                        ).requireOk()
                            .string("status"),
                    )
                    return@testApplication
                }
                val bound =
                    ownerPost(
                        "$root/confirm",
                        cabSig,
                        confirmed(
                            obj(
                                "intent" to id,
                                "version" to ready.string("version"),
                                "botId" to FIRST_BOT.toString(),
                            ),
                            HOST_USERNAME,
                        ),
                    ).requireOk()
                assertEquals("AWAITING_PROVISIONING", bound.string("status"))
                val conn = "$root/connection"
                assertEquals(HttpStatusCode.Conflict, lifecycle(conn, cabSig, "START", "0").status)
                val attestation =
                    buildJsonObject {
                        put("intentId", id)
                        put("intentVersion", bound.string("version"))
                        put("botId", FIRST_BOT.toString())
                        put("ownerTelegramId", RECIPIENT.toString())
                        put("generation", HOST_GENERATION)
                        put("observedAt", clock.now.toString())
                    }
                writePrivate(proof, attestation)
                lifecycle(conn, cabSig, "START", "0").requireOk()
                ownerPost("$conn/webhook", cabSig, empty).requireOk()
                val hook = assertNotNull(fake.webhookSecret.get())
                clock.advance(1)
                val guestSig = sign(RECIPIENT, fake.childToken, clock.now.epochSecond)
                val guest = "/api/managed-bot-pilot/guest/$id/1"
                val webhook = "/telegram/managed-bot-pilot/$id/1"
                val start = "pilot_" + id.replace("-", "")
                val guestHome = getSigned(guest, guestSig).requireOk()
                if (embedded) {
                    assertEquals(club, guestHome.string("clubId"))
                    assertEquals(
                        listOf(booking),
                        guestHome.getValue("bookings").jsonArray.map { it.jsonObject.string("id") },
                    )
                    assertEquals(HttpStatusCode.NotFound, getSigned(guest, cabSig).status)
                    assertEquals(
                        HttpStatusCode.NotFound,
                        getSigned(guest, sign(FOREIGN, fake.childToken, clock.now.epochSecond)).status,
                    )
                    assertEquals(HttpStatusCode.Unauthorized, getSigned(root, guestSig).status)
                    assertTrue(
                        getSigned(guest, sign(THIRD_MANAGER, fake.childToken, clock.now.epochSecond))
                            .requireOk()
                            .getValue("bookings")
                            .jsonArray
                            .isEmpty(),
                    )
                }
                childWebhook(webhook, hook, 801, RECIPIENT, clock, "/start ${start}_2").requireOk()
                assertTrue(fake.outbound.isEmpty())
                childWebhook(webhook, hook, 802, RECIPIENT, clock, "/start ${start}_1").requireOk()
                childWebhook(webhook, hook, 802, RECIPIENT, clock, "/start ${start}_1").requireOk()
                val response = fake.outbound.single()
                val buttons =
                    response
                        .getValue("reply_markup")
                        .jsonObject
                        .getValue("inline_keyboard")
                        .jsonArray
                assertEquals(
                    "https://pilot.example.test/managed-bot-pilot/app?entry=$id&epoch=1",
                    buttons
                        .single()
                        .jsonArray
                        .single()
                        .jsonObject
                        .getValue("web_app")
                        .jsonObject
                        .string("url"),
                )
                lifecycle(conn, cabSig, "FINISH", "1").requireOk()
                val applied = getSigned(conn, cabSig).requireOk()
                assertEquals("https://t.me/$HOST_USERNAME?start=${start}_1", applied.string("nativeLaunch"))
                if (embedded) verifyExistingRoles(conn, club, cabSig, clock)
                Files.delete(proof)
                assertEquals(HttpStatusCode.NotFound, getSigned(guest, guestSig).status)
                writePrivate(proof, attestation)
                assertEquals(HttpStatusCode.NotFound, getSigned(guest, guestSig).status)
                assertEquals("SUSPENDED", getSigned(conn, cabSig).requireOk().string("status"))
                val suspended = getSigned(conn, cabSig).requireOk()
                assertEquals(
                    HttpStatusCode.Conflict,
                    lifecycle(conn, cabSig, "RESUME", suspended.string("version")).status,
                )
            }
        }
    }

    private fun createExistingBookings(
        source: DataSource,
        fixture: Fixture,
    ): String {
        lateinit var existing: String
        withGuestApp(source, fixture) {
            val root = "/api/guest-cabinet/clubs/${fixture.club}"
            val ownerHold = ok("$root/holds", RECIPIENT, obj("nightId" to fixture.night, "tableId" to fixture.table))
            existing = ok("$root/bookings", RECIPIENT, confirmation(fixture, ownerHold, 2)).string("id")
            val otherHold = ok("$root/holds", FOREIGN, obj("nightId" to fixture.night, "tableId" to fixture.otherTable))
            ok("$root/bookings", FOREIGN, confirmation(fixture, otherHold, 2))
        }
        return existing
    }

    private suspend fun ApplicationTestBuilder.verifyExistingRoles(
        path: String,
        club: String,
        owner: String,
        clock: PilotClock,
    ) {
        val roster = "/api/client/clubs/$club/managers"
        val manager = sign(SECOND_MANAGER, TEST_BOT_TOKEN, clock.initial.epochSecond)
        val floor = sign(THIRD_MANAGER, TEST_BOT_TOKEN, clock.initial.epochSecond)
        val assignments =
            getSigned(path, owner)
                .requireOk()
                .getValue("assignments")
                .jsonArray
                .map { it.jsonObject }
        val managerGrant = assignments.single { it.string("role") == "CLUB_MANAGER" }
        val floorGrant = assignments.single { it.string("role") == "FLOOR_MANAGER" }
        val all = listOf("STATE", "APPEARANCE", "WELCOME", "MENU", "LINK")
        assertEquals(HttpStatusCode.NotFound, getSigned(path, floor).status)
        for ((assignment, credential) in listOf(managerGrant to manager, floorGrant to floor)) {
            for (permission in all) changeRight(path, owner, assignment, permission, true)
            assertEquals(
                all.toSet(),
                getSigned(path, credential)
                    .requireOk()
                    .getValue("rights")
                    .jsonArray
                    .map { (it as JsonPrimitive).content }
                    .toSet(),
            )
            changeRight(path, owner, assignment, "APPEARANCE", false)
            val current = getSigned(path, credential).requireOk()
            val staleEditor = obj("version" to current.string("version"), "value" to "Revoked edit")
            val rejected =
                ownerPost(
                    "$path/settings/NAME",
                    credential,
                    JsonObject(
                        staleEditor + ("confirmed" to JsonPrimitive(true)),
                    ),
                )
            assertEquals(HttpStatusCode.NotFound, rejected.status)
        }
        val before = ok(roster, SECOND_MANAGER)
        ok(roster, SECOND_MANAGER, revokeSource(before, floorGrant, "revoke_assignment"))
        claim(invite(roster, SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
        assertEquals(HttpStatusCode.NotFound, getSigned(path, floor).status)
        claim(invite(roster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
        assertEquals(HttpStatusCode.NotFound, getSigned(path, floor).status)
        for (permission in all - "APPEARANCE") changeRight(path, owner, managerGrant, permission, false)
        assertEquals(HttpStatusCode.NotFound, getSigned(path, manager).status)
    }

    private suspend fun ApplicationTestBuilder.changeRight(
        path: String,
        owner: String,
        assignment: JsonObject,
        permission: String,
        enabled: Boolean,
    ) {
        val current = getSigned(path, owner).requireOk()
        ownerPost(
            "$path/grants",
            owner,
            buildJsonObject {
                put("version", current.string("version"))
                put("assignmentId", assignment.string("id"))
                put("assignmentVersion", assignment.string("version"))
                put("permission", permission)
                put("enabled", enabled)
                put("confirmed", true)
            },
        ).requireOk()
    }

    private suspend fun ApplicationTestBuilder.getSigned(
        path: String,
        signed: String,
    ) = client.get(path) { header("X-Telegram-Init-Data", signed) }

    private suspend fun ApplicationTestBuilder.ownerPost(
        path: String,
        signed: String,
        payload: JsonObject,
    ) = client.post(path) {
        header("X-Telegram-Init-Data", signed)
        header("Idempotency-Key", UUID.randomUUID().toString())
        setBody(payload.toString())
    }

    private suspend fun ApplicationTestBuilder.lifecycle(
        path: String,
        signed: String,
        action: String,
        version: String,
    ) = ownerPost(
        "$path/command",
        signed,
        buildJsonObject {
            put("action", action)
            put("version", version)
            put("confirmed", true)
        },
    )

    private suspend fun ApplicationTestBuilder.managerWebhook(payload: JsonObject) =
        webhookPost("/telegram/managed-bot-pilot", HOST_MANAGER_HOOK, payload)

    private suspend fun ApplicationTestBuilder.childWebhook(
        path: String,
        hook: String,
        event: Long,
        user: Long,
        clock: PilotClock,
        text: String,
    ) = webhookPost(path, hook, message(event, user, clock.now, true, "text", JsonPrimitive(text)))

    private suspend fun ApplicationTestBuilder.webhookPost(
        path: String,
        hook: String,
        payload: JsonObject,
    ) = client.post(path) {
        header("X-Telegram-Bot-Api-Secret-Token", hook)
        setBody(payload.toString())
    }

    private suspend fun HttpResponse.requireOk(): JsonObject {
        val response = bodyAsText()
        assertEquals(HttpStatusCode.OK, status, response)
        return Json.parseToJsonElement(response).jsonObject
    }

    private fun hostSettings(
        server: LocalTelegram,
        client: String,
        club: String,
        secrets: Path,
        proof: Path,
        testers: Set<Long>,
    ) = PilotRuntimeSettings(
        mapOf(
            "CLB_PILOT_MODE" to "local-closed",
            "CLB_PILOT_PORT" to "54867",
            "CLB_PILOT_CLIENT" to client,
            "CLB_PILOT_MANAGER_USERNAME" to "fixture_manager_bot",
            "CLB_PILOT_PUBLIC_ORIGIN" to "https://pilot.example.test",
            "CLB_PILOT_JDBC" to "jdbc:postgresql://127.0.0.1:5432/clb_pilot_fixture",
            "CLB_PILOT_DB_USER" to "clb_pilot_fixture",
            "CLB_PILOT_SECRETS_FILE" to secrets.toString(),
            "CLB_PILOT_OWNERSHIP_FILE" to proof.toString(),
            "CLB_PILOT_MANAGER_ID" to MANAGER_BOT.toString(),
            "CLB_PILOT_EXCLUDED_PRIMARY_ID" to PRIMARY_BOT.toString(),
            "CLB_PILOT_CLUB" to club,
            "CLB_PILOT_OWNER" to RECIPIENT.toString(),
            "CLB_PILOT_TESTERS" to testers.joinToString(","),
            "CLB_PILOT_TELEGRAM_ORIGIN" to server.origin.toString(),
        )::get,
    )
}

@Tag("it")
class ManagedPilotHostPostgresIT : ManagedPilotHostRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

private class HostTelegram(
    private val manager: Long,
    private val bot: Long,
    private val testers: Set<Long>,
) {
    val childToken = "$bot:synthetic_child_identity"
    val webhookSecret = AtomicReference<String>()
    val outbound = CopyOnWriteArrayList<JsonObject>()
    private val url = AtomicReference("")
    val server =
        LocalTelegram { request ->
            val endpoint = request.requestURI.path.substringAfterLast('/')
            val data = Json.parseToJsonElement(request.requestBody.readAllBytes().decodeToString()).jsonObject
            val result =
                when (endpoint) {
                    "getMe" ->
                        if (request.requestURI.path.startsWith("/bot$manager:")) {
                            buildJsonObject {
                                put("id", manager)
                                put("is_bot", true)
                                put("can_manage_bots", true)
                            }
                        } else {
                            buildJsonObject {
                                put("id", bot)
                                put("is_bot", true)
                                put("username", HOST_USERNAME)
                            }
                        }
                    "getManagedBotAccessSettings" ->
                        buildJsonObject {
                            put("is_access_restricted", true)
                            put(
                                "added_users",
                                kotlinx.serialization.json.JsonArray(
                                    testers.map { id ->
                                        buildJsonObject { put("id", id) }
                                    },
                                ),
                            )
                        }
                    "getManagedBotToken" -> JsonPrimitive(childToken)
                    "getWebhookInfo" ->
                        Json.parseToJsonElement(
                            """{"url":"${url.get()}","allowed_updates":["message"]}""",
                        )
                    "setWebhook" -> {
                        url.set(data.string("url"))
                        webhookSecret.set(data.string("secret_token"))
                        JsonPrimitive(true)
                    }
                    "sendMessage" -> {
                        outbound += data
                        buildJsonObject {
                            put("message_id", 1)
                            put("chat", buildJsonObject { put("id", data["chat_id"]!!) })
                        }
                    }
                    else -> error("Unexpected HTTP method")
                }
            request.reply(
                buildJsonObject {
                    put("ok", true)
                    put("result", result)
                }.toString(),
            )
        }
}

private fun writePrivate(
    path: Path,
    data: JsonObject,
) {
    if (Files.exists(path)) Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rw-------"))
    Files.writeString(path, data.toString())
    Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("r--------"))
}

private fun sign(
    user: Long,
    token: String,
    seconds: Long,
) = WebAppInitDataTestHelper.createInitData(
    token,
    mapOf("user" to WebAppInitDataTestHelper.encodeUser(user), "auth_date" to seconds.toString()),
)

private fun JsonObject.string(key: String) = (getValue(key) as JsonPrimitive).content

private const val HOST_GENERATION = "host_fixture_version"
private const val HOST_USERNAME = "fixture_club_bot"
private const val HOST_MANAGER_HOOK = "synthetic_manager_hook_for_protocol_tests"
