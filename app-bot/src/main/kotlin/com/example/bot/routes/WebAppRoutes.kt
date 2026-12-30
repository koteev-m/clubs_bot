package com.example.bot.routes

import io.ktor.http.ContentType
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.http.content.staticResources
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.get
import io.ktor.server.routing.routing

/**
 * Раздаёт Mini App из ресурсов по пути /app.
 *
 * Общие HTTP-плагины устанавливаются основным application module.
 */
fun Application.webAppRoutes(
    allowManagedPreview: Boolean = false,
    allowManagedPilot: Boolean = false,
) {
    val classLoader = environment.classLoader

    routing {
        get("/app") {
            call.respondMiniAppIndex(classLoader, allowManagedPreview)
        }

        get("/app/") {
            call.respondMiniAppIndex(classLoader, allowManagedPreview)
        }

        get("/app/index.html") {
            call.respondMiniAppIndex(classLoader, allowManagedPreview)
        }

        get("/app/layout.html") {
            call.respondMiniAppResource(classLoader, "webapp/app/layout.html", ContentType.Text.Html)
        }

        get("/app/robots.txt") {
            call.respondMiniAppResource(classLoader, "webapp/app/robots.txt", ContentType.Text.Plain)
        }

        staticResources("/app/assets", "webapp/app/assets")
        staticResources("/app/react/assets", "webapp/app/react/assets")
    }
    if (allowManagedPilot) managedPilotWebAppRoute()
}

internal fun Application.managedPilotWebAppRoute() {
    val classLoader = environment.classLoader
    routing {
        get("/managed-bot-pilot/app") {
            call.response.headers.append("Cache-Control", "no-store")
            call.response.headers.append("Referrer-Policy", "no-referrer")
            call.respondMiniAppResource(classLoader, "webapp/app/react/index.html", ContentType.Text.Html)
        }
    }
}

private suspend fun ApplicationCall.respondMiniAppIndex(
    classLoader: ClassLoader,
    allowManagedPreview: Boolean,
) {
    val isReactMode =
        when (request.queryParameters["mode"]) {
            "managed-guest" -> allowManagedPreview
            "support", "guest-support", "platform-owner", "client", "cabinet",
            "guest-cabinet", "guest-cabinet-support",
            -> true
            else ->
                listOf("tgWebAppStartParam", "startapp").any { key ->
                    request.queryParameters
                        .getAll(key)
                        ?.singleOrNull()
                        ?.let { CLIENT_LAUNCH.matches(it) || GUEST_LAUNCH.matches(it) } == true
                }
        }
    val resourcePath = if (isReactMode) "webapp/app/react/index.html" else "webapp/app/index.html"
    response.headers.append("Cache-Control", "no-store")
    response.headers.append("Referrer-Policy", "no-referrer")
    respondMiniAppResource(classLoader, resourcePath, ContentType.Text.Html)
}

private val GUEST_LAUNCH =
    Regex("gc_catalog|gn_[1-9][0-9]{0,18}|gc_[1-9][0-9]{0,18}(?:_[nbqerm]_[a-z0-9-]{1,36}|_[isx]_[0-9a-f]{32})?")
private val CLIENT_LAUNCH =
    Regex("c[im]_[A-Za-z0-9_-]{43}|client|wn_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")

internal suspend fun ApplicationCall.respondMiniAppResource(
    classLoader: ClassLoader,
    resourcePath: String,
    contentType: ContentType,
) {
    val bytes =
        classLoader
            .getResource(resourcePath)
            ?.readBytes()
            ?: error("Mini App resource not found at resources/$resourcePath")
    respondBytes(bytes, contentType)
}
