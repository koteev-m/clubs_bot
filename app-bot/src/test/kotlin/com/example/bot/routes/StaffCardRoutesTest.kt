package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.util.Base64
import javax.imageio.ImageIO
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private fun syntheticPng(color: Color): String {
    val image = BufferedImage(11, 23, BufferedImage.TYPE_INT_RGB)
    val g = image.createGraphics()
    g.color = color
    g.fillRect(0, 0, image.width, image.height)
    g.dispose()
    val buffer = ByteArrayOutputStream()
    ImageIO.write(image, "png", buffer)
    return Base64.getEncoder().encodeToString(buffer.toByteArray())
}

open class StaffCardRoutesTest : ClientManagerRoutesFixture() {
    private val mine = obj("action" to "mine")
    private val list = obj("action" to "list")

    private fun JsonObject.change(data: String?) =
        JsonObject(
            filterKeys { it in setOf("version", "scope") } +
                if (data == null) {
                    obj("action" to "remove")
                } else {
                    obj("action" to "save", "image" to data)
                },
        )

    private suspend fun ApplicationTestBuilder.revoke(
        path: String,
        role: String,
        who: Long = SECOND_MANAGER,
    ) {
        val roster = ok(path, who)
        val row =
            roster
                .getValue("assignments")
                .jsonArray
                .map { it.jsonObject }
                .single { it.string("role") == role }
        ok(path, who, revokeSource(roster, row, "revoke_assignment"))
    }

    private suspend fun ApplicationTestBuilder.hire(club: String) {
        val team = "$C/clubs/$club/managers"
        claim(invite(team, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
        claim(invite(team, SECOND_MANAGER, "FLOOR_MANAGER"), THIRD_MANAGER)
    }

    @Test
    fun privateVersionedImagesWithoutLoyalty() =
        database { source ->
            var path = ""
            var first = ""
            withApp(source) {
                val (club, other) = business(source)
                hire(club)
                path = "$C/clubs/$club/staff-card"
                val blank = ok(path, THIRD_MANAGER, mine)
                assertFalse("image" in blank)
                assertEquals(1, blank.getValue("assignments").jsonArray.size)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN, mine).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, list).status)
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/$other/staff-card", THIRD_MANAGER, mine).status,
                )
                assertEquals(
                    HttpStatusCode.UnsupportedMediaType,
                    requestAs(path, THIRD_MANAGER, blank.change("aGVsbG8=")).status,
                )
                val race =
                    coroutineScope {
                        listOf(Color.BLUE, Color.GREEN)
                            .map { color ->
                                async {
                                    requestAs(path, THIRD_MANAGER, blank.change(syntheticPng(color))).status
                                }
                            }.awaitAll()
                    }
                assertEquals(listOf(200, 409), race.map { it.value }.sorted())
                val current = ok(path, THIRD_MANAGER, mine)
                first = current.string("image")
                assertEquals("1", current.string("version"))
                assertFalse(first.contains("Exif"))
                assertTrue(ok(path, RECIPIENT, list).isEmpty())
            }
            withApp(source) {
                val current = ok(path, THIRD_MANAGER, mine)
                assertTrue(first == current.string("image"))
                val entry = ok(path, SECOND_MANAGER, list).entries.single()
                assertTrue(
                    entry.value.jsonObject
                        .string("image")
                        .length < first.length,
                )

                fun portrait(version: String) =
                    obj(
                        "action" to "portrait",
                        "assignment" to entry.key,
                        "version" to version,
                    )
                assertTrue(first == ok(path, SECOND_MANAGER, portrait("1")).string("image"))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN, portrait("1")).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, RECIPIENT, portrait("1")).status)
                val next = ok(path, THIRD_MANAGER, current.change(syntheticPng(Color.RED)))
                assertTrue(first != next.string("image"))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER, portrait("1")).status)
                assertEquals(HttpStatusCode.Conflict, requestAs(path, THIRD_MANAGER, current.change(null)).status)
                val last = ok(path, THIRD_MANAGER, next.change(null))
                assertFalse("image" in last)
                assertEquals("3", last.string("version"))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER, portrait("2")).status)
                assertTrue(ok(path, SECOND_MANAGER, list).isEmpty())
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM club_staff_photo_history"))
                assertEquals(
                    "0",
                    source.scalar(
                        "SELECT COUNT(*) FROM club_staff_photos WHERE portrait IS NOT NULL OR thumbnail IS NOT NULL",
                    ),
                )
            }
        }

    @Test
    fun onlyAnUnbrokenAssignmentChainKeepsTheClubPortrait() =
        database { source ->
            withApp(source) {
                val (club, other) = business(source)
                hire(club)
                hire(other)
                val team = "$C/clubs/$club/managers"
                val path = "$C/clubs/$club/staff-card"
                val neighbour = "$C/clubs/$other/staff-card"
                val initial = ok(path, THIRD_MANAGER, mine)
                val photo = ok(path, THIRD_MANAGER, initial.change(syntheticPng(Color.RED)))
                assertFalse("image" in ok(neighbour, THIRD_MANAGER, mine))
                val another =
                    ok(neighbour, THIRD_MANAGER, ok(neighbour, THIRD_MANAGER, mine).change(syntheticPng(Color.BLUE)))
                claim(invite(team, SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
                assertEquals(2, ok(path, THIRD_MANAGER, mine).getValue("assignments").jsonArray.size)
                assertEquals(2, ok(path, SECOND_MANAGER, list).size)
                assertEquals(HttpStatusCode.Conflict, requestAs(path, THIRD_MANAGER, photo.change(null)).status)
                revoke(team, "FLOOR_MANAGER")
                assertTrue(photo.string("image") == ok(path, THIRD_MANAGER, mine).string("image"))
                revoke(team, "PROMOTER")
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, mine).status)
                assertEquals(
                    "1",
                    source.scalar("SELECT COUNT(*) FROM club_staff_photo_history WHERE action='ACCESS_ENDED'"),
                )
                claim(invite(team, SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
                val rehired = ok(path, THIRD_MANAGER, mine)
                assertFalse("image" in rehired)
                assertEquals(
                    HttpStatusCode.Conflict,
                    requestAs(path, THIRD_MANAGER, initial.change(syntheticPng(Color.RED))).status,
                )
                assertTrue(another.string("image") == ok(neighbour, THIRD_MANAGER, mine).string("image"))
                ok(path, THIRD_MANAGER, rehired.change(syntheticPng(Color.BLACK)))
                val previous = ok(path, SECOND_MANAGER, list).keys.single()
                revoke(team, "CLUB_MANAGER", RECIPIENT)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER, list).status)
                val find = obj("action" to "portrait", "assignment" to previous, "version" to "3")
                assertEquals(HttpStatusCode.NotFound, requestAs(path, SECOND_MANAGER, find).status)
                assertTrue("image" in ok(path, THIRD_MANAGER, mine))
                assertTrue("image" in ok(neighbour, THIRD_MANAGER, mine))
            }
        }
}

@Tag("it")
class StaffCardRoutesPostgresIT : StaffCardRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
