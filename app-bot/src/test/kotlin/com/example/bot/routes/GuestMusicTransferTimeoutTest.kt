package com.example.bot.routes

import com.example.bot.ktor.plugins.beginAuthorizedMusicTransfer
import com.example.bot.plugins.installRequestGuardsFromEnv
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.response.respond
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.delay
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals

class GuestMusicTransferTimeoutTest {
    @Test
    fun `only an approved media transfer outlives the normal request deadline`() =
        testApplication {
            application {
                install(ContentNegotiation) { json() }
                installRequestGuardsFromEnv { if (it == "HTTP_REQUEST_TIMEOUT_MS") "200" else null }
                routing {
                    post("/api/guest-club-music/1/staff/8/{operation}") {
                        if (call.parameters["operation"] != "cover" && call.request.receiveChannel().awaitContent()) {
                            call.beginAuthorizedMusicTransfer()
                        }
                        delay(500)
                        call.respond(HttpStatusCode.OK)
                    }
                }
            }
            val path = "/api/guest-club-music/1/staff/8"
            assertEquals(HttpStatusCode.OK, client.post("$path/audio") { setBody("test") }.status)
            assertEquals(HttpStatusCode.RequestTimeout, client.post("$path/cover") { setBody("test") }.status)
            assertEquals(HttpStatusCode.RequestTimeout, client.post("$path/publication") { setBody("test") }.status)
        }
}
