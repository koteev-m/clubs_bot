package com.example.bot.routes

import com.example.bot.data.client.onboarding.StaffNoticeQueue
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.StaffNoticeDelivery
import com.example.bot.workers.TelegramBookingReply
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class StaffNoticeV2RoutesTest : FinancialShiftFixture() {
    @Test
    fun `closing and report share a single private notification with live report authority`() = verifyClosing(false)

    @Test
    fun `withdrawn financial grant leaves only independently selected shift status`() = verifyClosing(true)

    @Test
    fun `downgrade between claim and send keeps just the shift and one counted attempt`() =
        verifyClosing(false, revokeAfterClaim = true)

    @Test
    fun `only the shift is retried after a temporary rejection and report revocation`() =
        verifyClosing(true, retry = true)

    private fun verifyClosing(
        revokeBefore: Boolean,
        revokeAfterClaim: Boolean = false,
        retry: Boolean = false,
    ) = database { source ->
        withApp(source) {
            val (club, other) = business(source)
            source.enableTestStream(club, "STAFF")
            val staff = "$C/clubs/$club/managers"
            claim(invite(staff, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
            claim(invite(staff, SECOND_MANAGER, "FINANCE_MANAGER"), THIRD_MANAGER)
            source.seedFinanceNight(club)
            val path = "$C/clubs/$club/operations"
            val access = "$path/financial-report-access"
            val assignment =
                ok(
                    access,
                    RECIPIENT,
                ).getValue("assignments").jsonArray.single().jsonObject.string("id")

            suspend fun grant(
                enabled: Boolean,
                version: String,
            ) {
                val body =
                    JsonObject(
                        obj("assignmentId" to assignment, "expectedVersion" to version) +
                            ("active" to JsonPrimitive(enabled)),
                    )
                ok(access, RECIPIENT, body, HttpMethod.Patch)
            }

            val settings = "$C/clubs/$club/staff-notices/settings"

            fun topic(category: String) =
                JsonObject(
                    obj("category" to category) + ("enabled" to JsonPrimitive(true)),
                )
            assertFalse("REPORTS" in ok(settings, SECOND_MANAGER))
            assertEquals(HttpStatusCode.NotFound, requestAs(settings, SECOND_MANAGER, topic("REPORTS")).status)
            assertEquals("false", ok(settings, THIRD_MANAGER).string("SHIFTS"))
            assertEquals(HttpStatusCode.NotFound, requestAs(settings, THIRD_MANAGER, topic("REPORTS")).status)
            grant(true, "1")
            assertEquals("false", ok(settings, SECOND_MANAGER).string("REPORTS"))
            ok(settings, SECOND_MANAGER, topic("SHIFTS"))
            val settingKey = UUID.randomUUID().toString()
            ok(settings, SECOND_MANAGER, topic("REPORTS"), key = settingKey)
            val root = "$C/clubs/$club/finance/shifts"
            val blank = ok("$root/$NIGHT", THIRD_MANAGER)
            val saved = ok(root, THIRD_MANAGER, draft(blank, "0"))
            assertEquals("0", source.scalar("SELECT COUNT(*) FROM staff_notices"))
            val cmd = close(saved)
            val key = UUID.randomUUID().toString()
            coroutineScope {
                val first = async { ok(root, THIRD_MANAGER, cmd, key = key) }
                val second = async { ok(root, THIRD_MANAGER, cmd, key = key) }
                assertEquals(first.await(), second.await())
            }
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices"))
            val clock = DeskClock().apply { time = Instant.now().plusSeconds(180) }
            if (retry) rejectOnce(source, clock)
            if (revokeBefore) grant(false, "2")
            if (revokeAfterClaim) {
                val queue = StaffNoticeQueue(source, emptySet(), clock)
                val claim = checkNotNull(queue.begin(Instant.EPOCH))
                assertEquals("REPORT_READY", claim.kind.name)
                grant(false, "2")
                val adjusted = checkNotNull(queue.prepareSend(claim))
                assertEquals("SHIFT_CLOSED", adjusted.kind.name)
                assertEquals(claim.link, adjusted.link)
                assertEquals(1, adjusted.attempt)
                val link = "$C/staff-notices/${claim.link}"
                assertEquals("SHIFTS", ok(link, SECOND_MANAGER).string("category"))
                assertEquals(null, queue.begin(Instant.EPOCH))
                return@withApp
            }
            val sent = mutableListOf<JsonObject>()
            val delivery =
                StaffNoticeDelivery(
                    StaffNoticeQueue(source, emptySet(), clock),
                    Instant.EPOCH,
                    "synthetic_bot",
                    clock,
                    PersonalNoticeSendBudget(),
                ) {
                    sent += it
                    TelegramBookingReply(200, """{"ok":true,"result":{"message_id":122}}""")
                }
            assertTrue(delivery.runOnce())
            assertFalse(delivery.runOnce())
            assertEquals(if (retry) "2" else "1", source.scalar("SELECT attempts FROM staff_notices"))
            assertEquals("SENT", source.scalar("SELECT status FROM staff_notices"))
            val message = sent.single()
            assertEquals(SECOND_MANAGER.toString(), message.string("chat_id"))
            val text = checkNotNull(message.string("text"))
            assertTrue(text.startsWith(if (revokeBefore) "Смена закрыта" else "Финансовый отчёт"))
            assertFalse(text.contains("₽") || text.contains("выручка", true) || text.contains("23000"))
            val link = source.scalar("SELECT link_id FROM staff_notices")
            assertTrue(message.toString().contains("wn_$link"))
            val url = "$C/staff-notices/$link"
            assertEquals(HttpStatusCode.NotFound, requestAs(url, THIRD_MANAGER).status)
            val target = ok(url, SECOND_MANAGER)
            assertEquals(if (revokeBefore) "SHIFTS" else "REPORTS", target.string("category"))
            val id = source.scalar("SELECT id FROM shift_reports WHERE club_id=$club")
            assertEquals(id, target.string("subjectId"))
            val detail = "$path/financial-reports/$id"
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$C/clubs/$other/operations/financial-reports/$id", SECOND_MANAGER).status,
            )
            if (!revokeBefore) {
                assertEquals(id, ok(detail, SECOND_MANAGER)["report"]!!.jsonObject.string("id"))
                grant(false, "2")
                assertEquals(HttpStatusCode.NotFound, requestAs(url, SECOND_MANAGER).status)
            }
            assertEquals(HttpStatusCode.NotFound, requestAs(detail, SECOND_MANAGER).status)
            assertFalse("REPORTS" in ok(settings, SECOND_MANAGER, topic("REPORTS"), key = settingKey))
            grant(true, "3")
            assertEquals("false", ok(settings, SECOND_MANAGER).string("REPORTS"))
            assertEquals("true", ok(settings, SECOND_MANAGER).string("SHIFTS"))
        }
    }

    private suspend fun rejectOnce(
        source: DataSource,
        clock: DeskClock,
    ) {
        val delivery =
            StaffNoticeDelivery(
                StaffNoticeQueue(source, emptySet(), clock),
                Instant.EPOCH,
                "synthetic_bot",
                clock,
                PersonalNoticeSendBudget(),
            ) {
                assertTrue(checkNotNull(it.string("text")).startsWith("Финансовый отчёт"))
                TelegramBookingReply(429, """{"ok":false,"error_code":429,"parameters":{"retry_after":30}}""")
            }
        assertTrue(delivery.runOnce())
        assertEquals("QUEUED", source.scalar("SELECT status FROM staff_notices"))
        clock.time = clock.time.plusSeconds(29)
        assertEquals(null, StaffNoticeQueue(source, emptySet(), clock).begin(Instant.EPOCH))
        clock.time = clock.time.plusSeconds(2)
    }

    @Test
    fun `a task is sent once only to its current assignee and access ends on revocation`() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                source.enableTestStream(club, "STAFF")
                val roster = "$C/clubs/$club/managers"
                claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), THIRD_MANAGER)
                claim(invite(roster, THIRD_MANAGER, "FLOOR_MANAGER"), FOREIGN)
                val tasks = "$C/clubs/$club/staff-tasks"
                val subject = source.scalar("SELECT id FROM users WHERE telegram_user_id=$FOREIGN")
                val command =
                    obj(
                        "action" to "create",
                        "title" to "Проверить зал",
                        "description" to "Ожидаемая работа",
                        "assignee" to subject,
                        "role" to "FLOOR_MANAGER",
                    )
                val settings = "$C/clubs/$club/staff-notices/settings"
                val body = JsonObject(obj("category" to "TASKS") + ("enabled" to JsonPrimitive(true)))
                assertEquals("false", ok(settings, FOREIGN).string("TASKS"))
                assertFalse("TASKS" in ok(settings, RECIPIENT))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/$other/staff-notices/settings", FOREIGN, body).status,
                )
                ok(tasks, THIRD_MANAGER, command)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                ok(settings, FOREIGN, body)
                ok(settings, THIRD_MANAGER, body)
                val key = UUID.randomUUID().toString()
                val result = ok(tasks, THIRD_MANAGER, command, key = key)
                assertEquals(result, ok(tasks, THIRD_MANAGER, command, key = key))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                assertEquals(subject, source.scalar("SELECT recipient_id FROM staff_notices"))
                val link = "$C/staff-notices/" + source.scalar("SELECT link_id FROM staff_notices")
                assertEquals(result.string("id"), ok(link, FOREIGN).string("subjectId"))
                assertEquals(HttpStatusCode.NotFound, requestAs(link, THIRD_MANAGER).status)
                val clock = DeskClock().apply { time = Instant.now().plusSeconds(180) }
                val queue = StaffNoticeQueue(source, emptySet(), clock)
                val attempt = checkNotNull(queue.begin(Instant.EPOCH))
                assertEquals(FOREIGN, attempt.telegram)
                assertTrue(queue.stillAllowed(attempt))
                val current = ok(roster, THIRD_MANAGER)
                val floor =
                    current.getValue("assignments").jsonArray.map { it.jsonObject }.single {
                        it.string("role") == "FLOOR_MANAGER"
                    }
                ok(roster, THIRD_MANAGER, revokeSource(current, floor, "revoke_assignment"))
                assertFalse(queue.stillAllowed(attempt))
                assertEquals(HttpStatusCode.NotFound, requestAs(link, FOREIGN).status)
            }
        }
}

@Tag("it")
class StaffNoticeV2PostgresIT : StaffNoticeV2RoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
