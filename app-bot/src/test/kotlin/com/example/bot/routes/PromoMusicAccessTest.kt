package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import javax.sql.DataSource
import kotlin.test.assertEquals

open class PromoMusicAccessTest : PromoCollectionsFixture() {
    @Test
    fun `club list editing and music upload stay independently revocable`() =
        collection { f, _ ->
            val desk = path(f)
            val (team, _) = connect(f)
            val music = "/api/guest-club-music/" + f.club + "/staff"
            val roster = "$C/clubs/" + f.club + "/managers"
            val draft = obj("type" to "SET", "title" to "После полуночи", "artist" to "Резидент")
            assertEquals(HttpStatusCode.NotFound, requestAs(music, THIRD_MANAGER, draft).status)
            setUpload(roster, true)
            assertEquals(HttpStatusCode.NotFound, requestAs(desk, THIRD_MANAGER).status)
            allowEditor(desk, team, true)
            assertEquals("true", ok(music, THIRD_MANAGER).string("upload"))
            assertEquals("false", ok(music, THIRD_MANAGER).string("publish"))
            ok(desk, THIRD_MANAGER, policy(f, "OPEN", team, "5"))
            setUpload(roster, false)
            assertEquals(HttpStatusCode.NotFound, requestAs(music, THIRD_MANAGER, draft).status)
            assertEquals("true", ok(desk, THIRD_MANAGER).string("edit"))
            val previous = policy(f, "CLOSED", team)
            setUpload(roster, true)
            allowEditor(desk, team, false)
            assertEquals(HttpStatusCode.Conflict, requestAs(desk, THIRD_MANAGER, previous).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(desk, THIRD_MANAGER, policy(f, "CLOSED", team)).status)
            assertEquals(HttpStatusCode.NotFound, requestAs(desk, THIRD_MANAGER).status)
            assertEquals("true", ok(music, THIRD_MANAGER).string("upload"))
            val foreignMusic = "/api/guest-club-music/" + f.other + "/staff"
            assertEquals(HttpStatusCode.NotFound, requestAs(foreignMusic, THIRD_MANAGER).status)
        }

    private suspend fun ApplicationTestBuilder.setUpload(
        roster: String,
        enabled: Boolean,
    ) {
        val data = ok(roster, SECOND_MANAGER)
        val assignment =
            data["assignments"]!!.jsonArray.map { it.jsonObject }.single {
                it.string("role") == "FLOOR_MANAGER"
            }
        val change =
            obj(
                "action" to "guest_program_access",
                "expectedVersion" to data.string("version"),
                "assignmentId" to assignment.string("id"),
                "permission" to "music.upload",
            )
        ok(roster, SECOND_MANAGER, JsonObject(change + ("enabled" to JsonPrimitive(enabled))))
    }
}

@Tag("it")
class PromoMusicAccessPostgresIT : PromoMusicAccessTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
