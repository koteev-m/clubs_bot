package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.loadManagerSources
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import java.util.HexFormat

internal class PilotTransaction(
    val sql: OnboardingSql,
    private val session: OnboardingSession,
    private val scope: ManagedBotPilotScope,
    private val audience: Set<Long>,
    private val client: Long,
    private val user: Long?,
    private val intent: DbRow,
    private val now: Instant,
    private val requireOperatorProof: Boolean,
    private val restrictCabinetAudience: Boolean,
) {
    val binding = PilotBinding(intent.uuid("id"), intent.long("bot_id"), intent.long("version"))
    private val connection get() = sql.row("SELECT * FROM managed_bot_pilot_connections WHERE intent_id=?", binding.id)
    private val owner get() = user != null && user == intent.long("creator_id")
    private val audienceHash get() = receiptDigest(audience.sorted().joinToString(","))
    val version get() = connection?.long("version") ?: 0

    fun requireOwner() {
        if (!owner) fail("not_found")
    }

    fun permissions(): Set<ManagedBotPermission> =
        when {
            owner -> ManagedBotPermission.entries.toSet()
            status() == "CONNECTED" && user != null -> delegatedPermissions(user)
            else -> emptySet()
        }

    private fun delegatedPermissions(userId: Long): Set<ManagedBotPermission> {
        val sources = managerSources(userId).associate { it["id"] to it["admission_epoch"] }
        return sql
            .rows("SELECT * FROM managed_bot_pilot_controls WHERE intent_id=?", binding.id)
            .filter { sources[it["assignment_id"]] == it["admission_epoch"] }
            .map { ManagedBotPermission.valueOf(checkNotNull(it["permission"])) }
            .toSet()
    }

    private fun managerSources(userId: Long) =
        session
            .loadManagerSources(client, scope.clubId, userId)
            .filter { it["role_code"] in setOf("CLUB_MANAGER", "FLOOR_MANAGER") }

    fun applyGrant(grant: PilotGrant) {
        val recipient =
            sql.row(
                "SELECT user_id FROM client_role_assignments WHERE id=? AND client_id=? AND club_id=?",
                grant.assignment,
                client,
                scope.clubId,
            ) ?: fail("not_found")
        if (!allowedAssignmentUser(recipient.long("user_id"))) fail("not_found")
        val current =
            managerSources(recipient.long("user_id")).singleOrNull { it.uuid("id") == grant.assignment }
                ?: fail("not_found")
        if (current.long("version") != grant.assignmentVersion) fail("version_conflict")
        sql.update(
            "DELETE FROM managed_bot_pilot_controls WHERE intent_id=? AND assignment_id=? AND permission=?",
            binding.id,
            grant.assignment,
            grant.permission.name,
        )
        if (grant.enabled) {
            sql.update(
                "INSERT INTO managed_bot_pilot_controls VALUES (?,?,?,?)",
                binding.id,
                grant.assignment,
                current.long("admission_epoch"),
                grant.permission.name,
            )
        }
        bumpVersion()
    }

    fun status(): String {
        val initial = if (intent.flag("review_required")) "REVIEW_REQUIRED" else "AWAITING_PROVISIONING"
        val row = connection ?: return initial
        val stored = checkNotNull(row["status"])
        val webhookLost = stored == "CONNECTED" && !row.flag("webhook_ready")
        return if (stored in OPERATING && (!verified(row) || webhookLost)) {
            "REVIEW_REQUIRED"
        } else {
            stored
        }
    }

    private fun verified(row: DbRow) =
        row.long("intent_version") == binding.intentVersion &&
            now < row.instant("verified_until") &&
            row["audience_hash"] == audienceHash &&
            (!requireOperatorProof || row["operator_binding"] != null)

    fun requireLease(): PilotLease {
        if (status() !in OPERATING) fail("not_found")
        val row = connection ?: fail("not_found")
        return PilotLease(
            binding.id,
            binding.bot,
            row.long("epoch"),
            row.instant("epoch_started_at"),
            row["operator_binding"],
        )
    }

    fun checkLease(lease: PilotLease) {
        if (requireLease() != lease) fail("not_found")
    }

    fun checkGuest(
        lease: PilotLease,
        telegramUser: Long,
    ) {
        checkLease(lease)
        if (telegramUser !in audience || connection?.flag("webhook_ready") != true) fail("not_found")
    }

    fun view(): PilotState {
        val rights = permissions()
        val details = ManagedBotPermission.STATE in rights
        val row = connection
        val current = status()
        val link =
            if (ManagedBotPermission.LINK in rights && current == "CONNECTED") {
                val lease = requireLease()
                "/managed-bot-pilot/app?entry=${lease.id}&epoch=${lease.epoch}"
            } else {
                null
            }
        return PilotState(
            binding,
            version,
            current.takeIf { details },
            rights,
            if (owner) PilotAction.entries.filter { available(it, current) }.toSet() else emptySet(),
            if (details) row?.flag("webhook_ready") else null,
            if (details) row?.flag("signed_entry") else null,
            if (details) row?.flag("reply_proven") else null,
            link,
            if (link != null) row?.instant("verified_until") else null,
            if (details) row?.instant("verified_until") else null,
            sql
                .rows("SELECT * FROM managed_bot_pilot_settings WHERE intent_id=? ORDER BY field", binding.id)
                .map { setting ->
                    val field = PilotField.valueOf(checkNotNull(setting["field"]))
                    val oldEpoch = setting.long("epoch") != row?.long("epoch")
                    val stale = oldEpoch && (field == PilotField.OPEN_BUTTON || setting["status"] == "UNKNOWN")
                    if (stale) {
                        PilotSettingReceipt(
                            field,
                            "STALE",
                            setting["applied_value"].takeUnless {
                                field ==
                                    PilotField.OPEN_BUTTON
                            },
                        )
                    } else {
                        PilotSettingReceipt(field, checkNotNull(setting["status"]), setting["applied_value"])
                    }
                }.filter { it.field.permission in rights },
            if (owner && current == "CONNECTED") assignments() else null,
        )
    }

    private fun assignments(): List<PilotAssignment> {
        val grants =
            sql
                .rows("SELECT * FROM managed_bot_pilot_controls WHERE intent_id=?", binding.id)
                .groupBy { it["assignment_id"] }
        val current =
            sql.rows(
                "$activeManagerSourcesSql AND a.client_id=? AND a.club_id=? " +
                    "AND a.role_code IN ('CLUB_MANAGER','FLOOR_MANAGER') ORDER BY a.role_code,a.id",
                now,
                client,
                scope.clubId,
            )
        return current.filter { allowedAssignmentUser(it.long("user_id")) }.map { row ->
            val name = sql.row("SELECT display_name FROM users WHERE id=?", row.long("user_id"))?.get("display_name")
            val active =
                grants[row["id"]]
                    .orEmpty()
                    .filter { it["admission_epoch"] == row["admission_epoch"] }
                    .map { ManagedBotPermission.valueOf(checkNotNull(it["permission"])) }
                    .toSet()
            PilotAssignment(row.uuid("id"), row.long("version"), name.orEmpty(), checkNotNull(row["role_code"]), active)
        }
    }

    private fun allowedAssignmentUser(userId: Long): Boolean =
        !restrictCabinetAudience ||
            sql
                .row("SELECT telegram_user_id FROM users WHERE id=?", userId)
                ?.get("telegram_user_id")
                ?.toLongOrNull() in audience

    fun lifecycle(
        action: PilotAction,
        proof: PilotOwnerProof?,
    ) {
        if (!available(action, status())) fail("invalid_transition")
        when (action) {
            PilotAction.START, PilotAction.RESUME, PilotAction.ROTATE -> nextEpoch(proof)
            PilotAction.SUSPEND -> stop("SUSPENDED")
            PilotAction.DISABLE -> stop("DISABLED")
            PilotAction.FINISH -> finish()
        }
    }

    private fun available(
        action: PilotAction,
        status: String,
    ): Boolean =
        when (action) {
            PilotAction.START -> connection == null && status in setOf("AWAITING_PROVISIONING", "REVIEW_REQUIRED")
            PilotAction.RESUME -> connection != null && status in setOf("SUSPENDED", "REVIEW_REQUIRED")
            PilotAction.ROTATE -> status == "CONNECTED"
            PilotAction.SUSPEND -> status in OPERATING
            PilotAction.DISABLE -> connection != null && status != "DISABLED"
            PilotAction.FINISH -> status == "VERIFYING" && ready()
        }

    private fun nextEpoch(proof: PilotOwnerProof?) {
        if (proof == null || proof.binding != binding || proof.observedAt > now) fail("invalid_transition")
        val until = proof.observedAt.plus(OWNER_WINDOW)
        if (requireOperatorProof && proof.operatorBinding == null) fail("invalid_transition")
        val prior = connection
        val after = prior?.instant("epoch_started_at") ?: intent.instant("confirmed_at")
        val stale = prior != null && proof.observedAt == after
        if (now >= until || proof.observedAt < after || stale) fail("invalid_transition")
        if (prior == null) {
            sql.update(
                "INSERT INTO managed_bot_pilot_connections" +
                    "(intent_id,version,intent_version,epoch,status,epoch_started_at,verified_until," +
                    "audience_hash,operator_binding) " +
                    "VALUES (?,1,?,1,'VERIFYING',?,?,?,?)",
                binding.id,
                binding.intentVersion,
                now,
                until,
                audienceHash,
                proof.operatorBinding,
            )
        } else {
            sql.update(
                "UPDATE managed_bot_pilot_connections SET version=version+1,intent_version=?,epoch=epoch+1," +
                    "status='VERIFYING',epoch_started_at=?,verified_until=?,audience_hash=?," +
                    "operator_binding=?,webhook_attempted=FALSE," +
                    "webhook_ready=FALSE,signed_entry=FALSE,reply_proven=FALSE WHERE intent_id=?",
                binding.intentVersion,
                now,
                until,
                audienceHash,
                proof.operatorBinding,
                binding.id,
            )
        }
        sql.update("UPDATE managed_bot_pilot_intents SET review_required=FALSE WHERE id=?", binding.id)
    }

    private fun stop(status: String) {
        sql.update(
            "UPDATE managed_bot_pilot_connections SET status=?,version=version+1,webhook_ready=FALSE WHERE intent_id=?",
            status,
            binding.id,
        )
    }

    private fun ready(): Boolean {
        val row = connection ?: return false
        return row.flag("webhook_ready") && row.flag("signed_entry") && row.flag("reply_proven")
    }

    private fun finish() {
        requireLease()
        if (!ready()) fail("invalid_transition")
        sql.update(
            "UPDATE managed_bot_pilot_connections SET status='CONNECTED',version=version+1 WHERE intent_id=?",
            binding.id,
        )
    }

    private fun bumpVersion() {
        sql.update("UPDATE managed_bot_pilot_connections SET version=version+1 WHERE intent_id=?", binding.id)
    }

    fun replay(
        key: String,
        request: String,
    ): Long? {
        if (!RECEIPT_KEY.matches(key)) fail("validation_error")
        val previous =
            sql.row(
                "SELECT request_hash,version FROM managed_bot_pilot_receipts " +
                    "WHERE intent_id=? AND actor_id=? AND key_hash=?",
                binding.id,
                user,
                receiptDigest(key),
            ) ?: return null
        if (previous["request_hash"] != receiptDigest(request)) fail("idempotency_conflict")
        return previous.long("version")
    }

    fun record(
        key: String,
        request: String,
    ): Long {
        val recorded = version
        sql.update(
            "INSERT INTO managed_bot_pilot_receipts VALUES (?,?,?,?,?)",
            binding.id,
            user,
            receiptDigest(key),
            receiptDigest(request),
            recorded,
        )
        return recorded
    }

    fun settingRow(field: PilotField) =
        sql.row(
            "SELECT * FROM managed_bot_pilot_settings WHERE intent_id=? AND field=?",
            binding.id,
            field.name,
        )

    fun prepareSetting(
        field: PilotField,
        expected: String,
        lease: PilotLease,
    ) {
        val row = settingRow(field)
        if (row?.get("status") == "UNKNOWN" && row.long("epoch") == lease.epoch) fail("invalid_transition")
        sql.update("DELETE FROM managed_bot_pilot_settings WHERE intent_id=? AND field=?", binding.id, field.name)
        sql.update(
            "INSERT INTO managed_bot_pilot_settings VALUES (?,?,?,?,?,?)",
            binding.id,
            field.name,
            if (field.remote) row?.get("applied_value") else expected,
            expected,
            if (field.remote) "UNKNOWN" else "APPLIED",
            lease.epoch,
        )
        bumpVersion()
    }

    fun completeSetting(
        work: PilotSettingWork,
        actual: String?,
        rejected: Boolean,
    ) {
        val confirmed = actual == work.expected
        if (!confirmed && !rejected) return
        val field = work.field
        if (confirmed) {
            sql.update(
                "UPDATE managed_bot_pilot_settings SET status='APPLIED',applied_value=? " +
                    "WHERE intent_id=? AND field=? AND epoch=? AND expected_value=? AND status='UNKNOWN'",
                actual,
                binding.id,
                field.name,
                work.lease.epoch,
                work.expected,
            )
        } else {
            sql.update(
                "UPDATE managed_bot_pilot_settings SET status='FAILED' " +
                    "WHERE intent_id=? AND field=? AND epoch=? AND expected_value=? AND status='UNKNOWN'",
                binding.id,
                field.name,
                work.lease.epoch,
                work.expected,
            )
        }
    }
}

private fun DbRow.flag(key: String) = this[key] in setOf("true", "TRUE", "t", "1")

private fun receiptDigest(value: String) =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.toByteArray()))

private val OWNER_WINDOW = Duration.ofMinutes(15)
private val RECEIPT_KEY = Regex("[A-Za-z0-9_-]{8,100}")
