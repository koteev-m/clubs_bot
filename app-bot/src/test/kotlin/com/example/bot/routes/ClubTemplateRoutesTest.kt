package com.example.bot.routes

import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

open class ClubTemplateRoutesTest : ClientOnboardingRoutesTestBase() {
    private val config =
        Json
            .parseToJsonElement(
                """
                {
                    "weekly":{"days":[3,6],"open":"21:00","close":"05:30"},
                    "booking":{"holdMinutes":12,"cutoffMinutes":45,"retentionMinutes":20},
                    "tables":{"count":3,"capacity":5,"minDeposit":"2500.50"},
                    "finance":{"group":"Bar","articles":["Kitchen","Drinks"],"bracelets":["Standard"]},
                    "modules":{"earlyWindowMinutes":40}
                }
                """.trimIndent(),
            ).jsonObject

    private fun draft(base: String? = null) =
        buildJsonObject {
            put("name", "Late nights")
            put("settings", config)
            if (base != null) {
                put("baseId", base)
                put("basePublished", true)
            }
        }

    private suspend fun ApplicationTestBuilder.network(user: Long = RECIPIENT): String {
        val invite = ok("$P/invitations", OWNER, obj("clientName" to "Network $user", "recipientLabel" to "Owner"))
        ok(
            "$C/invitations/${invite.string("id")}/claim",
            user,
            obj("token" to invite.string("token"), "expectedVersion" to invite.string("version")),
        )
        val id = invite.string("clientId")
        val member =
            ok("$P/clients/$id", OWNER)
                .getValue("members")
                .jsonArray
                .single()
                .jsonObject
        val path = "$P/clients/$id/members/${member.string("userId")}/business-owner"
        assertEquals(HttpStatusCode.NotFound, requestAs("$C/clients/$id/templates", user).status)
        ok(path, OWNER, version(member))
        return "$C/clients/$id/templates"
    }

    private fun confirm(id: String) =
        buildJsonObject {
            put("revisionId", id)
            put("confirmed", true)
        }

    private fun place(name: String) =
        obj("venueName" to name, "countryCode" to "RU", "cityId" to "524901", "address" to "Test Street 8")

    private fun selection(
        id: String,
        venue: String = "First",
    ) = buildJsonObject {
        put("venue", place(venue))
        put("revisionId", id)
    }

    private suspend fun ApplicationTestBuilder.plan(
        path: String,
        id: String,
        name: String = "First",
    ): JsonObject {
        val body = selection(id, name)
        val preview = ok("$path/preview", RECIPIENT, body)
        assertEquals("Europe/Moscow", preview.getValue("venue").jsonObject.string("timezone"))
        assertEquals(config, preview.getValue("revision").jsonObject["settings"])
        return JsonObject(body + confirm(id) + ("previewId" to preview.getValue("previewId")))
    }

    @Test
    fun `scoped versions persist with fresh authorization and a strictly allowlisted schema`() =
        database { source ->
            withApp(source) {
                val root = network()
                val other = network(FOREIGN)
                val id = ok(root, RECIPIENT, draft(), key = "lost-save").string("id")
                assertEquals(id, ok(root, RECIPIENT, draft(), key = "lost-save").string("id"))
                assertEquals(HttpStatusCode.NotFound, requestAs(root, FOREIGN).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(root, OWNER, draft()).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$other/publish", FOREIGN, confirm(id)).status)
                assertEquals(HttpStatusCode.Conflict, requestAs("$root/preview", RECIPIENT, selection(id)).status)
                listOf(
                    config + obj("clubId" to "1"),
                    config + ("finance" to obj("operations" to "forbidden")),
                    config + ("tables" to JsonObject(config.getValue("tables").jsonObject + obj("guest" to "no"))),
                    config + ("modules" to obj("secret" to "synthetic")),
                    config + ("weekly" to obj("days" to "1")),
                    config + ("booking" to obj("holdMinutes" to "10000")),
                    emptyMap(),
                ).forEach {
                    val invalid = JsonObject(draft() + ("settings" to JsonObject(it)))
                    assertEquals(HttpStatusCode.BadRequest, requestAs(root, RECIPIENT, invalid).status)
                }
                ok("$root/publish", RECIPIENT, confirm(id))
                assertEquals(HttpStatusCode.NotFound, requestAs("$other/preview", FOREIGN, selection(id)).status)
                val saved =
                    ok(root, RECIPIENT)
                        .getValue("revisions")
                        .jsonArray
                        .single()
                        .jsonObject
                assertEquals(config, saved["settings"])
                assertEquals("true", saved.string("published"))
                val proposal = plan(root, id)
                val next = ok(root, RECIPIENT, draft(id)).string("id")
                assertEquals(HttpStatusCode.Conflict, requestAs(root, RECIPIENT, draft(id)).status)
                ok("$root/preview", RECIPIENT, selection(id))
                ok("$root/publish", RECIPIENT, confirm(next))
                assertEquals(HttpStatusCode.Conflict, requestAs("$root/apply", RECIPIENT, proposal).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_clubs"))
            }
        }

    @Test
    fun `only a verified preview creates fresh private configuration and repeated commands never reapply`() =
        database { source ->
            withApp(source) {
                val root = network()
                val id = ok(root, RECIPIENT, draft()).string("id")
                ok("$root/publish", RECIPIENT, confirm(id))
                val plan = plan(root, id)
                val second = plan(root, id)
                val endpoint = "$root/apply"
                val changed = JsonObject(plan + ("venue" to place("Changed")))
                assertEquals(HttpStatusCode.Conflict, requestAs(endpoint, RECIPIENT, changed).status)
                assertEquals(HttpStatusCode.NotFound, requestAs(endpoint, FOREIGN, plan).status)
                val missing = JsonObject(plan - "confirmed")
                assertEquals(HttpStatusCode.BadRequest, requestAs(endpoint, RECIPIENT, missing).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_clubs"))
                val club = ok(endpoint, RECIPIENT, plan, key = "create-template").string("id")
                assertEquals(club, ok(endpoint, RECIPIENT, plan, key = "create-template").string("id"))
                assertEquals(HttpStatusCode.Conflict, requestAs(endpoint, RECIPIENT, plan).status)
                assertEquals(HttpStatusCode.Conflict, requestAs(endpoint, RECIPIENT, second).status)
                val revised = ok(root, RECIPIENT, draft(id)).string("id")
                assertNotEquals(id, revised)
                ok("$root/publish", RECIPIENT, confirm(revised))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM clubs WHERE id=$club AND is_active=FALSE"))
                assertEquals(
                    "2",
                    source.scalar("SELECT COUNT(*) FROM club_hours WHERE club_id=$club AND close_next_day"),
                )
                assertEquals(
                    "12",
                    source.scalar("SELECT hold_minutes FROM client_club_booking_rules WHERE club_id=$club"),
                )
                assertEquals(
                    "3",
                    source.scalar("SELECT COUNT(*) FROM tables WHERE club_id=$club AND min_deposit=2500.50"),
                )
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM club_revenue_articles WHERE club_id=$club"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM club_bracelet_types WHERE club_id=$club"))
                val module = "SELECT early_window_minutes FROM club_gamification_settings WHERE club_id=$club"
                assertEquals("40", source.scalar(module))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_club_grants WHERE club_id=$club"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='client.template.apply'"))
                assertEquals(HttpStatusCode.Conflict, requestAs("$root/preview", RECIPIENT, selection(revised)).status)
                source.connection.use {
                    it.createStatement().executeUpdate(
                        "UPDATE client_memberships SET is_active=FALSE",
                    )
                }
                assertEquals(HttpStatusCode.NotFound, requestAs(root, RECIPIENT).status)
                val replay = requestAs(endpoint, RECIPIENT, plan, key = "create-template")
                assertEquals(HttpStatusCode.NotFound, replay.status)
            }
        }

    @Test
    fun `a preview cannot target an existing club or accept a supplied zone and expires before creation`() =
        database { source ->
            withApp(source) {
                val root = network()
                val id = ok(root, RECIPIENT, draft()).string("id")
                ok("$root/publish", RECIPIENT, confirm(id))
                val path = "$root/preview"
                val chosen = selection(id)
                listOf("clubId" to "1", "applicationId" to "2", "timezone" to "Etc/UTC").forEach {
                    val target = JsonObject(place("First") + obj(it))
                    val invalid = JsonObject(chosen + ("venue" to target))
                    assertEquals(HttpStatusCode.BadRequest, requestAs(path, RECIPIENT, invalid).status)
                }
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_config_previews"))
                val expired = plan(root, id)
                source.connection.use {
                    it.createStatement().executeUpdate("UPDATE client_config_previews SET expires_at=CURRENT_TIMESTAMP")
                }
                assertEquals(HttpStatusCode.Conflict, requestAs("$root/apply", RECIPIENT, expired).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_clubs"))
                assertEquals("0", source.scalar("SELECT COUNT(club_id) FROM client_config_previews"))
                ok("$root/apply", RECIPIENT, plan(root, id))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_clubs"))
            }
        }

    @Test
    fun `failure after table creation rolls back the venue audit and confirmation together`() =
        database { source ->
            withApp(source) {
                val root = network()
                val id = ok(root, RECIPIENT, draft()).string("id")
                ok("$root/publish", RECIPIENT, confirm(id))
                val body = plan(root, id)
                source.connection.use {
                    it.createStatement().execute(
                        "ALTER TABLE club_revenue_groups ADD CONSTRAINT test_block CHECK (name <> 'Bar')",
                    )
                }
                assertEquals(HttpStatusCode.InternalServerError, requestAs("$root/apply", RECIPIENT, body).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_clubs"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_working_tables"))
                assertEquals("0", source.scalar("SELECT COUNT(club_id) FROM client_config_previews"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='client.template.apply'"))
                source.connection.use {
                    it.createStatement().execute("ALTER TABLE club_revenue_groups DROP CONSTRAINT test_block")
                }
                ok("$root/apply", RECIPIENT, body)
            }
        }

    @Test
    fun `newer versions seed independent IDs and cannot rewrite an existing venue`() =
        database { source ->
            withApp(source) {
                val root = network()
                val org = "$P/clients/" + root.split("/")[4]
                val limit = ok(org, OWNER).string("limitVersion")
                ok(
                    "$org/limit",
                    OWNER,
                    buildJsonObject {
                        put("expectedVersion", limit)
                        put("allowedClubs", 2)
                    },
                )
                val id = ok(root, RECIPIENT, draft()).string("id")
                ok("$root/publish", RECIPIENT, confirm(id))
                val old = ok("$root/apply", RECIPIENT, plan(root, id)).string("id")
                val updates = JsonObject(config - "weekly" - "booking")
                val next = ok(root, RECIPIENT, JsonObject(draft(id) + ("settings" to updates))).string("id")
                ok("$root/publish", RECIPIENT, confirm(next))
                val target = selection(next)

                suspend fun create(body: JsonObject) =
                    JsonObject(
                        body + confirm(next) +
                            ("previewId" to ok("$root/preview", RECIPIENT, body).getValue("previewId")),
                    )
                val duplicate = requestAs("$root/apply", RECIPIENT, create(target))
                duplicate.assertClientError(HttpStatusCode.Conflict, "duplicate_application")
                val fresh = ok("$root/apply", RECIPIENT, create(selection(next, "Second"))).string("id")
                assertNotEquals(old, fresh)
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM club_hours WHERE club_id=$old"))
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM club_hours WHERE club_id=$fresh"))
                assertEquals("6", source.scalar("SELECT COUNT(DISTINCT id) FROM tables WHERE club_id IN ($old,$fresh)"))
                assertEquals("2", source.scalar("SELECT COUNT(DISTINCT group_id) FROM club_revenue_articles"))
                assertEquals("2", source.scalar("SELECT COUNT(*) FROM client_config_revisions"))
            }
        }

    @Test
    fun `an owner of two networks cannot use the other networks revision or preview`() =
        database { source ->
            withApp(source) {
                val first = network()
                val second = network()
                assertNotEquals(first, second)
                val id = ok(first, RECIPIENT, draft()).string("id")
                ok("$first/publish", RECIPIENT, confirm(id))
                val approved = plan(first, id)
                assertTrue(ok(second, RECIPIENT).getValue("revisions").jsonArray.isEmpty())
                assertEquals(HttpStatusCode.NotFound, requestAs(second, RECIPIENT, draft(id)).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$second/preview", RECIPIENT, selection(id)).status)
                assertEquals(HttpStatusCode.NotFound, requestAs("$second/apply", RECIPIENT, approved).status)
                assertEquals("0", source.scalar("SELECT COUNT(*) FROM client_clubs"))
                ok("$first/apply", RECIPIENT, approved)
            }
        }

    @Test
    fun `two different approved venues compete for the last slot without overwriting the published version`() =
        database { source ->
            withApp(source) {
                val root = network()
                val id = ok(root, RECIPIENT, draft()).string("id")
                ok("$root/publish", RECIPIENT, confirm(id))
                val published = ok(root, RECIPIENT)
                val first = plan(root, id, "North")
                val second = plan(root, id, "South")
                val injected = JsonObject(first + ("settings" to config))
                assertEquals(HttpStatusCode.BadRequest, requestAs("$root/apply", RECIPIENT, injected).status)
                val results =
                    coroutineScope {
                        listOf(first, second).map { async { requestAs("$root/apply", RECIPIENT, it) } }.awaitAll()
                    }
                assertEquals(1, results.count { it.status == HttpStatusCode.OK })
                val rejected = results.single { it.status != HttpStatusCode.OK }
                rejected.assertClientError(HttpStatusCode.Conflict, "club_limit_reached")
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_clubs"))
                assertEquals("1", source.scalar("SELECT COUNT(club_id) FROM client_config_previews"))
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM audit_log WHERE action='client.template.apply'"))
                assertEquals(published, ok(root, RECIPIENT))
            }
        }

    @Test
    fun `weekly clock uses the same minute precision for validation preview and storage`() =
        database { source ->
            withApp(source) {
                val root = network()
                val week = config.getValue("weekly").jsonObject
                listOf("22:00:00" to "22:00", "24:00" to "05:00", "22:00" to "05:15:10", "22:30" to "22:30")
                    .forEach { (open, close) ->
                        val time = obj("open" to open, "close" to close)
                        val settings = JsonObject(config + ("weekly" to JsonObject(week + time)))
                        val invalid = JsonObject(draft() + ("settings" to settings))
                        assertEquals(HttpStatusCode.BadRequest, requestAs(root, RECIPIENT, invalid).status)
                    }
                assertTrue(ok(root, RECIPIENT).getValue("revisions").jsonArray.isEmpty())
            }
        }

    @Test
    fun `two simultaneous confirmations serialize through the same owner and preview`() =
        database { source ->
            withApp(source) {
                val root = network()
                val id = ok(root, RECIPIENT, draft()).string("id")
                ok("$root/publish", RECIPIENT, confirm(id))
                val plan = plan(root, id)
                val states =
                    coroutineScope {
                        List(2) { async { requestAs("$root/apply", RECIPIENT, plan).status } }.awaitAll()
                    }
                assertEquals(setOf(HttpStatusCode.OK, HttpStatusCode.Conflict), states.toSet())
                assertEquals("1", source.scalar("SELECT COUNT(*) FROM client_clubs"))
                assertEquals("3", source.scalar("SELECT COUNT(*) FROM client_working_tables"))
                assertTrue(source.scalar("SELECT settings FROM client_config_revisions").contains("weekly"))
            }
        }
}
