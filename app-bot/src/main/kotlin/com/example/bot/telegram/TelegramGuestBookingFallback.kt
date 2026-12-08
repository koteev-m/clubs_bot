package com.example.bot.telegram

import com.example.bot.data.client.onboarding.GuestChatBooking
import com.example.bot.data.client.onboarding.GuestChatBookingStatus
import com.example.bot.data.client.onboarding.GuestChatClub
import com.example.bot.data.client.onboarding.GuestChatDeposit
import com.example.bot.data.client.onboarding.OnboardingActor
import com.pengrad.telegrambot.model.Chat
import com.pengrad.telegrambot.model.LinkPreviewOptions
import com.pengrad.telegrambot.model.Message
import com.pengrad.telegrambot.model.WebAppInfo
import com.pengrad.telegrambot.model.request.InlineKeyboardButton
import com.pengrad.telegrambot.model.request.InlineKeyboardMarkup
import com.pengrad.telegrambot.request.BaseRequest
import com.pengrad.telegrambot.request.SendMessage
import com.pengrad.telegrambot.response.BaseResponse
import io.ktor.http.URLBuilder
import org.slf4j.LoggerFactory
import java.math.BigDecimal
import java.net.URI
import java.time.format.DateTimeFormatter
import kotlin.coroutines.cancellation.CancellationException

class TelegramGuestBookingFallback(
    private val send: suspend (BaseRequest<*, *>) -> BaseResponse,
    private val bookings: suspend (OnboardingActor) -> List<GuestChatBooking>,
    private val invitationClubs: suspend (OnboardingActor) -> List<GuestChatClub>,
    private val botUsername: String?,
    private val miniAppUrl: String?,
) {
    suspend fun my(message: Message) {
        val actor = privateActor(message) ?: return
        val own = read { bookings(actor) }
        when {
            own == null -> reply(actor, "Не удалось загрузить брони. Попробуйте /my чуть позже.")
            own.isEmpty() -> reply(actor, "Ближайших активных броней нет.")
            else -> own.forEach { reply(actor, bookingText(it), listOfNotNull(bookingButton(it))) }
        }
    }

    suspend fun qr(message: Message) {
        val actor = privateActor(message) ?: return
        val eligible = read { invitationClubs(actor) }
        when {
            eligible == null -> reply(actor, "Не удалось проверить приглашения. Попробуйте /qr чуть позже.")
            eligible.isEmpty() -> reply(actor, NO_ACTIVE_INVITATION)
            else -> {
                val buttons =
                    eligible.mapNotNull { club ->
                        button("Приглашения · ${club.name.take(CLUB_LABEL_LIMIT)}", club.id, "invitations")
                    }
                reply(actor, ACTIVE_INVITATION, buttons)
            }
        }
    }

    private fun privateActor(message: Message): OnboardingActor? {
        val id = message.from()?.id() ?: return null
        return if (id > 0 && message.chat().type() == Chat.Type.Private && message.chat().id() == id) {
            OnboardingActor(id, "platform")
        } else {
            null
        }
    }

    private suspend fun <T : Any> read(block: suspend () -> T): T? =
        try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            logger.warn("Telegram guest fallback read failed")
            null
        }

    private suspend fun reply(
        actor: OnboardingActor,
        text: String,
        options: List<InlineKeyboardButton> = emptyList(),
    ) {
        val request =
            SendMessage(
                actor.telegramUserId,
                text,
            ).protectContent(true).linkPreviewOptions(LinkPreviewOptions().isDisabled(true))
        if (options.isNotEmpty()) {
            val keyboard = InlineKeyboardMarkup()
            options.forEach { keyboard.addRow(it) }
            request.replyMarkup(keyboard)
        }
        send(request)
    }

    private fun bookingButton(booking: GuestChatBooking): InlineKeyboardButton? {
        val label = "Открыть мою бронь"
        val bot = botUsername?.removePrefix("@")?.takeIf(BOT_NAME::matches)
        return if (bot != null) {
            InlineKeyboardButton(label).url("https://t.me/$bot?startapp=gc_${booking.club.id}_b_${booking.id}")
        } else {
            button(label, booking.club.id, "b/${booking.id}")
        }
    }

    private fun button(
        text: String,
        club: Long,
        route: String,
    ): InlineKeyboardButton? {
        val base =
            miniAppUrl
                ?.let { runCatching { URI(it) }.getOrNull() }
                ?.takeIf { it.scheme == "https" && !it.host.isNullOrBlank() && it.rawUserInfo == null }
                ?: return null
        val url =
            URLBuilder(base.toString())
                .apply {
                    encodedParameters.clear()
                    parameters["mode"] = "guest-cabinet"
                    parameters["club"] = club.toString()
                    fragment = route
                }.buildString()
        return InlineKeyboardButton(text).webApp(WebAppInfo(url))
    }
}

private fun bookingText(booking: GuestChatBooking): String =
    buildString {
        val hours = DATE_TIME.withZone(booking.zone)
        appendLine(booking.club.name)
        appendLine("Операционная ночь: ${DATE.format(booking.businessDate)}")
        appendLine("${hours.format(booking.startsAt)} — ${hours.format(booking.endsAt)}")
        appendLine("Стол: № ${booking.table}")
        appendLine(
            booking.arrival?.let { "Заявленное время прихода: ${hours.format(it)}" } ?: "Время прихода не указано.",
        )
        appendLine("Статус: ${booking.status.label()}")
        appendLine(booking.deposit.description())
        booking.deposit.agreed?.let { appendLine("Согласованный депозит: ${it.rubles()}") }
        append("На входе назовите имя в брони или номер стола.")
    }

private fun GuestChatBookingStatus.label(): String =
    when (this) {
        GuestChatBookingStatus.BOOKED -> "Подтверждена"
        GuestChatBookingStatus.SEATED -> "Гости за столом"
        GuestChatBookingStatus.ARRIVED -> "Приход отмечен"
        GuestChatBookingStatus.ENTRY_UNCONFIRMED -> "Вход не подтверждён"
        GuestChatBookingStatus.WAITING_EXPIRED -> "Время ожидания истекло"
    }

private fun GuestChatDeposit.description(): String =
    if (includedGuests != null) {
        "Условие депозита: ${base.rubles()} до $includedGuests гостей, " +
            "+${checkNotNull(extra).rubles()} за каждого следующего."
    } else if (base.signum() == 0) {
        "Без минимального депозита."
    } else {
        "Минимальный депозит: ${base.rubles()} за стол."
    }

private fun BigDecimal.rubles(): String = stripTrailingZeros().toPlainString() + " ₽"

private val logger = LoggerFactory.getLogger(TelegramGuestBookingFallback::class.java)
private val DATE = DateTimeFormatter.ofPattern("dd.MM.uuuu")
private val DATE_TIME = DateTimeFormatter.ofPattern("dd.MM.uuuu HH:mm")
private val BOT_NAME = Regex("[A-Za-z][A-Za-z0-9_]{4,31}")
private const val CLUB_LABEL_LIMIT = 42
private const val NO_ACTIVE_INVITATION =
    "Действующих персональных приглашений нет. Для брони назовите на входе имя в брони или номер стола."
private const val ACTIVE_INVITATION =
    "Есть действующее персональное приглашение. Откройте его QR в гостевом кабинете. " +
        "Если кабинет недоступен, назовите на входе имя из приглашения."
