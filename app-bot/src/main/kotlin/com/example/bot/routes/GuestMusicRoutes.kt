package com.example.bot.routes

import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.music.GuestMusicDraft
import com.example.bot.data.music.GuestMusicFile
import com.example.bot.data.music.GuestMusicRepository
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.ktor.plugins.beginAuthorizedMusicTransfer
import com.example.bot.music.MusicAssetKind
import com.example.bot.music.MusicAssetRepository
import com.example.bot.music.MusicAssetSource
import com.example.bot.plugins.rejectMiniAppInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import io.ktor.http.ContentType
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.call
import io.ktor.server.plugins.requestsize.RequestSizeLimit
import io.ktor.server.plugins.requestsize.maxRequestSize
import io.ktor.server.request.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondOutputStream
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.Serializable
import java.nio.file.Files
import java.util.UUID

private const val MUSIC_ROOT = "/api/guest-club-music"

fun Application.guestMusicRoutes(
    repository: GuestMusicRepository,
    assets: MusicAssetRepository,
    requireGuestAccess: (OnboardingActor) -> Unit = {},
    botTokenProvider: () -> String,
) {
    rejectMiniAppInitDataQuery(MUSIC_ROOT)
    routing {
        route("/api/client/clubs/{club}/music-playlists") {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = botTokenProvider)
            staffPlaylists(repository.playlists)
        }
        route("$MUSIC_ROOT/{club}") {
            intercept(ApplicationCallPipeline.Setup) { call.ensureMiniAppNoStoreHeaders() }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = botTokenProvider)
            get {
                call.guestReply {
                    val actor = guestActor()
                    requireGuestAccess(actor)
                    respond(repository.catalogue(actor, guestClub(), request.queryParameters["before"]?.let(::guestId)))
                }
            }
            get("/favourites") {
                call.guestReply {
                    val actor = guestActor()
                    requireGuestAccess(actor)
                    val before = request.queryParameters["before"]?.let(::guestId)
                    respond(repository.catalogue(actor, guestClub(), before, favouritesOnly = true))
                }
            }
            get("/{item}") {
                call.guestReply {
                    val actor = guestActor()
                    requireGuestAccess(actor)
                    respond(repository.publishedRelease(actor, guestClub(), guestId(parameters["item"])))
                }
            }
            put("/{item}/favourite") {
                call.guestReply {
                    val actor = guestActor()
                    requireGuestAccess(actor)
                    val body = guestBody<FavouriteBody>()
                    respond(repository.setFavourite(actor, guestClub(), guestId(parameters["item"]), body.saved))
                }
            }
            guestPlaylists(repository.playlists, requireGuestAccess)
            musicMedia(repository, assets, staff = false, requireGuestAccess)
            route("/staff") {
                get {
                    call.guestReply {
                        respond(
                            repository.workspace(
                                showcaseActor(),
                                guestClub(),
                                request.queryParameters["before"]?.let(::guestId),
                            ),
                        )
                    }
                }
                post {
                    call.guestReply {
                        val body = guestBody<DraftBody>()
                        val key = musicIdempotencyKey()
                        val draft =
                            GuestMusicDraft(
                                body.title.trim(),
                                body.artist.trim(),
                                body.type,
                                body.nightId?.let(::guestId),
                                key,
                            )
                        respond(repository.create(showcaseActor(), guestClub(), draft))
                    }
                }
                musicMedia(repository, assets, staff = true)
                uploadRoute(repository, "audio", MusicAssetKind.AUDIO, MAX_AUDIO_SIZE_BYTES, AUDIO_CONTENT_TYPES)
                uploadRoute(repository, "cover", MusicAssetKind.COVER, MAX_COVER_SIZE_BYTES, COVER_CONTENT_TYPES)
                post("/{item}/publication") {
                    call.guestReply {
                        val body = guestBody<PublicationBody>()
                        respond(
                            repository.publication(
                                showcaseActor(),
                                guestClub(),
                                guestId(parameters["item"]),
                                guestId(body.revision),
                                body.publish,
                                body.rightsConfirmed,
                            ),
                        )
                    }
                }
            }
        }
    }
}

private fun mediaKind(value: String?): MusicAssetKind =
    when (value) {
        "audio" -> MusicAssetKind.AUDIO
        "cover" -> MusicAssetKind.COVER
        else -> throw OnboardingFailure("not_found")
    }

private fun Route.musicMedia(
    repository: GuestMusicRepository,
    assets: MusicAssetRepository,
    staff: Boolean,
    requireGuestAccess: (OnboardingActor) -> Unit = {},
) {
    get("/{item}/{media}") {
        call.guestReply {
            val kind = mediaKind(parameters["media"])
            val actor = if (staff) showcaseActor() else guestActor()
            requireGuestAccess(actor)
            val id = repository.asset(actor, guestClub(), guestId(parameters["item"]), kind, staff)
            beginAuthorizedMusicTransfer()
            val source = assets.openAssetSource(id) ?: throw OnboardingFailure("not_found")
            source.use { respondClubMusic(it, kind) }
        }
    }
}

private suspend fun ApplicationCall.respondClubMusic(
    file: MusicAssetSource,
    kind: MusicAssetKind,
) {
    val meta = file.meta
    if (meta.kind != kind) throw OnboardingFailure("not_found")
    response.headers.append("X-Content-Type-Options", "nosniff")
    // Ktor can schedule the body writer after respond returns. The writer owns its input stream.
    val input = file.openStream()
    try {
        respondOutputStream(ContentType.parse(meta.contentType), contentLength = meta.sizeBytes) {
            input.use { it.copyTo(this) }
        }
    } catch (cause: Throwable) {
        input.close()
        throw cause
    }
}

private fun Route.uploadRoute(
    repository: GuestMusicRepository,
    segment: String,
    kind: MusicAssetKind,
    limit: Long,
    types: Set<ContentType>,
) {
    route("/{item}/$segment") {
        install(RequestSizeLimit) { maxRequestSize = limit + MULTIPART_OVERHEAD_BYTES }
        post {
            call.guestReply {
                val revision = guestId(request.queryParameters["revision"])
                val actor = showcaseActor()
                val club = guestClub()
                val item = guestId(parameters["item"])
                repository.authorizeUpload(actor, club, item)
                if (!request.receiveChannel().awaitContent()) throw OnboardingFailure("validation_error")
                beginAuthorizedMusicTransfer()
                when (val result = receiveUpload(limit, types)) {
                    is MusicUploadResult.Error -> respondError(result.status, result.code, details = result.details)
                    is MusicUploadResult.Ok -> {
                        var failure: Throwable? = null
                        try {
                            val type = result.contentType.withoutParameters().toString()
                            val file =
                                GuestMusicFile(
                                    kind,
                                    type,
                                    result.sha256,
                                    result.sizeBytes,
                                ) { Files.newInputStream(result.tempFile) }
                            respond(repository.attach(actor, club, item, revision, file))
                        } catch (cause: Throwable) {
                            failure = cause
                            throw cause
                        } finally {
                            deleteMusicTempFile(result.tempFile, failure)
                        }
                    }
                }
            }
        }
    }
}

internal fun ApplicationCall.musicIdempotencyKey(): UUID =
    request.header("Idempotency-Key")?.takeIf(KEY::matches)?.let(UUID::fromString)
        ?: throw OnboardingFailure("validation_error")

private val KEY = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

@Serializable
private data class DraftBody(
    val title: String,
    val artist: String,
    val type: String,
    val nightId: String? = null,
)

@Serializable
private data class PublicationBody(
    val revision: String,
    val publish: Boolean,
    val rightsConfirmed: Boolean,
)

@Serializable
private data class FavouriteBody(
    val saved: Boolean,
)
