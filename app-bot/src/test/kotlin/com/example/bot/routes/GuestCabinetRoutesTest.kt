package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClientWorkingNightMaintenance
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class GuestCabinetRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `flexible capacity refreshes a live hold and does not price the recommendation`() =
        database { source ->
            val fixture = prepare(source)
            val table = source.scalar("SELECT booking_table_id FROM hall_tables WHERE id=${fixture.table}")
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val fields = obj("nightId" to fixture.night, "tableId" to fixture.table)
                val key = UUID.randomUUID().toString()
                val original = ok("$root/holds", CABINET_GUEST, fields, key = key)
                assertEquals("6", original.string("recommendedCapacity"))
                source.connection.use { connection ->
                    connection.createStatement().use {
                        it.executeUpdate("UPDATE tables SET recommended_capacity=4,staff_capacity=8 WHERE id=$table")
                    }
                }
                val outdated = requestAs("$root/bookings", CABINET_GUEST, confirmation(fixture, original, 6))
                assertEquals(HttpStatusCode.Conflict, outdated.status)
                assertTrue(outdated.bodyAsText().contains("deposit_changed"))
                val current = ok("$root/holds", CABINET_GUEST, fields, key = key)
                assertEquals(original.string("id"), current.string("id"))
                assertEquals(original.string("expiresAt"), current.string("expiresAt"))
                assertEquals("4", current.string("recommendedCapacity"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs("$root/bookings", CABINET_GUEST, confirmation(fixture, current, 7)).status,
                )
                val booked = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, current, 6))
                assertEquals("6", booked.string("guests"))
                assertEquals("0.00", booked.string("minDeposit"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM table_deposit_operations"))
            }
        }

    @Test
    fun `published guest checkout is durable and visible to the assigned floor manager`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val home = ok("/api/guest-cabinet", CABINET_GUEST)
                assertEquals(fixture.club, home.string("clubId"))
                assertEquals("NONE", home.string("paymentMode"))
                assertEquals(CLUB_DESCRIPTION, home.string("description"))
                assertEquals(
                    "8802",
                    home["nights"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id"),
                )
                assertTrue(home["bookings"]!!.jsonArray.isEmpty())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-cabinet?club=${fixture.other}", CABINET_GUEST).status,
                )

                val floor = ok("$root/nights/8802", CABINET_GUEST)
                val tables =
                    floor["halls"]!!
                        .jsonArray
                        .single()
                        .jsonObject["tables"]!!
                        .jsonArray
                assertEquals(listOf("0.00", "8000.00"), tables.map { it.jsonObject.string("minDeposit") })
                assertTrue(tables.all { it.jsonObject.string("available") == "true" })
                val key = UUID.randomUUID().toString()
                val hold =
                    ok(
                        "$root/holds",
                        CABINET_GUEST,
                        obj(
                            "nightId" to "8802",
                            "tableId" to fixture.table,
                        ),
                        key = key,
                    )
                assertEquals(
                    hold,
                    ok(
                        "$root/holds",
                        CABINET_GUEST,
                        obj("nightId" to "8802", "tableId" to fixture.table),
                        key = key,
                    ),
                )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(
                        "$root/holds",
                        CABINET_GUEST,
                        obj(
                            "nightId" to "8802",
                            "tableId" to fixture.otherTable,
                        ),
                    ).status,
                )
                val holding = deskTable(fixture)
                assertEquals("holding", holding.string("status"))
                assertEquals(hold.string("expiresAt"), holding.string("holdExpiresAt"))
                assertEquals("0", source.scalar("SELECT count(*) FROM bookings"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 7)).status,
                )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$root/bookings", FOREIGN, confirmation(fixture, hold, 3)).status,
                )

                val confirmationKey = UUID.randomUUID().toString()
                val booked =
                    ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 3), key = confirmationKey)
                assertEquals(
                    booked,
                    ok(
                        "$root/bookings",
                        CABINET_GUEST,
                        confirmation(fixture, hold, 3),
                        key = confirmationKey,
                    ),
                )
                val recovered =
                    client.get("$root/booking-result") {
                        header("X-Telegram-Init-Data", signed(CABINET_GUEST))
                        header("Idempotency-Key", confirmationKey)
                    }
                assertEquals(HttpStatusCode.OK, recovered.status)
                assertEquals(fixture.arrival.toString(), booked.string("arrivalAt"))
                assertEquals("0", booked.string("receivedMinor"))
                assertEquals("1", source.scalar("SELECT count(*) FROM bookings"))
                assertEquals("0", source.scalar("SELECT count(*) FROM booking_holds"))
                assertEquals("0", source.scalar("SELECT count(*) FROM payments"))
                assertEquals("0", source.scalar("SELECT count(*) FROM shift_reports"))
                val staff = ok("$C/clubs/${fixture.club}/operations/nights/8802", THIRD_MANAGER)
                assertTrue(staff.toString().contains(booked.string("id")))
                assertEquals("reserved", deskTable(fixture).string("status"))
                assertTrue(ok("/api/guest-cabinet", FOREIGN)["bookings"]!!.jsonArray.isEmpty())
                val cancel = "$root/bookings/${booked.string("id")}/cancel"
                assertEquals(HttpStatusCode.NotFound, requestAs(cancel, FOREIGN, obj()).status)
                assertEquals("CANCELLED", ok(cancel, CABINET_GUEST, obj()).string("status"))
                assertEquals("CANCELLED", ok(cancel, CABINET_GUEST, obj()).string("status"))
                assertFalse(
                    ok(
                        "/api/guest-cabinet",
                        CABINET_GUEST,
                    )["bookings"]!!.jsonArray.single().jsonObject.string("upcoming").toBoolean(),
                )
            }
        }

    private suspend fun io.ktor.server.testing.ApplicationTestBuilder.deskTable(fixture: Fixture): JsonObject =
        ok("$C/clubs/${fixture.club}/operations/nights/${fixture.night}", THIRD_MANAGER)
            .getValue("halls")
            .jsonArray
            .single()
            .jsonObject
            .getValue("tables")
            .jsonArray
            .map { it.jsonObject }
            .single { it.string("id") == fixture.table }

    @Test
    fun `concurrent holds choose one guest and fresh signed header is required`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val path = "/api/guest-cabinet/clubs/${fixture.club}/holds"
                assertEquals(HttpStatusCode.Unauthorized, client.get("/api/guest-cabinet?initData=ignored").status)
                assertEquals(HttpStatusCode.Unauthorized, client.get("/api/guest-cabinet").status)
                val results =
                    coroutineScope {
                        listOf(CABINET_GUEST, FOREIGN)
                            .map { actor ->
                                async {
                                    requestAs(
                                        path,
                                        actor,
                                        obj("nightId" to "8802", "tableId" to fixture.otherTable),
                                    ).status
                                }
                            }.awaitAll()
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), results.toSet())
                assertEquals("8000.00", source.scalar("SELECT min_deposit FROM booking_holds"))
                assertEquals("1", source.scalar("SELECT count(*) FROM booking_holds"))
            }
        }

    @Test
    fun `released hold is terminal and nonzero checkout encrypts the optional phone without a payment`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val key = UUID.randomUUID().toString()
                val selection = obj("nightId" to "8802", "tableId" to fixture.otherTable)
                val hold = ok("$root/holds", CABINET_GUEST, selection, key = key)
                val release = "$root/holds/${hold.string("id")}/release"
                assertEquals(HttpStatusCode.NoContent, requestAs(release, FOREIGN, obj()).status)
                assertEquals("1", source.scalar("SELECT count(*) FROM booking_holds"))
                assertEquals(HttpStatusCode.NoContent, requestAs(release, CABINET_GUEST, obj()).status)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$root/holds", CABINET_GUEST, selection, key = key).status,
                )
                val next = ok("$root/holds", FOREIGN, selection)
                val phone = "+79990000001"
                val result =
                    ok(
                        "$root/bookings",
                        FOREIGN,
                        JsonObject(confirmation(fixture, next, 2) + ("phone" to JsonPrimitive(phone))),
                    )
                assertEquals("8000.00", result.string("minDeposit"))
                assertEquals("0", result.string("receivedMinor"))
                assertEquals("0", source.scalar("SELECT count(*) FROM payments"))
                assertEquals("0", source.scalar("SELECT count(*) FROM bookings WHERE phone_e164 IS NOT NULL"))
                assertEquals("1", source.scalar("SELECT count(*) FROM bookings WHERE encrypted_phone IS NOT NULL"))
                val staff = ok("$C/clubs/${fixture.club}/operations/nights/8802", THIRD_MANAGER)
                assertTrue(staff.toString().contains(phone))
            }
        }

    @Test
    fun `expired hold key cannot reserve again and another guest can take the table`() =
        database { source ->
            val fixture = prepare(source)
            val root = "/api/guest-cabinet/clubs/${fixture.club}"
            val key = UUID.randomUUID().toString()
            val selection = obj("nightId" to "8802", "tableId" to fixture.table)
            lateinit var hold: JsonObject
            withGuestApp(source, fixture) {
                hold = ok("$root/holds", CABINET_GUEST, selection, key = key)
            }
            val afterExpiry = Instant.parse(hold.string("expiresAt")).plusSeconds(1)
            withGuestApp(source, fixture, guestTime = afterExpiry) {
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$root/holds", CABINET_GUEST, selection, key = key).status,
                )
                val rejected = requestAs("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 3))
                assertEquals(HttpStatusCode.Conflict, rejected.status)
                assertTrue(rejected.bodyAsText().contains("hold_expired"))
                ok("$root/holds", FOREIGN, selection)
                assertEquals("0", source.scalar("SELECT count(*) FROM bookings"))
            }
        }

    @Test
    fun `expired booking is preserved as no show and its fenced slot can only be acquired once`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val root = "/api/guest-cabinet/clubs/${fixture.club}"
            val selection = obj("nightId" to "8802", "tableId" to fixture.table)
            lateinit var expiredId: String
            lateinit var extendedId: String
            val until = fixture.arrival.plusSeconds(3600)
            withGuestApp(
                source,
                fixture,
                guestTime = fixture.start.plusSeconds(60),
            ) {
                val first = ok("$root/holds", CABINET_GUEST, selection)
                expiredId = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, first, 2)).string("id")
                val second = ok("$root/holds", CABINET_GUEST, obj("nightId" to "8802", "tableId" to fixture.otherTable))
                extendedId = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, second, 2)).string("id")
                val desk = "$C/clubs/${fixture.club}/operations"
                val booking =
                    ok("$desk/nights/8802", THIRD_MANAGER)["bookings"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("id") == extendedId }
                ok(
                    desk,
                    THIRD_MANAGER,
                    obj(
                        "action" to "extend_wait",
                        "nightId" to "8802",
                        "tableId" to fixture.otherTable,
                        "bookingId" to extendedId,
                        "expectedUpdatedAt" to booking.string("updatedAt"),
                        "waitUntil" to until.toString(),
                    ),
                )
            }
            val deadline = fixture.arrival.plusSeconds(30 * 60)
            withGuestApp(source, fixture, guestTime = deadline) {
                val statuses =
                    coroutineScope {
                        listOf(CABINET_GUEST, FOREIGN)
                            .map { guest ->
                                async { requestAs("$root/holds", guest, selection).status }
                            }.awaitAll()
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), statuses.toSet())
                val cards =
                    ok("/api/guest-cabinet", CABINET_GUEST)["bookings"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .associateBy { it.string("id") }
                assertEquals("NO_SHOW", cards.getValue(expiredId).string("status"))
                assertEquals("false", cards.getValue(expiredId).string("canCancel"))
                assertEquals("BOOKED", cards.getValue(extendedId).string("status"))
                assertEquals(until.toString(), cards.getValue(extendedId).string("waitUntil"))
                val desk = ok("$C/clubs/${fixture.club}/operations/nights/8802", THIRD_MANAGER)
                assertEquals(1, desk["bookings"]!!.jsonArray.count { it.jsonObject.string("status") == "NO_SHOW" })
                assertEquals("0", source.scalar("SELECT count(*) FROM payments"))
            }
            runBlocking {
                ClientWorkingNightMaintenance(source, Clock.fixed(until, ZoneOffset.UTC)).refresh()
            }
            assertEquals("2", source.scalar("SELECT count(*) FROM bookings WHERE status='NO_SHOW'"))
        }

    @Test
    fun `background expiry preserves both a verified arrival and a booking with money in flight`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val root = "/api/guest-cabinet/clubs/${fixture.club}"
            lateinit var arrivedId: String
            lateinit var paidId: String
            withGuestApp(source, fixture) {
                suspend fun book(
                    guest: Long,
                    table: String,
                ): String {
                    val hold = ok("$root/holds", guest, obj("nightId" to "8802", "tableId" to table))
                    return ok("$root/bookings", guest, confirmation(fixture, hold, 2)).string("id")
                }
                arrivedId = book(CABINET_GUEST, fixture.table)
                paidId = book(FOREIGN, fixture.otherTable)
                val desk = "$C/clubs/${fixture.club}/operations"
                val booking =
                    ok(desk, THIRD_MANAGER)["bookings"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("id") == arrivedId }
                ok(
                    desk,
                    THIRD_MANAGER,
                    obj(
                        "action" to "mark_arrived",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to arrivedId,
                        "expectedUpdatedAt" to booking.string("updatedAt"),
                    ),
                )
            }
            source.connection.use { connection ->
                connection
                    .prepareStatement(
                        """
                        INSERT INTO payments(id,booking_id,provider,currency,amount_minor,status,
                            payload,idempotency_key)
                        VALUES (?,?,'telegram','RUB',1000,'PENDING','pending-expiry-test','pending-expiry-test')
                        """.trimIndent(),
                    ).use { statement ->
                        statement.setObject(1, UUID.randomUUID())
                        statement.setObject(2, UUID.fromString(paidId))
                        statement.executeUpdate()
                    }
                // A legacy denial can coexist with a reliably recorded positive visit.
                val legacyDenial =
                    "UPDATE checkins SET result_status='DENIED',deny_reason='Legacy denial' " +
                        "WHERE subject_id=?"
                connection.prepareStatement(legacyDenial).use { statement ->
                    statement.setString(1, arrivedId)
                    assertEquals(1, statement.executeUpdate())
                }
            }
            val deadline = fixture.arrival.plusSeconds(30 * 60)
            runBlocking {
                ClientWorkingNightMaintenance(source, Clock.fixed(deadline, ZoneOffset.UTC)).refresh()
            }
            withGuestApp(source, fixture, guestTime = deadline) {
                val floor = ok("$root/nights/8802", CABINET_GUEST)
                val tables =
                    floor["halls"]!!
                        .jsonArray
                        .single()
                        .jsonObject["tables"]!!
                        .jsonArray
                assertTrue(tables.all { it.jsonObject.string("available") == "false" })
                assertEquals("2", source.scalar("SELECT count(*) FROM bookings WHERE status='BOOKED'"))
                assertEquals("1", source.scalar("SELECT count(*) FROM payments WHERE status='PENDING'"))
            }
        }

    @Test
    fun `preparation alone cannot authorize the guest surface`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture, enabled = false) {
                assertEquals(HttpStatusCode.NotFound, requestAs("/api/guest-cabinet", CABINET_GUEST).status)
                assertEquals(
                    "0",
                    source.scalar("SELECT count(*) FROM users WHERE telegram_user_id=$CABINET_GUEST"),
                )
            }
        }

    @Test
    fun `published support keeps owner scope and accepted lifecycle`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet-support/tickets"
                val body =
                    JsonObject(
                        obj("topic" to "booking", "text" to "Можно уточнить время?") +
                            ("clubId" to JsonPrimitive(fixture.club.toLong())),
                    )
                assertEquals(HttpStatusCode.ServiceUnavailable, requestAs(root, CABINET_GUEST, body).status)
                val roster = "$C/clubs/${fixture.club}/managers"
                val staff =
                    ok(roster, SECOND_MANAGER)["assignments"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id")
                val permissions = listOf("support.view", "support.reply", "support.status.manage")
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        roster,
                        FOREIGN,
                        supportGrant(ok(roster, SECOND_MANAGER), staff, permissions.first()),
                    ).status,
                )
                val manager =
                    ok(roster, RECIPIENT)["assignments"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id")
                ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, permissions.first()))
                for (permission in permissions.drop(1)) {
                    ok(roster, RECIPIENT, supportGrant(ok(roster, RECIPIENT), manager, permission))
                }
                assertEquals(HttpStatusCode.ServiceUnavailable, requestAs(root, CABINET_GUEST, body).status)
                for (permission in permissions.drop(1)) {
                    ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, permission))
                }
                val desk = ok("$C/clubs/${fixture.club}/operations", THIRD_MANAGER)
                assertEquals("true", desk.string("canViewSupport"))
                val stale =
                    client.get("$root?clubId=${fixture.club}") {
                        header("X-Telegram-Init-Data", signed(THIRD_MANAGER, Instant.now().minusSeconds(360)))
                    }
                assertEquals(HttpStatusCode.Forbidden, stale.status)

                val created = requestAs(root, CABINET_GUEST, body)
                assertEquals(HttpStatusCode.Created, created.status, created.bodyAsText())
                val ticket = source.scalar("SELECT id FROM tickets")
                assertEquals(HttpStatusCode.NotFound, requestAs("$root/my/$ticket", FOREIGN).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$root/$ticket/messages", FOREIGN, obj("text" to "Other")).status,
                )
                assertEquals(HttpStatusCode.Forbidden, requestAs("$root?clubId=${fixture.club}", OWNER).status)
                assertEquals(HttpStatusCode.OK, requestAs("$root?clubId=${fixture.club}", THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.OK, requestAs("$root/$ticket/assign", THIRD_MANAGER, obj()).status)
                assertEquals(
                    HttpStatusCode.OK,
                    requestAs("$root/$ticket/reply", THIRD_MANAGER, obj("text" to "Да")).status,
                )
                assertEquals("delivered", source.scalar("SELECT status FROM support_reply_deliveries"))
                val confirmed = JsonObject(mapOf("confirmed" to JsonPrimitive(true)))
                assertEquals(HttpStatusCode.OK, requestAs("$root/$ticket/resolve", THIRD_MANAGER, confirmed).status)
                assertEquals(
                    HttpStatusCode.OK,
                    requestAs("$root/$ticket/messages", CABINET_GUEST, obj("text" to "Спасибо")).status,
                )
                assertEquals("in_progress", source.scalar("SELECT status FROM tickets"))
                ok(roster, SECOND_MANAGER, supportGrant(ok(roster, SECOND_MANAGER), staff, "support.reply", false))
                assertEquals(
                    HttpStatusCode.Forbidden,
                    requestAs(
                        "$root/$ticket/reply",
                        THIRD_MANAGER,
                        obj(
                            "text" to "Нет",
                        ),
                    ).status,
                )
                assertEquals(HttpStatusCode.OK, requestAs("$root?clubId=${fixture.club}", THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.OK, requestAs("$root/$ticket/resolve", THIRD_MANAGER, confirmed).status)
                assertEquals(HttpStatusCode.OK, requestAs("$root/$ticket/close", THIRD_MANAGER, obj()).status)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$root/$ticket/messages", CABINET_GUEST, obj("text" to "Ещё")).status,
                )
                assertEquals("closed", source.scalar("SELECT status FROM tickets"))
                assertEquals("0", source.scalar("SELECT count(*) FROM user_role_permissions"))
            }
        }

    @Test
    fun `manual arrival stays separate from seats and joins a second booking for the same visit`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val desk = "$C/clubs/${fixture.club}/operations"

                suspend fun book(table: String): String {
                    val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to "8802", "tableId" to table))
                    return ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 3)).string("id")
                }
                val one = book(fixture.table)
                val two = book(fixture.otherTable)
                val view = ok(desk, THIRD_MANAGER)
                val byId = view["bookings"]!!.jsonArray.map { it.jsonObject }.associateBy { it.string("id") }

                fun mark(
                    id: String,
                    table: String,
                ) = obj(
                    "action" to "mark_arrived",
                    "nightId" to "8802",
                    "tableId" to table,
                    "bookingId" to id,
                    "expectedUpdatedAt" to byId.getValue(id).string("updatedAt"),
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(desk, FOREIGN, mark(one, fixture.table)).status)
                val first = byId.getValue(one)
                val until = fixture.arrival.plusSeconds(50 * 60L)
                ok(
                    desk,
                    THIRD_MANAGER,
                    obj(
                        "action" to "extend_wait",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to one,
                        "expectedUpdatedAt" to first.string("updatedAt"),
                        "waitUntil" to until.toString(),
                    ),
                )
                val card =
                    ok("/api/guest-cabinet", CABINET_GUEST)["bookings"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("id") == one }
                assertEquals(until.toString(), card.string("waitUntil"))
                assertEquals("30", card.string("retentionMinutes"))
                assertEquals("true", card.string("waitExtended"))
                val refreshed =
                    ok(desk, THIRD_MANAGER)["bookings"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("id") == one }
                ok(
                    desk,
                    THIRD_MANAGER,
                    JsonObject(
                        mark(one, fixture.table) + obj("expectedUpdatedAt" to refreshed.string("updatedAt")),
                    ),
                )
                ok(desk, THIRD_MANAGER, mark(two, fixture.otherTable))
                assertEquals("1", source.scalar("SELECT count(*) FROM club_visits"))
                assertEquals("1", source.scalar("SELECT count(*) FROM checkins"))
                assertEquals(
                    "2",
                    source.scalar("SELECT count(*) FROM bookings WHERE status='BOOKED' AND guests_count=3"),
                )
                assertEquals("0", source.scalar("SELECT count(*) FROM table_sessions"))
                assertEquals("0", source.scalar("SELECT count(*) FROM club_visits WHERE has_table=TRUE"))
                val arrived =
                    ok("/api/guest-cabinet", CABINET_GUEST)["bookings"]!!
                        .jsonArray
                        .map { it.jsonObject }
                        .single { it.string("id") == one }
                assertEquals("ARRIVED", arrived.string("entryStatus"))
                assertEquals("null", arrived.string("waitUntil"))
                val seat =
                    obj(
                        "action" to "seat",
                        "nightId" to "8802",
                        "tableId" to fixture.table,
                        "bookingId" to one,
                        "mode" to "BILL",
                    )
                ok(
                    desk,
                    THIRD_MANAGER,
                    JsonObject(
                        seat + ("expectedLastSessionId" to kotlinx.serialization.json.JsonNull),
                    ),
                )
                assertEquals("1", source.scalar("SELECT count(*) FROM club_visits WHERE has_table=TRUE"))
                assertEquals("1", source.scalar("SELECT count(*) FROM checkins"))
            }
        }
}

@Tag("it")
class GuestCabinetRoutesPostgresIT : GuestCabinetRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
