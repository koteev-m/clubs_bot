package com.example.bot.routes

import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.data.client.onboarding.StaffNoticeStatus
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.StaffNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import com.example.bot.workers.telegramGuestBookingTransport
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.call
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondText
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.io.IOException
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

open class StaffNoticeRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `canonical booking delivers once to the opted in employee and links to current state`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "STAFF")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                val sent = mutableListOf<JsonObject>()
                externalServices {
                    hosts(HOST) {
                        routing {
                            post("/sendMessage") {
                                sent += Json.parseToJsonElement(call.receiveText()).jsonObject
                                call.respondText(SUCCESS.body, ContentType.Application.Json)
                            }
                        }
                    }
                }
                val settings = settings(fixture)
                assertEquals("false", ok(settings, THIRD_MANAGER).string("BOOKINGS"))
                assertFalse("SUPPORT" in ok(settings, THIRD_MANAGER))
                assertEquals(HttpStatusCode.NotFound, requestAs(settings, FOREIGN, preference("BOOKINGS")).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$C/clubs/${fixture.other}/staff-notices/settings",
                        THIRD_MANAGER,
                        preference("BOOKINGS"),
                    ).status,
                )
                val anotherClub = "$C/clubs/${fixture.other}"
                claim(invite("$anotherClub/managers", RECIPIENT, "CLUB_MANAGER"), THIRD_MANAGER)
                val otherSettings = "$anotherClub/staff-notices/settings"
                assertEquals("false", ok(otherSettings, THIRD_MANAGER).string("BOOKINGS"))
                val choose = UUID.randomUUID().toString()
                ok(settings, THIRD_MANAGER, preference("BOOKINGS"), key = choose)
                ok(settings, THIRD_MANAGER, preference("BOOKINGS"), key = choose)
                assertEquals("false", ok(otherSettings, THIRD_MANAGER).string("BOOKINGS"))
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to fixture.night, "tableId" to fixture.table))
                val key = UUID.randomUUID().toString()
                val payload = confirmation(fixture, hold, 2)
                source.connection.use { jdbc ->
                    jdbc.createStatement().use {
                        it.execute(
                            "ALTER TABLE staff_notices ADD CONSTRAINT fixture_rollback CHECK (kind<>'CONFIRMED')",
                        )
                    }
                }
                assertEquals(
                    HttpStatusCode.InternalServerError,
                    requestAs("$root/bookings", CABINET_GUEST, payload, key = key).status,
                )
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM bookings"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                source.connection.use { jdbc ->
                    jdbc.createStatement().use {
                        it.execute(
                            "ALTER TABLE staff_notices DROP CONSTRAINT fixture_rollback",
                        )
                    }
                }
                val booked = ok("$root/bookings", CABINET_GUEST, payload, key = key)
                assertEquals(booked, ok("$root/bookings", CABINET_GUEST, payload, key = key))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                val clock = DeskClock()
                val transport = telegramGuestBookingTransport(client, "$HOST/sendMessage")
                val claims =
                    coroutineScope {
                        List(3) { async { worker(source, fixture, clock, transport = transport).runOnce() } }.awaitAll()
                    }
                assertEquals(1, claims.count { it })
                assertEquals(THIRD_MANAGER.toString(), sent.single().string("chat_id"))
                assertTrue(sent.single().string("text").contains("Бронь подтверждена"))
                assertFalse(sent.single().string("text").contains("депозит", ignoreCase = true))
                val link = source.scalar("SELECT link_id FROM staff_notices")
                assertTrue(sent.single().toString().contains("wn_$link"))
                assertEquals("515", source.scalar("SELECT telegram_message_id FROM staff_notices"))
                val open = "$C/staff-notices/$link"
                assertEquals(booked.string("id"), ok(open, THIRD_MANAGER).string("subjectId"))
                assertEquals(HttpStatusCode.NotFound, requestAs(open, SECOND_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(open, FOREIGN).status)

                val staff = "$C/clubs/${fixture.club}/operations"
                val move =
                    obj(
                        "action" to "move_booking",
                        "nightId" to fixture.night,
                        "tableId" to fixture.table,
                        "destinationTableId" to fixture.otherTable,
                        "bookingId" to booked.string("id"),
                        "expectedUpdatedAt" to updatedAt(staff, fixture),
                    )
                val change = UUID.randomUUID().toString()
                ok(staff, THIRD_MANAGER, move, key = change)
                ok(staff, THIRD_MANAGER, move, key = change)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices WHERE kind='MOVED'"))
                val cancel =
                    obj(
                        "action" to "cancel_booking",
                        "nightId" to fixture.night,
                        "tableId" to fixture.otherTable,
                        "bookingId" to booked.string("id"),
                        "reason" to "Служебная причина",
                        "expectedUpdatedAt" to updatedAt(staff, fixture),
                    )
                ok(staff, THIRD_MANAGER, cancel)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices WHERE kind='CANCELLED'"))
                assertEquals(
                    "CANCELLED",
                    ok("$staff/nights/${fixture.night}", THIRD_MANAGER)
                        .getValue("bookings")
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("status"),
                )
                val dispatch = StaffNoticeQueue(source, setOf(fixture.club.toLong()), clock)
                val beforeRevocation = assertNotNull(dispatch.begin(Instant.EPOCH))
                val roster = "$C/clubs/${fixture.club}/managers"
                val current = ok(roster, SECOND_MANAGER)
                val assignment =
                    current
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                ok(roster, SECOND_MANAGER, revokeSource(current, assignment, "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs(open, THIRD_MANAGER).status)
                assertFalse(dispatch.stillAllowed(beforeRevocation))
                dispatch.finish(beforeRevocation, StaffNoticeStatus.DISCARDED)
                assertFalse(worker(source, fixture, clock, transport = transport).runOnce())
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM staff_notices WHERE status='DISCARDED'"))
                assertEquals(1, sent.size)
            }
        }

    @Test
    fun `support commands replay once and access regrant requires a new opt in`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "STAFF")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                val roster = "$C/clubs/${fixture.club}/managers"
                val staff =
                    ok(
                        roster,
                        SECOND_MANAGER,
                    ).getValue("assignments").jsonArray.single().jsonObject.string("id")
                for (permission in listOf("support.view", "support.reply", "support.status.manage")) {
                    ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, permission))
                }
                source.connection.use { jdbc ->
                    jdbc.createStatement().use {
                        it.executeUpdate("UPDATE clubs SET is_active=TRUE WHERE id=${fixture.club}")
                    }
                }
                assertFalse("SUPPORT" in ok(settings(fixture), THIRD_MANAGER))
                source.connection.use { jdbc ->
                    jdbc.createStatement().use {
                        it.executeUpdate("UPDATE clubs SET is_active=FALSE WHERE id=${fixture.club}")
                    }
                }
                ok(settings(fixture), THIRD_MANAGER, preference("SUPPORT"))
                val root = "/api/guest-club-support/${fixture.club}/tickets"
                val question =
                    JsonObject(
                        obj("topic" to "booking", "text" to "Частное сообщение") +
                            ("clubId" to JsonPrimitive(fixture.club.toLong())),
                    )
                val createKey = UUID.randomUUID().toString()
                val first = requestAs(root, CABINET_GUEST, question, key = createKey)
                assertEquals(HttpStatusCode.Created, first.status, first.bodyAsText())
                val replay = requestAs(root, CABINET_GUEST, question, key = createKey)
                assertEquals(first.bodyAsText(), replay.bodyAsText())
                val conflict = JsonObject(question + ("text" to JsonPrimitive("Другое обращение")))
                assertEquals(HttpStatusCode.Conflict, requestAs(root, CABINET_GUEST, conflict, key = createKey).status)
                val ticket = source.scalar("SELECT id FROM tickets")
                val messagePath = "$root/$ticket/messages"
                val message = obj("text" to "Второе частное сообщение")
                val messageKey = UUID.randomUUID().toString()
                val messages =
                    coroutineScope {
                        List(
                            2,
                        ) {
                            async {
                                requestAs(
                                    messagePath,
                                    CABINET_GUEST,
                                    message,
                                    key = messageKey,
                                ).bodyAsText()
                            }
                        }.awaitAll()
                    }
                assertEquals(1, messages.distinct().size)
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM ticket_messages"))
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                val clock = DeskClock()
                val send = mutableListOf<JsonObject>()
                assertTrue(
                    worker(source, fixture, clock) {
                        send += it
                        SUCCESS
                    }.runOnce(),
                )
                assertFalse(send.single().string("text").contains("Частное сообщение"))
                val link = source.scalar("SELECT link_id FROM staff_notices WHERE kind='TICKET_CREATED'")
                assertEquals(ticket, ok("$C/staff-notices/$link", THIRD_MANAGER).string("subjectId"))
                ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, "support.view", false))
                assertEquals(HttpStatusCode.NotFound, requestAs("$C/staff-notices/$link", THIRD_MANAGER).status)
                ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, "support.view"))
                assertEquals("false", ok(settings(fixture), THIRD_MANAGER).string("SUPPORT"))
                assertFalse(worker(source, fixture, clock) { error("Old opt-in must not deliver") }.runOnce())
                assertEquals("DISCARDED", source.scalar("SELECT status FROM staff_notices WHERE kind='GUEST_MESSAGE'"))
                ok(messagePath, CABINET_GUEST, message, key = UUID.randomUUID().toString())
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM staff_notices"))
            }
        }

    @Test
    fun `explicit retry survives restart and unconfirmed transport is never retried`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "STAFF")
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                ok(settings(fixture), THIRD_MANAGER, preference("BOOKINGS"))
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to fixture.night, "tableId" to fixture.table))
                val id = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 2)).string("id")
                val clock = DeskClock()
                assertTrue(
                    worker(source, fixture, clock) {
                        TelegramBookingReply(429, """{"ok":false,"error_code":429,"parameters":{"retry_after":30}}""")
                    }.runOnce(),
                )
                assertFalse(worker(source, fixture, clock) { error("Too early") }.runOnce())
                val due =
                    source.connection.use { db ->
                        db.createStatement().use { sql ->
                            sql
                                .executeQuery(
                                    "SELECT next_attempt_at FROM staff_notices WHERE kind='CONFIRMED'",
                                ).use { rs ->
                                    assertTrue(rs.next())
                                    rs.getObject(1, java.time.OffsetDateTime::class.java).toInstant()
                                }
                        }
                    }
                clock.time = due
                assertTrue(worker(source, fixture, clock) { throw IOException("Synthetic lost response") }.runOnce())
                assertEquals("UNKNOWN", source.scalar("SELECT status FROM staff_notices WHERE kind='CONFIRMED'"))
                ok("$root/bookings/$id/cancel", CABINET_GUEST, obj())
                val claimed = StaffNoticeQueue(source, setOf(fixture.club.toLong()), clock).begin(Instant.EPOCH)
                assertNotNull(claimed)
                clock.time = clock.time.plusSeconds(61)
                assertFalse(worker(source, fixture, clock) { error("Unknown result must not retry") }.runOnce())
                assertEquals("UNKNOWN", source.scalar("SELECT status FROM staff_notices WHERE kind='CANCELLED'"))
            }
        }

    @Test
    fun `staff and promoter bookings use the same staff queue on a readable manually linked night`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "STAFF")
            source.connection.use { db ->
                db.createStatement().use {
                    it.executeUpdate(
                        "DELETE FROM client_working_night_events WHERE club_id=${fixture.club}",
                    )
                }
            }
            withGuestApp(source, fixture, guestTime = fixture.start.plusSeconds(135)) {
                ok(settings(fixture), THIRD_MANAGER, preference("BOOKINGS"))
                val staffRoot = "$C/clubs/${fixture.club}/operations"
                val command =
                    obj(
                        "action" to "create_booking",
                        "nightId" to fixture.night,
                        "tableId" to fixture.table,
                        "guestName" to "Synthetic staff booking",
                        "bookingDepositMinor" to "0",
                    )
                ok(staffRoot, THIRD_MANAGER, command)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                assertEquals(
                    1,
                    ok("$staffRoot/nights/${fixture.night}", THIRD_MANAGER).getValue("bookings").jsonArray.size,
                )
                val roster = "$C/clubs/${fixture.club}/managers"
                claim(invite(roster, SECOND_MANAGER, "PROMOTER"), FOREIGN)
                val team = ok(roster, SECOND_MANAGER)
                val assignment =
                    team
                        .getValue("assignments")
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("role") == "PROMOTER" }
                val delegate =
                    obj(
                        "action" to "delegate",
                        "permission" to "client.club.promoter.booking",
                        "expectedVersion" to team.string("version"),
                        "assignmentId" to assignment.string("id"),
                        "expectedAssignmentVersion" to assignment.string("version"),
                    )
                ok(roster, SECOND_MANAGER, JsonObject(delegate + ("confirmed" to JsonPrimitive(true))))
                val booking =
                    obj(
                        "action" to "promoter_create_booking",
                        "nightId" to fixture.night,
                        "tableId" to fixture.otherTable,
                        "guestName" to "Synthetic promoter booking",
                    )
                val key = UUID.randomUUID().toString()
                val payload =
                    JsonObject(
                        booking + mapOf("guests" to JsonPrimitive(2), "confirmed" to JsonPrimitive(true)),
                    )
                val path = "$C/clubs/${fixture.club}/promoter/bookings"
                ok(path, FOREIGN, payload, key = key)
                ok(path, FOREIGN, payload, key = key)
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                assertEquals("1", source.scalar("SELECT COUNT(DISTINCT recipient_id) FROM staff_notices"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(settings(fixture), FOREIGN, preference("BOOKINGS")).status,
                )
            }
        }

    @Test
    fun `V120 preserves a queued V119 notice its original preference and the staff command receipt`() =
        databaseAt("119") { source ->
            val fixture = prepare(source, currentNight = true)
            val path = "$C/clubs/${fixture.club}/operations"
            val command = UUID.randomUUID().toString()
            val booking =
                obj(
                    "action" to "create_booking",
                    "nightId" to fixture.night,
                    "tableId" to fixture.table,
                    "guestName" to "Synthetic",
                    "bookingDepositMinor" to "0",
                )
            withGuestApp(source, fixture) {
                ok(settings(fixture), THIRD_MANAGER, preference("BOOKINGS"))
                ok(path, THIRD_MANAGER, booking, key = command)
            }
            val before = source.scalar("SELECT opt_in FROM staff_notice_preferences")
            val link = source.scalar("SELECT link_id FROM staff_notices")
            val vendor =
                source.connection.use {
                    if (it.metaData.databaseProductName ==
                        "PostgreSQL"
                    ) {
                        "postgresql"
                    } else {
                        "h2"
                    }
                }
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "120"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "121"))
            val saved = source.queueSnapshot()
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "122"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "123"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "124"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "125"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "126"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, vendor, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, vendor))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_notification_rollout"))
            assertEquals(saved, source.queueSnapshot())
            source.enableTestStream(fixture.club, "STAFF")
            withGuestApp(source, fixture) {
                val settings = ok(settings(fixture), THIRD_MANAGER)
                assertEquals("true", settings.string("BOOKINGS"))
                assertEquals("false", settings.string("TABLES"))
                assertEquals("false", settings.string("TASKS"))
                assertFalse("REPORTS" in settings)
                ok(path, THIRD_MANAGER, booking, key = command)
                assertEquals(before, source.scalar("SELECT opt_in FROM staff_notices WHERE status='QUEUED'"))
                assertEquals(before, source.scalar("SELECT opt_in FROM staff_notice_preferences"))
                assertEquals(link, source.scalar("SELECT link_id FROM staff_notices"))
                val queue = StaffNoticeQueue(source, emptySet(), DeskClock())
                assertEquals(link, queue.begin(Instant.EPOCH)?.link.toString())
            }
        }

    @Test
    fun `phone and note changes trigger once each and late admission is a separate table event`() =
        database { source ->
            val nightSeconds = 300L
            val fixture = prepare(source, currentNight = true, currentNightSeconds = nightSeconds)
            source.enableTestStream(fixture.club, "STAFF")
            val deskTime = DeskClock()
            withGuestApp(source, fixture, deskClock = deskTime) {
                val rules = "$C/clubs/${fixture.club}/booking-rules"
                ok(
                    rules,
                    SECOND_MANAGER,
                    JsonObject(
                        obj("expectedVersion" to ok(rules, SECOND_MANAGER).string("version")) +
                            mapOf(
                                "cutoffMinutes" to JsonPrimitive(0),
                                "arrivalMinutes" to JsonPrimitive(0),
                                "holdMinutes" to JsonNull,
                                "retentionMinutes" to JsonPrimitive(1),
                            ),
                    ),
                    HttpMethod.Patch,
                )
                val path = "$C/clubs/${fixture.club}/operations"
                val base = obj("nightId" to fixture.night, "tableId" to fixture.table)
                val booking =
                    JsonObject(
                        base +
                            obj(
                                "action" to "create_booking",
                                "guestName" to "Synthetic",
                                "phone" to "+79990000002",
                                "arrivalBy" to fixture.arrival.toString(),
                                "bookingDepositMinor" to "0",
                            ),
                    )
                val id = ok(path, THIRD_MANAGER, booking).string("bookingId")
                ok(settings(fixture), THIRD_MANAGER, preference("BOOKINGS"))
                ok(settings(fixture), THIRD_MANAGER, preference("TABLES"))

                suspend fun change(
                    field: String,
                    value: String,
                ) {
                    val command =
                        JsonObject(
                            base +
                                obj(
                                    "action" to "update_booking",
                                    "bookingId" to id,
                                    "expectedUpdatedAt" to updatedAt(path, fixture),
                                    field to value,
                                ),
                        )
                    val key = UUID.randomUUID().toString()
                    ok(path, THIRD_MANAGER, command, key = key)
                    ok(path, THIRD_MANAGER, command, key = key)
                }
                assertEquals("+79990000002", source.scalar("SELECT phone_e164 FROM bookings"))
                change("phone", "+79990000002")
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM bookings WHERE encrypted_phone IS NOT NULL"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                change("phone", "+79990000001")
                change("phone", "+79990000001")
                change("note", "private request")
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM staff_notices WHERE kind='CHANGED'"))
                val seat =
                    JsonObject(
                        base + obj("action" to "seat", "mode" to "BILL", "bookingId" to id) +
                            ("expectedLastSessionId" to JsonNull),
                    )
                ok(path, THIRD_MANAGER, seat)
                source.connection.use { connection ->
                    connection.createStatement().use {
                        it.executeUpdate("UPDATE bookings SET guest_retention_minutes=0,arrival_by=slot_start")
                    }
                }
                val mark =
                    JsonObject(
                        base +
                            obj(
                                "action" to "mark_arrived",
                                "bookingId" to id,
                                "expectedUpdatedAt" to updatedAt(path, fixture),
                            ),
                    )
                ok(path, THIRD_MANAGER, mark)
                ok(path, THIRD_MANAGER, mark)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices WHERE kind='LATE'"))
                val sent = mutableListOf<String>()
                val link = "$C/staff-notices/" + source.scalar("SELECT link_id FROM staff_notices WHERE kind='LATE'")
                assertEquals(id, ok(link, THIRD_MANAGER).string("subjectId"))
                val clock = DeskClock().apply { time = fixture.start.plusSeconds(nightSeconds - 1) }
                repeat(4) { index ->
                    if (index == 3) clock.time = fixture.start.plusSeconds(nightSeconds + 1)
                    val worker =
                        worker(source, fixture, clock) { message ->
                            sent += message.string("text")
                            SUCCESS
                        }
                    assertTrue(worker.runOnce())
                }
                assertTrue(sent.none { it.contains("79990000001") || it.contains("private request") })
                assertTrue(sent.last().contains("пришли с опозданием"))
                deskTime.time = clock.time
                val history = ok(link, THIRD_MANAGER)
                assertEquals("true", history.string("history"))
                assertEquals("LATE", history.string("event"))
                assertFalse(history.toString().contains(id))
                assertEquals(HttpStatusCode.NotFound, requestAs(link, SECOND_MANAGER).status)
            }
        }

    private fun settings(fixture: Fixture) = "$C/clubs/${fixture.club}/staff-notices/settings"

    private fun preference(category: String) =
        JsonObject(
            obj("category" to category) + ("enabled" to JsonPrimitive(true)),
        )

    private suspend fun ApplicationTestBuilder.updatedAt(
        path: String,
        fixture: Fixture,
    ) = ok(
        "$path/nights/${fixture.night}",
        THIRD_MANAGER,
    ).getValue("bookings").jsonArray.single().jsonObject.string("updatedAt")

    private fun worker(
        source: DataSource,
        fixture: Fixture,
        clock: DeskClock,
        transport: suspend (JsonObject) -> TelegramBookingReply,
    ) = StaffNoticeDelivery(
        StaffNoticeQueue(source, setOf(fixture.club.toLong()), clock),
        Instant.EPOCH,
        "synthetic_bot",
        clock,
        PersonalNoticeSendBudget(),
        transport,
    )

    private companion object {
        const val HOST = "https://staff-notices.test"
        val SUCCESS = TelegramBookingReply(200, """{"ok":true,"result":{"message_id":515}}""")
    }
}

@Tag("it")
class StaffNoticePostgresIT : StaffNoticeRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
