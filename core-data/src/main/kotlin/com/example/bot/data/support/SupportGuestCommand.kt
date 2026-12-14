package com.example.bot.data.support

import com.example.bot.data.client.onboarding.OnboardingSql
import com.example.bot.data.client.onboarding.digest
import com.example.bot.data.client.onboarding.long
import kotlinx.coroutines.currentCoroutineContext
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** Command identity from the published cabinet's authenticated request. */
class SupportGuestCommand(
    val commandKey: String,
    val botEntry: String? = null,
) : AbstractCoroutineContextElement(Key) {
    companion object Key : CoroutineContext.Key<SupportGuestCommand>
}

internal class SupportGuestCommandConflict : RuntimeException()

internal class SupportGuestReceipt(
    private val sql: OnboardingSql,
    private val user: Long,
    private val club: Long,
    key: String,
    fields: List<String?>,
) {
    private val keyHash = digest(key)
    private val requestHash =
        digest(
            fields.joinToString("") { value ->
                if (value ==
                    null
                ) {
                    "-:"
                } else {
                    "${value.length}:$value"
                }
            },
        )

    fun previous(): Long? {
        val row =
            sql.row(
                "SELECT request_hash,message_id FROM staff_notice_support_commands " +
                    "WHERE user_id=? AND club_id=? AND key_hash=?",
                user,
                club,
                keyHash,
            ) ?: return null
        if (row["request_hash"] != requestHash) throw SupportGuestCommandConflict()
        return row.long("message_id")
    }

    fun record(message: Long) {
        sql.update(
            "INSERT INTO staff_notice_support_commands(user_id,club_id,key_hash,request_hash,message_id) " +
                "VALUES (?,?,?,?,?)",
            user,
            club,
            keyHash,
            requestHash,
            message,
        )
    }
}

internal suspend fun currentSupportGuestKey(): String? = currentCoroutineContext()[SupportGuestCommand]?.commandKey

internal fun OnboardingSql.supportGuestReceipt(
    key: String?,
    user: Long,
    club: Long?,
    vararg fields: String?,
): SupportGuestReceipt? {
    if (key == null || club == null || !staffNoticesPresent) return null
    lockActor(user)
    return SupportGuestReceipt(this, user, club, key, fields.asList())
}

internal fun org.jetbrains.exposed.sql.ResultRow.asPersistedGuestMessage(): com.example.bot.support.TicketMessage =
    com.example.bot.support.TicketMessage(
        id = this[TicketMessagesTable.id],
        ticketId = this[TicketMessagesTable.ticketId],
        senderType = com.example.bot.support.TicketSenderType.GUEST,
        text = this[TicketMessagesTable.text],
        attachments = this[TicketMessagesTable.attachments],
        createdAt = this[TicketMessagesTable.createdAt].toInstant(),
    )
