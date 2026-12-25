package com.example.bot.routes

import com.example.bot.data.club.GuestListDbRepository
import com.example.bot.data.club.GuestListEntryDbRepository
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.jetbrains.exposed.sql.Database
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

open class PromoterGuestListsRoutesTest : ClientManagerRoutesFixture() {
    @Test
    fun `independent grants, scoped lists and replay keep names separate`() =
        database { source ->
            val clock = DeskClock()
            withApp(source, clock) {
                val (club, other) = business(source)
                seedPreviousCalendar(source, club)
                val root = "$C/clubs/$club"
                val roster = "$root/managers"
                val path = "$root/promoter/guest-lists"
                claim(invite(roster, RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite(roster, SECOND_MANAGER, "PROMOTER"), THIRD_MANAGER)
                claim(invite(roster, SECOND_MANAGER, "PROMOTER"), FOREIGN)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER).status)
                val booking = "client.club.promoter.booking"
                val lists = "client.club.promoter.guest_lists"

                suspend fun capabilities(user: Long) =
                    ok("$root/profile", user)
                        .getValue("permissions")
                        .jsonArray
                        .map { it.jsonPrimitive.content }
                        .filter { it.startsWith("client.club.promoter.") || it.startsWith("client.club.operations.") }
                        .toSet()

                assertEquals(emptySet(), capabilities(THIRD_MANAGER))
                delegate(roster, THIRD_MANAGER, booking)
                assertEquals(setOf(booking), capabilities(THIRD_MANAGER))
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER).status)
                delegate(roster, THIRD_MANAGER)
                delegate(roster, FOREIGN)
                assertEquals(setOf(booking, lists), capabilities(THIRD_MANAGER))
                assertEquals(setOf(lists), capabilities(FOREIGN))

                val nightId = formNight(root, clock, THIRD_MANAGER)
                val create = obj("action" to "create", "nightId" to nightId, "title" to "Friday")
                val key = UUID.randomUUID().toString()
                val first = ok(path, THIRD_MANAGER, create, key = key)
                assertEquals(first, ok(path, THIRD_MANAGER, create, key = key))
                val id = first.string("id")
                assertEquals(1, ok(path, THIRD_MANAGER).getValue("lists").jsonArray.size)
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/$id", FOREIGN).status)
                assertTrue(ok(path, FOREIGN).getValue("lists").jsonArray.isEmpty())
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$C/clubs/$other/promoter/guest-lists", THIRD_MANAGER).status,
                )
                assertEquals("Friday", ok(path, FOREIGN, create).string("title"))

                val names = JsonArray(listOf(JsonPrimitive("Анна Иванова"), JsonPrimitive("АННА  ИВАНОВА")))
                val add =
                    JsonObject(
                        obj("action" to "add", "listId" to id, "expectedVersion" to "1") + ("names" to names),
                    )
                assertEquals(HttpStatusCode.NotFound, requestAs(path, FOREIGN, add).status)
                assertEquals(HttpStatusCode.Conflict, requestAs(path, THIRD_MANAGER, add).status)
                assertTrue(ok("$path/$id", THIRD_MANAGER).entries().isEmpty())
                val confirm = JsonObject(add + ("allowDuplicates" to JsonPrimitive(true)))
                val addKey = UUID.randomUUID().toString()
                val saved = ok(path, THIRD_MANAGER, confirm, key = addKey)
                assertEquals(saved, ok(path, THIRD_MANAGER, confirm, key = addKey))
                assertEquals(HttpStatusCode.Conflict, requestAs(path, THIRD_MANAGER, confirm).status)
                assertEquals(2, saved.entries().size)
                assertEquals(
                    2,
                    saved
                        .entries()
                        .map { it.string("id") }
                        .distinct()
                        .size,
                )
                val invalid =
                    JsonObject(
                        add + ("expectedVersion" to JsonPrimitive(saved.string("version"))) +
                            ("names" to JsonArray(listOf(JsonPrimitive("Иван Иванов"), JsonPrimitive("12345")))),
                    )
                assertEquals(HttpStatusCode.BadRequest, requestAs(path, THIRD_MANAGER, invalid).status)
                assertEquals(2, ok("$path/$id", THIRD_MANAGER).entries().size)
                assertEquals(
                    "0",
                    source.scalar(
                        "SELECT COUNT(*) FROM guest_list_entries " +
                            "WHERE guest_list_id=$id AND telegram_user_id IS NOT NULL",
                    ),
                )
                assertEquals(
                    "1",
                    source.scalar(
                        "SELECT COUNT(*) FROM guest_lists l JOIN users u ON u.id=l.promoter_id WHERE l.id=$id " +
                            "AND l.club_id=$club AND l.canonical_night_id=$nightId " +
                            "AND u.telegram_user_id=$THIRD_MANAGER",
                    ),
                )
                val legacy = Database.connect(source)
                assertNull(GuestListDbRepository(legacy).findById(id.toLong()))
                assertTrue(GuestListDbRepository(legacy).listByClub(club.toLong()).isEmpty())
                val entryId =
                    saved
                        .entries()
                        .first()
                        .string("id")
                        .toLong()
                assertNull(GuestListEntryDbRepository(legacy).findById(entryId))
                exerciseEdits(source, path, saved, club)
                revoke(roster, THIRD_MANAGER)
                assertEquals(setOf(booking), capabilities(THIRD_MANAGER))
                assertEquals(HttpStatusCode.NotFound, requestAs("$path/$id", THIRD_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(path, THIRD_MANAGER, create, key = key).status)
            }
        }

    private suspend fun ApplicationTestBuilder.formNight(
        root: String,
        clock: DeskClock,
        user: Long,
    ): String {
        val hall = ok("$root/halls", SECOND_MANAGER, obj("name" to "Main"))["halls"]!!.jsonArray.single().jsonObject
        ok(
            "$root/halls/${hall.string("id")}/tables",
            SECOND_MANAGER,
            JsonObject(
                obj("label" to "Table", "expectedVersion" to hall.string("layoutRevision"), "minDeposit" to "1000") +
                    mapOf("tableNumber" to JsonPrimitive(1), "capacity" to JsonPrimitive(6)),
            ),
        )
        val calendar = ok("$root/calendar", SECOND_MANAGER)
        val zone = ZoneId.of(calendar.string("timezone"))
        val start = clock.instant().plusSeconds(120).truncatedTo(ChronoUnit.MINUTES)
        ok(
            "$root/calendar",
            SECOND_MANAGER,
            calendarChange(calendar, start, start.plusSeconds(3600), zone),
            HttpMethod.Patch,
        )
        return ok("$root/promoter/guest-lists", user)
            .getValue("nights")
            .jsonArray
            .single()
            .jsonObject
            .string("id")
    }

    private suspend fun ApplicationTestBuilder.exerciseEdits(
        source: DataSource,
        path: String,
        saved: JsonObject,
        club: String,
    ) {
        val id = saved.string("id")
        val (first, second) = saved.entries()
        val edit = obj("listId" to id, "expectedVersion" to saved.string("version"), "entryId" to second.string("id"))
        val renamed =
            ok(path, THIRD_MANAGER, JsonObject(edit + obj("action" to "rename_entry", "name" to "Иван Петров")))
        assertEquals("Иван Петров", renamed.entries().last().string("name"))
        source.connection.use { connection ->
            connection
                .prepareStatement(
                    "INSERT INTO checkins(club_id,event_id,subject_type,subject_id," +
                        "method,result_status,occurred_at,created_at) " +
                        "SELECT club_id,event_id,'GUEST_LIST_ENTRY',?,'NAME','ARRIVED'," +
                        "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP " +
                        "FROM guest_lists WHERE id=?",
                ).use { statement ->
                    statement.setString(1, first.string("id"))
                    statement.setLong(2, id.toLong())
                    assertEquals(1, statement.executeUpdate())
                }
        }
        val rows = ok("$path/$id", THIRD_MANAGER).entries()
        assertEquals("ARRIVED", rows.first().string("status"))
        assertEquals("false", rows.first().string("editable"))
        assertEquals("ADDED", rows.last().string("status"))
        val remove =
            JsonObject(
                edit + obj("expectedVersion" to renamed.string("version"), "action" to "remove_entry"),
            )
        val removeArrived = JsonObject(remove + obj("entryId" to first.string("id")))
        assertEquals(HttpStatusCode.Conflict, requestAs(path, THIRD_MANAGER, removeArrived).status)
        val afterRemoval = ok(path, THIRD_MANAGER, remove)
        assertEquals(1, afterRemoval.entries().size)
        val addOne =
            JsonObject(
                obj("action" to "add", "listId" to id, "expectedVersion" to afterRemoval.string("version")) +
                    ("names" to JsonArray(listOf(JsonPrimitive("Новый гость")))),
            )
        assertEquals("Новый гость", ok(path, THIRD_MANAGER, addOne).entries().last().string("name"))
        assertEquals("1", source.scalar("SELECT COUNT(*) FROM checkins WHERE club_id=$club"))
        assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_visits WHERE club_id=$club"))
    }

    private suspend fun ApplicationTestBuilder.delegate(
        roster: String,
        telegram: Long,
        code: String = "client.club.promoter.guest_lists",
    ) {
        val (current, target) = assignment(roster, telegram)
        ok(
            roster,
            SECOND_MANAGER,
            JsonObject(
                obj(
                    "action" to "delegate",
                    "permission" to code,
                    "expectedVersion" to current.string("version"),
                    "assignmentId" to target.string("id"),
                    "expectedAssignmentVersion" to target.string("version"),
                ) + ("confirmed" to JsonPrimitive(true)),
            ),
        )
    }

    private suspend fun ApplicationTestBuilder.revoke(
        roster: String,
        telegram: Long,
    ) {
        val (current, target) = assignment(roster, telegram)
        val grant =
            target
                .getValue("delegations")
                .jsonArray
                .map { it.jsonObject }
                .single { it.string("permission") == "client.club.promoter.guest_lists" }
        ok(
            roster,
            SECOND_MANAGER,
            JsonObject(
                obj(
                    "action" to "revoke_delegation",
                    "expectedVersion" to current.string("version"),
                    "assignmentId" to target.string("id"),
                    "expectedAssignmentVersion" to target.string("version"),
                    "delegationId" to grant.string("id"),
                    "expectedDelegationVersion" to grant.string("version"),
                ) + ("confirmed" to JsonPrimitive(true)),
            ),
        )
    }

    private suspend fun ApplicationTestBuilder.assignment(
        roster: String,
        telegram: Long,
    ): Pair<JsonObject, JsonObject> {
        val current = ok(roster, SECOND_MANAGER)
        val target =
            current
                .getValue("assignments")
                .jsonArray
                .map { it.jsonObject }
                .single { it.string("telegramUserId") == telegram.toString() }
        return current to target
    }

    private fun JsonObject.entries() = getValue("entries").jsonArray.map { it.jsonObject }
}

@Tag("it")
class PromoterGuestListsPostgresIT : PromoterGuestListsRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
