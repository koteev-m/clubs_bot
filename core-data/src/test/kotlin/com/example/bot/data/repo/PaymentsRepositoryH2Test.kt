package com.example.bot.data.repo

import com.example.bot.data.TestDatabase
import com.example.bot.payments.PaymentFinalizationStore.Outcome
import com.example.bot.payments.PaymentsRepository
import io.kotest.assertions.throwables.shouldThrow
import io.kotest.matchers.shouldBe
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test

class PaymentsRepositoryH2Test {
    private lateinit var testDatabase: TestDatabase
    private lateinit var repository: PaymentsRepositoryImpl

    @BeforeEach
    fun setUp() {
        testDatabase = TestDatabase()
        repository = PaymentsRepositoryImpl(testDatabase.database)
    }

    @AfterEach
    fun tearDown() {
        testDatabase.close()
    }

    @Test
    fun `linked booking without a charge has one terminal receipt and one event on h2`() =
        runBlocking<Unit> {
            val booking = java.util.UUID.randomUUID()
            testDatabase.dataSource.connection.use { connection ->
                connection.createStatement().use { statement ->
                    statement.execute("INSERT INTO clubs(id, name, timezone) VALUES (701, 'Fixture', 'UTC')")
                    statement.execute(
                        "INSERT INTO tables(id, club_id, table_number, capacity, min_deposit) VALUES (702,701,1,4,0)",
                    )
                    statement.execute(
                        "INSERT INTO events(id, club_id, start_at, end_at) VALUES " +
                            "(703,701,'2026-01-01 20:00:00+00','2026-01-01 23:00:00+00')",
                    )
                    statement.execute(
                        "INSERT INTO bookings(id, club_id, event_id, table_id, table_number, guests_count, " +
                            "min_deposit, total_deposit, slot_start, slot_end, status, qr_secret, idempotency_key) " +
                            "VALUES ('$booking',701,703,702,1,2,0,0,'2026-01-01 20:00:00+00'," +
                            "'2026-01-01 23:00:00+00','BOOKED','synthetic','fixture')",
                    )
                    val store = repository.finalization
                    store.finalizeBooking(701, booking, "receipt", null) shouldBe Outcome.Stored("NO_PAYMENT", true)
                    store.finalizeBooking(701, booking, "receipt", null) shouldBe Outcome.Stored("NO_PAYMENT", false)
                    val sql = "SELECT count(*) FROM booking_outbox WHERE topic = 'booking.confirmed'"
                    statement.executeQuery(sql).use {
                        it.next() shouldBe true
                        it.getInt(1) shouldBe 1
                    }
                }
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
    fun `capture maps duplicate charge ids to charge conflict on h2`() =
        runBlocking<Unit> {
            val firstPayment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 10_000,
                    payload = "h2-payload-1",
                    idempotencyKey = "h2-idem-1",
                )
            val secondPayment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 20_000,
                    payload = "h2-payload-2",
                    idempotencyKey = "h2-idem-2",
                )

            repository.markCapturedByChargeIds(
                id = firstPayment.id,
                externalId = "provider-charge-1",
                telegramPaymentChargeId = "telegram-charge-1",
                providerPaymentChargeId = "provider-charge-1",
            ) shouldBe PaymentsRepository.CaptureResult.CAPTURED

            val conflictResult =
                repository.markCapturedByChargeIds(
                    id = secondPayment.id,
                    externalId = "provider-charge-1",
                    telegramPaymentChargeId = "telegram-charge-2",
                    providerPaymentChargeId = "provider-charge-1",
                )

            val secondActual = repository.findByPayload("h2-payload-2")

            conflictResult shouldBe PaymentsRepository.CaptureResult.CHARGE_CONFLICT
            secondActual?.status shouldBe "INITIATED"
            secondActual?.externalId shouldBe null
            secondActual?.telegramPaymentChargeId shouldBe null
            secondActual?.providerPaymentChargeId shouldBe null
        }

    @Test
    fun `capture maps duplicate telegram charge id to charge conflict on h2`() =
        runBlocking<Unit> {
            val firstPayment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 10_000,
                    payload = "h2-telegram-payload-1",
                    idempotencyKey = "test-a",
                )
            val secondPayment =
                repository.createInitiated(
                    bookingId = null,
                    provider = "TG",
                    currency = "RUB",
                    amountMinor = 20_000,
                    payload = "h2-telegram-payload-2",
                    idempotencyKey = "test-b",
                )

            repository.markCapturedByChargeIds(
                id = firstPayment.id,
                externalId = "provider-charge-1",
                telegramPaymentChargeId = "tg-charge-1",
                providerPaymentChargeId = "provider-charge-1",
            ) shouldBe PaymentsRepository.CaptureResult.CAPTURED

            val conflictResult =
                repository.markCapturedByChargeIds(
                    id = secondPayment.id,
                    externalId = "provider-charge-2",
                    telegramPaymentChargeId = "tg-charge-1",
                    providerPaymentChargeId = "provider-charge-2",
                )

            val secondActual = repository.findByPayload("h2-telegram-payload-2")

            conflictResult shouldBe PaymentsRepository.CaptureResult.CHARGE_CONFLICT
            secondActual?.status shouldBe "INITIATED"
            secondActual?.externalId shouldBe null
            secondActual?.telegramPaymentChargeId shouldBe null
            secondActual?.providerPaymentChargeId shouldBe null
        }
}
