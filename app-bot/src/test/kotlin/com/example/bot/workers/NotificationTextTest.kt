package com.example.bot.workers

import com.example.bot.data.client.onboarding.GuestBookingNoticeDetails
import com.example.bot.data.client.onboarding.GuestBookingNoticeKind
import com.example.bot.data.client.onboarding.StaffNoticeAttempt
import com.example.bot.data.client.onboarding.StaffNoticeKind
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class NotificationTextTest {
    private val booking =
        GuestBookingNoticeDetails(
            chat = 1,
            client = 2,
            clubName = "Микс",
            businessDate = "2026-12-31",
            zone = "Europe/Moscow",
            start = Instant.parse("2026-12-31T20:00:00Z"),
            end = Instant.parse("2027-01-01T03:00:00Z"),
            table = "214",
            arrival = Instant.parse("2026-12-31T21:15:00Z"),
            retentionMinutes = 30,
            agreedMinor = 150050,
        )

    @Test
    fun `guest sees the actual arrival date after midnight and current terms only`() {
        val text = booking.bookingNoticeText(GuestBookingNoticeKind.CONFIRMED)
        assertEquals(
            "Бронь подтверждена\nМикс · стол № 214\nЖдём вас 01.01.2027 в 00:15.\n" +
                "Если задержитесь, подождём 30 мин.\nСогласованный депозит — 1500,5 ₽",
            text,
        )
        val moved = booking.copy(table = "3", arrival = booking.start, retentionMinutes = 15, agreedMinor = null)
        assertEquals(
            "Бронь изменена\nМикс · стол № 3\nЖдём вас 31.12.2026 в 23:00.\nЕсли задержитесь, подождём 15 мин.",
            moved.bookingNoticeText(GuestBookingNoticeKind.MOVED),
        )
        assertEquals(
            "Бронь отменена\nМикс · стол № 214\n01.01.2027 в 00:15",
            booking.bookingNoticeText(GuestBookingNoticeKind.CANCELLED),
        )
    }

    @Test
    fun `waiting ends at closing and missing arrival does not imply a visit time`() {
        val late = booking.copy(arrival = Instant.parse("2026-12-31T20:55:00Z"), end = checkNotNull(booking.arrival))
        val message = late.bookingNoticeText(GuestBookingNoticeKind.MOVED)
        assertTrue(message.contains("Ждём вас 31.12.2026 в 23:55."))
        assertTrue(message.contains("Держим стол до закрытия — 01.01.2027 в 00:15."))
        assertFalse(message.contains("30 мин."))
        val noTime = booking.copy(arrival = null, agreedMinor = 0)
        assertEquals(
            "Бронь подтверждена\nМикс · стол № 214\nНачало вечеринки — 31.12.2026 в 23:00.",
            noTime.bookingNoticeText(GuestBookingNoticeKind.CONFIRMED),
        )
    }

    @Test
    fun `staff sees the local event time and the separate date of the club night`() {
        val notice =
            StaffNoticeAttempt(
                id = 1,
                claim = UUID.randomUUID(),
                link = UUID.randomUUID(),
                kind = StaffNoticeKind.CONFIRMED,
                clubName = "Микс",
                zone = "Asia/Yekaterinburg",
                businessDate = "2026-12-31",
                table = "214",
                telegram = 2,
                occurredAt = Instant.parse("2026-12-31T19:05:00Z"),
                attempt = 1,
            )
        assertEquals(
            "Бронь подтверждена · 01.01.2027 00:05\nМикс · стол № 214\nКлубная ночь · 31.12.2026",
            notice.noticeText(),
        )
        val ticket = notice.copy(kind = StaffNoticeKind.TICKET_CREATED, table = null, businessDate = null)
        assertEquals("Новое обращение гостя · 01.01.2027 00:05\nМикс\nКлубная ночь не определена", ticket.noticeText())
    }
}
