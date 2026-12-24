package com.example.bot.data.support

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.onboarding.MANAGER_AUTH_SECONDS
import com.example.bot.data.client.onboarding.OnboardingSql
import com.example.bot.data.client.onboarding.supportRolesSql
import com.example.bot.data.client.onboarding.updateLock
import com.example.bot.data.security.PermissionCode
import com.example.bot.data.security.Role
import com.example.bot.data.security.UserRolePermissionRepository
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.withContext
import java.time.Clock
import java.time.Instant
import javax.sql.DataSource
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** Authority for the published cabinet, independent of the legacy role repository. */
class CabinetSupportPermissions(
    private val dataSource: DataSource,
    private val clubId: Long,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) : UserRolePermissionRepository {
    override suspend fun hasClubPermission(
        userId: Long,
        clubId: Long,
        allowedRoles: Set<Role>,
        permission: PermissionCode,
    ): Boolean = clubId in listClubIdsForPermission(userId, allowedRoles, permission)

    override suspend fun listClubIdsForPermission(
        userId: Long,
        allowedRoles: Set<Role>,
        permission: PermissionCode,
    ): Set<Long> =
        withContext(dispatcher) {
            if (!freshCabinetSupportAuthentication(clock.instant())) return@withContext emptySet()
            val allowed =
                dataSource.connection.use {
                    OnboardingSql(it).supportRole(clubId, userId, permission, clock.instant()) in allowedRoles
                }
            if (allowed && freshCabinetSupportAuthentication(clock.instant())) setOf(clubId) else emptySet()
        }
}

internal fun OnboardingSql.lockSupportClient(club: Long): Boolean =
    row(
        "SELECT c.id FROM clients c WHERE c.is_active=TRUE AND c.archived_at IS NULL AND EXISTS (" +
            "SELECT 1 FROM client_working_clubs w WHERE w.client_id=c.id AND w.club_id=?)" + updateLock(),
        club,
    ) != null

internal fun OnboardingSql.supportRole(
    club: Long,
    user: Long,
    permission: PermissionCode,
    now: Instant,
): Role? =
    rows(
        "SELECT s.role_code FROM ($activeManagerSourcesSql) s " +
            "JOIN client_club_support_access g ON g.assignment_id=s.id " +
            "JOIN client_working_clubs w ON w.club_id=s.club_id AND w.client_id=s.client_id " +
            "WHERE s.club_id=? AND s.user_id=? AND g.permission_code=? " +
            "AND s.role_code IN ($supportRolesSql) ORDER BY s.role_code LIMIT 1",
        now,
        club,
        user,
        permission.value,
    ).singleOrNull()?.let {
        if (it["role_code"] == "CLUB_MANAGER") Role.CLUB_ADMIN else Role.MANAGER
    }

class CabinetSupportAuthentication(
    val authenticatedAt: Instant,
) : AbstractCoroutineContextElement(Key) {
    companion object Key : CoroutineContext.Key<CabinetSupportAuthentication>
}

internal suspend fun freshCabinetSupportAuthentication(now: Instant): Boolean =
    currentCoroutineContext()[CabinetSupportAuthentication]?.authenticatedAt?.let {
        it <= now && now < it.plusSeconds(MANAGER_AUTH_SECONDS)
    } == true
