package com.example.bot.routes

import com.example.bot.data.client.onboarding.PhotoReportDraft
import com.example.bot.data.client.onboarding.PhotoReports
import com.example.bot.data.client.onboarding.SHOWCASE_SOURCE_BYTES
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.plugins.requestsize.RequestSizeLimit
import io.ktor.server.plugins.requestsize.maxRequestSize
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.Serializable

internal fun Application.photoReportRoutes(repository: PhotoReports) {
    routing {
        route("/api/client/clubs/{club}/photo-reports") {
            get { call.showcaseReply { respond(repository.staffList(showcaseActor(), guestClub())) } }
            post("/create") {
                call.showcaseReply {
                    respond(repository.create(showcaseActor(), guestClub(), showcaseCommandKey()))
                }
            }
            route("/{report}") {
                get {
                    call.showcaseReply {
                        respond(
                            repository.staffView(showcaseActor(), guestClub(), photoReportId()),
                        )
                    }
                }
                post("/draft") {
                    call.showcaseReply {
                        val body = showcaseBody<PhotoReportSave>()
                        respond(
                            repository.save(
                                showcaseActor(),
                                guestClub(),
                                photoReportId(),
                                guestId(body.version),
                                body.draft,
                            ),
                        )
                    }
                }
                post("/publication") {
                    call.showcaseReply {
                        val body = showcaseBody<PhotoReportPublication>()
                        respond(
                            repository.publish(
                                showcaseActor(),
                                guestClub(),
                                photoReportId(),
                                guestId(body.version),
                                showcaseCommandKey(),
                                body.visible,
                            ),
                        )
                    }
                }
                post("/delete") {
                    call.showcaseReply {
                        val body = showcaseBody<PhotoReportDelete>()
                        respond(repository.delete(showcaseActor(), guestClub(), photoReportId(), guestId(body.version)))
                    }
                }
                get("/assets/{photo}/{variant}") {
                    call.showcaseReply {
                        respondShowcaseImage(
                            repository.staffImage(
                                showcaseActor(),
                                guestClub(),
                                photoReportId(),
                                photoId(),
                                photoVariant(),
                            ),
                        )
                    }
                }
                route("/upload") {
                    install(RequestSizeLimit) { maxRequestSize = SHOWCASE_SOURCE_BYTES + MULTIPART_OVERHEAD_BYTES }
                    post { call.showcaseReply { uploadPhoto(repository) } }
                }
            }
        }
    }
}

internal fun Route.guestPhotoReportEndpoints(repository: PhotoReports) {
    route("/photo-reports") {
        get {
            call.guestReply {
                respond(repository.guestList(guestActor(), guestClub(), request.queryParameters["recent"] == "1"))
            }
        }
        get("/{report}") {
            call.guestReply { respond(repository.guestView(guestActor(), guestClub(), photoReportId())) }
        }
        get("/{report}/assets/{photo}/{variant}") {
            call.guestReply {
                respondShowcaseImage(
                    repository.guestImage(guestActor(), guestClub(), photoReportId(), photoId(), photoVariant()),
                )
            }
        }
    }
}

private suspend fun ApplicationCall.uploadPhoto(repository: PhotoReports) {
    val actor = showcaseActor()
    val club = guestClub()
    val report = photoReportId()
    val key = showcaseCommandKey()
    repository.requireEdit(actor, club, report)
    withShowcaseUpload { file ->
        respond(
            repository.upload(
                actor,
                club,
                report,
                key,
                file.tempFile,
                file.sha256,
                file.contentType.withoutParameters().toString(),
            ),
        )
    }
}

private fun ApplicationCall.photoReportId() = showcaseRouteKey(parameters["report"])

private fun ApplicationCall.photoId() = showcaseRouteKey(parameters["photo"])

private fun ApplicationCall.photoVariant() = showcaseRouteVariant(parameters["variant"])

@Serializable
private data class PhotoReportSave(
    val version: String,
    val draft: PhotoReportDraft,
)

@Serializable
private data class PhotoReportPublication(
    val version: String,
    val visible: Boolean,
)

@Serializable
private data class PhotoReportDelete(
    val version: String,
)
