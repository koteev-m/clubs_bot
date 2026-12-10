package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.ManagedBotDelivery
import com.example.bot.data.client.onboarding.ManagedBotEvidence
import com.example.bot.data.client.onboarding.ManagedBotPreviewPolicy
import com.example.bot.data.client.onboarding.ManagedBotSendResult
import com.example.bot.data.client.onboarding.ManagedClubBotPreview
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.telegram.managed.ManagedBotAdapter
import com.example.bot.telegram.managed.ManagedBotFixtureTransport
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
import kotlinx.serialization.json.buildJsonObject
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
            webAppRoutes(allowManagedPreview = true)
            managedFixtureRoutes(fixture)
        }.start(wait = true)
    }
}

private fun Application.managedFixtureRoutes(fixture: ManagedFixture) {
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
                    put("initData", fixtureSign(persona, token))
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

private class ManagedBrowserSeed : GuestCabinetRoutesFixture() {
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
                val left = prepare(source, customer = RECIPIENT, eventId = 9100L + index * 1000)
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
        lateinit var a: String
        lateinit var b: String
        withGuestApp(source, fixture) {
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
        }
        val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=${fixture.club}")
        return ManagedFixtureClub(scenario, fixture.club.toLong(), client, owner, bot, "observed_${bot}_bot", a, b)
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
)

private fun fixtureSign(
    user: Long,
    token: String,
): String =
    WebAppInitDataTestHelper.createInitData(
        token,
        mapOf(
            "user" to WebAppInitDataTestHelper.encodeUser(user, "fixture_user", "Тестовый", "Пользователь"),
            "auth_date" to Instant.now().epochSecond.toString(),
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
