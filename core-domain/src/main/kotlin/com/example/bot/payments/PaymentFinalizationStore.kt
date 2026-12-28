package com.example.bot.payments

import java.util.UUID

/** Finalization, its booking outbox entry and its audit event have one commit point. */
interface PaymentFinalizationStore {
    sealed interface Outcome {
        data class Stored(
            val status: String,
            val created: Boolean,
        ) : Outcome

        data object BookingNotFound : Outcome

        data object Conflict : Outcome

        data object TokenMismatch : Outcome
    }

    suspend fun finalizeBooking(
        clubId: Long,
        bookingId: UUID,
        idempotencyKey: String,
        tokenDigest: String?,
    ): Outcome
}
