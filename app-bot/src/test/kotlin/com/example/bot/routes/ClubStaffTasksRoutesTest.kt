package com.example.bot.routes

import io.ktor.client.call.body
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.awt.Color
import java.awt.Font
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path
import java.time.Clock
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.UUID
import javax.imageio.ImageIO
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class ClubStaffTasksRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `populated V109 upgrades in order to V114 without issuing rights and repeats empty`() =
        databaseAt("109") { source ->
            val dialect =
                if (source.connection.use { it.metaData.databaseProductName } ==
                    "PostgreSQL"
                ) {
                    "postgresql"
                } else {
                    "h2"
                }
            lateinit var club: String
            withApp(source) { club = staff(source).first }
            seedPlaylistRelease(source, club)
            val before = migrationCounts(source)
            for (version in listOf("110", "111", "112", "113", "114", "115", "116", "117", "118", "119", "120")) {
                assertEquals(1, migrateBookingRulesFixture(source, dialect, version))
                assertEquals(
                    version,
                    source.scalar("SELECT version FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 1"),
                )
            }
            assertEquals(before, migrationCounts(source))
            assertEquals("0", source.scalar("SELECT count(*) FROM club_music_playlists"))
            assertEquals("0", source.scalar("SELECT count(*) FROM club_staff_tasks"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            withApp(source) {
                val permissions = ok("$C/clubs/$club/profile", FOREIGN).guestProgramPermissions()
                assertFalse(JsonPrimitive(PLAYLIST_PREPARE) in permissions)
                assertFalse(JsonPrimitive(PLAYLIST_PUBLISH) in permissions)
                assertEquals("PENDING", state(newTask(root(club), source), FOREIGN).string("status"))
            }
        }

    @Test
    fun `content access and assigned work have independent lifecycles for the same employee`() =
        database { source ->
            lateinit var clubs: Pair<String, String>
            withApp(source) { clubs = staff(source) }
            val (club, other) = clubs
            seedPlaylistRelease(source, club)
            val now = Instant.now()
            val fixture = Fixture(club, other, "", "", now, now, "")
            withGuestApp(source, fixture, guestTime = now.plusSeconds(30), musicClock = Clock.systemUTC()) {
                val roster = "$C/clubs/$club/managers"
                val playlist = prepareAndPublishPlaylist(club, other, roster)
                val path = newTask(root(club), source)
                assertEquals("PENDING", state(path, FOREIGN).string("status"))
                ok(path, FOREIGN, action("accept", "1"))
                val grantsOff =
                    contentAccess(ok(roster, THIRD_MANAGER), PLAYLIST_PREPARE to false, PLAYLIST_PUBLISH to false)
                ok(roster, THIRD_MANAGER, grantsOff)
                val permissions = ok("$C/clubs/$club/profile", FOREIGN).guestProgramPermissions()
                assertFalse(JsonPrimitive(PLAYLIST_PREPARE) in permissions)
                assertEquals(HttpStatusCode.NotFound, requestAs(playlist, FOREIGN).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$playlist/publication", FOREIGN, publication("2", false)).status,
                )
                assertEquals("IN_PROGRESS", state(path, FOREIGN).string("status"))
                val asset = submitJointTask(path)

                val grantsOn = contentAccess(ok(roster, THIRD_MANAGER), PLAYLIST_PREPARE to true)
                ok(roster, THIRD_MANAGER, grantsOn)
                ok(playlist, FOREIGN)
                val current = ok(roster, THIRD_MANAGER)
                ok(roster, THIRD_MANAGER, revokeSource(current, floorAssignment(current), "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs(playlist, FOREIGN).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(asset, FOREIGN).status)
                assertEquals(HttpStatusCode.OK, requestAs(asset, THIRD_MANAGER).status)
                assertEquals("COMPLETED", state(path, THIRD_MANAGER).string("status"))
            }
        }

    private suspend fun ApplicationTestBuilder.prepareAndPublishPlaylist(
        club: String,
        other: String,
        roster: String,
    ): String {
        val playlists = "$C/clubs/$club/music-playlists"
        val body =
            JsonObject(
                obj("title" to "Клубная подборка") +
                    ("releaseIds" to JsonArray(listOf(JsonPrimitive(RELEASE)))),
            )
        val profile = "$C/clubs/$club/profile"
        assertEquals(HttpStatusCode.NotFound, requestAs(playlists, FOREIGN, body).status)
        val prepared = ok(roster, THIRD_MANAGER, contentAccess(ok(roster, THIRD_MANAGER), PLAYLIST_PREPARE to true))
        val staffProfile = ok(profile, FOREIGN)
        assertTrue(JsonPrimitive(PLAYLIST_PREPARE) in staffProfile.guestProgramPermissions())
        assertFalse(JsonPrimitive(PLAYLIST_PUBLISH) in staffProfile.guestProgramPermissions())
        val permissions = staffProfile.getValue("permissions").jsonArray
        assertFalse(JsonPrimitive("client.club.profile.write") in permissions)
        assertFalse(JsonPrimitive("client.club.finance.write") in permissions)
        assertFalse(JsonPrimitive("client.staff.assign.club_manager") in permissions)
        assertEquals(HttpStatusCode.NotFound, requestAs("$C/clubs/$other/music-playlists", FOREIGN, body).status)
        val id = ok(playlists, FOREIGN, body).string("id")
        val playlist = "$playlists/$id"
        assertEquals(
            HttpStatusCode.NotFound,
            requestAs("$playlist/publication", FOREIGN, publication("1", true)).status,
        )
        val guest = "/api/guest-club-music/$club/playlists/$id"
        assertEquals(HttpStatusCode.NotFound, requestAs(guest, CABINET_GUEST).status)
        ok(roster, THIRD_MANAGER, contentAccess(prepared, PLAYLIST_PUBLISH to true))
        ok("$playlist/publication", FOREIGN, publication("1", true))
        assertEquals(RELEASE, ok(guest, CABINET_GUEST).items("items").single().string("id"))
        return playlist
    }

    private suspend fun ApplicationTestBuilder.submitJointTask(path: String): String {
        ok(path, FOREIGN, submission("2"))
        assertEquals("REVIEW", state(path, THIRD_MANAGER).string("status"))
        val returnBody = JsonObject(action("return", "3") + ("note" to JsonPrimitive("Добавьте фотографию")))
        ok(path, THIRD_MANAGER, returnBody)
        val photo = uploadOk(path, bytes = testSign())
        val asset = "$path/photos/$photo"
        assertEquals(HttpStatusCode.NotFound, requestAs(asset, THIRD_MANAGER).status)
        ok(path, FOREIGN, submission("4", photos = listOf(photo)))
        assertEquals("REVIEW", state(path, THIRD_MANAGER).string("status"))
        ok(path, THIRD_MANAGER, action("complete", "5"))
        val events = ok(path, THIRD_MANAGER).items("events")
        assertEquals(
            listOf("ACCEPTED", "SUBMITTED", "RETURNED", "SUBMITTED", "COMPLETED"),
            events.map { it.string("kind") },
        )
        val reports = events.filter { it.string("kind") == "SUBMITTED" }.map { it.getValue("photos").jsonArray }
        assertEquals(listOf(JsonArray(emptyList()), JsonArray(listOf(JsonPrimitive(photo)))), reports)
        assertEquals(HttpStatusCode.NotFound, requestAs(asset, RECIPIENT).status)
        verifySavedPhoto(asset)
        return asset
    }

    private fun migrationCounts(source: DataSource): List<String> =
        listOf("client_clubs", "client_role_assignments", "client_permission_delegations", "club_music_releases").map {
            source.scalar("SELECT count(*) FROM $it")
        }

    private fun seedPlaylistRelease(
        source: DataSource,
        club: String,
    ) {
        val author = source.subject(THIRD_MANAGER)
        val now = Instant.now()
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "INSERT INTO music_assets(id,kind,bytes,content_type,sha256,size_bytes,created_at,updated_at) " +
                        "VALUES ($RELEASE,'AUDIO',?,'audio/mpeg',?,3,'$now','$now')",
                ).use {
                    it.setBytes(1, byteArrayOf(73, 68, 51))
                    it.setString(2, "0".repeat(64))
                    assertEquals(1, it.executeUpdate())
                }
            connection.createStatement().use { sql ->
                sql.executeUpdate(
                    "INSERT INTO music_items(id,club_id,title,dj,source_type,audio_asset_id,published_at) " +
                        "VALUES ($RELEASE,$club,'Practice release','Resident','FILE',$RELEASE,'$now')",
                )
                sql.executeUpdate(
                    "INSERT INTO club_music_releases(item_id,club_id,creation_key,rights_confirmed_by," +
                        "rights_confirmed_at) " +
                        "VALUES ($RELEASE,$club,'${UUID.randomUUID()}',$author,'$now')",
                )
            }
        }
    }

    private fun floorAssignment(roster: JsonObject): JsonObject =
        roster.items("assignments").single { it.string("role") == "FLOOR_MANAGER" }

    private fun JsonObject.guestProgramPermissions() = get("guestProgramPermissions")?.jsonArray.orEmpty()

    private fun publication(
        revision: String,
        value: Boolean,
    ) = JsonObject(obj("revision" to revision) + ("publish" to JsonPrimitive(value)))

    private fun contentAccess(
        roster: JsonObject,
        vararg changes: Pair<String, Boolean>,
    ): JsonObject {
        val assignment = floorAssignment(roster)
        return JsonObject(
            obj(
                "action" to "access_set",
                "expectedVersion" to roster.string("version"),
                "assignmentId" to assignment.string("id"),
                "expectedAssignmentVersion" to assignment.string("version"),
            ) + ("confirmed" to JsonPrimitive(true)) +
                (
                    "changes" to
                        JsonArray(
                            changes.map { (code, enabled) ->
                                JsonObject(obj("permission" to code) + ("enabled" to JsonPrimitive(enabled)))
                            },
                        )
                ),
        )
    }

    @Test
    fun `manager creates independently and revocation closes direct attachment and command replay`() =
        database { source ->
            withApp(source) {
                val (club, other) = staff(source)
                val root = root(club)
                val assignee = source.subject(FOREIGN)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(root, FOREIGN, create(source.subject(THIRD_MANAGER), "CLUB_MANAGER")).status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs(root(other), THIRD_MANAGER).status)
                val receipt = ok(root, THIRD_MANAGER, create(assignee, "FLOOR_MANAGER"))
                val path = "$root/${receipt.string("id")}"
                repeat(2) { assertEquals("PENDING", state(path, FOREIGN).string("status")) }
                assertEquals(HttpStatusCode.NotFound, requestAs(path, RECIPIENT).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, action("accept", "1")).status)
                val key = UUID.randomUUID().toString()
                val accepted = ok(path, FOREIGN, action("accept", "1"), key = key)
                assertEquals(accepted, ok(path, FOREIGN, action("accept", "1"), key = key))
                assertTrue(state(path, THIRD_MANAGER).string("acceptedAt").isNotBlank())
                val photo = uploadOk(path)
                val asset = "$path/photos/$photo"
                assertEquals(HttpStatusCode.NotFound, requestAs(asset, THIRD_MANAGER).status)
                ok(path, FOREIGN, submission("2", photos = listOf(photo)))
                assertEquals(HttpStatusCode.OK, requestAs(asset, THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(asset, RECIPIENT).status)
                val roster = "$C/clubs/$club/managers"
                val current = ok(roster, THIRD_MANAGER)
                val sourceRow = current.items("assignments").single { it.string("role") == "FLOOR_MANAGER" }
                ok(roster, THIRD_MANAGER, revokeSource(current, sourceRow, "revoke_assignment"))
                assertEquals(HttpStatusCode.NotFound, requestAs(asset, FOREIGN).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN, action("accept", "1"), key = key).status)
                assertEquals("false", state(path, THIRD_MANAGER).string("assigneeAvailable"))
                assertEquals(HttpStatusCode.OK, requestAs(asset, THIRD_MANAGER).status)
            }
        }

    @Test
    fun `empty text and photo reports are independent and return keeps earlier versions in order`() =
        database { source ->
            withApp(source) {
                val root = root(staff(source).first)
                val path = newTask(root, source)
                ok(path, FOREIGN, action("accept", "1"))
                submitReturn(path, "2", submission("2"))
                submitReturn(path, "4", submission("4", note = "Только комментарий"))
                val first = uploadOk(path)
                val second = uploadOk(path)
                submitReturn(path, "6", submission("6", photos = listOf(second, first)))
                val last = uploadOk(path)
                val key = UUID.randomUUID().toString()
                val body = submission("8", "Текст и фото", listOf(last))
                assertEquals(ok(path, FOREIGN, body, key = key), ok(path, FOREIGN, body, key = key))
                val complete = UUID.randomUUID().toString()
                assertEquals(
                    ok(path, THIRD_MANAGER, action("complete", "9"), key = complete),
                    ok(path, THIRD_MANAGER, action("complete", "9"), key = complete),
                )
                val detail = ok(path, THIRD_MANAGER)
                assertEquals("COMPLETED", detail.getValue("task").jsonObject.string("status"))
                val reports = detail.items("events").filter { it.string("kind") == "SUBMITTED" }
                assertEquals(4, reports.size)
                assertEquals(
                    listOf(second, first),
                    reports[2].getValue("photos").jsonArray.map { it.jsonPrimitive.content },
                )
                assertEquals("Только комментарий", reports[1].string("note"))
                assertEquals("Текст и фото", reports[3].string("note"))
                assertEquals(HttpStatusCode.OK, requestAs("$path/photos/$first", FOREIGN).status)
            }
        }

    @Test
    fun `delegation hides other levels blocks premature submission and cancels branch atomically`() =
        database { source ->
            withApp(source) {
                val (club, other) = staff(source)
                claim(invite("$C/clubs/$club/managers", RECIPIENT, "NETWORK_MANAGER"), SECOND_MANAGER)
                val root = root(club)
                val parent = ok(root, RECIPIENT, create(source.subject(SECOND_MANAGER), "NETWORK_MANAGER"))
                val top = "$root/${parent.string("id")}"
                ok(top, SECOND_MANAGER, action("accept", "1"))
                val childBody = delegate(source.subject(THIRD_MANAGER), "CLUB_MANAGER")
                assertEquals(HttpStatusCode.NotFound, requestAs(root(other), SECOND_MANAGER, childBody).status)
                val key = UUID.randomUUID().toString()
                val child = ok(top, SECOND_MANAGER, childBody, key = key)
                assertEquals(child, ok(top, SECOND_MANAGER, childBody, key = key))
                val mid = "$root/${child.string("id")}"
                assertEquals(HttpStatusCode.NotFound, requestAs(mid, RECIPIENT).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(top, THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.Conflict, requestAs(top, SECOND_MANAGER, submission("2")).status)
                ok(mid, THIRD_MANAGER, action("accept", "1"))
                val leafBody = delegate(source.subject(FOREIGN), "FLOOR_MANAGER")
                val leaf = "$root/${ok(mid, THIRD_MANAGER, leafBody).string("id")}"
                ok(leaf, FOREIGN, action("accept", "1"))
                ok(leaf, FOREIGN, submission("2"))
                ok(leaf, THIRD_MANAGER, action("complete", "3"))
                val cancelKey = UUID.randomUUID().toString()
                val race =
                    coroutineScope {
                        listOf(
                            async { requestAs(mid, THIRD_MANAGER, leafBody).status },
                            async { requestAs(top, RECIPIENT, action("cancel", "2"), key = cancelKey).status },
                        ).awaitAll()
                    }
                assertTrue(race[0] in setOf(HttpStatusCode.OK, HttpStatusCode.Conflict))
                assertEquals(HttpStatusCode.OK, race[1])
                assertEquals("COMPLETED", state(leaf, FOREIGN).string("status"))
                assertEquals("CANCELLED", state(mid, THIRD_MANAGER).string("status"))
                val stopped = ok(mid, THIRD_MANAGER).items("events").last()
                assertEquals("PARENT_CANCELLED", stopped.string("kind"))
                assertFalse(stopped.containsKey("actorName"))
                assertFalse(stopped.containsKey("actorId"))
                assertEquals(
                    "0",
                    source.scalar(
                        "SELECT count(*) FROM club_staff_tasks WHERE status NOT IN ('COMPLETED','CANCELLED')",
                    ),
                )
                assertEquals(
                    parent.string("id"),
                    ok(top, RECIPIENT, action("cancel", "2"), key = cancelKey).string("id"),
                )
            }
        }

    @Test
    fun `only the author accepts a saved submission and its JPEG stays available in the event`() =
        database { source ->
            val clock = DeskClock()
            clock.time = clock.time.truncatedTo(ChronoUnit.MICROS)
            withApp(source, clock) {
                val root = root(staff(source).first)
                nameForEvidence(source, THIRD_MANAGER, "Анна Управляющая")
                nameForEvidence(source, FOREIGN, "Илья Исполнитель")
                val path = newTask(root, source)
                val acceptedAt = clock.time
                ok(path, FOREIGN, action("accept", "1"))
                val input = testSign()
                val upload = upload(path, UUID.randomUUID().toString(), input)
                assertEquals(HttpStatusCode.OK, upload.status, upload.bodyAsText())
                val photo = Json.parseToJsonElement(upload.bodyAsText()).jsonObject.string("photo")
                val asset = "$path/photos/$photo"
                assertEquals(HttpStatusCode.NotFound, requestAs(asset, THIRD_MANAGER).status)
                clock.time = acceptedAt.plusSeconds(60)
                ok(path, FOREIGN, submission("2", photos = listOf(photo)))
                assertEquals("REVIEW", state(path, THIRD_MANAGER).string("status"))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN, action("complete", "3")).status)
                assertEquals("REVIEW", state(path, THIRD_MANAGER).string("status"))
                clock.time = acceptedAt.plusSeconds(120)
                ok(path, THIRD_MANAGER, action("complete", "3"))
                val view = ok(path, THIRD_MANAGER)
                assertEquals("COMPLETED", view.getValue("task").jsonObject.string("status"))
                assertEvent(view.items("events").first(), "ACCEPTED", "Илья Исполнитель", acceptedAt)
                assertEvent(view.items("events").last(), "COMPLETED", "Анна Управляющая", clock.time)
                assertEquals(
                    photo,
                    view
                        .items("events")[1]
                        .getValue("photos")
                        .jsonArray
                        .single()
                        .jsonPrimitive.content,
                )
                val jpeg = verifySavedPhoto(asset)
                System.getenv("CLB_STAFF_TASK_PHOTO_EVIDENCE")?.let { directory ->
                    val label = source.connection.use { it.metaData.databaseProductName.lowercase() }
                    Files.write(Path.of(directory, "$label-input.png"), input)
                    Files.write(Path.of(directory, "$label-saved.jpg"), jpeg)
                }
            }
        }

    private fun assertEvent(
        event: JsonObject,
        kind: String,
        actor: String,
        at: Instant,
    ) {
        assertEquals(kind, event.string("kind"))
        assertEquals(actor, event.string("actorName"))
        assertEquals(at, Instant.parse(event.string("at")))
    }

    private fun nameForEvidence(
        source: DataSource,
        actor: Long,
        name: String,
    ) {
        source.connection.use { c ->
            c.prepareStatement("UPDATE users SET display_name=? WHERE telegram_user_id=?").use {
                it.setString(1, name)
                it.setLong(2, actor)
                assertEquals(1, it.executeUpdate())
            }
        }
    }

    private suspend fun ApplicationTestBuilder.verifySavedPhoto(asset: String): ByteArray {
        assertEquals(HttpStatusCode.NotFound, requestAs(asset, RECIPIENT).status)
        val saved = requestAs(asset, THIRD_MANAGER)
        assertEquals(HttpStatusCode.OK, saved.status)
        assertEquals("image/jpeg", saved.headers[HttpHeaders.ContentType])
        val jpeg = saved.body<ByteArray>()
        val decoded = ImageIO.read(jpeg.inputStream())
        assertEquals(480, decoded.width)
        assertEquals(240, decoded.height)
        val mark = Color(decoded.getRGB(44, 45))
        assertTrue(mark.green > mark.red && mark.green > mark.blue)
        return jpeg
    }

    private fun testSign(): ByteArray {
        val image = BufferedImage(480, 240, BufferedImage.TYPE_INT_RGB)
        val canvas = image.createGraphics()
        try {
            canvas.color = Color(17, 37, 54)
            canvas.fillRect(0, 0, image.width, image.height)
            canvas.color = Color(66, 190, 119)
            canvas.fillRect(24, 24, 432, 42)
            canvas.fillRect(38, 90, 100, 128)
            canvas.color = Color(251, 215, 102)
            canvas.fillRect(60, 108, 67, 110)
            canvas.color = Color.WHITE
            canvas.font = Font(Font.SANS_SERIF, Font.BOLD, 35)
            canvas.drawString("CLUB TEST", 167, 143)
            canvas.font = Font(Font.SANS_SERIF, Font.PLAIN, 20)
            canvas.drawString("ENTRANCE 04", 170, 183)
        } finally {
            canvas.dispose()
        }
        return ByteArrayOutputStream().use {
            check(ImageIO.write(image, "png", it))
            it.toByteArray()
        }
    }

    @Test
    fun `each leader separately accepts and submits the result up a completed chain`() =
        database { source ->
            withApp(source) {
                val club = staff(source).first
                claim(invite("$C/clubs/$club/managers", RECIPIENT, "NETWORK_MANAGER"), SECOND_MANAGER)
                val path = root(club)
                val topReceipt = ok(path, RECIPIENT, create(source.subject(SECOND_MANAGER), "NETWORK_MANAGER"))
                val top = "$path/${topReceipt.string("id")}"
                ok(top, SECOND_MANAGER, action("accept", "1"))
                val midReceipt = ok(top, SECOND_MANAGER, delegate(source.subject(THIRD_MANAGER), "CLUB_MANAGER"))
                val mid = "$path/${midReceipt.string("id")}"
                ok(mid, THIRD_MANAGER, action("accept", "1"))
                val endReceipt = ok(mid, THIRD_MANAGER, delegate(source.subject(FOREIGN), "FLOOR_MANAGER"))
                val end = "$path/${endReceipt.string("id")}"
                ok(end, FOREIGN, action("accept", "1"))
                ok(end, FOREIGN, submission("2"))
                ok(end, THIRD_MANAGER, action("complete", "3"))
                assertEquals("IN_PROGRESS", state(mid, THIRD_MANAGER).string("status"))
                ok(mid, THIRD_MANAGER, submission("2"))
                ok(mid, SECOND_MANAGER, action("complete", "3"))
                assertEquals("IN_PROGRESS", state(top, SECOND_MANAGER).string("status"))
                ok(top, SECOND_MANAGER, submission("2"))
                ok(top, RECIPIENT, action("complete", "3"))
                assertEquals("COMPLETED", state(top, RECIPIENT).string("status"))
            }
        }

    @Test
    fun `photo retry limits and expired draft cleanup keep saved attachments`() =
        database { source ->
            withApp(source) {
                val root = root(staff(source).first)
                val path = newTask(root, source)
                ok(path, FOREIGN, action("accept", "1"))
                assertEquals(
                    HttpStatusCode.BadRequest,
                    upload(path, UUID.randomUUID().toString(), byteArrayOf(9)).status,
                )
                val oversized = ByteArray(2_200_000)
                assertEquals(
                    HttpStatusCode.PayloadTooLarge,
                    upload(path, UUID.randomUUID().toString(), oversized).status,
                )
                assertEquals(HttpStatusCode.BadRequest, requestAs(path, FOREIGN, submission("2", "\u0000")).status)
                val key = UUID.randomUUID().toString()
                val attached = uploadOk(path, key)
                assertEquals(attached, uploadOk(path, key))
                repeat(4) { uploadOk(path) }
                assertEquals(HttpStatusCode.BadRequest, upload(path, UUID.randomUUID().toString()).status)
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs(path, FOREIGN, submission("2", photos = listOf(UUID.randomUUID().toString()))).status,
                )
                assertEquals("IN_PROGRESS", state(path, FOREIGN).string("status"))
                ok(path, FOREIGN, submission("2", photos = listOf(attached)))
                assertEquals("1", source.scalar("SELECT count(*) FROM club_staff_task_photos"))
                val next = newTask(root, source)
                ok(next, FOREIGN, action("accept", "1"))
                uploadOk(next)
                source.connection.use { connection ->
                    connection.createStatement().use {
                        it.executeUpdate(
                            "UPDATE club_staff_task_photos SET expires_at=CURRENT_TIMESTAMP-INTERVAL '2' DAY",
                        )
                    }
                }
                ok(next, FOREIGN, submission("2"))
                assertEquals(
                    "1",
                    source.scalar("SELECT count(*) FROM club_staff_task_photos WHERE report_version IS NOT NULL"),
                )
                assertEquals(
                    "0",
                    source.scalar("SELECT count(*) FROM club_staff_task_photos WHERE report_version IS NULL"),
                )
                assertEquals(HttpStatusCode.OK, requestAs("$path/photos/$attached", FOREIGN).status)
            }
        }

    private suspend fun ApplicationTestBuilder.staff(source: DataSource): Pair<String, String> {
        val clubs = business(source)
        val roster = "$C/clubs/${clubs.first}/managers"
        claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), THIRD_MANAGER)
        claim(invite(roster, THIRD_MANAGER, "FLOOR_MANAGER"), FOREIGN)
        return clubs
    }

    private suspend fun ApplicationTestBuilder.submitReturn(
        path: String,
        version: String,
        body: JsonObject,
    ) {
        ok(path, FOREIGN, body)
        val returned =
            JsonObject(
                action("return", (version.toInt() + 1).toString()) +
                    ("note" to JsonPrimitive("Нужна проверка")),
            )
        ok(path, THIRD_MANAGER, returned)
        assertEquals("true", state(path, FOREIGN).string("returned"))
    }

    private suspend fun ApplicationTestBuilder.newTask(
        root: String,
        source: DataSource,
    ): String = "$root/${ok(root, THIRD_MANAGER, create(source.subject(FOREIGN), "FLOOR_MANAGER")).string("id")}"

    private suspend fun ApplicationTestBuilder.state(
        path: String,
        user: Long,
    ) = ok(path, user).getValue("task").jsonObject

    private fun JsonObject.items(key: String) = getValue(key).jsonArray.map { it.jsonObject }

    private fun DataSource.subject(telegram: Long) = scalar("SELECT id FROM users WHERE telegram_user_id=$telegram")

    private fun root(club: String) = "$C/clubs/$club/staff-tasks"

    private fun create(
        id: String,
        role: String,
    ) = obj(
        "action" to "create",
        "title" to "Проверить зал",
        "description" to "Ожидаемая работа",
        "assignee" to id,
        "role" to role,
    )

    private fun delegate(
        id: String,
        role: String,
    ) = JsonObject(create(id, role) + action("delegate", "2"))

    private fun action(
        action: String,
        version: String,
    ) = obj("action" to action, "expectedVersion" to version)

    private fun submission(
        version: String,
        note: String = "",
        photos: List<String> = emptyList(),
    ) = JsonObject(
        action("submit", version) +
            mapOf("note" to JsonPrimitive(note), "photos" to JsonArray(photos.map(::JsonPrimitive))),
    )

    private suspend fun ApplicationTestBuilder.uploadOk(
        path: String,
        key: String = UUID.randomUUID().toString(),
        bytes: ByteArray = PNG,
    ): String {
        val result = upload(path, key, bytes)
        val body = result.bodyAsText()
        assertEquals(HttpStatusCode.OK, result.status, body)
        return Json.parseToJsonElement(body).jsonObject.string("photo")
    }

    private suspend fun ApplicationTestBuilder.upload(
        path: String,
        key: String,
        bytes: ByteArray = PNG,
    ) = client.post("$path/photos") {
        header("X-Telegram-Init-Data", signed(FOREIGN))
        header("Idempotency-Key", key)
        setBody(
            MultiPartFormDataContent(
                formData {
                    append(
                        "file",
                        bytes,
                        Headers.build {
                            append(HttpHeaders.ContentType, "image/png")
                            append(HttpHeaders.ContentDisposition, "filename=\"frame.png\"")
                        },
                    )
                },
            ),
        )
    }

    private companion object {
        const val RELEASE = "51201"
        const val PLAYLIST_PREPARE = "music.playlists.prepare"
        const val PLAYLIST_PUBLISH = "music.playlists.publish"
        val PNG: ByteArray =
            Base64.getDecoder().decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            )
    }
}

@Tag("it")
class ClubStaffTasksPostgresIT : ClubStaffTasksRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
