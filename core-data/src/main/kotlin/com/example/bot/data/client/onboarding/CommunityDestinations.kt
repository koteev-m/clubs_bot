package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import java.sql.SQLException
import javax.sql.DataSource

private fun OnboardingSql.staffAddress(group: Long) =
    row(
        "SELECT 1 WHERE EXISTS (SELECT 1 FROM clubs WHERE admin_chat_id=? OR admin_channel_id=?) " +
            "OR EXISTS (SELECT 1 FROM hq_notify WHERE chat_id=?) " +
            "OR EXISTS (SELECT 1 FROM club_ops_chat_config WHERE chat_id=?)",
        group,
        group,
        group,
        group,
    ) != null

/** The same destination check for new selections, existing connections,
 * membership signals and unfinished removals, including a changed audience. */
internal fun OnboardingSql.staffGroup(
    group: Long,
    freshChannel: Long? = null,
): Boolean {
    if (staffAddress(group) || freshChannel?.let(::staffAddress) == true) return true
    val bindings =
        rows(
            "SELECT l.audience FROM season_community_links l " +
                "WHERE l.group_id=? AND l.realm='LOCAL' AND (l.closed_at IS NULL OR EXISTS (" +
                "SELECT 1 FROM season_title_consents t WHERE t.link_id=l.link_id AND t.state<>'HIDDEN'))",
            group,
        )
    val known =
        buildSet<Long> {
            bindings.forEach { link ->
                Json.decodeFromString<ClubGroup>(checkNotNull(link["audience"])).channel?.let(::add)
            }
            rows("SELECT channel_id FROM season_local_staff_channels WHERE group_id=?", group)
                .forEach { add(it.long("channel_id")) }
        }
    return known.any { it != freshChannel && staffAddress(it) }
}

internal fun OnboardingSql.staffAudience(group: ClubGroup): Boolean = staffGroup(group.id, group.channel)

internal fun OnboardingSql.rememberStaffChannel(
    group: Long,
    channel: Long?,
) {
    if (channel == null || channel >= 0 || !staffAddress(channel)) return
    insertCommunityRecordOnce(
        "INSERT INTO season_local_staff_channels(group_id,channel_id) VALUES(?,?)",
        group,
        channel,
    )
}

private fun DataSource.reservedForStaff(group: Long): Boolean = onboardingTransaction(true) { it.staffGroup(group) }

/** Save the exclusion before returning to either cabinet, even with no
 * consent or binding and even when a subsequent command is rejected. */
internal fun LocalTitleGateway.checkedGroup(
    id: Long,
    owner: Long,
    data: DataSource,
): GroupCheck {
    val result = group(id, owner, data::reservedForStaff)
    val audience = result.group?.takeIf { it.id == id }
    val channel = result.protectedChannel ?: audience?.channel
    if (audience == null && channel == null) return result
    return data.onboardingTransaction(readOnly = channel == null) { sql ->
        if (result.reason == "staff" || sql.staffGroup(id, channel)) {
            sql.rememberStaffChannel(id, channel)
            GroupCheck(null, "staff", channel)
        } else {
            result
        }
    }
}

/** A new assignment in another club need not have any row to lock yet.
 * Acquire the short fence only in the isolated adapter, never across a response.
 * READ COMMITTED callers must re-read the registries after acquiring it. */
internal fun OnboardingSql.tryHoldTitleDestinations(): Boolean =
    when (connection.metaData.databaseProductName) {
        "H2" -> true // Functional profile only. The second read is not a cross-session guarantee.
        "PostgreSQL" -> {
            val point = connection.setSavepoint()
            try {
                connection.createStatement().use {
                    it.execute("LOCK TABLE clubs, hq_notify, club_ops_chat_config IN SHARE MODE NOWAIT")
                    // A concurrent cabinet can discover a new channel even if the
                    // three registries never change. This transaction may itself
                    // need to record it, so avoid upgrading a shared lock.
                    it.execute("LOCK TABLE season_local_staff_channels IN SHARE ROW EXCLUSIVE MODE NOWAIT")
                }
                true
            } catch (e: SQLException) {
                connection.rollback(point)
                if (e.sqlState != "55P03") throw e
                false
            } finally {
                connection.releaseSavepoint(point)
            }
        }
        else -> false
    }
