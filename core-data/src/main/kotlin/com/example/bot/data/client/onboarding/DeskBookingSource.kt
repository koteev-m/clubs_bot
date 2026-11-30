package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal fun OnboardingSession.bookingPromoters(
    clientId: Long,
    clubId: Long,
): List<DbRow> =
    sql.rows(
        """
        SELECT DISTINCT u.id, u.display_name, u.username
        FROM ($activeManagerSourcesSql) a JOIN users u ON u.id=a.user_id
        WHERE a.client_id=? AND a.club_id=? AND a.role_code='PROMOTER'
        ORDER BY u.display_name, u.username, u.id
        """.trimIndent(),
        now,
        clientId,
        clubId,
    )

internal data class DeskBookingSource(
    val channel: String?,
    val promoter: Long?,
) {
    fun audit(previous: DeskBookingSource?): JsonObject =
        buildJsonObject {
            if (this@DeskBookingSource != previous) {
                put("previousBookingChannel", previous?.channel)
                put("bookingChannel", channel)
                put("previousPromoterUserId", previous?.promoter?.toString())
                put("promoterUserId", promoter?.toString())
            }
        }

    companion object {
        fun from(booking: DbRow) = DeskBookingSource(booking["booking_channel"], booking["promoter_user_id"]?.toLong())
    }
}

internal fun OnboardingSession.bookingSource(
    body: JsonObject,
    clubId: Long,
    previous: DeskBookingSource? = null,
): DeskBookingSource {
    if ("source" !in body && "promoterId" !in body) return previous ?: DeskBookingSource(null, null)
    val channel = body.string("source")
    if (channel != null && channel !in setOf("CLUB", "PHONE", "WEBSITE", "PROMOTER")) fail("validation_error")
    val promoter = body.string("promoterId")?.let { body.id("promoterId") }
    if ((channel == "PROMOTER") != (promoter != null)) fail("validation_error")
    val result = DeskBookingSource(channel, promoter)
    if (result != previous) {
        if (previous?.channel == "MINI_APP") fail("validation_error")
        if (promoter != null) {
            val client =
                sql.row("SELECT client_id FROM client_clubs WHERE club_id=?", clubId)?.long("client_id")
                    ?: fail("not_found")
            if (bookingPromoters(client, clubId).none { it.long("id") == promoter }) fail("not_found")
        }
    }
    return result
}
