package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.ManagedBotPilot
import com.example.bot.data.client.onboarding.ManagedBotPilotScope
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installClientContextAuth
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.telegram.managed.ManagedTelegramIdentity
import com.example.bot.webapp.TEST_BOT_TOKEN
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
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
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse

open class ManagedBotPilotRoutesTest : ManagedClubBotPreviewFixture() {
    private var pilotAuthentication: Instant? = null

    override fun signingInstant(): Instant = pilotAuthentication ?: super.signingInstant()

    @Test
    fun `V113 upgrades add empty pilot storage once and conserve existing authorities`() =
        databaseAt("113") { source ->
            val fixture = prepare(source)
            seedPrimaryUpdate(source)
            val tables =
                listOf("client_role_assignments", "client_business_owners", "webhook_update_dedup", "managed_club_bots")
            val before = tables.associateWith { source.scalar("SELECT COUNT(*) FROM $it") }
            val dialect =
                if (source.connection.use { it.metaData.databaseProductName } ==
                    "PostgreSQL"
                ) {
                    "postgresql"
                } else {
                    "h2"
                }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "114"))
            assertEquals(
                "114",
                source.scalar("SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"),
            )
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_intents"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_updates"))
            assertEquals(before, tables.associateWith { source.scalar("SELECT COUNT(*) FROM $it") })
            val reserved = seedV114Reservation(source, fixture.club)
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "115"))
            assertEquals(
                "observed_clubs_bot",
                source.scalar("SELECT username FROM managed_bot_pilot_intents WHERE id='$reserved'"),
            )
            assertEquals(
                "1",
                source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_updates WHERE intent_id='$reserved'"),
            )
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_connections"))

            assertEquals(
                "115",
                source.scalar("SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"),
            )
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_controls"))
            assertEquals(before, tables.associateWith { source.scalar("SELECT COUNT(*) FROM $it") })
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "116"))
            val prior = tables + listOf("managed_bot_pilot_intents", "managed_bot_pilot_controls")
            val counts = prior.associateWith { source.scalar("SELECT COUNT(*) FROM $it") }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "117"))
            assertEquals(counts, prior.associateWith { source.scalar("SELECT COUNT(*) FROM $it") })
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_bot_controls"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_bot_installations"))
            assertEquals(
                "117",
                source.scalar("SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"),
            )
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
        }

    private fun seedV114Reservation(
        source: DataSource,
        club: String,
    ): UUID {
        val id = UUID.randomUUID()
        val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club").toLong()
        val owner = source.scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT").toLong()
        source.connection.use { connection ->
            val sql =
                "INSERT INTO managed_bot_pilot_intents " +
                    "(id,manager_bot_id,client_id,club_id,creator_id,owner_ref," +
                    "created_at,expires_at,bot_id,username,confirmed_at) " +
                    "VALUES(?,?,?,?,?,'fixture_owner',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP," +
                    "?,'observed_clubs_bot',CURRENT_TIMESTAMP)"
            connection.prepareStatement(sql).use { statement ->
                statement.setObject(1, id)
                statement.setLong(2, MANAGER_BOT)
                statement.setLong(3, client)
                statement.setLong(4, club.toLong())
                statement.setLong(5, owner)
                statement.setLong(6, FIRST_BOT)
                assertEquals(1, statement.executeUpdate())
            }
            val event = "INSERT INTO managed_bot_pilot_updates VALUES(?,?,?,'OBSERVED',?)"
            connection.prepareStatement(event).use { stmt ->
                stmt.setLong(1, MANAGER_BOT)
                stmt.setLong(2, UPDATE)
                stmt.setObject(3, id)
                stmt.setLong(4, FIRST_BOT)
                assertEquals(1, stmt.executeUpdate())
            }
        }
        return id
    }

    @Test
    fun `manager ingress pairs documented events and owner binds an explicitly selected identity once`() =
        database { source ->
            val club = prepare(source).club
            val other = prepare(source, customer = FOREIGN, eventId = 8951).club
            seedPrimaryUpdate(source)
            val clock = PilotClock()
            var checks = 0
            withPilot(
                source,
                club,
                clock,
                ManagedTelegramIdentity {
                    checks++
                    "observed_clubs_bot"
                },
            ) {
                val base = pilotPath(club)
                val start = ok("$base/begin", RECIPIENT, empty)
                assertEquals("AWAITING_START", start.string("status"))
                val intent = start.string("intent")
                assertEquals("https://t.me/pilot_manager_bot?start=mb_$intent", start.string("managerStartUrl"))
                assertEquals(start, ok("$base/begin", RECIPIENT, empty))
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/begin", FOREIGN, empty).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("${pilotPath(other)}/begin", RECIPIENT, empty).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    webhook(start(UPDATE, RECIPIENT, clock.now, intent), secret = "wrong").status,
                )
                webhook(start(UPDATE, FOREIGN, clock.now, intent))
                assertEquals("AWAITING_START", ok(base, RECIPIENT).string("status"))
                val keyboard =
                    Json
                        .parseToJsonElement(
                            webhook(start(UPDATE, RECIPIENT, clock.now, intent)).bodyAsText(),
                        ).jsonObject
                assertEquals("sendMessage", keyboard.string("method"))
                assertEquals(RECIPIENT.toString(), keyboard.string("chat_id"))
                assertEquals(true, keyboard.toString().contains("request_managed_bot"))
                assertEquals("{\"ok\":true}", webhook(start(UPDATE, RECIPIENT, clock.now, intent)).bodyAsText())
                assertEquals("ARMED", ok(base, RECIPIENT).string("status"))
                val oldDate = clock.now
                clock.advance(10)
                webhook(observed(301, RECIPIENT, FIRST_BOT))
                // The initial webhook result may have been lost after the committed Start.
                val beforeRecovery = ok(base, RECIPIENT)
                assertEquals(
                    "https://t.me/pilot_manager_bot?start=mb_$intent",
                    beforeRecovery.string("managerStartUrl"),
                )
                assertEquals("{\"ok\":true}", webhook(start(993, FOREIGN, clock.now, intent)).bodyAsText())
                val recovered =
                    Json
                        .parseToJsonElement(
                            webhook(start(994, RECIPIENT, clock.now, intent)).bodyAsText(),
                        ).jsonObject
                assertEquals(keyboard, recovered)
                assertEquals(beforeRecovery, ok(base, RECIPIENT))
                // A creation in the original arming second remains out of scope.
                webhook(created(302, RECIPIENT, FIRST_BOT, oldDate))
                webhook(created(303, FOREIGN, FIRST_BOT, clock.now))
                webhook(created(304, RECIPIENT, FIRST_BOT, clock.now, privateChat = false))
                webhook(observed(305, RECIPIENT, PRIMARY_BOT))
                webhook(created(306, RECIPIENT, PRIMARY_BOT, clock.now))
                assertEquals(JsonArray(emptyList()), ok(base, RECIPIENT)["candidates"])
                webhook(created(307, RECIPIENT, FIRST_BOT, clock.now))
                webhook(created(308, RECIPIENT, SECOND_BOT, clock.now))
                webhook(observed(309, RECIPIENT, SECOND_BOT))
                val choices = ok(base, RECIPIENT)
                assertEquals(
                    JsonArray(listOf(JsonPrimitive(FIRST_BOT.toString()), JsonPrimitive(SECOND_BOT.toString()))),
                    choices["candidates"],
                )
                assertEquals("{\"ok\":true}", webhook(start(995, RECIPIENT, clock.now, intent)).bodyAsText())
                webhook(observed(301, RECIPIENT, FIRST_BOT))
                assertEquals(choices, ok(base, RECIPIENT))
                val selection =
                    obj(
                        "intent" to intent,
                        "version" to choices.string("version"),
                        "botId" to FIRST_BOT.toString(),
                    )
                assertEquals("observed_clubs_bot", ok("$base/candidate", RECIPIENT, selection).string("username"))
                val command = confirmed(selection)
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/confirm", FOREIGN, command).status)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$base/confirm", RECIPIENT, confirmed(selection, "suggested_clubs_bot")).status,
                )
                val bound = ok("$base/confirm", RECIPIENT, command)
                assertEquals("AWAITING_PROVISIONING", bound.string("status"))
                assertEquals(FIRST_BOT.toString(), bound.string("botId"))
                assertEquals(bound, ok("$base/confirm", RECIPIENT, command))
                assertEquals(3, checks)
                webhook(observed(301, RECIPIENT, FIRST_BOT))
                assertEquals(bound, ok(base, RECIPIENT))
                webhook(observed(310, FOREIGN, FIRST_BOT))
                assertEquals("REVIEW_REQUIRED", ok(base, RECIPIENT).string("status"))
                assertEquals(HttpStatusCode.Conflict, requestAs("$base/confirm", RECIPIENT, command).status)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM webhook_update_dedup WHERE update_id=$UPDATE"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_club_bot_grants"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM managed_club_bots"))
                assertFalse(ok(base, RECIPIENT).toString().contains(PILOT_WEBHOOK_SECRET))
            }
            withPilot(source, club, clock, ManagedTelegramIdentity { error("replay reached Telegram") }) {
                val base = pilotPath(club)
                val before = ok(base, RECIPIENT)
                assertEquals("REVIEW_REQUIRED", before.string("status"))
                webhook(observed(310, FOREIGN, FIRST_BOT))
                assertEquals(before, ok(base, RECIPIENT))
            }
        }

    @Test
    fun `expiry during external lookup invalidates proof before the reservation`() =
        database { source ->
            val club = prepare(source).club
            val clock = PilotClock()
            var expiredInsideLookup = false
            withPilot(
                source,
                club,
                clock,
                ManagedTelegramIdentity {
                    clock.advance(30)
                    expiredInsideLookup = true
                    "observed_clubs_bot"
                },
            ) {
                val base = pilotPath(club)
                val started = ok("$base/begin", RECIPIENT, empty)
                val intent = started.string("intent")
                source.connection.use { connection ->
                    connection.prepareStatement("UPDATE managed_bot_pilot_intents SET expires_at=?").use { statement ->
                        statement.setObject(1, clock.now.plusSeconds(15).atOffset(ZoneOffset.UTC))
                        assertEquals(1, statement.executeUpdate())
                    }
                }
                webhook(start(1, RECIPIENT, clock.now, intent))
                clock.advance(4)
                webhook(created(2, RECIPIENT, FIRST_BOT, clock.now))
                webhook(observed(3, RECIPIENT, FIRST_BOT))
                val state = ok(base, RECIPIENT)
                val selection =
                    obj(
                        "intent" to intent,
                        "version" to state.string("version"),
                        "botId" to FIRST_BOT.toString(),
                    )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$base/confirm", RECIPIENT, confirmed(selection)).status,
                )
                assertEquals(true, expiredInsideLookup)
                assertEquals("EXPIRED", ok(base, RECIPIENT).string("status"))
                webhook(observed(4, RECIPIENT, SECOND_BOT))
                assertEquals(
                    "0",
                    source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_intents WHERE confirmed_at IS NOT NULL"),
                )
            }
        }

    @Test
    fun `new ambiguous owner or token signals invalidate previously paired candidates`() =
        database { source ->
            val club = prepare(source).club
            val clock = PilotClock()
            withPilot(source, club, clock, ManagedTelegramIdentity { error("blocked candidate reached Telegram") }) {
                val base = pilotPath(club)
                val intent = ok("$base/begin", RECIPIENT, empty).string("intent")
                webhook(start(1, RECIPIENT, clock.now, intent))
                clock.advance(3)
                webhook(created(2, RECIPIENT, FIRST_BOT, clock.now))
                webhook(observed(3, RECIPIENT, FIRST_BOT))
                webhook(created(4, RECIPIENT, SECOND_BOT, clock.now))
                webhook(observed(5, RECIPIENT, SECOND_BOT))
                assertEquals(2, (ok(base, RECIPIENT)["candidates"] as JsonArray).size)
                webhook(observed(6, FOREIGN, FIRST_BOT))
                webhook(observed(7, RECIPIENT, SECOND_BOT))
                val state = ok(base, RECIPIENT)
                assertEquals(JsonArray(emptyList()), state["candidates"])
                val selection =
                    obj(
                        "intent" to intent,
                        "version" to state.string("version"),
                        "botId" to FIRST_BOT.toString(),
                    )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$base/confirm", RECIPIENT, confirmed(selection)).status,
                )
            }
        }

    @Test
    fun `ownership loss during external identity lookup prevents binding`() =
        database { source ->
            val club = prepare(source).club
            val clock = PilotClock()
            withPilot(
                source,
                club,
                clock,
                ManagedTelegramIdentity {
                    source.connection.use { c ->
                        c.createStatement().use {
                            it.executeUpdate("UPDATE client_business_owners SET member_version=member_version+1")
                        }
                    }
                    "observed_clubs_bot"
                },
            ) {
                val base = pilotPath(club)
                val intent = ok("$base/begin", RECIPIENT, empty).string("intent")
                webhook(start(1, RECIPIENT, clock.now, intent))
                clock.advance(3)
                webhook(created(2, RECIPIENT, FIRST_BOT, clock.now))
                webhook(observed(3, RECIPIENT, FIRST_BOT))
                val version = ok(base, RECIPIENT).string("version")
                val selection = obj("intent" to intent, "version" to version, "botId" to FIRST_BOT.toString())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$base/confirm", RECIPIENT, confirmed(selection)).status,
                )
                assertEquals(
                    "0",
                    source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_intents WHERE confirmed_at IS NOT NULL"),
                )
            }
        }

    @Test
    fun `a retired manager namespace cannot carry a delayed proof to another club of the same owner`() =
        database { source ->
            val fixture = prepare(source)
            val clock = PilotClock()
            val noLookup = ManagedTelegramIdentity { error("Unconfirmed identity must not reach lookup") }
            val first = pilotPath(fixture.club)
            val second = pilotPath(fixture.other)
            var retired = ""
            withPilot(source, fixture.club, clock, noLookup) {
                retired = ok("$first/begin", RECIPIENT, empty).string("intent")
                webhook(start(600, RECIPIENT, clock.now, retired))
                source.connection.use { connection ->
                    val expire = "UPDATE managed_bot_pilot_intents SET expires_at=? WHERE id=?"
                    connection.prepareStatement(expire).use { stmt ->
                        stmt.setObject(1, clock.now.minusSeconds(1).atOffset(ZoneOffset.UTC))
                        stmt.setObject(2, UUID.fromString(retired))
                        assertEquals(1, stmt.executeUpdate())
                    }
                }
                webhook(observed(605, RECIPIENT, FIRST_BOT))
                webhook(created(606, RECIPIENT, FIRST_BOT, clock.now))
                val pending = ok(first, RECIPIENT)
                assertEquals("EXPIRED", pending.string("status"))
                assertEquals(JsonArray(emptyList()), pending["candidates"])
                val cancel =
                    JsonObject(
                        obj("intent" to retired, "version" to pending.string("version")) +
                            ("confirmed" to JsonPrimitive(true)),
                    )
                assertEquals("CANCELLED", ok("$first/cancel", RECIPIENT, cancel).string("status"))
                assertEquals("CANCELLED", ok("$first/cancel", RECIPIENT, cancel).string("status"))
            }
            withPilot(source, fixture.other, clock, noLookup) {
                assertEquals(HttpStatusCode.NotFound, requestAs("$second/begin", RECIPIENT, empty).status)
            }
            withPilot(source, fixture.other, clock, noLookup, MANAGER_BOT + 50) {
                val id = ok("$second/begin", RECIPIENT, empty).string("intent")
                webhook(start(600, RECIPIENT, clock.now, retired))
                assertEquals("AWAITING_START", ok(second, RECIPIENT).string("status"))
                webhook(start(600, RECIPIENT, clock.now, id))
                clock.advance(2)
                webhook(observed(602, RECIPIENT, SECOND_BOT))
                assertEquals(JsonArray(emptyList()), ok(second, RECIPIENT)["candidates"])
            }
            withPilot(source, fixture.club, clock, noLookup) {
                webhook(observed(602, RECIPIENT, FIRST_BOT))
                webhook(created(601, RECIPIENT, FIRST_BOT, clock.now))
                assertEquals("CANCELLED", ok(first, RECIPIENT).string("status"))
            }
            withPilot(source, fixture.other, clock, noLookup, MANAGER_BOT + 50) {
                webhook(created(601, RECIPIENT, SECOND_BOT, clock.now))
                val current = ok(second, RECIPIENT)
                assertEquals(JsonArray(listOf(JsonPrimitive(SECOND_BOT.toString()))), current["candidates"])
                assertEquals(
                    "0",
                    source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_intents WHERE bot_id IS NOT NULL"),
                )
            }
        }

    @Test
    fun `concurrent confirmations reserve exactly one explicitly selected candidate`() =
        database { source ->
            val club = prepare(source).club
            val clock = PilotClock()
            val identity = ManagedTelegramIdentity { "observed_clubs_bot" }
            withPilot(source, club, clock, identity) {
                val base = pilotPath(club)
                val intent = ok("$base/begin", RECIPIENT, empty).string("intent")
                webhook(start(500, RECIPIENT, clock.now, intent))
                clock.advance(2)
                for ((index, bot) in listOf(FIRST_BOT, SECOND_BOT).withIndex()) {
                    webhook(created(501L + index * 2, RECIPIENT, bot, clock.now))
                    webhook(observed(502L + index * 2, RECIPIENT, bot))
                }
                val version = ok(base, RECIPIENT).string("version")
                val commands =
                    listOf(FIRST_BOT, SECOND_BOT).map {
                        confirmed(obj("intent" to intent, "version" to version, "botId" to it.toString()))
                    }
                val statuses =
                    coroutineScope {
                        val pending = commands.map { async { requestAs("$base/confirm", RECIPIENT, it).status } }
                        pending.map { it.await() }
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), statuses.toSet())
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM managed_bot_pilot_intents WHERE bot_id IS NOT NULL"),
                )
                assertEquals("AWAITING_PROVISIONING", ok(base, RECIPIENT).string("status"))
            }
        }

    private fun withPilot(
        source: DataSource,
        club: String,
        clock: PilotClock,
        identity: ManagedTelegramIdentity,
        manager: Long = MANAGER_BOT,
        block: suspend ApplicationTestBuilder.() -> Unit,
    ) = testApplication {
        application {
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            val platform = TrustedBotConnection("platform", ClientAudience.Platform) { TEST_BOT_TOKEN }
            installClientContextAuth(platform, includePlatformOnboarding = false)
            val pilot =
                ManagedBotPilot(source, ManagedBotPilotScope(manager, PRIMARY_BOT, club.toLong(), RECIPIENT), clock)
            managedBotPilotRoutes(platform, pilot, identity, PILOT_WEBHOOK_SECRET, "pilot_manager_bot")
        }
        pilotAuthentication = clock.initial
        try {
            block()
        } finally {
            pilotAuthentication = null
        }
    }

    private fun pilotPath(club: String) = "/api/client/clubs/$club/managed-bot-pilot"

    private suspend fun ApplicationTestBuilder.webhook(
        body: JsonObject,
        secret: String = PILOT_WEBHOOK_SECRET,
    ) = client.post("/telegram/managed-bot-pilot") {
        header("X-Telegram-Bot-Api-Secret-Token", secret)
        setBody(body.toString())
    }
}

@Tag("it")
class ManagedBotPilotPostgresIT : ManagedBotPilotRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

internal val empty = JsonObject(emptyMap())
private const val PILOT_WEBHOOK_SECRET = "disposable_webhook_fixture_value_only"

internal fun confirmed(
    selection: JsonObject,
    username: String = "observed_clubs_bot",
) = JsonObject(
    selection + ("username" to JsonPrimitive(username)) + ("confirmed" to JsonPrimitive(true)),
)

private fun pilotUser(
    id: Long,
    bot: Boolean,
) = buildJsonObject {
    put("id", id)
    put("is_bot", bot)
    put("first_name", "Fixture")
}

internal fun observed(
    updateId: Long,
    user: Long,
    bot: Long,
) = buildJsonObject {
    put("update_id", updateId)
    put(
        "managed_bot",
        buildJsonObject {
            put("user", pilotUser(user, false))
            put("bot", pilotUser(bot, true))
        },
    )
}

internal fun start(
    update: Long,
    user: Long,
    date: Instant,
    intent: String,
) = message(update, user, date, true, "text", JsonPrimitive("/start mb_$intent"))

internal fun created(
    update: Long,
    user: Long,
    bot: Long,
    date: Instant,
    privateChat: Boolean = true,
) = message(
    update,
    user,
    date,
    privateChat,
    "managed_bot_created",
    buildJsonObject { put("bot", pilotUser(bot, true)) },
)

internal fun message(
    update: Long,
    user: Long,
    date: Instant,
    privateChat: Boolean,
    type: String,
    content: kotlinx.serialization.json.JsonElement,
) = buildJsonObject {
    put("update_id", update)
    put(
        "message",
        buildJsonObject {
            put("message_id", update)
            put("from", pilotUser(user, false))
            put("date", date.epochSecond)
            put(
                "chat",
                buildJsonObject {
                    put("id", user)
                    put("type", if (privateChat) "private" else "group")
                },
            )
            put(type, content)
        },
    )
}

internal class PilotClock : Clock() {
    val initial: Instant = Instant.now().truncatedTo(ChronoUnit.MICROS)
    var now: Instant = initial
        private set

    fun advance(seconds: Long) {
        now = now.plusSeconds(seconds)
    }

    override fun getZone(): ZoneId = ZoneOffset.UTC

    override fun withZone(zone: ZoneId): Clock = fixed(now, zone)

    override fun instant(): Instant = now
}
