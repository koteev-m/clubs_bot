package com.example.bot.routes

import com.example.bot.data.client.onboarding.SeasonCommand
import com.example.bot.data.client.onboarding.SeasonDevices
import com.example.bot.data.client.onboarding.SeasonRule
import com.example.bot.data.client.onboarding.SeasonStep
import com.example.bot.data.client.onboarding.SeasonTagMaterial
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.bouncycastle.crypto.engines.AESEngine
import org.bouncycastle.crypto.macs.CMac
import org.bouncycastle.crypto.params.KeyParameter
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.security.SecureRandom
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.HexFormat
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private class DeviceTime(
    var time: Instant,
) : Clock() {
    override fun instant() = time

    override fun getZone(): ZoneId = ZoneOffset.UTC

    override fun withZone(zone: ZoneId): Clock = Clock.fixed(time, zone)
}

/** Synthetic peripheral, excluded from app and distribution artifacts. */
private class FakeSticker {
    private val random = SecureRandom()
    private val uid = byteArrayOf(0) + ByteArray(6).also(random::nextBytes)
    private val meta = ByteArray(16).also(random::nextBytes)
    private val read = ByteArray(16).also(random::nextBytes)
    val material = SeasonTagMaterial(1, uid, meta, read)

    fun link(
        handle: String,
        counter: Int,
    ): String {
        val hex = HexFormat.of()
        val body = uid + ByteArray(3) { (counter ushr (it * 8)).toByte() }
        val cipher = Cipher.getInstance("AES/CBC/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(meta, "AES"), IvParameterSpec(ByteArray(16)))
        val picc = cipher.doFinal(byteArrayOf(0xc7.toByte()) + body + ByteArray(5).also(random::nextBytes))
        val session = mac(read, hex.parseHex("3CC300010080") + body)
        val full = mac(session, ByteArray(0))
        val tag = ByteArray(8) { full[1 + it * 2] }
        return "n.$handle.${hex.formatHex(picc)}.${hex.formatHex(tag)}"
    }

    private fun mac(
        key: ByteArray,
        input: ByteArray,
    ): ByteArray {
        val cmac = CMac(AESEngine.newInstance())
        cmac.init(KeyParameter(key))
        cmac.update(input, 0, input.size)
        return ByteArray(16).also { cmac.doFinal(it, 0) }
    }
}

open class SeasonStationRoutesTest : GuestCabinetRoutesFixture() {
    private val tags = mutableMapOf<String, FakeSticker>()
    private val devices = SeasonDevices("https://station.invalid", "season_bot", { tags[it]?.material })

    private inner class Night(
        val source: DataSource,
        val fixture: Fixture,
        val app: ApplicationTestBuilder,
        val clock: DeviceTime,
    ) {
        val path = "/api/guest-program/staff/clubs/${fixture.club}/passport"
        val view = "/api/guest-cabinet/clubs/${fixture.club}/passport"
        val day = source.scalar("SELECT business_date FROM club_operational_nights WHERE id=8802")

        fun rule(
            version: Long = 0,
            kind: String = "pick",
            source: String = "either",
        ): JsonObject {
            val limit =
                if (kind == "before") {
                    val zone = ZoneId.of(this.source.scalar("SELECT timezone FROM clubs WHERE id=${fixture.club}"))
                    clock.time
                        .plusSeconds(1800)
                        .atZone(zone)
                        .format(DateTimeFormatter.ofPattern("HH:mm"))
                } else {
                    null
                }
            val rule =
                SeasonRule(
                    kind,
                    "Ночь",
                    "Игра",
                    "poster",
                    "range",
                    day,
                    day,
                    1,
                    listOf("8801"),
                    "8801",
                    source,
                    limit,
                    false,
                    listOf(SeasonStep(1, "badge", "Первый", 12)),
                )
            return Json
                .encodeToJsonElement(
                    SeasonCommand("publish", version, UUID.randomUUID().toString(), rule),
                ).jsonObject
        }

        suspend fun create(method: String): JsonObject {
            val command =
                JsonObject(
                    obj("action" to "create", "requestId" to UUID.randomUUID().toString(), "method" to method) +
                        ("policy" to obj("name" to "Терраса")),
                )
            assertEquals(HttpStatusCode.NotFound, app.requestAs("$path/points", THIRD_MANAGER, command).status)
            return app.ok("$path/points", RECIPIENT, command).point().also {
                val policy = it.getValue("policy").jsonObject
                assertTrue(policy.getValue("events").jsonArray.isEmpty())
                assertEquals("45", policy.string("seconds"))
            }
        }

        fun JsonObject.point() = getValue("points").jsonArray.single().jsonObject

        suspend fun current() =
            app
                .ok(path, RECIPIENT)
                .getValue("stations")
                .jsonObject
                .point()

        fun instruction(
            point: JsonObject,
            action: String,
        ) = JsonObject(
            obj("action" to action, "requestId" to UUID.randomUUID().toString(), "point" to point.string("point")) +
                ("version" to point.getValue("version")),
        )

        suspend fun change(action: String) = app.ok("$path/points", RECIPIENT, instruction(current(), action))

        suspend fun post(
            segment: String,
            input: String,
            cookie: String? = null,
        ) = app.client.post("/season/api/$segment") {
            header("Content-Type", "application/json")
            header("X-Season-Page", "1")
            cookie?.let { header("Cookie", it) }
            setBody(obj("value" to input).toString())
        }

        suspend fun exchange(value: String): JsonObject {
            val response = post("exchange", value)
            assertEquals(HttpStatusCode.OK, response.status)
            assertEquals("no-store", response.headers["Cache-Control"])
            return Json.parseToJsonElement(response.bodyAsText()).jsonObject
        }

        suspend fun ticket(value: String) = exchange(value).string("launch").substringAfter("_x_")

        suspend fun setUpTag(): (Int) -> String {
            val point = create("NFC")
            val handle = point.string("binding")
            tags[handle] = FakeSticker()
            val tap = { i: Int -> tags.getValue(handle).link(handle, i) }
            val initial = change("bind").point()
            val attempted = app.requestAs("$path/points", RECIPIENT, instruction(initial, "activate"))
            assertEquals(HttpStatusCode.Conflict, attempted.status)
            assertEquals("control", exchange(tap(1)).string("state"))
            assertEquals("retry", exchange(tap(1)).string("state"))
            assertEquals("verified", exchange(tap(2)).string("state"))
            assertEquals("ACTIVE", change("activate").point().string("state"))
            return tap
        }

        suspend fun preview(
            ticket: String,
            user: Long = CABINET_GUEST,
        ) = app.ok("$view/claim", user, obj("ticket" to ticket, "action" to "preview"))

        fun confirm(
            ticket: String,
            preview: JsonObject,
        ) = obj(
            "ticket" to ticket,
            "action" to "confirm",
            "confirmation" to preview.string("confirmation"),
        )

        suspend fun claim(
            ticket: String,
            user: Long = CABINET_GUEST,
        ) = app.ok("$view/claim", user, confirm(ticket, preview(ticket, user)))

        suspend fun race(
            ticket: String,
            one: Boolean,
        ) {
            val first = confirm(ticket, preview(ticket))
            val second = confirm(ticket, preview(ticket, FOREIGN))
            val path = "$view/claim"
            assertEquals(HttpStatusCode.Conflict, app.requestAs(path, FOREIGN, first).status)
            val results =
                coroutineScope {
                    listOf(CABINET_GUEST to first, FOREIGN to second)
                        .map { (id, input) ->
                            async { app.ok(path, id, input).string("state") }
                        }.awaitAll()
                }
            assertEquals(if (one) listOf("added", "used") else listOf("added", "added"), results.sorted())
        }

        fun count(table: String) = source.scalar("SELECT COUNT(*) FROM $table").toInt()
    }

    private fun night(test: suspend Night.() -> Unit) =
        databaseAt(null) { source ->
            val f = prepare(source, currentNight = true)
            val clock = DeviceTime(f.start.plusSeconds(180))
            withGuestApp(source, f, deviceClock = clock, devices = devices) {
                Night(source, f, this, clock).test()
            }
        }

    @Test
    fun oneAuthenticatedReadOneAccountAndIndependentConfirmations() =
        night {
            assertEquals(HttpStatusCode.Conflict, app.requestAs(path, RECIPIENT, rule(0, "before", "self")).status)
            val tap = setUpTag()
            app.ok(path, RECIPIENT, rule())
            app.ok(path, RECIPIENT, rule(1, "before", "self"))
            assertEquals("invalid", exchange("n.invalid").string("state"))
            assertEquals(
                "invalid",
                exchange(tap(3).dropLast(8) + "FFFFFFFF").string("state").let {
                    if (it == "invalid") it else "unexpected"
                },
            )
            val first = tap(4)
            val saved = ticket(first)
            assertTrue(saved == ticket(first))
            assertEquals(0, count("season_game_receipts"))
            val other = ticket(tap(6))
            assertEquals("retry", exchange(tap(5)).string("state"))
            val result = claim(other, FOREIGN)
            assertEquals("added", result.string("state"))
            val input = confirm(saved, preview(saved))
            val won = app.ok("$view/claim", CABINET_GUEST, input)
            assertEquals("added", won.string("state"))
            assertEquals("used", preview(saved, THIRD_MANAGER).string("state"))
            assertEquals(2, count("season_game_receipts"))
            assertEquals(0, count("club_visits"))
            val guest = app.ok(view, CABINET_GUEST)
            assertEquals("1", guest.string("gameNights"))
            assertEquals(1, guest.getValue("awards").jsonArray.count { it.jsonObject.string("reward") == "print" })
            val stale = ticket(tap(7))
            change("replace")
            assertEquals("expired", preview(stale).string("state"))
            assertEquals("invalid", exchange(tap(8)).string("state"))
            assertEquals(won, app.ok("$view/claim", CABINET_GUEST, input))
        }

    @Test
    fun simultaneousReadingsRetainEachBasisAndOnePoster() =
        night {
            val tap = setUpTag()
            app.ok(path, RECIPIENT, rule())
            val receipts = listOf(ticket(tap(3)), ticket(tap(4))).map { confirm(it, preview(it)) }
            val outcomes =
                coroutineScope {
                    receipts.map { async { app.ok("$view/claim", CABINET_GUEST, it).string("state") } }.awaitAll()
                }
            assertEquals(listOf("added", "collected"), outcomes.sorted())
            assertEquals(2, count("season_game_receipts"))
            val current = app.ok(view, CABINET_GUEST)
            assertEquals("1", current.string("gameNights"))
            assertEquals(1, current.getValue("awards").jsonArray.count { it.jsonObject.string("reward") == "print" })
        }

    @Test
    fun oneWinnerAndNoAwardFromAnUnconfirmedRead() =
        night {
            val tap = setUpTag()
            app.ok(path, RECIPIENT, rule())
            race(ticket(tap(3)), true)
            assertEquals(1, count("season_game_receipts"))
            val late = ticket(tap(4))
            clock.time = clock.time.plusSeconds(181)
            assertEquals("expired", preview(late).string("state"))
            val outstanding = ticket(tap(0xFFFFFF))
            assertEquals("retry", exchange(tap(1)).string("state"))
            assertEquals("preview", preview(outstanding).string("state"))
            change("stop")
            assertEquals("expired", preview(outstanding).string("state"))
            assertEquals(1, count("season_game_receipts"))
        }

    @Test
    fun screenPairingIsSingleUseScopedAndCannotBeReadBackFromTheOwnerLog() =
        night {
            val point = create("SCREEN")
            assertEquals(
                HttpStatusCode.Conflict,
                app.requestAs("$path/points", RECIPIENT, instruction(point, "activate")).status,
            )
            val request = instruction(point, "pair")
            val first = app.ok("$path/points", RECIPIENT, request).string("pairing")
            assertTrue("pairing" !in app.ok("$path/points", RECIPIENT, request))
            assertEquals(
                HttpStatusCode.Conflict,
                app.requestAs("$path/points", RECIPIENT, instruction(point, "replace")).status,
            )
            val next = change("pair").string("pairing")
            assertEquals(HttpStatusCode.NotFound, post("display/pair", first).status)
            val header = checkNotNull(post("display/pair", next).headers["Set-Cookie"]).substringBefore(";")
            val response = app.client.get(path) { header("Cookie", header) }
            assertTrue(response.status.value in setOf(401, 403, 404))
            assertEquals("CHECK", current().string("state"))
            assertEquals("false", current().string("connected"))
            assertEquals(
                HttpStatusCode.Conflict,
                app.requestAs("$path/points", RECIPIENT, instruction(current(), "activate")).status,
            )
            val fresh = change("pair").string("pairing")
            val restored = checkNotNull(post("display/pair", fresh).headers["Set-Cookie"]).substringBefore(";")
            assertEquals(
                "pair",
                Json.parseToJsonElement(post("display/status", "", header).bodyAsText()).jsonObject.string("state"),
            )
            assertEquals(
                "verified",
                Json.parseToJsonElement(post("display/status", "", restored).bodyAsText()).jsonObject.string("state"),
            )
            assertEquals("true", current().string("connected"))
            clock.time = clock.time.plusSeconds(13)
            assertEquals(
                HttpStatusCode.Conflict,
                app.requestAs("$path/points", RECIPIENT, instruction(current(), "activate")).status,
            )
            assertEquals("VERIFIED", current().string("state"))
            assertEquals(0, count("season_game_receipts"))
            val expired = change("pair").string("pairing")
            clock.time = clock.time.plusSeconds(300)
            assertEquals(HttpStatusCode.NotFound, post("display/pair", expired).status)
        }

    @Test
    fun timedMarkHasItsOwnDeadlineAndNoPosterOrOfficialVisit() =
        night {
            val tap = setUpTag()
            app.ok(path, RECIPIENT, rule(0, "before", "self"))
            val key = ticket(tap(6))
            val preview = preview(key)
            assertEquals("false", preview.string("poster"))
            assertTrue(Instant.parse(preview.string("deadline")) > clock.time)
            assertEquals("marked", claim(key).string("state"))
            assertEquals("counted", preview(key).string("state"))
            assertEquals(0, count("club_visits"))
            assertEquals(1, count("season_game_receipts"))
            val guest = app.ok(view, CABINET_GUEST)
            assertTrue(guest.getValue("awards").jsonArray.none { it.jsonObject.string("reward") == "print" })
        }

    @Test
    fun screenSharesOnlyFreshFramesAndRevocationStopsOpenHandoffs() =
        night {
            val point = create("SCREEN")
            assertEquals("PENDING", point.string("state"))
            val pairing = change("pair").string("pairing")
            val response = post("display/pair", pairing)
            assertEquals(HttpStatusCode.OK, response.status)
            val cookie = checkNotNull(response.headers["Set-Cookie"])
            assertTrue(cookie.contains("HttpOnly", ignoreCase = true) && cookie.contains("Secure"))
            assertEquals(HttpStatusCode.NotFound, post("display/pair", pairing).status)
            val header = cookie.substringBefore(";")

            suspend fun screen(): JsonObject {
                val result = post("display/status", "", header)
                return Json.parseToJsonElement(result.bodyAsText()).jsonObject
            }
            assertEquals("verified", screen().string("state"))
            change("activate")
            app.ok(path, RECIPIENT, rule())
            val first = screen().string("frame").substringAfter('#')
            val key = ticket(first)
            clock.time = clock.time.plusSeconds(23)
            val renewed = screen().string("frame").substringAfter('#')
            assertTrue(first != renewed)
            race(key, false)
            assertEquals(2, count("season_game_receipts"))
            assertEquals("collected", preview(key).string("state"))
            val pending = ticket(renewed)
            clock.time = clock.time.plusSeconds(25)
            screen()
            assertEquals("rescan", exchange(first).string("state"))
            change("stop")
            assertEquals("pair", screen().string("state"))
            assertEquals("expired", preview(pending).string("state"))
            assertEquals(0, count("club_visits"))
        }

    @Test
    fun v127ReceiptsAndSettingsSurviveBothMigrationsAndRepeat() =
        databaseAt("127") { source ->
            val f = prepare(source, currentNight = true)
            val time = DeviceTime(f.start.plusSeconds(175))
            withGuestApp(source, f, deviceClock = time, devices = devices) {
                val n = Night(source, f, this, time)
                val tap = n.setUpTag()
                ok(n.path, RECIPIENT, n.rule())
                val before = n.preview(n.ticket(tap(4)))
                assertTrue(before.getValue("missed").jsonArray.isEmpty())
                assertEquals("added", n.claim(n.ticket(tap(5))).string("state"))
                val current = ok(n.view, CABINET_GUEST)
                assertTrue(current.getValue("awards").jsonArray.isNotEmpty())
                assertEquals("1", current.string("gameNights"))
                assertEquals(
                    "true",
                    current
                        .getValue("marks")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("gameOnly"),
                )
            }

            fun facts() =
                listOf(
                    "command_body FROM season_passport_commands",
                    "cycles FROM season_passport_progress",
                    "basis FROM season_passport_progress",
                    "COUNT(*) FROM season_passport_awards",
                    "policy FROM season_stations",
                    "revision FROM season_stations",
                    "editions FROM season_game_receipts",
                    "outcome FROM season_game_receipts",
                    "COUNT(*) FROM season_game_receipts",
                ).map { source.scalar("SELECT $it") }
            val original = facts()
            assertEquals("1", original.last())
            val dialect = source.connection.use { if (it.metaData.databaseProductName == "H2") "h2" else "postgresql" }
            assertEquals(2, migrateBookingRulesFixture(source, dialect, "129"))
            assertTrue(original == facts())
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            assertTrue(original == facts())
            val additions =
                listOf(
                    "club_staff_photos",
                    "season_community_links",
                    "season_local_staff_channels",
                    "season_title_consents",
                    "season_title_update_receipts",
                    "reward_clubs",
                    "reward_offers",
                    "reward_rights",
                    "reward_inbox",
                    "reward_grants",
                )
            for (table in additions) {
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM $table"))
            }
        }

    @Test
    fun populatedV126KeepsVisitsCyclesDatesAndAwards() =
        databaseAt("126") { source ->
            val f = prepare(source, currentNight = true)
            val at = f.start.plusSeconds(170)
            val day = source.scalar("SELECT business_date FROM club_operational_nights WHERE id=8802")
            val guest = "/api/guest-cabinet/clubs/${f.club}"
            val staff = "/api/guest-program/staff/clubs/${f.club}"
            withGuestApp(source, f, guestTime = at) {
                ok("$staff/loyalty", SECOND_MANAGER, obj("startsOn" to day))
                val n = Night(source, f, this, DeviceTime(at))
                ok(n.path, RECIPIENT, n.rule(source = "visit"))
                admitGuestBooking(f, guest)
                assertTrue(ok(n.view, CABINET_GUEST).getValue("awards").jsonArray.isNotEmpty())
            }

            fun facts() =
                listOf(
                    source.scalar("SELECT CAST(first_checkin_at AS VARCHAR) FROM club_visits"),
                    source.scalar("SELECT cycles FROM season_passport_progress"),
                    source.scalar("SELECT basis FROM season_passport_progress"),
                    source.scalar("SELECT COUNT(*) FROM season_passport_awards"),
                    source.scalar("SELECT CAST(MIN(earned_at) AS VARCHAR) FROM season_passport_awards"),
                    source.scalar("SELECT CAST(MIN(expires_at) AS VARCHAR) FROM season_passport_awards"),
                )
            val baseline = facts()
            val dialect = source.connection.use { if (it.metaData.databaseProductName == "H2") "h2" else "postgresql" }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            assertEquals(baseline, facts())
            withGuestApp(source, f, guestTime = at) {
                assertTrue(ok("$guest/passport", CABINET_GUEST).getValue("awards").jsonArray.isNotEmpty())
            }
            assertEquals(baseline, facts())
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM season_stations"))
        }
}

@Tag("it")
class SeasonStationRoutesPostgresIT : SeasonStationRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
