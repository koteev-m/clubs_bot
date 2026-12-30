package com.example.bot.routes

import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.music.GuestMusicRepository
import com.example.bot.data.music.MusicAssetRepositoryImpl
import com.example.bot.data.music.MusicItemRepositoryImpl
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.webapp.TEST_BOT_TOKEN
import io.ktor.client.call.body
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.sql.Database
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.sql.Connection
import java.time.Clock
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

open class GuestMusicRoutesTest : ClientManagerRoutesFixture() {
    @Test
    fun `V109 upgrades V108 without promoting legacy likes`() =
        databaseAt("108") { source ->
            lateinit var club: String
            withApp(source) { club = business(source).first }
            val account = source.scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT")
            source.connection.use { connection ->
                connection.createStatement().use { sql ->
                    sql.executeUpdate(
                        "INSERT INTO music_items(id,club_id,title,dj,source_type) " +
                            "VALUES (12345,$club,'Legacy','DJ','FILE')",
                    )
                    sql.executeUpdate("INSERT INTO music_likes(item_id,user_id) VALUES (12345,$account)")
                }
            }
            val dialect =
                if (source.connection.use {
                        it.metaData.databaseProductName == "PostgreSQL"
                    }
                ) {
                    "postgresql"
                } else {
                    "h2"
                }
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "109"))
            assertEquals("0", source.scalar("SELECT count(*) FROM guest_music_favourites"))
            assertEquals("1", source.scalar("SELECT count(*) FROM music_likes"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect, "109"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "110"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "111"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "112"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "113"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "114"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "115"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "116"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "117"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "118"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "119"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "120"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "121"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "122"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "123"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "124"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "125"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "126"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "127"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "128"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "129"))
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "130"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
        }

    @Test
    fun `draft and uploaded files publish together with rights and stay isolated`() =
        database { source ->
            lateinit var club: String
            lateinit var other: String
            withApp(source) {
                val pair = business(source)
                club = pair.first
                other = pair.second
                val roster = "$C/clubs/$club/managers"
                claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(roster, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
            }
            addNight(source, club, 7911)
            addNight(source, other, 7912)
            val db = Database.connect(source)
            testApplication {
                application {
                    install(ContentNegotiation) { json() }
                    installJsonErrorPages()
                    clientOnboardingRoutes(
                        JdbcClientContextRepository(source),
                        JdbcClientOnboardingRepository(source, OWNER),
                        "synthetic_bot",
                        OWNER,
                    ) { TEST_BOT_TOKEN }
                    val publication = GuestPublication(setOf(club.toLong()))
                    guestMusicRoutes(
                        GuestMusicRepository(source, club.toLong(), GuestProgramAuthority(source)),
                        MusicAssetRepositoryImpl(db),
                    ) {
                        TEST_BOT_TOKEN
                    }
                    guestClubNewsRoutes(GuestClubNews(source, publication, Clock.systemUTC())) { TEST_BOT_TOKEN }
                }
                val path = "/api/guest-club-music/$club"
                val staff = "$path/staff"
                val metadata =
                    obj(
                        "type" to "SET",
                        "title" to "После полуночи",
                        "artist" to "Резидент",
                        "nightId" to "7911",
                    )
                assertEquals(HttpStatusCode.Unauthorized, client.get(path).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("/api/guest-club-music/$other", FOREIGN).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, FOREIGN).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, RECIPIENT).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, THIRD_MANAGER, metadata).status)
                grant(club, "music.upload", true)
                val wrongNight = JsonObject(metadata + ("nightId" to JsonPrimitive("7912")))
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, THIRD_MANAGER, wrongNight).status)
                val key = UUID.randomUUID().toString()
                val drafts =
                    coroutineScope { List(2) { async { ok(staff, THIRD_MANAGER, metadata, key = key) } }.awaitAll() }
                assertEquals(drafts[0], drafts[1])
                assertEquals("2033-11-05", drafts.first().string("nightDate"))
                assertEquals("Late set", drafts.first().string("nightTitle"))
                val id = drafts.first().string("id")
                val edit = "$staff/$id"
                assertTrue(ok(path, FOREIGN)["items"]!!.jsonArray.isEmpty())
                assertEquals(HttpStatusCode.NotFound, saveFavourite(path, id, FOREIGN, true).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/$id/audio", FOREIGN).status)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$edit/publication", SECOND_MANAGER, publish("1", true)).status,
                )
                assertEquals(
                    HttpStatusCode.UnsupportedMediaType,
                    upload("$edit/cover?revision=1", "text/html", COVER).status,
                )
                val cover = upload("$edit/cover?revision=1", "image/png", COVER)
                assertEquals(HttpStatusCode.OK, cover.status, cover.bodyAsText())
                val audio = upload("$edit/audio?revision=2", "audio/mpeg", AUDIO)
                assertEquals(HttpStatusCode.OK, audio.status, audio.bodyAsText())
                assertEquals("3", Json.parseToJsonElement(audio.bodyAsText()).jsonObject.string("revision"))
                assertEquals(HttpStatusCode.OK, upload("$edit/audio?revision=2", "audio/mpeg", AUDIO).status)
                assertEquals("2", source.scalar("SELECT count(*) FROM music_assets"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$edit/publication", THIRD_MANAGER, publish("3", true)).status,
                )
                assertEquals(
                    HttpStatusCode.BadRequest,
                    requestAs("$edit/publication", SECOND_MANAGER, publish("3", false)).status,
                )
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs("$edit/publication", SECOND_MANAGER, publish("2", true)).status,
                )
                grant(club, "music.publish", true)
                grant(club, "music.upload", false)
                assertEquals(HttpStatusCode.NotFound, upload("$edit/audio?revision=3", "audio/mpeg", AUDIO).status)
                subscribeToMusicNews(club)
                val published = ok("$edit/publication", THIRD_MANAGER, publish("3", true))
                assertEquals("true", published.string("published"))
                assertEquals(published, ok("$edit/publication", THIRD_MANAGER, publish("3", true)))
                assertEquals("1", source.scalar("SELECT count(*) FROM audit_log WHERE action='club.music.publish'"))
                assertEquals("0", source.scalar("SELECT count(*) FROM guest_news_deliveries"))
                assertNull(MusicItemRepositoryImpl(db).getById(id.toLong()))
                assertEquals(
                    id,
                    ok(path, FOREIGN)["items"]!!
                        .jsonArray
                        .single()
                        .jsonObject
                        .string("id"),
                )
                assertContentEquals(AUDIO, requestAs("$path/$id/audio", FOREIGN).body<ByteArray>())
                assertContentEquals(COVER, requestAs("$path/$id/cover", FOREIGN).body<ByteArray>())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("/api/guest-club-music/$other/$id/audio", THIRD_MANAGER).status,
                )
                verifyFavouriteOwnership(source, path, other, id)
                verifyNewsPreview(source, club, id)
                grant(club, "music.publish", false)
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, THIRD_MANAGER).status)
                ok(
                    "$edit/publication",
                    SECOND_MANAGER,
                    JsonObject(publish("4", false) + ("publish" to JsonPrimitive(false))),
                )
                verifyHiddenFavourite(source, path, id)
                assertTrue(ok(path, FOREIGN)["items"]!!.jsonArray.isEmpty())
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/$id/audio", FOREIGN).status)
            }
        }

    private suspend fun ApplicationTestBuilder.saveFavourite(
        path: String,
        id: String,
        account: Long,
        saved: Boolean,
    ) = requestAs(
        "$path/$id/favourite",
        account,
        JsonObject(mapOf("saved" to JsonPrimitive(saved))),
        method = HttpMethod.Put,
    )

    private suspend fun ApplicationTestBuilder.verifyFavouriteOwnership(
        source: DataSource,
        path: String,
        other: String,
        id: String,
    ) {
        assertEquals(HttpStatusCode.Unauthorized, client.get("$path/favourites").status)
        assertTrue(ok("$path/favourites", FOREIGN)["items"]!!.jsonArray.isEmpty())
        val club = path.substringAfterLast('/').toLong()
        val repeatableRead =
            object : DataSource by source {
                override fun getConnection() =
                    source.connection.apply {
                        transactionIsolation = Connection.TRANSACTION_REPEATABLE_READ
                    }
            }
        val repository = GuestMusicRepository(repeatableRead, club, GuestProgramAuthority(repeatableRead))
        val actor = OnboardingActor(FOREIGN, "music-test")
        val saved =
            coroutineScope {
                List(4) { async { repository.setFavourite(actor, club, id.toLong(), true) } }.awaitAll()
            }
        assertTrue(saved.all { it["favourite"] == JsonPrimitive(true) })
        val responses = coroutineScope { List(4) { async { saveFavourite(path, id, FOREIGN, true) } }.awaitAll() }
        responses.forEach { assertEquals(HttpStatusCode.OK, it.status) }
        assertEquals("1", source.scalar("SELECT count(*) FROM guest_music_favourites"))
        assertEquals("true", ok("$path/$id", FOREIGN).string("favourite"))
        assertEquals("false", ok("$path/$id", RECIPIENT).string("favourite"))
        assertEquals(HttpStatusCode.OK, saveFavourite(path, id, RECIPIENT, false).status)
        assertEquals(HttpStatusCode.NotFound, saveFavourite("/api/guest-club-music/$other", id, FOREIGN, true).status)
        assertTrue(ok("$path/favourites", RECIPIENT)["items"]!!.jsonArray.isEmpty())
        assertEquals(
            id,
            ok("$path/favourites", FOREIGN)["items"]!!
                .jsonArray
                .single()
                .jsonObject
                .string("id"),
        )
        val staff = ok("$path/staff", SECOND_MANAGER)["catalogue"]!!.jsonObject.getValue("items").jsonArray
        assertTrue(staff.single().jsonObject["favourite"] == null)
    }

    private suspend fun ApplicationTestBuilder.verifyNewsPreview(
        source: DataSource,
        club: String,
        id: String,
    ) {
        val path = "/api/client/clubs/$club/news/preview"
        val current = obj("topic" to "MUSIC", "material" to id, "expectedMusicRevision" to "4")
        assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, current).status)
        assertEquals(
            HttpStatusCode.Conflict,
            requestAs(
                path,
                SECOND_MANAGER,
                obj(
                    "topic" to "MUSIC",
                    "material" to id,
                    "expectedMusicRevision" to "3",
                ),
            ).status,
        )
        val preview = ok(path, SECOND_MANAGER, current)
        assertTrue(preview.string("text").contains("После полуночи"))
        assertEquals("1", preview.string("audience"))
        assertEquals("0", source.scalar("SELECT count(*) FROM guest_news_campaigns WHERE confirmed_at IS NOT NULL"))
        assertEquals("1", source.scalar("SELECT count(*) FROM guest_news_deliveries WHERE status='DRAFT'"))
        assertEquals("0", source.scalar("SELECT count(*) FROM guest_news_deliveries WHERE status<>'DRAFT'"))
    }

    private suspend fun ApplicationTestBuilder.subscribeToMusicNews(club: String) {
        val path = "/api/guest-club-news/clubs/$club"
        val preference = ok(path, RECIPIENT)
        val consent =
            JsonObject(
                obj("version" to preference.string("version"), "quietMode" to "NONE") +
                    ("topics" to JsonArray(listOf(JsonPrimitive("MUSIC")))),
            )
        ok(path, RECIPIENT, consent, HttpMethod.Put)
    }

    private suspend fun ApplicationTestBuilder.verifyHiddenFavourite(
        source: DataSource,
        path: String,
        id: String,
    ) {
        assertTrue(ok("$path/favourites", FOREIGN)["items"]!!.jsonArray.isEmpty())
        assertEquals(HttpStatusCode.NotFound, saveFavourite(path, id, FOREIGN, true).status)
        assertEquals("1", source.scalar("SELECT count(*) FROM guest_music_favourites"))
        ok("$path/staff/$id/publication", SECOND_MANAGER, publish("5", true))
        assertEquals(
            id,
            ok("$path/favourites", FOREIGN)["items"]!!
                .jsonArray
                .single()
                .jsonObject
                .string("id"),
        )
        source.connection.use { connection ->
            connection.createStatement().use {
                it.executeUpdate(
                    "UPDATE music_items SET audio_asset_id=NULL WHERE id=$id",
                )
            }
        }
        assertEquals(HttpStatusCode.NotFound, requestAs("$path/$id/audio", FOREIGN).status)
        assertTrue(ok("$path/favourites", FOREIGN)["items"]!!.jsonArray.isEmpty())
        repeat(2) { assertEquals(HttpStatusCode.OK, saveFavourite(path, id, FOREIGN, false).status) }
        assertEquals("0", source.scalar("SELECT count(*) FROM guest_music_favourites"))
        ok(
            "$path/staff/$id/publication",
            SECOND_MANAGER,
            JsonObject(
                publish("6", false) + ("publish" to JsonPrimitive(false)),
            ),
        )
    }

    private fun addNight(
        source: DataSource,
        club: String,
        id: Long,
    ) {
        val start = "2033-11-05T19:00:00Z"
        val end = "2033-11-06T04:00:00Z"
        val client = source.scalar("SELECT client_id FROM client_clubs WHERE club_id=$club")
        source.connection.use { connection ->
            connection.createStatement().use { sql ->
                sql.executeUpdate(
                    "INSERT INTO events(id,club_id,start_at,end_at,title) " +
                        "VALUES ($id,$club,'$start','$end','Late set')",
                )
                sql.executeUpdate(
                    "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone,start_at,end_at," +
                        "source,status,created_at,updated_at) VALUES ($id,$client,$club,'2033-11-05','Europe/Moscow'," +
                        "'$start','$end','EXCEPTION','SCHEDULED','$start','$start')",
                )
                sql.executeUpdate(
                    "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                        "legacy_start_at,legacy_end_at) VALUES ($club,$id,$id,'$start','$end')",
                )
                sql.executeUpdate(
                    "INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($club,$id,$id)",
                )
            }
        }
    }

    private fun publish(
        revision: String,
        confirmed: Boolean,
    ): JsonObject =
        JsonObject(
            obj("revision" to revision) + ("publish" to JsonPrimitive(true)) +
                ("rightsConfirmed" to JsonPrimitive(confirmed)),
        )

    private suspend fun ApplicationTestBuilder.grant(
        club: String,
        code: String,
        enabled: Boolean,
    ) {
        val roster = "$C/clubs/$club/managers"
        val state = ok(roster, SECOND_MANAGER)
        val assignment =
            state["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                it.string("role") ==
                    "FLOOR_MANAGER"
            }
        ok(
            roster,
            SECOND_MANAGER,
            JsonObject(
                obj(
                    "action" to "guest_program_access",
                    "permission" to code,
                    "expectedVersion" to state.string("version"),
                    "assignmentId" to assignment.string("id"),
                ) +
                    ("enabled" to JsonPrimitive(enabled)),
            ),
        )
    }

    private suspend fun ApplicationTestBuilder.upload(
        path: String,
        type: String,
        data: ByteArray,
    ) = client.post(path) {
        header("X-Telegram-Init-Data", signed(THIRD_MANAGER))
        setBody(
            MultiPartFormDataContent(
                formData {
                    append(
                        "file",
                        data,
                        Headers.build {
                            append(HttpHeaders.ContentType, type)
                            append(HttpHeaders.ContentDisposition, "filename=\"synthetic\"")
                        },
                    )
                },
            ),
        )
    }

    private companion object {
        val COVER: ByteArray =
            java.util.Base64.getDecoder().decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            )
        val AUDIO = "ID3 synthetic fixture for byte-preservation checks".toByteArray()
    }
}

@Tag("it")
class GuestMusicRoutesPostgresIT : GuestMusicRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
