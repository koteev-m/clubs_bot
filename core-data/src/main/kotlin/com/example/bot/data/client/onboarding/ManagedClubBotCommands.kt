package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.loadManagerSources
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.time.Duration
import java.time.Instant
import java.util.UUID

internal class ManagedClubBotCommands(
    private val session: OnboardingSession,
    private val client: Long,
    private val club: Long,
    private val policy: ManagedBotPreviewPolicy,
) {
    private val sql get() = session.sql
    private val current get() = sql.row("SELECT * FROM managed_club_bots WHERE club_id=?", club)

    fun authorizeNavigation() {
        rights(current)
    }

    fun state(): JsonObject {
        val row = current
        val rights = rights(row)
        return view(row, rights)
    }

    fun command(
        body: JsonObject,
        key: String,
    ): JsonObject {
        if (!COMMAND_KEY.matches(key)) fail("validation_error")
        val action =
            ManagedBotAction.entries.firstOrNull { it.name == body.string("action") }
                ?: fail("validation_error")
        body.only(listOf("action", "expectedVersion", "confirmed") + action.fields)
        if (body["confirmed"] != JsonPrimitive(true)) fail("validation_error")
        val row = current
        val access = rights(row)
        if (!access.owner && (action.permission == null || action.permission !in access.permissions)) fail("not_found")
        val actor = checkNotNull(session.userId)
        val keyHash = digest(key)
        val bodyHash = digest(canonical(body).toString())
        val receipt =
            sql.row(
                "SELECT body_hash,receipt FROM managed_club_bot_commands WHERE club_id=? AND actor_id=? AND key_hash=?",
                club,
                actor,
                keyHash,
            )
        if (receipt != null) {
            if (receipt["body_hash"] != bodyHash) fail("idempotency_conflict")
            return Json.parseToJsonElement(checkNotNull(receipt["receipt"])).jsonObject
        }
        val version = row?.long("version") ?: 0
        if (body.string("expectedVersion") != version.toString()) fail("version_conflict")
        val nextVersion = version + 1
        val appliedVersion =
            if (action == ManagedBotAction.REQUEST) {
                if ("suggestedUsername" in body) {
                    val suggested = body.string("suggestedUsername") ?: fail("validation_error")
                    if (!USERNAME.matches(suggested)) fail("validation_error")
                }
                request(row, actor, nextVersion)
                nextVersion
            } else {
                mutate(row ?: fail("invalid_transition"), action, body, actor, nextVersion)
            }
        // Receipts deliberately omit links, configuration and live rights. Read current state separately.
        val result =
            buildJsonObject {
                put("version", appliedVersion.toString())
            }
        sql.update(
            "INSERT INTO managed_club_bot_commands VALUES (?,?,?,?,?)",
            club,
            actor,
            keyHash,
            bodyHash,
            result.toString(),
        )
        return result
    }

    private fun request(
        row: DbRow?,
        actor: Long,
        version: Long,
    ) {
        val request = UUID.randomUUID()
        val expires = session.now.plus(REQUEST_LIFETIME)
        if (row != null) {
            if (!canRequest(row)) fail("invalid_transition")
            sql.update(
                "UPDATE managed_club_bots SET request_id=?,version=?,expires_at=?,status='REQUESTED'," +
                    "bot_id=NULL,username=NULL,credential_revision=NULL WHERE id=?",
                request,
                version,
                expires,
                row.uuid("id"),
            )
            event(row.uuid("id"), version, "REQUEST_RENEWED", actor)
            return
        }
        val id = UUID.randomUUID()
        sql.update(
            "INSERT INTO managed_club_bots(id,client_id,club_id,creator_id,owner_ref,manager_bot_id," +
                "status,version,request_id,expires_at) VALUES (?,?,?,?,?,?,'REQUESTED',?,?,?)",
            id,
            client,
            club,
            actor,
            session.businessOwnerRef(client, club),
            policy.managerBotId,
            version,
            request,
            expires,
        )
        event(id, version, "REQUEST", actor)
    }

    private fun canRequest(
        row: DbRow?,
        now: Instant = session.now,
    ): Boolean =
        row == null ||
            (
                row["status"] in setOf("REQUESTED", "CANDIDATE") &&
                    liveOwnership(row) &&
                    now >= row.instant("expires_at")
            )

    fun acceptEvidence(
        row: DbRow,
        evidence: ManagedBotEvidence,
        credentialReady: Boolean,
    ) {
        val id = row.uuid("id")
        if (!policy.entitled(club) || row.long("manager_bot_id") != policy.managerBotId) fail("not_found")
        val duplicate =
            sql.row(
                "SELECT 1 FROM managed_club_bot_manager_updates WHERE manager_bot_id=? AND update_id=?",
                policy.managerBotId,
                evidence.updateId,
            )
        if (duplicate != null) return
        val creator = row.long("creator_id")
        val observedOwner = sql.user(evidence.ownerTelegramId)?.long("id")
        val stillOwned = session.businessOwnerRef(client, club, creator) == row["owner_ref"]
        val status = row["status"]
        if (status == "DISABLED") fail("not_found")
        if (status != "REQUESTED" && row.long("bot_id") != evidence.botId) fail("not_found")
        val version = row.long("version") + 1
        if (status == "REQUESTED") {
            if (observedOwner != creator || !stillOwned || session.now >= row.instant("expires_at")) fail("not_found")
            if (!credentialReady) fail("not_found")
            writeEvidence(id, evidence, "CANDIDATE", version)
            event(id, version, "CANDIDATE", null)
        } else if (observedOwner != creator || !stillOwned) {
            disable(id, version)
            event(id, version, "OWNER_CHANGED", null)
        } else {
            if (!credentialReady) fail("not_found")
            refreshEvidence(row, evidence, version)
        }
        sql.update("INSERT INTO managed_club_bot_manager_updates VALUES (?,?)", policy.managerBotId, evidence.updateId)
    }

    private fun refreshEvidence(
        row: DbRow,
        evidence: ManagedBotEvidence,
        version: Long,
    ) {
        val revision = row.long("credential_revision")
        if (evidence.credentialRevision < revision) fail("version_conflict")
        if (evidence.credentialRevision == revision && evidence.username == row["username"]) return
        val id = row.uuid("id")
        writeEvidence(id, evidence, checkNotNull(row["status"]), version)
        if (revision != evidence.credentialRevision) cancelPending(id)
        event(id, version, if (revision == evidence.credentialRevision) "USERNAME_CHANGED" else "ROTATED", null)
    }

    private fun writeEvidence(
        id: UUID,
        evidence: ManagedBotEvidence,
        status: String,
        version: Long,
    ) {
        sql.update(
            "UPDATE managed_club_bots SET bot_id=?,username=?,credential_revision=?,status=?,version=? WHERE id=?",
            evidence.botId,
            evidence.username,
            evidence.credentialRevision,
            status,
            version,
            id,
        )
    }

    private fun mutate(
        row: DbRow,
        action: ManagedBotAction,
        body: JsonObject,
        actor: Long,
        version: Long,
    ): Long {
        val id = row.uuid("id")
        val status = row["status"]
        if (!liveOwnership(row)) fail("not_found")
        if (action == ManagedBotAction.CONFIRM) {
            if (status != "CANDIDATE" || session.now >= row.instant("expires_at")) fail("invalid_transition")
            sql.update("UPDATE managed_club_bots SET status='CONNECTED',version=? WHERE id=?", version, id)
        } else {
            if (status != "CONNECTED") fail("invalid_transition")
            when (action) {
                ManagedBotAction.DISABLE -> disable(id, version)
                ManagedBotAction.APPEARANCE ->
                    setting(
                        id,
                        "appearance",
                        body.settingText(MAX_APPEARANCE_LENGTH),
                        version,
                    )
                ManagedBotAction.WELCOME -> setting(id, "welcome", body.settingText(MAX_WELCOME_LENGTH), version)
                ManagedBotAction.MENU -> setMenu(id, body, version)
                ManagedBotAction.GRANT -> return grant(id, body, actor, version)
                else -> fail("invalid_transition")
            }
        }
        event(id, version, action.name, actor)
        return version
    }

    private fun setting(
        id: UUID,
        column: String,
        value: String,
        version: Long,
    ) {
        sql.update("UPDATE managed_club_bots SET $column=?,version=? WHERE id=?", value, version, id)
    }

    private fun setMenu(
        id: UUID,
        body: JsonObject,
        version: Long,
    ) {
        val menu =
            body.string("value")?.takeIf { it in setOf("CLUB", "CLUB_AND_BOOKINGS") }
                ?: fail("validation_error")
        setting(id, "menu", menu, version)
    }

    private fun grant(
        id: UUID,
        body: JsonObject,
        actor: Long,
        version: Long,
    ): Long {
        val assignment = body.optionalUuid("assignmentId") ?: fail("validation_error")
        val recipient =
            sql.row(
                "SELECT user_id FROM client_role_assignments WHERE id=? AND client_id=? AND club_id=?",
                assignment,
                client,
                club,
            ) ?: fail("not_found")
        val active =
            session
                .loadManagerSources(client, club, recipient.long("user_id"))
                .singleOrNull { it.uuid("id") == assignment && it["role_code"] in DELEGABLE_ROLES } ?: fail("not_found")
        if (body.id("expectedAssignmentVersion") != active.long("version")) fail("version_conflict")
        val changes = grantChanges(body)
        val finalVersion = version + changes.lastIndex
        changes.forEachIndexed { index, change ->
            applyGrant(id, assignment, active.long("admission_epoch"), change)
            event(id, version + index, "GRANT", actor, assignment, change.permission, change.enabled)
        }
        sql.update("UPDATE managed_club_bots SET version=? WHERE id=?", finalVersion, id)
        return finalVersion
    }

    private fun applyGrant(
        id: UUID,
        assignment: UUID,
        epoch: Long,
        change: ManagedBotGrant,
    ) {
        sql.update(
            "DELETE FROM managed_club_bot_grants WHERE connection_id=? AND assignment_id=? AND permission=?",
            id,
            assignment,
            change.permission.name,
        )
        if (change.enabled) {
            sql.update(
                "INSERT INTO managed_club_bot_grants VALUES (?,?,?,?)",
                id,
                assignment,
                epoch,
                change.permission.name,
            )
        }
    }

    private fun grantChanges(body: JsonObject): List<ManagedBotGrant> {
        if ("changes" !in body) return listOf(grantChange(body))
        if ("permission" in body || "enabled" in body) fail("validation_error")
        val values = body["changes"] as? JsonArray ?: fail("validation_error")
        if (values.size !in 1..ManagedBotPermission.entries.size) fail("validation_error")
        val changes =
            values.map { value ->
                val change = value as? JsonObject ?: fail("validation_error")
                change.only(listOf("permission", "enabled"))
                grantChange(change)
            }
        if (changes.map { it.permission }.toSet().size != changes.size) fail("validation_error")
        return changes
    }

    private fun grantChange(value: JsonObject): ManagedBotGrant {
        val permission =
            ManagedBotPermission.entries.firstOrNull { it.name == value.string("permission") }
                ?: fail("validation_error")
        val enabled =
            when (value["enabled"]) {
                JsonPrimitive(true) -> true
                JsonPrimitive(false) -> false
                else -> fail("validation_error")
            }
        return ManagedBotGrant(permission, enabled)
    }

    private fun rights(row: DbRow?): ManagedBotRights {
        if (!policy.entitled(club)) fail("not_found")
        if (session.businessOwnerRef(client, club) !=
            null
        ) {
            return ManagedBotRights(true, ManagedBotPermission.entries.toSet())
        }
        if (row == null || row["status"] != "CONNECTED" || !liveOwnership(row)) fail("not_found")
        val user = checkNotNull(session.userId)
        val eligible =
            session
                .loadManagerSources(client, club, user)
                .filter { it["role_code"] in DELEGABLE_ROLES }
                .associate { it["id"] to it["admission_epoch"] }
        val permissions =
            grantRows(row.uuid("id"))
                .filter { eligible[it["assignment_id"]] == it["admission_epoch"] }
                .map { ManagedBotPermission.valueOf(checkNotNull(it["permission"])) }
                .toSet()
        if (permissions.isEmpty()) fail("not_found")
        return ManagedBotRights(false, permissions)
    }

    private fun grantRows(id: UUID): List<DbRow> =
        sql.rows(
            "SELECT g.assignment_id,g.admission_epoch,g.permission,a.user_id FROM managed_club_bot_grants g " +
                "JOIN client_role_assignments a ON a.id=g.assignment_id WHERE g.connection_id=? " +
                "ORDER BY g.assignment_id,g.permission",
            id,
        )

    private fun currentGrants(id: UUID): List<DbRow> =
        grantRows(id).groupBy { it.long("user_id") }.flatMap { (user, grants) ->
            val eligible =
                session
                    .loadManagerSources(client, club, user)
                    .filter { it["role_code"] in DELEGABLE_ROLES }
                    .associate { it["id"] to it["admission_epoch"] }
            grants.filter { eligible[it["assignment_id"]] == it["admission_epoch"] }
        }

    private fun view(
        row: DbRow?,
        access: ManagedBotRights,
    ): JsonObject =
        buildJsonObject {
            val now = session.now
            val live = row != null && row["status"] == "CONNECTED" && liveOwnership(row)
            val canSeeState = access.owner || ManagedBotPermission.STATE in access.permissions
            put("clientId", client.toString())
            put("clubId", club.toString())
            put("actor", if (access.owner) "OWNER" else "DELEGATE")
            put("version", row?.get("version") ?: "0")
            put("preview", true)
            put("publiclyAvailable", false)
            put("permissions", JsonArray(access.permissions.map { JsonPrimitive(it.name) }))
            if (canSeeState) {
                val expiresAt = row?.takeIf { it["status"] in setOf("REQUESTED", "CANDIDATE") }?.instant("expires_at")
                put("status", row?.get("status") ?: "NOT_CONNECTED")
                put("expiresAt", expiresAt?.toString())
                if (expiresAt != null) put("requestExpired", now >= expiresAt)
                put("username", row?.takeIf(::liveOwnership)?.get("username"))
                put("usable", live)
            }
            if (access.owner && row?.get("status") == "REQUESTED" && liveOwnership(row)) {
                put("requestId", row["request_id"])
            }
            if (live) {
                if (access.permissions.any { it in SETTINGS_PERMISSIONS }) {
                    put("settingsIdentity", digest("${row["id"]}:${row["credential_revision"]}"))
                }
                if (ManagedBotPermission.APPEARANCE in access.permissions) put("appearance", row["appearance"])
                if (ManagedBotPermission.WELCOME in access.permissions) put("welcome", row["welcome"])
                if (ManagedBotPermission.MENU in access.permissions) put("menu", row["menu"])
                if (ManagedBotPermission.LINK in access.permissions) {
                    val path = "/app?mode=managed-guest&entry=${row["id"]}"
                    put("previewEntry", path)
                    put("qrPayload", path)
                }
            }
            if (access.owner && live) {
                val grants = currentGrants(row.uuid("id"))
                put("grants", grantList(grants))
                put("recipients", recipients(grants))
            }
            put("actions", JsonArray(availableActions(row, access, live, now).map { JsonPrimitive(it.name) }))
        }

    private fun grantList(grants: List<DbRow>) =
        JsonArray(
            grants.map { grant ->
                buildJsonObject {
                    put("assignmentId", grant["assignment_id"])
                    put("permission", grant["permission"])
                }
            },
        )

    private fun recipients(grants: List<DbRow>): JsonArray {
        val permissions = grants.groupBy { it["assignment_id"] }
        val assignments = ManagerAssignmentWriter(session).list(client, club)
        val eligible = assignments.filter { it["role_code"] in DELEGABLE_ROLES }
        return JsonArray(
            eligible.map { row ->
                buildJsonObject {
                    val id = checkNotNull(row["id"])
                    val label = row["display_name"]?.takeIf { it.isNotBlank() } ?: row["recipient_label"]
                    put("id", id)
                    put("revision", row["version"])
                    put("role", row["role_code"])
                    put("name", label?.take(MAX_RECIPIENT_LABEL_LENGTH) ?: "Сотрудник")
                    put("permissions", JsonArray(permissions[id].orEmpty().map { JsonPrimitive(it["permission"]) }))
                }
            },
        )
    }

    private fun availableActions(
        row: DbRow?,
        access: ManagedBotRights,
        live: Boolean,
        now: Instant,
    ): List<ManagedBotAction> =
        ManagedBotAction.entries.filter { action ->
            when (action) {
                ManagedBotAction.REQUEST -> access.owner && canRequest(row, now)
                ManagedBotAction.CONFIRM ->
                    access.owner &&
                        row != null &&
                        row["status"] == "CANDIDATE" &&
                        liveOwnership(row) &&
                        now < row.instant("expires_at")
                ManagedBotAction.DISABLE -> access.owner && live
                ManagedBotAction.GRANT -> access.owner && live
                else -> live && action.permission in access.permissions
            }
        }

    private fun liveOwnership(row: DbRow): Boolean =
        row.long("manager_bot_id") == policy.managerBotId &&
            session.businessOwnerRef(client, club, row.long("creator_id")) == row["owner_ref"]

    private fun disable(
        id: UUID,
        version: Long,
    ) {
        sql.update("UPDATE managed_club_bots SET status='DISABLED',version=? WHERE id=?", version, id)
        cancelPending(id)
    }

    private fun cancelPending(id: UUID) {
        sql.update(
            "UPDATE managed_club_bot_outbox SET status='CANCELLED' WHERE connection_id=? AND status='PENDING'",
            id,
        )
    }

    private fun event(
        id: UUID,
        version: Long,
        kind: String,
        actor: Long?,
        assignment: UUID? = null,
        permission: ManagedBotPermission? = null,
        enabled: Boolean? = null,
    ) {
        sql.update(
            "INSERT INTO managed_club_bot_events VALUES (?,?,?,?,?,?,?,?)",
            id,
            version,
            kind,
            actor,
            assignment,
            permission?.name,
            enabled,
            session.now,
        )
    }
}

private data class ManagedBotGrant(
    val permission: ManagedBotPermission,
    val enabled: Boolean,
)

private fun JsonObject.settingText(max: Int): String {
    if (string("value") == null) fail("validation_error")
    return text("value", max)
}

private data class ManagedBotRights(
    val owner: Boolean,
    val permissions: Set<ManagedBotPermission>,
)

private enum class ManagedBotAction(
    val permission: ManagedBotPermission? = null,
    val fields: List<String> = emptyList(),
) {
    REQUEST(fields = listOf("suggestedUsername")),
    CONFIRM,
    DISABLE,
    APPEARANCE(ManagedBotPermission.APPEARANCE, listOf("value")),
    WELCOME(ManagedBotPermission.WELCOME, listOf("value")),
    MENU(ManagedBotPermission.MENU, listOf("value")),
    GRANT(fields = listOf("assignmentId", "expectedAssignmentVersion", "permission", "enabled", "changes")),
}

private val DELEGABLE_ROLES = setOf("CLUB_MANAGER", "FLOOR_MANAGER")
private val COMMAND_KEY = Regex("[A-Za-z0-9._:-]{8,128}")
private val SETTINGS_PERMISSIONS =
    setOf(ManagedBotPermission.APPEARANCE, ManagedBotPermission.WELCOME, ManagedBotPermission.MENU)
private const val MAX_RECIPIENT_LABEL_LENGTH = 160
private const val MAX_APPEARANCE_LENGTH = 100
private const val MAX_WELCOME_LENGTH = 500
private val REQUEST_LIFETIME = Duration.ofMinutes(15)
