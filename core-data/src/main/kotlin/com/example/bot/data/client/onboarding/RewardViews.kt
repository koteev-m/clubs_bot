package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

private const val DISTINCTION = 6

internal fun RewardLedger.memberLabel(user: Long): String =
    digest("club:$club/member:$user").take(DISTINCTION).uppercase()

internal fun RewardLedger.displayNames(): Map<Long, String> =
    sql
        .rows(
            "SELECT id,display_name FROM users WHERE id IN (" +
                "SELECT user_id FROM reward_rights WHERE club_id=? UNION SELECT " +
                "handler_id FROM reward_rights WHERE club_id=? " +
                "UNION SELECT actor_id FROM reward_history WHERE club_id=? UNION " +
                "SELECT user_id FROM club_visits WHERE club_id=? " +
                "UNION SELECT handler_id FROM reward_history WHERE club_id=?)",
            club,
            club,
            club,
            club,
            club,
        ).associate { it.long("id") to it["display_name"].orEmpty() }

private fun RewardLedger.publicRight(right: RewardRight): JsonObject =
    buildJsonObject {
        put("id", right.id.toString())
        put("revision", right.revision)
        put("offer", right.offer.toString())
        put("cycle", right.round)
        put("state", right.state.name)
        put("earned", right.earned.toString())
        put("expires", right.expires.toString())
        put("date", right.date.toString())
        put("confirmed", right.confirmed)
        val terms = offers.getValue(right.offer).terms
        val open = terms.inHours(now, zone)
        put("inHours", open)
        if (!open && right.state.due) {
            terms.opening(now, zone)?.takeIf { it < right.expires }?.let { put("opens", it.toString()) }
        }
        put("soon", right.state.due && now >= right.expires.minus(endingSoon))
        put("reference", memberLabel(right.user))
        right.item?.let { put("item", it) }
        right.reserved?.let { put("reserved", it.toString()) }
        right.started?.let { put("started", it.toString()) }
        right.delivered?.let { put("delivered", it.toString()) }
        right.receipt?.let { put("receipt", it.toString()) }
    }

internal fun RewardLedger.ticket(
    right: RewardRight,
    names: Map<Long, String>? = null,
): JsonObject =
    buildJsonObject {
        val offer = offers.getValue(right.offer)
        val guest =
            names?.get(right.user)
                ?: sql.row("SELECT display_name FROM users WHERE id=?", right.user)?.get("display_name")
        put("right", publicRight(right))
        if (right.state == RewardState.HANDOFF) put("handoffUntil", right.handoffDeadline().toString())
        put("guest", guest?.ifBlank { null } ?: "Гость")
        put("reward", offer.terms.name)
        val variant = offer.terms.items[checkNotNull(right.item)]
        put("kind", variant.kind)
        put("option", variant.name)
        put("place", offer.terms.place)
        put("instruction", offer.terms.instructions)
        right.handler?.let { employee ->
            put("employee", names?.get(employee)?.ifBlank { null } ?: "Сотрудник")
        }
    }

internal fun FundLine.view(guest: Boolean = false) =
    buildJsonObject {
        put("original", original)
        put("total", total)
        put("free", free)
        put("reserved", reserved)
        if (!guest) {
            put("occupied", occupied)
            put("handing", handing)
            put("delivered", delivered)
            put("pledged", pledged)
            put("review", review)
        }
    }

internal class RewardViews(
    private val ledger: RewardLedger,
) {
    private val media by lazy { ledger.images() }
    private val program get() = ledger.program
    private val now get() = ledger.now
    private val calendar by lazy { SeasonCalendar(program.calendar) }

    private fun JsonObjectBuilder.context() {
        put("now", now.toString())
        put("club", ledger.club.toString())
        put("zone", ledger.zone.id)
        put("paused", program.paused)
    }

    private fun goal(edition: SeasonEdition): JsonObject =
        buildJsonObject {
            val rule = edition.rule
            val dates = edition.original.mapNotNull(calendar::resolve)
            put("edition", edition.revision)
            put("kind", rule.kind)
            put("name", rule.name)
            put("start", rule.start)
            put("end", rule.end)
            put("launch", dates.firstOrNull()?.date)
            put("future", dates.isNotEmpty() && dates.first().begins > now)
            put("repeat", rule.repeat)
            put("window", rule.window)
            put("period", rule.period)
            put("source", rule.source)
            put("cutoff", rule.cutoff)
            put("steps", rewardJson.encodeToJsonElement(rule.steps))
            put("dates", strings(dates.map { it.date }))
        }

    private fun offer(
        item: RewardOffer,
        guest: Boolean,
        showHandlers: Boolean = false,
    ): JsonObject =
        buildJsonObject {
            val terms = item.terms
            val goal = program.editions.find { it.revision == terms.edition }
            put("id", item.id.toString())
            put("revision", item.revision)
            put("state", item.state)
            put("starts", item.starts?.toString())
            if (!guest) put("previous", item.previous?.toString())
            val safeTerms =
                terms.copy(
                    handlers = if (showHandlers) terms.handlers else emptyList(),
                    image = terms.image?.takeIf { it in media },
                )
            put("terms", rewardJson.encodeToJsonElement(safeTerms))
            goal?.let { put("goal", goal(it)) }
            if (item.state != "DRAFT") {
                val closed = now >= ledger.evidence.accrualEnd(item)
                put("closed", closed)
                val left =
                    terms.guarantee?.let {
                        if (closed) {
                            0
                        } else {
                            it -
                                ledger.rights.values.count { r -> r.offer == item.id }
                        }
                    }
                put("left", left)
                put("lines", JsonArray(ledger.inventory.read(item).map { it.view(guest) }))
            }
        }

    fun guest(user: Long): JsonObject {
        val inbox = RewardInbox(ledger)
        val personal =
            ledger.rights.values
                .filter { it.user == user }
                .sortedBy { it.expires }
        val ids = personal.mapTo(mutableSetOf()) { it.offer }
        val public = ledger.offers.values.filter { it.state in setOf("LIVE", "PAUSED") || it.id in ids }
        return buildJsonObject {
            context()
            put("rights", JsonArray(personal.map { ledger.publicRight(it) }))
            put("offers", JsonArray(public.map { offer(it, true) }))
            put("preferences", inbox.preferences(user))
            put("inbox", inbox.messages(user))
        }
    }

    fun team(access: RewardAccess): JsonObject =
        buildJsonObject {
            context()
            put("permissions", strings(access.permissions.sorted()))
            if ("manage" in access) {
                put("staffRevision", ledger.staff.revision)
                put("staff", ledger.staff.assignments("owner" in access))
                put("images", strings(media))
                val latest = program.editions.associateBy { it.rule.kind }.values
                put("goals", JsonArray(latest.map(::goal)))
            }
            if ("manage" in access || "stock" in access || "report" in access) {
                val visible = ledger.offers.values.filter { "manage" in access || it.state != "DRAFT" }
                put("offers", JsonArray(visible.map { offer(it, false, "manage" in access) }))
            }
            val cases =
                ledger.rights.values
                    .filter { right ->
                        (right.state == RewardState.REVIEW && "review" in access) ||
                            (
                                "issue" in access &&
                                    right.handler == access.user &&
                                    (right.state.unresolved || right.state == RewardState.DELIVERED)
                            )
                    }.sortedByDescending { it.started }
            val names = if (cases.isEmpty()) emptyMap() else ledger.displayNames()
            put(
                "cases",
                JsonArray(
                    cases.map { right ->
                        val decision = "review" in access && right.handler != access.user && right.user != access.user
                        JsonObject(ledger.ticket(right, names) + buildJsonObject { put("canResolve", decision) })
                    },
                ),
            )
        }
}
