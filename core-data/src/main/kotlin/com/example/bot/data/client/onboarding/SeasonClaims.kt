package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import java.time.Clock
import java.time.Instant

fun interface GuestClaims {
    suspend fun answer(
        actor: OnboardingActor,
        club: Long,
        input: SeasonClaim,
    ): JsonObject
}

@Serializable
class SeasonClaim(
    val ticket: String,
    val action: String,
    val confirmation: String? = null,
)

private data class Offer(
    val poster: Boolean,
    val already: Boolean,
    val editions: List<Long>,
    val extraGoal: Boolean,
    val name: String,
    val deadline: Instant?,
    val missed: List<ElapsedGoal>,
) {
    val outcome get() =
        when {
            poster && already -> "collected"
            poster -> "added"
            already -> "counted"
            else -> "marked"
        }
}

/** Signed guest scope + client lock + canonical admission lock already held by inClub. */
internal class SeasonClaims(
    private val guest: GuestCabinetSession,
    private val devices: SeasonDevices,
    private val clock: Clock,
) {
    private val sql = guest.sql
    private val club = guest.clubId
    private val user = guest.userId

    fun answer(input: SeasonClaim): JsonObject {
        if (!sql.stationsPresent ||
            !input.ticket.matches(Regex("[a-f0-9]{32}")) ||
            input.action !in setOf("preview", "confirm", "status")
        ) {
            fail("validation_error")
        }
        val hash = stationHash(input.ticket)
        val ticket =
            sql.row(
                "SELECT * FROM season_transitions WHERE club_id=? AND ticket_hash=?" + sql.updateLock(),
                club,
                hash,
            ) ?: fail("not_found")
        val prior =
            sql.row(
                "SELECT recorded_at,outcome FROM season_game_receipts WHERE ticket_hash=? AND user_id=?",
                hash,
                user,
            )
        if (prior != null) {
            val outcome = checkNotNull(prior["outcome"])
            val label =
                if (input.action == "preview") {
                    if (outcome in listOf("added", "collected")) "collected" else "counted"
                } else {
                    outcome
                }
            return result(label, ticket, prior.instant("recorded_at"))
        }
        return fresh(ticket, hash, input)
    }

    private fun fresh(
        ticket: DbRow,
        hash: String,
        input: SeasonClaim,
    ): JsonObject {
        val used =
            ticket["tag_counter"] != null &&
                sql.row("SELECT 1 FROM season_game_receipts WHERE nfc_claim=?", hash) != null
        if (used || input.action == "status") return result(if (used) "used" else "unconfirmed", ticket)
        val point = sql.station(ticket.uuid("point_id"), club)
        val at = clock.instant()
        val store = SeasonStore(sql, club, at, devices)
        val gate = store.gate(point, at)
        return if (gate == null || !gate.matches(ticket, point, at) || !point.available(store.equipment, at)) {
            result("expired", ticket)
        } else {
            process(input, ticket, store, gate, at)
        }
    }

    private fun process(
        input: SeasonClaim,
        ticket: DbRow,
        store: SeasonStore,
        gate: SeasonGate,
        at: Instant,
    ): JsonObject {
        val proposal = offer(store, gate, at) ?: return result("finished", ticket)
        val scope = guest.session.actor.connectionKey
        // This binds the displayed choice to the current actor/installation and conditions.
        // It is *not* authorization: inClub checks the signed identity on every request.
        val check = stationHash("${input.ticket}:$user:$scope:${gate.stamp}:${proposal.editions}")
        return if (input.action == "preview") {
            buildJsonObject {
                put("state", "preview")
                put("event", gate.date.title)
                put("club", guest.club["name"])
                put("method", method(ticket))
                put("title", proposal.name)
                put("zone", gate.date.zone)
                put("deadline", proposal.deadline?.toString())
                put("already", proposal.already)
                put("extraGoal", proposal.extraGoal)
                put("now", at.toString())
                put("missed", Json.encodeToJsonElement(proposal.missed))
                put("poster", proposal.poster)
                put("confirmation", check)
                put("expires", ticket.instant("valid_until").toString())
            }
        } else {
            if (input.confirmation != check) fail("version_conflict")
            record(ticket, proposal, at, store)
        }
    }

    private fun record(
        ticket: DbRow,
        proposal: Offer,
        at: Instant,
        store: SeasonStore,
    ): JsonObject {
        val hash = checkNotNull(ticket["ticket_hash"])
        sql.update(
            "INSERT INTO season_game_receipts(ticket_hash,club_id,user_id,nfc_claim,recorded_at,editions,outcome) " +
                "VALUES(?,?,?,?,?,?,?)",
            hash,
            club,
            user,
            hash.takeIf { ticket["tag_counter"] != null },
            at,
            Json.encodeToString(proposal.editions),
            proposal.outcome,
        )
        store.read(user)
        if (clock.instant() >= ticket.instant("valid_until")) fail("version_conflict")
        return result(proposal.outcome, ticket, at)
    }

    private fun offer(
        store: SeasonStore,
        gate: SeasonGate,
        at: Instant,
    ): Offer? {
        val facts = store.evidence(user)
        val eligible = gate.available(at)
        val test =
            SeasonFact(
                gate.date.event,
                gate.date.night,
                at.toString(),
                false,
                "",
                "",
                "self",
                eligible.map { it.revision },
            )
        // Replay using the same cycle selection as the passport. A superseded edition or
        // an elapsed rolling window cannot be revived by a station.
        val independent = facts.filterNot { it.event == test.event && it.night == test.night }
        val dry = store.calculate(independent + test)
        val revisions =
            buildSet {
                dry.tasks.filter { task -> task.collected.any { it.event == test.event } }.forEach { add(it.revision) }
                val previous = store.calculate(independent).awards.mapTo(hashSetOf()) { it.key }
                dry.awards.filter { it.key !in previous }.forEach { add(it.key.substringBefore('-').toLong()) }
            }
        val effective = eligible.filter { it.revision in revisions }
        if (effective.isEmpty()) return null
        val poster = effective.any { it.rule.kind == "pick" }
        val current = store.calculate(facts)
        val already =
            if (poster) {
                current.awards.any { it.key.endsWith("-print-${test.event}") }
            } else {
                current.tasks.any { task ->
                    task.revision in revisions && task.collected.any { it.event == test.event }
                }
            }
        val extra =
            effective.firstOrNull { edition ->
                edition.rule.kind == "before" &&
                    current.tasks.none { task ->
                        task.revision == edition.revision && task.collected.any { it.event == test.event }
                    }
            }
        return Offer(
            poster,
            already,
            effective.map { it.revision },
            poster && extra != null,
            (extra ?: effective.last()).rule.name,
            extra?.let { gate.date.limit(it.rule) },
            current.elapsedGoals(gate.date, at),
        )
    }

    private fun method(row: DbRow) = if (row["tag_counter"] == null) "SCREEN" else "NFC"

    private fun result(
        state: String,
        ticket: DbRow,
        at: Instant? = null,
    ) = buildJsonObject {
        put("state", state)
        put("eventId", ticket["event_id"])
        if (at != null) put("event", ticket["event_title"])
        put("method", method(ticket))
        put("at", at?.toString())
    }
}

@Serializable
internal data class ElapsedGoal(
    val title: String,
    val deadline: String,
)

// Expired tasks have already dropped out of gate.available. Use this guest's replayed
// cycle, including carried editions, without changing the set of eligible receipts.
internal fun SeasonView.elapsedGoals(
    date: SeasonDate,
    now: Instant,
): List<ElapsedGoal> =
    tasks
        .filter { it.rule.kind == "before" && it.rule.source == "self" }
        .filter { date in it.elapsedDates }
        .mapNotNull { task ->
            date
                .limit(task.rule)
                ?.takeIf { it >= date.begins && now > it && now < date.ends }
                ?.let { ElapsedGoal(task.rule.name, it.toString()) }
        }
