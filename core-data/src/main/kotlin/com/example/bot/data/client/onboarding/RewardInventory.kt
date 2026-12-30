package com.example.bot.data.client.onboarding

import java.time.Instant

internal data class FundLine(
    val original: Int?,
    val total: Int?,
    val reserved: Int,
    val handing: Int,
    val review: Int,
    val delivered: Int,
    val pledged: Int,
) {
    val occupied: Int get() = reserved + handing + review + delivered + pledged
    val free: Int? get() = total?.minus(occupied)

    fun adjust(value: Int?) {
        if (value == null || total == null || value !in occupied..MAX_ALLOCATION) fail("reward_unfunded")
    }
}

private const val MAX_ALLOCATION = 1_000_000

/** The same unit moves between disjoint buckets. A guarantee is funded before any reservation.
 * Its unused quota is never counted as free stock. Voided rights retain protection until expiry. */
internal fun RewardOffer.line(
    option: Int,
    total: Int?,
    issued: List<RewardRight>,
    now: Instant,
    awaitingRecords: Boolean = true,
): FundLine {
    val selected = issued.filter { it.item == option }
    val pledged =
        if (terms.guarantee != null && option == 0) {
            val committed = issued.count { it.expires > now && (it.state.selectable || it.state == RewardState.VOID) }
            // Closing is not a cancellation of facts still in transit.
            val future = if (awaitingRecords) (terms.guarantee - issued.size).coerceAtLeast(0) else 0
            committed + future
        } else {
            0
        }
    return FundLine(
        terms.items[option].quantity,
        total,
        selected.count { it.state == RewardState.RESERVED },
        selected.count { it.state == RewardState.HANDOFF },
        selected.count { it.state == RewardState.REVIEW },
        selected.count { it.state == RewardState.DELIVERED },
        pledged,
    )
}

internal class RewardInventory(
    private val ledger: RewardLedger,
) {
    private val totals by lazy {
        ledger.sql
            .rows("SELECT offer_id,item_no,total FROM reward_inventory WHERE club_id=?", ledger.club)
            .associate { (it.uuid("offer_id") to it.long("item_no").toInt()) to it["total"]?.toInt() }
            .toMutableMap()
    }

    fun fund(offer: RewardOffer) {
        offer.terms.items.forEachIndexed { index, item ->
            ledger.sql.update(
                "INSERT INTO reward_inventory(club_id,offer_id,item_no,original_total,total) VALUES (?,?,?,?,?)",
                ledger.club,
                offer.id,
                index,
                item.quantity,
                item.quantity,
            )
            totals[offer.id to index] = item.quantity
        }
    }

    fun read(offer: RewardOffer): List<FundLine> {
        val issued = ledger.rights.values.filter { it.offer == offer.id }
        val awaiting = offer.terms.guarantee != null && ledger.evidence.awaiting(offer)
        return offer.terms.items.indices.map { index ->
            val total = totals.getValue(offer.id to index)
            offer.line(index, total, issued, ledger.now, awaiting)
        }
    }

    fun requireAvailable(
        offer: RewardOffer,
        option: Int,
    ) {
        if (option !in offer.terms.items.indices) fail("validation_error")
        val line = read(offer)[option]
        if (offer.terms.guarantee == null && line.free != null && checkNotNull(line.free) <= 0) fail("reward_empty")
    }

    fun adjust(
        actor: Long,
        command: RewardAction,
    ) {
        val offer = ledger.offers[command.id.rewardUuid()] ?: fail("not_found")
        if (offer.revision != command.revision || offer.state == "DRAFT") fail("version_conflict")
        val option = command.option ?: fail("validation_error")
        val line = read(offer).getOrNull(option) ?: fail("validation_error")
        val total = command.total ?: fail("validation_error")
        line.adjust(total)
        if (total == line.total) fail("validation_error")
        val reason = command.reason()
        val updated =
            ledger.sql.update(
                "UPDATE reward_inventory SET total=? WHERE club_id=? AND offer_id=? AND item_no=? AND total=?",
                total,
                ledger.club,
                offer.id,
                option,
                line.total,
            )
        if (updated != 1) fail("version_conflict")
        totals[offer.id to option] = total
        ledger.sql.update(
            "UPDATE reward_offers SET revision=revision+1 WHERE club_id=? AND offer_id=?",
            ledger.club,
            offer.id,
        )
        ledger.offers[offer.id] = offer.copy(revision = offer.revision + 1)
        ledger.log(RewardLog("adjust", actor, reason, line.total.toString(), total.toString(), offer.id, option))
    }
}
