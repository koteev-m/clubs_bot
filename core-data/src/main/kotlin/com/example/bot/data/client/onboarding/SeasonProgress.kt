package com.example.bot.data.client.onboarding

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

@Serializable
internal data class SeasonFact(
    val event: String,
    val night: String,
    val at: String,
    val early: Boolean,
    val visit: String,
    val version: String,
    val source: String = "visit",
    val editions: List<Long> = emptyList(),
    val method: String? = null,
) {
    fun supports(edition: SeasonEdition): Boolean =
        if (source == "visit") {
            edition.rule.source != "self"
        } else {
            edition.rule.source in setOf("self", "either") && edition.revision in editions
        }

    // A receipt is committed only while the game is open, under the same lock as pause.
    // Database time can round a later pause to the same microsecond. Re-evaluate only
    // admissions against pause windows, as their original time can arrive asynchronously.
    fun effective(
        now: Instant,
        pauses: List<SeasonPause>,
    ) = time <= now && (source == "self" || pauses.none { it.contains(time) })

    val time: Instant get() = Instant.parse(at)
}

internal data class SeasonEdition(
    val revision: Long,
    val rule: SeasonRule,
    val original: List<SeasonDate>,
)

internal data class SeasonPause(
    val start: Instant,
    val end: Instant?,
) {
    fun contains(at: Instant) = at >= start && (end == null || at < end)
}

@OptIn(ExperimentalSerializationApi::class)
@Serializable
internal data class SeasonGoal(
    val step: SeasonStep,
    val earned: Boolean,
    val missing: Int,
    val laterNights: List<SeasonDate> = emptyList(),
    // Ordered, still-needed events of the earliest achievable streak.
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val seriesEvents: List<String> = emptyList(),
)

@Serializable
internal data class SeasonTask(
    val revision: Long,
    val cycle: Int,
    val rule: SeasonRule,
    val score: Int,
    val goals: List<SeasonGoal>,
    val next: SeasonDate?,
    val boundary: String?,
    val until: String,
    val carried: Boolean,
    val collected: List<SeasonDate>,
    val calendar: List<SeasonDate>,
    val posterPossible: Boolean,
    val total: Int,
    val best: Int,
    val lateVisit: String?,
    val lateLimit: String?,
    val lateZone: String?,
    // Current nights may disappear from the suggested start of a rolling cycle.
    // Preserve only the explanatory context, never the projected slots or score.
    @kotlinx.serialization.Transient val elapsedDates: List<SeasonDate> = emptyList(),
    @kotlinx.serialization.Transient val pendingVisits: List<SeasonDate> = emptyList(),
) {
    val rank get() =
        when {
            goals.any { !it.earned && it.missing == 0 } -> 0
            goals.all { it.earned } -> 1
            else -> 2
        }
}

@Serializable
internal data class SeasonAward(
    val key: String,
    val label: String,
    val reward: String,
    val art: String,
    val earned: String,
    val expires: String?,
    val zone: String,
    val pattern: Int = 0,
    val design: String? = null,
    val caption: String? = null,
    // Only for the lifetime of a public consent. Never returned or sent to a bot.
    @kotlinx.serialization.Transient val qualification: String = "",
)

@Serializable
internal data class SeasonView(
    val paused: Boolean,
    val tasks: List<SeasonTask>,
    val awards: List<SeasonAward>,
    val ways: List<StationHint> = emptyList(),
    val gameNights: Int = 0,
    val marks: List<SeasonMark> = emptyList(),
    val community: Boolean = false,
    @OptIn(ExperimentalSerializationApi::class)
    @EncodeDefault(EncodeDefault.Mode.NEVER) val rewards: Boolean = false,
)

@Serializable
internal data class SeasonMark(
    val event: String,
    val at: String,
    val method: String,
    val gameOnly: Boolean = false,
    val elapsedVisitRevision: Long? = null,
    val visitRevisions: List<Long> = emptyList(),
)

private data class WindowChoice(
    val index: Int,
    val capacity: Int,
)

private data class Slot(
    val date: SeasonDate,
    val fact: SeasonFact?,
    val available: Boolean,
)

private fun Slot.qualifies(rule: SeasonRule): Boolean =
    when {
        fact == null -> false
        rule.kind !in timedKinds -> true
        rule.cutoff == null -> fact.early
        else -> fact.time <= checkNotNull(date.limit(rule))
    }

/**
 * The calendar can recreate an owned event when its hours change. Keep the
 * published night, and only follow an unambiguous replacement in that night.
 */
internal class SeasonCalendar(
    calendar: List<SeasonDate>,
) {
    private val current = calendar.associateBy { it.event }
    private val singleEvent = calendar.groupBy { it.night }.mapValues { it.value.singleOrNull() }

    fun resolve(original: SeasonDate): SeasonDate? = resolve(original.event, original.night)

    fun resolve(
        event: String,
        night: String,
    ): SeasonDate? = current[event]?.takeIf { it.night == night } ?: singleEvent[night]

    fun launch(dates: List<SeasonDate>): Instant = dates.firstNotNullOfOrNull(::resolve)?.begins ?: dates.first().begins

    fun effective(
        rule: SeasonRule,
        dates: List<SeasonDate>,
    ): SeasonRule {
        if (dates.isEmpty()) return rule
        val events = dates.mapNotNull(::resolve).sortedBy { it.begins }.map { it.event }
        return rule.copy(events = events, launch = events.firstOrNull().orEmpty())
    }
}

/** Replay from immutable editions and effective admissions. No device time or page limits. */
internal class SeasonProgress(
    calendar: List<SeasonDate>,
    facts: List<SeasonFact>,
    private val pauses: List<SeasonPause>,
    private val now: Instant,
    private val ways: SeasonWays? = null,
    private val seriesHistory: Map<String, Boolean> = emptyMap(),
    private val attendance: SeasonAttendance? = null,
) {
    private val schedule = SeasonCalendar(calendar)
    private val evidence =
        facts
            .filter { it.effective(now, pauses) }
            .sortedBy { it.time }
            .groupBy { it.event }
    private val earned = linkedMapOf<String, SeasonAward>()
    private val tasks = mutableListOf<SeasonTask>()

    fun evaluate(editions: List<SeasonEdition>): SeasonView {
        editions.groupBy { it.rule.kind }.values.forEach { replay(it) }
        return SeasonView(pauses.any { it.contains(now) }, tasks.sortedBy { it.rank }, earned.values.toList())
    }

    private fun slots(
        edition: SeasonEdition,
        used: Set<String>,
    ): List<Slot> {
        val rule = edition.rule
        return edition.original
            .mapNotNull { original ->
                val current = schedule.resolve(original)
                val date = current ?: original
                val fact =
                    evidence[date.event]?.firstOrNull {
                        it.supports(edition) &&
                            it.night == date.night &&
                            attendance?.eligible?.invoke(edition, it) != false
                    }
                if (date.night in used || date.date !in rule.start..rule.end) return@mapNotNull null
                if (current == null && fact == null) return@mapNotNull null
                val opportunity =
                    fact == null &&
                        date.possible(rule, now) &&
                        (rule.source != "self" || ways?.eligible(date, rule) == true) &&
                        pauses.none {
                            it.start <= date.begins && it.end != null && it.end >= date.ends
                        }
                Slot(date, fact, opportunity)
            }.sortedBy { it.date.begins }
            .distinctBy { it.date.night }
    }

    // A guest starts the next edition at zero after finishing an earlier
    // round. Preserve that opening boundary across skipped editions. A visit
    // spent on an intermediate step still interrupts a later selection: only
    // a cancelled night may disappear from the middle of its calendar.
    private inner class PreviousRounds {
        private val consumed = mutableSetOf<String>()
        private val credited = mutableSetOf<String>()
        private var completedThrough = Instant.MIN
        private var hasRolling = false

        fun nights(edition: SeasonEdition): List<Slot> {
            if (!hasRolling && !edition.rule.rollingSeries) return slots(edition, consumed)
            return slots(edition, emptySet())
                .filter { it.date.begins > completedThrough }
                .map { if (it.date.night in credited) Slot(it.date, null, false) else it }
        }

        fun remember(cycle: Run) {
            consumed.addAll(cycle.consumed)
            if (!cycle.series) return
            // A dead end with no award cannot take an opening away from the
            // next rolling series. Keep the legacy path until one is selected.
            hasRolling = hasRolling || cycle.rule.rollingSeries
            credited.addAll(cycle.credited)
            completedThrough = maxOf(completedThrough, cycle.completedThrough)
        }
    }

    private fun replay(versions: List<SeasonEdition>) {
        val previous = PreviousRounds()
        for ((index, edition) in versions.withIndex()) {
            val following = versions.getOrNull(index + 1)
            val next = following?.let { schedule.launch(it.original) }
            val rule = edition.rule
            val nights = previous.nights(edition)
            val candidates = forecast(rule, nights)
            val before = candidates.takeWhile { next == null || it.date.begins < next }
            val carried = next != null && next <= now
            val started = before.any { it.qualifies(rule) }
            val pending = next != null && next > now
            val superseded = carried || pending && before.none { it.available }
            if (!started && superseded) continue
            val until = lastDay(rule, candidates)
            val cycle = Run(edition, candidates, until, carried)
            cycle.compute(next)
            previous.remember(cycle)
            val result = cycle.view()
            val unfinished = result.rank == 0 && (pending || cycle.best > 0)
            if (next == null || unfinished) {
                tasks.add(result.withCurrentNight(nights))
                return
            }
        }
    }

    private fun SeasonTask.withCurrentNight(nights: List<Slot>): SeasonTask {
        if (goals.all { it.earned }) return this
        val rolling = rule.period == "window" && best == 0
        val current =
            nights.filter { slot ->
                val date = slot.date
                slot.fact == null && (date in calendar || rolling) && date.begins <= now && now < date.ends
            }
        val elapsed =
            current.mapNotNull { slot ->
                val date = slot.date
                val limit = date.limit(rule)
                date.takeIf { limit != null && limit >= date.begins && limit < now }
            }
        val visits =
            if (rule.source == "visit") {
                current
                    .filter { slot ->
                        slot.available && (rule.kind != "weekly" || collected.none { it.week == slot.date.week })
                    }.map { it.date }
            } else {
                emptyList()
            }
        return copy(elapsedDates = elapsed, pendingVisits = visits)
    }

    // Do not anchor an unstarted rolling goal on an isolated night if a later
    // announced opening actually leaves enough time for the next step.
    private fun forecast(
        rule: SeasonRule,
        slots: List<Slot>,
    ): List<Slot> {
        if (rule.period != "window" || rule.kind in wholeKinds || slots.any { it.qualifies(rule) }) return slots
        val possible = slots.filter { it.available }
        val start =
            possible.firstOrNull { first ->
                val last = first.date.day.plusDays(rule.window.toLong() - 1)
                possible.count { it.date.day in first.date.day..last } >= rule.steps.first().count
            }
        return if (start == null) slots else slots.dropWhile { it != start }
    }

    // An unopened rolling window is projected, never persisted as a start date.
    private fun lastDay(
        rule: SeasonRule,
        candidates: List<Slot>,
    ): LocalDate {
        val end = LocalDate.parse(rule.end)
        val first = candidates.firstOrNull { it.qualifies(rule) || it.available }
        return if (rule.period == "window" && first != null) {
            minOf(end, first.date.day.plusDays(rule.window.toLong() - 1))
        } else {
            end
        }
    }

    private inner class Run(
        val edition: SeasonEdition,
        val candidates: List<Slot>,
        var until: LocalDate,
        val carried: Boolean,
    ) {
        val consumed = mutableSetOf<String>()
        val credited = mutableSetOf<String>()
        private val round = if (edition.rule.rollingSeries) SeriesRound(edition, seriesHistory) else null
        val rule get() = edition.rule
        val weekly = rule.kind == "weekly"
        val series = rule.kind == "series"
        private val streak =
            if (rule.rollingSeries) {
                SeriesSpans(candidates.map { if (it.qualifies(rule)) it.date else null }, rule.window)
            } else {
                null
            }
        val weeks = mutableSetOf<LocalDate>()
        private var projectedStart: LocalDate? = null
        private var cycleStart = 0
        val dates
            get() =
                if (streak != null) {
                    // A club may open on the calendar day after its business date.
                    // Exclude the completed cycle by opening order, not by date.
                    candidates.drop(cycleStart)
                } else {
                    candidates.filter { it.date.day <= until && it.date.day >= (projectedStart ?: LocalDate.MIN) }
                }
        val units = if (weekly) dates.distinctBy { it.date.week }.size else dates.size
        val collectionTotal get() = if (rule.repeat && rule.kind == "pick") candidates.size else units
        val steps =
            if (rule.kind in wholeKinds) {
                listOf(rule.steps.single().copy(count = units.takeIf { it > 0 } ?: rule.steps.single().count))
            } else {
                rule.steps
            }
        val threshold = steps.last().count
        val collected = mutableListOf<SeasonDate>()
        val qualifyingVisits = mutableListOf<String>()
        var cycle = 1
        var score = 0
        var best = 0
        var complete = false
        var completedThrough: Instant = Instant.MIN
            private set

        fun compute(next: Instant?) {
            applyVisits(next)
            commitSteps()
        }

        private fun applyVisits(next: Instant?) {
            candidates.forEachIndexed { index, slot ->
                val waiting = complete && rule.repeat && !slot.available
                if (waiting && !slot.qualifies(rule)) return@forEachIndexed
                if (!include(slot, index, next)) return
                if (slot.qualifies(rule)) {
                    streak?.let { keepSuffix(it.endingAt(index) - 1) }
                    visit(slot)
                } else if (series && !slot.available && !complete) {
                    score = 0
                    if (streak != null) collected.clear()
                    qualifyingVisits.clear()
                }
            }
        }

        private fun commitSteps() {
            round?.finish()?.forEach { credit ->
                credit.dates.mapTo(credited) { it.night }
                award(credit.suffix, credit.step, credit.at, credit.dates.last(), credit.visits)
            }
        }

        // Never borrow a visit across a missed night, an overlong span or a
        // completed cycle. The suffix also scopes the evidence of a title.
        private fun keepSuffix(length: Int) {
            if (length >= score) return
            collected.subList(0, score - length).clear()
            qualifyingVisits.subList(0, score - length).clear()
            score = length
        }

        private fun include(
            slot: Slot,
            index: Int,
            next: Instant?,
        ): Boolean {
            val continuing = next == null || slot.date.begins < next
            val again = continuing && slot.qualifies(rule) || next == null && slot.available
            if (complete && rule.repeat && again) {
                restart(index)
            }
            val finished = complete && (rule.kind != "pick" || !continuing)
            return !finished && slot.date.day <= until
        }

        private fun restart(index: Int) {
            commitSteps()
            val remaining = forecast(rule, candidates.drop(index))
            projectedStart = remaining.firstOrNull()?.date?.day
            until = lastDay(rule, remaining)
            cycle++
            if (streak != null) {
                cycleStart = index
                collected.clear()
            }
            qualifyingVisits.clear()
            score = 0
            best = 0
            complete = false
        }

        private fun visit(slot: Slot) {
            val date = slot.date
            if (weekly && !weeks.add(date.week)) return
            consumed.add(date.night)
            collected.add(date)
            val fact = checkNotNull(slot.fact)
            val at = fact.time
            if (rule.source == "visit") {
                qualifyingVisits.add("${fact.visit}:${fact.version}")
            }
            attendance?.record(edition, date)
            if (rule.kind == "pick") {
                award("print-${date.event}", SeasonStep(1, "print", date.title, null), at, date)
                if (collectionTotal > 0 && collected.size == collectionTotal) {
                    award("collection", SeasonStep(1, "collection", "Постер сезона", null), at, date)
                }
            }
            if (!complete) advance(date, at)
        }

        private fun advance(
            date: SeasonDate,
            at: Instant,
        ) {
            score++
            best = maxOf(best, score)
            complete = score >= threshold
            if (complete) {
                completedThrough = date.begins
                attendance?.finish(edition, date)
            }
            if (round != null) {
                round.consider(collected, qualifyingVisits, at)
                return
            }
            steps.filter { it.count == score }.forEach {
                val key =
                    when {
                        rule.kind in wholeKinds -> "whole"
                        rule.repeat -> "night-${date.night}-${it.count}"
                        else -> "1-${it.count}"
                    }
                if (series && "${edition.revision}-$key" !in earned) {
                    collected.takeLast(it.count).mapTo(credited) { night -> night.night }
                }
                award(key, it, at, date)
            }
        }

        private fun award(
            suffix: String,
            step: SeasonStep,
            at: Instant,
            date: SeasonDate,
            visits: List<String> = qualifyingVisits,
        ) {
            val key = "${edition.revision}-$suffix"
            if (rule.source == "visit" && step.reward !in setOf("print", "collection")) {
                attendance?.earn(edition, cycle, key, step, date, visits.takeLast(step.count))
            }
            val end = step.days?.let { at.atZone(ZoneId.of(date.zone)).plusDays(it.toLong()).toInstant() }
            earned.putIfAbsent(
                key,
                SeasonAward(
                    key,
                    step.label,
                    step.reward,
                    rule.art,
                    at.toString(),
                    end?.toString(),
                    date.zone,
                    qualification = if (step.reward == "title") digest(visits.joinToString(",")) else "",
                    pattern =
                        if (step.reward ==
                            "print"
                        ) {
                            edition.original.indexOfFirst { it.night == date.night }.coerceAtLeast(0)
                        } else {
                            0
                        },
                ),
            )
        }

        // Do not fix the guest to the first possible start until a qualifying
        // visit actually exists. A later window may unlock a higher step.
        private fun goals(remaining: List<Slot>): List<SeasonGoal> {
            val unlocked = rule.period == "window" && best == 0 && rule.kind !in wholeKinds
            val choices =
                if (unlocked) {
                    candidates.filter {
                        it.available && it.date.day >= (projectedStart ?: LocalDate.MIN)
                    }
                } else {
                    emptyList()
                }
            val end = LocalDate.parse(rule.end)
            var right = 0
            val windows =
                choices.mapIndexed { index, slot ->
                    val start = slot.date.day
                    val last = minOf(end, start.plusDays(rule.window.toLong() - 1))
                    while (right < choices.size && choices[right].date.day <= last) right++
                    WindowChoice(index, right - index)
                }
            val initial = maxOf(best, score + remaining.size)
            val capacity = maxOf(initial, windows.maxOfOrNull { it.capacity } ?: 0)
            return steps.map { step ->
                val alternative = if (initial < step.count) windows.firstOrNull { it.capacity >= step.count } else null
                SeasonGoal(
                    step,
                    best >= step.count,
                    (step.count - capacity).coerceAtLeast(0),
                    alternative
                        ?.let { window ->
                            choices.subList(window.index, window.index + window.capacity).map { it.date }
                        }.orEmpty(),
                )
            }
        }

        private fun seriesGoals(): List<SeasonGoal> {
            val open = dates.filter { it.available }.mapTo(hashSetOf()) { it.date.event }
            val possible = dates.map { if (it.available || it.qualifies(rule)) it.date else null }
            val spans = SeriesSpans(possible, rule.window)
            return steps.map { step ->
                val achieved = best >= step.count
                val path = if (achieved) emptyList() else spans.first(step.count)
                SeasonGoal(
                    step,
                    achieved,
                    (step.count - maxOf(best, spans.capacity)).coerceAtLeast(0),
                    seriesEvents = path.map { it.event }.filter { it in open },
                )
            }
        }

        fun view(): SeasonTask {
            val remaining = dates.filter { it.available && (!weekly || it.date.week !in weeks) }
            val future = if (weekly) remaining.distinctBy { it.date.week } else remaining
            val goals = if (streak == null) goals(future) else seriesGoals()
            val plan = goals.firstOrNull { it.seriesEvents.isNotEmpty() }
            val first =
                if (streak == null) {
                    future.firstOrNull()?.date?.takeUnless { complete }
                } else {
                    plan?.let { goal -> future.firstOrNull { it.date.event == goal.seriesEvents.first() }?.date }
                }
            // An isolated earlier visit remains in the history and best score,
            // but never subtracts a required visit from a fresh attempt.
            val progress = if (plan == null) score else plan.step.count - plan.seriesEvents.size
            val late =
                dates
                    .lastOrNull { it.fact != null }
                    ?.takeIf { rule.kind in timedKinds && !it.qualifies(rule) }
            return SeasonTask(
                edition.revision,
                cycle,
                rule,
                progress,
                goals,
                first,
                first?.limit(rule)?.toString(),
                until.toString(),
                carried,
                if (streak == null) collected else collected.takeLast(progress),
                (if (rule.kind == "pick" && rule.repeat) candidates else dates).map { it.date },
                collectionTotal > 0 && collected.size + future.size >= collectionTotal,
                collectionTotal,
                best,
                late?.fact?.at,
                late
                    ?.date
                    ?.limit(rule)
                    ?.takeIf { rule.cutoff != null }
                    ?.toString(),
                late?.date?.zone,
            )
        }
    }
}
