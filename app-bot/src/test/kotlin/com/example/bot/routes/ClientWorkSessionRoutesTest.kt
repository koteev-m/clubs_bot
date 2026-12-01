package com.example.bot.routes

import com.example.bot.data.client.ClientWorkSessions
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

open class ClientWorkSessionRoutesTest : ClubNightDeskFixture() {
    @Test
    fun `passive polls do not extend work session and signature account and club stay bound`() =
        database { source ->
            val clock = WorkClock()
            withApp(source, workSessions = ClientWorkSessions(source, clock)) {
                val desk = setup(source)
                val issueProof = signed(THIRD_MANAGER, Instant.now().minusSeconds(15))
                val stale = signed(THIRD_MANAGER, Instant.now().minusSeconds(301))

                suspend fun work(
                    path: String,
                    raw: String,
                    cookie: String? = null,
                ) = client.request(path) {
                    header("X-Telegram-Init-Data", raw)
                    cookie?.let { header(HttpHeaders.Cookie, it) }
                }
                assertEquals(HttpStatusCode.Unauthorized, work(desk.path, stale).status)
                val issued = work(desk.path, issueProof)
                assertEquals(HttpStatusCode.OK, issued.status)
                val setCookie = assertNotNull(issued.headers[HttpHeaders.SetCookie])
                assertTrue(listOf("__Host-clb-work=", "HttpOnly", "Secure", "SameSite=Strict").all(setCookie::contains))
                val cookie = setCookie.substringBefore(';')
                assertEquals(HttpStatusCode.OK, work(desk.path, stale, cookie).status)
                assertEquals(HttpStatusCode.Unauthorized, work(desk.path, "invalid-signature", cookie).status)
                assertEquals(
                    HttpStatusCode.Unauthorized,
                    work(desk.path, signed(SECOND_MANAGER, Instant.now().minusSeconds(301)), cookie).status,
                )
                assertEquals(HttpStatusCode.NotFound, work("$C/clubs/${desk.other}/operations", stale, cookie).status)
                clock.offset = 7_100
                assertEquals(HttpStatusCode.OK, work(desk.path, stale, cookie).status)
                clock.offset = 7_201
                assertEquals(HttpStatusCode.Unauthorized, work(desk.path, stale, cookie).status)
            }
        }

    @Test
    fun `work session stops on revoke and logout and cannot outlive twelve hours with activity`() =
        database { source ->
            val clock = WorkClock()
            val store = ClientWorkSessions(source, clock)
            withApp(source, workSessions = store) {
                val desk = setup(source)
                val issueProof = signed(THIRD_MANAGER, Instant.now().minusSeconds(15))
                val stale = signed(THIRD_MANAGER, Instant.now().minusSeconds(301))

                suspend fun work(
                    raw: String,
                    cookie: String? = null,
                    logout: Boolean = false,
                ) = client.request(if (logout) "$C/work-session" else desk.path) {
                    method = if (logout) HttpMethod.Delete else HttpMethod.Get
                    header("X-Telegram-Init-Data", raw)
                    cookie?.let { header(HttpHeaders.Cookie, it) }
                }
                val issued = work(issueProof)
                val cookie = assertNotNull(issued.headers[HttpHeaders.SetCookie]).substringBefore(';')
                assertEquals(HttpStatusCode.NoContent, work(issueProof, logout = true).status)
                assertEquals(HttpStatusCode.Unauthorized, work(issueProof, cookie).status)
                assertEquals(HttpStatusCode.Unauthorized, work(stale, cookie).status)

                val token = assertNotNull(store.open(THIRD_MANAGER, "b".repeat(64), clock.instant()))
                for (hour in 1..11) {
                    clock.offset = hour * 3_600L
                    assertNotNull(store.use(token, THIRD_MANAGER, active = true))
                }
                clock.offset = 12 * 3_600L
                assertEquals(null, store.use(token, THIRD_MANAGER, active = true))
                clock.offset = 0

                val current = work(signed(THIRD_MANAGER, Instant.now().minusSeconds(30)))
                val currentCookie = assertNotNull(current.headers[HttpHeaders.SetCookie]).substringBefore(';')
                val rosterPath = "$C/clubs/${desk.club}/managers"
                val roster = ok(rosterPath, SECOND_MANAGER)
                val assignment =
                    roster
                        .getValue("assignments")
                        .jsonArray
                        .map { it.jsonObject }
                        .first { it.string("role") == "FLOOR_MANAGER" }
                ok(rosterPath, SECOND_MANAGER, revokeSource(roster, assignment, "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, work(stale, currentCookie).status)
            }
        }

    @Test
    fun `long session never replaces fresh Telegram proof for changing staff access`() =
        database { source ->
            withApp(source, workSessions = ClientWorkSessions(source)) {
                val desk = setup(source)
                val fresh = signed(RECIPIENT, Instant.now().minusSeconds(30))
                val stale = signed(RECIPIENT, Instant.now().minusSeconds(301))
                val issued = client.request("$C/context") { header("X-Telegram-Init-Data", fresh) }
                assertEquals(HttpStatusCode.OK, issued.status)
                val cookie = assertNotNull(issued.headers[HttpHeaders.SetCookie]).substringBefore(';')
                for ((path, verb) in listOf(
                    desk.path + "/closed-correction-access" to HttpMethod.Patch,
                    desk.path + "/financial-report-access" to HttpMethod.Patch,
                    "$C/clubs/${desk.club}/team" to HttpMethod.Post,
                )) {
                    val response =
                        client.request(path) {
                            method = verb
                            header("X-Telegram-Init-Data", stale)
                            header(HttpHeaders.Cookie, cookie)
                            header(
                                "Idempotency-Key",
                                java.util.UUID
                                    .randomUUID()
                                    .toString(),
                            )
                            setBody("{}")
                        }
                    assertEquals(HttpStatusCode.Unauthorized, response.status, path)
                    assertTrue(response.bodyAsText().contains("manager_step_up_required"), path)
                }
            }
        }

    private class WorkClock : Clock() {
        var offset: Long = 0

        override fun instant(): Instant = Instant.now().plusSeconds(offset)

        override fun getZone(): ZoneId = ZoneOffset.UTC

        override fun withZone(zone: ZoneId): Clock = this
    }
}

@Tag("it")
class ClientWorkSessionPostgresIT : ClientWorkSessionRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
