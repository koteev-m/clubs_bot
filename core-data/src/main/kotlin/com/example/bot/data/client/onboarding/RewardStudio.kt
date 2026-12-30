package com.example.bot.data.client.onboarding

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

internal fun RewardLedger.images(): List<String> =
    ShowcaseRecords(sql, ShowcaseScope(club))
        .published()
        ?.references
        .orEmpty()
        .map { it.assetId }
        .distinct()

internal class RewardStudio(
    private val ledger: RewardLedger,
) {
    private val sql get() = ledger.sql
    private val club get() = ledger.club
    private val now get() = ledger.now
    private val program get() = ledger.program

    private fun RewardTerms.launch(): Instant {
        val goal = program.editions.singleOrNull { it.revision == edition } ?: fail("reward_goal")
        if (goal.rule.source != "visit") fail("reward_visit")
        if (goal.rule.steps.none { it.count == step } || !goal.rule.repeat && perGuest != 1) fail("reward_goal")
        if (program.editions.last { it.rule.kind == goal.rule.kind }.revision != edition) fail("reward_superseded")
        val schedule = SeasonCalendar(program.calendar)
        val launch = schedule.launch(goal.original)
        if (launch <= now || program.paused) fail("reward_future")
        val effective = schedule.effective(goal.rule, goal.original)
        checkPickup(effective.schedule(program.calendar, now), effective)
        if (ledger.offers.values.any { it.state != "DRAFT" && it.terms.edition == edition && it.terms.step == step }) {
            fail("reward_bound")
        }
        ledger.staff.checkHandlers(this)
        ledger.validBefore(launch)
        return launch
    }

    private fun terms(
        input: RewardAction,
        draft: Boolean,
    ): RewardTerms {
        val terms = input.terms ?: fail("validation_error")
        terms.validateOffer(draft)
        if (terms.image != null && terms.image !in ledger.images()) fail("reward_image")
        return terms
    }

    fun save(
        access: RewardAccess,
        input: RewardAction,
    ): JsonObject {
        val previous =
            input.id.takeIf { it.isNotEmpty() }?.let {
                ledger.offers[it.rewardUuid()] ?: fail("not_found")
            }
        if ((previous?.revision ?: 0L) != input.revision) fail("version_conflict")
        val offer =
            when (input.action) {
                "draft", "publish" -> prepare(access, input, previous)
                "design" -> decorate(input, previous ?: fail("not_found"))
                "handlers" -> delegate(input, previous ?: fail("not_found"))
                else -> status(input.action, previous ?: fail("not_found"))
            }
        if (offer.previous != null) {
            val former = ledger.offers[offer.previous] ?: fail("not_found")
            if (former.state == "DRAFT" ||
                former.id == offer.id ||
                offer.starts?.let { it <= checkNotNull(former.starts) } == true
            ) {
                fail("reward_future")
            }
        }
        write(previous, offer)
        if (input.action == "publish") ledger.inventory.fund(offer)
        if (input.action == "handlers") ledger.reconcileAssignments()
        val note =
            if (input.action == "handlers") {
                fun audience(value: RewardOffer?) =
                    value
                        ?.terms
                        ?.handlers
                        ?.size
                        ?.takeIf { it > 0 }
                        ?.toString() ?: "все с правом выдачи"
                "Исполнители · ${audience(previous)} → ${audience(offer)}"
            } else {
                ""
            }
        ledger.log(RewardLog(input.action, access.user, note, previous?.state, offer.state, offer.id))
        return buildJsonObject {
            put("id", offer.id.toString())
            put("revision", offer.revision)
            put("status", offer.state)
        }
    }

    private fun prepare(
        access: RewardAccess,
        input: RewardAction,
        previous: RewardOffer?,
    ): RewardOffer {
        if (previous != null && previous.state != "DRAFT") fail("version_conflict")
        val draft = input.action == "draft"
        val terms = terms(input, draft)
        if (!draft && terms.items.any { it.quantity != null }) access.require("stock")
        val starts = if (draft) null else terms.launch()
        return RewardOffer(
            previous?.id ?: UUID.randomUUID(),
            input.revision + 1,
            previous?.previous ?: input.previous?.rewardUuid(),
            terms,
            if (draft) "DRAFT" else "LIVE",
            starts,
        )
    }

    private fun decorate(
        input: RewardAction,
        previous: RewardOffer,
    ): RewardOffer {
        if (previous.state == "DRAFT") fail("version_conflict")
        val terms = terms(input, false)
        val decorated = previous.terms.copy(name = terms.name, description = terms.description, image = terms.image)
        if (terms != decorated) fail("reward_immutable")
        return previous.copy(revision = previous.revision + 1, terms = decorated)
    }

    private fun delegate(
        input: RewardAction,
        previous: RewardOffer,
    ): RewardOffer {
        if (previous.state == "DRAFT") fail("version_conflict")
        val terms = previous.terms.copy(handlers = input.grants)
        terms.validateOffer(false)
        ledger.staff.checkHandlers(terms)
        return previous.copy(revision = previous.revision + 1, terms = terms)
    }

    private fun status(
        action: String,
        previous: RewardOffer,
    ): RewardOffer {
        val state =
            when {
                action == "pause" && previous.state == "LIVE" -> "PAUSED"
                action == "resume" && previous.state == "PAUSED" -> "LIVE"
                action == "end" && previous.state in setOf("LIVE", "PAUSED") -> "ENDED"
                else -> fail("version_conflict")
            }
        return previous.copy(revision = previous.revision + 1, state = state)
    }

    private fun write(
        previous: RewardOffer?,
        offer: RewardOffer,
    ) {
        val active = offer.starts != null
        val fields =
            listOf(
                offer.revision,
                offer.previous,
                offer.terms.edition.takeIf { active },
                offer.terms.step.takeIf { active },
                offer.starts,
                offer.state,
                rewardJson.encodeToString(offer.terms),
                now,
                club,
                offer.id,
            )
        val affected =
            if (previous == null) {
                sql.updateWithArguments(
                    "INSERT INTO reward_offers(revision,previous_id,bound_edition,bound_step,starts_at," +
                        "state,terms,updated_at,club_id,offer_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    fields,
                )
            } else {
                sql.updateWithArguments(
                    "UPDATE reward_offers SET revision=?,previous_id=?,bound_edition=?,bound_step=?,starts_at=?," +
                        "state=?,terms=?,updated_at=? WHERE club_id=? AND offer_id=? AND revision=?",
                    fields + previous.revision,
                )
            }
        if (affected != 1) fail("version_conflict")
        ledger.offers[offer.id] = offer
    }
}
