package com.example.bot.routes

import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.jetbrains.exposed.sql.Database
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

open class GuestMusicRoutesTest : ClientManagerRoutesFixture() {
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
                    guestMusicRoutes(
                        GuestMusicRepository(source, club.toLong(), GuestProgramAuthority(source)),
                        MusicAssetRepositoryImpl(db),
                    ) {
                        TEST_BOT_TOKEN
                    }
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
                val published = ok("$edit/publication", THIRD_MANAGER, publish("3", true))
                assertEquals("true", published.string("published"))
                assertEquals(published, ok("$edit/publication", THIRD_MANAGER, publish("3", true)))
                assertEquals("1", source.scalar("SELECT count(*) FROM audit_log WHERE action='club.music.publish'"))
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
                grant(club, "music.publish", false)
                assertEquals(HttpStatusCode.NotFound, requestAs(staff, THIRD_MANAGER).status)
                ok(
                    "$edit/publication",
                    SECOND_MANAGER,
                    JsonObject(publish("4", false) + ("publish" to JsonPrimitive(false))),
                )
                assertTrue(ok(path, FOREIGN)["items"]!!.jsonArray.isEmpty())
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/$id/audio", FOREIGN).status)
            }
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
