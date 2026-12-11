package com.example.bot.telegram.managed

import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.routes.managedPilotWebAppRoute
import io.ktor.server.application.Application
import java.net.URI
import java.time.Clock
import javax.sql.DataSource

/** The platform keeps its existing cabinet signer and data source; only the scoped pilot routes are added. */
internal fun Application.installNightConciergeManagedPilot(
    source: DataSource,
    cabinet: TrustedBotConnection,
    primaryBotId: () -> Long,
    clock: Clock,
    environment: (String) -> String? = System::getenv,
) {
    val mode = environment("CLB_PILOT_PLATFORM_MODE")
    if (mode.isNullOrEmpty() || mode == "off") return
    check(
        mode == "operator-closed" &&
            environment("APP_ENV") == "stage" &&
            (environment("APP_PROFILE") ?: "stage") == "stage",
    ) {
        "Closed managed pilot requires explicit Stage configuration"
    }
    val settings = PilotConnectionSettings("stage", environment, primaryBotId())
    registerNightConciergeManagedPilot(source, cabinet, settings, PilotHttpWire(TELEGRAM_ORIGIN), clock)
}

internal fun Application.registerNightConciergeManagedPilot(
    source: DataSource,
    cabinet: TrustedBotConnection,
    settings: PilotConnectionSettings,
    wire: PilotHttpWire,
    clock: Clock,
) {
    validatePilotSchema(source)
    val file = PilotPrivateFile(settings.secretPath)
    val secrets = checkNotNull(PilotSecrets.parse(file.read())) { "Closed managed pilot secret file unavailable" }
    registerManagedPilot(source, settings, file, secrets, wire, clock, restrictCabinetAudience = true) { cabinet }
    managedPilotWebAppRoute()
}

private val TELEGRAM_ORIGIN: URI = URI.create("https://api.telegram.org")
