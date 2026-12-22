package com.example.bot.data.client.onboarding

import com.example.bot.data.client.ClientWorkSession
import kotlinx.serialization.json.JsonObject

/** Constructed exclusively from the fresh, server-verified platform connection identity. */
data class OnboardingActor(
    val telegramUserId: Long,
    val connectionKey: String,
    val displayName: String? = null,
    val username: String? = null,
    val managerAuthenticatedAt: java.time.Instant? = null,
    val workSession: ClientWorkSession? = null,
)

enum class OnboardingRead {
    INVITATION_RESOLVE,
    INVITATION_STATUS,
    CLIENT_ONBOARDING,
    CONFIG_TEMPLATES,
    CLIENT_APPLICATION_SEARCH,
    CLIENT_APPLICATION_GET,
    CLUB_TEAM_GET,
    CLUB_MANAGERS_GET,
    MANAGER_INVITATION_RESOLVE,
    MANAGER_INVITATION_STATUS,
    CLUB_PREPARATION_GET,
    CLUB_PROFILE_GET,
    CLUB_LAYOUT_GET,
    CLUB_FINANCE_GET,
    CLUB_MODULE_SETTINGS_GET,
    CLUB_CALENDAR_GET,
    CLUB_CALENDAR_COMMAND_RESOLVE,
    CLUB_NIGHT_EVENT_CANDIDATE,
    CLUB_BOOKING_RULES_GET,
    CLUB_BOOKING_PREVIEW_GET,
    CLUB_TABLE_AVAILABILITY_GET,
    CLUB_PLAN_GET,
    PLATFORM_INVITATION_GET,
    PLATFORM_CLIENT_SEARCH,
    PLATFORM_CLUB_SEARCH,
    PLATFORM_SUMMARY,
    PLATFORM_CLIENT_GET,
    CLUB_BUSINESS_OVERVIEW,
    CLUB_OPERATIONS_GET,
    STAFF_NOTICE_SETTINGS_GET,
    STAFF_NOTICE_OPEN,
    PROMOTER_WORKSPACE_GET,
    PROMOTER_GUEST_LIST_GET,
    PROMOTER_ANALYTICS_GET,
    CLUB_DEPOSIT_CONFIG_GET,
    CLUB_OPERATING_REPORTS,
    CLUB_FINANCIAL_REPORTS,
    CLUB_FINANCIAL_REPORT_PERIOD,
    CLUB_CLOSED_SHIFT_REPORT,
    CLUB_FINANCIAL_SHIFT,
    CLUB_REPORT_ACCESS_GET,
    CLOSED_CORRECTION_ACCESS_GET,
    PLATFORM_APPLICATION_SEARCH,
    PLATFORM_APPLICATION_GET,
}

enum class OnboardingMutation {
    INVITATION_ISSUE,
    INVITATION_CLAIM,
    INVITATION_CONFIRM,
    INVITATION_REVOKE,
    INVITATION_REISSUE,
    MEMBER_REVOKE,
    MEMBER_RESTORE,
    APPLICATION_CREATE,
    APPLICATION_UPDATE,
    APPLICATION_SUBMIT,
    APPLICATION_CANCEL,
    APPLICATION_REVIEW,
    APPLICATION_APPROVE,
    APPLICATION_REJECT,
    PLATFORM_APPLICATION_CANCEL,
    APPLICATION_CREATE_CLUB,
    CLUB_TEAM_UPDATE,
    CLUB_MANAGERS_UPDATE,
    MANAGER_INVITATION_CLAIM,
    CLUB_PREPARATION_UPDATE,
    CLUB_PROFILE_UPDATE,
    CLUB_FINANCE_UPDATE,
    CLUB_FINANCIAL_SHIFT_UPDATE,
    CLUB_MODULE_SETTINGS_UPDATE,
    CLUB_ZONE_CREATE,
    CLUB_ZONE_UPDATE,
    CLUB_ZONE_REMOVE,
    CLUB_HALL_CREATE,
    CLUB_HALL_UPDATE,
    CLUB_TABLE_CREATE,
    CLUB_TABLE_BATCH_CREATE,
    CLUB_TABLE_UPDATE,
    CLUB_PLAN_UPLOAD,
    CLUB_PLAN_REMOVE,
    CLUB_CALENDAR_UPDATE,
    CLUB_NIGHT_EVENT_LINK,
    CLUB_BOOKING_RULES_UPDATE,
    CLIENT_LIMIT_UPDATE,
    CLIENT_PROFILE_UPDATE,
    BUSINESS_OWNER_CONFIRM,
    BUSINESS_CLUB_CONFIRM,
    CLIENT_ARCHIVE,
    CLIENT_RESTORE,
    CLUB_CREATE,
    CONFIG_SAVE,
    CONFIG_PUBLISH,
    CONFIG_PREVIEW,
    CONFIG_APPLY,
    CLUB_OPERATIONS_UPDATE,
    STAFF_NOTICE_SETTINGS_UPDATE,
    PROMOTER_BOOKING_CREATE,
    PROMOTER_GUEST_LIST_CHANGE,
    CLUB_DEPOSIT_CONFIG_UPDATE,
    CLUB_REPORT_ACCESS_UPDATE,
    CLOSED_CORRECTION_ACCESS_UPDATE,
    ;

    val requiresFreshStaffAuthorization: Boolean
        get() =
            when (this) {
                CLUB_MANAGERS_UPDATE, MANAGER_INVITATION_CLAIM, CLUB_TEAM_UPDATE,
                CLUB_REPORT_ACCESS_UPDATE, CLOSED_CORRECTION_ACCESS_UPDATE,
                -> true
                else -> false
            }
}

class OnboardingFailure(
    val code: String,
    val details: Map<String, String>? = null,
) : RuntimeException(code)

interface ClientOnboardingRepository : ClubStaffTaskRepository {
    suspend fun exportReport(
        actor: OnboardingActor,
        clubId: Long,
        kind: ClubExportKind,
        body: JsonObject,
    ): ClubExportFile

    suspend fun read(
        actor: OnboardingActor,
        operation: OnboardingRead,
        resourceId: Long? = null,
        body: JsonObject = JsonObject(emptyMap()),
    ): JsonObject

    suspend fun mutate(
        actor: OnboardingActor,
        operation: OnboardingMutation,
        resourceId: Long? = null,
        body: JsonObject,
        idempotencyKey: String,
    ): JsonObject
}
