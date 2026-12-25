package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.checkin.visitEarlyCutoff
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.util.UUID

internal class GuestInvitationOperations(
    private val scope: GuestInvitationScope,
    private val actor: OnboardingActor,
) {
    private val views = GuestInvitationViews(scope)
    private val receipts = GuestInvitationReceipts(scope)
    private val sql get() = scope.sql
    private val club get() = scope.club

    fun resolve(
        token: String,
        accept: Boolean,
    ): JsonObject {
        val row = views.byHash(invitationHash(token))
        val user = scope.provision(actor)
        val accepted = row["accepted_by"]?.toLong()
        val recipient = row["recipient_id"]?.toLong()
        val alreadyBoundElsewhere = accepted != null && accepted != user
        val restrictedToAnotherGuest = recipient != null && recipient != user
        if (alreadyBoundElsewhere || restrictedToAnotherGuest) fail("not_found")
        val state = views.state(row)
        if (state != "ISSUED" && state != "ACCEPTED") fail("not_found")
        if (!accept || accepted == user) return views.card(row)
        val attribution = GuestInvitationAttribution(scope).takeIf { sql.registrationAttributionPresent() }
        val night = row.long("night_id")
        val promoter = row["issuance_promoter_id"]?.toLong()
        val previous = attribution?.winner(night, user)
        val confirmed =
            if (previous != null && promoter != null) {
                previous
            } else {
                val id = UUID.fromString(row["id"])
                bind(id, user)
                if (previous == null) attribution?.record(night, user, id, promoter)
                id
            }
        return views.card(views.byId(confirmed))
    }

    private fun bind(
        id: UUID,
        user: Long,
    ) {
        val now = scope.now
        sql.update(
            "UPDATE guest_personal_invitations SET accepted_by=?,accepted_at=?,updated_at=? WHERE id=?",
            user,
            now,
            now,
            id,
        )
        audit(user, "accept", id, now)
    }

    fun issue(
        staff: GuestInvitationStaff,
        body: GuestInvitationIssue,
        command: GuestInvitationCommand,
    ): GuestInvitationIssued {
        val name = body.name.trim()
        val conditions = body.conditions.trim()
        val digest =
            invitationRequestDigest(
                "issue",
                body.night.toString(),
                name,
                conditions,
                body.earlierExpiry?.toString(),
                body.recipientTelegramId?.toString(),
                body.sendTelegram.toString(),
            )
        receipts.replay(staff, command, digest)?.let { return it }
        val expiry = expiry(views.eligibleNight(body.night), body.earlierExpiry)
        if (name.isEmpty() ||
            name.length > MAX_INVITED_NAME ||
            conditions.length > MAX_CONDITIONS
        ) {
            fail("validation_error")
        }
        if (body.sendTelegram && body.recipientTelegramId == null) fail("validation_error")
        val recipient = body.recipientTelegramId?.let { sql.user(it)?.long("id") ?: fail("not_found") }
        val promoter =
            if (!staff.manage && sql.registrationAttributionPresent()) {
                GuestInvitationAttribution(
                    scope,
                ).promoter(actor, staff.user, java.time.Clock.fixed(scope.now, java.time.ZoneOffset.UTC))
            } else {
                null
            }
        val id = store(staff.user, body, recipient, command.token, expiry, promoter)
        return receipts.save(staff, command, digest, id, body.recipientTelegramId.takeIf { body.sendTelegram })
    }

    fun issueForRegistration(
        promoter: Long,
        guest: Long,
        body: GuestInvitationIssue,
        entry: Long,
        shared: Boolean = false,
    ): JsonObject {
        val expiry = expiry(views.eligibleNight(body.night), body.earlierExpiry)
        val attributed = promoter.takeUnless { shared }
        val id = store(promoter, body, guest, UUID.randomUUID().toString(), expiry, attributed)
        bind(id, guest)
        GuestInvitationAttribution(scope).record(body.night, guest, id, attributed, entry)
        return views.card(views.byId(id))
    }

    private fun store(
        creator: Long,
        body: GuestInvitationIssue,
        recipient: Long?,
        token: String,
        expiry: Instant,
        promoter: Long?,
    ): UUID {
        val id = UUID.randomUUID()
        val now = scope.now
        sql.update(
            "INSERT INTO guest_personal_invitations (id,club_id,night_id,creator_id,guest_name,conditions," +
                "token_hash,qr_id,recipient_id,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            id,
            club,
            body.night,
            creator,
            body.name.trim(),
            body.conditions.trim(),
            invitationHash(token),
            UUID.randomUUID(),
            recipient,
            expiry,
            now,
            now,
        )
        if (promoter !=
            null
        ) {
            sql.update("UPDATE guest_personal_invitations SET issuance_promoter_id=? WHERE id=?", promoter, id)
        }
        audit(creator, "issue", id, now)
        return id
    }

    fun manage(
        staff: GuestInvitationStaff,
        id: UUID,
        earlierExpiry: Instant?,
        command: GuestInvitationCommand?,
    ): GuestInvitationIssued {
        val row = views.byId(id)
        if (views.isRegistration(row, teamOnly = true) && (!staff.manage || command != null)) fail("not_found")
        if (!staff.manage && (!staff.issue || row.long("creator_id") != staff.user)) fail("not_found")
        return if (command == null) revoke(staff, row, id) else rotate(staff, row, id, earlierExpiry, command)
    }

    private fun revoke(
        staff: GuestInvitationStaff,
        row: DbRow,
        id: UUID,
    ): GuestInvitationIssued {
        if (views.state(row) == "USED") fail("invalid_transition")
        if (row["revoked_at"] == null) {
            val now = scope.now
            sql.update("UPDATE guest_personal_invitations SET revoked_at=?,updated_at=? WHERE id=?", now, now, id)
            audit(staff.user, "revoke", id, now)
        }
        return GuestInvitationIssued(views.card(views.byId(id), staff))
    }

    private fun rotate(
        staff: GuestInvitationStaff,
        row: DbRow,
        id: UUID,
        earlierExpiry: Instant?,
        command: GuestInvitationCommand,
    ): GuestInvitationIssued {
        val digest = invitationRequestDigest("reissue", id.toString(), earlierExpiry?.toString())
        receipts.replay(staff, command, digest)?.let { return it }
        if (views.state(row) == "USED") fail("invalid_transition")
        val night = views.eligibleNight(row.long("night_id"))
        val currentExpiry = minOf(row.instant("expires_at"), night.instant("end_at")).takeIf { it > scope.now }
        val expiry = expiry(night, earlierExpiry ?: currentExpiry)
        if (views.isRegistration(row) && (currentExpiry == null || expiry > currentExpiry)) fail("invalid_transition")
        val now = scope.now
        sql.update(
            "UPDATE guest_personal_invitations SET token_hash=?,qr_id=?,expires_at=?,revoked_at=NULL," +
                "admitted_by=NULL,admitted_at=NULL,admission_method=NULL,admitted_visit_generation=NULL," +
                "updated_at=? WHERE id=?",
            invitationHash(command.token),
            UUID.randomUUID(),
            expiry,
            now,
            id,
        )
        audit(staff.user, "reissue", id, now)
        return receipts.save(staff, command, digest, id)
    }

    fun admit(
        staff: GuestInvitationStaff,
        id: UUID,
        byQr: Boolean,
        readmitVersion: Long?,
    ): JsonObject {
        if (!sql.lockBookingAdmission(club)) fail("not_found")
        val row = views.byId(id, byQr)
        val inviteId = UUID.fromString(row["id"])
        if (isAdmissionReplay(row, readmitVersion)) return views.card(row, staff)
        if (!views.isOpenForAdmission(row)) fail("invalid_transition")
        val guest = row["accepted_by"]?.toLong()
        if (byQr && guest == null) fail("not_found")
        val now = scope.now
        val method = if (byQr) "QR" else "NAME"
        val generation = guest?.let { saveVisit(row, it, staff.user, now) }
        sql.update(
            "UPDATE guest_personal_invitations SET admitted_by=?,admitted_at=?,admission_method=?," +
                "admitted_visit_generation=?,updated_at=? WHERE id=?",
            staff.user,
            now,
            method,
            generation,
            now,
            inviteId,
        )
        sql.update(
            "INSERT INTO guest_personal_invitation_audit (invitation_id,actor_user_id,action,occurred_at," +
                "admission_method,visit_generation) VALUES (?,?,'admit',?,?,?)",
            inviteId,
            staff.user,
            now,
            method,
            generation,
        )
        return views.card(views.byId(inviteId), staff)
    }

    private fun isAdmissionReplay(
        row: DbRow,
        readmitVersion: Long?,
    ): Boolean =
        when (views.state(row)) {
            "USED" -> true
            "CORRECTED" -> {
                if (readmitVersion != null && row["visit_version"]?.toLong() != readmitVersion) {
                    fail("version_conflict")
                }
                readmitVersion == null
            }
            else -> {
                if (readmitVersion != null) fail("version_conflict")
                false
            }
        }

    private fun saveVisit(
        row: DbRow,
        guest: Long,
        staff: Long,
        now: Instant,
    ): Long {
        val start = row.instant("legacy_start_at")
        val cutoff = visitEarlyCutoff(sql, club, start)
        val early = cutoff != null && now <= cutoff
        val current =
            sql.row(
                "SELECT id,entry_type,guest_admission_voided_at,guest_admission_void_generation FROM club_visits " +
                    "WHERE club_id=? AND night_start_utc=? AND user_id=? FOR UPDATE",
                club,
                start,
                guest,
            )
        when {
            current == null ->
                sql.update(
                    "INSERT INTO club_visits (club_id,night_start_utc,event_id,user_id,first_checkin_at," +
                        "actor_user_id,entry_type,is_early,created_at,updated_at) " +
                        "VALUES (?,?,?,?,?,?,'GUEST_LIST_ENTRY',?,?,?)",
                    club,
                    start,
                    row.long("event_id"),
                    guest,
                    now,
                    staff,
                    early,
                    now,
                    now,
                )
            current["entry_type"] == "TABLE_DEPOSIT" || current["guest_admission_voided_at"] != null ->
                sql.update(
                    "UPDATE club_visits SET event_id=?,first_checkin_at=?,actor_user_id=?,actor_role=NULL," +
                        "entry_type='GUEST_LIST_ENTRY',is_early=?,guest_admission_voided_at=NULL," +
                        "guest_admission_version=guest_admission_version+1,updated_at=? WHERE id=?",
                    row.long("event_id"),
                    now,
                    staff,
                    early,
                    now,
                    current.long("id"),
                )
        }
        return current?.long("guest_admission_void_generation") ?: 1L
    }

    private fun expiry(
        row: DbRow,
        earlier: Instant?,
    ): Instant {
        val end = row.instant("end_at")
        val result = earlier ?: end
        if (result <= scope.now || result > end) fail("validation_error")
        return result
    }

    private fun audit(
        user: Long,
        action: String,
        id: UUID,
        now: Instant,
    ) {
        sql.update(
            "INSERT INTO guest_personal_invitation_audit (invitation_id,actor_user_id,action,occurred_at) " +
                "VALUES (?,?,?,?)",
            id,
            user,
            action,
            now,
        )
    }

    private companion object {
        const val MAX_CONDITIONS = 1000
    }
}
