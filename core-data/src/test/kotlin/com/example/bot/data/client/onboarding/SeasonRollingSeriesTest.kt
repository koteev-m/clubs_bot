package com.example.bot.data.client.onboarding

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.time.ZoneId

class SeasonRollingSeriesTest {
    private val zone = ZoneId.of("Europe/Moscow")
    private val days =
        (0..7).map { index ->
            val date = LocalDate.of(2026, 12, 30).plusDays(index.toLong())
            val start = date.atStartOfDay(zone).toInstant()
            SeasonDate(
                "$index",
                "n$index",
                date.toString(),
                listOf("Импульс", "Сияние", "Полярис", "Рассвет").getOrElse(index) { "Ночь $index" },
                zone.id,
                start.toString(),
                start.plusSeconds(43200).toString(),
                null,
            )
        }
    private val picked = listOf(days[0], days[2], days[3])
    private val badge = SeasonStep(2, "badge", "Знакомое лицо", 14)
    private val base =
        SeasonRule(
            "series",
            "Серия открытий",
            "",
            "local",
            "rolling",
            picked.first().date,
            picked.last().date,
            2,
            picked.map { it.event },
            "0",
            "visit",
            null,
            false,
            listOf(badge),
        )

    private fun visit(d: Int): SeasonFact {
        val night = days[d]
        val time = night.begins.plusSeconds(if (d == 0) 10200L else 0L)
        return SeasonFact(night.event, night.night, time.toString(), true, "v$d", "1")
    }

    private fun edition(
        rule: SeasonRule = base,
        selected: List<SeasonDate> = picked,
        rev: Long = 1L,
    ) = SeasonEdition(
        rev,
        rule.copy(
            events = selected.map { it.event },
            start = selected.first().date,
            end = selected.last().date,
            launch = selected.first().event,
        ),
        selected,
    )

    private fun read(
        facts: List<SeasonFact>,
        program: SeasonEdition = edition(),
        day: Int = 3,
        calendar: List<SeasonDate> = days,
        pauses: List<SeasonPause> = emptyList(),
    ) = SeasonProgress(calendar, facts, pauses, days[day].begins.plusSeconds(11000)).evaluate(listOf(program))

    @Test
    fun firstCreditAndFixedDatesKeepTheOriginalSemantics() {
        val anchored = edition(base.copy(period = "window"))
        val all = listOf(visit(2), visit(3), visit(0))
        val previous = read(all, anchored)
        assertEquals(1, previous.tasks.single().score)
        assertEquals("2026-12-31", previous.tasks.single().until)
        assertEquals(
            "0",
            previous.tasks
                .single()
                .collected
                .single()
                .event,
        )
        assertTrue(previous.awards.isEmpty())
        val std = edition(base.copy(period = "range"), picked.drop(1))
        assertEquals(2, read(all, std).tasks.single().score)
        assertEquals(2, read(listOf(visit(0), visit(2)), edition(base.copy(period = "range"))).tasks.single().score)
        assertTrue(read(listOf(visit(0), visit(2))).awards.isEmpty())
        val json = Json { encodeDefaults = true }
        assertFalse(json.encodeToString(previous).contains("seriesEvents"))
    }

    @Test
    fun publishingRequiresConsecutiveSelectedDatesWithinSpanAndPersonalSource() {
        assertEquals(picked, base.schedule(days, days.first().begins))
        val invalid =
            listOf(
                base.copy(period = "unknown"),
                base.copy(source = "either"),
                base.copy(kind = "early"),
                base.copy(window = 0),
                base.copy(window = 367),
                base.copy(window = 1),
                base.copy(steps = listOf(badge.copy(count = 3))),
                edition(selected = days.filterIndexed { i, _ -> i % 2 == 0 }).rule,
            )
        invalid.forEach { rule ->
            assertThrows(OnboardingFailure::class.java) { rule.schedule(days, days.first().begins) }
        }
    }

    @Test
    fun allOrdersAndARepeatedFactGiveOneJanuaryBadge() {
        val pair = listOf(visit(2), visit(3))
        val expected = read(pair).awards.single()
        assertEquals("1-1-2", expected.key)
        assertEquals("2027-01-01T21:00:00Z", expected.earned)
        assertEquals("2027-01-15T21:00:00Z", expected.expires)
        val events = listOf(0, 2, 3)
        for (a in events) {
            for (b in events - a) {
                val c = (events - a - b).single()
                val facts = listOf(a, b, c, b).map(::visit)
                val view = read(facts)
                assertEquals(listOf(expected), view.awards)
                assertEquals(picked.drop(1), view.tasks.single().collected)
                assertEquals(2, view.tasks.single().score)
            }
        }
        for (d in listOf(2, 3)) {
            val rest = events.filterNot { it == d }.map(::visit)
            assertTrue(read(rest).awards.isEmpty())
            assertEquals(expected, read(rest + visit(d).copy(version = "3")).awards.single())
        }
    }

    @Test
    fun currentOpportunityUsesRealPrefixAndIgnoresGameMarks() {
        val game = visit(0).copy(source = "self", editions = listOf(1))
        val initial = read(listOf(game), day = 0).tasks.single()
        assertEquals(0, initial.best)
        assertEquals(listOf(days[0]), initial.pendingVisits)
        assertEquals(days[2], initial.next)
        assertEquals(listOf("2", "3"), initial.goals.single().seriesEvents)
        val isolated = read(listOf(visit(0)), day = 0).tasks.single()
        assertEquals(1, isolated.best)
        assertEquals(0, isolated.score)
        assertEquals(initial.next, isolated.next)
        assertEquals(initial.goals, isolated.goals)
        val first = read(listOf(visit(0), visit(2)), day = 2).tasks.single()
        assertEquals(1, first.score)
        assertEquals(listOf(days[2]), first.collected)
        assertEquals(listOf("3"), first.goals.single().seriesEvents)
        assertEquals(days[3], first.next)
        val missed = read(listOf(game), day = 3).tasks.single()
        assertEquals(1, missed.goals.single().missing)
        assertEquals(null, missed.next)
        assertTrue(
            read(listOf(game, visit(2), visit(3)))
                .tasks
                .single()
                .goals
                .single()
                .earned,
        )
    }

    @Test
    fun selectedMissBreaksTheRunAndCancelledNightWithNoFactDropsOut() {
        val selected = days.take(4)
        val three = edition(base.copy(window = 4, steps = listOf(badge.copy(count = 3))), selected)
        val visits = listOf(0, 1, 3).map(::visit)
        val broken = read(visits, three)
        assertTrue(broken.awards.isEmpty())
        assertEquals(1, broken.tasks.single().score)
        val cancelled = read(visits, three, calendar = days - days[2])
        assertEquals(1, cancelled.awards.size)
        assertEquals(listOf(days[0], days[1], days[3]), cancelled.tasks.single().collected)
        val pause = SeasonPause(days[2].begins, days[2].ends)
        assertTrue(read(visits + visit(2), three, pauses = listOf(pause)).awards.isEmpty())
        assertEquals(
            1,
            read(emptyList(), three, day = 0, pauses = listOf(pause))
                .tasks
                .single()
                .goals
                .single()
                .missing,
        )
        val substitute = days[2].copy(event = "20")
        val retimed = (days - days[2]) + substitute
        val changed = read(listOf(visit(2).copy(event = "20"), visit(3)), calendar = retimed)
        assertEquals(listOf(substitute, days[3]), changed.tasks.single().collected)
    }

    @Test
    fun lookAheadAndReplayKeepAnOverlappingSuffixButDoNotReuseACompletedVisit() {
        val selected = listOf(0, 2, 3, 4).map { days[it] }
        val rule = base.copy(window = 3, steps = listOf(badge.copy(count = 3)))
        val program = edition(rule, selected)
        val partial = read(selected.take(3).map { visit(it.event.toInt()) }, program)
        val task = partial.tasks.single()
        assertEquals(listOf(days[2], days[3]), task.collected)
        assertEquals(listOf("4"), task.goals.single().seriesEvents)
        val result = read(selected.map { visit(it.event.toInt()) }, program, day = 4)
        assertEquals(selected.drop(1), result.tasks.single().collected)
        assertEquals(1, result.awards.size)
        val facts = (0..4).map(::visit)
        val fixed = read(facts, edition(base, days), 4)
        assertEquals(1, fixed.awards.size)
        assertEquals(days.take(2), fixed.tasks.single().collected)
        val repeat = read(facts, edition(base.copy(repeat = true), days), 4)
        assertEquals(listOf("1-night-n1-2", "1-night-n3-2"), repeat.awards.map { it.key })
        assertEquals(3, repeat.tasks.single().cycle)
        assertEquals(listOf(days[4]), repeat.tasks.single().collected)
        assertEquals(days[5], repeat.tasks.single().next)
    }

    @Test
    fun lowerStepCannotRepeatWhileRebuildingForTheLastStep() {
        val first = badge.copy(count = 1, label = "Старт")
        val program = edition(base.copy(repeat = true, steps = listOf(first, badge)), picked)
        val result = read(listOf(visit(0), visit(2), visit(3)), program)
        assertEquals(listOf("1-night-n0-1", "1-night-n3-2"), result.awards.map { it.key })
        assertEquals(1, result.tasks.single().cycle)
        val title = edition(base.copy(steps = listOf(badge.copy(reward = "title"))))
        val pair = listOf(visit(2), visit(3))
        assertEquals(read(pair, title).awards, read(pair + visit(0), title).awards)
    }

    @Test
    fun usesWorkingDatesAcrossMidnightInsteadOfCountingHours() {
        val shifted = days[0].copy(start = days[1].start, end = days[1].end)
        val before = visit(0).copy(at = days[1].start)
        val schedule = listOf(shifted, days[2])
        val pair = listOf(before, visit(2))
        val narrow = read(pair, edition(base, schedule), calendar = schedule)
        val inclusive = read(pair, edition(base.copy(window = 3), schedule), calendar = schedule)
        assertTrue(narrow.awards.isEmpty())
        assertEquals(1, inclusive.awards.size)
    }

    @Test
    fun repeatForecastExcludesAnEarlierOpeningWithALaterBusinessDate() {
        val afternoon =
            days[1].copy(
                start = days[2].begins.plusSeconds(14 * 3600L).toString(),
                end = days[2].begins.plusSeconds(20 * 3600L).toString(),
            )
        val openings = listOf(days[0], days[2], afternoon, days[3])
        val repeat = edition(base.copy(repeat = true, window = 3), openings)
        val facts = listOf(visit(0), visit(2), visit(1).copy(at = afternoon.start))
        val now = afternoon.begins.plusSeconds(100)
        val view = SeasonProgress(openings, facts, emptyList(), now).evaluate(listOf(repeat))
        val task = view.tasks.single()
        assertEquals(2, task.cycle)
        assertEquals(listOf(afternoon), task.collected)
        assertEquals(openings.drop(2), task.calendar)
        assertEquals(days[3], task.next)
        val done = read(facts + visit(3), repeat, calendar = openings)
        assertEquals(listOf("1-night-n2-2", "1-night-n3-2"), done.awards.map { it.key })
    }

    @Test
    fun arbitraryCalendarsMatchExplicitContiguousBlocks() {
        // For each of six business dates enumerate all three states: outside
        // the selection, selected but missed, or selected and attended.
        val slots = days.take(6)
        val options = listOf(2 to 2, 2 to 4, 3 to 3, 3 to 5, 4 to 6)
        for (mask in 1 until (1 shl slots.size)) {
            val selected = slots.filterIndexed { i, _ -> mask and (1 shl i) != 0 }
            for ((threshold, span) in options) {
                val rule = base.copy(window = span, steps = listOf(badge.copy(count = threshold)))
                checkCalendarBlocks(edition(rule, selected), threshold, span)
            }
        }
    }

    private fun checkCalendarBlocks(
        program: SeasonEdition,
        threshold: Int,
        span: Int,
    ) {
        val selected = program.original
        val blocks =
            selected.windowed(threshold).filter { block ->
                val first = block.first().day
                block.last().day < first.plusDays(span.toLong())
            }
        val open = read(emptyList(), program, day = 0).tasks.single()
        assertEquals(blocks.firstOrNull().orEmpty().map { it.event }, open.goals.single().seriesEvents)
        for (mask in 0 until (1 shl selected.size)) {
            val seen = selected.filterIndexed { i, _ -> mask and (1 shl i) != 0 }
            val expected = blocks.filter { seen.containsAll(it) }
            val visits = seen.asReversed().map { visit(it.event.toInt()) }
            val once = read(visits, program, day = 7)
            assertEquals(expected.isNotEmpty(), once.awards.isNotEmpty())
            if (expected.isNotEmpty()) assertEquals(expected.first(), once.tasks.single().collected)
            val repeated = program.copy(rule = program.rule.copy(repeat = true))
            val endings = mutableListOf<String>()
            val used = mutableSetOf<String>()
            for (block in expected) {
                if (block.none { it.night in used }) {
                    used.addAll(block.map { it.night })
                    endings.add("1-night-${block.last().night}-$threshold")
                }
            }
            assertEquals(endings, read(visits, repeated, day = 7).awards.map { it.key })
        }
    }

    @Test
    fun aDeadEndCannotConsumeTheOpeningAdvertisedByTheNextEdition() {
        val latest = edition(base, days.slice(4..5), 2)
        for (period in listOf("rolling", "range")) {
            val old = edition(base.copy(period = period), days.slice(2..4))

            fun observe(vararg seen: Int): SeasonView {
                val now = days[maxOf(4, seen.max())].begins.plusSeconds(60)
                return SeasonProgress(days, seen.map(::visit), emptyList(), now).evaluate(listOf(old, latest))
            }
            val before = observe(2).tasks.single()
            assertEquals(2L, before.revision)
            assertEquals(listOf("4", "5"), before.goals.single().seriesEvents)
            val entry = observe(2, 4).tasks.single()
            assertEquals(1, entry.score)
            assertEquals(days[5], entry.next)
            val done = observe(2, 4, 5)
            assertEquals(days.slice(4..5), done.tasks.single().collected)
            assertEquals("2-1-2", done.awards.single().key)

            // Conversely, a visit completing the old edition cannot count twice.
            val overlap = observe(3, 4, 5)
            assertEquals("1-1-2", overlap.awards.single().key)
            assertEquals(listOf(days[5]), overlap.tasks.single().collected)
        }
    }

    @Test
    fun aCompletedLowerStepCannotAlsoStartTheNewEdition() {
        val lower = badge.copy(count = 2, label = "Старт")
        val old = edition(base.copy(window = 4, steps = listOf(lower, badge.copy(count = 4))), days.slice(1..4))
        val latest = edition(base, days.slice(4..5), 2)
        val replay = SeasonProgress(days, listOf(1, 3, 4, 5).map(::visit), emptyList(), days[6].begins)
        val result = replay.evaluate(listOf(old, latest))
        assertEquals("1-1-2", result.awards.single().key)
        assertEquals(2L, result.tasks.single().revision)
        assertEquals(listOf(days[5]), result.tasks.single().collected)
    }

    @Test
    fun issuedStepMustStillHaveAnUnbrokenPersonalBasisWithinThisRound() {
        val first = badge.copy(count = 1, label = "Старт", reward = "title")
        val recurring = edition(base.copy(repeat = true, steps = listOf(first, badge)), days)

        fun replay(vararg seen: Int): List<SeasonAward> =
            SeasonProgress(
                days,
                seen.map(::visit),
                emptyList(),
                days.last().ends,
                seriesHistory = mapOf("1-night-n2-1" to true, "1-night-n0-1" to false),
            ).evaluate(listOf(recurring)).awards

        val initial = replay(2, 3)
        assertEquals(listOf("1-night-n2-1", "1-night-n3-2"), initial.map { it.key })
        assertEquals(initial, replay(0, 2, 3))
        // The old key is evidence of an issue only. With its visit voided a
        // qualifying title must use the remaining evidence and its own proof.
        val corrected = replay(3).single()
        assertEquals("1-night-n3-1", corrected.key)
        assertFalse(corrected.qualification == initial.first().qualification)
        assertTrue(replay().isEmpty())
        // A new earlier full round has a separate pair of rights. It cannot
        // steal the eligible next round's first step or its qualification.
        val two = replay(0, 1, 2, 3)
        assertEquals(listOf("1-night-n0-1", "1-night-n1-2"), two.take(2).map { it.key })
        assertEquals(initial, two.drop(2))
    }

    @Test
    fun newEditionMustStartAfterTheNightThatCompletedTheEarlierSeries() {
        val rule = base.copy(window = 3)
        val latest = edition(rule, days.slice(3..6), 2)
        for (period in listOf("rolling", "window", "range")) {
            val old = edition(rule.copy(period = period), listOf(days[2], days[4]))

            fun through(day: Int): SeasonView =
                SeasonProgress(days, (2..day).map(::visit), emptyList(), days[day].ends).evaluate(listOf(old, latest))

            val pending = through(3).tasks.single()
            assertEquals(1L, pending.revision)
            assertTrue(pending.carried)
            val ready = through(4).tasks.single()
            assertEquals(2L, ready.revision)
            assertEquals(0, ready.best)
            assertEquals(listOf("5", "6"), ready.goals.single().seriesEvents)
            val one = through(5)
            assertEquals(listOf("1-1-2"), one.awards.map { it.key })
            assertEquals(listOf(days[5]), one.tasks.single().collected)
            val two = through(6)
            assertEquals(listOf("1-1-2", "2-1-2"), two.awards.map { it.key })
            assertEquals(days.slice(5..6), two.tasks.single().collected)
        }
    }

    @Test
    fun anIntermediateAwardMustNotJoinTwoSelectedVisitsAcrossItsNight() {
        val lower = badge.copy(label = "Старт")
        val rule = base.copy(window = 4, steps = listOf(lower, badge.copy(count = 3)))
        val old = edition(rule, listOf(days[2], days[4], days[5]))
        val latest = edition(base.copy(window = 4), listOf(days[3], days[4], days[6]), 2)

        fun observe(vararg seen: Int): SeasonView =
            SeasonProgress(days, seen.map(::visit), emptyList(), days[6].begins.plusSeconds(60))
                .evaluate(listOf(old, latest))

        val preview = observe(2, 3, 4).tasks.single()
        assertEquals(2L, preview.revision)
        val goal = preview.goals.single()
        assertEquals(1, goal.missing)
        assertTrue(goal.seriesEvents.isEmpty())
        val after = observe(2, 3, 4, 6)
        assertEquals(listOf("1-1-2"), after.awards.map { it.key })
        assertEquals(1, after.tasks.single().score)
        assertEquals(listOf(days[6]), after.tasks.single().collected)
        // If the earlier entry is void, Jan 3 can legitimately finish the later pair.
        val revised = observe(3, 4, 6)
        assertEquals(listOf("2-1-2"), revised.awards.map { it.key })
        assertEquals(days.slice(3..4), revised.tasks.single().collected)
    }

    @Test
    fun completionBoundarySurvivesASkippedIntermediateEdition() {
        val rule = base.copy(window = 5)
        val first = edition(rule, listOf(days[0], days[4]))
        val middle = edition(rule, listOf(days[1], days[5]), 2)
        val last = edition(rule, listOf(days[2], days[4], days[5], days[6]), 3)
        val editions = listOf(first, middle, last)

        fun replay(vararg seen: Int): SeasonView =
            SeasonProgress(days, seen.map(::visit), emptyList(), days[seen.max()].ends).evaluate(editions)

        val partial = replay(0, 1, 2, 4, 5)
        assertEquals(listOf("1-1-2"), partial.awards.map { it.key })
        assertEquals(3L, partial.tasks.single().revision)
        assertEquals(listOf(days[5]), partial.tasks.single().collected)
        val result = replay(0, 1, 2, 4, 5, 6)
        assertEquals(listOf("1-1-2", "3-1-2"), result.awards.map { it.key })
        assertEquals(days.slice(5..6), result.tasks.single().collected)
    }

    @Test
    fun publishingAnotherModeDoesNotReplaceAnActiveRound() {
        val old = edition(base.copy(period = "window", window = 3))
        val later = edition(base, days.drop(2), 2)
        val open = SeasonProgress(days, listOf(visit(0)), emptyList(), days[2].begins)
        val current = open.evaluate(listOf(old, later)).tasks.single()
        assertTrue(current.carried)
        assertEquals("window", current.rule.period)
        val done = SeasonProgress(days, listOf(visit(0), visit(2)), emptyList(), days[2].ends)
        val snapshot = done.evaluate(listOf(old, later))
        assertEquals("1-1-2", snapshot.awards.single().key)
        assertEquals(2L, snapshot.tasks.single().revision)
        assertEquals(0, snapshot.tasks.single().score)
        assertEquals(days[3], snapshot.tasks.single().next)
    }
}
