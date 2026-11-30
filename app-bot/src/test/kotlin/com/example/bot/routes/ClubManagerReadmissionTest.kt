package com.example.bot.routes

import com.example.bot.webapp.TEST_BOT_TOKEN
import com.example.bot.webapp.WebAppInitDataTestHelper
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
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

open class ClubManagerReadmissionTest : ClientManagerRoutesFixture() {
    @Test
    fun `fresh promoter invitation readmits the same account with only its current club capabilities`() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                val roster = "$C/clubs/$club/managers"
                val otherRoster = "$C/clubs/$other/managers"
                val profile = "$C/clubs/$club/profile"
                claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(otherRoster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                val old = invite(roster, SECOND_MANAGER, "FLOOR_MANAGER")
                claim(old, THIRD_MANAGER)
                claim(invite(otherRoster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
                ok("$C/clubs/$club/operations", THIRD_MANAGER)
                val fenced = invite(roster, SECOND_MANAGER, "PROMOTER")
                val before = ok(roster, SECOND_MANAGER)
                val manager =
                    before
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                val retired = ok(roster, SECOND_MANAGER, revokeSource(before, manager, "revoke_assignment"))
                assertEquals(0, retired.getValue("assignments").jsonArray.size)
                val history =
                    retired
                        .getValue("revokedAssignments")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(manager.string("id"), history.string("id"))
                assertEquals("Synthetic manager", history.string("recipientLabel"))
                assertEquals(HttpStatusCode.NotFound, requestAs(profile, THIRD_MANAGER).status)
                ok("$C/clubs/$other/operations", THIRD_MANAGER)
                for (invitation in listOf(old, fenced)) {
                    assertEquals(
                        HttpStatusCode.NotFound,
                        requestAs(
                            "$C/manager-invitations/resolve",
                            THIRD_MANAGER,
                            obj(
                                "token" to invitation.string("token"),
                            ),
                        ).status,
                    )
                }
                val newLink = invite(roster, SECOND_MANAGER, "PROMOTER")
                val token = newLink.string("token")
                val resolved = ok("$C/manager-invitations/resolve", THIRD_MANAGER, obj("token" to token))
                val verifiedLink =
                    WebAppInitDataTestHelper.createInitData(
                        TEST_BOT_TOKEN,
                        mapOf(
                            "user" to
                                WebAppInitDataTestHelper.encodeUser(
                                    THIRD_MANAGER,
                                    "club_promoter",
                                    "Анна",
                                    "Иванова",
                                ),
                            "auth_date" to Instant.now().epochSecond.toString(),
                        ),
                    )
                val accepted =
                    client.post("$C/manager-invitations/${resolved.string("id")}/claim") {
                        header("X-Telegram-Init-Data", verifiedLink)
                        header("Idempotency-Key", UUID.randomUUID().toString())
                        contentType(ContentType.Application.Json)
                        setBody(obj("token" to token, "expectedVersion" to resolved.string("version")).toString())
                    }
                assertEquals(HttpStatusCode.OK, accepted.status, accepted.bodyAsText())
                assertEquals(
                    "accepted",
                    ok("$C/manager-invitations/${resolved.string("id")}", THIRD_MANAGER).string("status"),
                )
                val replacement =
                    ok(roster, SECOND_MANAGER)
                        .getValue("assignments")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals("PROMOTER", replacement.string("role"))
                assertEquals("Анна Иванова", replacement.string("displayName"))
                assertEquals("club_promoter", replacement.string("username"))
                assertEquals(THIRD_MANAGER.toString(), replacement.string("telegramUserId"))
                assertEquals("Synthetic manager", replacement.string("recipientLabel"))
                assertFalse(replacement.string("userId") == replacement.string("telegramUserId"))
                val after = ok(profile, THIRD_MANAGER)
                assertEquals("PROMOTER", after.string("businessRole"))
                assertEquals(
                    listOf(JsonPrimitive("invitations.issue")),
                    after.getValue("guestProgramPermissions").jsonArray.toList(),
                )
                for (suffix in listOf("calendar", "operations", "managers")) {
                    assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/$club/$suffix", THIRD_MANAGER).status)
                }
                assertEquals(HttpStatusCode.NotFound, requestAs(roster, FOREIGN).status)
                ok("$C/clubs/$other/operations", THIRD_MANAGER)
            }
        }
}

@Tag("it")
class ClubManagerReadmissionPostgresIT : ClubManagerReadmissionTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
