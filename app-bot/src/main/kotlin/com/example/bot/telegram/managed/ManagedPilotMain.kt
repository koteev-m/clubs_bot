package com.example.bot.telegram.managed

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.ManagedBotPilot
import com.example.bot.data.client.onboarding.ManagedBotPilotScope
import com.example.bot.data.client.onboarding.ManagedBotProvisioning
import com.example.bot.data.client.onboarding.PilotOwnershipVerifier
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.routes.clientContextRoutes
import com.example.bot.routes.managedBotPilotRoutes
import com.example.bot.routes.managedBotProvisioningRoutes
import com.example.bot.routes.webAppRoutes
import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.request.httpMethod
import io.ktor.server.request.uri
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import kotlinx.coroutines.runBlocking
import java.net.URI
import java.nio.file.Path
import java.time.Clock
import javax.sql.DataSource

/** Independent entry point. It creates no bots, mutations or network calls during startup. */
fun main() {
    try {
        val settings = PilotRuntimeSettings(System::getenv)
        val privateFile = PilotPrivateFile(settings.secretPath)
        val secrets = checkNotNull(PilotSecrets.parse(privateFile.read()))
        val pool =
            HikariConfig().apply {
                jdbcUrl = settings.database
                username = settings.databaseUser
                password = checkNotNull(secrets.databasePassword)
                maximumPoolSize = PILOT_POOL_SIZE
            }
        HikariDataSource(pool).use { source ->
            validatePilotSchema(source)
            embeddedServer(Netty, host = "127.0.0.1", port = settings.port) {
                managedPilotModule(source, settings, privateFile, secrets, PilotHttpWire(settings.telegramOrigin))
            }.start(wait = true)
        }
    } catch (_: Exception) {
        error("Closed pilot refused startup. Verify isolated configuration, secret files and schema V116.")
    }
}

internal fun validatePilotSchema(source: DataSource) {
    source.connection.use { conn ->
        conn.createStatement().use { sql ->
            sql.executeQuery("SELECT COUNT(*) FROM flyway_schema_history WHERE version='116' AND success").use { row ->
                check(row.next() && row.getInt(1) == 1)
            }
        }
    }
}

internal fun Application.managedPilotModule(
    source: DataSource,
    settings: PilotRuntimeSettings,
    file: PilotPrivateFile,
    secrets: PilotSecrets,
    wire: PilotHttpWire,
    clock: Clock = Clock.systemUTC(),
) {
    install(ContentNegotiation) { json() }
    installJsonErrorPages()
    pilotCabinetFence(settings.scope.clubId)
    registerManagedPilot(source, settings.connection, file, secrets, wire, clock) { credentials ->
        val platform =
            TrustedBotConnection(
                "platform",
                ClientAudience.Client(settings.clientId, setOf(settings.scope.clubId)),
                allowPilotManagerAuthentication = true,
            ) { requireNotNull(credentials.managerToken()) }
        clientContextRoutes(
            JdbcClientContextRepository(source),
            platform,
            JdbcClientOnboardingRepository(source, settings.scope.ownerTelegramId),
            botUsername = settings.managerUsername,
        )
        platform
    }
    webAppRoutes(allowManagedPilot = true)
    routing { get("/health/pilot") { call.respond(HttpStatusCode.OK) } }
}

internal fun Application.registerManagedPilot(
    source: DataSource,
    settings: PilotConnectionSettings,
    file: PilotPrivateFile,
    secrets: PilotSecrets,
    wire: PilotHttpWire,
    clock: Clock,
    restrictCabinetAudience: Boolean = false,
    cabinetConnection: (FilePilotCredentials) -> TrustedBotConnection,
) {
    require(secrets.managerToken.substringBefore(':') == settings.scope.managerBotId.toString())
    val proof =
        PilotFileOwnership(
            PilotPrivateFile(settings.proofPath),
            settings.scope.ownerTelegramId,
            secrets.generation,
            clock,
            secrets.credentialBinding("${settings.environment}:${settings.publicOrigin}"),
        )
    lateinit var credentials: FilePilotCredentials
    val telegram =
        ManagedTelegramApi(
            settings.scope.managerBotId,
            settings.scope.primaryBotId,
            { credentials.managerToken() },
            wire,
            settings.testers,
        )
    credentials =
        FilePilotCredentials(
            file,
            settings.scope.managerBotId,
            settings.environment,
            telegram::restrictedToken,
            clock,
            admitted = secrets,
        ) { lease ->
            proof.permits(lease)
        }
    val platform = cabinetConnection(credentials)
    val pilot = ManagedBotPilot(source, settings.scope, clock)
    if (restrictCabinetAudience) runBlocking { pilot.verifyConfiguredOwner() }
    val service =
        ManagedBotProvisioning(
            source,
            settings.scope,
            settings.testers,
            clock = clock,
            requireOperatorProof = true,
            restrictCabinetAudience = restrictCabinetAudience,
        )
    val transport = PilotProvisioningTransport(service, credentials, wire, settings.publicOrigin, clock)
    managedBotPilotRoutes(platform, pilot, telegram, secrets.managerWebhookSecret, settings.managerUsername) {
        credentials.manager(settings.scope.managerBotId)?.webhookSecret
    }
    val liveProof =
        PilotOwnershipVerifier { binding ->
            if (credentials.managerToken() == null) null else proof.verify(binding)
        }
    managedBotProvisioningRoutes(platform, service, transport, nativeLinks = true, ownership = liveProof)
}

private fun Application.pilotCabinetFence(club: Long) {
    val root = "/api/client/clubs/$club"
    val safeReads = setOf("/api/client/context", root, "$root/profile", "$root/preparation")
    val pilot =
        Regex(
            "$root/managed-bot-pilot(?:/(?:begin|cancel|candidate|confirm|connection" +
                "(?:/(?:command|webhook|grants|settings/[A-Z_]+(?:/readback)?|avatar/[0-9]+))?))?",
        )
    intercept(ApplicationCallPipeline.Setup) {
        val path = call.request.uri.substringBefore('?')
        val edge =
            path in setOf("/app", "/health/pilot", "/managed-bot-pilot/app") ||
                PILOT_PUBLIC.matches(path)
        val permitted = edge || pilot.matches(path) || (call.request.httpMethod == HttpMethod.Get && path in safeReads)
        if (!permitted) {
            call.respond(HttpStatusCode.NotFound)
            finish()
        }
    }
}

internal class PilotRuntimeSettings(
    private val environmentValue: (String) -> String?,
) {
    val environment = setting("CLB_PILOT_MODE")
    val port = setting("CLB_PILOT_PORT").toInt().also { require(it in 1024..65535) }
    val connection = PilotConnectionSettings(environment, environmentValue, positive("CLB_PILOT_EXCLUDED_PRIMARY_ID"))
    val clientId get() = checkNotNull(connection.scope.clientId)
    val managerUsername get() = connection.managerUsername
    val database = setting("CLB_PILOT_JDBC")
    val databaseUser = setting("CLB_PILOT_DB_USER")
    val secretPath get() = connection.secretPath
    val scope get() = connection.scope
    val telegramOrigin: URI = URI.create(setting("CLB_PILOT_TELEGRAM_ORIGIN"))

    init {
        require(DATABASE.matches(database) && DATABASE_USER.matches(databaseUser))
        require(environment in setOf("local-closed", "operator-closed"))
        if (environment ==
            "local-closed"
        ) {
            require(telegramOrigin.host == "127.0.0.1" && telegramOrigin.scheme == "http")
        }
        if (environment == "operator-closed") require(telegramOrigin.toString() == "https://api.telegram.org")
    }

    private fun setting(key: String): String = requireNotNull(environmentValue(key)).also { require(it.isNotBlank()) }

    private fun positive(key: String): Long = positiveSetting(environmentValue, key)
}

internal class PilotConnectionSettings(
    val environment: String,
    environmentValue: (String) -> String?,
    primaryBotId: Long,
) {
    val managerUsername = requireNotNull(environmentValue("CLB_PILOT_MANAGER_USERNAME"))
    val publicOrigin = requireNotNull(environmentValue("CLB_PILOT_PUBLIC_ORIGIN"))
    val secretPath: Path = Path.of(requireNotNull(environmentValue("CLB_PILOT_SECRETS_FILE")))
    val proofPath: Path = Path.of(requireNotNull(environmentValue("CLB_PILOT_OWNERSHIP_FILE")))
    val scope =
        ManagedBotPilotScope(
            managerBotId = positiveSetting(environmentValue, "CLB_PILOT_MANAGER_ID"),
            primaryBotId = primaryBotId,
            clubId = positiveSetting(environmentValue, "CLB_PILOT_CLUB"),
            ownerTelegramId = positiveSetting(environmentValue, "CLB_PILOT_OWNER"),
            clientId = positiveSetting(environmentValue, "CLB_PILOT_CLIENT"),
        )
    val testers =
        environmentValue("CLB_PILOT_TESTERS")
            .orEmpty()
            .split(',')
            .filter(String::isNotBlank)
            .map { it.toLong().also { id -> require(id > 0 && id != scope.ownerTelegramId) } }
            .toSet()

    init {
        require(secretPath != proofPath && secretPath.isAbsolute && proofPath.isAbsolute)
    }
}

private fun positiveSetting(
    value: (String) -> String?,
    key: String,
): Long = requireNotNull(value(key)).toLong().also { require(it > 0) }

private const val PILOT_POOL_SIZE = 4
private val DATABASE = Regex("jdbc:postgresql://127\\.0\\.0\\.1:[1-9][0-9]{0,4}/clb_pilot_[a-z0-9_]{1,30}")
private val DATABASE_USER = Regex("clb_pilot_[a-z0-9_]{1,30}")

private val PILOT_PUBLIC =
    Regex(
        "/(?:app/react/assets/[a-zA-Z0-9_.-]+|telegram/managed-bot-pilot(?:/[0-9a-f-]{36}/[0-9]+)?|" +
            "api/managed-bot-pilot/guest/[0-9a-f-]{36}/[0-9]+)",
    )
