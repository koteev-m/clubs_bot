package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSourcesSql
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal const val READ_OPERATIONAL_REPORTS = "client.club.operations.analytics.read"
internal const val READ_FINANCIAL_REPORTS = "client.club.operations.financial_reports.read"

internal class ClubReportAccess(
    private val session: OnboardingSession,
    private val clubId: Long,
    private val corrections: Boolean = false,
) {
    private val sql get() = session.sql
    private val table
        get() = if (corrections) "client_closed_correction_access" else "client_club_financial_report_access"
    private val sources: String
        get() {
            val eligible = if (corrections) "('CLUB_MANAGER','FLOOR_MANAGER')" else "('CLUB_MANAGER')"
            val activeSources = if (corrections) session.managerSourcesSql() else activeManagerSourcesSql
            return "$activeSources AND a.client_id=? AND a.club_id=? AND a.role_code IN $eligible"
        }

    fun list(): JsonObject {
        val client = owner()
        if (corrections && !sql.closedCorrectionsPresent) fail("not_found")
        return buildJsonObject {
            put("clubId", clubId.toString())
            put("clientId", client.toString())
            put(
                "assignments",
                JsonArray(
                    sql.rows(sources + " ORDER BY a.id", session.now, client, clubId).mapNotNull { source ->
                        val id = java.util.UUID.fromString(source["id"])
                        val grant = grant(client, id)
                        if (corrections && !eligibleForCorrection(source) && grant?.active("active") != true) {
                            return@mapNotNull null
                        }
                        val user = sql.row("SELECT display_name,username FROM users WHERE id=?", source.long("user_id"))
                        buildJsonObject {
                            put("id", id.toString())
                            put("name", user?.get("display_name") ?: user?.get("username") ?: "Сотрудник")
                            put("active", grant?.active("active") == true)
                            put("version", grant?.get("version") ?: "1")
                        }
                    },
                ),
            )
        }
    }

    fun change(body: JsonObject): MutationResult {
        val client = owner()
        if (corrections) {
            if (!sql.closedCorrectionsPresent) fail("not_found")
            session.calendarClub(clubId, lock = true)
        }
        body.only(listOf("assignmentId", "active", "expectedVersion"))
        val id = body.optionalUuid("assignmentId") ?: fail("validation_error")
        val source = sql.row(sources + " AND a.id=?", session.now, client, clubId, id) ?: fail("not_found")
        val active = body.boolean("active")
        val old = grant(client, id)
        val revokingActiveGrant = !active && old?.active("active") == true
        if (corrections && !eligibleForCorrection(source) && !revokingActiveGrant) {
            fail("not_found")
        }
        val version = old?.long("version") ?: 1L
        if (body.id("expectedVersion") != version) fail("version_conflict")
        if (old == null) {
            sql.update(
                "INSERT INTO $table(client_id,club_id,assignment_id,granted_by," +
                    "updated_at,active,version) VALUES (?,?,?,?,?,?,?)",
                client,
                clubId,
                id,
                session.userId,
                session.now,
                active,
                version + 1,
            )
        } else {
            sql.update(
                "UPDATE $table SET " +
                    "active=?,updated_at=?,granted_by=?,version=? WHERE client_id=? AND club_id=? AND assignment_id=?",
                active,
                session.now,
                session.userId,
                version + 1,
                client,
                clubId,
                id,
            )
        }
        val auditScope = if (corrections) "closed_correction" else "financial_reports"
        sql.audit(
            checkNotNull(session.userId),
            "client.club.$auditScope." + if (active) "grant" else "revoke",
            client,
            clubId,
            version + 1,
            session.now,
            session.correlation,
            buildJsonObject { put("assignmentId", id.toString()) },
        )
        val result = if (corrections) "closed_correction_grant" else "club_report_grant"
        return MutationResult(result, clubId, client, list())
    }

    fun granted(client: Long): Boolean = grantBasis(client) != null

    fun grantBasis(client: Long): String? =
        if (
            sql.row(
                "SELECT 1 AS present FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=CURRENT_SCHEMA " +
                    "AND LOWER(TABLE_NAME)='client_club_financial_report_access'",
            ) == null
        ) {
            null
        } else {
            sql
                .row(
                    "SELECT s.id,g.version FROM ($sources AND a.user_id=?) s " +
                        "JOIN $table g ON g.assignment_id=s.id AND " +
                        "g.client_id=s.client_id AND g.club_id=s.club_id " +
                        "WHERE g.active=TRUE AND EXISTS (SELECT 1 FROM permissions WHERE code=?) ORDER BY s.id LIMIT 1",
                    session.now,
                    client,
                    clubId,
                    session.userId,
                    READ_FINANCIAL_REPORTS,
                )?.let { "grant:${it["id"]}:${it["version"]}" }
        }

    fun activeCorrectionAssignment(client: Long): java.util.UUID? {
        if (!corrections || !sql.closedCorrectionsPresent) return null
        val row =
            sql.rows(
                "SELECT s.* FROM ($sources AND a.user_id=?) s " +
                    "JOIN $table g ON g.assignment_id=s.id AND g.client_id=s.client_id AND g.club_id=s.club_id " +
                    "WHERE g.active=TRUE ORDER BY s.id",
                session.now,
                client,
                clubId,
                session.userId,
            )
        return row.firstOrNull(::eligibleForCorrection)?.get("id")?.let(java.util.UUID::fromString)
    }

    private fun eligibleForCorrection(source: DbRow): Boolean =
        session.managerSourcePermissions(source).containsAll(setOf(READ_TABLE_MONEY, RECORD_TABLE_TOP_UP))

    private fun grant(
        client: Long,
        assignmentId: java.util.UUID,
    ): DbRow? =
        sql.row(
            "SELECT active,version FROM $table WHERE client_id=? AND club_id=? AND assignment_id=?",
            client,
            clubId,
            assignmentId,
        )

    private fun owner(): Long {
        val client = session.requireClubGrant(clubId)
        if (session.businessOwnerRef(client, clubId) == null) fail("not_found")
        return client
    }

    private fun JsonObject.boolean(key: String): Boolean =
        when (this[key]) {
            JsonPrimitive(true) -> true
            JsonPrimitive(false) -> false
            else -> fail("validation_error")
        }
}
