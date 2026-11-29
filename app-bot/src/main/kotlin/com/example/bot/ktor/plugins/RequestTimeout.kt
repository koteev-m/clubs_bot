package com.example.bot.ktor.plugins

import com.example.bot.http.ApiError
import com.example.bot.http.ErrorCodes
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.application.createApplicationPlugin
import io.ktor.server.plugins.callid.callId
import io.ktor.server.request.httpMethod
import io.ktor.server.request.path
import io.ktor.server.response.respond
import io.ktor.util.AttributeKey
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeout
import org.slf4j.LoggerFactory

public class RequestTimeoutConfig {
    public var requestTimeoutMillis: Long = 0
}

public val RequestTimeout =
    createApplicationPlugin(
        name = "RequestTimeout",
        createConfiguration = ::RequestTimeoutConfig,
    ) {
        val timeout = pluginConfig.requestTimeoutMillis
        val logger = LoggerFactory.getLogger("RequestTimeout")
        if (timeout <= 0) return@createApplicationPlugin

        application.intercept(ApplicationCallPipeline.Plugins) {
            try {
                if (call.isGuestMediaTransfer()) {
                    val started = CompletableDeferred<Unit>()
                    call.attributes.put(MediaStarted, started)
                    withTimeout(MEDIA_TRANSFER_MS) {
                        coroutineScope {
                            val result = async { proceed() }
                            withTimeout(timeout) {
                                select {
                                    started.onAwait { }
                                    result.onAwait { }
                                }
                            }
                            result.await()
                        }
                    }
                } else {
                    withTimeout(timeout) { proceed() }
                }
            } catch (_: TimeoutCancellationException) {
                logger.warn("request timeout {}", call.callId ?: "-")
                call.respond(
                    HttpStatusCode.RequestTimeout,
                    ApiError(
                        code = ErrorCodes.request_timeout,
                        message = "Request timed out",
                        requestId = call.callId,
                        status = HttpStatusCode.RequestTimeout.value,
                        details = null,
                    ),
                )
            }
        }
    }

private const val MEDIA_TRANSFER_MS = 300_000L
private val MediaStarted = AttributeKey<CompletableDeferred<Unit>>("authorizedClubMediaTransfer")
private val staffUploadPath = Regex("/api/guest-club-music/[1-9][0-9]{0,18}/staff/[1-9][0-9]{0,18}/(audio|cover)")
private val mediaReadPath = Regex("/api/guest-club-music/[1-9][0-9]{0,18}/(staff/)?[1-9][0-9]{0,18}/(audio|cover)")

private fun ApplicationCall.isGuestMediaTransfer(): Boolean =
    when (request.httpMethod) {
        HttpMethod.Get -> mediaReadPath.matches(request.path())
        HttpMethod.Post -> staffUploadPath.matches(request.path())
        else -> false
    }

/** Release the short request deadline only after authorization and upload first byte / download metadata. */
internal fun ApplicationCall.beginAuthorizedMusicTransfer() {
    attributes.getOrNull(MediaStarted)?.complete(Unit)
}
