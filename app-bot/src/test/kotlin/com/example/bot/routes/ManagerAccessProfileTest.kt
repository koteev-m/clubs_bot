package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.util.UUID
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class ManagerAccessProfileTest : ClientManagerRoutesFixture() {
    private val desk = "client.club.operations.read"
    private val bookings = "client.club.operations.booking.write"
    private val deposits = "client.club.operations.deposit.record"
    private val tasks = "client.club.tasks.receive"
    private val notices = "client.club.notices.personal"
    private val title = "Работа с афишами"

    private fun proposal(
        roster: JsonObject,
        vararg permissions: String,
    ) = buildJsonObject {
        put("action", "invite")
        put("role", "FLOOR_MANAGER")
        put("recipientLabel", "Сотрудник")
        put("positionTitle", title)
        put("expectedVersion", roster.string("version"))
        put("managerActions", JsonArray(permissions.map(::JsonPrimitive)))
    }

    private fun JsonObject.worker() = getValue("assignments").jsonArray.single().jsonObject

    private fun change(
        roster: JsonObject,
        vararg delta: Pair<String, Boolean>,
    ) = buildJsonObject {
        put("action", "access_set")
        put("confirmed", true)
        put("expectedVersion", roster.string("version"))
        put("assignmentId", roster.worker().string("id"))
        put("expectedAssignmentVersion", roster.worker().string("version"))
        put("positionTitle", "Управляющий клуба")
        put(
            "changes",
            JsonArray(
                delta.map { (code, enabled) ->
                    buildJsonObject {
                        put("permission", code)
                        put("enabled", enabled)
                    }
                },
            ),
        )
    }

    private suspend fun ApplicationTestBuilder.setupManager(source: DataSource): Pair<String, String> {
        val (club, other) = business(source)
        val path = "$C/clubs/$club"
        claim(invite("$path/managers", RECIPIENT, "CLUB_MANAGER"), FOREIGN)
        return path to "$C/clubs/$other"
    }

    @Test
    fun `content-only invitation does not open the night desk or grant the authority in its title`() =
        database { source ->
            withApp(source) {
                val (base, other) = setupManager(source)
                val path = "$base/managers"
                val offer =
                    proposal(
                        ok(path, FOREIGN),
                        "photo.reports.prepare",
                        "photo.reports.publish",
                        "music.playlists.prepare",
                        "music.playlists.publish",
                        "client.club.showcase.write",
                        "client.club.posters.write",
                    )
                val accepted = claim(ok(path, FOREIGN, offer), SECOND_MANAGER)
                assertEquals(title, accepted.string("positionTitle"))
                val view = ok(path, FOREIGN)
                assertEquals(title, view.worker().string("positionTitle"))
                val edited = ok(path, FOREIGN, change(view))
                assertEquals("Управляющий клуба", edited.worker().string("positionTitle"))
                val profile = ok("$base/profile", SECOND_MANAGER)
                val permissions = profile.getValue("permissions").jsonArray
                assertFalse(JsonPrimitive("client.club.calendar.write") in permissions)
                assertFalse(JsonPrimitive("client.club.profile.write") in permissions)
                assertTrue(JsonPrimitive("client.club.posters.write") in permissions)
                assertTrue(JsonPrimitive("client.club.showcase.write") in permissions)
                assertFalse(permissions.any { "operations." in it.toString() })
                assertFalse("staffTaskPendingCount" in profile)
                assertFalse("staffNoticeCategories" in profile)
                val extras = profile.getValue("guestProgramPermissions").jsonArray
                assertTrue(JsonPrimitive("photo.reports.prepare") in extras)
                assertTrue(JsonPrimitive("music.playlists.prepare") in extras)
                assertFalse(JsonPrimitive("club.news.send") in extras)
                for (url in listOf(
                    path,
                    "$other/profile",
                    "$base/operations",
                    "$base/finance/template",
                    "$base/operations/financial-reports",
                    "$base/staff-tasks",
                )) {
                    assertEquals(HttpStatusCode.NotFound, requestAs(url, SECOND_MANAGER).status, url)
                }
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$base/operations", SECOND_MANAGER, obj("action" to "create_booking")).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(path, SECOND_MANAGER, change(edited, desk to true)).status,
                )
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs("$other/managers", FOREIGN, change(edited, desk to true)).status,
                )
            }
        }

    @Test
    fun `roster changes are atomic revoke subscription authority and never create subscriptions`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                val settings = "$base/staff-notices/settings"
                val actions = proposal(ok(path, FOREIGN), desk, bookings, tasks, notices)
                claim(ok(path, FOREIGN, actions), SECOND_MANAGER)
                val initial = ok(path, FOREIGN)
                val profile = ok("$base/profile", SECOND_MANAGER)
                assertTrue("staffTaskPendingCount" in profile)
                assertTrue(JsonPrimitive(bookings) in profile.getValue("permissions").jsonArray)
                assertFalse(JsonPrimitive(deposits) in profile.getValue("permissions").jsonArray)
                assertEquals(JsonPrimitive(false), ok(settings, SECOND_MANAGER)["BOOKINGS"])
                val optIn =
                    buildJsonObject {
                        put("category", "BOOKINGS")
                        put("enabled", true)
                    }
                assertEquals(JsonPrimitive(true), ok(settings, SECOND_MANAGER, optIn)["BOOKINGS"])
                val invalid = change(initial, bookings to false, "client.club.finance.write" to true)
                assertEquals(HttpStatusCode.Forbidden, requestAs(path, FOREIGN, invalid).status)
                assertEquals(initial, ok(path, FOREIGN))
                val key = UUID.randomUUID().toString()
                val remove = change(initial, bookings to false, desk to false, tasks to false, notices to false)
                val reduced = ok(path, FOREIGN, remove, key = key)
                assertEquals(reduced, ok(path, FOREIGN, remove, key = key))
                assertEquals(HttpStatusCode.Conflict, requestAs(path, FOREIGN, remove).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/operations", SECOND_MANAGER).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(settings, SECOND_MANAGER, optIn).status)
                assertFalse("staffTaskPendingCount" in ok("$base/profile", SECOND_MANAGER))
                val returned = ok(path, FOREIGN, change(reduced, desk to true, notices to true))
                assertEquals(JsonPrimitive(false), ok(settings, SECOND_MANAGER)["BOOKINGS"])
                assertEquals(returned, ok(path, FOREIGN, remove, key = key))
                assertFalse(
                    JsonPrimitive(bookings) in ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray,
                )
            }
        }

    @Test
    fun `invitation acceptance audits the exact issuer and access once on replay`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                val offer = proposal(ok(path, FOREIGN), "support.view", "invitations.deliver", "music.upload")
                val issued = ok(path, FOREIGN, offer)
                val resolved =
                    ok(
                        "$C/manager-invitations/resolve",
                        SECOND_MANAGER,
                        obj(
                            "token" to issued.string("token"),
                        ),
                    )
                val body = obj("token" to issued.string("token"), "expectedVersion" to resolved.string("version"))
                val claim = "$C/manager-invitations/${resolved.string("id")}/claim"
                val key = UUID.randomUUID().toString()
                repeat(2) { ok(claim, SECOND_MANAGER, body, key = key) }
                val worker = ok(path, FOREIGN).worker()
                val records = "FROM audit_log WHERE action='client.manager.profile.set'"
                assertEquals("1", source.scalar("SELECT COUNT(*) $records"))
                val metadata =
                    kotlinx.serialization.json.Json
                        .parseToJsonElement(
                            source.scalar("SELECT metadata_json $records"),
                        ).jsonObject
                assertEquals(resolved.string("id"), metadata.string("invitationId"))
                assertEquals(worker.string("id"), metadata.string("assignmentId"))
                assertEquals(
                    source.scalar("SELECT id FROM users WHERE telegram_user_id=$FOREIGN"),
                    metadata.string("issuerUserId"),
                )
                assertEquals(offer["managerActions"]!!.jsonArray.toSet(), metadata["actions"]!!.jsonArray.toSet())
                assertEquals(JsonArray(listOf(JsonPrimitive("support.view"))), worker["supportPermissions"])
            }
        }

    @Test
    fun `every offered action survives acceptance and a single edit can remove all of them`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                val initial = ok(path, FOREIGN)
                val available = initial.getValue("managerOptions").jsonArray
                val actions = available.map { (it as JsonPrimitive).content }.toTypedArray()
                assertTrue(deposits in actions && "client.club.operations.analytics.read" in actions)
                assertTrue("club.news.send" in actions && "client.club.calendar.write" in actions)
                val offer = proposal(initial, *actions)
                claim(ok(path, FOREIGN, offer), SECOND_MANAGER)
                val granted = ok(path, FOREIGN)
                val options = granted.worker().getValue("accessOptions").jsonArray
                assertEquals(available.toSet(), options.map { it.jsonObject.getValue("permission") }.toSet())
                assertTrue(options.all { it.jsonObject["enabled"] == JsonPrimitive(true) })
                val permissions = ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray
                assertTrue(JsonPrimitive(deposits) in permissions)
                assertTrue(JsonPrimitive("client.club.operations.analytics.read") in permissions)
                assertFalse(JsonPrimitive("client.club.operations.financial_reports.read") in permissions)
                assertTrue(JsonPrimitive("client.club.finance.shift.manage") in permissions)
                assertTrue(JsonPrimitive("client.club.finance.shift.close") in permissions)
                val changes = actions.map { it to false }.toTypedArray()
                val removed = ok(path, FOREIGN, change(granted, *changes)).worker()
                val remaining = removed.getValue("accessOptions").jsonArray
                assertEquals(options.size, remaining.size)
                assertTrue(remaining.all { it.jsonObject["enabled"] == JsonPrimitive(false) })
                val updated = ok("$base/profile", SECOND_MANAGER)
                assertTrue(updated.getValue("permissions").jsonArray.none { it in available })
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/operations", SECOND_MANAGER).status)
            }
        }

    @Test
    fun `rejected proposals and a revoked issuer cannot create grants`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                val initial = ok(path, FOREIGN)
                for (invalid in listOf(
                    "client.club.operations.team.manage",
                    "channels.post",
                    "client.club.operations.financial_reports.read",
                )) {
                    assertEquals(HttpStatusCode.Forbidden, requestAs(path, FOREIGN, proposal(initial, invalid)).status)
                }
                for (invalid in listOf(
                    proposal(initial, desk, desk),
                    proposal(initial, deposits),
                    proposal(initial, bookings),
                )) {
                    assertEquals(HttpStatusCode.BadRequest, requestAs(path, FOREIGN, invalid).status)
                }
                val issued = ok(path, FOREIGN, proposal(initial, "club.news.send"))
                val owner = ok(path, RECIPIENT)
                ok(path, RECIPIENT, revokeSource(owner, owner.worker(), "revoke_assignment"))
                assertEquals(
                    HttpStatusCode.NotFound,
                    requestAs(
                        "$C/manager-invitations/resolve",
                        SECOND_MANAGER,
                        obj("token" to issued.string("token")),
                    ).status,
                )
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/profile", SECOND_MANAGER).status)
            }
        }

    @Test
    fun `disabling tasks in one of two roles cannot resurrect a previous subscription`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val roster = "$base/managers"
                val settings = "$base/staff-notices/settings"
                claim(ok(roster, FOREIGN, proposal(ok(roster, FOREIGN), tasks, notices)), SECOND_MANAGER)
                claim(invite(roster, FOREIGN, "PROMOTER"), SECOND_MANAGER)

                suspend fun manager(): JsonObject {
                    val current = ok(roster, FOREIGN)
                    val floor =
                        current.getValue("assignments").jsonArray.filter {
                            it.jsonObject.string("role") ==
                                "FLOOR_MANAGER"
                        }
                    return JsonObject(current + ("assignments" to JsonArray(floor)))
                }
                val optIn =
                    buildJsonObject {
                        put("category", "TASKS")
                        put("enabled", true)
                    }
                assertEquals(JsonPrimitive(true), ok(settings, SECOND_MANAGER, optIn)["TASKS"])
                ok(roster, FOREIGN, change(manager(), tasks to false))
                assertEquals(JsonPrimitive(false), ok(settings, SECOND_MANAGER)["TASKS"])
                ok(roster, FOREIGN, change(manager(), tasks to true))
                assertEquals(JsonPrimitive(false), ok(settings, SECOND_MANAGER)["TASKS"])
            }
        }

    @Test
    fun `a missing registered capability fences the desk even for a pinned custom assignment`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val roster = "$base/managers"
                claim(ok(roster, FOREIGN, proposal(ok(roster, FOREIGN), desk, bookings)), SECOND_MANAGER)
                assertTrue(
                    JsonPrimitive(bookings) in ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray,
                )
                source.connection.use { db ->
                    db.prepareStatement("DELETE FROM permissions WHERE code=?").use {
                        it.setString(1, bookings)
                        assertEquals(1, it.executeUpdate())
                    }
                }
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/operations", SECOND_MANAGER).status)
            }
        }

    private val entrance = "client.club.entrance.work"
    private val shift = "client.club.finance.shift.manage"
    private val close = "client.club.finance.shift.close"

    private fun combined(
        view: JsonObject,
        vararg delta: Pair<String, Boolean>,
    ): JsonObject {
        val entries = view.getValue("assignments").jsonArray.map { it.jsonObject }
        val anchor = entries.single { it.string("role") == "FLOOR_MANAGER" }
        val one = JsonObject(view + ("assignments" to JsonArray(listOf(anchor))))
        val versions = entries.associate { it.string("id") to it.getValue("version") }
        return JsonObject(change(one, *delta) + ("managerSources" to JsonObject(versions)))
    }

    @Test
    fun `new booking actions follow the existing desk when a content invitation adds a floor source`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                claim(invite(path, FOREIGN, "ENTRANCE_MANAGER"), SECOND_MANAGER)
                ok(path, FOREIGN, change(ok(path, FOREIGN), desk to true, "client.club.operations.seat" to true))
                val poster = "client.club.posters.write"
                claim(ok(path, FOREIGN, proposal(ok(path, FOREIGN), poster)), SECOND_MANAGER)
                val both = ok(path, FOREIGN)
                val updated = ok(path, FOREIGN, combined(both, bookings to true))
                val rights = ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray
                for (action in listOf(bookings, desk, poster)) assertTrue(JsonPrimitive(action) in rights)
                ok(path, FOREIGN, combined(updated, bookings to false))
                val after = ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray
                assertFalse(JsonPrimitive(bookings) in after)
                assertTrue(JsonPrimitive(poster) in after)
            }
        }

    @Test
    fun `split seat money and notice permissions must all stay live on their own sources`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                val seat = "client.club.operations.seat"
                val money = "client.club.operations.table_money.read"
                claim(invite(path, FOREIGN, "ENTRANCE_MANAGER"), SECOND_MANAGER)
                ok(path, FOREIGN, change(ok(path, FOREIGN), desk to true, seat to true))
                claim(ok(path, FOREIGN, proposal(ok(path, FOREIGN), desk, money)), SECOND_MANAGER)
                val both = ok(path, FOREIGN)
                val grant = ok(path, FOREIGN, combined(both, deposits to true))
                val user = ok("$base/profile", SECOND_MANAGER)
                assertTrue(JsonPrimitive(deposits) in user.getValue("permissions").jsonArray)
                val settings = "$base/staff-notices/settings"
                val optIn =
                    buildJsonObject {
                        put("category", "BOOKINGS")
                        put("enabled", true)
                    }
                assertEquals(JsonPrimitive(true), ok(settings, SECOND_MANAGER, optIn)["BOOKINGS"])
                val entry =
                    grant.getValue("assignments").jsonArray.single {
                        it.jsonObject.string("role") == "ENTRANCE_MANAGER"
                    }
                ok(path, FOREIGN, revokeSource(grant, entry.jsonObject, "revoke_assignment"))
                val after = ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray
                assertTrue(JsonPrimitive(money) in after)
                assertFalse(JsonPrimitive(deposits) in after || JsonPrimitive(seat) in after)
                ok(path, FOREIGN, change(ok(path, FOREIGN), seat to true))
                val returned = ok("$base/profile", SECOND_MANAGER).getValue("permissions").jsonArray
                assertTrue(JsonPrimitive(seat) in returned)
                assertFalse(JsonPrimitive(deposits) in returned)
                assertEquals(HttpStatusCode.NotFound, requestAs(settings, SECOND_MANAGER, optIn).status)
            }
        }

    @Test
    fun `revoking only the notice source cannot reactivate consent when the other source later gets notices`() =
        database { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                val settings = "$base/staff-notices/settings"
                claim(invite(path, FOREIGN, "ENTRANCE_MANAGER"), SECOND_MANAGER)
                claim(ok(path, FOREIGN, proposal(ok(path, FOREIGN), desk)), SECOND_MANAGER)
                val optIn =
                    buildJsonObject {
                        put("category", "BOOKINGS")
                        put("enabled", true)
                    }
                assertEquals(JsonPrimitive(true), ok(settings, SECOND_MANAGER, optIn)["BOOKINGS"])
                val both = ok(path, FOREIGN)
                val renamed = ok(path, FOREIGN, combined(both))
                assertEquals(JsonPrimitive(true), ok(settings, SECOND_MANAGER)["BOOKINGS"])
                val entry =
                    renamed
                        .getValue("assignments")
                        .jsonArray
                        .single { it.jsonObject.string("role") == "ENTRANCE_MANAGER" }
                ok(path, FOREIGN, revokeSource(renamed, entry.jsonObject, "revoke_assignment"))
                val count = source.scalar("SELECT COUNT(*) FROM staff_notice_preferences WHERE category='BOOKINGS'")
                assertEquals("0", count)
                ok(path, FOREIGN, change(ok(path, FOREIGN), notices to true))
                assertEquals(JsonPrimitive(false), ok(settings, SECOND_MANAGER)["BOOKINGS"])
            }
        }

    @Test
    fun `one employee keeps all three historical source ids with independently revocable directions`() =
        databaseAt("121") { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                for (role in listOf("FLOOR_MANAGER", "FINANCE_MANAGER", "ENTRANCE_MANAGER")) {
                    claim(invite(path, FOREIGN, role), SECOND_MANAGER)
                }
                upgradeClubFixture(source)
                val initial = ok(path, FOREIGN)
                val remove = combined(initial, entrance to false, close to false)
                val stale = JsonObject(remove + ("managerSources" to JsonObject(emptyMap())))
                assertEquals(HttpStatusCode.Conflict, requestAs(path, FOREIGN, stale).status)
                val next = ok(path, FOREIGN, remove)
                val profile = ok("$base/profile", SECOND_MANAGER)
                assertEquals("Управляющий клуба", profile.string("positionTitle"))
                assertTrue(profile["entranceAssigned"] != JsonPrimitive(true))
                val rights = profile.getValue("permissions").jsonArray
                assertTrue(JsonPrimitive(desk) in rights && JsonPrimitive(shift) in rights)
                assertFalse(JsonPrimitive(close) in rights)
                assertEquals(HttpStatusCode.Conflict, requestAs(path, FOREIGN, remove).status)
                val final = ok(path, FOREIGN, combined(next, shift to false, entrance to true))
                val remaining = ok("$base/profile", SECOND_MANAGER)
                assertEquals(JsonPrimitive(true), remaining["entranceAssigned"])
                assertFalse(JsonPrimitive(shift) in remaining.getValue("permissions").jsonArray)
                assertTrue(JsonPrimitive(deposits) in remaining.getValue("permissions").jsonArray)
                assertEquals(3, final.getValue("assignments").jsonArray.size)
                assertEquals(remove["managerSources"], combined(final, desk to true)["managerSources"])
                val primary =
                    final
                        .getValue("assignments")
                        .jsonArray
                        .single { it.jsonObject.string("role") == "FLOOR_MANAGER" }
                        .jsonObject
                val revoke = revokeSource(final, primary, "revoke_assignment")
                val full = JsonObject(revoke + ("managerSources" to remove.getValue("managerSources")))
                val revoked = ok(path, FOREIGN, full)
                assertTrue(revoked.getValue("assignments").jsonArray.isEmpty())
                assertEquals(3, revoked.getValue("revokedAssignments").jsonArray.size)
                assertEquals(HttpStatusCode.NotFound, requestAs("$base/profile", SECOND_MANAGER).status)
            }
        }

    @Test
    fun `V123 keeps active and pending V121 packages until a scoped explicit edit`() =
        databaseAt("121") { source ->
            withApp(source) {
                val (base, _) = setupManager(source)
                val path = "$base/managers"
                claim(invite(path, FOREIGN, "FLOOR_MANAGER"), SECOND_MANAGER)
                val pending = invite(path, FOREIGN, "FLOOR_MANAGER")
                invite(path, FOREIGN, "FINANCE_MANAGER")

                suspend fun rights(user: Long) = ok("$base/profile", user).getValue("permissions").jsonArray.toSet()
                val original = rights(SECOND_MANAGER)
                assertTrue(JsonPrimitive(deposits) in original)
                upgradeClubFixture(source)
                assertEquals(original, rights(SECOND_MANAGER))
                val current = ok(path, FOREIGN)
                val finance =
                    current
                        .getValue("invitations")
                        .jsonArray
                        .single {
                            it.jsonObject.string("role") == "FINANCE_MANAGER"
                        }.jsonObject
                val prior = finance.getValue("permissions").jsonArray
                assertTrue(JsonPrimitive(shift) in prior && JsonPrimitive(close) in prior)
                ok(path, FOREIGN, change(current, deposits to false))
                assertEquals(original - JsonPrimitive(deposits), rights(SECOND_MANAGER))
                claim(pending, THIRD_MANAGER)
                assertEquals(original, rights(THIRD_MANAGER))
            }
        }
}

@Tag("it")
class ManagerAccessProfilePostgresIT : ManagerAccessProfileTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
