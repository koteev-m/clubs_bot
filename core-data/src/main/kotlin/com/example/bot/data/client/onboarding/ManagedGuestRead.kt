package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Clock

internal data class ManagedGuestRead(
    val client: Long,
    val club: Long,
    val connection: String,
    val menu: String,
    val appearance: String,
    val welcome: String,
)

internal fun OnboardingSql.managedGuest(
    request: ManagedGuestRead,
    telegram: Long,
    clock: Clock,
): JsonObject {
    val club = request.club
    val menu = request.menu
    val user = user(telegram)?.long("id")
    val clubRow = row("SELECT * FROM clubs WHERE id=?", club) ?: fail("not_found")
    val bookings =
        user
            ?.takeIf { menu == "CLUB_AND_BOOKINGS" }
            ?.let {
                val session =
                    OnboardingSession(this, OnboardingActor(telegram, request.connection), it, null, clock)
                GuestCabinetSession(session, club, clubRow).chatBookingViews()
            }.orEmpty()
    return buildJsonObject {
        put("clientId", request.client.toString())
        put("clubId", club.toString())
        put("clubName", clubRow["name"])
        put("clubDescription", clubRow["description"].orEmpty())
        put("appearance", request.appearance)
        put("welcome", request.welcome)
        put("menu", menu)
        put("preview", true)
        put("publiclyAvailable", false)
        put("canBrowseCatalogue", false)
        if (menu == "CLUB_AND_BOOKINGS") {
            put(
                "bookings",
                JsonArray(
                    bookings.map { booking ->
                        buildJsonObject {
                            put("id", booking.id.toString())
                            put("status", booking.status.name)
                            put("businessDate", booking.businessDate.toString())
                        }
                    },
                ),
            )
        }
    }
}
