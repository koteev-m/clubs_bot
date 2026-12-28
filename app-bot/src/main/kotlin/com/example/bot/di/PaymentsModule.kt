package com.example.bot.di

import com.example.bot.data.booking.core.PaymentsBookingRepository
import com.example.bot.data.repo.PaymentsPreCheckoutRepositoryImpl
import com.example.bot.data.repo.PaymentsRepositoryImpl
import com.example.bot.observability.MetricsProvider
import com.example.bot.opschat.OpsNotificationPublisher
import com.example.bot.payments.PaymentConfig
import com.example.bot.payments.PaymentFinalizationStore
import com.example.bot.payments.PaymentsPreCheckoutRepository
import com.example.bot.payments.PaymentsRepository
import com.example.bot.payments.finalize.DefaultPaymentsFinalizeService
import com.example.bot.payments.finalize.PaymentsFinalizeService
import com.example.bot.telegram.PaymentsHandlers
import com.example.bot.telegram.PreCheckoutValidator
import io.micrometer.tracing.Tracer
import org.koin.dsl.module

val paymentsModule =
    module {
        single { PaymentsRepositoryImpl(get()) }
        single<PaymentsRepository> { get<PaymentsRepositoryImpl>() }
        single<PaymentFinalizationStore> { get<PaymentsRepositoryImpl>().finalization }
        single<PaymentsPreCheckoutRepository> { PaymentsPreCheckoutRepositoryImpl(get()) }
        single {
            PaymentConfig(
                providerToken = System.getenv("TELEGRAM_PAYMENT_PROVIDER_TOKEN").orEmpty(),
            )
        }
        single {
            PreCheckoutValidator(
                paymentsRepository = get<PaymentsRepository>(),
                preCheckoutRepository = get<PaymentsPreCheckoutRepository>(),
            )
        }
        single {
            PaymentsHandlers(
                bot = get(),
                config = get(),
                paymentsRepo = get(),
                preCheckoutValidator = get(),
            )
        }
        single<PaymentsFinalizeService> {
            DefaultPaymentsFinalizeService(
                promoAttribution = get(),
                paymentsRepository = get(),
            )
        }
        single<PaymentsService> {
            val metricsProvider = runCatching { get<MetricsProvider>() }.getOrNull()
            val tracer = runCatching { get<Tracer>() }.getOrNull()
            DefaultPaymentsService(
                finalizeService = get(),
                paymentsRepository = get<PaymentsRepository>(),
                bookingRepository = get<PaymentsBookingRepository>(),
                metricsProvider = metricsProvider,
                tracer = tracer,
                opsPublisher = get<OpsNotificationPublisher>(),
                availabilityCacheInvalidator = get(),
            )
        }
    }
