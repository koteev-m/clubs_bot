package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.ClubBotRelease
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.ManagedBotDelivery
import com.example.bot.data.client.onboarding.ManagedBotEvidence
import com.example.bot.data.client.onboarding.ManagedBotPilot
import com.example.bot.data.client.onboarding.ManagedBotPilotScope
import com.example.bot.data.client.onboarding.ManagedBotPreviewPolicy
import com.example.bot.data.client.onboarding.ManagedBotProvisioning
import com.example.bot.data.client.onboarding.ManagedBotSendResult
import com.example.bot.data.client.onboarding.ManagedClubBotPreview
import com.example.bot.data.client.onboarding.PilotLease
import com.example.bot.data.client.onboarding.PilotOwnerProof
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.telegram.managed.ManagedBotAdapter
import com.example.bot.telegram.managed.ManagedBotFixtureTransport
import com.example.bot.telegram.managed.ManagedTelegramIdentity
import com.example.bot.telegram.managed.PilotProvisioningTransport
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.webapp.WebAppInitDataTestHelper
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.h2.jdbcx.JdbcDataSource
import java.sql.Connection
import java.time.Instant
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import javax.sql.DataSource

object ManagedBotBrowserFixture {
    @JvmStatic
    fun main(args: Array<String>) {
        check(System.getenv("CLB_MANAGED_BROWSER_FIXTURE") == "synthetic")
        val fixture = ManagedBrowserSeed().build()
        embeddedServer(Netty, host = "127.0.0.1", port = FIXTURE_PORT) {
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
            clientContextRoutes(
                JdbcClientContextRepository(fixture.source),
                platform,
                JdbcClientOnboardingRepository(fixture.source, PLATFORM_OWNER),
                botUsername = "synthetic_platform_bot",
                configuredOwnerId = PLATFORM_OWNER,
                managedBotPreview = fixture.preview,
            )
            platformOwnerRoutes(PLATFORM_OWNER) { TEST_BOT_TOKEN }
            managedClubBotPreviewRoutes(platform, fixture.preview, fixture.telegram.adapter)
            guestCabinetRoutes(
                GuestCabinetRepository(
                    fixture.source,
                    null,
                    phoneCipher = PhoneCipher("disposable managed browser fixture"),
                    publication = GuestPublication(fixture.clubs.map { it.id }.toSet()),
                ),
            ) { TEST_BOT_TOKEN }
            val pilotScenario = System.getenv("CLB_JOINT_PILOT_SCENARIO")
            val pilotClub = fixture.clubs.singleOrNull { it.scenario == pilotScenario && it.persona == "owner" }
            webAppRoutes(allowManagedPreview = true, allowManagedPilot = pilotClub != null)
            val pilotClock = if (pilotClub != null) PilotClock() else null
            if (pilotClub != null && pilotClock != null) installPilotFixture(platform, fixture, pilotClub, pilotClock)
            if (System.getenv("CLB_SELF_SERVICE_FIXTURE") == "synthetic") {
                val http = ClubBotHttpFixture()
                val targets =
                    fixture.clubs.filter { it.persona == "owner" && it.scenario in setOf("chromium", "webkit") }.map {
                        val bot = if (it.scenario == "chromium") 803001L else 803002L
                        ClubBotRelease(http.manager, it.client.toLong(), it.id, bot)
                    }
                val clubs = fixture.clubs.map { it.id }.toSet()
                http.install(this, fixture.source, platform, clubs, releases = targets.toSet())
                routing {
                    post("/fixture/club-menu/readback") {
                        // Accept the write, lose readback, then fail the owner's first manual check.
                        http.failMenuReadback = true
                        http.service.supervise()
                        http.failNext = "getChatMenuButton"
                        call.respond(HttpStatusCode.NoContent)
                    }
                    get("/fixture/club-menu/calls") {
                        call.respond(JsonArray(http.calls.map { JsonPrimitive(it) }))
                    }
                    get("/fixture/club-bot/{bot}/{persona}") {
                        call.safeOnboarding {
                            val bot = call.positiveId("bot")
                            val user = PERSONAS[call.parameters["persona"]] ?: invalidFixture()
                            buildJsonObject {
                                put("initData", http.sign(bot, user))
                                put("entry", http.entry(bot))
                                put("webhook", http.secrets[bot])
                                put("user", user)
                            }
                        }
                    }
                }
            }
            managedFixtureRoutes(fixture, pilotClock?.initial)
        }.start(wait = true)
    }
}

private fun Application.installPilotFixture(
    platform: TrustedBotConnection,
    fixture: ManagedFixture,
    club: ManagedFixtureClub,
    clock: PilotClock,
) {
    val owner = checkNotNull(PERSONAS[club.persona])
    val scope = ManagedBotPilotScope(MANAGER_BOT, TEST_BOT_TOKEN.substringBefore(':').toLong(), club.id, owner)
    val pilot = ManagedBotPilot(fixture.source, scope, clock)
    val storage = EmulatedPilot(MANAGER_BOT, owner, CABINET_GUEST)
    val service = ManagedBotProvisioning(fixture.source, scope, setOf(CABINET_GUEST), clock)
    val transport = PilotProvisioningTransport(service, storage, storage, "https://pilot.example.test", clock)
    managedBotPilotRoutes(
        platform,
        pilot,
        ManagedTelegramIdentity { bot -> club.username.takeIf { bot == club.bot } },
        storage.managerSecret,
        "pilot_manager_bot",
    )
    managedBotProvisioningRoutes(platform, service, transport) { PilotOwnerProof(it, clock.now) }
    val event = AtomicLong(1200)
    routing {
        post("/fixture/pilot/candidate/{intent}") {
            call.safeOnboarding {
                val id = UUID.fromString(call.parameters["intent"] ?: invalidFixture())
                pilot.receive(
                    com.example.bot.data.client.onboarding.ManagedBotPilotSignal.Start(
                        event.incrementAndGet(),
                        owner,
                        id,
                        clock.now,
                    ),
                )
                clock.advance(2)
                pilot.receive(
                    com.example.bot.data.client.onboarding.ManagedBotPilotSignal.Observed(
                        event.incrementAndGet(),
                        owner,
                        club.bot,
                    ),
                )
                pilot.receive(
                    com.example.bot.data.client.onboarding.ManagedBotPilotSignal.Created(
                        event.incrementAndGet(),
                        owner,
                        club.bot,
                        clock.now,
                    ),
                )
                buildJsonObject { put("received", true) }
            }
        }
        get("/fixture/pilot/identity/{persona}/{entry}/{epoch}") {
            call.safeOnboarding {
                val user = PERSONAS[call.parameters["persona"]] ?: invalidFixture()
                val id = UUID.fromString(call.parameters["entry"] ?: invalidFixture())
                val epoch = call.parameters["epoch"]?.toLongOrNull() ?: invalidFixture()
                val lease = service.resolve(id, epoch)
                if (clock.now.epochSecond <= lease.startedAt.epochSecond) clock.advance(1)
                val token = storage.child(lease).token
                val data =
                    WebAppInitDataTestHelper.createInitData(
                        token,
                        mapOf(
                            "user" to WebAppInitDataTestHelper.encodeUser(user),
                            "auth_date" to clock.now.epochSecond.toString(),
                        ),
                    )
                buildJsonObject { put("initData", data) }
            }
        }
        post("/fixture/pilot/reply/{entry}/{epoch}") {
            call.safeOnboarding {
                val id = UUID.fromString(call.parameters["entry"] ?: invalidFixture())
                val epoch = call.parameters["epoch"]?.toLongOrNull() ?: invalidFixture()
                val lease: PilotLease = service.resolve(id, epoch)
                transport.ingress(
                    id,
                    epoch,
                    storage.child(lease).webhookSecret,
                    message(event.incrementAndGet(), CABINET_GUEST, clock.now, true, "text", JsonPrimitive("/start")),
                )
                buildJsonObject { put("received", true) }
            }
        }
    }
}

private fun Application.managedFixtureRoutes(
    fixture: ManagedFixture,
    pilotAuthentication: Instant?,
) {
    routing {
        // These routes supply only synthetic Telegram inputs and assertion data, never Club API responses.
        get("/fixture/managed/seed/{scenario}") {
            val clubs = fixture.clubs.filter { it.scenario == call.parameters["scenario"] }
            call.respond(
                JsonArray(
                    clubs.map { club ->
                        buildJsonObject {
                            put("clubId", club.id.toString())
                            put("clientId", club.client)
                            put("owner", club.persona)
                            put("guestA", club.guestA)
                            put("guestB", club.guestB)
                            club.inputs.forEach { (key, value) -> put(key, value) }
                            put("observedUsername", club.username)
                        }
                    },
                ),
            )
        }
        get("/fixture/managed/identity/{persona}") {
            call.safeOnboarding {
                val persona = PERSONAS[call.parameters["persona"]] ?: invalidFixture()
                val entry = call.request.queryParameters["entry"]?.let(UUID::fromString)
                val token = if (entry == null) TEST_BOT_TOKEN else fixture.telegram.token(entry)
                buildJsonObject {
                    put("initData", fixtureSign(persona, token, pilotAuthentication ?: Instant.now()))
                }
            }
        }
        post("/fixture/managed/candidate/{club}") {
            call.safeOnboarding {
                val club =
                    fixture.clubs.singleOrNull { it.id.toString() == call.parameters["club"] } ?: invalidFixture()
                fixture.telegram.confirmCandidate(club)
                buildJsonObject { put("received", true) }
            }
        }
        post("/fixture/managed/{action}/{entry}") {
            call.safeOnboarding {
                val id = UUID.fromString(call.parameters["entry"])
                val action = call.parameters["action"]
                when (action) {
                    "queue" -> fixture.telegram.queue(id)
                    "send" -> fixture.telegram.adapter.sendOne(id)
                    else -> invalidFixture()
                }.let { performed -> buildJsonObject { put("performed", performed) } }
            }
        }
        get("/fixture/managed/outbox/{entry}") {
            val connection = UUID.fromString(call.parameters["entry"])
            call.respond(fixture.source.connection.use { db -> db.outbox(connection) })
        }
        get("/fixture/managed/live") { call.respond(HttpStatusCode.NoContent) }
    }
}

private fun invalidFixture(): Nothing =
    throw com.example.bot.data.client.onboarding
        .OnboardingFailure("not_found")

private class ManagedBrowserSeed : GuestListRegistrationFixture() {
    fun build(): ManagedFixture {
        val source =
            JdbcDataSource().apply {
                setURL("jdbc:h2:mem:managed_browser;MODE=PostgreSQL;DATABASE_TO_UPPER=false;DB_CLOSE_DELAY=-1")
                user = "sa"
                password = ""
            }
        migrateBookingRulesFixture(source, "h2")
        val clubs =
            SCENARIOS.flatMapIndexed { index, scenario ->
                val left =
                    prepare(
                        source,
                        currentNight = System.getenv("CLB_SELF_SERVICE_FIXTURE") == "synthetic",
                        customer = RECIPIENT,
                        eventId =
                            9100L + index * 1000,
                    )
                val right = prepare(source, customer = FOREIGN, eventId = 9200L + index * 1000)
                listOf(
                    managedClub(source, left, scenario, "owner", BOOKING_BOT_ID + index * 2L),
                    managedClub(source, right, scenario, "foreign", BOOKING_BOT_ID + index * 2L + 1),
                )
            }
        val preview =
            ManagedClubBotPreview(
                source,
                ManagedBotPreviewPolicy(
                    MANAGER_BOT,
                    clubs.map { it.id }.toSet(),
                    clubs.associate {
                        it.id to
                            setOf(CABINET_GUEST, GUEST_B)
                    },
                ),
            )
        return ManagedFixture(source, clubs, preview, ManagedFixtureTelegram(preview))
    }

    private fun managedClub(
        source: DataSource,
        fixture: Fixture,
        scenario: String,
        owner: String,
        bot: Long,
    ): ManagedFixtureClub {
        val inputs = mutableMapOf<String, String>()
        val matrix = System.getenv("CLB_SELF_SERVICE_FIXTURE") == "synthetic" && owner == "owner"
        lateinit var a: String
        lateinit var b: String
        withGuestApp(
            source,
            fixture,
            guestTime = if (matrix) Instant.now().plusSeconds(4) else fixture.start.minusSeconds(60),
        ) {
            val root = "/api/guest-cabinet/clubs/${fixture.club}"

            suspend fun book(
                guest: Long,
                table: String,
            ): String {
                val hold = ok("$root/holds", guest, obj("nightId" to fixture.night, "tableId" to table))
                return ok("$root/bookings", guest, confirmation(fixture, hold, 3)).string("id")
            }
            a = book(CABINET_GUEST, fixture.table)
            b = book(GUEST_B, fixture.otherTable)
            if (matrix) {
                val roster = "$C/clubs/${fixture.club}/managers"
                val staff =
                    ok(
                        roster,
                        SECOND_MANAGER,
                    ).getValue("assignments").jsonArray.single().jsonObject.string("id")
                val manager =
                    ok(roster, RECIPIENT)
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id")
                for (permission in listOf("support.reply", "support.status.manage")) {
                    ok(roster, RECIPIENT, supportGrant(ok(roster, RECIPIENT), manager, permission))
                }
                for (permission in listOf("support.view", "support.reply", "support.status.manage")) {
                    ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, permission))
                }
                val list = establish(fixture, A, "Guests")
                inputs["list"] = open(list, A)
                inputs["invitation"] = issueToken(fixture, SECOND_MANAGER, "")
                inputs["night"] = fixture.night
                inputs["table"] = fixture.table
                inputs["arrival"] = fixture.arrival.toString()
                inputs["track"] = (882000 + fixture.club.toLong()).toString()
                seedRelease(source, fixture.club, inputs.getValue("track"))
            }
        }
        val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=${fixture.club}")
        return ManagedFixtureClub(
            scenario,
            fixture.club.toLong(),
            client,
            owner,
            bot,
            "observed_${bot}_bot",
            a,
            b,
            inputs,
        )
    }

    private fun seedRelease(
        source: DataSource,
        club: String,
        id: String,
    ) {
        val account = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        val date = Instant.now()
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "INSERT INTO music_assets(id,kind,bytes,content_type,sha256,size_bytes,created_at,updated_at) " +
                        "VALUES ($id,'AUDIO',?,'audio/mpeg',?,3,'$date','$date')",
                ).use {
                    it.setBytes(1, byteArrayOf(73, 68, 51))
                    it.setString(2, "0".repeat(64))
                    it.executeUpdate()
                }
            connection.createStatement().use { sql ->
                sql.executeUpdate(
                    "INSERT INTO music_items(id,club_id,title,dj,source_type,audio_asset_id,published_at) " +
                        "VALUES ($id,$club,'Релиз $id','Артист','FILE',$id,'$date')",
                )
                sql.executeUpdate(
                    "INSERT INTO club_music_releases(item_id,club_id,creation_key,rights_confirmed_by," +
                        "rights_confirmed_at) " +
                        "VALUES ($id,$club,'${UUID.randomUUID()}',$account,'$date')",
                )
            }
        }
    }
}

private class ManagedFixtureTelegram(
    private val preview: ManagedClubBotPreview,
) {
    private val update = AtomicLong(1000)
    private val transport =
        object : ManagedBotFixtureTransport {
            override fun credential(
                bot: Long,
                revision: Long,
            ): String = fixtureCredential(bot, revision)

            override fun send(
                bot: Long,
                revision: Long,
                delivery: ManagedBotDelivery,
            ): ManagedBotSendResult = ManagedBotSendResult.Unknown
        }
    val adapter = ManagedBotAdapter(preview, MANAGER_BOT, TEST_BOT_TOKEN.substringBefore(':').toLong(), transport)

    suspend fun confirmCandidate(club: ManagedFixtureClub) {
        val user = checkNotNull(PERSONAS[club.persona])
        val principal =
            com.example.bot.data.client.onboarding.OnboardingActor(
                user,
                "platform",
                managerAuthenticatedAt = Instant.now(),
            )
        val request =
            preview
                .state(principal, club.id)
                .getValue("requestId")
                .toString()
                .trim('"')
        adapter.receiveManagerUpdate(
            fixtureCredential(MANAGER_BOT, 1),
            ManagedBotEvidence(update.incrementAndGet(), UUID.fromString(request), user, club.bot, club.username, 1),
        )
    }

    suspend fun token(entry: UUID): String {
        val endpoint = preview.resolve(entry)
        return fixtureCredential(endpoint.botId, endpoint.credentialRevision)
    }

    suspend fun queue(entry: UUID): Boolean =
        adapter.receiveGuestUpdate(entry, token(entry), update.incrementAndGet(), CABINET_GUEST)
}

private data class ManagedFixture(
    val source: DataSource,
    val clubs: List<ManagedFixtureClub>,
    val preview: ManagedClubBotPreview,
    val telegram: ManagedFixtureTelegram,
)

private data class ManagedFixtureClub(
    val scenario: String,
    val id: Long,
    val client: String,
    val persona: String,
    val bot: Long,
    val username: String,
    val guestA: String,
    val guestB: String,
    val inputs: Map<String, String>,
)

private fun fixtureSign(
    user: Long,
    token: String,
    issuedAt: Instant,
): String =
    WebAppInitDataTestHelper.createInitData(
        token,
        mapOf(
            "user" to WebAppInitDataTestHelper.encodeUser(user, "fixture_user", "Тестовый", "Пользователь"),
            "auth_date" to issuedAt.epochSecond.toString(),
        ),
    )

private fun fixtureCredential(
    bot: Long,
    revision: Long,
): String = "$bot:local_managed_fixture_revision_$revision"

private fun Connection.outbox(id: UUID): List<String> =
    prepareStatement("SELECT status FROM managed_club_bot_outbox WHERE connection_id=? ORDER BY update_id").use {
        it.setObject(1, id)
        it.executeQuery().use { rows -> buildList { while (rows.next()) add(rows.getString(1)) } }
    }

private const val FIXTURE_PORT = 54865
private const val PLATFORM_OWNER = 998101L
private const val GUEST_B = 998108L
private const val MANAGER_BOT = 822001L
private const val BOOKING_BOT_ID = 822100L
private val SCENARIOS = listOf("chromium", "webkit")
private val PERSONAS =
    mapOf(
        "owner" to 998102L,
        "foreign" to 998103L,
        "manager" to 998105L,
        "floor" to 998106L,
        "guest-a" to CABINET_GUEST,
        "guest-b" to GUEST_B,
    )
