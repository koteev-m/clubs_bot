package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DateTimeException
import java.time.Duration
import java.time.LocalDate
import java.util.UUID

private const val PAGE_SIZE = 50
private const val RANGE_DAYS = 366L
private const val MAX_PATTERN = 100
private const val LAST_YEAR = 9998

internal class RewardPeriod(
    query: RewardReportQuery,
) {
    val start = date(query.start)
    val end = date(query.end)

    init {
        if (end < start ||
            end >= start.plusDays(RANGE_DAYS) ||
            listOf(query.guest, query.employee, query.status, query.offer, query.right).any { it.length > MAX_PATTERN }
        ) {
            fail("validation_error")
        }
    }

    operator fun contains(day: LocalDate): Boolean = day in start..end

    private fun date(input: String): LocalDate =
        try {
            LocalDate.parse(input).also {
                if (it.year !in 1..LAST_YEAR || it.toString() != input) fail("validation_error")
            }
        } catch (_: DateTimeException) {
            fail("validation_error")
        }
}

/** A right belongs to its earning night. The second journal mode follows the
 * operation itself, so that a later correction can be found on either date. */
internal class RewardReport(
    private val ledger: RewardLedger,
    private val query: RewardReportQuery,
) {
    private val period = RewardPeriod(query)
    private val names by lazy { ledger.displayNames() }
    private val labels = mutableMapOf<Long, String>()
    private val rights = ledger.rights.values.filter { it.date in period }
    private val reportable = ledger.offers.values.filter { it.state != "DRAFT" }
    private val events by lazy {
        ledger.sql.rows(
            "SELECT h.* FROM reward_history h LEFT JOIN reward_rights r " +
                "ON r.club_id=h.club_id AND r.right_id=h.right_id WHERE h.club_id=? " +
                "AND (h.operation_date BETWEEN ? AND ? OR r.business_date BETWEEN ? AND ?) ORDER BY h.seq DESC",
            ledger.club,
            period.start,
            period.end,
            period.start,
            period.end,
        )
    }

    private val substitutes by lazy {
        events
            .filter { it["operation"] == "choose" || it["operation"] == "alternative" }
            .groupBy { it.uuid("right_id") }
            .filterValues { it.first()["operation"] == "alternative" }
            .keys
    }

    private fun label(id: Long?) =
        id?.let {
            labels.getOrPut(it) {
                val name = names[it]?.ifBlank { null } ?: "Участник"
                "$name · ${ledger.memberLabel(it)}"
            }
        }

    fun read(): JsonObject =
        buildJsonObject {
            val journal = events.filter(::matches)
            val page = journal.filter { query.before == null || it.long("seq") < query.before }.take(PAGE_SIZE + 1)
            put("club", ledger.club.toString())
            put("zone", ledger.zone.id)
            put("at", ledger.now.toString())
            put("start", period.start.toString())
            put("end", period.end.toString())
            val nightOpen = ledger.program.calendar.any { it.day in period && it.ends > ledger.now }
            put("incomplete", nightOpen || period.end >= ledger.now.atZone(ledger.zone).toLocalDate())
            put("total", journal.size)
            put("more", page.size > PAGE_SIZE)
            put("entries", JsonArray(page.take(PAGE_SIZE).map(::entry)))
            put("tasks", JsonArray(ledger.program.editions.map(::task)))
            put("rewards", JsonArray(reportable.map(::reward)))
            put("guests", RewardAudience(ledger, period, rights).read())
        }

    private fun task(edition: SeasonEdition): JsonObject =
        buildJsonObject {
            val revision = edition.revision
            val people = ledger.evidence.people
            val active = people.filterValues { it.participation[revision].orEmpty().any { date -> date.day in period } }
            val done = active.values.map { it.finishes[revision].orEmpty().count { date -> date.day in period } }
            val granted =
                rights.filter {
                    ledger.offers
                        .getValue(it.offer)
                        .terms.edition == revision
                }
            put("edition", revision)
            put("name", edition.rule.name)
            put("participants", active.size)
            put("finished", done.count { it > 0 })
            put("cycles", done.sum())
            put("unfinished", done.count { it == 0 })
            put("entitled", granted.distinctBy { it.user }.size)
            put("collected", granted.filter { it.receipt != null }.distinctBy { it.user }.size)
        }

    private fun reward(offer: RewardOffer): JsonObject =
        buildJsonObject {
            val set = rights.filter { it.offer == offer.id }
            val issued = set.filter { it.state == RewardState.DELIVERED }
            val times = issued.map { Duration.between(it.earned, checkNotNull(it.delivered)).toMinutes() }
            val lines = ledger.inventory.read(offer)
            put("id", offer.id.toString())
            put("name", offer.terms.name)
            put("edition", offer.terms.edition)
            put("rights", set.size)
            put("people", set.distinctBy { it.user }.size)
            put("delivered", issued.size)
            put("alternatives", issued.count { it.id in substitutes })
            put("expired", set.count { it.state == RewardState.EXPIRED })
            put("voided", set.count { it.state == RewardState.VOID })
            put("disputed", set.count { it.state == RewardState.REVIEW })
            put("reserved", set.count { it.state == RewardState.RESERVED })
            put("handoff", set.count { it.state == RewardState.HANDOFF })
            put("averageMinutes", times.takeIf { it.isNotEmpty() }?.average()?.toLong())
            put(
                "items",
                JsonArray(
                    offer.terms.items.mapIndexed { index, item ->
                        buildJsonObject {
                            put("name", item.name)
                            put("selected", set.count { it.item == index })
                            put("delivered", issued.count { it.item == index })
                            put("stock", lines[index].view())
                        }
                    },
                ),
            )
        }

    private fun matches(event: DbRow): Boolean {
        val right = event["right_id"]?.let { ledger.rights[UUID.fromString(it)] }
        val offer = event["offer_id"]?.let { ledger.offers[UUID.fromString(it)] }
        val date = if (query.byOperation) null else right?.date
        val inScope = (date ?: LocalDate.parse(event["operation_date"])) in period
        val sameRight = query.right.isBlank() || event["right_id"] == query.right
        val sameEdition = query.edition == null || offer?.terms?.edition == query.edition
        val sameOffer = query.offer.isEmpty() || event["offer_id"] == query.offer
        val sameState = query.status.isEmpty() || right?.state?.name == query.status
        if (!inScope || !sameRight || !sameEdition) return false
        return sameOffer && sameState && matchesPeople(event, right)
    }

    private fun matchesPeople(
        event: DbRow,
        right: RewardRight?,
    ): Boolean {
        val guest = label(event["guest_id"]?.toLong()).orEmpty()
        val actor = event["actor_id"]?.toLong()?.takeIf { it != right?.user }
        val employee = listOfNotNull(label(actor), label(event["handler_id"]?.toLong()))
        return guest.contains(query.guest.trim(), true) &&
            (
                query.employee.isBlank() ||
                    employee.any { it.contains(query.employee.trim(), true) }
            )
    }

    private fun entry(event: DbRow): JsonObject =
        buildJsonObject {
            val offer = event["offer_id"]?.let { ledger.offers[UUID.fromString(it)] }
            val right = event["right_id"]?.let { ledger.rights[UUID.fromString(it)] }
            val edition = ledger.program.editions.find { it.revision == offer?.terms?.edition }
            put("seq", event["seq"])
            put("previous", event["previous_seq"])
            put("fact", event.instant("fact_at").toString())
            put("recorded", event.instant("recorded_at").toString())
            put("date", event["operation_date"])
            put("night", right?.date?.toString())
            put("guest", label(event["guest_id"]?.toLong()))
            put("actor", label(event["actor_id"]?.toLong()))
            put("handler", label(event["handler_id"]?.toLong()))
            put("operation", event["operation"])
            put("reward", event["reward_name"])
            put("offerRevision", event["offer_revision"])
            put("right", event["right_id"])
            put("receipt", event["receipt_id"])
            put("cycle", right?.round)
            put("task", edition?.rule?.name)
            put("edition", edition?.revision)
            put("step", offer?.terms?.step)
            put(
                "item",
                event["item_no"]?.toInt()?.let {
                    offer
                        ?.terms
                        ?.items
                        ?.get(it)
                        ?.name
                },
            )
            put("before", event["before_state"])
            put("after", event["after_state"])
            put("state", right?.state?.name)
            put("reason", event["note"])
        }
}
