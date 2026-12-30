package com.example.bot.data.client.onboarding

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.time.Instant

class SeasonProgressTest {
    private val start = Instant.parse("2026-12-01T00:00:00Z")
    private val dates =
        (1..9).map { index ->
            val opens = start.plusSeconds((index - 1) * 86400L)
            SeasonDate(
                index.toString(),
                index.toString(),
                opens.toString().take(10),
                "Ночь $index",
                "UTC",
                opens.toString(),
                opens.plusSeconds(43200).toString(),
                opens.plusSeconds(10800).toString(),
            )
        }

    private fun visit(
        id: Int,
        seconds: Long = 9600,
    ) = SeasonFact(
        id.toString(),
        id.toString(),
        dates[id - 1].begins.plusSeconds(seconds).toString(),
        seconds <= 10800,
        id.toString(),
        "1",
    )

    private fun edition(
        kind: String = "early",
        count: Int = 3,
        nights: List<SeasonDate> = dates,
    ): SeasonEdition {
        val steps =
            (
                if (kind ==
                    "early"
                ) {
                    listOf(1, 3, 5)
                } else {
                    listOf(count)
                }
            ).map { SeasonStep(it, "title", "Титул $it", 10) }
        return SeasonEdition(
            1,
            SeasonRule(
                kind,
                "Ритм",
                "",
                "star",
                "range",
                "2026-12-01",
                "2026-12-09",
                7,
                nights.map { it.event },
                nights.first().event,
                if (kind == "before") "self" else "visit",
                if (kind == "before") "03:00" else null,
                false,
                steps,
            ),
            nights,
        )
    }

    private fun at(
        n: Int,
        seconds: Long = 15000,
    ) = dates[n - 1].begins.plusSeconds(seconds)

    private fun read(vararg visits: SeasonFact) = SeasonProgress(dates, visits.toList(), emptyList(), at(5))

    @Test
    fun `inclusive early cutoff and separate task boundary use actual visit time`() {
        val early = edition()
        val facts = listOf(10799L, 10800L, 10801L, 14400L).mapIndexed { index, t -> visit(index + 1, t) }
        val view = read(*facts.toTypedArray()).evaluate(listOf(early))
        assertEquals(2, view.tasks.single().score)
        val changed = early.copy(rule = early.rule.copy(cutoff = "02:59"))
        assertEquals(
            0,
            read(*facts.toTypedArray())
                .evaluate(listOf(changed))
                .tasks
                .single()
                .score,
        )
        val late = visit(5, 10200)
        val restored = read(*facts.toTypedArray(), late, late).evaluate(listOf(early))
        assertEquals(3, restored.tasks.single().score)
        assertEquals(2, restored.awards.size)
        assertEquals(
            listOf(true, true, false),
            restored.tasks
                .single()
                .goals
                .map { it.earned },
        )
    }

    @Test
    fun `reachability per step uses current cutoff and real remaining nights`() {
        val early = edition()
        val none = read().evaluate(listOf(early)).tasks.single()
        assertEquals(listOf(0, 0, 1), none.goals.map { it.missing })
        assertEquals("2026-12-06", none.next?.date)
        assertEquals(
            0,
            read(visit(5))
                .evaluate(listOf(early))
                .tasks
                .single()
                .goals
                .last()
                .missing,
        )
        val before = SeasonProgress(dates, emptyList(), emptyList(), at(5, 10800))
        assertEquals(
            0,
            before
                .evaluate(listOf(early))
                .tasks
                .single()
                .goals
                .last()
                .missing,
        )
    }

    @Test
    fun `first print at last party remains when season cannot be completed`() {
        val pick = edition("pick", 4, dates.take(4))
        val last = read(visit(4)).evaluate(listOf(pick))
        assertEquals(1, last.tasks.single().score)
        assertEquals(4, last.tasks.single().total)
        assertEquals(
            3,
            last.tasks
                .single()
                .goals
                .single()
                .missing,
        )
        assertEquals(null, last.tasks.single().next)
        assertEquals("print", last.awards.single().reward)
        val full = read(visit(1), visit(2), visit(3), visit(4)).evaluate(listOf(pick))
        assertEquals(1, full.awards.count { it.reward == "collection" })
        assertEquals(4, full.awards.count { it.reward == "print" })
    }

    @Test
    fun `one visit progresses independent tasks and self source stays isolated`() {
        val self = edition("before", 1).copy(revision = 2)
        assertThrows(OnboardingFailure::class.java) { self.rule.schedule(dates, start) }
        val run = read(visit(1), visit(1), visit(2), visit(3), visit(4, 14400))
        val result = run.evaluate(listOf(edition(), self, edition("count").copy(revision = 3)))
        assertEquals(3, result.awards.size)
        assertTrue(result.awards.none { it.key.startsWith("2-") })
        val mark = visit(1).copy(source = "self", editions = listOf(2))
        assertTrue(read(mark.copy(editions = listOf(1))).evaluate(listOf(self)).awards.isEmpty())
        assertEquals(
            "2-1-1",
            read(mark)
                .evaluate(listOf(edition(), self))
                .awards
                .single()
                .key,
        )
        assertTrue(
            read(visit(1, 10801).copy(source = "self", editions = listOf(2))).evaluate(listOf(self)).awards.isEmpty(),
        )
    }

    @Test
    fun confirmedSelfReadUsesInclusiveDeadlineAndSurvivesImmediatePause() {
        val task = edition("before", 1)

        fun marks(seconds: Long) = visit(1, seconds).copy(source = "self", editions = listOf(1))
        listOf(10799L, 10800L, 10801L).forEach { seconds ->
            val proof = marks(seconds)
            val pauses = listOf(SeasonPause(proof.time, null))
            val snapshot = SeasonProgress(dates, listOf(proof), pauses, at(2)).evaluate(listOf(task))
            assertEquals(if (seconds <= 10800) 1 else 0, snapshot.awards.size)
        }
    }

    @Test
    fun `two of three gets old award and starts next version at zero of five`() {
        val old = edition("count", 3)
        val latest = edition("count", 5, dates.drop(2)).copy(revision = 2)
        val versions = listOf(old, latest)
        val carry = read(visit(1), visit(2)).evaluate(versions)
        assertTrue(carry.tasks.single().carried)
        val next = read(visit(1), visit(2), visit(3)).evaluate(versions)
        assertEquals("1-1-3", next.awards.single().key)
        assertEquals(0, next.tasks.single().score)
        assertEquals(
            5,
            next.tasks
                .single()
                .goals
                .single()
                .step.count,
        )
        val recurring = old.copy(rule = old.rule.copy(repeat = true))
        val again = read(visit(1), visit(2), visit(3), visit(4)).evaluate(listOf(recurring))
        assertEquals(1, again.tasks.single().score)
        assertEquals(1, again.awards.size)
    }

    @Test
    fun `missing week and interrupted series differ from any three and all held events`() {
        val visits = arrayOf(visit(1), visit(2), visit(4))
        assertEquals(
            1,
            read(*visits)
                .evaluate(listOf(edition("series")))
                .tasks
                .single()
                .score,
        )
        assertEquals(
            3,
            read(*visits)
                .evaluate(listOf(edition("pick")))
                .tasks
                .single()
                .score,
        )
        assertEquals(
            1,
            read(*visits)
                .evaluate(listOf(edition("weekly", 2)))
                .tasks
                .single()
                .score,
        )
        val remaining = dates.take(2) + dates[3] + dates[2].copy(date = "2027-01-01")
        val all = edition("all", 5, dates.take(5))
        val fulfilled = SeasonProgress(remaining, visits.toList(), emptyList(), at(5)).evaluate(listOf(all))
        assertEquals(1, fulfilled.awards.size)
        assertTrue(SeasonProgress(emptyList(), emptyList(), emptyList(), at(5)).evaluate(listOf(all)).awards.isEmpty())
    }

    @Test
    fun `pauses use actual times and window validation rejects impossible goals`() {
        val paused =
            SeasonProgress(dates, listOf(visit(1), visit(2), visit(3)), listOf(SeasonPause(at(1), at(2))), at(5))
        val result = paused.evaluate(listOf(edition("count")))
        assertFalse(result.paused)
        assertEquals(2, result.tasks.single().score)
        val rule = edition("count").rule.copy(period = "window", window = 2)
        assertThrows(OnboardingFailure::class.java) { rule.schedule(dates, start) }
        assertThrows(OnboardingFailure::class.java) { rule.copy(period = "month").schedule(dates, start) }
        assertEquals(9, rule.copy(window = 3).schedule(dates, start).size)
    }

    @Test
    fun `future rule cannot shorten previous whole event goal or duplicate its award`() {
        val early = edition("all", 4, dates.take(4))
        val later = edition("all", 7, dates.drop(2)).copy(revision = 2)
        val first = SeasonProgress(dates, listOf(visit(1)), emptyList(), at(1)).evaluate(listOf(early, later))
        assertEquals(4, first.tasks.single().total)
        assertTrue(first.awards.isEmpty())
        val visits = listOf(visit(1), visit(2), visit(3))
        val reduced = SeasonProgress(dates.take(3), visits, emptyList(), at(4)).evaluate(listOf(early))
        val full = SeasonProgress(dates, visits + visit(4), emptyList(), at(4)).evaluate(listOf(early))
        assertEquals(full.awards.single().key, reduced.awards.single().key)
    }

    @Test
    fun `completed older goal exposes scheduled attainable next edition`() {
        val editions = listOf(edition("count", 1), edition("count", 3, dates.drop(3)).copy(revision = 2))
        val first = SeasonProgress(dates, listOf(visit(1)), emptyList(), at(2)).evaluate(editions)
        assertEquals(1, first.awards.size)
        assertEquals(2L, first.tasks.single().revision)
        assertEquals(
            "4",
            first.tasks
                .single()
                .next
                ?.event,
        )
    }

    @Test
    fun `repeating windows reopen and voiding the first night keeps the second award identity`() {
        val task = edition("count", 2)
        val window = task.copy(rule = task.rule.copy(repeat = true, period = "window", window = 3))
        val all = SeasonProgress(dates, listOf(1, 2, 8, 9).map { visit(it) }, emptyList(), at(9))
        val view = all.evaluate(listOf(window))
        assertEquals(2, view.awards.size)
        assertEquals(2, view.tasks.single().cycle)
        assertEquals("2026-12-09", view.tasks.single().until)
        val recurring = edition("count", 1).let { it.copy(rule = it.rule.copy(repeat = true)) }
        val two = read(visit(1), visit(2)).evaluate(listOf(recurring))
        val corrected = read(visit(2)).evaluate(listOf(recurring))
        assertEquals(two.awards.last(), corrected.awards.single())
        assertEquals(
            2,
            two.awards
                .map { it.key }
                .distinct()
                .size,
        )
    }

    @Test
    fun `retiming an owned working event follows the night and never credits both stages`() {
        val all = edition("all", 2, dates.take(2))
        val retimed = dates[1].copy(event = "20", start = at(2, 1200).toString())
        val calendar = listOf(dates.first(), retimed)
        val partial = SeasonProgress(calendar, listOf(visit(1)), emptyList(), at(1)).evaluate(listOf(all))
        assertEquals(2, partial.tasks.single().total)
        assertEquals(
            "20",
            partial.tasks
                .single()
                .next
                ?.event,
        )
        assertTrue(partial.awards.isEmpty())
        val changed = visit(2).copy(event = "20")
        val full = SeasonProgress(calendar, listOf(visit(1), changed), emptyList(), at(3)).evaluate(listOf(all))
        assertEquals(1, full.awards.size)
        val separate =
            SeasonProgress(
                calendar + dates[1],
                listOf(visit(1), changed),
                emptyList(),
                at(3),
            ).evaluate(listOf(all))
        assertTrue(separate.awards.isEmpty())
    }

    @Test
    fun visitHintRequiresTheCurrentNightEvenWhenProjectionMovesOrGoalCloses() {
        val range = edition("count", 2, dates.take(2))
        val tonight = dates.first()
        val partial =
            SeasonProgress(listOf(tonight), emptyList(), emptyList(), at(1))
                .evaluate(listOf(range))
                .tasks
                .single()
        assertEquals(1, partial.goals.single().missing)
        assertEquals(listOf(tonight), partial.pendingVisits)
        val days = listOf(tonight, dates[5], dates[6])
        val window = edition("count", 2, days).let { it.copy(rule = it.rule.copy(period = "window", window = 2)) }

        fun projected(time: Instant) = SeasonProgress(days, emptyList(), emptyList(), time).evaluate(listOf(window))
        val upcoming = projected(at(1)).tasks.single()
        assertEquals(dates[5], upcoming.next)
        assertFalse(tonight in upcoming.calendar)
        assertEquals(listOf(tonight), upcoming.pendingVisits)
        assertTrue(
            projected(tonight.ends)
                .tasks
                .single()
                .pendingVisits
                .isEmpty(),
        )
    }

    @Test
    fun rollingHintKeepsTheElapsedOpeningApartFromTheForecast() {
        val early = edition()
        val window = early.copy(rule = early.rule.copy(period = "window"))
        val deadline = dates.first().begins.plusSeconds(10800)

        fun calculate(
            at: Instant,
            facts: List<SeasonFact> = emptyList(),
        ) = SeasonProgress(dates, facts, emptyList(), at).evaluate(listOf(window)).tasks.single()
        assertTrue(calculate(deadline).elapsedDates.isEmpty())
        val late = calculate(deadline.plusNanos(1000))
        assertEquals(dates[1], late.next)
        assertFalse(dates.first() in late.calendar)
        assertEquals(listOf(dates.first()), late.elapsedDates)
        assertTrue(calculate(deadline.plusSeconds(1), listOf(visit(1))).elapsedDates.isEmpty())
        assertTrue(calculate(dates.first().ends).elapsedDates.isEmpty())
        val unrelated = window.copy(original = dates.drop(1))
        val future = SeasonProgress(dates, emptyList(), emptyList(), deadline.plusSeconds(1))
        assertTrue(
            future
                .evaluate(listOf(unrelated))
                .tasks
                .single()
                .elapsedDates
                .isEmpty(),
        )
    }

    @Test
    fun `unopened rolling goal suggests the first reachable window and avoids misleading old cutoff`() {
        val available = listOf(dates.first()) + dates.takeLast(3)
        val task = edition("count", 3, available)
        val window = task.copy(rule = task.rule.copy(period = "window", window = 3))
        val single = SeasonProgress(available, emptyList(), emptyList(), start).evaluate(listOf(window)).tasks.single()
        assertEquals("7", single.next?.event)
        assertEquals(0, single.goals.single().missing)
        val late = visit(1, 5400).copy(early = false)
        val recorded = read(late).evaluate(listOf(edition())).tasks.single()
        assertEquals(late.at, recorded.lateVisit)
        assertEquals(null, recorded.lateLimit)
    }

    @Test
    fun `a revised launch follows the new event and time in the editor and at the edition boundary`() {
        val original = dates[1].copy(start = at(2, 7200).toString())
        val first = edition("count", 1, listOf(dates[0], original))
        val second = edition("count", 2, listOf(original, dates[2])).copy(revision = 2)
        val shortened = dates[1].copy(event = "20")
        val calendar = listOf(dates[0], shortened, dates[2])
        val effective = SeasonCalendar(calendar).effective(second.rule, second.original)
        assertEquals("20", effective.launch)
        assertEquals(listOf("20", "3"), effective.events)
        val arrive = visit(2, 1800).copy(event = "20")
        val result = SeasonProgress(calendar, listOf(arrive), emptyList(), at(2)).evaluate(listOf(first, second))
        assertEquals(2L, result.tasks.single().revision)
        assertEquals(1, result.tasks.single().score)
        assertTrue(result.awards.isEmpty())
    }

    @Test
    fun `preview between rolling cycles also skips isolated nights`() {
        val selected = listOf(1, 2, 5, 8, 9).map { dates[it - 1] }
        val goal = edition("count", 2, selected)
        val repeating = goal.copy(rule = goal.rule.copy(repeat = true, period = "window", window = 2))
        val between =
            SeasonProgress(
                selected,
                listOf(visit(1), visit(2)),
                emptyList(),
                at(3),
            ).evaluate(listOf(repeating))
        assertEquals(2, between.tasks.single().cycle)
        assertEquals(0, between.tasks.single().score)
        assertEquals(
            "8",
            between.tasks
                .single()
                .next
                ?.event,
        )
        assertEquals("2026-12-09", between.tasks.single().until)
        assertEquals(
            0,
            between.tasks
                .single()
                .goals
                .single()
                .missing,
        )
    }

    @Test
    fun `a timed mark uses the actual day of its cutoff after a daylight saving change`() {
        val date =
            dates.first().copy(
                date = "2026-03-29",
                zone = "Europe/Berlin",
                start = "2026-03-29T20:00:00Z",
                end = "2026-03-30T02:00:00Z",
            )
        val before = edition("before", 1).rule.copy(cutoff = "02:30")
        val limit = Instant.parse("2026-03-30T00:30:00Z")
        assertEquals(limit, date.limit(before))
        assertEquals(true, date.possible(before, limit))
        assertEquals(false, date.possible(before, limit.plusSeconds(1)))
    }

    @Test
    fun `each step forecasts its own possible start until the first visit fixes the window`() {
        val selected = listOf(1, 7, 8, 9).map { dates[it - 1] }
        val base = edition("early", nights = selected)
        val goal = base.copy(rule = base.rule.copy(period = "window", window = 3, steps = base.rule.steps.take(2)))

        fun view(
            visits: List<SeasonFact>,
            instant: Instant,
        ) = SeasonProgress(selected, visits, emptyList(), instant)
            .evaluate(listOf(goal))
            .tasks
            .single()
        val open = view(emptyList(), at(1, 0))
        assertEquals("1", open.next?.event)
        assertEquals(listOf(0, 0), open.goals.map { it.missing })
        assertEquals(selected.drop(1), open.goals.last().laterNights)
        val first = view(listOf(visit(1)), at(1))
        assertEquals(2, first.goals.last().missing)
        assertTrue(
            first.goals
                .last()
                .laterNights
                .isEmpty(),
        )
        val later = view(listOf(visit(7), visit(8), visit(9)), at(9))
        assertEquals(listOf(true, true), later.goals.map { it.earned })
        assertEquals(3, later.score)
    }

    @Test
    fun `later openings expose actual timestamps across midnight and keep the working dates for counting`() {
        val nights = listOf(dates.first()) + (6..8).map { n -> dates[n].copy(date = dates[n - 1].date) }
        val base = edition("early", nights = nights)
        val rule = base.rule.copy(period = "window", window = 3, steps = base.rule.steps.take(2))
        val task =
            SeasonProgress(
                nights,
                emptyList(),
                emptyList(),
                at(1, 0),
            ).evaluate(listOf(base.copy(rule = rule))).tasks.single()
        val later = task.goals.last().laterNights
        assertEquals(listOf("2026-12-06", "2026-12-07", "2026-12-08"), later.map { it.date })
        assertEquals(listOf(at(7, 0), at(8, 0), at(9, 0)), later.map { it.begins })
    }

    @Test
    fun `first early admission fixes three working dates even on repeat until the last step`() {
        val slots =
            listOf("2026-12-29", "2027-01-04", "2027-01-05", "2027-01-06").mapIndexed { i, date ->
                val opens = Instant.parse("${date}T00:00:00+03:00")
                dates[i].copy(
                    date = date,
                    zone = "Europe/Moscow",
                    start = opens.toString(),
                    end = opens.plusSeconds(43200).toString(),
                    early = opens.plusSeconds(10800).toString(),
                )
            }
        val base = edition(nights = slots)
        for (repeat in listOf(false, true)) {
            val rule =
                base.rule.copy(
                    start = slots.first().date,
                    end = slots.last().date,
                    period = "window",
                    window = 3,
                    cutoff = "03:00",
                    repeat = repeat,
                    steps = base.rule.steps.take(2),
                )
            for (first in 0..1) {
                val facts = mutableListOf<SeasonFact>()
                for (i in first..3) {
                    val now = slots[i].begins.plusSeconds(9600)
                    facts.add(visit(i + 1).copy(at = now.toString()))
                    val view = SeasonProgress(slots, facts, emptyList(), now).evaluate(listOf(base.copy(rule = rule)))
                    val t = view.tasks.single()
                    assertEquals(1, t.cycle)
                    assertEquals(if (first == 0) 1 else i, t.score)
                    assertEquals(if (first == 0) "2026-12-31" else "2027-01-06", t.until)
                    assertEquals(
                        if (first == 1 &&
                            i == 3
                        ) {
                            listOf("Титул 1", "Титул 3")
                        } else {
                            listOf("Титул 1")
                        },
                        view.awards.map { it.label },
                    )
                    assertTrue(t.goals.all { it.laterNights.isEmpty() })
                }
            }
        }
    }

    @Test
    fun `public catalog matches club and event exactly and separates anonymous prints`() {
        val award = SeasonAward("private", "Полярис", "print", "poster", start.toString(), null, "UTC")
        val named = award.withCatalog("Полюс")
        assertEquals("Полярис", named.caption)
        assertEquals("v2.pole.print.poster.0", named.design)
        val unknown = award.copy(label = "Полярис 123", pattern = 1).withCatalog("Полюс 123")
        assertEquals("Моя афиша", unknown.caption)
        assertEquals("v2.plain.print.poster.1", unknown.design)
        assertEquals("Мой титул", award.copy(reward = "title").withCatalog("Орбита").caption)
    }
}
