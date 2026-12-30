package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.ManagedBotPilot
import com.example.bot.data.client.onboarding.ManagedBotPilotScope
import com.example.bot.data.client.onboarding.ManagedBotProvisioning
import com.example.bot.data.client.onboarding.PilotLease
import com.example.bot.data.client.onboarding.PilotOwnerProof
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installClientContextAuth
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.telegram.managed.ManagedTelegramIdentity
import com.example.bot.telegram.managed.PilotCredentialSource
import com.example.bot.telegram.managed.PilotProvisioningTransport
import com.example.bot.telegram.managed.PilotSecret
import com.example.bot.telegram.managed.PilotTelegramResponse
import com.example.bot.telegram.managed.PilotTelegramWire
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.webapp.WebAppInitDataTestHelper
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.time.Instant
import javax.imageio.ImageIO
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal open class ManagedBotProvisioningFixture : ManagedClubBotPreviewFixture() {
    private var pilotAuthentication: Instant? = null

    override fun signingInstant(): Instant = pilotAuthentication ?: super.signingInstant()

    protected fun JsonObject.setting(field: String) =
        checkNotNull(this["settings"]).jsonArray.map { it.jsonObject }.single { it.string("field") == field }

    protected suspend fun ApplicationTestBuilder.uploadAvatar(
        path: String,
        bytes: ByteArray,
        mime: String = "image/png",
    ) = client.post(path) {
        header("X-Telegram-Init-Data", signed(RECIPIENT))
        header(
            "Idempotency-Key",
            java.util.UUID
                .randomUUID()
                .toString(),
        )
        setBody(
            MultiPartFormDataContent(
                formData {
                    append(
                        "file",
                        bytes,
                        Headers.build {
                            append(HttpHeaders.ContentType, mime)
                            append(HttpHeaders.ContentDisposition, "filename=avatar.png")
                        },
                    )
                },
            ),
        )
    }

    protected suspend fun ApplicationTestBuilder.grant(
        source: DataSource,
        target: PilotTarget,
        user: Long,
        permission: String,
        version: String,
        enabled: Boolean = true,
    ) {
        val assignment =
            source.scalar(
                "SELECT a.id FROM client_role_assignments a JOIN users u ON u.id=a.user_id " +
                    "WHERE u.telegram_user_id=$user AND a.club_id=${target.club}",
            )
        val revision = source.scalar("SELECT version FROM client_role_assignments WHERE id='$assignment'")
        val payload =
            confirmedBody(
                "version" to version,
                "assignmentId" to assignment,
                "assignmentVersion" to revision,
                "permission" to permission,
            )
        ok(
            "${target.connection}/grants",
            RECIPIENT,
            JsonObject(payload + ("enabled" to JsonPrimitive(enabled))),
            key = "grant_revision_$version",
        )
    }

    protected fun withProvisioning(
        source: DataSource,
        club: String,
        clock: PilotClock,
        emulator: EmulatedPilot,
        test: suspend ApplicationTestBuilder.() -> Unit,
    ) = testApplication {
        application {
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
            installClientContextAuth(platform, includePlatformOnboarding = false)
            val scope = ManagedBotPilotScope(MANAGER_BOT, PRIMARY_BOT, club.toLong(), RECIPIENT)
            val pilot = ManagedBotPilot(source, scope, clock)
            managedBotPilotRoutes(
                platform,
                pilot,
                ManagedTelegramIdentity {
                    "observed_clubs_bot"
                },
                emulator.managerSecret,
                "pilot_manager_bot",
            )
            val service = ManagedBotProvisioning(source, scope, setOf(FOREIGN), clock)
            val transport = PilotProvisioningTransport(service, emulator, emulator, "https://pilot.example.test", clock)
            managedBotProvisioningRoutes(platform, service, transport) { PilotOwnerProof(it, clock.instant()) }
        }
        pilotAuthentication = clock.initial
        try {
            test()
        } finally {
            pilotAuthentication = null
        }
    }

    protected suspend fun ApplicationTestBuilder.bind(
        club: String,
        clock: PilotClock,
    ): PilotTarget {
        val target = target(club)
        val id = ok("${target.base}/begin", RECIPIENT, empty).string("intent")
        manager(start(901, RECIPIENT, clock.now, id))
        clock.advance(2)
        manager(created(903, RECIPIENT, FIRST_BOT, clock.now))
        manager(observed(902, RECIPIENT, FIRST_BOT))
        val version = ok(target.base, RECIPIENT).string("version")
        ok(
            "${target.base}/confirm",
            RECIPIENT,
            confirmed(
                obj(
                    "intent" to id,
                    "version" to version,
                    "botId" to "$FIRST_BOT",
                ),
            ),
        )
        return PilotTarget(club, id, FIRST_BOT)
    }

    protected suspend fun ApplicationTestBuilder.target(club: String): PilotTarget {
        val target = PilotTarget(club, "", FIRST_BOT)
        return target.copy(
            intent = ok(target.base, RECIPIENT)["intent"]?.let { (it as JsonPrimitive).content }.orEmpty(),
        )
    }

    protected suspend fun ApplicationTestBuilder.manager(update: JsonObject) =
        client.post("/telegram/managed-bot-pilot") {
            header("X-Telegram-Bot-Api-Secret-Token", EmulatedPilot.MANAGER_SECRET)
            setBody(update.toString())
        }

    protected suspend fun ApplicationTestBuilder.sendCommand(
        target: PilotTarget,
        action: String,
        version: String,
    ) = requestAs(
        "${target.connection}/command",
        RECIPIENT,
        confirmedBody("action" to action, "version" to version),
        key = "command_${action}_$version",
    )

    protected suspend fun ApplicationTestBuilder.command(
        target: PilotTarget,
        action: String,
        version: String,
    ): JsonObject {
        val result = sendCommand(target, action, version)
        assertEquals(HttpStatusCode.OK, result.status, result.bodyAsText())
        return Json.parseToJsonElement(result.bodyAsText()).jsonObject
    }

    protected suspend fun ApplicationTestBuilder.guest(
        epoch: PilotEndpoint,
        user: Long,
        clock: PilotClock,
        token: String = epoch.secret.token,
        suffix: String = "",
    ) = client.get(epoch.guest + suffix) {
        val data =
            WebAppInitDataTestHelper.createInitData(
                token,
                mapOf(
                    "user" to WebAppInitDataTestHelper.encodeUser(user),
                    "auth_date" to clock.now.epochSecond.toString(),
                ),
            )
        header("X-Telegram-Init-Data", data)
    }

    protected suspend fun ApplicationTestBuilder.child(
        epoch: PilotEndpoint,
        clock: PilotClock,
        event: Long,
        user: Long,
    ) = client
        .post(epoch.webhook) {
            header("X-Telegram-Bot-Api-Secret-Token", epoch.secret.webhookSecret)
            setBody(message(event, user, clock.now, true, "text", JsonPrimitive("/start")).toString())
        }.status

    protected fun confirmedBody(vararg fields: Pair<String, String>) =
        JsonObject(obj(*fields) + ("confirmed" to JsonPrimitive(true)))
}

internal open class ManagedBotProvisioningRoutesTest : ManagedBotProvisioningFixture() {
    @Test
    fun `closed pilot reconciles a lost webhook receipt and requires signed entry and actual reply`() =
        database { source ->
            val club = prepare(source).club
            val emulator = EmulatedPilot(MANAGER_BOT, RECIPIENT, FOREIGN)
            val clock = PilotClock()
            withProvisioning(source, club, clock, emulator) {
                val target = bind(club, clock)
                val epoch = target.epoch(1)
                assertEquals("AWAITING_PROVISIONING", ok(target.connection, RECIPIENT).string("status"))
                assertEquals("1", command(target, "START", "0").string("version"))
                clock.advance(1)
                assertEquals(HttpStatusCode.Conflict, sendCommand(target, "FINISH", "1").status)
                emulator.exposeToEveryone = true
                assertFalse(
                    ok("${target.connection}/webhook", RECIPIENT, empty).toString().contains("\"webhookReady\":true"),
                )
                assertEquals(0, emulator.installs)
                emulator.exposeToEveryone = false
                assertTrue(
                    ok("${target.connection}/webhook", RECIPIENT, empty).toString().contains("\"webhookReady\":true"),
                )
                assertEquals(1, emulator.installs)
                assertEquals(HttpStatusCode.BadRequest, client.get(epoch.guest).status)
                assertEquals(HttpStatusCode.NotFound, guest(epoch, FOREIGN, clock, token = TEST_BOT_TOKEN).status)
                assertEquals(HttpStatusCode.NotFound, guest(epoch, THIRD_MANAGER, clock).status)
                assertEquals(HttpStatusCode.NotFound, guest(epoch, FOREIGN, clock, suffix = "?clubId=1").status)
                assertEquals(HttpStatusCode.OK, guest(epoch, FOREIGN, clock).status)
                assertEquals(HttpStatusCode.Conflict, sendCommand(target, "FINISH", "1").status)
                emulator.loseReply = true
                child(epoch, clock, 300, FOREIGN)
                child(epoch, clock, 300, FOREIGN)
                assertEquals(listOf(FIRST_BOT), emulator.senders)
                assertEquals(
                    "UNKNOWN",
                    source.scalar("SELECT status FROM managed_bot_pilot_delivery WHERE update_id=300"),
                )
                assertEquals(HttpStatusCode.Conflict, sendCommand(target, "FINISH", "1").status)
            }
            withProvisioning(source, club, clock, emulator) {
                val target = target(club)
                val epoch = target.epoch(1)
                child(epoch, clock, 300, FOREIGN)
                assertEquals(listOf(FIRST_BOT), emulator.senders)
                emulator.loseReply = false
                child(epoch, clock, 301, FOREIGN)
                assertEquals("2", command(target, "FINISH", "1").string("version"))
                assertEquals("CONNECTED", ok(target.connection, RECIPIENT).string("status"))
                assertEquals(listOf(FIRST_BOT, FIRST_BOT), emulator.senders)
                assertEquals(1, emulator.installs)
                clock.advance(2)
                command(target, "ROTATE", "2")
                assertEquals(HttpStatusCode.NotFound, guest(epoch, FOREIGN, clock).status)
                assertEquals(HttpStatusCode.NotFound, child(epoch, clock, 302, FOREIGN))
                val rotated = target.epoch(2)
                clock.advance(1)
                ok("${target.connection}/webhook", RECIPIENT, empty)
                assertEquals(HttpStatusCode.NotFound, guest(rotated, FOREIGN, clock, token = epoch.secret.token).status)
                assertEquals(HttpStatusCode.OK, guest(rotated, FOREIGN, clock).status)
                child(rotated, clock, 304, FOREIGN)
                command(target, "FINISH", "3")
                manager(observed(944, FOREIGN, FIRST_BOT))
                assertEquals("REVIEW_REQUIRED", ok(target.connection, RECIPIENT).string("status"))
                assertEquals(HttpStatusCode.NotFound, guest(rotated, FOREIGN, clock).status)
                command(target, "DISABLE", "4")
                assertEquals("DISABLED", ok(target.connection, RECIPIENT).string("status"))
                assertEquals(HttpStatusCode.Conflict, sendCommand(target, "RESUME", "5").status)
                assertEquals(
                    "UNKNOWN",
                    source.scalar("SELECT status FROM managed_bot_pilot_delivery WHERE update_id=300"),
                )
            }
        }

    @Test
    fun `delegated settings remain independent and no success is shown before readback`() =
        database { source ->
            val club = prepare(source).club
            val emulator = EmulatedPilot(MANAGER_BOT, RECIPIENT, FOREIGN)
            val clock = PilotClock()
            withProvisioning(source, club, clock, emulator) {
                val target = bind(club, clock)
                command(target, "START", "0")
                clock.advance(1)
                ok("${target.connection}/webhook", RECIPIENT, empty)
                assertEquals(HttpStatusCode.OK, guest(target.epoch(1), FOREIGN, clock).status)
                child(target.epoch(1), clock, 390, FOREIGN)
                command(target, "FINISH", "1")
                assertEquals(HttpStatusCode.NotFound, requestAs(target.connection, SECOND_MANAGER).status)
                grant(source, target, SECOND_MANAGER, "LINK", "2")
                grant(source, target, THIRD_MANAGER, "APPEARANCE", "3")
                val limited = ok(target.connection, SECOND_MANAGER)
                assertEquals(
                    setOf("version", "actions", "rights", "settings", "guestEntry", "linkExpiresAt"),
                    limited.keys,
                )
                assertFalse("guestEntry" in ok(target.connection, THIRD_MANAGER))
                val name = "${target.connection}/settings/NAME"
                val data = confirmedBody("version" to "4", "value" to "Fixture Club")
                emulator.deferProfile = true
                val unknown = ok(name, THIRD_MANAGER, data, key = "setting_unknown_1")
                assertEquals(
                    "UNKNOWN",
                    unknown["settings"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("status"),
                )
                assertEquals(unknown, ok(name, THIRD_MANAGER, data, key = "setting_unknown_1"))
                assertEquals(1, emulator.profileWrites)
                emulator.readbackProfile()
                val applied = ok("$name/readback", THIRD_MANAGER, empty)
                assertEquals(
                    "APPLIED",
                    applied["settings"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("status"),
                )
                assertEquals(
                    "Fixture Club",
                    applied["settings"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("appliedValue"),
                )
                grant(source, target, THIRD_MANAGER, "APPEARANCE", "5", enabled = false)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(name, THIRD_MANAGER, data, key = "setting_denied_1").status,
                )
                assertTrue("guestEntry" in ok(target.connection, SECOND_MANAGER))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(name, RECIPIENT, confirmedBody("version" to "6"), key = "setting_missing_1").status,
                )
                val avatar = "${target.connection}/avatar/6"
                val uploaded =
                    client.post(avatar) {
                        header("X-Telegram-Init-Data", signed(RECIPIENT))
                        header("Idempotency-Key", "photo_known_1")
                        setBody(
                            MultiPartFormDataContent(
                                formData {
                                    append(
                                        "file",
                                        testPilotPng(),
                                        Headers.build {
                                            append(HttpHeaders.ContentType, "image/png")
                                            append(HttpHeaders.ContentDisposition, "filename=avatar.png")
                                        },
                                    )
                                },
                            ),
                        )
                    }
                assertEquals(HttpStatusCode.OK, uploaded.status)
                val photo = Json.parseToJsonElement(uploaded.bodyAsText()).jsonObject
                assertEquals(
                    "APPLIED",
                    photo["settings"]!!
                        .jsonArray
                        .first()
                        .jsonObject
                        .string("status"),
                )
                emulator.rejectDescription = true
                val description =
                    ok(
                        "${target.connection}/settings/DESCRIPTION",
                        RECIPIENT,
                        confirmedBody("version" to "7", "value" to "Fixture description"),
                        key = "description_fail_1",
                    )
                assertEquals("FAILED", description["settings"]!!.jsonArray[1].jsonObject.string("status"))
                assertEquals(1, emulator.profileWrites)
                val anotherImage = testPilotPng(0x23b476)
                val uploadPath = "${target.connection}/avatar/8"
                assertEquals(
                    HttpStatusCode.UnsupportedMediaType,
                    uploadAvatar(uploadPath, anotherImage, "image/gif").status,
                )
                assertEquals(HttpStatusCode.BadRequest, uploadAvatar(uploadPath, byteArrayOf(1, 2, 3)).status)
                assertEquals(HttpStatusCode.PayloadTooLarge, uploadAvatar(uploadPath, ByteArray(2_000_000)).status)
                val foreignPath = uploadPath.replace("/clubs/$club/", "/clubs/999999/")
                assertEquals(HttpStatusCode.NotFound, uploadAvatar(foreignPath, anotherImage).status)
                emulator.rejectAvatar = true
                val rejected = uploadAvatar(uploadPath, anotherImage)
                assertEquals(HttpStatusCode.OK, rejected.status)
                assertEquals(
                    "FAILED",
                    Json
                        .parseToJsonElement(rejected.bodyAsText())
                        .jsonObject
                        .setting("AVATAR")
                        .string("status"),
                )
                emulator.rejectAvatar = false
                emulator.loseAvatar = true
                val uncertain = uploadAvatar("${target.connection}/avatar/9", anotherImage)
                assertEquals(HttpStatusCode.OK, uncertain.status)
                assertEquals(
                    "UNKNOWN",
                    Json
                        .parseToJsonElement(uncertain.bodyAsText())
                        .jsonObject
                        .setting("AVATAR")
                        .string("status"),
                )
                val reread = ok("${target.connection}/settings/AVATAR/readback", RECIPIENT, empty)
                assertEquals("UNKNOWN", reread.setting("AVATAR").string("status"))
                clock.advance(2)
                command(target, "ROTATE", "10")
                assertEquals("STALE", ok(target.connection, RECIPIENT).setting("AVATAR").string("status"))
                source.connection.use { connection ->
                    val expire = "UPDATE managed_bot_pilot_connections SET verified_until=?"
                    connection.prepareStatement(expire).use { stmt ->
                        stmt.setObject(1, clock.now.minusSeconds(1).atOffset(java.time.ZoneOffset.UTC))
                        assertEquals(1, stmt.executeUpdate())
                    }
                }
                assertEquals("REVIEW_REQUIRED", ok(target.connection, RECIPIENT).string("status"))
                assertEquals(HttpStatusCode.NotFound, guest(target.epoch(1), FOREIGN, clock).status)
            }
        }

    @Test
    fun `the menu and welcome are verified independently and old buttons become stale`() =
        database { source ->
            val club = prepare(source).club
            val emulator = EmulatedPilot(MANAGER_BOT, RECIPIENT, FOREIGN)
            val clock = PilotClock()
            withProvisioning(source, club, clock, emulator) {
                val target = bind(club, clock)
                command(target, "START", "0")
                ok("${target.connection}/webhook", RECIPIENT, empty)
                assertEquals(HttpStatusCode.NotFound, guest(target.epoch(1), FOREIGN, clock).status)
                clock.advance(1)
                assertEquals(HttpStatusCode.OK, guest(target.epoch(1), FOREIGN, clock).status)
                val edits =
                    listOf(
                        Triple("WELCOME", "1", "Welcome to this test"),
                        Triple("SHORT_DESCRIPTION", "2", ""),
                        Triple("DESCRIPTION", "3", "Independent description"),
                        Triple("OPEN_BUTTON", "4", "Open club"),
                        Triple("GUEST_MENU", "5", "CLUB_AND_BOOKINGS"),
                    )
                for ((field, version, value) in edits) {
                    val updated =
                        ok(
                            "${target.connection}/settings/$field",
                            RECIPIENT,
                            confirmedBody("version" to version, "value" to value),
                            key = "profile_revision_$version",
                        )
                    val setting = updated.setting(field)
                    assertEquals("APPLIED", setting.string("status"))
                    assertEquals(value, setting.string("appliedValue"))
                }
                child(target.epoch(1), clock, 401, FOREIGN)
                assertEquals("Welcome to this test", emulator.lastMessage)
                command(target, "FINISH", "6")
                clock.advance(2)
                command(target, "SUSPEND", "7")
                assertEquals(HttpStatusCode.NotFound, guest(target.epoch(1), FOREIGN, clock).status)
                command(target, "RESUME", "8")
                val opening = ok(target.connection, RECIPIENT).setting("OPEN_BUTTON")
                assertEquals("STALE", opening.string("status"))
                assertEquals(HttpStatusCode.NotFound, child(target.epoch(1), clock, 402, FOREIGN))
            }
        }
}

internal open class ManagedBotProvisioningHandoverTest : ManagedBotProvisioningFixture() {
    @Test
    fun `quiesced V116 handover blocks the old handler drains pending updates and resumes only in check`() =
        handover(false)

    @Test
    fun `same V116 bot observed before binding preserves its exact webhook through recovery`() = handover(true)

    @Test
    fun `first transfer racing the legacy bind cannot leave the former owner preparing`() =
        handover(rediscovered = false, conflict = true)

    private fun handover(
        rediscovered: Boolean,
        conflict: Boolean = false,
    ) = databaseAt("116") { source ->
        val club = prepare(source).club
        val clock = PilotClock()
        val pilot = EmulatedPilot(MANAGER_BOT, RECIPIENT, FOREIGN)
        lateinit var old: PilotTarget
        withProvisioning(source, club, clock, pilot) {
            old = bind(club, clock)
            val epoch = old.epoch(1)
            command(old, "START", "0")
            clock.advance(2)
            ok("${old.connection}/webhook", RECIPIENT, empty)
            assertEquals(HttpStatusCode.OK, guest(epoch, FOREIGN, clock).status)
            pilot.loseReply = true
            child(epoch, clock, 300, FOREIGN)
            pilot.loseReply = false
            child(epoch, clock, 301, FOREIGN)
            command(old, "FINISH", "1")
            assertEquals("CONNECTED", ok(old.connection, RECIPIENT).string("status"))
            grant(source, old, SECOND_MANAGER, "LINK", "2")
        }
        // The first Ktor host is stopped before migration. No old worker can claim another message.
        val tables =
            listOf(
                "client_role_assignments",
                "client_business_owners",
                "managed_bot_pilot_intents",
                "managed_bot_pilot_updates",
                "managed_bot_pilot_connections",
                "managed_bot_pilot_delivery",
                "managed_bot_pilot_controls",
            )

        fun snapshot() = tables.associateWith { source.scalar("SELECT COUNT(*) FROM $it") }
        val before = snapshot()
        val dialect =
            if (source.connection.use { it.metaData.databaseProductName } ==
                "PostgreSQL"
            ) {
                "postgresql"
            } else {
                "h2"
            }
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "117"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "118"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "119"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "120"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "121"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "122"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "123"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "124"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "125"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
        assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
        assertEquals(0, migrateBookingRulesFixture(source, dialect))
        assertEquals(before, snapshot())
        val endpoint = old.epoch(1)
        val hook = pilot.installedHook()
        assertEquals("https://pilot.example.test" + endpoint.webhook, hook)
        ClubBotHttpFixture(clock).use { http ->
            http.manager = MANAGER_BOT
            http.managerPath = "/telegram/managed-bot-pilot"
            http.origin = "https://pilot.example.test"
            http.hooks[FIRST_BOT] = hook
            val path = "/api/client/clubs/$club/telegram-bot"

            suspend fun ApplicationTestBuilder.state() = ok(path, RECIPIENT)

            suspend fun ApplicationTestBuilder.next(
                action: String,
                args: JsonObject = empty,
            ) {
                val command =
                    obj(
                        "action" to action,
                        "commandId" to
                            java.util.UUID
                                .randomUUID()
                                .toString(),
                        "version" to state().string("version"),
                    )
                ok("$path/commands", RECIPIENT, JsonObject(command + args))
            }

            suspend fun ApplicationTestBuilder.tick() {
                ok("$path/sync", RECIPIENT, obj("version" to state().string("version")))
            }

            fun host(block: suspend ApplicationTestBuilder.() -> Unit) =
                testApplication {
                    application {
                        install(ContentNegotiation) { json() }
                        installJsonErrorPages()
                        val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
                        installClientContextAuth(platform, includePlatformOnboarding = false)
                        http.install(this, source, platform, setOf(club.toLong()))
                    }
                    block()
                }
            host {
                assertEquals(HttpStatusCode.NotFound, manager(observed(902, RECIPIENT, FIRST_BOT)).status)
                assertEquals(HttpStatusCode.NotFound, child(endpoint, clock, 300, FOREIGN))
                assertEquals(HttpStatusCode.NotFound, guest(endpoint, FOREIGN, clock).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER).status)
                next(
                    "REQUEST",
                    buildJsonObject {
                        put("settings", obj("NAME" to "Test club", "WELCOME" to "Hi"))
                        put("username", "SuggestedBot")
                    },
                )
                if (rediscovered) {
                    repeat(2) {
                        assertEquals(
                            HttpStatusCode.OK,
                            client
                                .post("/telegram/club-manager") {
                                    header("X-Telegram-Bot-Api-Secret-Token", http.webhook)
                                    setBody(http.observation(913, RECIPIENT, FIRST_BOT).toString())
                                }.status,
                        )
                    }
                }
                val candidate =
                    state()
                        .getValue("candidates")
                        .jsonArray
                        .single()
                        .jsonObject
                if (rediscovered) {
                    assertEquals(http.handle(FIRST_BOT), candidate.string("username"))
                    val key = source.scalar("SELECT observation_id FROM club_bot_observations")
                    assertEquals(key, candidate.string("key"))
                }
                if (conflict) {
                    val bind =
                        obj(
                            "action" to " BIND ",
                            "candidate" to candidate.string("key"),
                            "commandId" to
                                java.util.UUID
                                    .randomUUID()
                                    .toString(),
                            "version" to state().string("version"),
                        )
                    val result =
                        coroutineScope {
                            val bindResult = async { requestAs("$path/commands", RECIPIENT, bind).status }
                            http.service.store.observe(918, FOREIGN, FIRST_BOT, "TransferredBot")
                            bindResult.await()
                        }
                    when (result) {
                        HttpStatusCode.Conflict -> assertEquals("REQUEST", state().string("status"))
                        HttpStatusCode.OK -> assertEquals("PAUSED", state().string("status"))
                        else -> error("unexpected bind result $result")
                    }
                    assertEquals(hook, http.hooks[FIRST_BOT])
                    assertFalse("setWebhook" in http.calls)
                    assertEquals(before, snapshot())
                    return@host
                }
                next("BIND", obj("candidate" to candidate.string("key")))
                tick()
                assertEquals("PAUSED", state().string("status"))
                assertEquals(hook, http.hooks[FIRST_BOT])
                assertFalse("setWebhook" in http.calls)
            }
            if (conflict) return@use
            http.managerPath = "/telegram/club-manager"
            http.backlog = 2
            host {
                next("RECHECK")
                tick()
                assertFalse("setWebhook" in http.calls)
                assertEquals("PREPARING", state().string("status"))

                suspend fun push(update: JsonObject) {
                    val result =
                        client.post(http.managerPath) {
                            header("X-Telegram-Bot-Api-Secret-Token", http.webhook)
                            setBody(update.toString())
                        }
                    assertEquals(HttpStatusCode.OK, result.status)
                }
                push(observed(902, RECIPIENT, FIRST_BOT))
                repeat(2) { push(observed(910, FOREIGN, FIRST_BOT + 1)) }
                assertEquals(if (rediscovered) "2" else "1", source.scalar("SELECT COUNT(*) FROM club_bot_events"))
                http.backlog = 0
                clock.advance(31)
                if (rediscovered) {
                    http.hooks[FIRST_BOT] = hook + "0"
                    tick()
                    assertEquals("PAUSED", state().string("status"))
                    assertFalse("setWebhook" in http.calls)
                    http.hooks[FIRST_BOT] = hook
                    next("RECHECK")
                }
                http.loseReply = "setWebhook"
                tick()
                assertEquals("CHECK", state().string("status"))
                assertFalse("link" in state())
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER).status)
            }
            host {
                val check = state()
                val entry = http.entry(FIRST_BOT)
                val payload = check.string("preview").substringAfter("start=")
                clock.advance(2)

                suspend fun deliver(id: Long) =
                    client
                        .post("/telegram/club-bot/$entry") {
                            header("X-Telegram-Bot-Api-Secret-Token", http.secrets.getValue(FIRST_BOT))
                            setBody(
                                message(
                                    id,
                                    RECIPIENT,
                                    clock.now,
                                    true,
                                    "text",
                                    JsonPrimitive("/start $payload"),
                                ).toString(),
                            )
                        }.bodyAsText()
                        .contains("sendMessage")
                assertFalse(deliver(300))
                assertFalse(deliver(301))
                assertTrue(deliver(302))
                assertFalse(deliver(302))
                assertEquals(1, http.calls.count { it == "setWebhook" })
                assertEquals(listOf(FIRST_BOT, FIRST_BOT), pilot.senders)
                assertTrue(http.sent.isEmpty())
                assertEquals(
                    "UNKNOWN",
                    source.scalar("SELECT status FROM managed_bot_pilot_delivery WHERE update_id=300"),
                )
                assertEquals(
                    "SENT",
                    source.scalar("SELECT status FROM managed_bot_pilot_delivery WHERE update_id=301"),
                )
                assertEquals(before, snapshot())
            }
        }
    }

    @Test
    fun `an unfinished V116 intent survives without activation and a duplicate start is not a binding`() =
        databaseAt("116") { source ->
            val club = prepare(source).club
            val clock = PilotClock()
            withProvisioning(source, club, clock, EmulatedPilot(MANAGER_BOT, RECIPIENT, FOREIGN)) {
                val id = ok("${target(club).base}/begin", RECIPIENT, empty).string("intent")
                assertEquals(HttpStatusCode.OK, manager(start(901, RECIPIENT, clock.now, id)).status)
            }
            val dialect =
                if (source.connection.use { it.metaData.databaseProductName } ==
                    "PostgreSQL"
                ) {
                    "postgresql"
                } else {
                    "h2"
                }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "117"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "118"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "119"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "120"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "121"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "122"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "123"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "124"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "125"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            assertEquals(
                "1",
                source.scalar(
                    "SELECT COUNT(*) FROM managed_bot_pilot_intents " +
                        "WHERE armed_at IS NOT NULL AND confirmed_at IS NULL",
                ),
            )
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_bot_installations"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_bot_observations"))
        }
}

@Tag("it")
internal class ManagedBotProvisioningHandoverPostgresIT : ManagedBotProvisioningHandoverTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

@Tag("it")
internal class ManagedBotProvisioningPostgresIT : ManagedBotProvisioningRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

internal data class PilotTarget(
    val club: String,
    val intent: String,
    val bot: Long,
) {
    val base = "/api/client/clubs/$club/managed-bot-pilot"
    val connection = "$base/connection"

    fun epoch(value: Long) = PilotEndpoint(intent, value, childFixtureSecret(bot, value))
}

internal data class PilotEndpoint(
    val id: String,
    val epoch: Long,
    val secret: PilotSecret,
) {
    val guest = "/api/managed-bot-pilot/guest/$id/$epoch"
    val webhook = "/telegram/managed-bot-pilot/$id/$epoch"
}

private fun childFixtureSecret(
    bot: Long,
    epoch: Long,
) = PilotSecret("$bot:synthetic_fixture_epoch_$epoch", "synthetic_child_fixture_secret_for_epoch_$epoch")

internal class EmulatedPilot(
    private val manager: Long,
    private val owner: Long,
    private val tester: Long,
) : PilotCredentialSource,
    PilotTelegramWire {
    val managerSecret get() = MANAGER_SECRET
    var lastMessage: String? = null
    var installs = 0
    var profileWrites = 0
    var exposeToEveryone = false
    var loseReply = false
    var deferProfile = false
    var rejectDescription = false
    val senders = mutableListOf<Long>()

    fun installedHook() = webhooks.values.single().content

    private val webhooks = mutableMapOf<String, JsonPrimitive>()
    private var pendingName: JsonPrimitive? = null
    private var name = JsonPrimitive("")
    private var avatar: ByteArray? = null
    var rejectAvatar = false
    var loseAvatar = false
    private var description = JsonPrimitive("")
    private var shortDescription = JsonPrimitive("Already set")
    private var button = JsonObject(emptyMap())

    override fun manager(id: Long) =
        if (id ==
            manager
        ) {
            PilotSecret("$id:synthetic_fixture_manager", managerSecret)
        } else {
            null
        }

    override suspend fun child(lease: PilotLease) = childFixtureSecret(lease.bot, lease.epoch)

    override suspend fun multipart(
        secret: PilotSecret,
        method: String,
        contentType: String,
        body: ByteArray,
    ): PilotTelegramResponse {
        check(secret.webhookSecret != managerSecret && method == "setMyProfilePhoto")
        val marker = "\r\n--" + contentType.substringAfter("boundary=") + "--\r\n"
        val text = body.toString(Charsets.ISO_8859_1)
        check(text.endsWith(marker) && text.contains("{\"type\":\"static\",\"photo\":\"attach://avatar\"}"))
        val start = text.indexOf("Content-Type: image/jpeg\r\n\r\n") + "Content-Type: image/jpeg\r\n\r\n".length
        val image = body.copyOfRange(start, body.size - marker.length)
        checkNotNull(ImageIO.read(image.inputStream()))
        return when {
            rejectAvatar -> PilotTelegramResponse.Rejected
            loseAvatar -> PilotTelegramResponse.Unknown
            else -> {
                avatar = image
                PilotTelegramResponse.Reply(JsonPrimitive(true))
            }
        }
    }

    override suspend fun profilePhoto(
        secret: PilotSecret,
        fileId: String,
    ): ByteArray? = if (fileId == "fixture-photo") avatar else null

    fun readbackProfile() {
        name = checkNotNull(pendingName)
    }

    override suspend fun call(
        secret: PilotSecret,
        method: String,
        body: JsonObject,
    ): PilotTelegramResponse =
        when (method) {
            "getMe" ->
                reply {
                    val id = secret.token.substringBefore(':').toLong()
                    put("id", id)
                    put("is_bot", true)
                    put("can_manage_bots", id == manager)
                }
            "getManagedBotAccessSettings" ->
                reply {
                    check(secret.webhookSecret == managerSecret && owner != tester)
                    put("is_access_restricted", !exposeToEveryone)
                    put("added_users", JsonArray(listOf(buildJsonObject { put("id", tester) })))
                }
            "getWebhookInfo" ->
                reply {
                    put("url", webhooks[secret.token] ?: JsonPrimitive(""))
                    put("allowed_updates", JsonArray(listOf(JsonPrimitive("message"))))
                }
            "setWebhook" -> {
                check(body["secret_token"] == JsonPrimitive(secret.webhookSecret))
                webhooks[secret.token] = body["url"] as JsonPrimitive
                installs++
                PilotTelegramResponse.Unknown
            }
            "sendMessage" -> {
                lastMessage = (body["text"] as JsonPrimitive).content
                senders += secret.token.substringBefore(':').toLong()
                if (loseReply) {
                    PilotTelegramResponse.Unknown
                } else {
                    reply {
                        put("message_id", senders.size)
                        put("chat", buildJsonObject { put("id", body["chat_id"]!!) })
                    }
                }
            }
            "setMyName" -> {
                profileWrites++
                pendingName = body["name"] as JsonPrimitive
                if (deferProfile) {
                    PilotTelegramResponse.Unknown
                } else {
                    readbackProfile()
                    PilotTelegramResponse.Reply(JsonPrimitive(true))
                }
            }
            "getMyName" -> reply { put("name", name) }
            "getUserProfilePhotos" ->
                reply {
                    put(
                        "photos",
                        JsonArray(listOf(JsonArray(listOf(buildJsonObject { put("file_id", "fixture-photo") })))),
                    )
                }
            "setMyDescription" -> {
                if (rejectDescription) {
                    PilotTelegramResponse.Rejected
                } else {
                    description = body["description"] as JsonPrimitive
                    PilotTelegramResponse.Reply(JsonPrimitive(true))
                }
            }
            "getMyDescription" -> reply { put("description", description) }
            "setMyShortDescription" -> {
                shortDescription = body["short_description"] as JsonPrimitive
                PilotTelegramResponse.Reply(JsonPrimitive(true))
            }
            "getMyShortDescription" -> reply { put("short_description", shortDescription) }
            "setChatMenuButton" -> {
                button = body["menu_button"] as JsonObject
                PilotTelegramResponse.Reply(JsonPrimitive(true))
            }
            "getChatMenuButton" -> PilotTelegramResponse.Reply(button)
            else -> error("Unexpected emulator method")
        }

    private fun reply(result: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) =
        PilotTelegramResponse.Reply(buildJsonObject(result))

    companion object {
        const val MANAGER_SECRET = "disposable_webhook_fixture_value_only"
    }
}

internal fun testPilotPng(color: Int = 0x783cca): ByteArray =
    ByteArrayOutputStream().use {
        val image = BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB)
        image.setRGB(1, 1, color)
        check(ImageIO.write(image, "png", it))
        it.toByteArray()
    }
