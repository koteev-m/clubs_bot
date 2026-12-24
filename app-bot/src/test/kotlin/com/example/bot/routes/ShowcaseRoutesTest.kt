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
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.sql.Connection
import java.time.Instant
import java.time.OffsetDateTime
import java.util.UUID
import javax.imageio.ImageIO
import javax.sql.DataSource
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

open class ShowcaseRoutesTest : ShowcaseUploadsFixture() {
    @Test
    fun `dated photo report publishes an isolated snapshot and stays independent of operations`() =
        database { source ->
            val f = prepare(source)
            val staff = "$C/clubs/${f.club}/photo-reports"
            val guest = "/api/guest-cabinet/clubs/${f.club}/photo-reports"
            val before =
                listOf("club_operational_nights", "shift_reports", "bookings").map {
                    source.scalar("SELECT count(*) FROM $it")
                }
            val reportKey = UUID.randomUUID().toString()
            val photoKey = UUID.randomUUID().toString()
            val nextPhotoKey = UUID.randomUUID().toString()
            withGuestApp(source, f, showcase = true, guestTime = Instant.now().plusSeconds(30)) {
                requestAs(staff, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs(
                    "$C/clubs/${f.other}/photo-reports",
                    SECOND_MANAGER,
                ).assertClientError(HttpStatusCode.NotFound, "not_found")
                val blank = ok("$staff/create", SECOND_MANAGER, obj(), key = reportKey)
                assertEquals(JsonObject(emptyMap()), blank["draft"])
                assertEquals(blank, ok("$staff/create", SECOND_MANAGER, obj(), key = reportKey))
                val album = "$staff/$reportKey"
                assertEquals(blank, ok(album, SECOND_MANAGER))
                val guestAlbum = "$guest/$reportKey"
                requestAs(guestAlbum, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                val first = upload("$album/upload", png(), key = photoKey).okBody()
                assertEquals(first, upload("$album/upload", png(), key = photoKey).okBody())
                upload("$album/upload", png(Color.BLUE), key = photoKey)
                    .assertClientError(HttpStatusCode.Conflict, "idempotency_conflict")
                upload("$album/upload", png(Color.BLUE), key = nextPhotoKey).okBody()
                assertEquals(photoKey, first.string("id"))
                val image = "$guestAlbum/assets/$photoKey/full"
                requestAs(image, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                val date = "2025-01-02"

                fun draft(vararg photos: String) =
                    JsonObject(
                        obj("title" to "После полуночи", "eventDate" to date, "cover" to photos.first()) +
                            ("photos" to JsonArray(photos.map(::JsonPrimitive))),
                    )

                fun save(
                    version: String,
                    config: JsonObject,
                ) = JsonObject(obj("version" to version) + ("draft" to config))

                fun publication(
                    version: String,
                    visible: Boolean,
                ) = JsonObject(obj("version" to version) + ("visible" to JsonPrimitive(visible)))
                val saved = ok("$album/draft", SECOND_MANAGER, save("1", draft(photoKey, nextPhotoKey)))
                assertEquals("2", saved.string("version"))
                val publishKey = UUID.randomUUID().toString()
                val published = ok("$album/publication", SECOND_MANAGER, publication("2", true), key = publishKey)
                assertEquals(
                    published,
                    ok("$album/publication", SECOND_MANAGER, publication("2", true), key = publishKey),
                )
                assertEquals(
                    date,
                    ok(
                        "$guest?recent=1",
                        CABINET_GUEST,
                    ).getValue("items").jsonArray.single().jsonObject.string("eventDate"),
                )
                assertEquals(2, ok(guestAlbum, CABINET_GUEST).getValue("photos").jsonArray.size)
                val publicImage = requestAs(image, CABINET_GUEST)
                assertEquals(HttpStatusCode.OK, publicImage.status)
                assertEquals("no-store", publicImage.headers[HttpHeaders.CacheControl])
                assertEquals("image/jpeg", publicImage.headers[HttpHeaders.ContentType])
                assertFalse(publicImage.bodyAsBytes().decodeToString().contains(ORIGINAL_PAYLOAD))
                requestAs(image.replace("/clubs/${f.club}/", "/clubs/${f.other}/"), CABINET_GUEST)
                    .assertClientError(HttpStatusCode.NotFound, "not_found")
                val edited = ok("$album/draft", SECOND_MANAGER, save("3", draft(nextPhotoKey)))
                assertEquals("4", edited.string("version"))
                assertEquals(HttpStatusCode.OK, requestAs(image, CABINET_GUEST).status)
                ok("$album/publication", SECOND_MANAGER, publication("4", true), key = UUID.randomUUID().toString())
                requestAs(image, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                ok("$album/publication", SECOND_MANAGER, publication("5", false), key = UUID.randomUUID().toString())
                requestAs(guestAlbum, CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                assertTrue(ok(guest, CABINET_GUEST).getValue("items").jsonArray.isEmpty())
                assertEquals(
                    before,
                    listOf("club_operational_nights", "shift_reports", "bookings").map {
                        source.scalar("SELECT count(*) FROM $it")
                    },
                )
            }
        }

    @Test
    fun `a full publication receipt ledger still permits hiding an album`() =
        database { source ->
            val fixture = prepare(source)
            val staff = photoReportPath(fixture.club)
            withGuestApp(source, fixture, showcase = true, guestTime = Instant.now().plusSeconds(30)) {
                val (album, id) = createAlbum(staff, SECOND_MANAGER)
                val photo = upload("$album/upload", png()).okBody().string("id")
                ok("$album/draft", SECOND_MANAGER, reportDraft("1", photo))
                ok("$album/publication", SECOND_MANAGER, reportPublication("2", true))
                val guestPath = "/api/guest-cabinet/clubs/${fixture.club}/photo-reports/$id"
                assertEquals(HttpStatusCode.OK, requestAs("$guestPath/assets/$photo/full", CABINET_GUEST).status)

                val oldestKey = UUID.randomUUID().toString()
                seedPhotoReportReceipts(source, fixture.club.toLong(), id, oldestKey)
                val hideKey = UUID.randomUUID().toString()
                val hide = reportPublication("3", false)
                val hidden = ok("$album/publication", SECOND_MANAGER, hide, key = hideKey)
                assertEquals("4", hidden.string("version"))
                assertEquals(hidden, ok("$album/publication", SECOND_MANAGER, hide, key = hideKey))
                requestAs("$guestPath/assets/$photo/full", CABINET_GUEST)
                    .assertClientError(HttpStatusCode.NotFound, "not_found")
                assertEquals(
                    "512",
                    source.scalar(
                        "SELECT COUNT(*) FROM guest_photo_report_commands " +
                            "WHERE club_id=${fixture.club} AND report_id='$id'",
                    ),
                )
                assertEquals(
                    "0",
                    source.scalar("SELECT COUNT(*) FROM guest_photo_report_commands WHERE command_key='$oldestKey'"),
                )
            }
        }

    protected fun checkConcurrentPhotoReportQuota() =
        database { source ->
            val first = prepare(source)
            val second = prepare(source, customer = SECOND_REPORT_OWNER, eventId = 8901)
            withApp(source) {
                claim(
                    invite("$C/clubs/${second.club}/managers", SECOND_REPORT_OWNER, "CLUB_MANAGER"),
                    SECOND_REPORT_EDITOR,
                )
                claim(invite("$C/clubs/${first.other}/managers", RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
            }
            val testName = "photo-report-quota-${UUID.randomUUID()}"
            val repeatableReadPool = repeatableReadSource(source, testName)
            withGuestApp(repeatableReadPool, first, showcase = true, guestTime = Instant.now().plusSeconds(30)) {
                val (firstAlbum, _) = createAlbum(photoReportPath(first.club), SECOND_MANAGER)
                val (secondAlbum, _) = createAlbum(photoReportPath(second.club), SECOND_REPORT_EDITOR)
                val (inactiveAlbum, _) = createAlbum(photoReportPath(first.other), SECOND_MANAGER)
                val image = png()
                val retained = upload("$inactiveAlbum/upload", image).okBody().string("id")
                val retainedDraft = upload("$inactiveAlbum/upload", image).okBody().string("id")
                val orphan = upload("$inactiveAlbum/upload", image).okBody().string("id")
                ok("$inactiveAlbum/draft", SECOND_MANAGER, reportDraft("1", retained))
                ok("$inactiveAlbum/publication", SECOND_MANAGER, reportPublication("2", true))
                ok("$inactiveAlbum/draft", SECOND_MANAGER, reportDraft("3", retainedDraft))
                val imageBytes =
                    source.scalar("SELECT size_bytes FROM guest_photo_report_assets WHERE photo_id='$orphan'").toLong()
                val globalQuota = (System.getenv("PHOTO_REPORT_TOTAL_MIB")?.toLong() ?: 4096L) * 1024L * 1024L
                seedGlobalPhotoReportUsage(source, retained, retainedDraft, orphan, globalQuota - 2 * imageBytes)

                val results =
                    coroutineScope {
                        source.connection.use { blocker ->
                            blocker.autoCommit = false
                            blocker.createStatement().use { statement ->
                                statement.execute("SELECT id FROM guest_photo_report_quota_lock WHERE id=1 FOR UPDATE")
                            }
                            val firstUpload = async { upload("$firstAlbum/upload", image) }
                            val secondUpload =
                                async { upload("$secondAlbum/upload", image, user = SECOND_REPORT_EDITOR) }
                            try {
                                awaitQuotaWriters(source, testName)
                            } finally {
                                blocker.rollback()
                            }
                            listOf(firstUpload.await(), secondUpload.await())
                        }
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), results.map { it.status }.toSet())
                results
                    .single { it.status == HttpStatusCode.Conflict }
                    .assertClientError(HttpStatusCode.Conflict, "photo_report_quota_exceeded")
                assertEquals(
                    globalQuota.toString(),
                    source.scalar("SELECT SUM(size_bytes) FROM guest_photo_report_assets"),
                )
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM guest_photo_report_assets"))
                assertEquals("0", source.photoReportAssetCount(orphan))
                assertEquals("1", source.photoReportAssetCount(retained))
                assertEquals("1", source.photoReportAssetCount(retainedDraft))
            }
        }

    private fun photoReportPath(club: String): String = "$C/clubs/$club/photo-reports"

    private fun DataSource.photoReportAssetCount(id: String): String =
        scalar("SELECT COUNT(*) FROM guest_photo_report_assets WHERE photo_id='$id'")

    private fun seedPhotoReportReceipts(
        source: DataSource,
        club: Long,
        report: String,
        oldestKey: String,
    ) {
        val oldest = OffsetDateTime.now().minusMinutes(2)
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "INSERT INTO guest_photo_report_commands (club_id,report_id,command_key,intent,created_at) " +
                        "VALUES (?,?,?,?,?)",
                ).use { statement ->
                    repeat(511) { index ->
                        statement.setLong(1, club)
                        statement.setString(2, report)
                        statement.setString(3, if (index == 0) oldestKey else UUID.randomUUID().toString())
                        statement.setString(4, "1:true")
                        statement.setObject(5, oldest.plusSeconds(if (index == 0) 0L else 1L))
                        statement.addBatch()
                    }
                    statement.executeBatch()
                }
        }
    }

    private fun repeatableReadSource(
        source: DataSource,
        testName: String,
    ): DataSource =
        object : DataSource by source {
            override fun getConnection(): Connection =
                source.connection.apply {
                    transactionIsolation = Connection.TRANSACTION_REPEATABLE_READ
                    setClientInfo("ApplicationName", testName)
                }
        }

    private fun seedGlobalPhotoReportUsage(
        source: DataSource,
        retained: String,
        retainedDraft: String,
        orphan: String,
        retainedBytes: Long,
    ) {
        // Model quota accounting near the global limit without allocating GiB in the test database.
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "UPDATE guest_photo_report_assets SET created_at = CURRENT_TIMESTAMP - INTERVAL '2 days' " +
                        "WHERE photo_id IN (?,?,?)",
                ).use { statement ->
                    statement.setString(1, retained)
                    statement.setString(2, retainedDraft)
                    statement.setString(3, orphan)
                    assertEquals(3, statement.executeUpdate())
                }
            connection
                .prepareStatement(
                    "UPDATE guest_photo_report_assets SET size_bytes=? WHERE photo_id=?",
                ).use { statement ->
                    statement.setLong(1, retainedBytes)
                    statement.setString(2, retained)
                    assertEquals(1, statement.executeUpdate())
                }
        }
    }

    private suspend fun awaitQuotaWriters(
        source: DataSource,
        testName: String,
    ) {
        withTimeout(10_000) {
            while (true) {
                val waiting =
                    source.scalar(
                        "SELECT COUNT(*) FROM pg_stat_activity " +
                            "WHERE application_name='$testName' AND wait_event_type='Lock' " +
                            "AND query LIKE 'SELECT id FROM guest_photo_report_quota_lock%'",
                    )
                if (waiting == "2") break
                delay(10)
            }
        }
    }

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
                val draft = config("logo" to reference(asset), "logoPresentation" to JsonPrimitive("WORDMARK"))
                val saved = ok("$staff/draft", SECOND_MANAGER, draftCommand("1", draft))
                assertEquals("2", saved.string("version"))
                val reloaded = ok(staff, SECOND_MANAGER).getValue("draft").jsonObject
                assertEquals("WORDMARK", reloaded.string("logoPresentation"))
                val legacy = ok("$staff/draft", SECOND_MANAGER, draftCommand("2", config("logo" to reference(asset))))
                assertEquals(saved, legacy)
                assertNull(ok("/api/guest-cabinet?club=${f.club}", CABINET_GUEST)["media"])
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
                assertEquals("WORDMARK", home.getValue("media").jsonObject.string("logoPresentation"))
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

                ok(
                    "$staff/draft",
                    SECOND_MANAGER,
                    draftCommand("2", config("logoPresentation" to JsonPrimitive("MARK_AND_NAME"))),
                )
                requestAs("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to "3"), key = publishKey)
                    .assertClientError(HttpStatusCode.Conflict, "idempotency_conflict")
                ok("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to "3"))
                val defaultHome = ok("/api/guest-cabinet?club=${f.club}", CABINET_GUEST)
                assertNull(defaultHome.getValue("media").jsonObject["logoPresentation"])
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
    fun `permanent gallery keeps eight ordered photos and rejects the ninth`() =
        database { source ->
            val f = prepare(source)
            val staff = "$C/clubs/${f.club}/showcase"
            withGuestApp(source, f, showcase = true) {
                val ids = List(9) { upload("$staff/upload", png()).okBody().string("assetId") }

                fun gallery(count: Int) = config("photos" to JsonArray(ids.take(count).map(::reference)))

                val saved = ok("$staff/draft", SECOND_MANAGER, draftCommand("1", gallery(8)))
                assertEquals("2", saved.string("version"))
                requestAs("$staff/draft", SECOND_MANAGER, draftCommand("2", gallery(9)))
                    .assertClientError(HttpStatusCode.BadRequest, "validation_error")
                val reloaded = ok(staff, SECOND_MANAGER).getValue("draft").jsonObject
                assertEquals(ids.take(8), reloaded.getValue("photos").jsonArray.map { it.jsonObject.string("assetId") })
                ok("$staff/publish", SECOND_MANAGER, obj("expectedVersion" to "2"))
                val media = ok("/api/guest-cabinet?club=${f.club}", CABINET_GUEST).getValue("media").jsonObject
                val publishedPhotos = media.getValue("photos").jsonArray
                val previews =
                    publishedPhotos.map { photo ->
                        val preview = photo.jsonObject.getValue("preview")
                        preview.jsonObject.string("url")
                    }
                assertEquals(ids.take(8).map { "/api/guest-cabinet/clubs/${f.club}/showcase/0/$it/preview" }, previews)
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

    private fun jpeg(
        width: Int,
        height: Int,
    ): ByteArray {
        val output = ByteArrayOutputStream()
        val image = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        assertTrue(ImageIO.write(image, "jpeg", output))
        return output.toByteArray()
    }

    private companion object {
        const val SECOND_REPORT_OWNER = 998207L
        const val SECOND_REPORT_EDITOR = 998208L
    }
}

@Tag("it")
class ShowcaseRoutesPostgresIT : ShowcaseRoutesTest() {
    @Test
    fun `concurrent clubs honor global usage and reclaim only expired orphans`() = checkConcurrentPhotoReportQuota()

    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}

private const val ORIGINAL_PAYLOAD = "untrusted appended source metadata"

open class ShowcaseUploadsFixture : GuestCabinetRoutesFixture() {
    protected fun reference(id: String) = obj("assetId" to id, "alt" to "Пример")

    protected fun config(vararg fields: Pair<String, kotlinx.serialization.json.JsonElement>) =
        JsonObject(mapOf(*fields))

    protected fun draftCommand(
        version: String,
        draft: JsonObject,
    ) = JsonObject(obj("expectedVersion" to version) + ("draft" to draft))

    protected suspend fun ApplicationTestBuilder.createAlbum(
        path: String,
        actor: Long,
    ): Pair<String, String> {
        val id = UUID.randomUUID().toString()
        ok("$path/create", actor, obj(), key = id)
        return "$path/$id" to id
    }

    protected fun reportDraft(
        version: String,
        photo: String,
    ): JsonObject {
        val draft =
            JsonObject(
                obj("title" to "Synthetic album", "eventDate" to "2025-01-02", "cover" to photo) +
                    ("photos" to JsonArray(listOf(JsonPrimitive(photo)))),
            )
        return JsonObject(obj("version" to version) + ("draft" to draft))
    }

    protected fun reportPublication(
        version: String,
        visible: Boolean,
    ): JsonObject = JsonObject(obj("version" to version) + ("visible" to JsonPrimitive(visible)))

    protected suspend fun ApplicationTestBuilder.upload(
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

    protected suspend fun HttpResponse.okBody(): JsonObject {
        val body = bodyAsText()
        assertEquals(HttpStatusCode.OK, status, body)
        return Json.parseToJsonElement(body).jsonObject
    }

    protected fun png(color: Color = Color.GREEN): ByteArray {
        val picture = BufferedImage(8, 8, BufferedImage.TYPE_INT_ARGB)
        picture.setRGB(1, 1, color.rgb)
        val output = ByteArrayOutputStream()
        assertTrue(ImageIO.write(picture, "png", output))
        return output.toByteArray() + ORIGINAL_PAYLOAD.encodeToByteArray()
    }
}

open class DelegatedPhotoReportRoutesTest : ShowcaseUploadsFixture() {
    @Test
    fun `content editor can save the club and poster without desk or schedule rights and revocation fences replay`() =
        database { source ->
            val f = prepare(source)
            val base = "$C/clubs/${f.club}"
            val roster = "$base/managers"
            withGuestApp(source, f, showcase = true) {
                suspend fun edit(enabled: Boolean) {
                    val state = ok(roster, SECOND_MANAGER)
                    val floor =
                        state
                            .getValue("assignments")
                            .jsonArray
                            .single()
                            .jsonObject
                    val fields =
                        obj(
                            "action" to "access_set",
                            "assignmentId" to floor.string("id"),
                            "expectedAssignmentVersion" to floor.string("version"),
                            "expectedVersion" to state.string("version"),
                        )
                    val changes =
                        floor.getValue("accessOptions").jsonArray.map { it.jsonObject }.mapNotNull { option ->
                            val code = option.string("permission")
                            val value =
                                enabled && code in listOf("client.club.showcase.write", "client.club.posters.write")
                            if (option["enabled"] == JsonPrimitive(value)) {
                                null
                            } else {
                                JsonObject(obj("permission" to code) + ("enabled" to JsonPrimitive(value)))
                            }
                        }
                    ok(
                        roster,
                        SECOND_MANAGER,
                        JsonObject(
                            fields +
                                mapOf(
                                    "confirmed" to JsonPrimitive(true),
                                    "changes" to JsonArray(changes),
                                ),
                        ),
                    )
                }
                edit(true)
                val club = "$base/showcase"
                val night = "$club/nights/${f.night}"
                val key = UUID.randomUUID().toString()
                val profile = ok("$base/profile", THIRD_MANAGER)
                assertFalse(JsonPrimitive("client.club.profile.write") in profile["permissions"]!!.jsonArray)
                assertEquals(JsonPrimitive(false), ok("$base/calendar", THIRD_MANAGER)["canWrite"])
                requestAs("$base/operations", THIRD_MANAGER).assertClientError(HttpStatusCode.NotFound, "not_found")
                ok(
                    "$club/draft",
                    THIRD_MANAGER,
                    draftCommand(
                        "1",
                        config(
                            "logoPresentation" to JsonPrimitive("MARK_AND_NAME"),
                        ),
                    ),
                )
                val poster = upload("$night/upload", png(), user = THIRD_MANAGER).okBody().string("assetId")
                val draft =
                    draftCommand(
                        "1",
                        config(
                            "poster" to reference(poster),
                            "title" to JsonPrimitive("Вечеринка"),
                        ),
                    )
                val saved = ok("$night/draft", THIRD_MANAGER, draft, key = key)
                val publish = obj("expectedVersion" to saved.string("version"))
                val command = UUID.randomUUID().toString()
                ok("$night/publish", THIRD_MANAGER, publish, key = command)
                edit(false)
                requestAs("$night/publish", THIRD_MANAGER, publish, key = command)
                    .assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs(club, THIRD_MANAGER).assertClientError(HttpStatusCode.NotFound, "not_found")
            }
        }

    @Test
    fun `delegated photo preparation uploads images while separate publication exposes only a saved album`() =
        database { source ->
            val fixture = prepare(source)
            withGuestApp(source, fixture, showcase = true, guestTime = Instant.now().plusSeconds(30)) {
                val staff = "$C/clubs/${fixture.club}/photo-reports"
                val roster = "$C/clubs/${fixture.club}/managers"
                val guest = "/api/guest-cabinet/clubs/${fixture.club}/photo-reports"

                suspend fun grant(code: String) {
                    val state = ok(roster, SECOND_MANAGER)
                    val floor =
                        state["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                            it.string("role") == "FLOOR_MANAGER"
                        }
                    val fields =
                        obj(
                            "action" to "access_set",
                            "assignmentId" to floor.string("id"),
                            "expectedVersion" to state.string("version"),
                            "expectedAssignmentVersion" to floor.string("version"),
                        )
                    val change = JsonObject(obj("permission" to code) + ("enabled" to JsonPrimitive(true)))
                    val command =
                        JsonObject(
                            fields + mapOf("confirmed" to JsonPrimitive(true), "changes" to JsonArray(listOf(change))),
                        )
                    ok(roster, SECOND_MANAGER, command)
                }
                grant("photo.reports.prepare")
                val (album, id) = createAlbum(staff, THIRD_MANAGER)
                val photo = upload("$album/upload", png(), user = THIRD_MANAGER).okBody().string("id")
                ok("$album/draft", THIRD_MANAGER, reportDraft("1", photo))
                requestAs("$album/publication", THIRD_MANAGER, reportPublication("2", true))
                    .assertClientError(HttpStatusCode.NotFound, "not_found")
                requestAs("$guest/$id", CABINET_GUEST).assertClientError(HttpStatusCode.NotFound, "not_found")
                grant("photo.reports.publish")
                ok("$album/publication", THIRD_MANAGER, reportPublication("2", true))
                assertEquals(HttpStatusCode.OK, requestAs("$guest/$id/assets/$photo/full", CABINET_GUEST).status)
                val data = ok("$C/clubs/${fixture.club}/profile", THIRD_MANAGER)
                assertFalse(JsonPrimitive("client.club.profile.write") in data["permissions"]!!.jsonArray)
            }
        }
}

@Tag("it")
class DelegatedPhotoReportRoutesPostgresIT : DelegatedPhotoReportRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
