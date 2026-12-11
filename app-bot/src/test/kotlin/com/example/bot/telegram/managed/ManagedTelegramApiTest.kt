package com.example.bot.telegram.managed

import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Test
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.net.http.HttpClient
import java.net.http.HttpHeaders
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ManagedTelegramApiTest {
    @Test
    fun `requires manager capability checks restriction and trusts only the username observed by candidate getMe`() =
        runBlocking {
            val transport = FakeTransport()
            val api = managedApi(transport)

            assertEquals("observed_pilot_bot", api.verifyCandidate(CANDIDATE))
            assertEquals(
                listOf(
                    ManagedTelegramMethod.GET_ME,
                    ManagedTelegramMethod.GET_MANAGED_BOT_ACCESS_SETTINGS,
                    ManagedTelegramMethod.GET_MANAGED_BOT_TOKEN,
                    ManagedTelegramMethod.GET_ME,
                ),
                transport.calls.map { it.method },
            )
            assertTrue(transport.calls.dropLast(1).all { it.token == MANAGER_CREDENTIAL })
            assertEquals(CANDIDATE_CREDENTIAL, transport.calls.last().token)
            assertEquals(
                List(2) { buildJsonObject { put("user_id", CANDIDATE) } },
                transport.calls.subList(1, 3).map { it.payload },
            )
        }

    @Test
    fun `requires exact manager identity and never queries the platform or manager bot as a candidate`() =
        runBlocking {
            val transport = FakeTransport()
            val api = managedApi(transport)
            assertNull(api.verifyCandidate(PLATFORM))
            assertNull(api.verifyCandidate(MANAGER))
            assertNull(api.verifyCandidate(0))
            assertTrue(transport.calls.isEmpty())

            for (response in listOf(
                """{"id":$PLATFORM,"is_bot":true,"can_manage_bots":true}""",
                """{"id":$MANAGER,"is_bot":true,"can_manage_bots":"true"}""",
                """{"id":$MANAGER,"is_bot":false,"can_manage_bots":true}""",
            )) {
                transport.managerResult = response
                transport.calls.clear()
                assertNull(api.verifyCandidate(CANDIDATE))
                assertEquals(listOf(ManagedTelegramMethod.GET_ME), transport.calls.map { it.method })
            }
            transport.calls.clear()
            val wrongManager = ManagedTelegramApi(MANAGER, PLATFORM, { CANDIDATE_CREDENTIAL }, transport)
            assertNull(wrongManager.verifyCandidate(CANDIDATE))
            assertTrue(transport.calls.isEmpty())
        }

    @Test
    fun `never fetches a credential for a public bot or a restricted bot with unapproved users`() =
        runBlocking {
            val transport = FakeTransport()
            val api = managedApi(transport)
            for (response in listOf(
                """{"is_access_restricted":false}""",
                """{"is_access_restricted":"true"}""",
                """{"is_access_restricted":true,"added_users":[{"id":$TEST_GUEST}]}""",
                """{"is_access_restricted":true,"added_users":null}""",
            )) {
                transport.accessResult = response
                transport.calls.clear()
                assertNull(api.verifyCandidate(CANDIDATE))
                assertEquals(2, transport.calls.size)
                assertEquals(ManagedTelegramMethod.GET_MANAGED_BOT_ACCESS_SETTINGS, transport.calls.last().method)
            }
            transport.accessResult = """{"is_access_restricted":true,"added_users":[{"id":$TEST_GUEST}]}"""
            val allowed = ManagedTelegramApi(MANAGER, PLATFORM, { MANAGER_CREDENTIAL }, transport, setOf(TEST_GUEST))
            assertEquals("observed_pilot_bot", allowed.verifyCandidate(CANDIDATE))
        }

    @Test
    fun `fails closed on mismatched credential or identity and inactive canonical username`() =
        runBlocking {
            val transport = FakeTransport()
            val api = managedApi(transport)
            transport.candidateCredential = MANAGER_CREDENTIAL
            assertNull(api.verifyCandidate(CANDIDATE))
            assertEquals(ManagedTelegramMethod.GET_MANAGED_BOT_TOKEN, transport.calls.last().method)

            transport.candidateCredential = CANDIDATE_CREDENTIAL
            for (response in listOf(
                """{"id":$PLATFORM,"is_bot":true,"username":"observed_pilot_bot"}""",
                """{"id":"$CANDIDATE","is_bot":true,"username":"observed_pilot_bot"}""",
                """{"id":$CANDIDATE,"is_bot":true,"username":"observed_pilot_bot",
                    "active_usernames":["another_bot"]}""",
                """{"id":$CANDIDATE,"is_bot":true,"username":"invalid/path"}""",
            )) {
                transport.candidateResult = response
                assertNull(api.verifyCandidate(CANDIDATE))
            }
        }

    @Test
    fun `sanitizes protocol failures and exceptions without swallowing coroutine cancellation`() =
        runBlocking {
            val failing = ManagedTelegramHttpTransport { _, _, _ -> throw IOException(MANAGER_CREDENTIAL) }
            assertNull(managedApi(failing).verifyCandidate(CANDIDATE))
            val error =
                ManagedTelegramHttpTransport { _, _, _ ->
                    parsed("""{"ok":false,"description":"$MANAGER_CREDENTIAL"}""")
                }
            assertNull(managedApi(error).verifyCandidate(CANDIDATE))
            val cancelled = ManagedTelegramHttpTransport { _, _, _ -> throw CancellationException("cancelled") }
            assertFailsWith<CancellationException> { managedApi(cancelled).verifyCandidate(CANDIDATE) }
            Unit
        }

    @Test
    fun `posts JSON to the fixed Telegram host and rejects unsafe responses without following redirects`() =
        runBlocking {
            val request = slot<HttpRequest>()
            val client = mockk<HttpClient>()
            every { client.followRedirects() } returns HttpClient.Redirect.NEVER
            val reply = mockk<HttpResponse<InputStream>>()
            every { client.send(capture(request), any<HttpResponse.BodyHandler<InputStream>>()) } returns reply
            every { reply.statusCode() } returns 200
            every { reply.headers() } returns jsonHeaders()
            every { reply.body() } answers { jsonInput("""{"ok":true,"result":true}""") }

            val transport = JdkManagedTelegramHttpTransport(client)
            val body = buildJsonObject { put("user_id", CANDIDATE) }
            assertEquals(
                parsed("""{"ok":true,"result":true}"""),
                transport.post(ManagedTelegramMethod.GET_MANAGED_BOT_TOKEN, MANAGER_CREDENTIAL, body),
            )
            val sent = request.captured
            assertEquals("POST", sent.method())
            assertEquals("https", sent.uri().scheme)
            assertEquals("api.telegram.org", sent.uri().host)
            assertEquals("/bot$MANAGER_CREDENTIAL/getManagedBotToken", sent.uri().path)
            assertNull(sent.uri().query)
            assertEquals("application/json", sent.headers().firstValue("Content-Type").get())

            every { reply.statusCode() } returns 302
            assertNull(transport.post(ManagedTelegramMethod.GET_ME, MANAGER_CREDENTIAL, body))
            every { reply.statusCode() } returns 200
            every { reply.body() } answers { ByteArrayInputStream(ByteArray(70 * 1024)) }
            assertNull(transport.post(ManagedTelegramMethod.GET_ME, MANAGER_CREDENTIAL, body))
            every { reply.body() } answers { jsonInput("malformed:$MANAGER_CREDENTIAL") }
            assertNull(transport.post(ManagedTelegramMethod.GET_ME, MANAGER_CREDENTIAL, body))
            assertNull(transport.post(ManagedTelegramMethod.GET_ME, "$MANAGER_CREDENTIAL/extra", body))
            verify(exactly = 4) { client.send(any(), any<HttpResponse.BodyHandler<InputStream>>()) }
        }

    private class FakeTransport : ManagedTelegramHttpTransport {
        val calls = mutableListOf<Call>()
        var managerResult = """{"id":$MANAGER,"is_bot":true,"can_manage_bots":true}"""
        var accessResult = """{"is_access_restricted":true}"""
        var candidateCredential = CANDIDATE_CREDENTIAL
        var candidateResult =
            """{"id":$CANDIDATE,"is_bot":true,"username":"observed_pilot_bot",
                "active_usernames":["observed_pilot_bot","another_bot"]}"""

        override suspend fun post(
            method: ManagedTelegramMethod,
            token: String,
            payload: JsonObject,
        ): JsonElement {
            calls += Call(method, token, payload)
            val result =
                when (method) {
                    ManagedTelegramMethod.GET_ME -> if (token == MANAGER_CREDENTIAL) managerResult else candidateResult
                    ManagedTelegramMethod.GET_MANAGED_BOT_TOKEN -> "\"$candidateCredential\""
                    ManagedTelegramMethod.GET_MANAGED_BOT_ACCESS_SETTINGS -> accessResult
                }
            return parsed("""{"ok":true,"result":$result}""")
        }
    }

    private data class Call(
        val method: ManagedTelegramMethod,
        val token: String,
        val payload: JsonObject,
    )

    private companion object {
        const val PLATFORM = 131L
        const val MANAGER = 4_400_000_001L
        const val CANDIDATE = 4_400_000_002L
        const val TEST_GUEST = 4_400_000_003L
        const val MANAGER_CREDENTIAL = "$MANAGER:fixture_manager"
        const val CANDIDATE_CREDENTIAL = "$CANDIDATE:fixture_candidate"

        fun managedApi(transport: ManagedTelegramHttpTransport) =
            ManagedTelegramApi(MANAGER, PLATFORM, { MANAGER_CREDENTIAL }, transport)

        fun jsonHeaders(): HttpHeaders =
            HttpHeaders.of(mapOf("Content-Type" to listOf("application/json; charset=utf-8"))) { _, _ -> true }

        fun parsed(text: String): JsonElement = Json.parseToJsonElement(text)

        fun jsonInput(text: String): InputStream = ByteArrayInputStream(text.toByteArray())
    }
}
