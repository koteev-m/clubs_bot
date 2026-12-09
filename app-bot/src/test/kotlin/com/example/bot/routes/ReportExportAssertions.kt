package com.example.bot.routes

import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import kotlinx.serialization.json.JsonObject
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.assertEquals
import kotlin.test.assertTrue

internal fun JsonObject.withExportVersion(report: JsonObject): JsonObject =
    JsonObject(this + ("exportVersion" to report.getValue("exportVersion")))

internal suspend fun HttpResponse.csv(filename: String): String {
    assertEquals(HttpStatusCode.OK, status)
    assertTrue(headers[HttpHeaders.CacheControl].orEmpty().contains("no-store"))
    assertEquals("attachment; filename=\"$filename\"", headers[HttpHeaders.ContentDisposition])
    assertEquals("nosniff", headers["X-Content-Type-Options"])
    assertTrue(headers[HttpHeaders.ContentType].orEmpty().startsWith("text/csv"))
    return bodyAsText().also { contents ->
        assertTrue(contents.startsWith("\uFEFF"))
        System.getenv("CLB_SYNTHETIC_CSV_EVIDENCE")?.let { directory ->
            val sample = Files.createTempFile(Path.of(directory), filename.removeSuffix(".csv") + "-", ".csv")
            Files.writeString(sample, contents)
        }
    }
}
