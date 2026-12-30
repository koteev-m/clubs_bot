package com.example.bot.data.client.onboarding

import java.time.Instant

/** Private evidence of an actual step. Never serialized into the guest passport or shareable cards. */
internal data class SeriesAdmission(
    val edition: Long,
    val threshold: Int,
    val cycle: Int,
    val key: String,
    val night: SeasonDate,
    val visits: List<SeasonFact>,
) {
    val earned: Instant get() = visits.last().time
    val evidence: String get() = visits.joinToString(",") { "${it.visit}:${it.version}" }
}

/** Observe the exact sequence accepted by SeasonProgress including carried and completed rounds. */
internal class SeasonAttendance(
    facts: List<SeasonFact>,
    val eligible: (SeasonEdition, SeasonFact) -> Boolean = { _, _ -> true },
) {
    private val admissions = facts.filter { it.source == "visit" }.associateBy { "${it.visit}:${it.version}" }
    val participation = mutableMapOf<Long, MutableList<SeasonDate>>()
    val finishes = mutableMapOf<Long, MutableList<SeasonDate>>()

    fun finish(
        edition: SeasonEdition,
        date: SeasonDate,
    ) {
        finishes.getOrPut(edition.revision) { mutableListOf() }.add(date)
    }

    val completed = linkedMapOf<String, SeriesAdmission>()

    fun record(
        edition: SeasonEdition,
        date: SeasonDate,
    ) {
        participation.getOrPut(edition.revision) { mutableListOf() }.add(date)
    }

    fun earn(
        edition: SeasonEdition,
        cycle: Int,
        key: String,
        step: SeasonStep,
        night: SeasonDate,
        refs: List<String>,
    ) {
        val selected = refs.mapNotNull(admissions::get)
        if (edition.rule.source != "visit") return
        if (selected.size != step.count ||
            selected.distinctBy { it.night }.size != step.count ||
            selected.lastOrNull()?.night != night.night
        ) {
            return
        }
        // Whole-calendar tasks shrink after cancellation of an unheld event.
        val threshold =
            if (edition.rule.kind in wholeKinds) {
                edition.rule.steps
                    .single()
                    .count
            } else {
                step.count
            }
        completed.putIfAbsent(key, SeriesAdmission(edition.revision, threshold, cycle, key, night, selected))
    }
}
