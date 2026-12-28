package com.example.bot.routes

import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse

internal open class StaffNotificationRehearsalTest : FinancialShiftFixture() {
    @Test
    fun `task and report deliveries keep distinct recipients and independent live rights`() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                val roster = "$C/clubs/$club/managers"
                claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(roster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
                claim(invite(roster, SECOND_MANAGER, "FINANCE_MANAGER"), FOREIGN)
                source.seedFinanceNight(club)
                val start = Instant.now().truncatedTo(ChronoUnit.SECONDS)
                source.switchStream(club, "STAFF", "enable")
                // Start behind the writes so this exercises the worker catching up even on a fast machine.
                val time = DeskClock().apply { time = start }
                val workers = TrialWorkers(source, club, time, start)
                val trial =
                    NotificationTrialGate(
                        time,
                        start,
                        listOf(TrialStep.TASK to THIRD_MANAGER, TrialStep.REPORT to SECOND_MANAGER),
                    )
                val settings = "$C/clubs/$club/staff-notices/settings"
                ok(settings, THIRD_MANAGER, topic("TASKS"))
                val task = assign(source, club)
                val link = "$C/staff-notices/" + workers.staffLink(trial, TrialStep.TASK, "TASK_ASSIGNED")
                assertEquals(HttpStatusCode.NotFound, requestAs(link, SECOND_MANAGER).status)
                val card = ok(link, THIRD_MANAGER)
                assertEquals("TASKS", card.string("category"))
                assertEquals(task, card.string("subjectId"))
                val detail = ok("$C/clubs/$club/staff-tasks/$task", THIRD_MANAGER).getValue("task").jsonObject
                assertEquals(task, detail.string("id"))
                assertEquals("Проверить зал", detail.string("title"))

                report(source, club, other, workers, trial)
                assertEquals(task, ok(link, THIRD_MANAGER).string("subjectId"))
                val current = ok(roster, SECOND_MANAGER)
                val floor =
                    current.getValue("assignments").jsonArray.map { it.jsonObject }.single {
                        it.string("role") ==
                            "FLOOR_MANAGER"
                    }
                ok(roster, SECOND_MANAGER, revokeSource(current, floor, "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs(link, THIRD_MANAGER).status)
                trial.verifyComplete()
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM staff_notices"))
                val sent = "WHERE club_id=$club AND status='SENT' AND attempts=1"
                assertEquals("2", source.scalar("SELECT COUNT(DISTINCT telegram_message_id) FROM staff_notices $sent"))
                workers.verifyRestart()
            }
        }

    private fun topic(value: String) = JsonObject(obj("category" to value) + ("enabled" to JsonPrimitive(true)))

    private suspend fun ApplicationTestBuilder.assign(
        source: DataSource,
        club: String,
    ): String {
        val tasks = "$C/clubs/$club/staff-tasks"
        val command =
            obj(
                "action" to "create",
                "title" to "Проверить зал",
                "description" to "Учебное поручение",
                "assignee" to source.scalar("SELECT id FROM users WHERE telegram_user_id=$THIRD_MANAGER"),
                "role" to "FLOOR_MANAGER",
            )
        val key = UUID.randomUUID().toString()
        val result = ok(tasks, SECOND_MANAGER, command, key = key)
        assertEquals(result, ok(tasks, SECOND_MANAGER, command, key = key))
        return result.string("id")
    }

    private suspend fun ApplicationTestBuilder.report(
        source: DataSource,
        club: String,
        other: String,
        workers: TrialWorkers,
        trial: NotificationTrialGate,
    ) {
        val path = "$C/clubs/$club/operations"
        val access = "$path/financial-report-access"
        val assignment =
            ok(access, RECIPIENT)
                .getValue("assignments")
                .jsonArray
                .single()
                .jsonObject
                .string("id")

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
        for (actor in listOf(SECOND_MANAGER, FOREIGN)) {
            assertEquals(HttpStatusCode.NotFound, requestAs(settings, actor, topic("REPORTS")).status)
        }
        grant(true, "1")
        ok(settings, SECOND_MANAGER, topic("SHIFTS"))
        ok(settings, SECOND_MANAGER, topic("REPORTS"))
        val shifts = "$C/clubs/$club/finance/shifts"
        val saved = ok(shifts, FOREIGN, draft(ok("$shifts/$NIGHT", FOREIGN), "0"))
        val action = close(saved)
        val key = UUID.randomUUID().toString()
        assertEquals(ok(shifts, FOREIGN, action, key = key), ok(shifts, FOREIGN, action, key = key))
        val id = source.scalar("SELECT id FROM shift_reports WHERE club_id=$club AND status='CLOSED'")
        val link = "$C/staff-notices/" + workers.staffLink(trial, TrialStep.REPORT, "REPORT_READY")
        assertEquals(HttpStatusCode.NotFound, requestAs(link, FOREIGN).status)
        val card = ok(link, SECOND_MANAGER)
        assertEquals("REPORTS", card.string("category"))
        assertEquals(id, card.string("subjectId"))
        val detail = "$path/financial-reports/$id"
        assertEquals(id, ok(detail, SECOND_MANAGER).getValue("report").jsonObject.string("id"))
        assertEquals(
            HttpStatusCode.NotFound,
            requestAs("$C/clubs/$other/operations/financial-reports/$id", SECOND_MANAGER).status,
        )
        assertEquals(HttpStatusCode.NotFound, requestAs(detail, THIRD_MANAGER).status)
        grant(false, "2")
        assertEquals(HttpStatusCode.NotFound, requestAs(link, SECOND_MANAGER).status)
        assertEquals(HttpStatusCode.NotFound, requestAs(detail, SECOND_MANAGER).status)
        val remaining = ok(settings, SECOND_MANAGER)
        assertFalse("REPORTS" in remaining)
        assertEquals("true", remaining.string("SHIFTS"))
    }
}

@Tag("it")
internal class StaffNotificationRehearsalPostgresIT : StaffNotificationRehearsalTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withFreshRoutePostgresDatabase(target, block)
}
