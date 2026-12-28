package com.example.bot.payments.finalize

import com.example.bot.payments.PaymentFinalizationStore
import com.example.bot.payments.PaymentFinalizationStore.Outcome
import com.example.bot.promo.PromoAttributionCoordinator
import kotlinx.coroutines.CancellationException
import org.slf4j.LoggerFactory
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID

private val logger = LoggerFactory.getLogger("PaymentsFinalizeService")

class DefaultPaymentsFinalizeService(
    private val promoAttribution: PromoAttributionCoordinator,
    private val paymentsRepository: PaymentFinalizationStore,
) : PaymentsFinalizeService {
    @Suppress("ExceptionRaisedInUnexpectedLocation")
    override suspend fun finalize(
        clubId: Long,
        bookingId: UUID,
        paymentToken: String?,
        idemKey: String,
        actorUserId: Long,
    ): PaymentsFinalizeService.FinalizeResult {
        val sanitizedToken = paymentToken?.trim()?.takeIf { it.isNotEmpty() }
        if (sanitizedToken != null && sanitizedToken.length !in MIN_TOKEN_LENGTH..MAX_TOKEN_LENGTH) {
            throw PaymentsFinalizeService.ValidationException("invalid payment token")
        }

        val tokenDigest = sanitizedToken?.let(::hashToken)
        val stored = tryPersistResult(clubId, bookingId, idemKey, tokenDigest)
        // Consuming a pending promo is not a repeatable SQL operation. Only the committed winner may do it.
        if (stored.created) {
            attachPromoAfterCommit(bookingId, actorUserId)
        }
        logger.info(
            "payments.finalize clubId={} bookingId={} status={} idempotencyKeyPresent={}",
            clubId,
            bookingId,
            stored.status,
            idemKey.isNotBlank(),
        )
        return PaymentsFinalizeService.FinalizeResult(stored.status)
    }

    private suspend fun attachPromoAfterCommit(
        bookingId: UUID,
        actorUserId: Long,
    ) {
        try {
            promoAttribution.attachPending(bookingId, actorUserId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            // A promo outage cannot undo the payment commit. Never log the original exception or key.
            logger.warn("payments.finalize.promo_failed cause={}", failure.javaClass.simpleName)
        }
    }

    private suspend fun tryPersistResult(
        clubId: Long,
        bookingId: UUID,
        idemKey: String,
        tokenDigest: String?,
    ): Outcome.Stored =
        when (val result = paymentsRepository.finalizeBooking(clubId, bookingId, idemKey, tokenDigest)) {
            Outcome.BookingNotFound -> throw PaymentsFinalizeService.ValidationException("booking not found")
            Outcome.TokenMismatch -> throw PaymentsFinalizeService.ConflictException("idempotency token mismatch")
            Outcome.Conflict -> throw PaymentsFinalizeService.ConflictException("idempotency key mismatch")
            is Outcome.Stored -> result
        }

    private fun hashToken(token: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val hashed = digest.digest(token.toByteArray(StandardCharsets.UTF_8))
        return hashed.joinToString(separator = "") { b ->
            // Корректный unsigned-hex для отрицательных байт
            String.format(Locale.ROOT, "%02x", b.toInt() and UNSIGNED_BYTE_MASK)
        }
    }

    companion object {
        private const val MIN_TOKEN_LENGTH = 8
        private const val MAX_TOKEN_LENGTH = 256

        // detekt:MagicNumber — выносим маску в константу
        private const val UNSIGNED_BYTE_MASK: Int = 0xFF
    }
}
