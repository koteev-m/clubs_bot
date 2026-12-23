package com.example.bot.routes

import com.example.bot.data.client.onboarding.ChannelPosts
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.http.ErrorCodes
import com.example.bot.http.ensureMiniAppNoStoreHeaders
import com.example.bot.http.respondError
import com.example.bot.plugins.hasForbiddenInitDataQuery
import com.example.bot.plugins.withMiniAppAuth
import com.example.bot.telegram.ChannelTelegramGateway
import com.example.bot.workers.noticeHttpClient
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCallPipeline
import io.ktor.server.application.ApplicationStopped
import io.ktor.server.application.call
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal fun Application.installChannelPosts(
    news: GuestClubNews,
    name: String?,
    token: String,
): ChannelPosts? {
    val posts =
        if (System.getenv("CHANNEL_POSTS_ENABLED") == "true") {
            val bot = checkNotNull(token.substringBefore(':').toLongOrNull()?.takeIf { it > 0 })
            val http = noticeHttpClient()
            monitor.subscribe(ApplicationStopped) { http.close() }
            ChannelPosts(
                news,
                ChannelTelegramGateway(http, "https://api.telegram.org/bot$token", bot),
                checkNotNull(name).removePrefix("@"),
            )
        } else {
            null
        }
    channelPostRoutes(posts) { token }
    return posts
}

internal fun Application.channelPostRoutes(
    posts: ChannelPosts?,
    token: () -> String,
) {
    routing {
        route("/api/client/clubs/{club}/channel-posts") {
            intercept(ApplicationCallPipeline.Setup) {
                call.ensureMiniAppNoStoreHeaders()
                if (call.hasForbiddenInitDataQuery()) {
                    call.respondError(HttpStatusCode.Unauthorized, ErrorCodes.unauthorized)
                    finish()
                }
            }
            withMiniAppAuth(allowInitDataFromBody = false, botTokenProvider = token)
            get("/access") {
                call.guestReply {
                    val allowed = posts?.available(showcaseActor(), guestClub()) == true
                    respond(buildJsonObject { put("allowed", allowed) })
                }
            }
            if (posts != null) {
                get { call.guestReply { respond(posts.dashboard(showcaseActor(), guestClub())) } }
                post {
                    call.guestReply {
                        respond(posts.command(showcaseActor(), guestClub(), showcaseBody<JsonObject>()))
                    }
                }
            }
        }
    }
}
