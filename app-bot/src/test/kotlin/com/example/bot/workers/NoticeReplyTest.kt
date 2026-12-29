package com.example.bot.workers

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals

internal class NoticeReplyTest {
    @Test
    fun `consistent message and rejection replies retain their outcomes`() {
        val success = """{"ok":true,"result":{"message_id":17,"chat":{"type":"private"}}}"""
        assertEquals(NoticeReply.Sent(17), TelegramBookingReply(200, success).classifyNotice())
        for (status in listOf(400, 403, 499, 500, 503, 599)) {
            val expected = if (status >= 500) NoticeReply.Temporary else NoticeReply.Rejected
            val reply = TelegramBookingReply(status, """{"ok":false,"error_code":$status,"description":"synthetic"}""")
            assertEquals(expected, reply.classifyNotice())
        }
    }

    @Test
    fun `confirmed rate limit honors positive delay and retains the default for missing or invalid delay`() {
        fun limited(parameters: String) =
            TelegramBookingReply(429, """{"ok":false,"error_code":429,"parameters":$parameters}""").classifyNotice()

        assertEquals(NoticeReply.RateLimited(45), limited("""{"retry_after":45}"""))
        assertEquals(NoticeReply.RateLimited(86401), limited("""{"retry_after":86401}"""))
        for (parameters in listOf("{}", """{"retry_after":0}""", """{"retry_after":-1}""", """{"retry_after":"9"}""")) {
            assertEquals(NoticeReply.RateLimited(30), limited(parameters))
        }
        val absent = TelegramBookingReply(429, """{"ok":false,"error_code":429}""")
        assertEquals(NoticeReply.RateLimited(30), absent.classifyNotice())
    }

    @Test
    fun `only an unambiguous rejection matching the HTTP error can authorize a retry`() {
        for ((http, error) in listOf(
            200 to 503,
            429 to 503,
            503 to 429,
            403 to 500,
            200 to 200,
            302 to 302,
            600 to 600,
        )) {
            unknown(http, """{"ok":false,"error_code":$error}""")
        }
        unknown(503, """{"ok":true,"result":{"message_id":1}}""")
        unknown(503, """{"ok":false,"error_code":503,"result":{"message_id":1}}""")
        unknown(429, """{"ok":false,"error_code":429,"message_id":1}""")
        unknown(200, """{"ok":true,"result":{"message_id":1},"error_code":null}""")
        unknown(200, """{"ok":true,"result":{"message_id":1},"parameters":{"retry_after":2}}""")
    }

    @Test
    fun `missing and incorrectly typed fields never prove delivery or rejection`() {
        unknown(503, """{"error_code":503}""")
        unknown(503, """{"ok":false}""")
        unknown(503, """{"ok":"false","error_code":503}""")
        unknown(503, """{"ok":false,"error_code":"503"}""")
        unknown(200, """{"ok":"true","result":{"message_id":1}}""")
        unknown(200, """{"ok":true}""")
        unknown(200, """{"ok":true,"result":{}}""")
        for (id in listOf("0", "-1", "null", "true", "1.5", "2147483648", "\"1\"")) {
            unknown(200, """{"ok":true,"result":{"message_id":$id}}""")
        }
    }

    @Test
    fun `damaged and duplicate evidence cannot be salvaged as an explicit result`() {
        for (body in listOf("", "[]", "null", "<html>", "{", """{"ok":false,"error_code":503""")) {
            unknown(503, body)
        }
        unknown(503, """{"ok":false,"error_code":503,"description":not-json}""")
        unknown(503, """{"ok":false,"error_code":503} {}""")
        unknown(503, """{"ok":true,"ok":false,"error_code":503}""")
        unknown(503, """{"ok":false,"error_code":429,"error_code":503}""")
        unknown(200, """{"ok":true,"result":{"message_id":1,"message_id":2}}""")
    }

    private fun unknown(
        status: Int,
        body: String,
    ) {
        assertEquals(NoticeReply.Unknown, TelegramBookingReply(status, body).classifyNotice(), "HTTP $status")
    }
}
