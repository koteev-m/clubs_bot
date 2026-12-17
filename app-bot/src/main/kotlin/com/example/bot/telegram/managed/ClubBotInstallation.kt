package com.example.bot.telegram.managed

import com.example.bot.data.client.onboarding.ClubBotRelease
import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestCabinetRepository
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestListRegistrationRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.music.GuestMusicRepository
import com.example.bot.music.MusicAssetRepository
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.routes.clubBotRoutes
import io.ktor.server.application.Application
import io.ktor.server.application.log
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.nio.file.Path
import java.time.Clock
import javax.sql.DataSource

private const val DEFAULT_PROOF_SECONDS = 3600L

private val publicScope = Regex("(stage|prod):([1-9][0-9]*):([1-9][0-9]*):([1-9][0-9]*):([1-9][0-9]*)")

// Absent in existing deployments. No wildcard, username, client-supplied parameter or default club.
internal fun publicBotTarget(
    value: String?,
    environment: String,
): Set<ClubBotRelease> {
    if (value.isNullOrEmpty()) return emptySet()
    val target = requireNotNull(publicScope.matchEntire(value)).groupValues.drop(1).iterator()
    require(target.next() == environment)
    val release =
        ClubBotRelease(
            manager = target.next().toLong(),
            client = target.next().toLong(),
            club = target.next().toLong(),
            bot = target.next().toLong(),
        )
    return setOf(release)
}

internal fun installClubBots(
    app: Application,
    source: DataSource,
    platform: TrustedBotConnection,
    primary: () -> Long,
    clock: Clock,
    publication: GuestPublication,
    guests: GuestCabinetRepository,
    authority: GuestProgramAuthority,
    news: GuestClubNews,
    music: GuestMusicRepository,
    assets: MusicAssetRepository,
) {
    val mode = System.getenv("CLB_BOTS_MODE")
    if (mode.isNullOrEmpty() || mode == "off") return
    require(mode == "self-service" && System.getenv("CLB_PILOT_PLATFORM_MODE").orEmpty() in setOf("", "off"))
    val env = System.getenv("APP_ENV")
    require(env in setOf("stage", "prod") && (System.getenv("APP_PROFILE") ?: env) == env)
    val file = PilotPrivateFile(Path.of(checkNotNull(System.getenv("CLB_BOTS_SECRETS"))))
    val config = checkNotNull(file.read())
    require(config["environment"] == kotlinx.serialization.json.JsonPrimitive(env))
    val secrets = checkNotNull(PilotSecrets.parse(config))
    val enabled = checkNotNull(System.getenv("CLB_BOTS_CLUBS")).split(',').map { it.trim().toLong() }.toSet()
    require(enabled.all { it > 0 })
    val manager = checkNotNull(System.getenv("CLB_BOTS_MANAGER_ID")).toLong()
    val lifetime = System.getenv("CLB_BOTS_PROOF_SECONDS")?.toLong() ?: DEFAULT_PROOF_SECONDS
    val targets = publicBotTarget(System.getenv("CLB_BOTS_PUBLIC_TARGET"), checkNotNull(env))
    val store =
        ClubBotStore(
            source,
            manager,
            primary(),
            enabled,
            publication,
            clock,
            proofSeconds = lifetime,
            releases = targets,
        )
    val service =
        ClubBotTelegram(
            store,
            secrets,
            PilotHttpWire(),
            checkNotNull(System.getenv("CLB_BOTS_MANAGER_USERNAME")),
            checkNotNull(System.getenv("CLB_BOTS_ORIGIN")),
            clock,
            { secrets.matches(file.read()) },
        )
    app.launch {
        while (true) {
            delay(SUPERVISION_MILLIS)
            try {
                service.supervise()
            } catch (_: java.sql.SQLException) {
                app.log.warn("Club bot storage unavailable during health check")
            }
        }
    }
    app.clubBotRoutes(
        platform,
        service,
        guests,
        GuestInvitationRepository(source, authority, clock),
        GuestListRegistrationRepository(source, clock),
        news,
        music,
        assets,
    )
}

private const val SUPERVISION_MILLIS = 60_000L
