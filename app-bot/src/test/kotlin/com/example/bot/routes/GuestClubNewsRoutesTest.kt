package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.PersonalNoticePacing
import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.workers.GuestBookingNoticeDelivery
import com.example.bot.workers.GuestClubNewsDelivery
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.StaffNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import com.example.bot.workers.telegramGuestBookingTransport
import io.ktor.client.request.header
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.application.call
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondText
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.io.IOException
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

internal open class GuestClubNewsRoutesTest : GuestClubNewsFixture() {
    @Test
    fun `isolated rehearsal limits all three queues to one guest and one opted in employee`() =
        scenario { source, fixture, news, time ->
            for (table in listOf("guest_booking_notices", "guest_news_deliveries", "staff_notices")) {
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM $table"))
            }
            val staff = staffPath(fixture.club)
            val root = "/api/guest-cabinet/clubs/${fixture.club}"
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("MUSIC"), user = FOREIGN).first)
            val draft = preview(staff, fixture.night)
            assertEquals("1", draft.string("audience"))
            assertEquals("1", confirm(staff, draft.string("id")).string("total"))
            ok(
                "$C/clubs/${fixture.club}/staff-notices/settings",
                THIRD_MANAGER,
                JsonObject(obj("category" to "BOOKINGS") + ("enabled" to JsonPrimitive(true))),
            )
            val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to fixture.night, "tableId" to fixture.table))
            val booking = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 2))
            time.time = fixture.start
            val clubs = setOf(fixture.club.toLong())
            val captured = mutableListOf<JsonObject>()
            val sink: suspend (JsonObject) -> TelegramBookingReply = { payload ->
                captured += payload
                check(captured.size <= 3 && payload.string("chat_id") in setOf("$CABINET_GUEST", "$THIRD_MANAGER"))
                SENT
            }
            val guests =
                GuestBookingNoticeDelivery(
                    GuestBookingNoticeQueue(source, time),
                    GuestPublication(clubs, setOf(CABINET_GUEST)),
                    Instant.EPOCH,
                    "synthetic_bot",
                    time,
                    sink,
                )
            val team =
                StaffNoticeDelivery(
                    StaffNoticeQueue(source, clubs, time),
                    Instant.EPOCH,
                    "synthetic_bot",
                    time,
                    PersonalNoticeSendBudget(),
                    sink,
                )
            assertTrue(guests.runOnce())
            assertTrue(team.runOnce())
            assertTrue(worker(news, sink).runOnce())
            val expected = listOf("$CABINET_GUEST", "$THIRD_MANAGER", "$CABINET_GUEST")
            assertEquals(expected, captured.map { it.string("chat_id") })
            assertTrue(captured[0].toString().contains("gc_${fixture.club}_b_${booking.string("id")}"))
            assertTrue(captured[1].toString().contains("wn_"))
            assertTrue(captured[2].toString().contains("gc_${fixture.club}_e_${fixture.night}"))
            assertTrue(captured[2].string("text").contains("\nВечеринка\nНачало — "))
            assertEquals(draft.string("text"), captured[2].string("text"))
            time.time = time.time.plusSeconds(61)
            assertFalse(guests.runOnce())
            assertFalse(team.runOnce())
            assertFalse(worker(news, sink).runOnce())
            assertEquals(3, captured.size)
        }

    @Test
    fun `club news and canonical booking share Telegram cooldown and keep recipients separate`() =
        scenario { source, fixture, news, time ->
            val calls = mutableListOf<JsonObject>()
            externalServices {
                hosts("https://joint-telegram.test") {
                    routing {
                        post("/send") {
                            val payload = Json.parseToJsonElement(call.receiveText()).jsonObject
                            calls += payload
                            if (calls.size == 1) {
                                call.respondText(
                                    """{"ok":false,"error_code":429,"parameters":{"retry_after":2}}""",
                                    ContentType.Application.Json,
                                    HttpStatusCode.TooManyRequests,
                                )
                            } else {
                                call.respondText(SENT.body, ContentType.Application.Json)
                            }
                        }
                    }
                }
            }
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            val staff = staffPath(fixture.club)
            assertEquals("1", confirm(staff, preview(staff, fixture.night).string("id")).string("total"))
            val settings = "$C/clubs/${fixture.club}/staff-notices/settings"
            assertEquals("false", ok(settings, THIRD_MANAGER).string("BOOKINGS"))
            ok(
                settings,
                THIRD_MANAGER,
                JsonObject(obj("category" to "BOOKINGS") + ("enabled" to JsonPrimitive(true))),
            )
            val bookingRoot = "/api/guest-cabinet/clubs/${fixture.club}"
            val hold =
                ok(
                    "$bookingRoot/holds",
                    CABINET_GUEST,
                    obj(
                        "nightId" to fixture.night,
                        "tableId" to fixture.table,
                    ),
                )
            val command = confirmation(fixture, hold, 2)
            val key = UUID.randomUUID().toString()
            val receipt = ok("$bookingRoot/bookings", CABINET_GUEST, command, key = key)
            assertEquals(receipt, ok("$bookingRoot/bookings", CABINET_GUEST, command, key = key))
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices"))
            time.time = fixture.start
            val budget = PersonalNoticeSendBudget(PersonalNoticePacing(source, time))
            val transport = telegramGuestBookingTransport(client, "https://joint-telegram.test/send")
            val guests = GuestClubNewsDelivery(news.queue, Instant.EPOCH, "synthetic_bot", budget, transport)

            fun employees(sendBudget: PersonalNoticeSendBudget) =
                StaffNoticeDelivery(
                    StaffNoticeQueue(source, setOf(fixture.club.toLong()), time),
                    Instant.EPOCH,
                    "synthetic_bot",
                    time,
                    sendBudget,
                    transport,
                )
            assertTrue(guests.runOnce())
            assertFalse(employees(budget).runOnce())
            val afterRestart = PersonalNoticeSendBudget(PersonalNoticePacing(source, time))
            time.time = time.time.plusSeconds(1)
            assertFalse(employees(afterRestart).runOnce())
            assertEquals(1, calls.size)
            time.time = time.time.plusSeconds(1)
            assertTrue(employees(afterRestart).runOnce())
            assertEquals(listOf(CABINET_GUEST.toString(), THIRD_MANAGER.toString()), calls.map { it.string("chat_id") })
            assertTrue(calls.first().toString().contains("gc_${fixture.club}_e_${fixture.night}"))
            assertTrue(calls.last().toString().contains("wn_"))
            assertEquals("SENT", source.scalar("SELECT status FROM staff_notices"))
            assertEquals("QUEUED", source.scalar("SELECT status FROM guest_news_deliveries"))
        }

    @Test
    fun `canonical campaign sends to consented guest through Telegram transport only once`() =
        scenario { source, fixture, news, time ->
            val requests = captureNews(SENT)
            val recipient = prefs(fixture)
            val staff = staffPath(fixture.club)
            assertEquals(HttpStatusCode.NotFound, requestAs("$staff/EVENTS", THIRD_MANAGER).status)
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("${staffPath(fixture.other)}/EVENTS", SECOND_MANAGER).status,
            )
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("/api/guest-club-news/clubs/${fixture.other}", CABINET_GUEST).status,
            )
            assertEquals(HttpStatusCode.Unauthorized, client.put(recipient).status)
            assertEquals("0", settings(recipient, 0, emptyList()).second.string("version"))
            assertEquals(
                HttpStatusCode.BadRequest,
                settings(recipient, 0, listOf("EVENTS"), includeMode = false).first,
            )
            assertEquals(HttpStatusCode.BadRequest, settings(recipient, 0, listOf("EVENTS"), quiet = 30 to 30).first)
            assertEquals(HttpStatusCode.OK, settings(recipient, 0, listOf("EVENTS")).first)
            assertEquals("0", ok(recipient, FOREIGN).string("version"))
            source.prepareLateEvent(fixture.club, fixture.night)
            val events = ok("$staff/EVENTS", SECOND_MANAGER).getValue("items").jsonArray
            val option = events.single { it.jsonObject.string("id") == fixture.night.toString() }
            val zone = ZoneId.of(source.scalar("SELECT timezone FROM clubs WHERE id=${fixture.club}"))
            val start = fixture.start.atZone(zone).format(DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm"))
            assertTrue(option.jsonObject.string("title").startsWith("$start · "))
            val draft = preview(staff, fixture.night)
            assertEventPreview(fixture.start, draft)
            assertEquals("1", draft.string("audience"))
            assertFalse(draft.toString().contains(CABINET_GUEST.toString()))
            val id = draft.string("id")
            assertEquals(HttpStatusCode.NotFound, requestAs("$staff/confirm", FOREIGN, obj("id" to id)).status)
            val secondId = preview(staff, fixture.night).string("id")
            val receipts =
                coroutineScope {
                    listOf(id, id, secondId).map { token -> async { confirm(staff, token) } }.awaitAll()
                }
            assertEquals(1, receipts.distinct().size)
            assertEquals("1", receipts.first().string("total"))
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='QUEUED'"))
            val abandoned = checkNotNull(news.queue.claim(Instant.EPOCH)) { "Campaign was not claimable" }
            time.time = time.time.plusSeconds(61)
            assertEquals(null, news.queue.begin(abandoned))

            val transport = telegramGuestBookingTransport(client, "https://telegram-fixture.test/send")
            val processed =
                coroutineScope {
                    List(4) { async { worker(news, transport).runOnce() } }.awaitAll()
                }
            assertEquals(1, processed.count { it })
            assertEquals(CABINET_GUEST.toString(), requests.single().string("chat_id"))
            assertTrue(requests.single().toString().contains("gc_${fixture.club}_e_${fixture.night}"))
            assertEquals(draft.string("text"), requests.single().string("text"))
            assertEquals("Открыть вечеринку", buttonText(requests.single()))
            val sent = "SELECT COUNT(*) FROM guest_news_deliveries WHERE status='SENT' AND telegram_message_id=99"
            assertEquals("1", source.scalar(sent))
            time.time = time.time.plusSeconds(61)
            assertFalse(worker(reopen(source, fixture, time)).runOnce())
            val status = ok("$staff/receipt/${receipts.first().string("id")}", SECOND_MANAGER)
            assertEquals("1", status.getValue("statuses").jsonObject.string("SENT"))
        }

    @Test
    fun `opt out new subscribers cancelled material and withdrawn sender fail closed`() =
        scenario { source, fixture, news, time ->
            val recipient = prefs(fixture)
            val staff = staffPath(fixture.club)
            ensureLegacyConsent(source, fixture.club.toLong())
            val empty = preview(staff, fixture.night)
            assertEquals("0", empty.string("audience"))
            val emptyId = empty.string("id")
            val response = requestAs("$staff/confirm", SECOND_MANAGER, obj("id" to emptyId))
            assertEquals(HttpStatusCode.Conflict, response.status)
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_news_campaigns WHERE confirmed_at IS NOT NULL"))
            // Existing empty receipts remain readable but must not consume the material's duplicate key.
            source.exec("UPDATE guest_news_campaigns SET confirmed_at=created_at WHERE id='$emptyId'")
            assertEquals("0", confirm(staff, emptyId).string("total"))
            val version = settings(recipient, 0, listOf("EVENTS")).second.string("version")
            val draft = preview(staff, fixture.night)
            time.time = time.time.plusSeconds(1)
            settings(recipient, 0, listOf("EVENTS"), user = FOREIGN)
            assertEquals("1", confirm(staff, draft.string("id")).string("total"))
            val claim = checkNotNull(news.queue.claim(Instant.EPOCH))
            assertEquals(HttpStatusCode.OK, settings(recipient, version.toLong(), emptyList()).first)
            assertEquals(null, news.queue.begin(claim))
            assertFalse(worker(news).runOnce())
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))

            val alternate = addRelease(source, fixture, time)
            val release = preview(staff, alternate, "MUSIC")
            source.exec("UPDATE music_items SET published_at=NULL WHERE id=$alternate")
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs("$staff/confirm", SECOND_MANAGER, obj("id" to release.string("id"))).status,
            )

            source.exec("UPDATE music_items SET published_at='${time.time}' WHERE id=$alternate")
            settings(recipient, 2, listOf("MUSIC"))
            val next = preview(staff, alternate, "MUSIC")
            assertEquals("1", confirm(staff, next.string("id")).string("total"))
            source.exec("UPDATE music_items SET published_at=NULL WHERE id=$alternate")
            assertFalse(worker(news).runOnce())
            assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='SKIPPED'"))

            time.time = time.time.plusSeconds(1)
            source.exec("UPDATE music_items SET published_at='${time.time}' WHERE id=$alternate")
            confirm(staff, preview(staff, alternate, "MUSIC").string("id"))
            source.exec(
                "UPDATE client_role_assignments SET status='REVOKED',revoked_at='${time.time}',revoked_by=user_id," +
                    "revoke_reason='Fixture' WHERE role_code='CLUB_MANAGER'",
            )
            assertFalse(worker(news).runOnce())
            assertEquals("3", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='SKIPPED'"))
        }

    @Test
    fun `quiet hours frequency rate limit and unknown survive worker restart`() =
        scenario { source, fixture, news, time ->
            time.time = time.time.truncatedTo(ChronoUnit.SECONDS)
            val recipient = prefs(fixture)
            val staff = staffPath(fixture.club)
            val hour = time.time.atZone(ZoneId.of(source.scalar("SELECT timezone FROM clubs WHERE id=${fixture.club}")))
            val minute = hour.hour * 60 + hour.minute
            settings(recipient, 0, listOf("EVENTS", "MUSIC"), quiet = minute to ((minute + 1) % 1440))
            confirm(staff, preview(staff, fixture.night).string("id"))
            val release = addRelease(source, fixture, time)
            confirm(staff, preview(staff, release, "MUSIC").string("id"))
            assertFalse(worker(news).runOnce())
            assertFalse(worker(news).runOnce())
            assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='QUEUED'"))
            time.time = time.time.plusSeconds(300)
            val throttled =
                worker(news) {
                    TelegramBookingReply(429, """{"ok":false,"error_code":429,"parameters":{"retry_after":64}}""")
                }
            assertTrue(throttled.runOnce())
            assertFalse(worker(news).runOnce())
            time.time = time.time.plusSeconds(65)
            assertTrue(worker(reopen(source, fixture, time)) { SENT }.runOnce())
            val firstSentAt = time.time
            time.time = firstSentAt.plusSeconds(2)
            assertFalse(worker(news).runOnce())
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='SENT'"))

            time.time = firstSentAt.plusSeconds(86_399)
            assertFalse(worker(news).runOnce())
            time.time = firstSentAt.plusSeconds(86_400)
            val restarted = reopen(source, fixture, time)
            assertTrue(worker(restarted) { throw IOException("synthetic uncertain response") }.runOnce())
            time.time = time.time.plusSeconds(60)
            assertFalse(worker(restarted).runOnce())
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='UNKNOWN'"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='QUEUED'"))
        }

    @Test
    fun `dispatch checks time after a concurrent preference lock crosses quiet hours`() =
        scenario { source, fixture, news, time ->
            if (!source.connection.use { it.metaData.databaseProductName == "PostgreSQL" }) return@scenario
            val boundary = time.time.truncatedTo(ChronoUnit.MINUTES).plusSeconds(60)
            val local = boundary.atZone(ZoneId.of(source.scalar("SELECT timezone FROM clubs WHERE id=${fixture.club}")))
            val minute = local.hour * 60 + local.minute
            val staff = staffPath(fixture.club)
            val quiet = minute to ((minute + 1) % 1440)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS"), quiet = quiet).first)
            // Confirm and claim at the same PostgreSQL timestamp, even in the last microsecond before quiet hours.
            time.time = boundary.minus(1, ChronoUnit.MICROS)
            confirm(staff, preview(staff, fixture.night).string("id"))
            val claim = checkNotNull(news.queue.claim(Instant.EPOCH))
            coroutineScope {
                source.connection.use { lock ->
                    lock.autoCommit = false
                    try {
                        lock.createStatement().use {
                            it.execute("SELECT club_id FROM guest_news_preferences FOR UPDATE")
                        }
                        val worker = async { news.queue.begin(claim) }
                        withTimeout(5_000) {
                            while (source.scalar(LOCK_WAITERS) == "0") delay(20)
                        }
                        time.time = boundary.plusSeconds(1)
                        lock.commit()
                        assertEquals(null, worker.await())
                    } finally {
                        lock.rollback()
                    }
                }
            }
            assertEquals("QUEUED", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))
        }

    @Test
    fun `each club applies its own quiet hours across midnight and rechecks changed zone`() =
        scenario(twoClubs = true) { source, fixture, news, time ->
            val first = fixture.club
            val second = fixture.other
            source.exec("UPDATE clubs SET timezone='UTC' WHERE id=$second")
            val firstPrefs = prefs(fixture)
            val secondPrefs = "/api/guest-club-news/clubs/$second"
            assertEquals(HttpStatusCode.OK, settings(firstPrefs, 0, listOf("MUSIC"), quiet = 1380 to 120).first)
            assertEquals(HttpStatusCode.OK, settings(secondPrefs, 0, listOf("MUSIC"), quiet = 1380 to 120).first)
            for ((club, id) in listOf(first to "65431", second to "65432")) {
                val staff = staffPath(club)
                confirm(staff, preview(staff, addRelease(source, fixture, time, club, id), "MUSIC").string("id"))
            }
            val tonight = time.time.truncatedTo(ChronoUnit.DAYS).plusSeconds(20 * 3600L + 1800)
            time.time = if (tonight > time.time) tonight else tonight.plusSeconds(86_400)
            assertFalse(worker(news).runOnce())
            assertEquals("QUEUED", source.scalar("SELECT status FROM guest_news_deliveries WHERE club_id=$first"))
            assertTrue(worker(news) { SENT }.runOnce())
            assertEquals("SENT", source.scalar("SELECT status FROM guest_news_deliveries WHERE club_id=$second"))

            time.time = time.time.plusSeconds(7200) // 01:30 in the first club, 22:30 in the second.
            assertFalse(worker(news).runOnce())
            source.exec("UPDATE clubs SET timezone='UTC' WHERE id=$first")
            time.time = time.time.plusSeconds(300)
            assertTrue(worker(news) { SENT }.runOnce())
            assertEquals("SENT", source.scalar("SELECT status FROM guest_news_deliveries WHERE club_id=$first"))
            val saved = ok(firstPrefs, CABINET_GUEST)
            assertEquals("1380", saved.string("quietStart"))
            assertEquals("120", saved.string("quietEnd"))
            assertEquals(JsonArray(listOf(JsonPrimitive("MUSIC"))), saved["topics"])
            assertFalse(saved.containsKey("timezone"))
        }

    @Test
    fun `unavailable zone postpones without losing consent or spending an attempt`() =
        scenario { source, fixture, news, time ->
            val path = prefs(fixture)
            val staff = staffPath(fixture.club)
            val release = addRelease(source, fixture, time)
            assertEquals(HttpStatusCode.OK, settings(path, 0, listOf("MUSIC")).first)
            confirm(staff, preview(staff, release, "MUSIC").string("id"))
            val admitted = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            source.exec("UPDATE clubs SET timezone='' WHERE id=${fixture.club}")
            assertFalse(news.queue.canStart(admitted))
            assertEquals("CLUB_TIMEZONE_UNAVAILABLE", source.scalar("SELECT defer_reason FROM guest_news_deliveries"))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))

            time.time = time.time.plusSeconds(300)
            source.exec("UPDATE clubs SET timezone='Mars/Olympus' WHERE id=${fixture.club}")
            assertFalse(worker(news).runOnce())
            assertEquals("CLUB_TIMEZONE_UNAVAILABLE", source.scalar("SELECT defer_reason FROM guest_news_deliveries"))
            assertEquals("QUEUED", source.scalar("SELECT status FROM guest_news_deliveries"))
            assertEquals(JsonArray(listOf(JsonPrimitive("MUSIC"))), ok(path, CABINET_GUEST)["topics"])

            time.time = time.time.plusSeconds(300)
            source.exec("UPDATE clubs SET timezone='Europe/Moscow' WHERE id=${fixture.club}")
            assertTrue(worker(news) { SENT }.runOnce())
            assertEquals("1", source.scalar("SELECT attempts FROM guest_news_deliveries"))
        }

    @Test
    fun `a prepared campaign never sends to a superseded Telegram account`() =
        scenario { source, fixture, news, _ ->
            val staff = staffPath(fixture.club)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("EVENTS")).first)
            confirm(staff, preview(staff, fixture.night).string("id"))
            val prepared = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            assertEquals(CABINET_GUEST, prepared.chat)
            source.exec("UPDATE users SET telegram_user_id=765432109 WHERE telegram_user_id=$CABINET_GUEST")
            assertFalse(news.queue.canStart(prepared))
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries WHERE id=${prepared.id}"))
        }

    @Test
    fun `campaign expiry after preparation prevents sending within the last start window`() =
        scenario { source, fixture, news, time ->
            val staff = staffPath(fixture.club)
            val release = addRelease(source, fixture, time)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("MUSIC")).first)
            confirm(staff, preview(staff, release, "MUSIC").string("id"))
            time.time = time.time.plusSeconds(3 * 86_400L - 1)
            val prepared = checkNotNull(news.queue.begin(checkNotNull(news.queue.claim(Instant.EPOCH))))
            time.time = time.time.plusSeconds(1)
            assertTrue(time.time < prepared.validUntil)
            assertFalse(news.queue.canStart(prepared))
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries WHERE id=${prepared.id}"))
        }

    @Test
    fun `changes to quiet hours and consent invalidate a prepared send`() =
        scenario { source, fixture, news, time ->
            val path = prefs(fixture)
            val staff = staffPath(fixture.club)
            val release = addRelease(source, fixture, time)
            assertEquals(HttpStatusCode.OK, settings(path, 0, listOf("MUSIC")).first)
            confirm(staff, preview(staff, release, "MUSIC").string("id"))
            val firstClaim = checkNotNull(news.queue.claim(Instant.EPOCH)) { "Release was not claimable" }
            val first = checkNotNull(news.queue.begin(firstClaim)) { "Release was ineligible before quiet hours" }
            val zone = ZoneId.of(source.scalar("SELECT timezone FROM clubs WHERE id=${fixture.club}"))
            val local = time.time.atZone(zone)
            val minute = local.hour * 60 + local.minute
            val quiet = minute to ((minute + 1) % 1440)
            assertEquals(HttpStatusCode.OK, settings(path, 1, listOf("MUSIC"), quiet = quiet).first)
            assertFalse(news.queue.canStart(first))
            assertEquals("0", source.scalar("SELECT attempts FROM guest_news_deliveries"))

            time.time = time.time.plusSeconds(300)
            val secondClaim = checkNotNull(news.queue.claim(Instant.EPOCH)) { "Deferred release was not claimable" }
            val second = checkNotNull(news.queue.begin(secondClaim)) { "Release was ineligible before revocation" }
            assertFalse(news.queue.canStart(first))
            assertEquals(HttpStatusCode.OK, settings(path, 2, emptyList()).first)
            assertFalse(news.queue.canStart(second))
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))
        }

    @Test
    fun `delegated news scope is rechecked before dispatch and material may withdraw after claim`() =
        scenario { source, fixture, news, time ->
            val roster = "$C/clubs/${fixture.club}/managers"
            val staff = staffPath(fixture.club)

            suspend fun grant(vararg permissions: Pair<String, Boolean>) {
                val state = ok(roster, SECOND_MANAGER)
                val floor =
                    state["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                        it.string("role") == "FLOOR_MANAGER"
                    }
                val body =
                    buildJsonObject {
                        put("action", "access_set")
                        put("expectedVersion", state.string("version"))
                        put("assignmentId", floor.string("id"))
                        put("expectedAssignmentVersion", floor.string("version"))
                        put("confirmed", true)
                        put(
                            "changes",
                            JsonArray(
                                permissions.map { (code, enabled) ->
                                    buildJsonObject {
                                        put("permission", code)
                                        put("enabled", enabled)
                                    }
                                },
                            ),
                        )
                    }
                ok(roster, SECOND_MANAGER, body)
            }

            val first = addRelease(source, fixture, time)
            val firstMaterial = obj("topic" to "MUSIC", "material" to first)
            assertEquals(HttpStatusCode.OK, settings(prefs(fixture), 0, listOf("MUSIC")).first)
            grant("music.publish" to true)
            assertEquals(HttpStatusCode.NotFound, requestAs("$staff/preview", THIRD_MANAGER, firstMaterial).status)
            grant("club.news.send" to true)
            assertEquals(HttpStatusCode.NotFound, requestAs("$staff/EVENTS", THIRD_MANAGER).status)

            suspend fun prepare(material: JsonObject): com.example.bot.data.client.onboarding.GuestNewsSend {
                val preview = ok("$staff/preview", THIRD_MANAGER, material)
                ok("$staff/confirm", THIRD_MANAGER, obj("id" to preview.string("id")))
                val claim = checkNotNull(news.queue.claim(Instant.EPOCH))
                return checkNotNull(news.queue.begin(claim))
            }

            val revoked = prepare(firstMaterial)
            grant("club.news.send" to false)
            assertFalse(news.queue.canStart(revoked))
            assertFalse(worker(news).runOnce())
            assertEquals("SKIPPED", source.scalar("SELECT status FROM guest_news_deliveries"))

            grant("club.news.send" to true)
            time.time = time.time.plusSeconds(5)
            val second = addRelease(source, fixture, time, id = "65432")
            val withdrawn = prepare(obj("topic" to "MUSIC", "material" to second))
            source.exec("UPDATE music_items SET published_at=NULL WHERE id=$second")
            assertFalse(news.queue.canStart(withdrawn))
            assertEquals("2", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='SKIPPED'"))
            time.time = time.time.plusSeconds(5)
            val third = addRelease(source, fixture, time, id = "65433")
            val ready = ok("$staff/preview", THIRD_MANAGER, obj("topic" to "MUSIC", "material" to third))
            ok("$staff/confirm", THIRD_MANAGER, obj("id" to ready.string("id")))
            val music = mutableListOf<JsonObject>()
            val sender =
                worker(news) {
                    music += it
                    SENT
                }
            assertTrue(sender.runOnce())
            assertEquals("Открыть в Night Concierge", buttonText(music.single()))
            assertEquals(ready.string("text"), music.single().string("text"))
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_news_deliveries WHERE status='SENT'"))
        }

    private companion object {
        const val LOCK_WAITERS =
            "SELECT COUNT(*) FROM pg_stat_activity WHERE wait_event_type='Lock' " +
                "AND query LIKE '%guest_news_preferences%'"

        val SENT = TelegramBookingReply(200, """{"ok":true,"result":{"message_id":99}}""")
    }
}

internal open class GuestClubNewsFixture : GuestCabinetRoutesFixture() {
    protected fun scenario(
        twoClubs: Boolean = false,
        activated: Boolean = true,
        execute: suspend ApplicationTestBuilder.(DataSource, Fixture, GuestClubNews, DeskClock) -> Unit,
    ) = database { source ->
        val fixture = prepare(source)
        // Queue timestamps round-trip at microsecond precision, while this clock stays frozen between commands.
        val time = DeskClock().apply { time = time.truncatedTo(ChronoUnit.MICROS) }
        if (twoClubs) {
            withApp(source) {
                claim(invite("$C/clubs/${fixture.other}/managers", RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
            }
        }
        val clubs = if (twoClubs) setOf(fixture.club.toLong(), fixture.other.toLong()) else setOf(fixture.club.toLong())
        if (activated) {
            clubs.forEach { club -> streams.keys.forEach { source.enableTestStream(club.toString(), it) } }
        }
        val news = GuestClubNews(source, GuestPublication(clubs), time)
        withGuestApp(source, fixture, installExtra = {
            application { guestClubNewsRoutes(news) { TEST_BOT_TOKEN } }
        }) { execute(source, fixture, news, time) }
    }

    protected fun reopen(
        source: DataSource,
        fixture: Fixture,
        time: DeskClock,
    ) = GuestClubNews(source, GuestPublication(setOf(fixture.club.toLong())), time)

    protected suspend fun ApplicationTestBuilder.settings(
        path: String,
        version: Long,
        topics: List<String>,
        user: Long = CABINET_GUEST,
        quiet: Pair<Int, Int>? = null,
        includeMode: Boolean = true,
    ): Pair<HttpStatusCode, JsonObject> {
        val response =
            client.put(path) {
                header("X-Telegram-Init-Data", signed(user))
                contentType(ContentType.Application.Json)
                setBody(
                    buildJsonObject {
                        put("version", version.toString())
                        put("topics", JsonArray(topics.map(::JsonPrimitive)))
                        if (includeMode) put("quietMode", if (quiet == null) "NONE" else "WINDOW")
                        quiet?.let {
                            put("quietStart", it.first)
                            put("quietEnd", it.second)
                        }
                    }.toString(),
                )
            }
        return response.status to Json.parseToJsonElement(response.bodyAsText()).jsonObject
    }

    protected suspend fun ApplicationTestBuilder.preview(
        staff: String,
        id: String,
        topic: String = "EVENTS",
    ) = ok("$staff/preview", SECOND_MANAGER, obj("topic" to topic, "material" to id))

    protected suspend fun ApplicationTestBuilder.confirm(
        staff: String,
        id: String,
    ) = ok("$staff/confirm", SECOND_MANAGER, obj("id" to id))

    protected fun worker(
        news: GuestClubNews,
        transport: suspend (JsonObject) -> TelegramBookingReply = { error("unexpected transport") },
    ) = GuestClubNewsDelivery(news.queue, Instant.EPOCH, "synthetic_bot", PersonalNoticeSendBudget(), transport)

    protected fun addRelease(
        source: DataSource,
        fixture: Fixture,
        time: DeskClock,
        club: String = fixture.club,
        id: String = "65431",
    ): String {
        val author = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        source.exec(
            "INSERT INTO music_items(id,club_id,title,dj,source_type,published_at) " +
                "VALUES ($id,$club,'Звук','DJ','FILE','${time.time}')",
            "INSERT INTO club_music_releases(item_id,club_id,creation_key,rights_confirmed_by,rights_confirmed_at) " +
                "VALUES ($id,$club,'214cc4bc-cb0d-4463-a55a-0000000$id',$author,'${time.time}')",
        )
        return id
    }

    protected fun ensureLegacyConsent(
        source: DataSource,
        club: Long,
    ) {
        if (source.connection.use { it.metaData.databaseProductName == "H2" }) {
            val guest = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
            source.exec(
                "INSERT INTO user_subscriptions(user_id,club_id,topic,opt_in) VALUES ($guest,$club,'EVENTS',TRUE)",
            )
        }
    }

    protected fun staffPath(club: String) = "/api/client/clubs/$club/news"

    protected fun prefs(fixture: Fixture) = "/api/guest-club-news/clubs/${fixture.club}"
}

@Tag("it")
internal class GuestClubNewsPostgresIT : GuestClubNewsRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

private fun ApplicationTestBuilder.captureNews(reply: TelegramBookingReply): List<JsonObject> {
    val requests = mutableListOf<JsonObject>()
    externalServices {
        hosts("https://telegram-fixture.test") {
            routing {
                post("/send") {
                    requests += Json.parseToJsonElement(call.receiveText()).jsonObject
                    call.respondText(reply.body, ContentType.Application.Json)
                }
            }
        }
    }
    return requests
}

private fun DataSource.exec(vararg commands: String) {
    connection.use { connection ->
        connection.createStatement().use { statement -> commands.forEach { statement.executeUpdate(it) } }
    }
}

private fun DataSource.prepareLateEvent(
    club: String,
    night: String,
) {
    // 20:00 UTC is 01:00 the next day in this club, despite the earlier business date.
    exec(
        "UPDATE clubs SET timezone='Asia/Yekaterinburg' WHERE id=$club",
        "UPDATE club_operational_nights SET timezone='Asia/Yekaterinburg' WHERE id=$night",
        "UPDATE events SET title='Глубокий звук' WHERE club_id=$club",
    )
}

private fun assertEventPreview(
    start: Instant,
    draft: JsonObject,
) {
    val nextDate =
        start
            .atZone(ZoneId.of("UTC"))
            .toLocalDate()
            .plusDays(1)
    val date = nextDate.format(DateTimeFormatter.ofPattern("dd.MM.uuuu"))
    val expected = "${draft.getValue("club").jsonPrimitive.content}\nГлубокий звук\nНачало — $date 01:00"
    assertEquals(expected, draft.getValue("text").jsonPrimitive.content)
}

private fun buttonText(request: JsonObject): String {
    val markup = request.getValue("reply_markup").jsonObject
    val keyboard = markup.getValue("inline_keyboard").jsonArray
    val row = keyboard.single().jsonArray
    val button = row.single().jsonObject
    return button.getValue("text").jsonPrimitive.content
}
