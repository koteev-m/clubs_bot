package com.example.bot.data.client.onboarding

import java.time.Instant
import java.util.UUID

data class PilotBinding(
    val id: UUID,
    val bot: Long,
    val intentVersion: Long,
)

data class PilotLease(
    val id: UUID,
    val bot: Long,
    val epoch: Long,
    val startedAt: Instant,
    val operatorBinding: String? = null,
)

enum class PilotAction { START, RESUME, ROTATE, SUSPEND, DISABLE, FINISH }

enum class PilotField(
    val permission: ManagedBotPermission,
    val min: Int,
    val max: Int,
    val remote: Boolean = true,
) {
    NAME(ManagedBotPermission.APPEARANCE, 1, NAME_MAX),
    SHORT_DESCRIPTION(ManagedBotPermission.APPEARANCE, 0, SHORT_DESCRIPTION_MAX),
    DESCRIPTION(ManagedBotPermission.APPEARANCE, 0, DESCRIPTION_MAX),
    AVATAR(ManagedBotPermission.APPEARANCE, 1, AVATAR_MAX),
    OPEN_BUTTON(ManagedBotPermission.MENU, 1, OPEN_BUTTON_MAX),
    WELCOME(ManagedBotPermission.WELCOME, 0, WELCOME_MAX, false),
    GUEST_MENU(ManagedBotPermission.MENU, 1, GUEST_MENU_MAX, false),
    ;

    fun accepts(value: String): Boolean =
        value.codePointCount(0, value.length) in min..max &&
            value.length <= SETTING_STORAGE_MAX &&
            (this != GUEST_MENU || value in setOf("CLUB", "CLUB_AND_BOOKINGS")) &&
            (this != AVATAR || AVATAR_HANDLE.matches(value))
}

data class PilotSettingReceipt(
    val field: PilotField,
    val status: String,
    val appliedValue: String?,
)

data class PilotState(
    val binding: PilotBinding,
    val version: Long,
    val status: String?,
    val rights: Set<ManagedBotPermission>,
    val actions: Set<PilotAction>,
    val webhookReady: Boolean?,
    val signedEntry: Boolean?,
    val replyProven: Boolean?,
    val guestEntry: String?,
    val linkExpiresAt: Instant?,
    val verifiedUntil: Instant?,
    val settings: List<PilotSettingReceipt>,
    val assignments: List<PilotAssignment>?,
)

data class PilotCommand(
    val action: PilotAction,
    val version: Long,
    val key: String,
)

data class PilotOwnerProof(
    val binding: PilotBinding,
    val observedAt: Instant,
    val operatorBinding: String? = null,
)

/** This proof comes from a separate authorized verifier; getMe is never its source. */
fun interface PilotOwnershipVerifier {
    fun verify(binding: PilotBinding): PilotOwnerProof?
}

data class PilotSettingWork(
    val lease: PilotLease,
    val field: PilotField,
    val expected: String,
    val apply: Boolean,
    val actor: OnboardingActor,
)

private val AVATAR_HANDLE = Regex("[A-Za-z0-9_-]+")

data class PilotGrant(
    val assignment: UUID,
    val assignmentVersion: Long,
    val permission: ManagedBotPermission,
    val enabled: Boolean,
)

private const val NAME_MAX = 64

private const val SHORT_DESCRIPTION_MAX = 120

private const val DESCRIPTION_MAX = 512

private const val AVATAR_MAX = 200

private const val OPEN_BUTTON_MAX = 64

private const val WELCOME_MAX = 500

private const val GUEST_MENU_MAX = 20

private const val SETTING_STORAGE_MAX = 1024

data class PilotAssignment(
    val id: UUID,
    val version: Long,
    val name: String,
    val role: String,
    val rights: Set<ManagedBotPermission>,
)
