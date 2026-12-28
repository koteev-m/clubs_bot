package com.example.bot.data.repo

import com.example.bot.data.booking.core.PostgresIntegrationTest
import com.example.bot.payments.PaymentsRepository
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

class PaymentsRepositoryPostgresIntegrationTest : PostgresIntegrationTest() {
    private lateinit var repository: PaymentsRepositoryImpl

    @BeforeEach
    fun setupRepository() {
        repository = PaymentsRepositoryImpl(database)
        transaction(database) {
            exec("TRUNCATE TABLE payment_actions, payments RESTART IDENTITY CASCADE")
        }
    }

    @Test
    fun `initiation returns persisted defaults and duplicate key cannot overwrite payment`() =
        runBlocking<Unit> {
            val saved = repository.createInitiated(null, "TG", "RUB", 500, "first", "same-key")
            saved.status shouldBe "INITIATED"
            saved.createdAt.isAfter(java.time.Instant.EPOCH) shouldBe true
            saved.updatedAt.isBefore(saved.createdAt) shouldBe false
            saved shouldBe repository.findByPayload("first")

            val failure =
                shouldThrow<java.sql.SQLException> {
                    repository.createInitiated(null, "TG", "RUB", 600, "second", "same-key")
                }
            failure.sqlState shouldBe "23505"
            repository.findByPayload("second") shouldBe null
            repository.findByIdempotencyKey("same-key") shouldBe saved
        }

    @Test
    fun `duplicate successful payment update is idempotent`() =
        runBlocking<Unit> {
            val payment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 10_000,
                    payload = "payload-1",
                    idempotencyKey = "idem-1",
                )

            val firstResult =
                repository.markCapturedByChargeIds(
                    id = payment.id,
                    externalId = "provider-charge-1",
                    telegramPaymentChargeId = "telegram-charge-1",
                    providerPaymentChargeId = "provider-charge-1",
                )
            val secondResult =
                repository.markCapturedByChargeIds(
                    id = payment.id,
                    externalId = "new-provider-charge",
                    telegramPaymentChargeId = "telegram-charge-1",
                    providerPaymentChargeId = "provider-charge-1",
                )

            val actual = repository.findByPayload("payload-1")

            firstResult shouldBe PaymentsRepository.CaptureResult.CAPTURED
            secondResult shouldBe PaymentsRepository.CaptureResult.ALREADY_CAPTURED
            actual?.status shouldBe "CAPTURED"
            actual?.externalId shouldBe "provider-charge-1"
            actual?.telegramPaymentChargeId shouldBe "telegram-charge-1"
            actual?.providerPaymentChargeId shouldBe "provider-charge-1"
        }

    @Test
    fun `capture keeps prefilled external and charge ids`() =
        runBlocking<Unit> {
            val payment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 15_000,
                    payload = "payload-prefilled",
                    idempotencyKey = "idem-prefilled",
                )

            transaction(database) {
                exec(
                    """
                    UPDATE payments
                    SET external_id = 'existing-external',
                        telegram_payment_charge_id = 'existing-telegram-charge',
                        provider_payment_charge_id = 'existing-provider-charge'
                    WHERE id = '${payment.id}'
                    """.trimIndent(),
                )
            }

            val result =
                repository.markCapturedByChargeIds(
                    id = payment.id,
                    externalId = "new-external",
                    telegramPaymentChargeId = "new-telegram-charge",
                    providerPaymentChargeId = "new-provider-charge",
                )

            val actual = repository.findByPayload("payload-prefilled")

            result shouldBe PaymentsRepository.CaptureResult.CAPTURED
            actual?.status shouldBe "CAPTURED"
            actual?.externalId shouldBe "existing-external"
            actual?.telegramPaymentChargeId shouldBe "existing-telegram-charge"
            actual?.providerPaymentChargeId shouldBe "existing-provider-charge"
        }

    @Test
    fun `capture rejects charge id that already belongs to other payment`() =
        runBlocking<Unit> {
            val firstPayment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 10_000,
                    payload = "payload-1",
                    idempotencyKey = "idem-1",
                )
            val secondPayment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 20_000,
                    payload = "payload-2",
                    idempotencyKey = "idem-2",
                )

            repository.markCapturedByChargeIds(
                id = firstPayment.id,
                externalId = "provider-charge-1",
                telegramPaymentChargeId = "telegram-charge-1",
                providerPaymentChargeId = "provider-charge-1",
            )

            val conflictResult =
                repository.markCapturedByChargeIds(
                    id = secondPayment.id,
                    externalId = "provider-charge-1",
                    telegramPaymentChargeId = "telegram-charge-2",
                    providerPaymentChargeId = "provider-charge-1",
                )

            val secondActual = repository.findByPayload("payload-2")

            conflictResult shouldBe PaymentsRepository.CaptureResult.CHARGE_CONFLICT
            secondActual?.status shouldBe "INITIATED"
            secondActual?.externalId shouldBe null
            secondActual?.telegramPaymentChargeId shouldBe null
            secondActual?.providerPaymentChargeId shouldBe null
        }
}
