package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestHallPlan
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.SHOWCASE_SOURCE_BYTES
import com.example.bot.data.client.onboarding.ShowcaseDraft
import com.example.bot.data.client.onboarding.ShowcaseRepository
import com.example.bot.data.client.onboarding.ShowcaseScope
import com.example.bot.data.client.onboarding.ShowcaseVariant
import com.example.bot.http.ErrorCodes
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.verifiedClientIdentity
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.plugins.requestsize.RequestSizeLimit
import io.ktor.server.plugins.requestsize.RequestTooLargeException
import io.ktor.server.plugins.requestsize.maxRequestSize
import io.ktor.server.request.receiveChannel
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import io.ktor.utils.io.readRemaining
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Semaphore
import kotlinx.io.readByteArray
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.nio.charset.CharacterCodingException

/** Mounted under the canonical /api/client signed client context, like client layout. */
internal fun Application.showcaseRoutes(repository: ShowcaseRepository) {
    routing {
        route("/api/client") {
            route("/clubs/{showcaseClub}/showcase") {
                showcaseEndpoints(repository)
                get("/archive") {
                    call.showcaseReply { respond(repository.archive(showcaseActor(), showcaseScope().clubId)) }
                }
                route("/nights/{showcaseNight}") { showcaseEndpoints(repository) }
            }
        }
    }
}

private fun Route.showcaseEndpoints(repository: ShowcaseRepository) {
    get { call.showcaseReply { respond(repository.read(showcaseActor(), showcaseScope())) } }
    get("/assets/{asset}/{variant}") {
        call.showcaseReply {
            val image =
                repository.staffImage(
                    showcaseActor(),
                    showcaseScope(),
                    showcaseRouteKey(parameters["asset"]),
                    showcaseRouteVariant(parameters["variant"]),
                )
            respondShowcaseImage(image)
        }
    }
    post("/draft") {
        call.showcaseReply {
            val body = showcaseBody<SaveShowcaseRequest>()
            respond(repository.save(showcaseActor(), showcaseScope(), guestId(body.expectedVersion), body.draft))
        }
    }
    post("/publish") {
        call.showcaseReply {
            val body = showcaseBody<PublishShowcaseRequest>()
            respond(
                repository.publish(
                    showcaseActor(),
                    showcaseScope(),
                    guestId(body.expectedVersion),
                    showcaseCommandKey(),
                ),
            )
        }
    }
    route("/upload") {
        install(RequestSizeLimit) { maxRequestSize = SHOWCASE_SOURCE_BYTES + MULTIPART_OVERHEAD_BYTES }
        post { call.showcaseReply { uploadShowcase(repository) } }
    }
}

private suspend fun ApplicationCall.uploadShowcase(repository: ShowcaseRepository) {
    val actor = showcaseActor()
    val scope = showcaseScope()
    val key = showcaseCommandKey()
    repository.requireEdit(actor, scope)
    withShowcaseUpload { result ->
        respond(
            repository.upload(
                actor,
                scope,
                key,
                result.tempFile,
                result.sha256,
                result.contentType.withoutParameters().toString(),
            ),
        )
    }
}

private val showcaseUploads = Semaphore(2)

internal suspend fun ApplicationCall.withShowcaseUpload(action: suspend (MusicUploadResult.Ok) -> Unit) {
    if (!showcaseUploads.tryAcquire()) throw OnboardingFailure("showcase_busy")
    try {
        when (val result = receiveUpload(SHOWCASE_SOURCE_BYTES, setOf(ContentType.Image.PNG, ContentType.Image.JPEG))) {
            is MusicUploadResult.Error -> respondError(result.status, result.code)
            is MusicUploadResult.Ok -> {
                var failure: Throwable? = null
                try {
                    action(result)
                } catch (cause: Throwable) {
                    failure = cause
                    throw cause
                } finally {
                    deleteMusicTempFile(result.tempFile, failure)
                }
            }
        }
    } finally {
        showcaseUploads.release()
    }
}

private fun ApplicationCall.showcaseScope() =
    ShowcaseScope(guestId(parameters["showcaseClub"]), parameters["showcaseNight"]?.let(::guestId))

internal fun ApplicationCall.showcaseActor(): OnboardingActor {
    val identity = verifiedClientIdentity()
    return OnboardingActor(
        identity.telegramUserId,
        identity.connectionKey,
        managerAuthenticatedAt = identity.managerAuthenticatedAt,
        workSession = identity.workSession,
    )
}

internal fun ApplicationCall.showcaseCommandKey(): String =
    showcaseRouteKey(request.headers.getAll("Idempotency-Key")?.singleOrNull())

internal fun showcaseRouteKey(key: String?): String =
    key?.takeIf(SHOWCASE_UUID::matches) ?: throw OnboardingFailure("validation_error")

internal fun showcaseRouteVariant(value: String?) =
    when (value) {
        "full" -> ShowcaseVariant.FULL
        "preview" -> ShowcaseVariant.PREVIEW
        else -> throw OnboardingFailure("validation_error")
    }

internal suspend fun ApplicationCall.respondShowcaseImage(image: GuestHallPlan) {
    ensureMiniAppNoStoreHeaders()
    response.headers.append("X-Content-Type-Options", "nosniff")
    respondBytes(image.bytes, ContentType.parse(image.contentType), HttpStatusCode.OK)
}

internal suspend inline fun <reified T> ApplicationCall.showcaseBody(): T {
    val bytes = receiveChannel().readRemaining(MAX_SHOWCASE_BODY_BYTES + 1).readByteArray()
    if (bytes.size > MAX_SHOWCASE_BODY_BYTES) throw OnboardingFailure("payload_too_large")
    return try {
        Json.decodeFromString<T>(bytes.decodeToString(throwOnInvalidSequence = true))
    } catch (_: SerializationException) {
        invalidShowcaseBody()
    } catch (_: CharacterCodingException) {
        invalidShowcaseBody()
    }
}

internal fun invalidShowcaseBody(): Nothing = throw OnboardingFailure("validation_error")

internal suspend fun ApplicationCall.showcaseReply(action: suspend ApplicationCall.() -> Unit) {
    ensureMiniAppNoStoreHeaders()
    try {
        action()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: RequestTooLargeException) {
        respondError(HttpStatusCode.PayloadTooLarge, ErrorCodes.payload_too_large)
    } catch (failure: OnboardingFailure) {
        val status =
            when (failure.code) {
                "validation_error", "invalid_showcase_image" -> HttpStatusCode.BadRequest
                "not_found" -> HttpStatusCode.NotFound
                "unauthorized", "manager_step_up_required" -> HttpStatusCode.Unauthorized
                "forbidden" -> HttpStatusCode.Forbidden
                "unsupported_media_type" -> HttpStatusCode.UnsupportedMediaType
                "payload_too_large" -> HttpStatusCode.PayloadTooLarge
                "version_conflict", "idempotency_conflict", "showcase_quota_exceeded", "photo_report_quota_exceeded",
                -> HttpStatusCode.Conflict
                "showcase_busy" -> HttpStatusCode.ServiceUnavailable
                else -> HttpStatusCode.InternalServerError
            }
        respondError(
            status,
            if (status ==
                HttpStatusCode.InternalServerError
            ) {
                ErrorCodes.internal_error
            } else {
                failure.code
            },
        )
    } catch (_: Exception) {
        respondError(HttpStatusCode.InternalServerError, ErrorCodes.internal_error)
    }
}

@Serializable
private data class SaveShowcaseRequest(
    val expectedVersion: String,
    val draft: ShowcaseDraft,
)

@Serializable
private data class PublishShowcaseRequest(
    val expectedVersion: String,
)

internal const val MAX_SHOWCASE_BODY_BYTES = 16_384L
private val SHOWCASE_UUID = Regex("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
