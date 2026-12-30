package com.example.bot.routes

import com.example.bot.data.client.onboarding.GuestPublication
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

open class GuestMusicPlaylistRoutesTest : GuestCabinetRoutesFixture() {
    @Test
    fun `published snapshot remains stable across editing conflicts and safe replays`() =
        scen { source, fixture ->
            val path = staff(fixture.club)
            val public = guest(fixture.club)
            val body = doc("После полуночи", listOf(TRACK, SET))
            val key = UUID.randomUUID().toString()
            val copies = coroutineScope { List(3) { async { ok(path, SECOND_MANAGER, body, key = key) } }.awaitAll() }
            val made = copies.first()
            assertEquals(1, copies.distinct().size)
            val id = made.string("id")
            assertEquals("1", made.string("revision"))
            assertTrue(ok(public, CABINET_GUEST)["items"]!!.jsonArray.isEmpty())
            assertEquals(HttpStatusCode.NotFound, requestAs("$public/$id", CABINET_GUEST).status)
            assertEquals("2", ok("$path/$id/publication", SECOND_MANAGER, publish("1", true)).string("revision"))
            assertEquals(listOf(TRACK, SET), publicOrder("$public/$id"))
            assertEquals(HttpStatusCode.NotFound, requestAs("${guest(fixture.other)}/$id", CABINET_GUEST).status)
            val editKey = UUID.randomUUID().toString()
            val newer = doc("До рассвета", listOf(SET, TRACK), "2")
            val edits =
                coroutineScope {
                    List(3) {
                        async { ok("$path/$id", SECOND_MANAGER, newer, HttpMethod.Put, key = editKey) }
                    }.awaitAll()
                }
            assertEquals(1, edits.distinct().size)
            assertEquals("3", edits.first().string("revision"))
            assertEquals("После полуночи", ok("$public/$id", CABINET_GUEST).string("title"))
            assertEquals(listOf(TRACK, SET), publicOrder("$public/$id"))
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs(
                    "$path/$id",
                    SECOND_MANAGER,
                    doc("Чужая версия", listOf(TRACK), "2"),
                    HttpMethod.Put,
                ).status,
            )
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs("$path/$id/publication", SECOND_MANAGER, publish("2", true)).status,
            )
            val publishKey = UUID.randomUUID().toString()
            val published = ok("$path/$id/publication", SECOND_MANAGER, publish("3", true), key = publishKey)
            assertEquals(published, ok("$path/$id/publication", SECOND_MANAGER, publish("3", true), key = publishKey))
            assertEquals(listOf(SET, TRACK), publicOrder("$public/$id"))
            assertEquals("0", source.scalar("SELECT count(*) FROM guest_news_campaigns"))
            val unpublishKey = UUID.randomUUID().toString()
            val hidden = ok("$path/$id/publication", SECOND_MANAGER, publish("4", false), key = unpublishKey)
            assertEquals(hidden, ok("$path/$id/publication", SECOND_MANAGER, publish("4", false), key = unpublishKey))
            assertEquals(HttpStatusCode.NotFound, requestAs("$public/$id", CABINET_GUEST).status)
            assertEquals("До рассвета", ok("$path/$id", SECOND_MANAGER).string("title"))
        }

    @Test
    fun `manager authority and live music publication are enforced through the existing player routes`() =
        scen { source, fixture ->
            val path = staff(fixture.club)
            val public = guest(fixture.club)
            val body = doc("Подборка", listOf(TRACK))
            for (denied in listOf(THIRD_MANAGER, RECIPIENT, CABINET_GUEST)) {
                assertEquals(HttpStatusCode.NotFound, requestAs(path, denied, body).status)
            }
            assertEquals(HttpStatusCode.NotFound, requestAs(staff(fixture.other), SECOND_MANAGER, body).status)
            assertEquals(
                HttpStatusCode.BadRequest,
                requestAs(path, SECOND_MANAGER, doc("Дубли", listOf(TRACK, TRACK))).status,
            )
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs(path, SECOND_MANAGER, doc("Чужая запись", listOf(FOREIGN_TRACK))).status,
            )
            val id = ok(path, SECOND_MANAGER, body).string("id")
            val music = "/api/guest-club-music/${fixture.club}"
            ok(
                "$music/$TRACK/favourite",
                CABINET_GUEST,
                JsonObject(mapOf("saved" to JsonPrimitive(true))),
                HttpMethod.Put,
            )
            ok("$path/$id/publication", SECOND_MANAGER, publish("1", true))
            assertEquals(HttpStatusCode.OK, requestAs("$music/$TRACK/audio", CABINET_GUEST).status)
            val item = ok("$public/$id", CABINET_GUEST)["items"]!!.jsonArray.single().jsonObject
            assertTrue("favourite" !in item)
            val unpublish = JsonObject(publish("1", false) + ("rightsConfirmed" to JsonPrimitive(false)))
            ok("$music/staff/$TRACK/publication", SECOND_MANAGER, unpublish)
            assertTrue(publicOrder("$public/$id").isEmpty())
            assertEquals(HttpStatusCode.NotFound, requestAs("$music/$TRACK/audio", CABINET_GUEST).status)
            assertEquals("1", source.scalar("SELECT count(*) FROM guest_music_favourites"))
            assertEquals(
                HttpStatusCode.Conflict,
                requestAs("$path/$id/publication", SECOND_MANAGER, publish("2", true)).status,
            )
        }

    @Test
    fun `only explicit club permissions allow preparing or publishing and roster changes are atomic`() =
        scen { _, fixture ->
            val roster = "$C/clubs/${fixture.club}/managers"
            val path = staff(fixture.club)
            val photos = "$C/clubs/${fixture.club}/photo-reports"
            val initial = ok(roster, SECOND_MANAGER)
            val body = doc("Черновик", listOf(TRACK))
            val createPhotoKey = UUID.randomUUID().toString()
            val make = JsonObject(emptyMap())
            assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, body).status)
            assertEquals(HttpStatusCode.NotFound, requestAs("$photos/create", THIRD_MANAGER, make).status)
            val rejected =
                access(initial, "music.playlists.prepare" to true, "client.staff.assign.club_manager" to true)
            assertEquals(HttpStatusCode.Forbidden, requestAs(roster, SECOND_MANAGER, rejected).status)
            assertEquals(initial, ok(roster, SECOND_MANAGER))
            val prepare = access(initial, "music.playlists.prepare" to true, "photo.reports.prepare" to true)
            val key = UUID.randomUUID().toString()
            val prepared = ok(roster, SECOND_MANAGER, prepare, key = key)
            assertEquals(prepared, ok(roster, SECOND_MANAGER, prepare, key = key))
            assertEquals(HttpStatusCode.Conflict, requestAs(roster, SECOND_MANAGER, prepare).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(roster, THIRD_MANAGER, prepare).status)
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$C/clubs/${fixture.other}/managers", SECOND_MANAGER, prepare).status,
            )
            val wrongRole =
                JsonObject(
                    prepare + ("expectedVersion" to JsonPrimitive(prepared.string("version"))) + (
                        "assignmentId" to
                            ok(roster, RECIPIENT)["assignments"]!!
                                .jsonArray
                                .map { it.jsonObject }
                                .first { it.string("role") == "CLUB_MANAGER" }["id"]!!
                    ),
                )
            assertEquals(HttpStatusCode.NotFound, requestAs(roster, SECOND_MANAGER, wrongRole).status)
            val playlist = ok(path, THIRD_MANAGER, body).string("id")
            val album = ok("$photos/create", THIRD_MANAGER, make, key = createPhotoKey)
            val photoPublish =
                JsonObject(
                    mapOf("version" to JsonPrimitive(album.string("version")), "visible" to JsonPrimitive(false)),
                )
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$path/$playlist/publication", THIRD_MANAGER, publish("1", true)).status,
            )
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$photos/$createPhotoKey/publication", THIRD_MANAGER, photoPublish).status,
            )

            val publishRights =
                access(
                    prepared,
                    "music.playlists.prepare" to false,
                    "photo.reports.prepare" to false,
                    "music.playlists.publish" to true,
                    "photo.reports.publish" to true,
                )
            val final = ok(roster, SECOND_MANAGER, publishRights)
            ok("$path/$playlist/publication", THIRD_MANAGER, publish("1", true))
            ok("$photos/$createPhotoKey/publication", THIRD_MANAGER, photoPublish)
            assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, body).status)
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$photos/create", THIRD_MANAGER, make, key = createPhotoKey).status,
            )
            ok(roster, SECOND_MANAGER, access(final, "music.playlists.publish" to false))
            assertEquals(
                HttpStatusCode.NotFound,
                requestAs("$path/$playlist/publication", THIRD_MANAGER, publish("2", false)).status,
            )
            ok("$photos/$createPhotoKey", THIRD_MANAGER)
            ok("/api/guest-club-music/${fixture.club}/staff", THIRD_MANAGER)
        }

    @Test
    fun `loss of the issuing appointment disables traced grants from both permission stores`() =
        scen { source, fixture ->
            val roster = "$C/clubs/${fixture.club}/managers"
            val prepare = access(ok(roster, SECOND_MANAGER), "music.playlists.prepare" to true)
            val key = UUID.randomUUID().toString()
            ok(roster, SECOND_MANAGER, prepare, key = key)
            ok(staff(fixture.club), THIRD_MANAGER)
            val music = "/api/guest-club-music/${fixture.club}/staff"
            ok(music, THIRD_MANAGER)
            source.connection.use { connection ->
                connection.createStatement().use { sql ->
                    assertEquals(
                        1,
                        sql.executeUpdate(
                            "UPDATE client_role_assignments SET expires_at=CURRENT_TIMESTAMP " +
                                "WHERE club_id=${fixture.club} AND role_code='CLUB_MANAGER'",
                        ),
                    )
                }
            }
            assertEquals(HttpStatusCode.NotFound, requestAs(staff(fixture.club), THIRD_MANAGER).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(music, THIRD_MANAGER).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(roster, SECOND_MANAGER, prepare, key = key).status)
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_club_guest_program_access"))
        }

    @Test
    fun `reappointing the issuer leaves the revoked grant ineffective and retains independent access`() =
        scen { source, fixture ->
            val roster = "$C/clubs/${fixture.club}/managers"
            val access = "/api/guest-program/staff/clubs/${fixture.club}/access"
            val music = "/api/guest-club-music/${fixture.club}/staff"

            suspend fun assertPermissions(vararg expected: String) {
                val permissions = ok(access, THIRD_MANAGER).getValue("permissions").jsonArray
                assertEquals(expected.map(::JsonPrimitive).toSet(), permissions.toSet())
            }

            claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), CABINET_GUEST)
            grantMusic(fixture, CABINET_GUEST, "invitations.issue")
            assertPermissions("invitations.issue", "music.publish")
            ok(music, THIRD_MANAGER)

            val issuer = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
            val appointment =
                source.scalar(
                    "SELECT id FROM client_role_assignments WHERE club_id=${fixture.club} " +
                        "AND user_id=$issuer AND role_code='CLUB_MANAGER' AND status='ACTIVE'",
                )
            val state = ok(roster, RECIPIENT)
            val revoked =
                state.getValue("assignments").jsonArray.map { it.jsonObject }.single {
                    it.string("id") == appointment
                }
            ok(roster, RECIPIENT, revokeSource(state, revoked, "revoke_assignment"))
            assertPermissions("invitations.issue")
            assertEquals(HttpStatusCode.NotFound, requestAs(music, THIRD_MANAGER).status)

            claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
            assertEquals(
                "1",
                source.scalar(
                    "SELECT count(*) FROM client_role_assignments WHERE club_id=${fixture.club} AND user_id=$issuer " +
                        "AND role_code='CLUB_MANAGER' AND status='ACTIVE' AND id<>'$appointment'",
                ),
            )
            assertPermissions("invitations.issue")
            assertEquals(HttpStatusCode.NotFound, requestAs(music, THIRD_MANAGER).status)
            assertEquals(
                appointment,
                source.scalar(
                    "SELECT issuer_assignment_id FROM client_club_guest_program_access WHERE permission_code='music.publish'",
                ),
            )
        }

    @Test
    fun `concurrent updates of one roster version grant only the winning explicit set`() =
        scen { source, fixture ->
            val roster = "$C/clubs/${fixture.club}/managers"
            val state = ok(roster, SECOND_MANAGER)
            val commands =
                listOf(
                    access(state, "music.playlists.prepare" to true, "music.playlists.publish" to true),
                    access(state, "photo.reports.prepare" to true, "photo.reports.publish" to true),
                )
            val results =
                coroutineScope {
                    commands.map { command -> async { requestAs(roster, SECOND_MANAGER, command).status } }.awaitAll()
                }
            assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), results.toSet())
            assertEquals("2", source.scalar("SELECT COUNT(*) FROM client_permission_delegations"))
        }

    @Test
    fun `V112 preserves existing grants without issuing new ones and is safe to rerun`() =
        databaseAt("110") { source ->
            val fixture = prepare(source)
            withApp(source) { grantMusic(fixture) }
            assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_club_guest_program_access"))
            val dialect = vendor(source)
            val roleGrants = source.scalar("SELECT COUNT(*) FROM client_permission_delegations")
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
            assertEquals(
                "1",
                source.scalar(
                    "SELECT COUNT(*) FROM client_club_guest_program_access WHERE issuer_assignment_id IS NULL",
                ),
            )
            assertEquals(roleGrants, source.scalar("SELECT COUNT(*) FROM client_permission_delegations"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect))
            withGuestApp(source, fixture, showcase = true, musicClock = Clock.systemUTC()) {
                ok("/api/guest-club-music/${fixture.club}/staff", THIRD_MANAGER)
            }
        }

    private fun access(
        roster: JsonObject,
        vararg changes: Pair<String, Boolean>,
    ): JsonObject {
        val assignment =
            roster["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                it.string("role") == "FLOOR_MANAGER"
            }
        return buildJsonObject {
            put("action", "access_set")
            put("expectedVersion", roster.string("version"))
            put("assignmentId", assignment.string("id"))
            put("expectedAssignmentVersion", assignment.string("version"))
            put("confirmed", true)
            put(
                "changes",
                JsonArray(
                    changes.map { (code, enabled) ->
                        buildJsonObject {
                            put("permission", code)
                            put("enabled", enabled)
                        }
                    },
                ),
            )
        }
    }

    @Test
    fun `staff playlists honour a resumed work session and its revocation`() =
        scen { _, fixture ->
            val path = staff(fixture.club)
            val fresh = signed(SECOND_MANAGER, Instant.now().minusSeconds(15))
            val stale = signed(SECOND_MANAGER, Instant.now().minusSeconds(301))

            suspend fun work(
                target: String,
                initData: String,
                cookie: String? = null,
                logout: Boolean = false,
                alternate: Boolean = false,
            ) = client.request(target) {
                method = if (logout) HttpMethod.Delete else HttpMethod.Get
                header("X-Telegram-Init-Data", initData)
                if (cookie != null) header(HttpHeaders.Cookie, cookie)
                if (alternate) header("X-Init-Data", initData)
            }
            val staffMusic = "/api/guest-club-music/${fixture.club}/%73taff"
            val opened = work(path, fresh)
            assertEquals(HttpStatusCode.OK, opened.status)
            val cookie = assertNotNull(opened.headers[HttpHeaders.SetCookie]).substringBefore(';')
            assertEquals(HttpStatusCode.OK, work(path, stale, cookie).status)
            assertEquals(HttpStatusCode.OK, work(staffMusic, stale, cookie).status)
            assertEquals(HttpStatusCode.NoContent, work("$C/work-session", fresh, cookie, logout = true).status)
            assertEquals(HttpStatusCode.Unauthorized, work(path, fresh, cookie).status)
            assertEquals(HttpStatusCode.Unauthorized, work(path, stale, cookie).status)
            assertEquals(HttpStatusCode.Unauthorized, work(staffMusic, fresh, cookie).status)
            assertEquals(HttpStatusCode.NotFound, work(staffMusic, fresh, cookie, alternate = true).status)
            assertEquals(HttpStatusCode.NotFound, work(path, fresh, cookie, alternate = true).status)
        }

    @Test
    fun `V110 upgrades V109 and is safe to rerun`() =
        databaseAt("109") { source ->
            val fixture = prepare(source)
            seedRelease(source, fixture.club, TRACK)
            val dialect = vendor(source)
            assertEquals(1, migrateBookingRulesFixture(source, dialect, "110"))
            assertEquals("1", source.scalar("SELECT count(*) FROM club_music_releases"))
            assertEquals("0", source.scalar("SELECT count(*) FROM club_music_playlists"))
            assertEquals(0, migrateBookingRulesFixture(source, dialect, "110"))
        }

    private fun scen(action: suspend ApplicationTestBuilder.(DataSource, Fixture) -> Unit) =
        database { source ->
            val fixture = prepare(source)
            withApp(source) { grantMusic(fixture) }
            seedRelease(source, fixture.club, TRACK)
            seedRelease(source, fixture.club, SET)
            seedRelease(source, fixture.other, FOREIGN_TRACK)
            val publication = GuestPublication(setOf(fixture.club.toLong(), fixture.other.toLong()))
            withGuestApp(
                source,
                fixture,
                publication = publication,
                showcase = true,
                musicClock = Clock.systemUTC(),
                guestTime = Instant.now().plusSeconds(30),
            ) {
                action(source, fixture)
            }
        }

    private suspend fun ApplicationTestBuilder.grantMusic(
        fixture: Fixture,
        issuer: Long = SECOND_MANAGER,
        permission: String = "music.publish",
    ) {
        val roster = "$C/clubs/${fixture.club}/managers"
        val state = ok(roster, issuer)
        val assignment =
            state["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                it.string("role") == "FLOOR_MANAGER"
            }
        val grant =
            obj(
                "action" to "guest_program_access",
                "permission" to permission,
                "expectedVersion" to state.string("version"),
                "assignmentId" to assignment.string("id"),
            )
        ok(roster, issuer, JsonObject(grant + ("enabled" to JsonPrimitive(true))))
    }

    private fun seedRelease(
        source: DataSource,
        club: String,
        id: String,
    ) {
        val account = source.scalar("SELECT id FROM users WHERE telegram_user_id=$SECOND_MANAGER")
        val date = Instant.now()
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "INSERT INTO music_assets(id,kind,bytes,content_type,sha256,size_bytes,created_at,updated_at) " +
                        "VALUES ($id,'AUDIO',?,'audio/mpeg',?,3,'$date','$date')",
                ).use {
                    it.setBytes(1, byteArrayOf(73, 68, 51))
                    it.setString(2, "0".repeat(64))
                    it.executeUpdate()
                }
            connection.createStatement().use { sql ->
                sql.executeUpdate(
                    "INSERT INTO music_items(id,club_id,title,dj,source_type,audio_asset_id,published_at) " +
                        "VALUES ($id,$club,'Релиз $id','Артист','FILE',$id,'$date')",
                )
                sql.executeUpdate(
                    "INSERT INTO club_music_releases(item_id,club_id,creation_key,rights_confirmed_by," +
                        "rights_confirmed_at) " +
                        "VALUES ($id,$club,'${UUID.randomUUID()}',$account,'$date')",
                )
            }
        }
    }

    private fun vendor(source: DataSource): String =
        if (source.connection.use { it.metaData.databaseProductName == "PostgreSQL" }) "postgresql" else "h2"

    private suspend fun ApplicationTestBuilder.publicOrder(path: String): List<String> =
        ok(path, CABINET_GUEST)["items"]!!.jsonArray.map { it.jsonObject.string("id") }

    private fun doc(
        title: String,
        items: List<String>,
        revision: String? = null,
    ) = buildJsonObject {
        put("title", title)
        put("releaseIds", JsonArray(items.map(::JsonPrimitive)))
        if (revision != null) put("revision", revision)
    }

    private fun publish(
        revision: String,
        value: Boolean,
    ) = JsonObject(mapOf("revision" to JsonPrimitive(revision), "publish" to JsonPrimitive(value)))

    private fun guest(club: String) = "/api/guest-club-music/$club/playlists"

    private fun staff(club: String) = "/api/client/clubs/$club/music-playlists"

    private companion object {
        const val TRACK = "51201"
        const val SET = "51202"
        const val FOREIGN_TRACK = "51203"
    }
}

@Tag("it")
class GuestMusicPlaylistRoutesPostgresIT : GuestMusicPlaylistRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
