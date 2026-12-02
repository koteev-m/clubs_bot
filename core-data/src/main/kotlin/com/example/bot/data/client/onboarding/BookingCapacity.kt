package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.put

internal const val CAPACITY_CONFIRMATION = "capacityExceptionConfirmed"

/** The existing mapped capacity remains the limit for all self-service and legacy writers. */
internal data class BookingCapacity(
    val guest: Int,
    val recommended: Int,
    val staff: Int,
) {
    fun checkStaff(
        guests: Int?,
        body: JsonObject,
        previous: Int? = null,
    ) {
        if (guests == null || guests == previous) return
        if (guests > staff) fail("validation_error")
        if (guests > guest && body[CAPACITY_CONFIRMATION] != JsonPrimitive(true)) fail("validation_error")
    }

    fun audit(
        target: JsonObjectBuilder,
        guests: Int?,
        previous: Int? = null,
    ) {
        if (guests == null || guests <= guest || guests == previous) return
        target.put("capacityExceptionGuests", guests)
        target.put("guestCapacity", guest)
        target.put("staffCapacity", staff)
    }
}

internal fun DbRow.bookingCapacity(): BookingCapacity {
    val guest = long("capacity").toInt()
    return BookingCapacity(
        guest,
        this["recommended_capacity"]?.toInt() ?: guest,
        this["staff_capacity"]?.toInt() ?: guest,
    )
}

internal fun OnboardingSql.capacityColumns(alias: String): String =
    if (bookingCapacityPresent) ",$alias.recommended_capacity,$alias.staff_capacity" else ""
