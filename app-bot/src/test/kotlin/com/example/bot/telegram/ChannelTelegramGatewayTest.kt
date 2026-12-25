package com.example.bot.telegram

import com.example.bot.data.client.onboarding.ChannelMessage
import com.example.bot.data.client.onboarding.ChannelResult
import com.example.bot.data.client.onboarding.GuestHallPlan
import com.example.bot.data.client.onboarding.VerifiedChannel
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.call
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondText
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import org.junit.jupiter.api.Test
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ChannelTelegramGatewayTest {
    @Test
    fun prepareRegistrationDoesNotSendAndOnlyEnablesUserChoice() =
        testApplication {
            var requests = 0
            val link = "https://t.me/ExampleBot?startapp=gc_42_s_example"
            externalServices {
                hosts(ENDPOINT) {
                    routing {
                        post("/savePreparedInlineMessage") {
                            requests++
                            val body = call.receiveText()
                            assertTrue(body.contains("\"user_id\":901"))
                            assertTrue(body.contains("\"allow_group_chats\":true"))
                            assertTrue(body.contains("\"allow_user_chats\":true"))
                            assertTrue(body.contains("\"text\":\"Записаться\""))
                            assertTrue(body.contains(link))
                            assertTrue(!body.contains("chat_id") && !body.contains("gc-invite:"))
                            call.respondText("""{"ok":true,"result":{"id":"prepared"}}""")
                        }
                    }
                }
            }
            val gateway = ChannelTelegramGateway(client, ENDPOINT, 900)
            assertEquals("prepared", gateway.prepareRegistration(901, "Вечеринка", link))
            assertEquals(1, requests)
        }

    @Test
    fun `private selection requests channel and live checks reject group bot without posting and wrong admin`() =
        testApplication {
            var picker = ""
            var channel = true
            var name = ""","username":"night_club""""
            var right = true
            var owner = true
            externalServices {
                hosts(ENDPOINT) {
                    routing {
                        post("/sendMessage") {
                            picker = call.receiveText()
                            call.respondText("""{"ok":true,"result":{"message_id":4}}""")
                        }
                        post("/getChat") {
                            val type = if (channel) "channel" else "supergroup"
                            call.respondText(OK + """{"type":"$type","id":-10,"title":"Ночь"$name}}""")
                        }
                        post("/getChatMember") {
                            val bot = call.receiveText().contains("\"user_id\":900")
                            val subject =
                                if (bot) {
                                    900
                                } else if (owner) {
                                    1
                                } else {
                                    2
                                }
                            val user = """{"id":$subject,"is_bot":$bot}"""
                            val result =
                                if (bot) {
                                    """{"status":"administrator","user":$user,"can_post_messages":$right}"""
                                } else {
                                    """{"status":"creator","user":$user}"""
                                }
                            call.respondText(OK + result + "}")
                        }
                    }
                }
            }
            val gateway = ChannelTelegramGateway(client, ENDPOINT, 900)
            gateway.picker(1, 19)
            assertTrue(picker.contains("\"request_id\":19"))
            assertTrue(picker.contains("\"chat_is_channel\":true"))
            assertEquals(VerifiedChannel("Ночь", "night_club"), gateway.verifiedChannel(1, -10))
            name = ""","username":"not valid""""
            assertNull(gateway.verifiedChannel(1, -10))
            name = ""
            assertEquals(VerifiedChannel("Ночь", null), gateway.verifiedChannel(1, -10))
            assertNull(gateway.verifiedChannel(1, -11))
            channel = false
            assertNull(gateway.verifiedChannel(1, -10))
            channel = true
            right = false
            assertNull(gateway.verifiedChannel(1, -10))
            right = true
            owner = false
            assertNull(gateway.verifiedChannel(1, -10))
        }

    @Test
    fun `wire sends caption photo and deep link and requires a matching target for success`() =
        testApplication {
            val bodies = mutableListOf<String>()
            var status = HttpStatusCode.OK
            var answer = OK + """{"message_id":1,"date":1770000123,"chat":{"id":-10,"type":"channel"}}}"""
            externalServices {
                hosts(ENDPOINT) {
                    routing {
                        post("/{method}") {
                            bodies += call.parameters["method"] + " " + call.receiveText()
                            call.respondText(answer, ContentType.Application.Json, status)
                        }
                    }
                }
            }
            val gateway = ChannelTelegramGateway(client, ENDPOINT, 900)
            val message = ChannelMessage(-10, "Анонс", "https://t.me/fixture_bot?startapp=gc_9_e_12", null)
            assertEquals(ChannelResult.Sent(1, Instant.ofEpochSecond(1770000123)), gateway.post(message))
            assertTrue(bodies.single().startsWith("sendMessage "))
            val image = GuestHallPlan("image/jpeg", "poster-sample".toByteArray())
            assertEquals(
                ChannelResult.Sent(1, Instant.ofEpochSecond(1770000123)),
                gateway.post(message.copy(photo = image)),
            )
            val multipart = bodies.last()
            for (field in listOf(
                "sendPhoto ",
                "caption",
                "Анонс",
                "image/jpeg",
                "poster-sample",
                "Открыть вечеринку",
                message.url,
            )) {
                assertTrue(multipart.contains(field), field)
            }
            val success = answer
            answer = success.replace("1770000123", "0")
            assertEquals(ChannelResult.Unknown, gateway.post(message))
            answer = success.replace("-10", "-20")
            assertEquals(ChannelResult.Unknown, gateway.post(message))
            status = HttpStatusCode.TooManyRequests
            answer = """{"ok":false,"error_code":429}"""
            assertEquals(ChannelResult.Rejected, gateway.post(message))
            status = HttpStatusCode.InternalServerError
            assertEquals(ChannelResult.Unknown, gateway.post(message))
            assertEquals(6, bodies.size)
        }

    private companion object {
        const val ENDPOINT = "https://channel-telegram.test"
        const val OK = """{"ok":true,"result":"""
    }
}
