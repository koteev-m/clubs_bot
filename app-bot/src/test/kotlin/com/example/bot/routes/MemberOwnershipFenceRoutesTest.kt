package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.Connection
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

open class MemberOwnershipFenceRoutesTest : ClientOnboardingRoutesTestBase(legacyClients = false) {
    protected suspend fun ApplicationTestBuilder.enrollMember(): String {
        val invitation = ok("$P/invitations", OWNER, obj("clientName" to "Polar", "recipientLabel" to "Candidate"))
        ok(
            "$C/invitations/${invitation.string("id")}/claim",
            RECIPIENT,
            obj("token" to invitation.string("token"), "expectedVersion" to invitation.string("version")),
        )
        return invitation.string("clientId")
    }

    protected suspend fun ApplicationTestBuilder.memberState(org: String) =
        ok("$P/clients/$org", OWNER)
            .getValue("members")
            .jsonArray
            .single()
            .jsonObject

    protected fun reviewed(
        member: JsonObject,
        expected: Boolean,
    ) = JsonObject(version(member) + ("expectedBusinessOwner" to JsonPrimitive(expected)))

    @Test
    fun `owner confirmation under the same version requires a new explicit decision`() =
        database { source ->
            withApp(source) {
                val org = enrollMember()
                val first = memberState(org)
                val path = "$P/clients/$org/members/${first.string("userId")}"
                assertEquals("false", first.string("businessOwner"))
                val stale = reviewed(first, false)
                ok("$path/business-owner", OWNER, version(first))
                val owner = memberState(org)
                assertEquals("true", owner.string("businessOwner"))
                assertEquals(first.string("version"), owner.string("version"))
                val audit = source.scalar("SELECT COUNT(*) FROM audit_log")
                requestAs("$path/revoke", OWNER, stale).assertClientError(HttpStatusCode.Conflict, "version_conflict")
                assertEquals(owner, memberState(org))
                assertEquals(audit, source.scalar("SELECT COUNT(*) FROM audit_log"))
                val consent = reviewed(owner, true)
                val key = UUID.randomUUID().toString()
                val revoked = ok("$path/revoke", OWNER, consent, key = key)
                assertEquals("false", revoked.string("active"))
                assertEquals("false", revoked.string("businessOwner"))
                assertEquals(revoked, ok("$path/revoke", OWNER, consent, key = key))
                requestAs("$path/revoke", OWNER, stale, key = key)
                    .assertClientError(HttpStatusCode.Conflict, "idempotency_conflict")
                val restore =
                    JsonObject(
                        version(revoked) +
                            mapOf(
                                "permissions" to JsonArray(listOf(JsonPrimitive("client.application.manage"))),
                                "clubGrants" to JsonArray(emptyList()),
                            ),
                    )
                ok("$path/restore", OWNER, restore)
                val restored = memberState(org)
                assertEquals("true", restored.string("active"))
                assertEquals("false", restored.string("businessOwner"))
                assertTrue(JsonPrimitive("client.application.manage") in restored.getValue("permissions").jsonArray)
                requestAs("$path/revoke", OWNER, stale).assertClientError(HttpStatusCode.Conflict, "version_conflict")
                ok("$path/business-owner", OWNER, version(restored))
                assertEquals("true", memberState(org).string("businessOwner"))
                assertEquals("false", ok("$path/revoke", OWNER, version(restored)).string("active"))
            }
        }

    @Test
    fun `ordinary revocation validates an explicit boolean without changing restore semantics`() =
        database { source ->
            withApp(source) {
                val org = enrollMember()
                val member = memberState(org)
                val path = "$P/clients/$org/members/${member.string("userId")}"
                val revoke = "$path/revoke"
                for (invalid in listOf(JsonNull, JsonPrimitive("false"), JsonPrimitive(0), JsonArray(emptyList()))) {
                    val command = JsonObject(version(member) + ("expectedBusinessOwner" to invalid))
                    requestAs(revoke, OWNER, command).assertClientError(HttpStatusCode.BadRequest, "validation_error")
                }
                requestAs(revoke, OWNER, reviewed(member, true))
                    .assertClientError(HttpStatusCode.Conflict, "version_conflict")
                assertEquals(member, memberState(org))
                val revoked = ok(revoke, OWNER, reviewed(member, false))
                assertEquals("false", revoked.string("active"))
                requestAs("$path/restore", OWNER, reviewed(revoked, false))
                    .assertClientError(HttpStatusCode.BadRequest, "validation_error")
                assertEquals("false", memberState(org).string("active"))
            }
        }
}

@Tag("it")
class MemberOwnershipFencePostgresIT : MemberOwnershipFenceRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)

    // A third connection holds the organization row as a barrier. Both Ktor commands
    // must actually overlap on distinct backends. Observe lock waits, never guess by time.
    @Test
    fun `a stale ordinary revoke queued behind ownership confirmation cannot disable the owner`() =
        contended(confirmFirst = true)

    @Test
    fun `an ordinary revoke winning the lock prevents late confirmation of the revoked version`() =
        contended(confirmFirst = false)

    private fun contended(confirmFirst: Boolean) =
        database { source ->
            withApp(source) {
                val org = enrollMember()
                val member = memberState(org)
                val path = "$P/clients/$org/members/${member.string("userId")}"
                val confirm = "$path/business-owner" to version(member)
                val revoke = "$path/revoke" to reviewed(member, false)
                val (first, second) = if (confirmFirst) confirm to revoke else revoke to confirm
                source.connection.use { barrier ->
                    barrier.autoCommit = false
                    barrier.createStatement().use { it.execute("SELECT id FROM clients WHERE id=$org FOR UPDATE") }
                    coroutineScope {
                        val winner = async { requestAs(first.first, OWNER, first.second) }
                        val loser =
                            try {
                                val blocked = barrier.awaitWaitingBackend("pg_backend_pid()")
                                async { requestAs(second.first, OWNER, second.second) }.also {
                                    assertNotEquals(blocked, barrier.awaitWaitingBackend(blocked.toString()))
                                }
                            } finally {
                                barrier.rollback()
                            }
                        assertEquals(HttpStatusCode.OK, winner.await().status)
                        val other = loser.await()
                        if (confirmFirst) {
                            other.assertClientError(HttpStatusCode.Conflict, "version_conflict")
                        } else {
                            other.assertClientError(HttpStatusCode.NotFound, "not_found")
                        }
                    }
                }
                val outcome = memberState(org)
                assertEquals(confirmFirst.toString(), outcome.string("active"))
                assertEquals(confirmFirst.toString(), outcome.string("businessOwner"))
            }
        }

    private suspend fun Connection.awaitWaitingBackend(blocker: String) =
        withTimeout(15_000) {
            var backend: Int? = null
            val query = "SELECT pid FROM pg_locks WHERE NOT granted AND $blocker=ANY(pg_blocking_pids(pid))"
            while (backend == null) {
                createStatement().use { statement ->
                    statement.executeQuery(query).use { if (it.next()) backend = it.getInt(1) }
                }
                if (backend == null) delay(20)
            }
            checkNotNull(backend)
        }
}
