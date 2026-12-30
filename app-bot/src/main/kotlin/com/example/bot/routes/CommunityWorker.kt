package com.example.bot.routes

import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.SeasonCommunity
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStopping
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.sql.SQLException
import kotlin.time.Duration.Companion.seconds

private const val RECHECK_SECONDS = 15

/** No worker in a normal installation. A database error leaves work durable. */
internal fun Application.startTitleChecks(community: SeasonCommunity) {
    val checks =
        launch {
            while (isActive) {
                try {
                    community.reconcile()
                } catch (_: SQLException) {
                    environment.log.warn("Title reconciliation waiting for the local database")
                } catch (_: OnboardingFailure) {
                    environment.log.warn("Title reconciliation waiting for eligibility")
                }
                delay(RECHECK_SECONDS.seconds)
            }
        }
    monitor.subscribe(ApplicationStopping) { checks.cancel() }
}
