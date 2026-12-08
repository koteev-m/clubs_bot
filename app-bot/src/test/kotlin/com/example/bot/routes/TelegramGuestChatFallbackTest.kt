package com.example.bot.routes

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.telegram.TelegramGuestBookingFallback
import com.pengrad.telegrambot.model.Chat
import com.pengrad.telegrambot.model.Message
import com.pengrad.telegrambot.request.SendMessage
import com.pengrad.telegrambot.response.BaseResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.mockk.every
import io.mockk.mockk
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.ZoneOffset
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class TelegramGuestChatFallbackTest : GuestCabinetRoutesFixture() {
    @Test
    fun `chat reads canonical owned bookings and respects publication and cancellation`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture) {
                val root = "/api/guest-cabinet/clubs/${fixture.club}"
                val hold =
                    ok(
                        "$root/holds",
                        CABINET_GUEST,
                        obj(
                            "nightId" to fixture.night,
                            "tableId" to fixture.otherTable,
                        ),
                    )
                val booked = ok("$root/bookings", CABINET_GUEST, confirmation(fixture, hold, 2))
                val chat = chat(source, fixture)
                val own = chat.my()
                assertTrue(own.contains("Стол: № 2"))
                assertTrue(own.contains("Статус: Подтверждена"))
                assertTrue(own.contains("Согласованный депозит: 8000 ₽"))
                assertFalse(own.contains("Внесено"))
                assertEquals(EMPTY, chat.my(FOREIGN))
                assertEquals(EMPTY, chat(source, fixture, GuestPublication(setOf(fixture.other.toLong()))).my())
                val denied = chat(source, fixture, GuestPublication(setOf(fixture.club.toLong()), setOf(FOREIGN)))
                assertTrue(denied.my().contains("Не удалось загрузить"))
                val club = fixture.club.toLong()
                val scoped = GuestPublication(setOf(club), audience = ClientAudience.Client(987654321, setOf(club)))
                assertEquals(EMPTY, chat(source, fixture, scoped).my())
                ok("$root/bookings/${booked.string("id")}/cancel", CABINET_GUEST, obj())
                assertEquals(EMPTY, chat.my())

                source.connection.use { connection ->
                    connection.createStatement().use {
                        it.execute(
                            "ALTER TABLE bookings RENAME TO broken_booking_read",
                        )
                    }
                }
                assertTrue(chat.my().contains("Не удалось загрузить брони"))
                assertTrue(chat.my().contains("Попробуйте /my"))
            }
        }

    @Test
    fun `qr only offers a live Mini App link for an owned accepted invitation`() =
        database { source ->
            val fixture = prepare(source, currentNight = true)
            val readAt = fixture.start.plusSeconds(135)
            withGuestApp(source, fixture, guestTime = readAt) {
                val chat = chat(source, fixture, clock = Clock.fixed(readAt, ZoneOffset.UTC))
                val staff = "/api/guest-cabinet-invitations/staff/clubs/${fixture.club}"
                val guest = "/api/guest-cabinet-invitations/clubs/${fixture.club}"
                val issued =
                    requestAs(
                        staff,
                        SECOND_MANAGER,
                        obj("nightId" to fixture.night, "name" to "Гость", "conditions" to "Вход по имени"),
                        key = UUID.randomUUID().toString(),
                    )
                val body = issued.bodyAsText()
                assertEquals(HttpStatusCode.Created, issued.status, body)
                val invite = Json.parseToJsonElement(body).jsonObject
                assertFalse(chat.qr().parameters.containsKey("reply_markup"))

                val token = invite.string("link").substringAfterLast("_i_")
                val accepted = ok("$guest/accept", CABINET_GUEST, obj("token" to token))
                assertTrue(accepted.toString().contains("gc-invite:"))
                val response = chat.qr()
                assertTrue(response.text.contains("Есть действующее персональное приглашение"))
                assertFalse(response.text.contains("gc-invite:"))
                assertFalse(response.text.contains(token))
                assertTrue(response.parameters.containsKey("reply_markup"))
                assertFalse(chat.qr(FOREIGN).parameters.containsKey("reply_markup"))

                val id = invite.getValue("invitation").jsonObject.string("id")
                ok("$staff/$id/revoke", SECOND_MANAGER, obj())
                assertFalse(chat.qr().parameters.containsKey("reply_markup"))
            }
        }

    private fun chat(
        source: DataSource,
        fixture: Fixture,
        publication: GuestPublication = GuestPublication(setOf(fixture.club.toLong())),
        clock: Clock = Clock.fixed(fixture.start.minusSeconds(60), ZoneOffset.UTC),
    ): ChatProbe {
        val cabinet = GuestCabinetRepository(source, null, clock, PhoneCipher("fixture"), publication = publication)
        return ChatProbe(cabinet)
    }

    private class ChatProbe(
        cabinet: GuestCabinetRepository,
    ) {
        val sent = mutableListOf<SendMessage>()
        private val commands =
            TelegramGuestBookingFallback(
                send = {
                    sent += it as SendMessage
                    mockk<BaseResponse>()
                },
                bookings = cabinet.chat::bookings,
                invitationClubs = cabinet.chat::invitationClubs,
                botUsername = "synthetic_bot",
                miniAppUrl = "https://guest.example.test/app",
            )

        suspend fun my(user: Long = CABINET_GUEST): String {
            commands.my(message(user))
            assertEquals(user, sent.last().parameters["chat_id"])
            return sent.last().text
        }

        suspend fun qr(user: Long = CABINET_GUEST): SendMessage {
            commands.qr(message(user))
            assertEquals(user, sent.last().parameters["chat_id"])
            return sent.last()
        }

        private fun message(user: Long): Message =
            mockk {
                every { from() } returns mockk { every { id() } returns user }
                every { chat() } returns
                    mockk {
                        every { id() } returns user
                        every { type() } returns Chat.Type.Private
                    }
            }
    }

    private companion object {
        const val EMPTY = "Ближайших активных броней нет."
    }
}

@Tag("it")
class TelegramGuestChatFallbackPostgresIT : TelegramGuestChatFallbackTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
