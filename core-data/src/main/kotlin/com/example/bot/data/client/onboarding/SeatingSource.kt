package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.managerSources
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal data class InitialSeatingSource(
    val kind: String,
    val promoter: Long?,
) {
    fun view(): JsonObject =
        buildJsonObject {
            put("kind", kind)
            put("promoterId", promoter?.toString())
        }
}

internal fun DbRow.initialSource(): InitialSeatingSource? =
    this["initial_source_kind"]?.let { InitialSeatingSource(it, this["initial_promoter_user_id"]?.toLong()) }

internal fun JsonObjectBuilder.putSeatingSource(source: InitialSeatingSource?) {
    put("promoterId", source?.promoter?.toString())
    put(
        "sourceKind",
        when {
            source == null -> "UNKNOWN"
            source.promoter != null -> "PROMOTER"
            else -> "CLUB"
        },
    )
}

// The desk and the reports must replay the same chain, including pre-V125 snapshots.
internal fun JsonObject.nextSeatingDetails(
    before: JsonObject,
    after: JsonObject,
): JsonObject? {
    if (before.string("promoterId") != string("promoterId")) return null
    return after.withSource(this, after.string("sourceKind") == "CLUB")
}

internal class SeatingSources(
    private val session: OnboardingSession,
    private val client: Long,
    private val club: Long,
) {
    private val sql get() = session.sql
    val people by lazy { session.bookingPromoters(client, club) }

    private fun nameKey(person: DbRow) =
        person["display_name"]
            ?.trim()
            ?.lowercase()
            ?.replace('ё', 'е')
            ?.replace(Regex("[\\s\\p{Z}]+"), " ")

    private val nameCounts by lazy { people.groupingBy(::nameKey).eachCount() }

    fun namesakeHint(person: DbRow): String? {
        val name = nameKey(person)
        return person["username"]?.takeIf { !name.isNullOrBlank() && (nameCounts[name] ?: 0) > 1 }
    }

    fun requirePromoter(id: Long) {
        if (people.none { it.long("id") == id }) fail("version_conflict")
    }

    // A team membership is evidence for a person only while that same grant still belongs to them.
    private fun validMember(
        member: String,
        id: Long,
    ): Boolean {
        val assignment =
            session.managerSources(client, club, id).singleOrNull { it["role_code"] == "PROMOTER" } ?: return false
        return session.teamBookings(client, club, assignment).any { it["member_id"] == member }
    }

    fun automatic(booking: DbRow?): InitialSeatingSource? {
        if (booking == null) return InitialSeatingSource("AUTO", null)
        val origin = DeskBookingSource.from(booking)
        val member =
            if (sql.promoPresent) {
                sql
                    .row(
                        "SELECT member_id FROM promo_booking_sources WHERE booking_id=?",
                        UUID.fromString(booking["id"]),
                    )?.get("member_id")
            } else {
                null
            }
        val person = origin.promoter
        return when {
            person == null && member == null && origin.channel in setOf(null, "CLUB", "PHONE", "MINI_APP", "WEBSITE") ->
                InitialSeatingSource("AUTO", null)
            person == null || origin.channel != "PROMOTER" -> null
            people.none { it.long("id") == person } -> null
            member != null && !validMember(member, person) -> null
            else -> InitialSeatingSource("AUTO", person)
        }
    }

    fun resolve(
        body: JsonObject,
        booking: DbRow?,
    ): InitialSeatingSource? {
        if ("seatingSource" !in body) {
            if ("expectedBookingUpdatedAt" in body) fail("validation_error")
            return null
        }
        if (!sql.seatingSourcePresent) fail("invalid_transition")
        val choice = body["seatingSource"] as? JsonObject ?: fail("validation_error")
        if (booking == null && "expectedBookingUpdatedAt" in body) fail("validation_error")
        if (body.string("expectedBookingUpdatedAt") != booking?.instant("updated_at")?.toString()) {
            fail("version_conflict")
        }
        val kind = choice.string("kind")
        choice.only(if (kind == "PROMOTER") setOf("kind", "promoterId") else setOf("kind"))
        return when (kind) {
            "CLUB" -> InitialSeatingSource(kind, null)
            "PROMOTER" -> InitialSeatingSource(kind, choice.id("promoterId").also(::requirePromoter))
            "AUTO" -> automatic(booking) ?: fail("version_conflict")
            else -> fail("validation_error")
        }
    }
}

// Replay non-monetary snapshots only. Older comments copy the nullable person without a source kind.
internal fun JsonObject.withSource(
    previous: JsonObject?,
    explicit: Boolean = false,
): JsonObject {
    val kind =
        when {
            string("promoterId") != null -> "PROMOTER"
            explicit || previous?.string("promoterId") != null -> "CLUB"
            else -> previous?.string("sourceKind") ?: "UNKNOWN"
        }
    return JsonObject(this + buildJsonObject { put("sourceKind", kind) })
}
