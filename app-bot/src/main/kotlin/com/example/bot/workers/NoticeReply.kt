package com.example.bot.workers

import com.fasterxml.jackson.core.JsonProcessingException
import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.json.JsonMapper
import com.fasterxml.jackson.databind.node.BooleanNode
import com.fasterxml.jackson.databind.node.IntNode

/** Only a confirmed rejection permits a queue to retry or impose a shared cooldown. */
internal sealed interface NoticeReply {
    data class Sent(
        val messageId: Int,
    ) : NoticeReply

    data class RateLimited(
        val retryAfterSeconds: Long,
    ) : NoticeReply

    data object Temporary : NoticeReply

    data object Rejected : NoticeReply

    data object Unknown : NoticeReply
}

private val TELEGRAM_CLIENT_ERRORS = 400..499

// Parse one complete JSON value. A second value or a duplicate key can contradict the first verdict.
private val noticeJson =
    JsonMapper
        .builder()
        .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
        .build()

internal fun TelegramBookingReply.classifyNotice(): NoticeReply {
    val response =
        try {
            noticeJson.readTree(body)
        } catch (_: JsonProcessingException) {
            return NoticeReply.Unknown
        }
    val ok = response.path("ok")
    val retryAfter = response.path("parameters").path("retry_after")
    val messageId = response.path("result").path("message_id").positiveInt()
    return when {
        response.has("message_id") -> NoticeReply.Unknown
        status in TELEGRAM_SUCCESS &&
            ok == BooleanNode.TRUE &&
            messageId != null &&
            !response.has("error_code") &&
            retryAfter.isMissingNode -> NoticeReply.Sent(messageId)
        ok != BooleanNode.FALSE ||
            response.path("error_code") != IntNode.valueOf(status) ||
            response.has("result") -> NoticeReply.Unknown
        status == TOO_MANY_REQUESTS ->
            NoticeReply.RateLimited(retryAfter.positiveInt()?.toLong() ?: DEFAULT_RATE_LIMIT_SECONDS)
        status in TELEGRAM_SERVER_ERRORS -> NoticeReply.Temporary
        status in TELEGRAM_CLIENT_ERRORS -> NoticeReply.Rejected
        else -> NoticeReply.Unknown
    }
}

private fun JsonNode.positiveInt(): Int? = takeIf { it.isInt }?.intValue()?.takeIf { it > 0 }
