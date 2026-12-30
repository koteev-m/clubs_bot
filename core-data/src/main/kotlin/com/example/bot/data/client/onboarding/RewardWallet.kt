package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Duration
import java.util.UUID

internal fun RewardRight.outcome(): JsonObject =
    buildJsonObject {
        put("id", id.toString())
        put("revision", revision)
        put("status", state.name)
        receipt?.let { put("receipt", it.toString()) }
        delivered?.let { put("delivered", it.toString()) }
    }

/** There is no implicit substitute, even when only one item is still available. */
internal class RewardWallet(
    private val ledger: RewardLedger,
    private val guest: Long,
) {
    fun apply(input: RewardAction): JsonObject {
        if (input.action == "present") {
            return RewardPresentation(ledger).issue(ledger.current(input, guest))
        }
        return ledger.once(guest, input) {
            if (input.action == "preferences") {
                RewardInbox(ledger).settings(guest, input)
            } else {
                val right = ledger.current(input, guest)
                val changed = transition(right, input)
                val replacement =
                    input.action == "choose" &&
                        changed.item != 0 &&
                        ledger.inventory
                            .read(ledger.offers.getValue(right.offer))
                            .first()
                            .free == 0
                val operation = if (replacement) "alternative" else input.action
                ledger.change(changed, RewardLog(operation, guest)).outcome()
            }
        }
    }

    private fun transition(
        right: RewardRight,
        input: RewardAction,
    ): RewardRight {
        if (input.action == "dispute" && right.state == RewardState.HANDOFF) {
            return right.copy(state = RewardState.REVIEW)
        }
        return select(right, input)
    }

    private fun select(
        right: RewardRight,
        input: RewardAction,
    ): RewardRight {
        if (!right.confirmed || ledger.now >= right.expires) fail("reward_unavailable")
        ledger.validBefore(right.expires)
        if (input.action == "cancel" && right.state == RewardState.RESERVED) return right.unreserve()
        if (!right.state.selectable) fail("version_conflict")
        val offer = ledger.offers.getValue(right.offer)
        return when (input.action) {
            "later" -> right.release(RewardState.DEFERRED)
            "choose" -> {
                val index = input.option ?: fail("validation_error")
                ledger.inventory.requireAvailable(offer, index)
                right.copy(state = RewardState.CHOSEN, item = index)
            }
            "reserve" -> {
                val index = right.item ?: fail("reward_choice")
                ledger.inventory.requireAvailable(offer, index)
                val duration = Duration.ofMinutes(offer.terms.reserveMinutes.toLong())
                val deadline = minOf(right.expires, ledger.now.plus(duration))
                ledger.validBefore(deadline)
                right.copy(state = RewardState.RESERVED, reserved = deadline)
            }
            else -> fail("validation_error")
        }
    }
}

internal fun RewardLedger.canRelease(right: RewardRight): Boolean =
    right.state == RewardState.RESERVED &&
        right.confirmed &&
        now < right.expires &&
        now < checkNotNull(right.reserved) &&
        offers.getValue(right.offer).terms.inHours(now, zone)

private fun RewardLedger.issuer(
    user: Long,
    right: RewardRight,
    grant: UUID? = null,
): UUID {
    if (user == right.user) fail("not_found")
    val offer = offers.getValue(right.offer)
    val authority = staff.issuer(user, offer, grant) ?: fail("not_found")
    requireIssuer(user, authority, offer)
    return authority
}

internal class RewardCounter(
    private val ledger: RewardLedger,
    private val user: Long,
) {
    fun apply(input: RewardAction): JsonObject {
        if (input.action == "inspect") return RewardPresentation(ledger).inspect(user, input.proof)
        val result =
            ledger.once(user, input) {
                val right = ledger.current(input)
                if (right.user == user) fail("not_found")
                when (input.action) {
                    "begin" -> begin(right, input).outcome()
                    "finish", "uncertain" -> complete(right, input.action).outcome()
                    "delivered", "notDelivered" -> resolve(right, input).outcome()
                    else -> fail("validation_error")
                }
            }
        return confirm(input, result)
    }

    private fun confirm(
        input: RewardAction,
        result: JsonObject,
    ): JsonObject {
        // Never replay an earlier permission after a state change. A lost response
        // must take the employee back to the current case, not to a second hand-off.
        if (input.action == "begin") {
            val current = ledger.rights[input.id.rewardUuid()] ?: fail("not_found")
            if (current.state != RewardState.HANDOFF ||
                current.handler != user ||
                current.revision != input.revision + 1
            ) {
                return rewardStatus("recheck")
            }
            ledger.issuer(user, current, current.grant)
        }
        return result
    }

    private fun begin(
        right: RewardRight,
        input: RewardAction,
    ): RewardRight {
        if (!ledger.canRelease(right)) fail("reward_unavailable")
        val grant = RewardPresentation(ledger).checked(user, right, input.proof)
        ledger.issuer(user, right, grant)
        ledger.evidence.verify(right)
        val offer = ledger.offers.getValue(right.offer)
        val line = ledger.inventory.read(offer)[checkNotNull(right.item)]
        if (line.reserved < 1 || (line.free ?: 0) < 0) fail("reward_unfunded")
        val next =
            right.copy(
                state = RewardState.HANDOFF,
                handler = user,
                grant = grant,
                started = ledger.now,
                reserved = null,
            )
        return ledger.change(next, RewardLog("begin", user))
    }

    private fun complete(
        right: RewardRight,
        action: String,
    ): RewardRight {
        if (right.state != RewardState.HANDOFF || right.handler != user) fail("version_conflict")
        ledger.issuer(user, right, right.grant)
        if (action == "uncertain") {
            return ledger.change(
                right.copy(state = RewardState.REVIEW),
                RewardLog(action, user, "Исход передачи неизвестен"),
            )
        }
        ledger.evidence.verify(right)
        ledger.validBefore(right.handoffDeadline())
        return deliver(right, RewardLog(action, user))
    }

    private fun resolve(
        right: RewardRight,
        input: RewardAction,
    ): RewardRight {
        if (right.state != RewardState.REVIEW || right.handler == user) fail("reward_reviewer")
        val entry = RewardLog(input.action, user, input.reason())
        if (input.action == "delivered") return deliver(right, entry)
        val next =
            when {
                ledger.now >= right.expires -> RewardState.EXPIRED
                !right.confirmed -> RewardState.VOID
                else -> RewardState.OPEN
            }
        return ledger.change(right.release(next), entry)
    }

    private fun deliver(
        right: RewardRight,
        log: RewardLog,
    ) = ledger.change(
        right.copy(state = RewardState.DELIVERED, delivered = ledger.now, receipt = UUID.randomUUID()),
        log,
    )
}
