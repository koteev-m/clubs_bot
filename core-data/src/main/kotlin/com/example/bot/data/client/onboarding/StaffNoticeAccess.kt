package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.READ_REPORTS
import com.example.bot.data.client.assignments.loadManagerSources
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSourceRef
import com.example.bot.data.client.assignments.targetManagerTuple
import com.example.bot.data.security.PermissionCodes
import com.example.bot.data.support.supportRole
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID

enum class StaffNoticeCategory { BOOKINGS, TABLES, SUPPORT, SHIFTS, REPORTS, TASKS }

internal fun OnboardingSql.noticeClient(club: Long): Long? =
    row(
        "SELECT a.id FROM client_clubs c JOIN clients a ON a.id=c.client_id " +
            "WHERE c.club_id=? AND a.is_active=TRUE AND a.archived_at IS NULL",
        club,
    )?.long("id")

internal class StaffNoticeAccess(
    private val sql: OnboardingSql,
    private val club: Long,
    private val user: Long,
    private val now: Instant,
) {
    internal val client = sql.noticeClient(club)
    internal val telegram =
        sql
            .row("SELECT telegram_user_id FROM users WHERE id=?", user)
            ?.get("telegram_user_id")
            ?.toLongOrNull()
            ?.takeIf { it > 0 }

    // This session is only used for authority and night predicates that don't authenticate an HTTP actor.
    private val policySession =
        OnboardingSession(
            sql,
            OnboardingActor(telegram ?: 0, ""),
            user,
            null,
            Clock.fixed(now, ZoneOffset.UTC),
        )

    private val assignments by lazy {
        val active =
            client
                ?.takeIf { policySession.targetManagerTuple(it, club) }
                ?.let { policySession.loadManagerSources(it, club, user) }
                .orEmpty()
                .filter { READ_CLUB in policySession.managerSourcePermissions(it) }
        val personal =
            active.any { it["role_code"] in managerKinds && policySession.managerFeature(it, MANAGE_NOTICES) }
        active.filter { it["role_code"] !in managerKinds || personal }
    }

    private fun reportAuthority(clientId: Long): String? {
        val owner = policySession.businessOwnerRef(clientId, club)
        val network = assignments.firstOrNull { READ_REPORTS in policySession.managerSourcePermissions(it) }
        return owner ?: network?.managerSourceRef() ?: assignments
            .firstOrNull { it["role_code"] == "CLUB_MANAGER" }
            ?.let { ClubReportAccess(policySession, club).grantBasis(clientId) }
    }

    private fun taskAuthority(): String? =
        assignments
            .filter { isTaskRecipient(it["role_code"]) && policySession.managerFeature(it, RECEIVE_TASKS) }
            .takeIf { it.isNotEmpty() }
            ?.joinToString(",") { it.managerSourceRef() }

    fun taskRecipient(task: DbRow): Boolean =
        task.long("assignee_id") == user &&
            assignments.any {
                policySession.managerFeature(it, RECEIVE_TASKS) &&
                    it.taskAssignment().source == task["assignee_source"]
            }

    fun readableDeskNight(id: Long): Boolean =
        client?.let { ClubNightDesk(policySession, club).readableBookingNight(it, id) } != null

    fun historicalSeating(id: Long): Boolean {
        val clientId = client ?: return false
        val allowed =
            if (policySession.targetManagerTuple(clientId, club)) {
                assignments.any {
                    val permissions = policySession.managerSourcePermissions(it)
                    READ_TABLE_MONEY in permissions || SEAT_TABLE in permissions
                }
            } else {
                sql.row(
                    "SELECT 1 FROM client_club_grants WHERE client_id=? AND club_id=? AND user_id=? " +
                        "AND is_active=TRUE AND permission_code IN (?,?)",
                    clientId,
                    club,
                    user,
                    READ_TABLE_MONEY,
                    SEAT_TABLE,
                ) != null
            }
        return allowed && ClubNightDesk(policySession, club).historicalNight(clientId, id) != null
    }

    fun fingerprint(category: StaffNoticeCategory): String? {
        val clientId = client
        val account = telegram
        val legacy = category == StaffNoticeCategory.BOOKINGS || category == StaffNoticeCategory.SUPPORT
        val supported = legacy || sql.staffNoticeV2
        if (clientId == null || account == null || !supported) return null
        val membership =
            sql.row(
                "SELECT version FROM client_memberships WHERE client_id=? AND user_id=? AND is_active=TRUE",
                clientId,
                user,
            )
        val basis =
            when (category) {
                StaffNoticeCategory.BOOKINGS, StaffNoticeCategory.TABLES -> bookingAuthority(clientId)
                StaffNoticeCategory.REPORTS -> reportAuthority(clientId)
                StaffNoticeCategory.TASKS -> taskAuthority()
                StaffNoticeCategory.SHIFTS ->
                    bookingAuthority(clientId) ?: assignments
                        .firstOrNull {
                            sql.financialShiftInstalled() && policySession.managerFeature(it, MANAGE_FINANCIAL_SHIFT)
                        }?.managerSourceRef()
                StaffNoticeCategory.SUPPORT -> supportAuthority(clientId)
            }
        return if (membership != null && basis != null) {
            digest("$clientId/$club/$user/$account/${membership.long("version")}/$basis")
        } else {
            null
        }
    }

    private fun bookingAuthority(client: Long): String? {
        if (policySession.targetManagerTuple(client, club)) {
            return assignments
                .filter { policySession.managerSourcePermissions(it).containsAll(setOf(READ_CLUB, READ_NIGHT_DESK)) }
                .takeIf { it.isNotEmpty() }
                ?.joinToString(",") { it.managerSourceRef() }
        }
        val grants =
            sql.rows(
                "SELECT permission_code,updated_at FROM client_club_grants WHERE client_id=? AND club_id=? " +
                    "AND user_id=? AND is_active=TRUE AND permission_code IN (?,?) ORDER BY permission_code",
                client,
                club,
                user,
                READ_CLUB,
                READ_NIGHT_DESK,
            )
        return grants.takeIf { it.size == 2 }?.joinToString(
            ",",
        ) { "${it["permission_code"]}:${it.instant("updated_at")}" }
    }

    private fun supportAuthority(client: Long): String? {
        if (!sql.isWorkingGuestClub(client, club) ||
            sql.supportRole(club, user, PermissionCodes.SUPPORT_VIEW, now) == null
        ) {
            return null
        }
        val sources =
            assignments
                .filter {
                    sql.row(
                        "SELECT 1 FROM client_club_support_access WHERE assignment_id=? AND permission_code=?",
                        UUID.fromString(it["id"]),
                        PermissionCodes.SUPPORT_VIEW.value,
                    ) != null
                }
        return sources.takeIf { it.isNotEmpty() }?.joinToString(",") { it.managerSourceRef() }
    }

    fun bookingNight(booking: UUID): Long? {
        val clientId = client ?: return null
        val row =
            sql.row(
                "SELECT b.event_id,n.id,n.timezone FROM bookings b " +
                    "JOIN canonical_night_event_links l ON l.club_id=b.club_id AND l.event_id=b.event_id " +
                    "JOIN club_operational_nights n ON n.id=l.canonical_night_id AND n.club_id=l.club_id " +
                    "WHERE b.id=? AND b.club_id=? AND n.end_at>?",
                booking,
                club,
                now,
            )
        val night = row?.let { sql.verifiedLinkedCanonicalNight(club, it.long("event_id"), it["timezone"]) }
        return night?.id?.takeIf { ClubNightDesk(policySession, club).readableBookingNight(clientId, it) != null }
    }
}

internal class StaffNoticeSettings(
    private val session: OnboardingSession,
    private val club: Long,
) {
    private val sql get() = session.sql
    private val user get() = session.userId ?: fail("not_found")

    fun profileCategories(): List<String> {
        if (!sql.staffNoticesPresent) return emptyList()
        val access = StaffNoticeAccess(sql, club, user, session.now)
        return StaffNoticeCategory.entries.filter { authority(access, it) != null }.map { it.name }
    }

    fun read(): JsonObject {
        authorize()
        val access = StaffNoticeAccess(sql, club, user, session.now)
        return buildJsonObject {
            StaffNoticeCategory.entries.forEach { category ->
                val authority = authority(access, category) ?: return@forEach
                val preference = sql.staffNoticePreference(club, user, category)
                put(category.name, preference?.get("authority_hash") == authority)
            }
        }
    }

    fun change(body: JsonObject): MutationResult {
        val client = authorize()
        body.only(listOf("category", "enabled"))
        val category =
            StaffNoticeCategory.entries.singleOrNull { it.name == body.string("category") }
                ?: fail("validation_error")
        val enabled =
            when (body["enabled"]) {
                JsonPrimitive(true) -> true
                JsonPrimitive(false) -> false
                else -> fail("validation_error")
            }
        val access = StaffNoticeAccess(sql, club, user, session.now)
        val authority = authority(access, category) ?: fail("not_found")
        val preference = sql.staffNoticePreference(club, user, category)
        if (!enabled || preference?.get("authority_hash") != authority) {
            sql.clearStaffNoticePreference(club, user, category)
            if (enabled) {
                sql.update(
                    "INSERT INTO staff_notice_preferences(club_id,user_id,category,opt_in,authority_hash) " +
                        "VALUES (?,?,?,?,?)",
                    club,
                    user,
                    category.name,
                    UUID.randomUUID(),
                    authority,
                )
            }
        }
        return MutationResult("staff_notice_settings", club, client, read())
    }

    private fun authorize(): Long {
        if (!sql.staffNoticesPresent) fail("not_found")
        session.requireBusinessIdentity()
        return session.requireClubGrant(club)
    }

    private fun authority(
        access: StaffNoticeAccess,
        category: StaffNoticeCategory,
    ): String? {
        if (category == StaffNoticeCategory.SUPPORT && club !in session.publishedGuestClubIds) return null
        return access.fingerprint(category)
    }
}

internal fun OnboardingSql.staffNoticePreference(
    club: Long,
    user: Long,
    category: StaffNoticeCategory,
): DbRow? =
    row(
        "SELECT opt_in,authority_hash FROM staff_notice_preferences WHERE club_id=? AND user_id=? AND category=?",
        club,
        user,
        category.name,
    )

internal fun OnboardingSql.clearStaffNoticePreference(
    club: Long,
    user: Long,
    category: StaffNoticeCategory,
) {
    if (staffNoticesPresent) {
        update(
            "DELETE FROM staff_notice_preferences WHERE club_id=? AND user_id=? AND category=?",
            club,
            user,
            category.name,
        )
    }
}
