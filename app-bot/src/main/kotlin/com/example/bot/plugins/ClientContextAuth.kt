package com.example.bot.plugins

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.ClientWorkSession
import com.example.bot.data.client.ClientWorkSessions
import com.example.bot.http.ErrorCodes
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.target.TargetInitDataCredentials
import com.example.bot.security.auth.InitDataValidator
import com.example.bot.security.auth.TelegramUser
import io.ktor.http.Cookie
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.URLDecodeException
import io.ktor.http.decodeURLPart
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.application.createRouteScopedPlugin
import io.ktor.server.request.httpMethod
import io.ktor.server.request.path
import io.ktor.server.request.queryString
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.util.AttributeKey
import kotlinx.coroutines.CancellationException
import java.time.Clock
import java.time.Duration

/** Server wiring only. The credential provider is deliberately opaque and never a principal field. */
internal class TrustedBotConnection(
    val connectionKey: String,
    val audience: ClientAudience,
    internal val allowPilotManagerAuthentication: Boolean,
    private val tokenProvider: () -> String,
) {
    constructor(connectionKey: String, audience: ClientAudience, tokenProvider: () -> String) :
        this(connectionKey, audience, false, tokenProvider)

    init {
        require(!allowPilotManagerAuthentication || (connectionKey == "platform" && audience is ClientAudience.Client))
        require(connectionKey.isNotBlank()) { "Client connection key is required" }
        try {
            checkedToken()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            throw IllegalArgumentException("Invalid client bot configuration")
        }
    }

    internal val supportsManagerAuthentication: Boolean
        get() = connectionKey == "platform" && (audience == ClientAudience.Platform || allowPilotManagerAuthentication)

    fun verify(initData: String): TelegramUser? =
        InitDataValidator.validate(initData, checkedToken())?.takeIf { it.id > 0 }

    /** Internal opt-in policy; the existing Mini App verify path retains its defaults. */
    fun verifyWithPolicy(
        initData: String,
        clock: Clock,
        maxAge: Duration,
        maxFutureSkew: Duration,
    ): TelegramUser? =
        InitDataValidator
            .validate(initData, checkedToken(), clock, maxAge, maxFutureSkew)
            ?.takeIf { it.id > 0 }

    private fun checkedToken(): String =
        tokenProvider().also {
            check(TOKEN_FORMAT.matches(it)) { "Invalid client bot configuration" }
        }

    private companion object {
        val TOKEN_FORMAT = Regex("[0-9]+:[A-Za-z0-9_-]+")
    }
}

internal class VerifiedClientIdentity private constructor(
    val telegramUserId: Long,
    val connectionKey: String,
    val audience: ClientAudience,
    val username: String?,
    val displayName: String?,
    val managerAuthenticatedAt: java.time.Instant?,
    private val connection: TrustedBotConnection,
    val workSession: ClientWorkSession? = null,
) {
    fun belongsTo(expected: TrustedBotConnection): Boolean = connection === expected

    fun withSession(session: ClientWorkSession): VerifiedClientIdentity =
        VerifiedClientIdentity(
            telegramUserId,
            connectionKey,
            audience,
            username,
            displayName,
            managerAuthenticatedAt,
            connection,
            session,
        )

    companion object {
        fun validate(
            connection: TrustedBotConnection,
            initData: String,
            strictHeader: Boolean = false,
        ): VerifiedClientIdentity? =
            connection.verify(initData)?.let { user ->
                val authenticatedAt =
                    if (strictHeader && connection.supportsManagerAuthentication) {
                        try {
                            TargetInitDataCredentials
                                .parse(initData)
                                .takeIf {
                                    it.userId == user.id &&
                                        it.fresh(java.time.Instant.now())
                                }?.authenticatedAt
                        } catch (_: IllegalArgumentException) {
                            null
                        } catch (_: java.time.DateTimeException) {
                            null
                        } catch (_: java.nio.charset.CharacterCodingException) {
                            null
                        }
                    } else {
                        null
                    }
                VerifiedClientIdentity(
                    user.id,
                    connection.connectionKey,
                    connection.audience,
                    user.username,
                    listOfNotNull(user.firstName, user.lastName).joinToString(" ").ifBlank { null },
                    authenticatedAt,
                    connection,
                )
            }
    }
}

private val authInstalledKey = AttributeKey<Boolean>("client.auth.installed")
private val identityKey = AttributeKey<VerifiedClientIdentity>("client.verified.identity")
private const val INIT_DATA_HEADER = "X-Telegram-Init-Data"
private const val INIT_DATA_ALIAS = "X-Telegram-InitData"
private val invitationStaffPathSegments = listOf("api", "guest-cabinet-invitations", "staff", "clubs")
private val promoterInvitations = Regex("/api/guest-cabinet-invitations/staff/clubs/[1-9][0-9]{0,18}")
private val promoterInvitationCommand =
    Regex(promoterInvitations.pattern + "/(?:search|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/(?:revoke|reissue))")
private val staffMusicPrefix = listOf("api", "guest-club-music")
private val staffMusicQuery = Regex("(?:before|revision|v)=[1-9][0-9]{0,18}")
private val clientPathSegments = listOf("api", "client")
private val platformOnboardingPathSegments = listOf("api", "platform", "onboarding")

private fun ApplicationCall.isPromoterInvitationRequest(): Boolean {
    val path = request.path()
    return when (request.httpMethod) {
        HttpMethod.Get -> promoterInvitations.matches(path)
        HttpMethod.Post -> promoterInvitations.matches(path) || promoterInvitationCommand.matches(path)
        else -> false
    }
}

private fun ApplicationCall.isStaffMusicPath(): Boolean {
    if (!matchesPathPrefix(staffMusicPrefix)) return false
    val section =
        request
            .path()
            .splitToSequence('/')
            .filter(String::isNotEmpty)
            .elementAtOrNull(staffMusicPrefix.size + 1)
    return try {
        section?.decodeURLPart() == "staff"
    } catch (_: URLDecodeException) {
        false
    }
}

/** Runs before routing parses query values and before any handler can use legacy identity attributes. */
internal fun Application.installClientContextAuth(
    connection: TrustedBotConnection,
    includePlatformOnboarding: Boolean = false,
    workSessions: ClientWorkSessions? = null,
) {
    check(!attributes.contains(authInstalledKey)) { "Client context auth already registered" }
    attributes.put(authInstalledKey, true)
    intercept(ApplicationCallPipeline.Monitoring) {
        val clientPath = call.matchesPathPrefix(clientPathSegments)
        val musicStaff = call.isStaffMusicPath()
        val sessionStaffPath =
            musicStaff || (workSessions != null && call.matchesPathPrefix(invitationStaffPathSegments))
        val protectedPath =
            clientPath ||
                sessionStaffPath ||
                (includePlatformOnboarding && call.matchesPathPrefix(platformOnboardingPathSegments))
        if (!protectedPath) return@intercept
        call.ensureMiniAppNoStoreHeaders()
        val headers = call.request.headers
        val initData =
            headers.getAll(INIT_DATA_HEADER)?.singleOrNull()?.takeIf { rawHeader ->
                rawHeader.isNotBlank() && ',' !in rawHeader
            }
        if (call.hasForbiddenInitDataQuery() || headers.contains(INIT_DATA_ALIAS) || initData == null) {
            call.respondError(HttpStatusCode.Unauthorized, ErrorCodes.unauthorized)
            finish()
            return@intercept
        }
        val query = call.request.queryString()
        // Only classify the exact selector for authentication. Routing must still see it to restrict the issuer.
        val authQuery =
            when {
                musicStaff && staffMusicQuery.matches(query) -> ""
                sessionStaffPath && query == "scope=promoter" && call.isPromoterInvitationRequest() -> ""
                else -> query
            }
        val targetHeader = TargetInitDataCredentials.header(headers, authQuery) != null
        val identity =
            try {
                VerifiedClientIdentity.validate(
                    connection,
                    initData,
                    targetHeader,
                )
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                call.respondError(HttpStatusCode.InternalServerError, ErrorCodes.internal_error)
                finish()
                return@intercept
            }
        if (identity == null) {
            call.respondError(HttpStatusCode.Unauthorized, ErrorCodes.unauthorized)
            finish()
            return@intercept
        }
        if (authQuery.isNotEmpty()) {
            call.respondError(HttpStatusCode.BadRequest, ErrorCodes.validation_error)
            finish()
            return@intercept
        }
        val staffPath = clientPath || sessionStaffPath
        val platformConnection =
            connection.connectionKey == "platform" && connection.audience == ClientAudience.Platform
        val resolved =
            workSessions?.let { sessions ->
                if (staffPath && platformConnection) {
                    try {
                        call.resolveWorkIdentity(sessions, identity, initData, targetHeader)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        call.respondError(HttpStatusCode.InternalServerError, ErrorCodes.internal_error)
                        null
                    }
                } else {
                    identity
                }
            }
        if (workSessions != null && resolved == null) {
            finish()
            return@intercept
        }
        call.attributes.put(identityKey, resolved ?: identity)
    }
}

private const val WORK_COOKIE = "__Host-clb-work"
private const val WORK_SESSION_PATH = "/api/client/work-session"

private suspend fun ApplicationCall.resolveWorkIdentity(
    sessions: ClientWorkSessions,
    identity: VerifiedClientIdentity,
    initData: String,
    targetHeader: Boolean,
): VerifiedClientIdentity? {
    if (!targetHeader) return identity
    val token = request.cookies[WORK_COOKIE]
    val facts = workProof(initData, identity.telegramUserId)
    val sessionEndpoint = request.path() == WORK_SESSION_PATH
    return if (facts == null) {
        if (token == null && !sessionEndpoint) identity else endInvalidWorkRequest()
    } else {
        val hash = TargetInitDataCredentials.validatedHash(initData)
        when {
            sessionEndpoint && request.httpMethod == HttpMethod.Delete -> {
                sessions.end(token, identity.telegramUserId, hash, facts.authenticatedAt)
                workCookie("", 0)
                respond(HttpStatusCode.NoContent)
                null
            }
            sessions.revokedLaunch(hash) -> endInvalidWorkRequest()
            else -> resumeWorkIdentity(sessions, identity, token, hash)
        }
    }
}

private suspend fun ApplicationCall.resumeWorkIdentity(
    sessions: ClientWorkSessions,
    identity: VerifiedClientIdentity,
    token: String?,
    hash: String,
): VerifiedClientIdentity? {
    val active = request.headers["X-Club-Work-Activity"] == "1"
    val session = token?.let { sessions.use(it, identity.telegramUserId, active) }
    val activity = request.path() == WORK_SESSION_PATH && request.httpMethod == HttpMethod.Post
    val provedAt = identity.managerAuthenticatedAt
    return when {
        session != null -> {
            response.headers.append("X-Club-Work-Session", "active")
            if (activity) {
                respond(HttpStatusCode.NoContent)
                null
            } else {
                identity.withSession(session)
            }
        }
        activity -> endInvalidWorkRequest()
        provedAt == null -> if (token == null) identity else endInvalidWorkRequest()
        else -> {
            sessions.open(identity.telegramUserId, hash, provedAt)?.let { newToken ->
                workCookie(newToken, ClientWorkSessions.MAXIMUM.seconds.toInt())
                response.headers.append("X-Club-Work-Session", "active")
            }
            identity
        }
    }
}

private fun workProof(
    raw: String,
    telegramId: Long,
) = try {
    TargetInitDataCredentials.parse(raw).takeIf { it.userId == telegramId }
} catch (_: IllegalArgumentException) {
    null
} catch (_: java.time.DateTimeException) {
    null
} catch (_: java.nio.charset.CharacterCodingException) {
    null
}

private suspend fun ApplicationCall.endInvalidWorkRequest(): VerifiedClientIdentity? {
    workCookie("", 0)
    respondError(HttpStatusCode.Unauthorized, ErrorCodes.unauthorized)
    return null
}

internal fun ApplicationCall.clientWorkSession(telegramId: Long): ClientWorkSession? =
    attributes.getOrNull(identityKey)?.workSession?.takeIf { it.telegramUserId == telegramId }

private fun ApplicationCall.workCookie(
    value: String,
    age: Int,
) {
    response.cookies.append(
        Cookie(
            WORK_COOKIE,
            value,
            maxAge = age,
            path = "/",
            secure = true,
            httpOnly = true,
            extensions =
                mapOf(
                    "SameSite" to "Strict",
                ),
        ),
    )
}

private class ClientContextGuardConfig {
    lateinit var connection: TrustedBotConnection
    var platformOnboarding: Boolean = false
    var ownerId: Long? = null
}

private val ClientContextGuard =
    createRouteScopedPlugin("ClientContextGuard", ::ClientContextGuardConfig) {
        val connection = pluginConfig.connection
        val platformOnboarding = pluginConfig.platformOnboarding
        val ownerId = pluginConfig.ownerId?.takeIf { it > 0 }
        onCall { call ->
            if (call.attributes.getOrNull(identityKey)?.belongsTo(connection) != true) {
                call.ensureMiniAppNoStoreHeaders()
                call.respondError(HttpStatusCode.Unauthorized, ErrorCodes.unauthorized)
                throw MiniAppAuthAbort()
            }
            if (platformOnboarding && (ownerId == null || call.verifiedClientIdentity().telegramUserId != ownerId)) {
                call.respondError(HttpStatusCode.Forbidden, ErrorCodes.forbidden)
                throw MiniAppAuthAbort()
            }
        }
    }

/** No legacy principal fallback and no second signature validation. */
internal fun Route.withClientContextAuth(connection: TrustedBotConnection) {
    install(ClientContextGuard) { this.connection = connection }
}

internal fun Route.withPlatformOnboardingAuth(
    connection: TrustedBotConnection,
    ownerId: Long?,
) {
    install(ClientContextGuard) {
        this.connection = connection
        this.ownerId = ownerId
        platformOnboarding = true
    }
}

internal fun ApplicationCall.verifiedClientIdentity(): VerifiedClientIdentity = attributes[identityKey]
