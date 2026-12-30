package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.loadManagerSources
import com.example.bot.data.client.assignments.managerSources
import com.example.bot.data.client.assignments.targetManagerTuple
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.put

// Keep all original assignment IDs. Tasks, channel grants and notification consent refer to those IDs.
internal fun ManagerAssignmentWriter.directionSources(
    row: DbRow,
    body: JsonObject,
): List<DbRow> {
    if ("managerSources" !in body) return listOf(row)
    val expected = body["managerSources"] as? JsonObject ?: fail("validation_error")
    if (row["role_code"] !in managerKinds) fail("forbidden")
    val actual =
        list(row.long("client_id"), row.long("club_id"))
            .filter { it["user_id"] == row["user_id"] && it["role_code"] in managerKinds }
            .sortedBy { managerKinds.indexOf(it["role_code"]) }
    val versions = actual.associate { checkNotNull(it["id"]) to JsonPrimitive(it["version"]) }
    if (versions != expected || actual.firstOrNull()?.get("id") != row["id"]) fail("version_conflict")
    if (actual.any { !canRevoke(row.long("client_id"), it) }) fail("forbidden")
    return actual
}

internal fun OnboardingSession.putManagerProfile(
    json: JsonObjectBuilder,
    client: Long,
    club: Long,
) {
    if (!targetManagerTuple(client, club)) return
    val assignments = managerSources(client, club)
    if (assignments.isNotEmpty() && sql.hasStaffCards() && businessClub(client, club)) json.put("staffCard", true)
    val sources = assignments.filter { it["role_code"] in managerKinds }
    if (sources.any { managerFeature(it, WORK_ENTRANCE) }) json.put("entranceAssigned", true)
    if (sources.isNotEmpty() && sql.managerProfilesPresent) {
        json.put("managerProfile", true)
        if (isPublishedWorkingClub(client, club) &&
            sql.supportAccessPresent() &&
            "support.view" in sql.clubSupportPermissions(club, checkNotNull(userId), now)
        ) {
            json.put("canViewSupport", true)
        }
        sources
            .sortedBy { managerKinds.indexOf(it["role_code"]) }
            .firstNotNullOfOrNull { it["manager_title"]?.takeIf(String::isNotBlank) }
            ?.let { json.put("positionTitle", it) }
    }
}

// Run under the roster lock, including before new grants. A later grant must never reactivate
// a payment permission or an opt-in which lost its source on a partial revocation.
internal fun OnboardingSession.pruneManagerDependencies(
    client: Long,
    club: Long,
    user: Long,
) {
    if (!sql.managerProfilesPresent) return
    val active = loadManagerSources(client, club, user).filter { it["role_code"] in managerKinds }
    if (active.none { managerFeature(it, SEAT_TABLE) }) {
        for (row in active) {
            val actions = row.invitedActions() ?: continue
            if (RECORD_TABLE_DEPOSIT in actions && SEAT_TABLE !in actions) {
                ManagerAccessProfile(this).write(row, row["manager_title"].orEmpty(), actions - RECORD_TABLE_DEPOSIT)
            }
        }
    }
    if (!sql.staffNoticesPresent) return
    val access = StaffNoticeAccess(sql, club, user, now)
    for (category in StaffNoticeCategory.entries) {
        val saved = sql.staffNoticePreference(club, user, category) ?: continue
        if (saved["authority_hash"] != access.fingerprint(category)) {
            sql.clearStaffNoticePreference(club, user, category)
        }
    }
}
