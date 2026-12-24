package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestBookingNoticeQueue
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.finance.WorkingNightShiftMaintenance
import com.example.bot.workers.installGuestBookingNoticeDelivery
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.call
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondText
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class JointFinanceBookingNoticesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `published source classification preserves an already opened shift and requires its own write grant`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val clock = DeskClock()
            source.seedTemplate(fixture)
            withGuestApp(source, fixture, deskClock = clock) {
                grantFinance(fixture)
                WorkingNightShiftMaintenance(source, clock).refresh()
                val club = "$C/clubs/${fixture.club}"
                val template = "$club/finance/template"
                val shift = "$club/finance/shifts/${fixture.night}"
                val profile = ok("$club/profile", SECOND_MANAGER)
                assertEquals("true", profile.string("guestPublished"))
                assertTrue(profile.string("guestLink").endsWith("gc_${fixture.club}"))
                assertTrue(JsonPrimitive("client.club.finance.write") in profile.getValue("permissions").jsonArray)
                val before = ok(template, SECOND_MANAGER)
                assertEquals("true", before.string("sourcesOnly"))
                assertEquals("false", before.string("automaticReady"))
                assertEquals(HttpStatusCode.NotFound, requestAs(template, THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(template, FINANCIER).status)
                val command = sourceChange("1", TABLE_ARTICLE, "TABLE_RECEIPTS")
                assertEquals(HttpStatusCode.NotFound, requestAs(template, RECIPIENT, command).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(template, FINANCIER, command).status)
                val editName = obj("expectedVersion" to "1", "entity" to "article", "action" to "update")
                assertEquals(HttpStatusCode.NotFound, requestAs(template, SECOND_MANAGER, editName).status)
                val legacy = ok(shift, FINANCIER)
                assertEquals("true", legacy.string("legacyReportSourcesPending"))

                val key = UUID.randomUUID().toString()
                val classified = ok(template, SECOND_MANAGER, command, key = key)
                assertEquals(classified, ok(template, SECOND_MANAGER, command, key = key))
                assertEquals(HttpStatusCode.Conflict, requestAs(template, SECOND_MANAGER, command).status)
                val updated =
                    ok(template, SECOND_MANAGER, sourceChange(classified.string("version"), MANUAL_ARTICLE, "MANUAL"))
                assertEquals("true", updated.string("automaticReady"))
                assertEquals(
                    "LEGACY",
                    source.scalar("SELECT reporting_model FROM shift_reports WHERE club_id=${fixture.club}"),
                )
                assertFalse(ok(shift, FINANCIER).containsKey("reportingModel"))
                assertEquals("false", ok(shift, FINANCIER).string("legacyReportSourcesPending"))
                val entries = updated.getValue("revenueArticles").jsonArray.map { it.jsonObject }
                assertEquals("false", entries.single { it.string("id") == TABLE_ARTICLE }.string("includeInTotal"))
                assertEquals("true", entries.single { it.string("id") == MANUAL_ARTICLE }.string("includeInTotal"))
            }
        }

    @Test
    fun `confirmed guest booking sends once and actual payment contributes to one closed financial shift`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            source.enableTestStream(fixture.club, "BOOKING")
            val guestTime = fixture.start.plusSeconds(135)
            val cutoff = guestTime.plusSeconds(5)
            val clock = DeskClock().apply { time = time.truncatedTo(ChronoUnit.MICROS) }
            val telegram = ConcurrentLinkedQueue<JsonObject>()
            source.seedTemplate(fixture)
            withGuestApp(source, fixture, guestTime = guestTime, installExtra = {
                application {
                    installGuestBookingNoticeDelivery(
                        GuestBookingNoticeQueue(source, clock),
                        guestPublication(fixture),
                        null,
                        "synthetic_bot",
                        TEST_TOKEN,
                        clock,
                    ) { error("Disabled worker must not construct its transport") }
                }
            }) {
                val earlier = booking(fixture)
                ok("${guestPath(fixture)}/bookings/${earlier.string("id")}/cancel", CABINET_GUEST, obj())
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_booking_notices WHERE status='SENT'"))
            }
            withGuestApp(
                source,
                fixture,
                guestTime = cutoff.plusSeconds(1),
                deskClock = clock,
                installExtra = { mockedWorker(source, fixture, clock, cutoff.toString(), telegram) },
            ) {
                grantFinance(fixture)
                val financePath = "$C/clubs/${fixture.club}/finance"
                val template = "$financePath/template"
                ok(template, SECOND_MANAGER, sourceChange("1", TABLE_ARTICLE, "TABLE_RECEIPTS"))
                ok(template, SECOND_MANAGER, sourceChange("2", MANUAL_ARTICLE, "MANUAL"))
                WorkingNightShiftMaintenance(source, clock).refresh()
                val booked = booking(fixture)
                withTimeout(15_000) {
                    while (source.scalar("SELECT COUNT(*) FROM guest_booking_notices WHERE status='SENT'") != "1") {
                        delay(50)
                    }
                }
                assertEquals(CABINET_GUEST.toString(), telegram.single().string("chat_id"))
                assertTrue(telegram.single().string("text").contains("Бронь подтверждена"))
                assertEquals(
                    "1",
                    source.scalar(
                        "SELECT COUNT(*) FROM guest_booking_notices WHERE status='QUEUED' AND kind='CANCELLED' AND attempts=0",
                    ),
                )
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM guest_booking_notices"))

                checkFinanceLifecycle(source, fixture, financePath, booked, clock)
            }
            withGuestApp(
                source,
                fixture,
                deskClock = clock,
                installExtra = { mockedWorker(source, fixture, clock, cutoff.toString(), telegram) },
            ) {
                ok("$C/clubs/${fixture.club}/profile", SECOND_MANAGER)
                delay(2_600)
                assertEquals(1, telegram.size)
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM guest_booking_notices WHERE status='SENT'"))
            }
        }

    private suspend fun ApplicationTestBuilder.checkFinanceLifecycle(
        source: DataSource,
        fixture: Fixture,
        financePath: String,
        booked: JsonObject,
        clock: DeskClock,
    ) {
        val root = "$financePath/shifts"
        val detail = "$root/${fixture.night}"
        val initial = ok(detail, FINANCIER)
        assertEquals("AUTOMATIC", initial.string("reportingModel"))
        assertEquals("0", initial.getValue("receipts").jsonObject.string("amountMinor"))
        val firstCommand = submission(fixture, initial, "120000")
        val firstKey = UUID.randomUUID().toString()
        val first = ok(root, FINANCIER, firstCommand, key = firstKey)
        val firstRow = first.getValue("submission").jsonObject
        assertEquals("120000", firstRow.string("revenueMinor"))
        assertEquals(clock.time.toString(), firstRow.string("submittedAt"))
        clock.time = clock.time.plusSeconds(45)
        val ops = "$C/clubs/${fixture.club}/operations"
        val payment =
            JsonObject(
                obj(
                    "action" to "seat",
                    "nightId" to fixture.night,
                    "tableId" to fixture.otherTable,
                    "mode" to "DEPOSIT",
                    "amountMinor" to "900000",
                    "method" to "CASH",
                    "bookingId" to booked.string("id"),
                    "categoryVersion" to "1",
                ) +
                    mapOf("expectedLastSessionId" to kotlinx.serialization.json.JsonNull, "extras" to obj()),
            )
        val paymentKey = UUID.randomUUID().toString()
        val paid = ok(ops, THIRD_MANAGER, payment, key = paymentKey)
        assertEquals(paid, ok(ops, THIRD_MANAGER, payment, key = paymentKey))
        val afterPayment = ok(detail, FINANCIER)
        assertEquals("900000", afterPayment.getValue("receipts").jsonObject.string("amountMinor"))
        val secondCommand = submission(fixture, afterPayment, "160000")
        val secondKey = UUID.randomUUID().toString()
        val second = ok(root, FINANCIER, secondCommand, key = secondKey)
        assertEquals(second, ok(root, FINANCIER, secondCommand, key = secondKey))
        val secondRow = second.getValue("submission").jsonObject
        assertEquals(firstRow["submittedAt"], secondRow["previousAt"])
        assertEquals(clock.time.toString(), secondRow.string("submittedAt"))
        assertEquals(
            Duration.ofSeconds(45),
            Duration.between(
                Instant.parse(secondRow.string("previousAt")),
                Instant.parse(secondRow.string("submittedAt")),
            ),
        )
        assertEquals("940000", secondRow.string("revenueDeltaMinor"))
        assertEquals("1060000", secondRow.string("revenueMinor"))
        assertEquals(first, ok(root, FINANCIER, firstCommand, key = firstKey))
        val updated = ok(detail, FINANCIER)
        val close =
            JsonObject(
                obj("action" to "close", "nightId" to fixture.night, "revision" to updated.string("revision")) +
                    ("confirmed" to JsonPrimitive(true)),
            )
        val closeKey = UUID.randomUUID().toString()
        val closed = ok(root, FINANCIER, close, key = closeKey)
        assertEquals(closed, ok(root, FINANCIER, close, key = closeKey))
        val period =
            ok(
                "$ops/financial-reports",
                RECIPIENT,
                obj("period" to "range", "from" to closed.string("date"), "to" to closed.string("date")),
            ).getValue("totals").jsonObject
        assertEquals("1", period.string("closedCount"))
        assertEquals("1060000", period.string("revenueMinor"))
        assertEquals("2", source.scalar("SELECT COUNT(*) FROM client_finance_interim_reports"))
        assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_closed_deposit_snapshots"))
    }

    private fun ApplicationTestBuilder.mockedWorker(
        source: DataSource,
        fixture: Fixture,
        clock: DeskClock,
        cutoff: String,
        sent: ConcurrentLinkedQueue<JsonObject>,
    ) {
        externalServices {
            hosts("https://api.telegram.org") {
                routing {
                    post("/bot$TEST_TOKEN/sendMessage") {
                        sent += Json.parseToJsonElement(call.receiveText()).jsonObject
                        call.respondText("""{"ok":true,"result":{"message_id":514}}""", ContentType.Application.Json)
                    }
                }
            }
        }
        val transport = client
        application {
            installGuestBookingNoticeDelivery(
                GuestBookingNoticeQueue(source, clock),
                guestPublication(fixture),
                cutoff,
                "synthetic_bot",
                TEST_TOKEN,
                clock,
            ) { transport }
        }
    }

    private suspend fun ApplicationTestBuilder.booking(fixture: Fixture): JsonObject {
        val root = guestPath(fixture)
        val hold = ok("$root/holds", CABINET_GUEST, obj("nightId" to fixture.night, "tableId" to fixture.otherTable))
        val body = confirmation(fixture, hold, 2)
        assertTrue(body.string("expectedDepositMinor").toLong() > 0)
        val key = UUID.randomUUID().toString()
        return ok("$root/bookings", CABINET_GUEST, body, key = key).also {
            assertEquals(it, ok("$root/bookings", CABINET_GUEST, body, key = key))
        }
    }

    private suspend fun ApplicationTestBuilder.grantFinance(fixture: Fixture) {
        val staff = "$C/clubs/${fixture.club}/managers"
        claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), FINANCIER)
    }

    private fun submission(
        fixture: Fixture,
        view: JsonObject,
        tier: String,
    ) = buildJsonObject {
        put("action", "submit")
        put("nightId", fixture.night)
        put("revision", view.string("revision"))
        put(
            "people",
            buildJsonObject {
                put("women", 1)
                put("men", 1)
                put("rejected", 0)
            },
        )
        put("bracelets", obj())
        put("articles", obj(MANUAL_ARTICLE to tier))
    }

    private fun sourceChange(
        version: String,
        id: String,
        source: String,
    ) = obj(
        "action" to "classify",
        "entity" to "article",
        "expectedVersion" to version,
        "id" to id,
        "reportSource" to source,
    )

    private fun DataSource.seedTemplate(fixture: Fixture) {
        connection.use { connection ->
            connection.createStatement().use {
                it.executeUpdate(
                    "INSERT INTO club_revenue_groups(id,club_id,name,created_at,updated_at) " +
                        "VALUES (4200,${fixture.club},'Sales',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                )
                it.executeUpdate(
                    """
                    INSERT INTO club_revenue_articles(id,club_id,group_id,name,include_in_total,show_separately,created_at,updated_at)
                    VALUES ($TABLE_ARTICLE,${fixture.club},4200,'Table',FALSE,TRUE,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
                           ($MANUAL_ARTICLE,${fixture.club},4200,'Bar',TRUE,FALSE,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
                    """.trimIndent(),
                )
            }
        }
    }

    private fun guestPath(fixture: Fixture) = "/api/guest-cabinet/clubs/${fixture.club}"

    private fun guestPublication(fixture: Fixture) = GuestPublication(setOf(fixture.club.toLong()))

    private companion object {
        const val FINANCIER = 998108L
        const val TABLE_ARTICLE = "4201"
        const val MANUAL_ARTICLE = "4202"
        const val TEST_TOKEN = "synthetic-transport-token"
    }
}

@Tag("it")
class JointFinanceBookingNoticesPostgresIT : JointFinanceBookingNoticesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
