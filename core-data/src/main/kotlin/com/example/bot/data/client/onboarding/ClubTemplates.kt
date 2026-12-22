package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import java.util.UUID

private const val PREVIEW_SECONDS = 900L
private const val TEMPLATE_NAME_LENGTH = 80

/** The same client lock serializes membership revocation, version changes and private creation. */
internal class ClubTemplates(
    private val session: OnboardingSession,
    private val client: Long,
) {
    private val sql get() = session.sql
    private val actor = session.userId ?: fail("not_found")
    private val membership: Long

    init {
        session.client(client, lock = true)
        session.requireBusinessIdentity()
        if (!session.isBusinessOwner(client, actor)) fail("not_found")
        membership = session.member(client, manage = false).long("version")
    }

    fun library(): JsonObject {
        val rows =
            sql.rows(
                "SELECT * FROM client_config_revisions WHERE client_id=? ORDER BY family,version DESC",
                client,
            )
        return buildJsonObject {
            put("clientId", client.toString())
            put("revisions", JsonArray(rows.map { view(it) }))
        }
    }

    private fun revision(id: Long): DbRow =
        sql.row("SELECT * FROM client_config_revisions WHERE client_id=? AND id=?", client, id)
            ?: fail("not_found")

    private fun view(row: DbRow): JsonObject =
        buildJsonObject {
            put("id", row.getValue("id"))
            put("family", row.getValue("family"))
            put("version", row.long("version"))
            put("name", row.getValue("name"))
            put("published", row["published_at"] != null)
            put("settings", settings(row))
        }

    private fun settings(row: DbRow): JsonObject =
        onboardingJson.parseToJsonElement(checkNotNull(row["settings"])).jsonObject.also { TemplateSettings(it) }

    private fun latest(
        id: Long,
        published: Boolean = false,
    ): DbRow {
        val row = revision(id)
        val filter = if (published) " AND published_at IS NOT NULL" else ""
        val newest =
            sql.row(
                "SELECT id FROM client_config_revisions WHERE client_id=? AND family=?" +
                    filter + " ORDER BY version DESC LIMIT 1",
                client,
                row["family"],
            )
        if (newest?.long("id") != id) fail("version_conflict")
        return row
    }

    fun save(body: JsonObject): MutationResult {
        body.only(listOf("name", "settings", "baseId", "basePublished"))
        val base = if ("baseId" in body) latest(body.id("baseId")) else null
        if (base == null && "basePublished" in body) fail("validation_error")
        if (base != null && body["basePublished"] != JsonPrimitive(base["published_at"] != null)) {
            fail("version_conflict")
        }
        val name = body.text("name", TEMPLATE_NAME_LENGTH, required = true)
        val config = body["settings"] as? JsonObject ?: fail("validation_error")
        TemplateSettings(config)
        val version = (base?.long("version") ?: 0) + 1
        val id =
            sql.insert(
                "INSERT INTO client_config_revisions(client_id,family,version,name,settings,created_at) " +
                    "VALUES (?,?,?,?,?,?)",
                client,
                base?.get("family") ?: UUID.randomUUID().toString(),
                version,
                name,
                canonical(config).toString(),
                session.now,
            )
        session.audit("client.template.save", client, id, version)
        return MutationResult("config_revision", id, client, view(revision(id)))
    }

    fun publish(body: JsonObject): MutationResult {
        body.only(listOf("revisionId", "confirmed"))
        if (body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val id = body.id("revisionId")
        val row = latest(id)
        settings(row)
        if (row["published_at"] == null) {
            sql.update(
                "UPDATE client_config_revisions SET published_at=? WHERE client_id=? AND id=?",
                session.now,
                client,
                id,
            )
            session.audit("client.template.publish", client, id, row.long("version"))
        }
        return MutationResult("config_revision", id, client, view(revision(id)))
    }

    private fun binding(
        venue: JsonObject,
        row: DbRow,
    ): String =
        digest(
            canonical(venue).toString() + ":" + digest(checkNotNull(row["settings"])) + ":" +
                digest(session.actor.connectionKey) + ":" + membership,
        )

    private fun venue(body: JsonObject): JsonObject {
        val target = body["venue"] as? JsonObject ?: fail("validation_error")
        target.only(listOf("venueName", "address", "timezone", "city", "countryCode", "cityId", "region"))
        DirectClubOperations(session).fields(target)
        return target
    }

    fun preview(body: JsonObject): MutationResult {
        body.only(listOf("revisionId", "venue"))
        val revision = body.id("revisionId")
        val row = latest(revision, published = true)
        val target = venue(body)
        ClientLimitOperations(session).requireSpace(client)
        val id =
            sql.insert(
                "INSERT INTO client_config_previews(client_id,revision_id,actor_user_id,binding,expires_at) " +
                    "VALUES (?,?,?,?,?)",
                client,
                revision,
                actor,
                binding(target, row),
                session.now.plusSeconds(PREVIEW_SECONDS),
            )
        session.audit("client.template.preview", client, revision, row.long("version"))
        return MutationResult("config_preview", id, client, verifiedPreview(id, body))
    }

    private fun verifiedPreview(
        id: Long,
        body: JsonObject,
    ): JsonObject {
        val proof =
            sql.row(
                "SELECT * FROM client_config_previews WHERE client_id=? AND id=? AND actor_user_id=?",
                client,
                id,
                actor,
            ) ?: fail("not_found")
        val row = latest(proof.long("revision_id"), published = true)
        val target = venue(body)
        if (proof["club_id"] != null || !session.now.isBefore(proof.instant("expires_at"))) fail("version_conflict")
        if (body.id("revisionId") != proof.long("revision_id") || proof["binding"] != binding(target, row)) {
            fail("version_conflict")
        }
        return buildJsonObject {
            put("previewId", id.toString())
            put("revision", view(row))
            put("venue", target)
        }
    }

    fun applyPreview(body: JsonObject): MutationResult {
        body.only(listOf("previewId", "confirmed", "venue", "revisionId"))
        if (body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val id = body.id("previewId")
        val verified = verifiedPreview(id, body)
        val row = verified.getValue("revision").jsonObject
        val settings = TemplateSettings(row.getValue("settings").jsonObject)
        val club = DirectClubOperations(session).create(client, verified.getValue("venue").jsonObject, settings)
        val consumed =
            sql.update(
                "UPDATE client_config_previews SET club_id=? WHERE client_id=? AND id=? AND club_id IS NULL",
                club.id,
                client,
                id,
            )
        check(consumed == 1)
        session.audit(
            "client.template.apply",
            client,
            club.id,
            row.getValue("version").jsonPrimitive.long,
            buildJsonObject {
                put("revisionId", row.getValue("id"))
                put("previewId", id.toString())
            },
        )
        return MutationResult("config_create", club.id, client, club.response)
    }

    fun receipt(
        command: DbRow,
        body: JsonObject,
    ): JsonObject {
        val id = command.long("result_id")
        return when (command["result_type"]) {
            "config_revision" -> view(revision(id))
            "config_preview" -> verifiedPreview(id, body)
            "config_create" -> ClubOnboardingOperations(session).replayCreate(id)
            else -> fail("not_found")
        }
    }
}
