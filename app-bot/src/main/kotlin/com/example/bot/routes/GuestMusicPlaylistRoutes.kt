package com.example.bot.routes

import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.music.GuestMusicPlaylists
import com.example.bot.data.music.MusicPlaylistCommand
import com.example.bot.data.music.MusicPlaylistDraft
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.plugins.requestsize.RequestSizeLimit
import io.ktor.server.plugins.requestsize.maxRequestSize
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.server.routing.route
import kotlinx.serialization.Serializable

internal fun Route.guestPlaylists(
    playlists: GuestMusicPlaylists,
    requireGuestAccess: (OnboardingActor) -> Unit,
) {
    route("/playlists") {
        get {
            call.guestReply {
                requireGuestAccess(guestActor())
                respond(playlists.catalogue(guestClub(), playlistCursor()))
            }
        }
        get("/{playlist}") {
            call.guestReply {
                requireGuestAccess(guestActor())
                respond(playlists.published(guestClub(), guestId(parameters["playlist"])))
            }
        }
    }
}

internal fun Route.staffPlaylists(playlists: GuestMusicPlaylists) {
    install(RequestSizeLimit) { maxRequestSize = PLAYLIST_BODY_BYTES }
    get {
        call.guestReply {
            respond(playlists.staffCatalogue(showcaseActor(), guestClub(), null))
        }
    }
    get("/releases") {
        call.guestReply {
            respond(playlists.eligibleReleases(showcaseActor(), guestClub(), null))
        }
    }
    get("/page/{before}") {
        call.guestReply {
            respond(playlists.staffCatalogue(showcaseActor(), guestClub(), guestId(parameters["before"])))
        }
    }
    get("/releases/page/{before}") {
        call.guestReply {
            respond(playlists.eligibleReleases(showcaseActor(), guestClub(), guestId(parameters["before"])))
        }
    }
    post {
        call.guestReply {
            val body = guestBody<PlaylistBody>()
            respond(playlists.create(showcaseActor(), guestClub(), musicIdempotencyKey(), body.document()))
        }
    }
    get("/{playlist}") {
        call.guestReply {
            respond(playlists.draft(showcaseActor(), guestClub(), guestId(parameters["playlist"])))
        }
    }
    put("/{playlist}") {
        call.guestReply {
            val body = guestBody<PlaylistBody>()
            val command = MusicPlaylistCommand(guestId(body.revision), musicIdempotencyKey())
            val id = guestId(parameters["playlist"])
            respond(playlists.save(showcaseActor(), guestClub(), id, command, body.document()))
        }
    }
    post("/{playlist}/publication") {
        call.guestReply {
            val body = guestBody<PlaylistPublicationBody>()
            val command = MusicPlaylistCommand(guestId(body.revision), musicIdempotencyKey())
            val id = guestId(parameters["playlist"])
            respond(playlists.publication(showcaseActor(), guestClub(), id, command, body.publish))
        }
    }
}

private fun ApplicationCall.playlistCursor() = request.queryParameters["before"]?.let(::guestId)

@Serializable
private data class PlaylistBody(
    val title: String,
    val description: String = "",
    val releaseIds: List<String>,
    val revision: String? = null,
) {
    fun document() = MusicPlaylistDraft(title, description, releaseIds.map(::guestId))
}

@Serializable
private data class PlaylistPublicationBody(
    val revision: String,
    val publish: Boolean,
)

private const val PLAYLIST_BODY_BYTES = 16_384L
