package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import java.security.MessageDigest
import java.util.HexFormat
import java.util.UUID

class GuestInvitationCommand(
    val key: UUID,
    val token: String,
)

data class GuestInvitationReceipt(
    val actorUserId: Long,
    val key: UUID,
)

internal class GuestInvitationReceipts(
    private val scope: GuestInvitationScope,
) {
    private val sql get() = scope.sql
    private val views = GuestInvitationViews(scope)

    fun replay(
        staff: GuestInvitationStaff,
        command: GuestInvitationCommand,
        requestDigest: String,
    ): GuestInvitationIssued? {
        val receipt =
            sql.row(
                "SELECT * FROM guest_personal_invitation_receipts " +
                    "WHERE club_id=? AND actor_user_id=? AND command_key=?",
                scope.club,
                staff.user,
                command.key,
            ) ?: return null
        if (receipt["request_digest"] != requestDigest) fail("idempotency_conflict")
        val row = views.byId(UUID.fromString(receipt["invitation_id"]))
        val tokenDigest = invitationHash(command.token)
        if (row["token_hash"] != tokenDigest || receipt["token_digest"] != tokenDigest || row["revoked_at"] != null) {
            fail("version_conflict")
        }
        return GuestInvitationIssued(views.card(row, staff), command.token, delivery = receipt["delivery_status"])
    }

    fun save(
        staff: GuestInvitationStaff,
        command: GuestInvitationCommand,
        requestDigest: String,
        id: UUID,
        recipient: Long? = null,
    ): GuestInvitationIssued {
        val delivery = recipient?.let { "unconfirmed" }
        sql.update(
            "INSERT INTO guest_personal_invitation_receipts (club_id,actor_user_id,command_key,request_digest," +
                "invitation_id,token_digest,delivery_status,created_at) VALUES (?,?,?,?,?,?,?,?)",
            scope.club,
            staff.user,
            command.key,
            requestDigest,
            id,
            invitationHash(command.token),
            delivery,
            scope.now,
        )
        return GuestInvitationIssued(
            views.card(views.byId(id), staff),
            command.token,
            recipient,
            delivery,
            GuestInvitationReceipt(staff.user, command.key),
        )
    }

    fun delivered(
        receipt: GuestInvitationReceipt,
        status: String,
    ) {
        require(status in setOf("delivered", "failed", "unconfirmed"))
        sql.update(
            "UPDATE guest_personal_invitation_receipts SET delivery_status=? " +
                "WHERE club_id=? AND actor_user_id=? AND command_key=? AND delivery_status='unconfirmed'",
            status,
            scope.club,
            receipt.actorUserId,
            receipt.key,
        )
    }
}

internal fun invitationHash(value: String): String =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)))

internal fun invitationRequestDigest(vararg fields: String?): String =
    invitationHash(JsonArray(fields.map(::JsonPrimitive)).toString())
