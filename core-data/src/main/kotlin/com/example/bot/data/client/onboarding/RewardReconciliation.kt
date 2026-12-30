package com.example.bot.data.client.onboarding

import java.time.Duration
import java.time.ZoneId
import java.util.UUID

private val handoffWindow = Duration.ofMinutes(10)

internal fun RewardRight.handoffDeadline() = minOf(expires, checkNotNull(started).plus(handoffWindow))

internal fun RewardLedger.refresh() {
    if (offers.isEmpty()) return
    val byOffer = rights.values.groupBy { it.offer }
    for (offer in offers.values.filter { it.starts != null && it.starts <= now }) {
        val existing = byOffer[offer.id].orEmpty()
        val eligible = evidence.candidates(offer)
        val protected =
            existing
                .filter { it.state.unresolved || it.state == RewardState.DELIVERED }
                .groupBy { it.user }
                .mapValues { (_, list) ->
                    list
                        .flatMap { right ->
                            right.basis.split(",").map { it.substringBefore(":") to right.round }
                        }.toMap()
                }
        // A late fact can reorder repeatable rounds. Do not let a consumed
        // admission qualify a second gift by shifting to a different round.
        val allowed =
            eligible.filter { (user, grant) ->
                grant.visits.none { v -> protected[user]?.get(v.visit)?.let { it != grant.cycle } == true }
            }
        val candidates = allowed.associateBy { it.user to it.admission.cycle }
        val used = existing.associateBy { it.user to it.round }
        existing.forEach { right ->
            val admission = candidates[right.user to right.round]?.admission
            val current = checkBasis(right, admission)
            checkDeadlines(current, offer)
        }
        val waiting = allowed.filterNot { used.containsKey(it.user to it.admission.cycle) }
        allocate(offer, existing, waiting)
    }
    RewardInbox(this).refresh()
}

private fun RewardLedger.allocate(
    offer: RewardOffer,
    existing: List<RewardRight>,
    candidates: List<AwardCandidate>,
) {
    val issued = existing.groupingBy { it.user }.eachCount().toMutableMap()
    var count = existing.size
    for ((user, grant) in candidates) {
        if (offer.terms.guarantee?.let { count >= it } == true) break
        val personal = issued[user] ?: 0
        if (personal < offer.terms.perGuest) {
            val expires =
                grant.earned
                    .atZone(ZoneId.of(grant.night.zone))
                    .plusDays(offer.terms.days.toLong())
                    .toInstant()
            val right =
                RewardRight(
                    UUID.randomUUID(),
                    offer.id,
                    user,
                    grant.cycle,
                    grant.key,
                    grant.evidence,
                    true,
                    grant.earned,
                    now,
                    expires,
                    grant.night.night.toLong(),
                    grant.night.day,
                )
            create(right)
            checkDeadlines(right, offer)
            issued[user] = personal + 1
            count++
        }
    }
}

private fun RewardLedger.checkBasis(
    right: RewardRight,
    admission: SeriesAdmission?,
): RewardRight {
    if (admission == null) return invalidate(right)
    val immutable = right.state.unresolved || right.state == RewardState.DELIVERED
    val basis = if (immutable) right.basis else admission.evidence
    return when {
        right.state == RewardState.HANDOFF && right.basis != admission.evidence ->
            change(
                right.copy(state = RewardState.REVIEW),
                RewardLog("uncertain", note = "Изменилось основание передачи"),
            )
        right.confirmed && right.basis == basis -> right
        else -> {
            val status = if (right.state == RewardState.VOID) RewardState.OPEN else right.state
            val changed = right.copy(confirmed = true, state = status, basis = basis)
            val action = if (right.confirmed) "basis" else "restore"
            change(changed, RewardLog(action, fact = admission.earned))
        }
    }
}

private fun RewardLedger.invalidate(right: RewardRight): RewardRight {
    if (!right.confirmed) return right
    val next =
        when (right.state) {
            RewardState.HANDOFF, RewardState.REVIEW -> right.copy(state = RewardState.REVIEW)
            RewardState.EXPIRED, RewardState.DELIVERED -> right
            else -> right.release(RewardState.VOID)
        }
    return change(next.copy(confirmed = false), RewardLog("withdraw", note = "Основание пересчитано"))
}

internal fun RewardLedger.reconcileAssignments() {
    recheckStaff(now)
    rights.values.filter { it.state == RewardState.HANDOFF }.forEach { checkDeadlines(it, offers.getValue(it.offer)) }
}

private fun RewardLedger.checkDeadlines(
    right: RewardRight,
    offer: RewardOffer,
) {
    when {
        right.state == RewardState.HANDOFF -> {
            val actor = checkNotNull(right.handler)
            val reason =
                when {
                    staff.issuer(actor, offer, right.grant) == null -> "Полномочия исполнителя изменились"
                    now >= right.expires -> "Срок права вышел во время передачи"
                    now >= right.handoffDeadline() -> "Нет подтверждения передачи"
                    else -> return
                }
            change(right.copy(state = RewardState.REVIEW), RewardLog("uncertain", note = reason))
        }
        (right.state.due || right.state == RewardState.VOID) && now >= right.expires ->
            change(right.release(RewardState.EXPIRED), RewardLog("expire", fact = right.expires))
        right.state == RewardState.RESERVED && now >= checkNotNull(right.reserved) ->
            change(right.unreserve(), RewardLog("release", fact = right.reserved))
    }
}
