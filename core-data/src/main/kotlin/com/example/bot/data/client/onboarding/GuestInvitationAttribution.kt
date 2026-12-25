package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.managerSources
import java.util.UUID

/** Writers hold the client row throughout acceptance and attribution. */
internal class GuestInvitationAttribution(
    private val scope: GuestInvitationScope,
) {
    private val sql get() = scope.sql

    fun winner(
        night: Long,
        user: Long,
    ): UUID? =
        sql
            .row(
                "SELECT invitation_id FROM guest_invitation_attributions WHERE club_id=? AND night_id=? AND user_id=?",
                scope.club,
                night,
                user,
            )?.get("invitation_id")
            ?.let(UUID::fromString)

    fun record(
        night: Long,
        user: Long,
        invitation: UUID,
        promoter: Long?,
        entry: Long? = null,
    ) {
        if (sql.promoPresent) {
            sql.update(
                "UPDATE promoter_guest_registration_links SET closed_at=?,active_list_id=NULL " +
                    "WHERE recipient_id=? AND closed_at IS NULL AND list_id IN " +
                    "(SELECT list_id FROM promo_sources WHERE club_id=? AND night_id=?)",
                scope.now,
                user,
                scope.club,
                night,
            )
        }
        sql.update(
            "INSERT INTO guest_invitation_attributions(club_id,night_id,user_id,invitation_id,promoter_id,entry_id) " +
                "VALUES (?,?,?,?,?,?)",
            scope.club,
            night,
            user,
            invitation,
            promoter,
            entry,
        )
    }

    fun promoter(
        actor: OnboardingActor,
        creator: Long,
        clock: java.time.Clock,
    ): Long? =
        creator.takeIf {
            OnboardingSession(sql, actor, null, null, clock)
                .managerSources(scope.client, scope.club, it)
                .any { assignment -> assignment["role_code"] == "PROMOTER" }
        }
}

internal fun OnboardingSql.registrationAttributionPresent(): Boolean =
    row(
        "SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=CURRENT_SCHEMA " +
            "AND LOWER(TABLE_NAME)='guest_invitation_attributions'",
    ) != null

internal fun OnboardingSql.reserved(
    club: Long,
    night: Long,
    user: Long,
    now: java.time.Instant,
): DbRow? =
    row(
        "SELECT s.team_id FROM promo_sources s JOIN promoter_guest_registration_links r ON " +
            "r.active_list_id=s.list_id " +
            "WHERE s.club_id=? AND s.night_id=? AND r.recipient_id=? AND r.reserved_until>?",
        club,
        night,
        user,
        now,
    )
