package com.example.bot.routes

import com.example.bot.data.client.onboarding.SHOWCASE_SOURCE_BYTES
import io.ktor.client.request.delete
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsBytes
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.util.UUID
import javax.imageio.ImageIO
import javax.sql.DataSource
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

open class ShowcaseRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `media stays private until publication and each read checks current guest visibility`() =
        database { source ->
            val f = prepare(source)
            val staff = "$C/clubs/${f.club}/showcase"
            val guest = "/api/guest-cabinet/clubs/${f.club}"
            val publishKey = UUID.randomUUID().toString()
            withGuestApp(source, f, showcase = true) {
                requestAs(staff, THIRD_MANAGER).assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs(staff, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs(
                    "$C/clubs/${f.other}/showcase",
                    SECOND_MANAGER,
                ).assertClientError(HttpStatusCode.NotFound, "not_found")
                val upload = upload("$staff/upload", png(), key = publishKey).okBody()
                assertEquals(upload, upload("$staff/upload", png(), key = publishKey).okBody())
                upload("$staff/upload", png(Color.BLUE), key = publishKey)
                    .assertClientError(HttpStatusCode.Conflict, "idempotency_conflict")
                val asset = upload.string("assetId")
                val guestImage = "$guest/showcase/0/$asset/full"
                val staffImage = "$staff/assets/$asset/full"
                requestAs(guestImage, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs(staffImage, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                val allowed = requestAs(staffImage, SECOND_MANAGER)
                assertEquals(HttpStatusCode.OK, allowed.status)
                val sanitized = allowed.bodyAsBytes()
                assertFalse(sanitized.decodeToString().contains(ORIGINAL_PAYLOAD))
                assertEquals(0, ImageIO.read(sanitized.inputStream()).getRGB(0, 0) ushr 24)
                val draft = config("logo" to reference(asset))
                val saved = ok("$staff/draft", SECOND_MANAGER, draftCommand("1", draft))
                assertEquals("2", saved.string("version"))
                requestAs("$staff/draft", SECOND_MANAGER, draftCommand("1", draft))
                    .assertClientError(HttpStatusCode.Conflict, "version_conflict")
                requestAs(guestImage, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")

                val publish = obj("expectedVersion" to "2")
                val result =
                    coroutineScope {
                        val first = async { ok("$staff/publish", SECOND_MANAGER, publish, key = publishKey) }
                        val second = async { ok("$staff/publish", SECOND_MANAGER, publish, key = publishKey) }
                        first.await() to second.await()
                    }
                assertEquals(result.first, result.second)
                assertEquals("2", result.first.string("publishedVersion"))
                val home = ok("/api/guest-cabinet?club=${f.club}", CABINET_GUEST)
                assertEquals(
                    "Пример",
                    home
                        .getValue("media")
                        .jsonObject
                        .getValue("logo")
                        .jsonObject
                        .string("alt"),
                )
                val visible =
                    client.get(guestImage) {
                        header("X-Telegram-Init-Data", signed(CABINET_GUEST))
                        header(HttpHeaders.IfNoneMatch, "*")
                    }
                assertEquals(HttpStatusCode.OK, visible.status)
                assertEquals("no-store", visible.headers[HttpHeaders.CacheControl])
                assertEquals("nosniff", visible.headers["X-Content-Type-Options"])
                assertNull(visible.headers[HttpHeaders.ETag])
                assertContentEquals(sanitized, visible.bodyAsBytes())
                assertEquals(
                    HttpStatusCode.Unauthorized,
                    client.get("$guestImage?initData=${signed(CABINET_GUEST)}").status,
                )
                requestAs("/api/guest-cabinet/clubs/${f.other}/showcase/0/$asset/full", CABINET_GUEST)
                    .assertClientError(HttpStatusCode.NotFound, "not_found")

                ok("$staff/draft", SECOND_MANAGER, draftCommand("2", config()))
                requestAs("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to "3"), key = publishKey)
                    .assertClientError(HttpStatusCode.Conflict, "idempotency_conflict")
                ok("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to "3"))
                ok("$staff/publish", SECOND_MANAGER, publish, key = publishKey)
                requestAs(guestImage, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")

                val proof = signed(SECOND_MANAGER, Instant.now().minusSeconds(45))
                val issued = client.get(staff) { header("X-Telegram-Init-Data", proof) }
                val cookie = assertNotNull(issued.headers[HttpHeaders.SetCookie]).substringBefore(';')
                assertEquals(
                    HttpStatusCode.NoContent,
                    client
                        .delete("$C/work-session") {
                            header("X-Telegram-Init-Data", proof)
                            header(HttpHeaders.Cookie, cookie)
                        }.status,
                )
                assertEquals(
                    HttpStatusCode.Unauthorized,
                    client
                        .post("$staff/publish") {
                            header("X-Telegram-Init-Data", proof)
                            header(HttpHeaders.Cookie, cookie)
                            header("Idempotency-Key", publishKey)
                            header(HttpHeaders.ContentType, "application/json")
                            setBody(publish.toString())
                        }.status,
                )
            }
        }

    @Test
    fun `night copy and poster are scoped to the canonical night and do not create booking data`() =
        database { source ->
            val f = prepare(source)
            val staff = "$C/clubs/${f.club}/showcase/nights/${f.night}"
            val guest = "/api/guest-cabinet/clubs/${f.club}"
            withGuestApp(source, f, showcase = true) {
                val uploaded = upload("$staff/upload", png()).okBody()
                val asset = uploaded.string("assetId")
                val full = "$guest/showcase/${f.night}/$asset/full"
                val scope = "$C/clubs/${f.club}/showcase"
                requestAs(
                    "$scope/assets/$asset/full",
                    SECOND_MANAGER,
                ).assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs("$C/clubs/${f.other}/showcase/nights/${f.night}", SECOND_MANAGER)
                    .assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs(staff, THIRD_MANAGER).assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs("$scope/draft", SECOND_MANAGER, draftCommand("1", config("cover" to reference(asset))))
                    .assertClientError(HttpStatusCode.NotFound, "not_found")
                val draft =
                    config(
                        "poster" to reference(asset),
                        "title" to JsonPrimitive("Экспозиция"),
                        "description" to JsonPrimitive("Фотографии и музыка"),
                    )
                val saved = ok("$staff/draft", SECOND_MANAGER, draftCommand("1", draft))
                val before = ok("$guest/nights/${f.night}", CABINET_GUEST).getValue("night").jsonObject
                assertFalse(before.containsKey("poster"))
                requestAs(full, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                ok("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to saved.string("version")))
                val after = ok("$guest/nights/${f.night}", CABINET_GUEST).getValue("night").jsonObject
                assertEquals(f.night, after.string("id"))
                assertEquals(before.string("startsAt"), after.string("startsAt"))
                assertEquals("Экспозиция", after.string("title"))
                assertEquals("Фотографии и музыка", after.string("description"))
                val home = ok("/api/guest-cabinet?club=${f.club}", CABINET_GUEST)
                val listed =
                    home
                        .getValue("nights")
                        .jsonArray
                        .first { it.jsonObject.string("id") == f.night }
                        .jsonObject
                assertEquals(after.getValue("poster"), listed.getValue("poster"))
                assertEquals(HttpStatusCode.OK, requestAs(full, CABINET_GUEST).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM bookings WHERE club_id=${f.club}"))
                source.connection.use { connection ->
                    connection.createStatement().use { statement ->
                        statement.executeUpdate(
                            "UPDATE club_operational_nights SET status='CANCELLED' WHERE id=${f.night}",
                        )
                    }
                }
                requestAs(full, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                assertEquals(HttpStatusCode.OK, requestAs("$staff/assets/$asset/full", SECOND_MANAGER).status)
                val archive = ok("$scope/archive", SECOND_MANAGER).getValue("nights").jsonArray
                assertEquals(f.night, archive.single().jsonObject.string("id"))
                requestAs("$scope/archive", THIRD_MANAGER).assertClientError(HttpStatusCode.NotFound, "not_found")
                source.connection.use { connection ->
                    connection.createStatement().use { statement ->
                        statement.executeUpdate(
                            "UPDATE guest_showcase_assets SET created_at='2025-01-01T00:00:00Z' WHERE asset_id='$asset'",
                        )
                    }
                }
                val cleared = ok("$staff/draft", SECOND_MANAGER, draftCommand(saved.string("version"), config()))
                assertEquals(HttpStatusCode.OK, requestAs("$staff/assets/$asset/full", SECOND_MANAGER).status)
                ok("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to cleared.string("version")))
                requestAs(
                    "$staff/assets/$asset/full",
                    SECOND_MANAGER,
                ).assertClientError(HttpStatusCode.NotFound, "not_found")
                assertTrue(ok("$scope/archive", SECOND_MANAGER).getValue("nights").jsonArray.isEmpty())
            }
        }

    @Test
    fun `upload rejects unsupported mislabeled oversized and foreign input before storage`() =
        database { source ->
            val f = prepare(source)
            withGuestApp(source, f, showcase = true) {
                val path = "$C/clubs/${f.club}/showcase/upload"
                upload(
                    path,
                    png(),
                    type = "image/webp",
                ).assertClientError(HttpStatusCode.UnsupportedMediaType, "unsupported_media_type")
                upload(
                    path,
                    png(),
                    type = "image/jpeg",
                ).assertClientError(HttpStatusCode.BadRequest, "invalid_showcase_image")
                upload(
                    path,
                    byteArrayOf(1, 2, 3),
                ).assertClientError(HttpStatusCode.BadRequest, "invalid_showcase_image")
                upload(path, ByteArray(SHOWCASE_SOURCE_BYTES.toInt() + 1))
                    .assertClientError(HttpStatusCode.PayloadTooLarge, "payload_too_large")
                upload(path, png(), user = THIRD_MANAGER).assertClientError(HttpStatusCode.NotFound, "not_found")
                upload(path, jpeg(4_001, 4_000), type = "image/jpeg")
                    .assertClientError(HttpStatusCode.BadRequest, "invalid_showcase_image")
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM guest_showcase_assets"))
                val uploaded = upload(path, jpeg(12, 8), type = "image/jpeg").okBody()
                val image =
                    requestAs(
                        path.removeSuffix("/upload") + "/assets/" + uploaded.string("assetId") + "/full",
                        SECOND_MANAGER,
                    )
                assertEquals("image/jpeg", image.headers[HttpHeaders.ContentType])
                assertEquals(12, ImageIO.read(image.bodyAsBytes().inputStream()).width)
            }
        }

    private suspend fun ApplicationTestBuilder.upload(
        path: String,
        bytes: ByteArray,
        user: Long = SECOND_MANAGER,
        type: String = "image/png",
        key: String = UUID.randomUUID().toString(),
    ): HttpResponse =
        client.post(path) {
            header("X-Telegram-Init-Data", signed(user))
            header("Idempotency-Key", key)
            setBody(
                MultiPartFormDataContent(
                    formData {
                        append(
                            "file",
                            bytes,
                            Headers.build {
                                append(HttpHeaders.ContentType, type)
                                append(HttpHeaders.ContentDisposition, "filename=showcase.png")
                            },
                        )
                    },
                ),
            )
        }

    private fun reference(id: String) = obj("assetId" to id, "alt" to "Пример")

    private fun config(vararg fields: Pair<String, kotlinx.serialization.json.JsonElement>) = JsonObject(mapOf(*fields))

    private fun draftCommand(
        version: String,
        draft: JsonObject,
    ) = JsonObject(obj("expectedVersion" to version) + ("draft" to draft))

    private suspend fun HttpResponse.okBody(): JsonObject {
        val body = bodyAsText()
        assertEquals(HttpStatusCode.OK, status, body)
        return Json.parseToJsonElement(body).jsonObject
    }

    private fun jpeg(
        width: Int,
        height: Int,
    ): ByteArray {
        val output = ByteArrayOutputStream()
        val image = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        assertTrue(ImageIO.write(image, "jpeg", output))
        return output.toByteArray()
    }

    private fun png(color: Color = Color.GREEN): ByteArray {
        val picture = BufferedImage(8, 8, BufferedImage.TYPE_INT_ARGB)
        picture.setRGB(1, 1, color.rgb)
        val output = ByteArrayOutputStream()
        assertTrue(ImageIO.write(picture, "png", output))
        return output.toByteArray() + ORIGINAL_PAYLOAD.encodeToByteArray()
    }

    private companion object {
        const val ORIGINAL_PAYLOAD = "untrusted appended source metadata"
    }
}

@Tag("it")
class ShowcaseRoutesPostgresIT : ShowcaseRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
