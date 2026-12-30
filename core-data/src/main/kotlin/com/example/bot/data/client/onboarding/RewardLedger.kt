package com.example.bot.data.client.onboarding

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

internal enum class RewardState {
    OPEN,
    DEFERRED,
    CHOSEN,
    RESERVED,
    HANDOFF,
    REVIEW,
    DELIVERED,
    EXPIRED,
    VOID,
    ;

    val selectable: Boolean get() = this == OPEN || this == DEFERRED || this == CHOSEN
    val unresolved: Boolean get() = this == HANDOFF || this == REVIEW
    val due: Boolean get() = selectable || this == RESERVED
}

internal data class RewardOffer(
    val id: UUID,
    val revision: Long,
    val previous: UUID?,
    val terms: RewardTerms,
    val state: String,
    val starts: Instant?,
)

internal data class RewardRight(
    val id: UUID,
    val offer: UUID,
    val user: Long,
    val round: Int,
    val key: String,
    val basis: String,
    val confirmed: Boolean,
    val earned: Instant,
    val recorded: Instant,
    val expires: Instant,
    val night: Long,
    val date: LocalDate,
    val revision: Long = 1,
    val state: RewardState = RewardState.OPEN,
    val item: Int? = null,
    val reserved: Instant? = null,
    val handler: Long? = null,
    val grant: UUID? = null,
    val started: Instant? = null,
    val delivered: Instant? = null,
    val receipt: UUID? = null,
) {
    fun unreserve(): RewardRight {
        check(state == RewardState.RESERVED && item != null)
        return copy(state = RewardState.CHOSEN, reserved = null)
    }

    fun release(next: RewardState) =
        copy(
            state = next,
            item = null,
            reserved = null,
            handler = null,
            grant = null,
            started = null,
        )
}

internal data class RewardLog(
    val operation: String,
    val actor: Long? = null,
    val note: String = "",
    val before: String? = null,
    val after: String? = null,
    val offer: UUID? = null,
    val item: Int? = null,
    val fact: Instant? = null,
    val handler: Long? = null,
)

internal fun DbRow.optionalTime(column: String): Instant? = this[column]?.let { instant(column) }

private fun DbRow.rightRecord() =
    RewardRight(
        uuid("right_id"),
        uuid("offer_id"),
        long("user_id"),
        long("round_no").toInt(),
        checkNotNull(this["award_ref"]),
        checkNotNull(this["basis"]),
        active("confirmed"),
        instant("earned_at"),
        instant("recorded_at"),
        instant("expires_at"),
        long("night_id"),
        LocalDate.parse(this["business_date"]),
        long("revision"),
        RewardState.valueOf(checkNotNull(this["state"])),
        this["item_no"]?.toInt(),
        optionalTime("reserved_until"),
        this["handler_id"]?.toLong(),
        this["handler_grant"]?.let(UUID::fromString),
        optionalTime("started_at"),
        optionalTime("delivered_at"),
        this["receipt_id"]?.let(UUID::fromString),
    )

/** Transaction-local view. Every writer, including the reconciler, first locks reward_clubs.
 * No user-supplied club, staff or guest ID is trusted outside its authorisation boundary. */
internal class RewardLedger(
    val sql: OnboardingSql,
    val club: Long,
    val client: Long,
    val zone: ZoneId,
    val now: Instant,
) {
    private var boundary: Instant? = null
    private var pickup: RewardTerms? = null
    private var checkedGrant: Pair<Long, UUID>? = null
    private var checkedOffer: RewardOffer? = null

    fun requireIssuer(
        user: Long,
        id: UUID,
        offer: RewardOffer,
    ) {
        checkedGrant = user to id
        checkedOffer = offer
    }

    fun validBefore(
        deadline: Instant,
        hours: RewardTerms? = null,
    ) {
        boundary = deadline
        pickup = hours
    }

    fun beforeCommit(commit: Instant) {
        checkedGrant?.let { (user, id) ->
            val active = RewardStaff(this, commit).issuer(user, checkNotNull(checkedOffer), id)
            if (active == null) fail("not_found")
        }
        if (boundary?.let { commit >= it } == true || pickup?.inHours(commit, zone) == false) fail("version_conflict")
    }

    val program by lazy { SeasonStore(sql, club, now) }
    val offers by lazy {
        sql
            .rows("SELECT * FROM reward_offers WHERE club_id=? ORDER BY updated_at,offer_id", club)
            .map { row ->
                RewardOffer(
                    row.uuid("offer_id"),
                    row.long("revision"),
                    row["previous_id"]?.let(UUID::fromString),
                    rewardJson.decodeFromString<RewardTerms>(checkNotNull(row["terms"])),
                    checkNotNull(row["state"]),
                    row.optionalTime("starts_at"),
                )
            }.associateBy { it.id }
            .toMutableMap()
    }
    val rights by lazy {
        sql
            .rows("SELECT * FROM reward_rights WHERE club_id=? ORDER BY recorded_at,right_id", club)
            .map { it.rightRecord() }
            .associateBy { it.id }
            .toMutableMap()
    }
    val inventory by lazy { RewardInventory(this) }
    private var currentStaff: RewardStaff? = null
    val staff: RewardStaff get() = currentStaff ?: RewardStaff(this).also { currentStaff = it }

    fun recheckStaff(at: Instant) {
        currentStaff = RewardStaff(this, at)
    }

    val evidence by lazy { RewardEvidence(this) }

    fun current(
        command: RewardAction,
        guest: Long? = null,
    ): RewardRight {
        val right = rights[command.id.rewardUuid()] ?: fail("not_found")
        if (guest != null && right.user != guest) fail("not_found")
        if (right.revision != command.revision) fail("version_conflict")
        return right
    }

    fun log(
        entry: RewardLog,
        right: RewardRight? = null,
    ) {
        val offer = right?.offer ?: entry.offer
        val previous =
            when {
                right != null ->
                    sql.row(
                        "SELECT MAX(seq) AS seq FROM reward_history WHERE club_id=? AND right_id=?",
                        club,
                        right.id,
                    )
                offer != null ->
                    sql.row(
                        "SELECT MAX(seq) AS seq FROM reward_history WHERE club_id=? " +
                            "AND offer_id=? AND right_id IS NULL",
                        club,
                        offer,
                    )
                else -> null
            }
        val fact = entry.fact ?: now
        val published = offer?.let(offers::get)
        val date =
            program.calendar.firstOrNull { fact >= it.begins && fact < it.ends }?.day
                ?: fact.atZone(zone).toLocalDate()
        sql.update(
            "INSERT INTO reward_history(club_id,offer_id,right_id,item_no,guest_id,actor_id,operation," +
                "before_state,after_state,note,operation_date,fact_at,recorded_at,previous_seq," +
                "handler_id,receipt_id,offer_revision,reward_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            club,
            offer,
            right?.id,
            entry.item ?: right?.item,
            right?.user,
            entry.actor,
            entry.operation,
            entry.before,
            entry.after,
            entry.note,
            date,
            fact,
            now,
            previous?.get("seq")?.toLong(),
            entry.handler ?: right?.handler,
            right?.receipt,
            published?.revision,
            published?.terms?.name,
        )
    }

    fun create(right: RewardRight) {
        sql.update(
            "INSERT INTO reward_rights(club_id,right_id,offer_id,user_id,round_no,award_ref,basis,confirmed," +
                "earned_at,recorded_at,expires_at,night_id,business_date,revision," +
                "state) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            club,
            right.id,
            right.offer,
            right.user,
            right.round,
            right.key,
            right.basis,
            right.confirmed,
            right.earned,
            right.recorded,
            right.expires,
            right.night,
            right.date,
            right.revision,
            right.state.name,
        )
        rights[right.id] = right
        log(RewardLog("earn", after = right.state.name, fact = right.earned), right)
    }

    fun change(
        next: RewardRight,
        entry: RewardLog,
    ): RewardRight {
        val old = rights.getValue(next.id)
        if (old.revision != next.revision) fail("version_conflict")
        val updated =
            sql.update(
                "UPDATE reward_rights SET revision=revision+1,confirmed=?,basis=?,state=?,item_no=?," +
                    "reserved_until=?,handler_id=?,handler_grant=?,started_at=?,delivered_at=?,receipt_id=? " +
                    "WHERE club_id=? AND right_id=? AND revision=?",
                next.confirmed,
                next.basis,
                next.state.name,
                next.item,
                next.reserved,
                next.handler,
                next.grant,
                next.started,
                next.delivered,
                next.receipt,
                club,
                next.id,
                old.revision,
            )
        if (updated != 1) fail("version_conflict")
        if (old.state == RewardState.RESERVED) clearPresentation(old)
        val result = next.copy(revision = old.revision + 1)
        rights[result.id] = result
        log(
            entry.copy(
                before = old.state.name,
                after = result.state.name,
                item = result.item ?: old.item,
                handler =
                    result.handler ?: old.handler,
            ),
            result,
        )
        return result
    }

    fun clearPresentation(right: RewardRight) {
        sql.update("DELETE FROM reward_presentations WHERE club_id=? AND right_id=?", club, right.id)
        sql.update("DELETE FROM reward_checks WHERE club_id=? AND right_id=?", club, right.id)
    }

    /** Results contain only stable operation references. Live authorisations and presentations
     * are never replayed as if they were still valid. Access precedes replay in every caller. */
    fun once(
        user: Long,
        input: RewardAction,
        execute: () -> JsonObject,
    ): JsonObject {
        val request = input.key()
        val signature = input.signature()
        val saved =
            sql.row(
                "SELECT input_hash,outcome FROM reward_commands WHERE club_id=? AND actor_id=? AND request_hash=?",
                club,
                user,
                request,
            )
        if (saved != null) {
            if (saved["input_hash"] != signature) fail("version_conflict")
            // Starting a hand-off is a single permission. A retry can only re-open the live case.
            return if (input.action == "begin") {
                rewardStatus("recheck")
            } else {
                rewardJson.decodeFromString(checkNotNull(saved["outcome"]))
            }
        }
        val result = execute()
        sql.update(
            "INSERT INTO reward_commands(club_id,actor_id,request_hash,input_hash," +
                "outcome,recorded_at) VALUES (?,?,?,?,?,?)",
            club,
            user,
            request,
            signature,
            rewardJson.encodeToString(result),
            now,
        )
        return result
    }
}
