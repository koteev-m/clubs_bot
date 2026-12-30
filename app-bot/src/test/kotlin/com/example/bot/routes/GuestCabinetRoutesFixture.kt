package com.example.bot.routes

import com.example.bot.clubs.InMemoryClubsRepository
import com.example.bot.data.client.ClientWorkSessions
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.SeasonDevices
import com.example.bot.data.client.onboarding.SeasonPortal
import com.example.bot.data.client.onboarding.ShowcaseRepository
import com.example.bot.data.music.GuestMusicRepository
import com.example.bot.data.music.MusicAssetRepositoryImpl
import com.example.bot.data.privacy.JdbcLegacyClubAccess
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.data.security.ExposedUserRepository
import com.example.bot.data.support.CabinetSupportPermissions
import com.example.bot.data.support.SupportRepository
import com.example.bot.data.support.SupportServiceImpl
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.plugins.installPrivateClubContainment
import com.example.bot.support.SupportReplyDeliveryServiceImpl
import com.example.bot.support.SupportReplyTelegramGateway
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.pengrad.telegrambot.request.BaseRequest
import com.pengrad.telegrambot.response.BaseResponse
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import io.mockk.every
import io.mockk.mockk
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.sql.Database
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID
import javax.sql.DataSource

internal const val CABINET_GUEST = 998107L
internal const val CLUB_DESCRIPTION = "Two halls with live sets"

open class GuestCabinetRoutesFixture : ClientManagerRoutesFixture() {
    protected suspend fun ApplicationTestBuilder.admitGuestBooking(
        fixture: Fixture,
        guest: String,
    ): String {
        val hold =
            ok(
                "$guest/holds",
                CABINET_GUEST,
                obj("nightId" to "8802", "tableId" to fixture.table),
                key = UUID.randomUUID().toString(),
            )
        val booked =
            ok(
                "$guest/bookings",
                CABINET_GUEST,
                confirmation(fixture, hold, 3),
                key = UUID.randomUUID().toString(),
            )
        val desk = "$C/clubs/${fixture.club}/operations"
        val record = ok(desk, THIRD_MANAGER)["bookings"]!!.jsonArray.single().jsonObject
        val mark =
            obj(
                "action" to "mark_arrived",
                "nightId" to "8802",
                "tableId" to fixture.table,
                "bookingId" to booked.string("id"),
                "expectedUpdatedAt" to record.string("updatedAt"),
            )
        ok(desk, THIRD_MANAGER, mark)
        ok(desk, THIRD_MANAGER, mark)
        return booked.string("id")
    }

    protected fun confirmation(
        fixture: Fixture,
        hold: JsonObject,
        count: Int,
    ): JsonObject {
        val rule = hold.getValue("depositRule").jsonObject
        val included = rule.string("includedGuests").toIntOrNull() ?: count
        val amount =
            rule.string("baseMinor").toLong() + (count - included).coerceAtLeast(0) * rule.string("extraMinor").toLong()
        return JsonObject(
            obj(
                "nightId" to fixture.night,
                "holdId" to hold.string("id"),
                "arrivalAt" to fixture.arrival.toString(),
                "depositVersion" to rule.string("version"),
                "expectedDepositMinor" to amount.toString(),
            ) +
                ("guests" to JsonPrimitive(count)),
        )
    }

    protected fun prepare(
        source: DataSource,
        currentNight: Boolean = false,
        customer: Long = RECIPIENT,
        eventId: Long = 8801,
        currentNightSeconds: Long = 6 * 3600L,
    ): Fixture {
        lateinit var fixture: Fixture
        withApp(source) {
            val (club, other) = business(source, customer = customer)
            val nightId = eventId + 1
            val roster = "$C/clubs/$club/managers"
            claim(invite(roster, customer, "CLUB_MANAGER"), SECOND_MANAGER)
            claim(invite(roster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
            val hall =
                ok(
                    "$C/clubs/$club/halls",
                    SECOND_MANAGER,
                    obj("name" to "Зал"),
                )["halls"]!!.jsonArray.single().jsonObject
            val path = "$C/clubs/$club/halls/${hall.string("id")}/tables"
            val ids = mutableListOf<String>()
            for ((index, minimum) in listOf("0", "8000").withIndex()) {
                val revision = source.scalar("SELECT layout_revision FROM halls WHERE club_id=$club")
                val tables =
                    ok(
                        path,
                        SECOND_MANAGER,
                        JsonObject(
                            obj(
                                "label" to "Стол ${index + 1}",
                                "expectedVersion" to revision,
                                "minDeposit" to minimum,
                            ) +
                                ("tableNumber" to JsonPrimitive(index + 1)) + ("capacity" to JsonPrimitive(6)),
                        ),
                    )["halls"]!!.jsonArray.single().jsonObject["tables"]!!.jsonArray
                ids += tables.last().jsonObject.string("id")
            }
            val clientId = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
            val timezone = source.scalar("SELECT timezone FROM clubs WHERE id=$club")
            val date = LocalDate.now(ZoneOffset.UTC).plusDays(1)
            val start =
                if (currentNight) {
                    Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).minusSeconds(120)
                } else {
                    date.atTime(20, 0).toInstant(ZoneOffset.UTC)
                }
            val end =
                if (currentNight) {
                    start.plusSeconds(currentNightSeconds)
                } else {
                    date.plusDays(1).atTime(6, 0).toInstant(ZoneOffset.UTC)
                }
            val arrival =
                if (currentNight) {
                    start.plusSeconds(180)
                } else {
                    date.plusDays(1).atTime(0, 30).toInstant(ZoneOffset.UTC)
                }
            val businessDate = if (currentNight) start.atZone(java.time.ZoneId.of(timezone)).toLocalDate() else date
            source.connection.use { connection ->
                connection.createStatement().use { statement ->
                    listOf(
                        "UPDATE clubs SET description='$CLUB_DESCRIPTION' WHERE id=$club",
                        "UPDATE tables SET active=TRUE WHERE club_id=$club",
                        "INSERT INTO events(id,club_id,start_at,end_at) VALUES ($eventId,$club,'$start','$end')",
                        "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone," +
                            "start_at,end_at,source,status,created_at,updated_at) " +
                            "VALUES ($nightId,$clientId,$club,'$businessDate','$timezone','$start','$end'," +
                            "'EXCEPTION','SCHEDULED','$start','$start')",
                        "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                            "legacy_start_at,legacy_end_at) VALUES ($club,$nightId,$eventId,'$start','$end')",
                        "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,$nightId,$eventId)",
                        "INSERT INTO booking_cutover_fences(club_id,canonical_night_id,booking_table_id) " +
                            "SELECT $club,$nightId,id FROM tables WHERE club_id=$club",
                    ).forEach { statement.executeUpdate(it) }
                }
            }
            fixture = Fixture(club, other, ids.first(), ids.last(), start, arrival, nightId.toString())
        }
        return fixture
    }

    protected fun withGuestApp(
        source: DataSource,
        fixture: Fixture,
        enabled: Boolean = true,
        guestTime: Instant = fixture.start.minusSeconds(60),
        allowedTelegramIds: Set<Long>? = null,
        publication: GuestPublication =
            GuestPublication(setOfNotNull(fixture.club.toLong().takeIf { enabled }), allowedTelegramIds),
        showcase: Boolean = false,
        deskClock: Clock = Clock.systemUTC(),
        musicClock: Clock? = null,
        deviceClock: Clock? = null,
        devices: SeasonDevices = SeasonDevices(),
        community: com.example.bot.data.client.onboarding.SeasonCommunity? = null,
        installExtra: ApplicationTestBuilder.() -> Unit = {},
        block: suspend ApplicationTestBuilder.() -> Unit,
    ) = testApplication {
        installExtra()
        application {
            val clock = deviceClock ?: Clock.fixed(guestTime, ZoneOffset.UTC)
            install(ContentNegotiation) { json() }
            installJsonErrorPages()
            installPrivateClubContainment(JdbcLegacyClubAccess(source)) { null }
            val cipher = PhoneCipher("disposable checkout fixture key")
            val clubId = fixture.club.toLong()
            val cabinet =
                GuestCabinetRepository(
                    source,
                    clubId.takeIf { enabled },
                    clock,
                    cipher,
                    publication = publication,
                    devices = devices,
                    community = community,
                )
            if (deviceClock != null) seasonPortalRoutes(SeasonPortal(source, devices, publication, clock))
            guestCabinetRoutes(cabinet) { TEST_BOT_TOKEN }
            val authority = GuestProgramAuthority(source, musicClock ?: clock, devices = devices, community = community)
            guestProgramRoutes(authority) { TEST_BOT_TOKEN }
            val db = Database.connect(source)
            guestInvitationRoutes(
                GuestInvitationRepository(source, authority, clock),
                cabinet,
                "synthetic_bot",
            ) { TEST_BOT_TOKEN }
            guestListRegistrationRoutes(
                com.example.bot.data.client.onboarding
                    .GuestListRegistrationRepository(source, clock),
                cabinet,
                "synthetic_bot",
            ) { TEST_BOT_TOKEN }
            guestMusicRoutes(
                GuestMusicRepository(
                    source,
                    clubId.takeIf { enabled },
                    authority,
                    clock = musicClock ?: clock,
                    publication = publication,
                ),
                MusicAssetRepositoryImpl(db),
                requireGuestAccess = cabinet::requireGuestAccess,
            ) { TEST_BOT_TOKEN }
            for (scope in publication.clubIds + clubId) {
                val repository = SupportRepository(db, publishedClubId = scope)
                val support = SupportServiceImpl(repository)
                val clubs = InMemoryClubsRepository(emptyList())

                fun installSupport(
                    selected: Long?,
                    legacy: Boolean = false,
                ) = supportRoutes(
                    supportService = support,
                    staffSupportReadService = support,
                    userRepository = ExposedUserRepository(db),
                    userRolePermissionRepository = CabinetSupportPermissions(source, scope),
                    clubsRepository = clubs,
                    supportReplyDeliveryService =
                        SupportReplyDeliveryServiceImpl(
                            repository,
                            clubs,
                            object : SupportReplyTelegramGateway {
                                override val isConfigured = true

                                override suspend fun send(request: BaseRequest<*, *>): BaseResponse =
                                    mockk {
                                        every { isOk } returns true
                                    }
                            },
                            publishedGuestAppUrl = "https://example.test/app",
                        ),
                    botTokenProvider = { TEST_BOT_TOKEN },
                    publishedCabinet = cabinet,
                    publishedClubId = selected,
                    legacyCabinetPath = legacy,
                )
                installSupport(scope)
                if (scope == clubId) installSupport(scope, legacy = true)
            }
            clientOnboardingRoutes(
                JdbcClientContextRepository(source),
                JdbcClientOnboardingRepository(
                    source,
                    OWNER,
                    clock = deskClock,
                    phoneCipher = cipher,
                    publishedGuestClubIds = publication.clubIds,
                ),
                "synthetic_bot",
                OWNER,
                workSessions = if (showcase) ClientWorkSessions(source) else null,
            ) { TEST_BOT_TOKEN }
            if (showcase) {
                showcaseRoutes(ShowcaseRepository(source))
                photoReportRoutes(cabinet.photoReports)
            }
        }
        block()
    }

    protected fun supportGrant(
        roster: JsonObject,
        staff: String,
        permission: String,
        enabled: Boolean = true,
    ): JsonObject =
        JsonObject(
            obj(
                "action" to "support_access",
                "expectedVersion" to roster.string("version"),
                "assignmentId" to staff,
                "permission" to permission,
            ) + ("enabled" to JsonPrimitive(enabled)),
        )

    protected data class Fixture(
        val club: String,
        val other: String,
        val table: String,
        val otherTable: String,
        val start: Instant,
        val arrival: Instant,
        val night: String,
    )
}
